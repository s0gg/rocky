import { describe, expect, it } from "vite-plus/test";
import type { ChangedFile } from "../../shared/types.ts";
import { filesUnder, treePathOps, treePaths } from "./fileTreePaths.ts";
import { buildReviewModel, fileProgress } from "./reviewModel.ts";

const TWO_HUNKS = "@@ -1 +1 @@\n-a\n+b\n@@ -9 +9 @@\n-c\n+d";

function file(path: string): ChangedFile {
  return { path, status: "modified", additions: 2, deletions: 2, patch: TWO_HUNKS, blobSha: path };
}

const model = buildReviewModel(
  ["src/lib/a.ts", "src/lib/b.ts", "src/main.ts", "srcx/c.ts", "README.md"].map(file),
);
const units = (path: string) => model.fileByPath.get(path)!.units.map((u) => u.id);
const viewedAll = (...paths: string[]) =>
  Object.fromEntries(paths.flatMap(units).map((id) => [id, "x"]));

describe("filesUnder", () => {
  it("finds every file inside a directory, however deep", () => {
    expect(filesUnder(model, "src/").map((f) => f.file.path)).toEqual([
      "src/lib/a.ts",
      "src/lib/b.ts",
      "src/main.ts",
    ]);
    expect(filesUnder(model, "src/lib/").map((f) => f.file.path)).toEqual([
      "src/lib/a.ts",
      "src/lib/b.ts",
    ]);
  });

  it("accepts a directory without its trailing slash and ignores look-alike names", () => {
    expect(filesUnder(model, "src").map((f) => f.file.path)).not.toContain("srcx/c.ts");
    expect(filesUnder(model, "src")).toHaveLength(3);
  });

  it("returns the file itself for a file path", () => {
    expect(filesUnder(model, "README.md").map((f) => f.file.path)).toEqual(["README.md"]);
  });
});

describe("treePaths", () => {
  it("lists every file unless viewed ones are hidden", () => {
    const viewed = { ...viewedAll("src/main.ts"), [units("README.md")[0]!]: "x" };
    expect(treePaths(model, viewed, false)).toHaveLength(5);
    // README.md is only partly viewed, so it stays.
    expect(treePaths(model, viewed, true)).toEqual([
      "src/lib/a.ts",
      "src/lib/b.ts",
      "srcx/c.ts",
      "README.md",
    ]);
    expect(fileProgress(model.fileByPath.get("README.md")!, viewed).complete).toBe(false);
  });
});

describe("treePathOps", () => {
  it("does nothing when the paths are the same", () => {
    expect(treePathOps(["a.ts", "b/c.ts"], ["b/c.ts", "a.ts"])).toEqual([]);
  });

  it("removes a file whose folder keeps other files", () => {
    expect(treePathOps(["a/x.ts", "a/y.ts"], ["a/y.ts"])).toEqual([
      { type: "remove", path: "a/x.ts" },
    ]);
  });

  it("removes the outermost folder left empty instead of its files", () => {
    expect(treePathOps(["a/b/x.ts", "a/c.ts", "d.ts"], ["d.ts"])).toEqual([
      { type: "remove", path: "a/", recursive: true },
    ]);
    expect(treePathOps(["a/b/x.ts", "a/b/y.ts", "a/c.ts"], ["a/c.ts"])).toEqual([
      { type: "remove", path: "a/b/", recursive: true },
    ]);
  });

  it("adds new files after removing old ones", () => {
    expect(treePathOps(["a/x.ts", "b.ts"], ["b.ts", "c/z.ts", "a/w.ts"])).toEqual([
      { type: "remove", path: "a/x.ts" },
      { type: "add", path: "c/z.ts" },
      { type: "add", path: "a/w.ts" },
    ]);
  });
});
