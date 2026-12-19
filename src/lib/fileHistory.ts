import type { ChangedFile } from "../../shared/types.ts";

/**
 * The entry for one file among the files a commit changed. The file is known by
 * its name in the PR (`path`) and, when the PR renames it, its old name; a
 * commit may show it under either name or rename it from one to the other.
 */
export function findCommitFile(
  files: readonly ChangedFile[],
  path: string,
  previousPath?: string,
): ChangedFile | null {
  const names = previousPath ? [path, previousPath] : [path];
  for (const name of names) {
    const match = files.find((f) => f.path === name);
    if (match) return match;
  }
  return files.find((f) => f.previousPath && names.includes(f.previousPath)) ?? null;
}
