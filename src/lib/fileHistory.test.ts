import { describe, expect, it } from "vite-plus/test";
import type { ChangedFile } from "../../shared/types.ts";
import { findCommitFile } from "./fileHistory.ts";

const file = (path: string, previousPath?: string): ChangedFile => ({
  path,
  ...(previousPath ? { previousPath } : {}),
  status: previousPath ? "renamed" : "modified",
  additions: 1,
  deletions: 1,
  patch: "@@ -1 +1 @@\n-a\n+b",
  blobSha: path,
});

describe("findCommitFile", () => {
  it("picks the file out of everything the commit changed", () => {
    const files = [file("a.ts"), file("src/b.ts"), file("c.ts")];
    expect(findCommitFile(files, "src/b.ts")).toBe(files[1]);
  });

  it("finds the file under its old name, or where the commit renamed it", () => {
    const old = [file("old/b.ts"), file("x.ts")];
    expect(findCommitFile(old, "new/b.ts", "old/b.ts")).toBe(old[0]);
    const renamed = [file("x.ts"), file("new/b.ts", "old/b.ts")];
    expect(findCommitFile(renamed, "new/b.ts", "old/b.ts")).toBe(renamed[1]);
    // A commit that renamed the file away still shows it under the old name.
    const away = [file("mid/b.ts", "old/b.ts")];
    expect(findCommitFile(away, "new/b.ts", "old/b.ts")).toBe(away[0]);
  });

  it("prefers the current name", () => {
    const files = [file("old/b.ts"), file("new/b.ts")];
    expect(findCommitFile(files, "new/b.ts", "old/b.ts")).toBe(files[1]);
  });

  it("returns null when the commit did not touch the file", () => {
    expect(findCommitFile([file("a.ts")], "b.ts")).toBeNull();
  });
});
