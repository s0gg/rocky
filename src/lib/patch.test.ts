import { describe, expect, it } from "vite-plus/test";
import type { ChangedFile } from "../../shared/types.ts";
import {
  buildFilePatch,
  hunkLines,
  reviewUnits,
  splitPatch,
  toFileDiff,
  toHunkDiff,
  wholeFile,
} from "./patch.ts";

const TWO_HUNKS = [
  "@@ -1,3 +1,4 @@ function foo() {",
  " line1",
  "-line2",
  "+line2 changed",
  "+line2b",
  " line3",
  "@@ -10,2 +11,2 @@",
  " x",
  "-y",
  "+z",
  "\\ No newline at end of file",
].join("\n");

function file(overrides: Partial<ChangedFile> = {}): ChangedFile {
  return {
    path: "src/a.ts",
    status: "modified",
    additions: 3,
    deletions: 2,
    patch: TWO_HUNKS,
    blobSha: "abc123",
    ...overrides,
  };
}

describe("splitPatch", () => {
  it("splits a patch into hunks with parsed ranges", () => {
    const hunks = splitPatch(TWO_HUNKS);
    expect(hunks).toHaveLength(2);
    expect(hunks[0]).toMatchObject({
      index: 0,
      header: "@@ -1,3 +1,4 @@ function foo() {",
      oldStart: 1,
      oldLines: 3,
      newStart: 1,
      newLines: 4,
      context: "function foo() {",
    });
    expect(hunks[0]?.body).toEqual([" line1", "-line2", "+line2 changed", "+line2b", " line3"]);
    expect(hunks[1]).toMatchObject({
      index: 1,
      oldStart: 10,
      oldLines: 2,
      newStart: 11,
      newLines: 2,
      context: "",
    });
  });

  it("keeps the no-newline marker with its hunk", () => {
    const hunks = splitPatch(TWO_HUNKS);
    expect(hunks[1]?.body.at(-1)).toBe("\\ No newline at end of file");
  });

  it("defaults omitted line counts to 1", () => {
    const [hunk] = splitPatch("@@ -5 +5 @@\n-a\n+b");
    expect(hunk).toMatchObject({ oldStart: 5, oldLines: 1, newStart: 5, newLines: 1 });
  });

  it("returns no hunks for an empty or missing patch", () => {
    expect(splitPatch("")).toEqual([]);
    expect(splitPatch(undefined)).toEqual([]);
  });

  it("round-trips the original patch text", () => {
    const hunks = splitPatch(TWO_HUNKS);
    expect(hunks.map((h) => h.text).join("\n")).toBe(TWO_HUNKS);
  });

  it("ignores a trailing newline", () => {
    expect(splitPatch(`${TWO_HUNKS}\n`)[1]?.body.at(-1)).toBe("\\ No newline at end of file");
  });
});

describe("reviewUnits", () => {
  it("creates one unit per hunk with distinct ids", () => {
    const units = reviewUnits(file());
    expect(units).toHaveLength(2);
    expect(units.map((u) => u.hunkIndex)).toEqual([0, 1]);
    expect(units[0]?.id).not.toBe(units[1]?.id);
    expect(units[0]?.path).toBe("src/a.ts");
  });

  it("keeps ids when a hunk only moves to other line numbers", () => {
    const moved = TWO_HUNKS.replace("@@ -10,2 +11,2 @@", "@@ -40,2 +41,2 @@");
    const before = reviewUnits(file());
    const after = reviewUnits(file({ patch: moved }));
    expect(after[1]?.id).toBe(before[1]?.id);
  });

  it("keeps ids when only surrounding context lines change", () => {
    const changedContext = TWO_HUNKS.replace(" line3", " line3 (context edited)");
    expect(reviewUnits(file({ patch: changedContext }))[0]?.id).toBe(reviewUnits(file())[0]?.id);
  });

  it("changes ids when the changed lines differ", () => {
    const edited = TWO_HUNKS.replace("+line2b", "+line2c");
    expect(reviewUnits(file({ patch: edited }))[0]?.id).not.toBe(reviewUnits(file())[0]?.id);
  });

  it("disambiguates hunks with identical changes in one file", () => {
    const dup = "@@ -1,1 +1,1 @@\n-a\n+b\n@@ -9,1 +9,1 @@\n-a\n+b";
    const units = reviewUnits(file({ patch: dup }));
    expect(units[0]?.id).not.toBe(units[1]?.id);
  });

  it("gives identical hunks in different files different ids", () => {
    expect(reviewUnits(file({ path: "x.ts" }))[0]?.id).not.toBe(
      reviewUnits(file({ path: "y.ts" }))[0]?.id,
    );
  });

  it("creates a single whole-file unit when there is no patch", () => {
    const units = reviewUnits(file({ patch: undefined, status: "added", blobSha: "deadbeef" }));
    expect(units).toHaveLength(1);
    expect(units[0]?.hunkIndex).toBeNull();
    const other = reviewUnits(file({ patch: undefined, status: "added", blobSha: "cafebabe" }));
    expect(other[0]?.id).not.toBe(units[0]?.id);
  });
});

