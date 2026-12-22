import { beforeEach, describe, expect, it } from "vite-plus/test";
import type { ChangedFile, ReviewState } from "../../shared/types.ts";
import { applyViewedUpdate } from "../../shared/viewed.ts";
import { buildReviewModel, type ReviewModel } from "./reviewModel.ts";
import { planCommits, planSync, planUnits, shownViewed, type SyncContext } from "./viewedSync.ts";

// Three commits: c1 and c2 change a.ts, c2 also changes b.ts, c3 changes c.ts.
const FILE_COMMITS = { "a.ts": ["c1", "c2"], "b.ts": ["c2"], "c.ts": ["c3"] };

const file = (path: string, patch: string, previousPath?: string): ChangedFile => ({
  path,
  previousPath,
  status: "modified",
  additions: 1,
  deletions: 1,
  patch,
  blobSha: path,
});
const B = "@@ -1 +1 @@\n-b\n+b2";
const C = "@@ -1 +1 @@\n-c\n+c2";
const VIEWS = {
  all: {
    scope: ["c1", "c2", "c3"],
    model: buildReviewModel([
      file("a.ts", "@@ -1 +1 @@\n-a\n+a12\n@@ -9 +9 @@\n-x\n+x2"),
      file("b.ts", B),
      file("c.ts", C),
    ]),
  },
  c1: { scope: ["c1"], model: buildReviewModel([file("a.ts", "@@ -1 +1 @@\n-a\n+a1")]) },
  c2: {
    scope: ["c2"],
    model: buildReviewModel([
      file("a.ts", "@@ -1 +1 @@\n-a1\n+a12\n@@ -9 +9 @@\n-x\n+x2"),
      file("b.ts", B),
    ]),
  },
} satisfies Record<string, { scope: string[]; model: ReviewModel }>;
type View = keyof typeof VIEWS;

const emptyState = (): ReviewState => ({
  viewedUnits: {},
  viewedCommits: {},
  unviewedCommits: {},
  viewedChanges: {},
  drafts: [],
  reviewBody: "",
});

let state: ReviewState;
let fileCommits: SyncContext["fileCommits"];
let clock: number;
beforeEach(() => {
  state = emptyState();
  fileCommits = FILE_COMMITS;
  clock = 0;
});

const tick = () => new Date(Date.UTC(2026, 0, 1, 0, 0, ++clock)).toISOString();
const context = (view: View): SyncContext => ({ scope: VIEWS[view].scope, fileCommits });
const unitIds = (view: View, path?: string) =>
  VIEWS[view].model.files
    .filter((f) => path === undefined || f.file.path === path)
    .flatMap((f) => f.units.map((u) => u.id));

/** Marks hunks in a view, as the checkboxes there do. */
function markUnits(view: View, ids: string[], viewed: boolean) {
  const update = planUnits(VIEWS[view].model, state, context(view), ids, viewed);
  state = applyViewedUpdate(state, update, tick());
}
/** Marks commits, as the Commits tab does. */
function markCommits(oids: string[], viewed: boolean) {
  state = applyViewedUpdate(state, planCommits(state, oids, viewed), tick());
}
/** The files of a view whose hunks all show as viewed, and how many hunks show as viewed. */
function shown(view: View) {
  const viewed = shownViewed(VIEWS[view].model, state, context(view));
  const files = VIEWS[view].model.files
    .filter((f) => f.units.every((u) => viewed[u.id]))
    .map((f) => f.file.path);
  const hunks = unitIds(view).filter((id) => viewed[id]).length;
  return { files, hunks };
}
const viewedCommits = () => Object.keys(state.viewedCommits).sort();

describe("viewed commits → viewed files", () => {
  it("shows a file as viewed once every commit in the view that changed it is", () => {
    markCommits(["c2"], true);
    expect(shown("all").files).toEqual(["b.ts"]);
    expect(shown("c2").files).toEqual(["a.ts", "b.ts"]);
    markCommits(["c1"], true);
    expect(shown("all").files).toEqual(["a.ts", "b.ts"]);
  });

  it("follows commits marked viewed before changes were tracked", () => {
    state = { ...emptyState(), viewedCommits: { c3: "2025-01-01T00:00:00.000Z" } };
    expect(shown("all").files).toEqual(["c.ts"]);
  });
});

describe("viewed files → viewed commits", () => {
  it("marks a commit viewed once every file it changed was viewed", () => {
    markUnits("all", unitIds("all", "b.ts"), true);
    expect(viewedCommits()).toEqual([]);
    markUnits("all", unitIds("all", "a.ts"), true);
    expect(viewedCommits()).toEqual(["c1", "c2"]);
  });

  it("marks a commit viewed after its own diff was viewed", () => {
    markUnits("c2", unitIds("c2"), true);
    expect(viewedCommits()).toEqual(["c2"]);
    // c1 also changed a.ts, so it is not viewed in the full diff yet.
    expect(shown("all").files).toEqual(["b.ts"]);
  });

  it("leaves commits alone while a file is only partly viewed", () => {
    markUnits("all", unitIds("all", "a.ts").slice(0, 1), true);
    expect(viewedCommits()).toEqual([]);
    expect(shown("all").hunks).toBe(1);
  });
});

