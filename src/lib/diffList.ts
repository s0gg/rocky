import type { FileDiffMetadata } from "@pierre/diffs";
import type { ChangedFile } from "../../shared/types.ts";
import { toFileDiff, toHunkDiff } from "./patch.ts";
import { fileProgress, type FileModel, type ReviewModel } from "./reviewModel.ts";

export type DiffListEntry =
  | { kind: "file"; id: string; file: ChangedFile; model: FileModel; open: boolean }
  | {
      kind: "hunk";
      id: string;
      file: ChangedFile;
      model: FileModel;
      hunkIndex: number;
      unitId: string;
      collapsed: boolean;
    };

export interface LayoutOverrides {
  /** Manual open (true) / closed (false) state per file path. */
  fileOpen?: ReadonlyMap<string, boolean>;
  /** Manual expanded (true) / collapsed (false) state per hunk unit id. */
  hunkOpen?: ReadonlyMap<string, boolean>;
  /** Only lay out this file. */
  onlyPath?: string;
}

const FILE_PREFIX = "file:";
const HUNK_PREFIX = "hunk:";

export const fileItemId = (path: string) => `${FILE_PREFIX}${path}`;
export const hunkItemId = (unitId: string) => `${HUNK_PREFIX}${unitId}`;

export function parseItemId(
  id: string,
): { kind: "file"; path: string } | { kind: "hunk"; unitId: string } | null {
  if (id.startsWith(FILE_PREFIX)) return { kind: "file", path: id.slice(FILE_PREFIX.length) };
  if (id.startsWith(HUNK_PREFIX)) return { kind: "hunk", unitId: id.slice(HUNK_PREFIX.length) };
  return null;
}

/**
 * The diff list shows a header row per file followed by one item per hunk.
 * Viewed hunks collapse to their header; fully viewed files hide their hunks,
 * unless the user opened them explicitly.
 */
export function layoutDiffList(
  review: ReviewModel,
  viewed: Record<string, string>,
  overrides: LayoutOverrides = {},
): DiffListEntry[] {
  const entries: DiffListEntry[] = [];
  for (const model of review.files) {
    const { file } = model;
    if (overrides.onlyPath !== undefined && file.path !== overrides.onlyPath) continue;
    const open = overrides.fileOpen?.get(file.path) ?? !fileProgress(model, viewed).complete;
    entries.push({ kind: "file", id: fileItemId(file.path), file, model, open });
    if (!open) continue;
    for (const hunk of model.hunks) {
      const unitId = model.units[hunk.index]!.id;
      const collapsed = !(overrides.hunkOpen?.get(unitId) ?? !viewed[unitId]);
      entries.push({
        kind: "hunk",
        id: hunkItemId(unitId),
        file,
        model,
        hunkIndex: hunk.index,
        unitId,
        collapsed,
      });
    }
  }
  return entries;
}

function headerDiff(file: ChangedFile): FileDiffMetadata {
  // A header row never renders lines, so skip parsing the hunks.
  try {
    return toFileDiff({ ...file, patch: undefined });
  } catch {
    return toFileDiff(file);
  }
}

/**
 * Returns a lookup from item id to diff metadata for `review`. Results are
 * memoized so the viewer can reuse its highlighting across renders.
 */
export function createDiffCache(review: ReviewModel): (id: string) => FileDiffMetadata | undefined {
  const cache = new Map<string, FileDiffMetadata>();
  return (id) => {
    const cached = cache.get(id);
    if (cached) return cached;
    const parsed = parseItemId(id);
    let diff: FileDiffMetadata | undefined;
    if (parsed?.kind === "file") {
      const model = review.fileByPath.get(parsed.path);
      if (model) diff = headerDiff(model.file);
    } else if (parsed?.kind === "hunk") {
      const unit = review.unitById.get(parsed.unitId);
      const model = unit && review.fileByPath.get(unit.path);
      const hunk = unit?.hunkIndex != null ? model?.hunks[unit.hunkIndex] : undefined;
      if (model && hunk) diff = toHunkDiff(model.file, hunk);
    }
    if (diff) cache.set(id, diff);
    return diff;
  };
}
