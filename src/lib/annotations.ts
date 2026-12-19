import type { DiffLineAnnotation, SelectedLineRange } from "@pierre/diffs";
import type { DiffSide, ReviewThread, ThreadDraft } from "../../shared/types.ts";
import type { PatchHunk } from "./patch.ts";
import { reactionsKey } from "./reactions.ts";
import type { ReviewModel } from "./reviewModel.ts";

/** What an inline annotation row in the diff shows. */
export type ReviewAnnotation =
  | { kind: "thread"; thread: ReviewThread }
  | { kind: "draft"; draft: ThreadDraft }
  | { kind: "composer"; side: DiffSide; line: number; startLine?: number; startSide?: DiffSide }
  | { kind: "file-notes"; threads: ReviewThread[]; drafts: ThreadDraft[] };

export type ReviewLineAnnotation = DiffLineAnnotation<ReviewAnnotation>;

export const toAnnotationSide = (side: DiffSide) => (side === "LEFT" ? "deletions" : "additions");
export const toDiffSide = (side: "deletions" | "additions"): DiffSide =>
  side === "deletions" ? "LEFT" : "RIGHT";

export function hunkContains(hunk: PatchHunk, side: DiffSide, line: number): boolean {
  const start = side === "LEFT" ? hunk.oldStart : hunk.newStart;
  const count = side === "LEFT" ? hunk.oldLines : hunk.newLines;
  return line >= start && line < start + count;
}

export interface PlacedAnnotations {
  /** Inline annotations keyed by hunk index. */
  byHunk: Map<number, ReviewLineAnnotation[]>;
  /** Items that have no line inside the shown hunks (file comments, outdated, other side). */
  fileLevel: { threads: ReviewThread[]; drafts: ThreadDraft[] };
}

export function placeAnnotations(
  hunks: PatchHunk[],
  threads: ReviewThread[],
  drafts: ThreadDraft[],
  { leftSide }: { leftSide: boolean },
): PlacedAnnotations {
  const byHunk = new Map<number, ReviewLineAnnotation[]>();
  const fileLevel: PlacedAnnotations["fileLevel"] = { threads: [], drafts: [] };

  const place = (
    side: DiffSide | undefined,
    line: number | null | undefined,
    metadata: ReviewAnnotation,
  ) => {
    if (!side || !line || (side === "LEFT" && !leftSide)) return false;
    const hunk = hunks.find((h) => hunkContains(h, side, line));
    if (!hunk) return false;
    const list = byHunk.get(hunk.index) ?? [];
    // DiffLineAnnotation distributes over the metadata union, so widen explicitly.
    list.push({ side: toAnnotationSide(side), lineNumber: line, metadata } as ReviewLineAnnotation);
    byHunk.set(hunk.index, list);
    return true;
  };

  for (const thread of threads) {
    const placed =
      thread.subjectType === "LINE" &&
      place(thread.diffSide, thread.line, { kind: "thread", thread });
    if (!placed) fileLevel.threads.push(thread);
  }
  for (const draft of drafts) {
    const placed =
      draft.subjectType === "LINE" && place(draft.side, draft.line, { kind: "draft", draft });
    if (!placed) fileLevel.drafts.push(draft);
  }
  return { byHunk, fileLevel };
}

export interface ThreadLocation {
  path: string;
  /** The hunk that shows the thread's line, or null when the thread only fits at file level. */
  unitId: string | null;
  /** The thread's lines within that hunk. */
  range: SelectedLineRange | null;
}

/** Where a review thread appears in the diff, using the same rules as `placeAnnotations`. */
export function locateThread(
  review: ReviewModel,
  thread: ReviewThread,
  { leftSide }: { leftSide: boolean },
): ThreadLocation | null {
  const file = review.fileByPath.get(thread.path);
  if (!file) return null;
  const { diffSide: side, line } = thread;
  if (thread.subjectType === "LINE" && side && line && (side === "RIGHT" || leftSide)) {
    const hunk = file.hunks.find((h) => hunkContains(h, side, line));
    const unit = hunk && file.units[hunk.index];
    if (unit) {
      return {
        path: thread.path,
        unitId: unit.id,
        range: {
          start: thread.startLine ?? line,
          end: line,
          side: toAnnotationSide(thread.startDiffSide ?? side),
          endSide: toAnnotationSide(side),
        },
      };
    }
  }
  return { path: thread.path, unitId: null, range: null };
}

/** What a thread looks like, for keys that must change whenever its drawing would. */
function threadSignature(thread: ReviewThread): string {
  const comments = thread.comments.map((c) => `${c.id}~${reactionsKey(c.reactions)}`).join(",");
  return `${thread.id}:${thread.isResolved}:${comments}`;
}

/**
 * Identifies an annotation's content. The diff view only draws an item's
 * annotations again when these keys change.
 */
export function annotationKey(annotation: ReviewLineAnnotation): string {
  const meta = annotation.metadata;
  const at = `${annotation.side}:${annotation.lineNumber}`;
  switch (meta.kind) {
    case "thread":
      return `${at}:t:${threadSignature(meta.thread)}`;
    case "draft":
      return `${at}:d:${meta.draft.id}:${meta.draft.updatedAt}`;
    case "composer":
      return `${at}:c:${meta.startLine ?? ""}`;
    case "file-notes":
      return `${at}:f:${meta.threads.map(threadSignature).join(";")}:${meta.drafts
        .map((d) => d.updatedAt)
        .join(".")}`;
  }
}
