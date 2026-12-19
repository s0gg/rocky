import { describe, expect, it } from "vite-plus/test";
import type { ReviewThread, ThreadDraft } from "../../shared/types.ts";
import { annotationKey, hunkContains, locateThread, placeAnnotations } from "./annotations.ts";
import { splitPatch } from "./patch.ts";
import { buildReviewModel } from "./reviewModel.ts";

const PATCH = "@@ -1,3 +1,4 @@\n a\n-b\n+c\n+d\n e\n@@ -20,2 +21,2 @@\n x\n-y\n+z";
const hunks = splitPatch(PATCH);

function thread(overrides: Partial<ReviewThread>): ReviewThread {
  return {
    id: "T",
    path: "a.ts",
    subjectType: "LINE",
    line: 2,
    startLine: null,
    originalLine: 2,
    originalStartLine: null,
    diffSide: "RIGHT",
    startDiffSide: null,
    isResolved: false,
    isOutdated: false,
    viewerCanResolve: true,
    viewerCanUnresolve: false,
    viewerCanReply: true,
    comments: [],
    ...overrides,
  };
}

function draft(overrides: Partial<ThreadDraft>): ThreadDraft {
  return {
    id: "D",
    kind: "thread",
    path: "a.ts",
    subjectType: "LINE",
    line: 3,
    side: "RIGHT",
    commitOid: "h",
    body: "x",
    createdAt: "",
    updatedAt: "",
    ...overrides,
  };
}

describe("hunkContains", () => {
  it("checks the line against the hunk's range on each side", () => {
    expect(hunkContains(hunks[0]!, "RIGHT", 1)).toBe(true);
    expect(hunkContains(hunks[0]!, "RIGHT", 4)).toBe(true);
    expect(hunkContains(hunks[0]!, "RIGHT", 5)).toBe(false);
    expect(hunkContains(hunks[0]!, "LEFT", 3)).toBe(true);
    expect(hunkContains(hunks[0]!, "LEFT", 4)).toBe(false);
    expect(hunkContains(hunks[1]!, "RIGHT", 22)).toBe(true);
  });
});

describe("placeAnnotations", () => {
  it("attaches line threads and drafts to the hunk containing their line", () => {
    const placed = placeAnnotations(
      hunks,
      [thread({ id: "T1", line: 2 }), thread({ id: "T2", line: 21, diffSide: "LEFT" })],
      [draft({ id: "D1", line: 22 })],
      { leftSide: true },
    );
    expect(placed.byHunk.get(0)).toEqual([
      {
        side: "additions",
        lineNumber: 2,
        metadata: { kind: "thread", thread: expect.objectContaining({ id: "T1" }) },
      },
    ]);
    expect(placed.byHunk.get(1)).toEqual([
      {
        side: "deletions",
        lineNumber: 21,
        metadata: { kind: "thread", thread: expect.objectContaining({ id: "T2" }) },
      },
      {
        side: "additions",
        lineNumber: 22,
        metadata: { kind: "draft", draft: expect.objectContaining({ id: "D1" }) },
      },
    ]);
    expect(placed.fileLevel).toEqual({ threads: [], drafts: [] });
  });

  it("collects file-level, outdated and out-of-range items separately", () => {
    const placed = placeAnnotations(
      hunks,
      [
        thread({ id: "file", subjectType: "FILE", line: null }),
        thread({ id: "outdated", line: null, isOutdated: true }),
        thread({ id: "far", line: 100 }),
      ],
      [draft({ id: "fd", subjectType: "FILE", line: undefined, side: undefined })],
      { leftSide: true },
    );
    expect(placed.byHunk.size).toBe(0);
    expect(placed.fileLevel.threads.map((t) => t.id)).toEqual(["file", "outdated", "far"]);
    expect(placed.fileLevel.drafts.map((d) => d.id)).toEqual(["fd"]);
  });

  it("does not place old-side items when the old side is not comparable", () => {
    const placed = placeAnnotations(
      hunks,
      [thread({ id: "left", line: 2, diffSide: "LEFT" })],
      [],
      { leftSide: false },
    );
    expect(placed.byHunk.size).toBe(0);
    expect(placed.fileLevel.threads.map((t) => t.id)).toEqual(["left"]);
  });
});

describe("locateThread", () => {
  const review = buildReviewModel([
    { path: "a.ts", status: "modified", additions: 3, deletions: 2, patch: PATCH, blobSha: "s1" },
    { path: "img.png", status: "added", additions: 0, deletions: 0, blobSha: "s2" },
  ]);
  const [first, second] = review.fileByPath.get("a.ts")!.units;

  it("finds the hunk and line range of a line thread", () => {
    expect(locateThread(review, thread({ line: 22, startLine: 21 }), { leftSide: true })).toEqual({
      path: "a.ts",
      unitId: second!.id,
      range: { start: 21, end: 22, side: "additions", endSide: "additions" },
    });
    expect(
      locateThread(review, thread({ line: 2, diffSide: "LEFT" }), { leftSide: true }),
    ).toMatchObject({ unitId: first!.id, range: { start: 2, end: 2, side: "deletions" } });
  });

  it("falls back to the file for file, outdated and hidden-side threads", () => {
    const fileLevel = { path: "a.ts", unitId: null, range: null };
    expect(locateThread(review, thread({ subjectType: "FILE" }), { leftSide: true })).toEqual(
      fileLevel,
    );
    expect(locateThread(review, thread({ line: null }), { leftSide: true })).toEqual(fileLevel);
    expect(locateThread(review, thread({ line: 50 }), { leftSide: true })).toEqual(fileLevel);
    expect(
      locateThread(review, thread({ line: 2, diffSide: "LEFT" }), { leftSide: false }),
    ).toEqual(fileLevel);
  });

  it("returns null when the file is not in the diff", () => {
    expect(locateThread(review, thread({ path: "gone.ts" }), { leftSide: true })).toBeNull();
  });
});

describe("annotationKey", () => {
  const withComment = (reactions: ReviewThread["comments"][number]["reactions"]) =>
    thread({
      comments: [
        {
          id: "C",
          databaseId: null,
          author: null,
          body: "",
          bodyHTML: "",
          createdAt: "",
          url: "",
          state: "SUBMITTED",
          reactions,
          viewerCanReact: true,
        },
      ],
    });
  const key = (t: ReviewThread) =>
    annotationKey({ side: "additions", lineNumber: 2, metadata: { kind: "thread", thread: t } });

  it("changes when a reaction on a thread comment changes, so the thread is drawn again", () => {
    const before = key(withComment([]));
    expect(key(withComment([]))).toBe(before);
    expect(key(withComment([{ content: "HEART", count: 1, viewerHasReacted: true }]))).not.toBe(
      before,
    );
    const notes = (t: ReviewThread) =>
      annotationKey({
        side: "additions",
        lineNumber: 0,
        metadata: { kind: "file-notes", threads: [t], drafts: [] },
      });
    expect(notes(withComment([{ content: "EYES", count: 2, viewerHasReacted: false }]))).not.toBe(
      notes(withComment([])),
    );
  });
});
