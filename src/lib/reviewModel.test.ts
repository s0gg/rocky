import { describe, expect, it } from "vite-plus/test";
import type { ChangedFile } from "../../shared/types.ts";
import {
  buildReviewModel,
  compareTreeEntries,
  compareNames,
  comparePaths,
  fileProgress,
  nextUnit,
  totalProgress,
} from "./reviewModel.ts";

function file(path: string, patch?: string): ChangedFile {
  return { path, status: "modified", additions: 1, deletions: 1, patch, blobSha: path };
}

const ONE_HUNK = "@@ -1 +1 @@\n-a\n+b";
const TWO_HUNKS = "@@ -1 +1 @@\n-a\n+b\n@@ -9 +9 @@\n-c\n+d";

describe("path ordering", () => {
  it("puts directories before files and sorts names naturally", () => {
    const paths = [
      "b.ts",
      "src/z.ts",
      "a.ts",
      "src/lib/x.ts",
      "file10.ts",
      "file2.ts",
      "README.md",
    ];
    expect([...paths].sort(comparePaths)).toEqual([
      "src/lib/x.ts",
      "src/z.ts",
      "a.ts",
      "b.ts",
      "file2.ts",
      "file10.ts",
      "README.md",
    ]);
  });

  it("compares sibling names with directories first", () => {
    expect(compareNames("b", true, "a", false)).toBeLessThan(0);
    expect(compareNames("a", false, "b", false)).toBeLessThan(0);
  });
});

describe("buildReviewModel", () => {
  it("orders files like the tree and creates one entry per hunk", () => {
    const model = buildReviewModel([file("z.ts", TWO_HUNKS), file("src/a.ts", ONE_HUNK)]);
    expect(model.files.map((f) => f.file.path)).toEqual(["src/a.ts", "z.ts"]);
    expect(model.files[1]!.units).toHaveLength(2);
    expect(model.unitOrder).toEqual([
      model.files[0]!.units[0]!.id,
      model.files[1]!.units[0]!.id,
      model.files[1]!.units[1]!.id,
    ]);
    expect(model.unitById.get(model.files[1]!.units[1]!.id)).toMatchObject({
      path: "z.ts",
      hunkIndex: 1,
    });
  });

  it("uses a whole-file unit for files without a patch", () => {
    const model = buildReviewModel([file("img.png")]);
    expect(model.files[0]!.hunks).toEqual([]);
    expect(model.files[0]!.units).toHaveLength(1);
    expect(model.files[0]!.units[0]!.hunkIndex).toBeNull();
  });
});

describe("progress", () => {
  const model = buildReviewModel([file("a.ts", TWO_HUNKS), file("b.ts", ONE_HUNK)]);
  const a = model.files[0]!;
  const b = model.files[1]!;
  const viewed = { [a.units[0]!.id]: "t" };

  it("counts viewed units per file", () => {
    expect(fileProgress(a, viewed)).toEqual({ viewed: 1, total: 2, complete: false });
    expect(fileProgress(b, viewed)).toEqual({ viewed: 0, total: 1, complete: false });
    expect(fileProgress(b, { [b.units[0]!.id]: "t" })).toEqual({
      viewed: 1,
      total: 1,
      complete: true,
    });
  });

  it("counts viewed files and units overall", () => {
    expect(totalProgress(model, { ...viewed, [b.units[0]!.id]: "t" })).toEqual({
      viewedUnits: 2,
      totalUnits: 3,
      viewedFiles: 1,
      totalFiles: 2,
    });
  });
});

describe("nextUnit", () => {
  const order = ["u1", "u2", "u3", "u4"];

  it("moves forward and backward", () => {
    expect(nextUnit(order, "u2", 1)).toBe("u3");
    expect(nextUnit(order, "u2", -1)).toBe("u1");
    expect(nextUnit(order, "u4", 1)).toBeNull();
    expect(nextUnit(order, null, 1)).toBe("u1");
    expect(nextUnit(order, null, -1)).toBe("u4");
  });

  it("can skip viewed units", () => {
    const viewed = { u2: "t", u3: "t" };
    expect(nextUnit(order, "u1", 1, viewed)).toBe("u4");
    expect(nextUnit(order, "u4", -1, viewed)).toBe("u1");
    expect(nextUnit(order, "u4", 1, viewed)).toBeNull();
  });

  it("wraps around to find an unviewed unit when asked", () => {
    expect(nextUnit(order, "u4", 1, { u4: "t", u2: "t", u3: "t" }, { wrap: true })).toBe("u1");
  });
});

describe("compareTreeEntries", () => {
  const entry = (path: string, isDirectory = false) => ({ segments: path.split("/"), isDirectory });

  it("orders whole paths the same way as comparePaths", () => {
    const paths = [
      "app/routes/b.ts",
      "app/components/x.tsx",
      "README.md",
      "app/lib/a.ts",
      "app/a.ts",
    ];
    const byEntries = [...paths].sort((a, b) => compareTreeEntries(entry(a), entry(b)));
    expect(byEntries).toEqual([...paths].sort(comparePaths));
  });

  it("puts a directory before files that sort after it", () => {
    expect(compareTreeEntries(entry("app", true), entry("README.md"))).toBeLessThan(0);
    expect(compareTreeEntries(entry("app", true), entry("app/a.ts"))).toBeLessThan(0);
  });
});