describe("unchecking", () => {
  it("unchecks the commits that changed a file when one of its hunks is unchecked", () => {
    markCommits(["c1", "c2", "c3"], true);
    const [first] = unitIds("all", "a.ts");
    markUnits("all", [first!], false);

    expect(viewedCommits()).toEqual(["c3"]);
    // The rest stays as it was: the other hunk of a.ts and the other files.
    expect(shown("all")).toEqual({ files: ["b.ts", "c.ts"], hunks: 3 });
    expect(shown("c2").files).toEqual(["b.ts"]);
  });

  it("unchecks the files a commit changed, in the views that include it", () => {
    markUnits("all", unitIds("all"), true);
    expect(viewedCommits()).toEqual(["c1", "c2", "c3"]);

    markCommits(["c2"], false);
    expect(viewedCommits()).toEqual(["c1", "c3"]);
    expect(shown("all")).toEqual({ files: ["c.ts"], hunks: 1 });
    expect(shown("c1").files).toEqual(["a.ts"]);

    // Viewing a.ts again settles c2's change to it, but c2 also changed b.ts.
    markUnits("all", unitIds("all", "a.ts"), true);
    expect(shown("all").files).toEqual(["a.ts", "c.ts"]);
    expect(viewedCommits()).toEqual(["c1", "c3"]);
  });

  it("keeps hunks viewed later than the commit was unchecked", () => {
    markCommits(["c2"], true);
    markCommits(["c2"], false);
    markUnits("all", unitIds("all", "b.ts"), true);
    expect(shown("all").files).toEqual(["b.ts"]);
  });
});

describe("files viewed elsewhere", () => {
  // Hunks are known by their changes, so viewing a hunk in one view views the same hunk in others.
  const open = (view: View) => {
    const update = planSync(VIEWS[view].model, state, context(view));
    if (update) state = applyViewedUpdate(state, update, tick());
    return update;
  };

  it("settle their commits once the view is opened", () => {
    state = {
      ...emptyState(),
      viewedUnits: Object.fromEntries(unitIds("all", "b.ts").map((id) => [id, "t"])),
    };
    expect(open("all")).not.toBeNull();
    expect(viewedCommits()).toEqual([]);
    expect(shown("c2").files).toEqual(["b.ts"]);

    state.viewedUnits = {
      ...state.viewedUnits,
      ...Object.fromEntries(unitIds("all", "a.ts").map((id) => [id, "t"])),
    };
    open("all");
    expect(viewedCommits()).toEqual(["c1", "c2"]);
  });

  it("settle when anything else in the view is marked", () => {
    state = {
      ...emptyState(),
      viewedUnits: Object.fromEntries(unitIds("all", "a.ts").map((id) => [id, "t"])),
    };
    markUnits("all", unitIds("all", "b.ts"), true);
    expect(viewedCommits()).toEqual(["c1", "c2"]);
  });

  it("leave nothing to do once the view agrees", () => {
    markCommits(["c1"], true);
    expect(open("all")).toBeNull();
    expect(open("c1")).toBeNull();
  });

  it("leave nothing to do while the view is empty", () => {
    expect(planSync(buildReviewModel([]), state, context("all"))).toBeNull();
  });
});

describe("without knowing which commits changed which files", () => {
  beforeEach(() => {
    fileCommits = null;
  });

  it("only marks hunks", () => {
    markUnits("all", unitIds("all", "b.ts"), true);
    expect(viewedCommits()).toEqual([]);
    expect(state.viewedChanges).toEqual({});
    expect(shown("all").files).toEqual(["b.ts"]);
  });
});

describe("files whose changes cancel out in the view", () => {
  beforeEach(() => {
    // c3 also changed a.ts back, so the full diff shows nothing of it.
    fileCommits = { ...FILE_COMMITS, "a.ts": ["c1", "c2", "c3"] };
  });
  const noA = buildReviewModel([file("b.ts", B), file("c.ts", C)]);
  const mark = (ids: string[], truncated = false) => {
    const ctx = { scope: ["c1", "c2", "c3"], fileCommits, truncated };
    state = applyViewedUpdate(state, planUnits(noA, state, ctx, ids, true), tick());
  };
  const ids = (path: string) => noA.files.find((f) => f.file.path === path)!.units.map((u) => u.id);

  it("need no viewing for the commits to become viewed", () => {
    mark(ids("c.ts"));
    expect(viewedCommits()).toEqual(["c3"]);
    mark(ids("b.ts"));
    expect(viewedCommits()).toEqual(["c1", "c2", "c3"]);
  });

  it("still need viewing when the view does not list every file", () => {
    mark([...ids("b.ts"), ...ids("c.ts")], true);
    expect(viewedCommits()).toEqual([]);
  });
});

describe("renamed files", () => {
  it("counts the changes made under the old name", () => {
    fileCommits = { "old.ts": ["c1", "c2"], "new.ts": ["c2"] };
    const model = buildReviewModel([file("new.ts", B, "old.ts")]);
    const ctx = { scope: ["c1", "c2"], fileCommits };
    markCommits(["c2"], true);
    expect(Object.keys(shownViewed(model, state, ctx))).toEqual([]);
    markCommits(["c1"], true);
    expect(Object.keys(shownViewed(model, state, ctx))).toHaveLength(1);
  });
});
