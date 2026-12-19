// What a file row in the sidebar tree shows besides its name: comments on the
// file and whether it has been viewed.

import type { FileTreeRowAttributes, FileTreeRowDecoration } from "@pierre/trees";
import type { ReviewThread } from "../../shared/types.ts";

/** Sprite symbol for the comment icon (Primer's comment octicon). */
export const COMMENT_ICON = { name: "rocky-comment", width: 12, height: 12, viewBox: "0 0 16 16" };

export const TREE_SPRITE_SHEET = `<svg xmlns="http://www.w3.org/2000/svg" style="display:none">
  <symbol id="rocky-comment" viewBox="0 0 16 16"><path fill="currentColor" d="M1 2.75C1 1.784 1.784 1 2.75 1h10.5c.966 0 1.75.784 1.75 1.75v7.5A1.75 1.75 0 0 1 13.25 12H9.06l-2.573 2.573A1.458 1.458 0 0 1 4 13.543V12H2.75A1.75 1.75 0 0 1 1 10.25Zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h2a.75.75 0 0 1 .75.75v2.19l2.72-2.72a.749.749 0 0 1 .53-.22h4.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25Z"/></symbol>
</svg>`;

/**
 * Styles added to the tree. The status never shrinks: when space runs out the
 * name is truncated instead (by default the name won and the status vanished).
 * Viewed files are dimmed so the ones left to review stand out.
 */
export const TREE_CSS = `
[data-item-section="decoration"] { flex: none; margin-inline-start: auto; overflow: visible; }
[data-item-section="decoration"] > span { overflow: visible; gap: 2px; }
[data-item-section="decoration"] svg { flex: none; }
[data-rocky-comments="unresolved"] [data-item-section="decoration"] svg { color: var(--color-attention); }
[data-rocky-viewed="true"] > [data-item-section="icon"],
[data-rocky-viewed="true"] > [data-item-section="content"] > :first-child { opacity: 0.55; }
`;

const SUCCESS = "var(--color-success)";
const ATTENTION = "var(--color-attention)";

type Part = { text: string; color?: string };

export interface FileRowStatus {
  decoration: FileTreeRowDecoration | null;
  attributes: FileTreeRowAttributes;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function fileRowStatus({
  progress,
  threads,
  drafts,
}: {
  progress: { viewed: number; total: number; complete: boolean };
  threads: readonly ReviewThread[];
  /** Local drafts of new threads on the file. */
  drafts: number;
}): FileRowStatus {
  const attributes: FileTreeRowAttributes = {};
  const parts: Part[] = [];
  const labels: string[] = [];

  const comments = threads.length + drafts;
  if (comments > 0) {
    const unresolved = threads.filter((t) => !t.isResolved).length;
    attributes["data-rocky-comments"] = unresolved > 0 ? "unresolved" : "settled";
    parts.push(
      unresolved > 0 ? { text: String(comments), color: ATTENTION } : { text: String(comments) },
    );
    labels.push(
      [
        threads.length > 0 && plural(threads.length, "thread"),
        unresolved > 0 && `${unresolved} unresolved`,
        drafts > 0 && plural(drafts, "draft"),
      ]
        .filter(Boolean)
        .join(", "),
    );
  }

  const gap = parts.length > 0 ? " " : "";
  if (progress.complete) {
    attributes["data-rocky-viewed"] = "true";
    parts.push({ text: `${gap}✓`, color: SUCCESS });
    labels.push("Viewed");
  } else if (progress.viewed > 0) {
    parts.push({ text: `${gap}${progress.viewed}/${progress.total}` });
    labels.push(`${progress.viewed} of ${progress.total} hunks viewed`);
  }

  if (parts.length === 0) return { decoration: null, attributes };
  const label = labels.join("; ");
  return {
    decoration: {
      text: label,
      title: label,
      ...(comments > 0 ? { leadingIcon: COMMENT_ICON } : {}),
      parts,
    },
    attributes,
  };
}

/** Status of a folder row: a check once every file inside has been viewed. */
export function directoryRowStatus(
  files: readonly { viewed: number; total: number; complete: boolean }[],
): FileRowStatus {
  if (files.length === 0 || !files.every((f) => f.complete)) {
    return { decoration: null, attributes: {} };
  }
  return {
    decoration: {
      text: "All files viewed",
      title: "All files viewed",
      parts: [{ text: "✓", color: SUCCESS }],
    },
    attributes: { "data-rocky-viewed": "true" },
  };
}
