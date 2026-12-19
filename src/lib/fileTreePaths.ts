// Which files the sidebar tree lists, and how to move it from one list to the
// next without losing the reader's place.

import type { FileTreeBatchOperation } from "@pierre/trees";
import { fileProgress, type FileModel, type ReviewModel } from "./reviewModel.ts";

/** Files at or inside a tree path (a directory, with or without its "/", or a file). */
export function filesUnder(model: ReviewModel, path: string): FileModel[] {
  const file = model.fileByPath.get(path);
  if (file) return [file];
  const prefix = path.endsWith("/") ? path : `${path}/`;
  return model.files.filter((f) => f.file.path.startsWith(prefix));
}

/** Paths for the tree: every changed file, or only those not fully viewed. */
export function treePaths(
  model: ReviewModel,
  viewed: Record<string, string>,
  hideViewed: boolean,
): string[] {
  const files = hideViewed
    ? model.files.filter((f) => !fileProgress(f, viewed).complete)
    : model.files;
  return files.map((f) => f.file.path);
}

function directoriesOf(paths: readonly string[]): Set<string> {
  const dirs = new Set<string>();
  for (const path of paths) {
    for (let i = path.indexOf("/"); i !== -1; i = path.indexOf("/", i + 1)) {
      dirs.add(path.slice(0, i + 1));
    }
  }
  return dirs;
}

const parentDirectory = (dir: string) => {
  const i = dir.lastIndexOf("/", dir.length - 2);
  return i === -1 ? null : dir.slice(0, i + 1);
};

/**
 * Edits that turn a tree listing `previous` into one listing `next`. Editing in
 * place (rather than resetting the tree) keeps folders the reader collapsed.
 * The tree keeps a folder after its last file goes, so emptied folders are
 * removed too, outermost first.
 */
export function treePathOps(
  previous: readonly string[],
  next: readonly string[],
): FileTreeBatchOperation[] {
  const nextSet = new Set(next);
  const previousSet = new Set(previous);
  const nextDirs = directoriesOf(next);
  const emptied = [...directoriesOf(previous)].filter((dir) => !nextDirs.has(dir));
  const emptiedSet = new Set(emptied);
  const removedDirs = emptied.filter((dir) => {
    const parent = parentDirectory(dir);
    return parent === null || !emptiedSet.has(parent);
  });
  const insideRemoved = (path: string) => removedDirs.some((dir) => path.startsWith(dir));

  return [
    ...previous
      .filter((path) => !nextSet.has(path) && !insideRemoved(path))
      .map((path): FileTreeBatchOperation => ({ type: "remove", path })),
    ...removedDirs.map((path): FileTreeBatchOperation => ({
      type: "remove",
      path,
      recursive: true,
    })),
    ...next
      .filter((path) => !previousSet.has(path))
      .map((path): FileTreeBatchOperation => ({ type: "add", path })),
  ];
}