describe("buildFilePatch", () => {
  it("writes git headers for a modified file", () => {
    const text = buildFilePatch(file());
    expect(text.split("\n").slice(0, 3)).toEqual([
      "diff --git a/src/a.ts b/src/a.ts",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
    ]);
    expect(text).toContain("@@ -10,2 +11,2 @@");
  });

  it("writes /dev/null and mode lines for added and removed files", () => {
    expect(buildFilePatch(file({ status: "added" }))).toContain(
      "new file mode 100644\n--- /dev/null\n+++ b/src/a.ts",
    );
    expect(buildFilePatch(file({ status: "removed" }))).toContain(
      "deleted file mode 100644\n--- a/src/a.ts\n+++ /dev/null",
    );
  });

  it("writes rename headers", () => {
    const text = buildFilePatch(file({ status: "renamed", previousPath: "src/old.ts" }));
    expect(text).toContain("diff --git a/src/old.ts b/src/a.ts");
    expect(text).toContain("rename from src/old.ts\nrename to src/a.ts");
    expect(text).toContain("--- a/src/old.ts\n+++ b/src/a.ts");
  });

  it("can include only selected hunks", () => {
    const hunks = splitPatch(TWO_HUNKS);
    const text = buildFilePatch(file(), [hunks[1]!]);
    expect(text).not.toContain("line2b");
    expect(text).toContain("@@ -10,2 +11,2 @@");
  });
});

describe("toFileDiff / toHunkDiff", () => {
  it("parses a modified file", () => {
    const diff = toFileDiff(file());
    expect(diff.name).toBe("src/a.ts");
    expect(diff.type).toBe("change");
    expect(diff.hunks).toHaveLength(2);
  });

  it("detects added, deleted and renamed files", () => {
    expect(toFileDiff(file({ status: "added", patch: "@@ -0,0 +1,2 @@\n+a\n+b" })).type).toBe(
      "new",
    );
    expect(toFileDiff(file({ status: "removed", patch: "@@ -1,2 +0,0 @@\n-a\n-b" })).type).toBe(
      "deleted",
    );
    const renamed = toFileDiff(file({ status: "renamed", previousPath: "src/old.ts" }));
    expect(renamed.type).toBe("rename-changed");
    expect(renamed.prevName).toBe("src/old.ts");
  });

  it("handles a pure rename without a patch", () => {
    const diff = toFileDiff(
      file({
        status: "renamed",
        previousPath: "src/old.ts",
        patch: undefined,
        additions: 0,
        deletions: 0,
      }),
    );
    expect(diff.type).toBe("rename-pure");
    expect(diff.hunks).toHaveLength(0);
  });

  it("builds a diff that contains only one hunk with its real line numbers", () => {
    const f = file();
    const diff = toHunkDiff(f, splitPatch(f.patch)[1]!);
    expect(diff.hunks).toHaveLength(1);
    expect(diff.hunks[0]?.additionStart).toBe(11);
    expect(diff.hunks[0]?.deletionStart).toBe(10);
    expect(diff.name).toBe("src/a.ts");
  });
});

describe("hunkLines", () => {
  const [hunk] = splitPatch("@@ -10,3 +20,4 @@\n a\n-b\n+c\n+d\n e");

  it("returns new-side lines for a range", () => {
    expect(hunkLines(hunk!, "RIGHT", 21, 22)).toEqual(["c", "d"]);
    expect(hunkLines(hunk!, "RIGHT", 20, 23)).toEqual(["a", "c", "d", "e"]);
  });

  it("returns old-side lines for a range", () => {
    expect(hunkLines(hunk!, "LEFT", 11, 12)).toEqual(["b", "e"]);
  });

  it("ignores lines outside the hunk", () => {
    expect(hunkLines(hunk!, "RIGHT", 1, 2)).toEqual([]);
  });
});

describe("wholeFile", () => {
  it("reads an added or a deleted file from its diff", () => {
    expect(wholeFile(file({ status: "added", patch: "@@ -0,0 +1,2 @@\n+a\n+b" }))).toBe("a\nb");
    expect(wholeFile(file({ status: "removed", patch: "@@ -1,2 +0,0 @@\n-a\n-b" }))).toBe("a\nb");
  });

  it("knows when the diff does not hold the whole file", () => {
    expect(wholeFile(file())).toBeNull();
    expect(wholeFile(file({ status: "added", patch: undefined }))).toBeNull();
  });
});
