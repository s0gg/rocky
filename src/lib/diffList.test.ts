import { describe, expect, it } from "vite-plus/test";
import type { ChangedFile } from "../../shared/types.ts";
import {
  createDiffCache,
  fileItemId,
  hunkItemId,
  layoutDiffList,
  parseItemId,
} from "./diffList.ts";
import { buildReviewModel } from "./reviewModel.ts";

const file = (path: string, patch?: string): ChangedFile => ({
  path,
  status: "modified",
  additions: 1,
  deletions: 1,
  patch,
  blobSha: `sha-${path}`,
});

const twoHunks = "@@ -1,2 +1,2 @@\n-a\n+b\n c\n@@ -10,2 +10,2 @@\n-x\n+y\n z";
const model = buildReviewModel([file("b.ts", twoHunks), file("a.png")]);
const [png, ts] = model.files;
const [u0, u1] = ts!.units;

describe("item ids", () => {
  it("round-trips file and hunk ids", () => {
    expect(parseItemId(fileItemId("src/a b.ts"))).toEqual({ kind: "file", path: "src/a b.ts" });
    expect(parseItemId(hunkItemId("abc"))).toEqual({ kind: "hunk", unitId: "abc" });
    expect(parseItemId("other")).toBeNull();
  });
});

describe("layoutDiffList", () => {
  it("lists a header per file followed by its hunks", () => {
    const entries = layoutDiffList(model, {});
    expect(entries.map((e) => e.id)).toEqual([
      fileItemId("a.png"),
      fileItemId("b.ts"),
      hunkItemId(u0!.id),
      hunkItemId(u1!.id),
    ]);
    expect(entries[0]).toMatchObject({ kind: "file", file: png!.file, open: true });
    expect(entries[2]).toMatchObject({
      kind: "hunk",
      hunkIndex: 0,
      unitId: u0!.id,
      collapsed: false,
    });
  });

  it("collapses viewed hunks", () => {
    const entries = layoutDiffList(model, { [u0!.id]: "t" });
    expect(entries.find((e) => e.id === hunkItemId(u0!.id))).toMatchObject({ collapsed: true });
    expect(entries.find((e) => e.id === hunkItemId(u1!.id))).toMatchObject({ collapsed: false });
  });

  it("hides hunks of fully viewed files", () => {
    const entries = layoutDiffList(model, { [u0!.id]: "t", [u1!.id]: "t" });
    expect(entries.map((e) => e.id)).toEqual([fileItemId("a.png"), fileItemId("b.ts")]);
    expect(entries[1]).toMatchObject({ open: false });
  });

  it("honours manual open/close overrides", () => {
    const viewed = { [u0!.id]: "t", [u1!.id]: "t" };
    const opened = layoutDiffList(model, viewed, {
      fileOpen: new Map([["b.ts", true]]),
      hunkOpen: new Map([[u1!.id, true]]),
    });
    expect(
      opened.filter((e) => e.kind === "hunk").map((e) => e.kind === "hunk" && e.collapsed),
    ).toEqual([true, false]);
    const closed = layoutDiffList(model, {}, { fileOpen: new Map([["b.ts", false]]) });
    expect(closed.some((e) => e.kind === "hunk")).toBe(false);
  });

  it("can restrict the list to one file", () => {
    const entries = layoutDiffList(model, {}, { onlyPath: "b.ts" });
    expect(entries.map((e) => e.id)).toEqual([
      fileItemId("b.ts"),
      hunkItemId(u0!.id),
      hunkItemId(u1!.id),
    ]);
  });
});

describe("createDiffCache", () => {
  it("builds hunk and header diffs lazily and reuses them", () => {
    const diffFor = createDiffCache(model);
    const hunk = diffFor(hunkItemId(u1!.id));
    expect(hunk?.hunks).toHaveLength(1);
    expect(hunk?.hunks[0]?.additionStart).toBe(10);
    expect(diffFor(hunkItemId(u1!.id))).toBe(hunk);
    expect(diffFor(fileItemId("b.ts"))?.name).toBe("b.ts");
    expect(diffFor(fileItemId("a.png"))?.hunks).toHaveLength(0);
    expect(diffFor("hunk:missing")).toBeUndefined();
  });
});
