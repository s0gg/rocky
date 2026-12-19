import type { ChangedFile } from "../../shared/types.ts";
import { reviewUnits, splitPatch, type PatchHunk, type ReviewUnit } from "./patch.ts";

export interface FileModel {
  file: ChangedFile;
  hunks: PatchHunk[];
  units: ReviewUnit[];
}

export interface ReviewModel {
  files: FileModel[];
  /** Unit ids in display order. */
  unitOrder: string[];
  unitById: Map<string, ReviewUnit>;
  fileByPath: Map<string, FileModel>;
}

type Viewed = Record<string, string>;

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** Sibling order used by both the file tree and the diff list: directories first, then natural name order. */
export function compareNames(a: string, aIsDir: boolean, b: string, bIsDir: boolean): number {
  if (aIsDir !== bIsDir) return aIsDir ? -1 : 1;
  return collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
}

/**
 * Compares two tree entries given as path segments; the last segment is a
 * directory when `isDirectory` is set. Used as the file tree's comparator.
 */
export function compareTreeEntries(
  a: { segments: readonly string[]; isDirectory: boolean },
  b: { segments: readonly string[]; isDirectory: boolean },
): number {
  const length = Math.min(a.segments.length, b.segments.length);
  for (let i = 0; i < length; i++) {
    if (a.segments[i] === b.segments[i]) continue;
    const aIsDir = i < a.segments.length - 1 || a.isDirectory;
    const bIsDir = i < b.segments.length - 1 || b.isDirectory;
    return compareNames(a.segments[i]!, aIsDir, b.segments[i]!, bIsDir);
  }
  return a.segments.length - b.segments.length;
}

export function comparePaths(a: string, b: string): number {
  return compareTreeEntries(
    { segments: a.split("/"), isDirectory: false },
    { segments: b.split("/"), isDirectory: false },
  );
}

export function buildReviewModel(files: ChangedFile[]): ReviewModel {
  const models = [...files]
    .sort((x, y) => comparePaths(x.path, y.path))
    .map((file) => ({ file, hunks: splitPatch(file.patch), units: reviewUnits(file) }));
  const unitById = new Map<string, ReviewUnit>();
  const unitOrder: string[] = [];
  for (const model of models) {
    for (const unit of model.units) {
      unitById.set(unit.id, unit);
      unitOrder.push(unit.id);
    }
  }
  return {
    files: models,
    unitOrder,
    unitById,
    fileByPath: new Map(models.map((m) => [m.file.path, m])),
  };
}

export function fileProgress(model: FileModel, viewed: Viewed) {
  const count = model.units.filter((u) => viewed[u.id]).length;
  return { viewed: count, total: model.units.length, complete: count === model.units.length };
}

export function totalProgress(model: ReviewModel, viewed: Viewed) {
  let viewedFiles = 0;
  for (const file of model.files) if (fileProgress(file, viewed).complete) viewedFiles++;
  return {
    viewedUnits: model.unitOrder.filter((id) => viewed[id]).length,
    totalUnits: model.unitOrder.length,
    viewedFiles,
    totalFiles: model.files.length,
  };
}

/**
 * Finds the unit after (direction 1) or before (-1) `current` in `order`. With
 * `viewed`, viewed units are skipped; with `wrap`, the search continues from the
 * other end.
 */
export function nextUnit(
  order: string[],
  current: string | null,
  direction: 1 | -1,
  viewed?: Viewed,
  { wrap = false }: { wrap?: boolean } = {},
): string | null {
  if (order.length === 0) return null;
  const start = current === null ? (direction === 1 ? -1 : order.length) : order.indexOf(current);
  for (let step = 1; step <= order.length; step++) {
    let index = start + step * direction;
    if (index < 0 || index >= order.length) {
      if (!wrap) return null;
      index = (index + order.length) % order.length;
    }
    const id = order[index]!;
    if (!viewed || !viewed[id]) return id;
  }
  return null;
}
