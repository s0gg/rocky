import { getSingularPatch, type FileDiffMetadata } from "@pierre/diffs";
import type { ChangedFile } from "../../shared/types.ts";
import { stableHash } from "./hash.ts";

export interface PatchHunk {
  /** 0-based position within the file's patch. */
  index: number;
  /** The full `@@ -a,b +c,d @@ context` line. */
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  /** Text after the closing `@@` (usually the enclosing function). */
  context: string;
  /** Lines of the hunk including their prefix (` `, `+`, `-`, `\`). */
  body: string[];
  /** Header plus body, as it appears in the patch. */
  text: string;
}

/** A piece of a file that can be marked as viewed: one hunk, or the whole file when it has no hunks. */
export interface ReviewUnit {
  id: string;
  path: string;
  hunkIndex: number | null;
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;

export function splitPatch(patch: string | undefined): PatchHunk[] {
  if (!patch) return [];
  const lines = patch.split("\n");
  if (lines.at(-1) === "") lines.pop();

  const hunks: PatchHunk[] = [];
  let current: { header: string; match: RegExpExecArray; body: string[] } | null = null;
  const flush = () => {
    if (!current) return;
    const { header, match, body } = current;
    hunks.push({
      index: hunks.length,
      header,
      oldStart: Number(match[1]),
      oldLines: match[2] === undefined ? 1 : Number(match[2]),
      newStart: Number(match[3]),
      newLines: match[4] === undefined ? 1 : Number(match[4]),
      context: (match[5] ?? "").trim(),
      body,
      text: [header, ...body].join("\n"),
    });
  };

  for (const line of lines) {
    const match = HUNK_HEADER.exec(line);
    if (match) {
      flush();
      current = { header: line, match, body: [] };
    } else if (current) {
      current.body.push(line);
    }
  }
  flush();
  return hunks;
}

/**
 * Review-unit ids are derived from the changed lines only, so a hunk keeps its
 * "viewed" state when it merely shifts position or its surrounding context changes.
 */
export function reviewUnits(file: ChangedFile): ReviewUnit[] {
  const hunks = splitPatch(file.patch);
  if (hunks.length === 0) {
    return [
      {
        id: stableHash(`file\0${file.path}\0${file.status}\0${file.blobSha ?? ""}`),
        path: file.path,
        hunkIndex: null,
      },
    ];
  }
  const seen = new Map<string, number>();
  return hunks.map((hunk) => {
    const changes = hunk.body.filter((l) => l.startsWith("+") || l.startsWith("-")).join("\n");
    const key = `hunk\0${file.path}\0${changes}`;
    const occurrence = seen.get(key) ?? 0;
    seen.set(key, occurrence + 1);
    return {
      id: stableHash(`${key}\0${occurrence}`),
      path: file.path,
      hunkIndex: hunk.index,
    };
  });
}

export function buildFilePatch(
  file: ChangedFile,
  hunks: PatchHunk[] = splitPatch(file.patch),
): string {
  const oldPath = file.previousPath ?? file.path;
  const newPath = file.path;
  const header = [`diff --git a/${oldPath} b/${newPath}`];
  if (file.status === "added") header.push("new file mode 100644");
  if (file.status === "removed") header.push("deleted file mode 100644");
  if (file.previousPath && file.previousPath !== file.path) {
    const pure = hunks.length === 0;
    header.push(`similarity index ${pure ? 100 : 90}%`);
    header.push(`rename from ${oldPath}`, `rename to ${newPath}`);
  }
  if (hunks.length > 0) {
    header.push(file.status === "added" ? "--- /dev/null" : `--- a/${oldPath}`);
    header.push(file.status === "removed" ? "+++ /dev/null" : `+++ b/${newPath}`);
  }
  return [...header, ...hunks.map((h) => h.text)].join("\n") + "\n";
}

export function toFileDiff(file: ChangedFile): FileDiffMetadata {
  return withCacheKey(getSingularPatch(buildFilePatch(file)), file, "all");
}

export function toHunkDiff(file: ChangedFile, hunk: PatchHunk): FileDiffMetadata {
  return withCacheKey(getSingularPatch(buildFilePatch(file, [hunk])), file, String(hunk.index));
}

/** The content of a file whose diff holds all of it, because it was added or deleted. */
export function wholeFile(file: ChangedFile): string | null {
  const side = file.status === "added" ? "RIGHT" : file.status === "removed" ? "LEFT" : null;
  const [hunk] = splitPatch(file.patch);
  return side && hunk ? hunkLines(hunk, side, 1, Infinity).join("\n") : null;
}

function withCacheKey(diff: FileDiffMetadata, file: ChangedFile, part: string): FileDiffMetadata {
  diff.cacheKey = stableHash(`${file.path}\0${file.blobSha ?? ""}\0${file.patch ?? ""}\0${part}`);
  return diff;
}

/**
 * Lines of `hunk` on one side whose line numbers fall within [start, end],
 * without the diff prefix. Used to prefill suggestion blocks.
 */
export function hunkLines(
  hunk: PatchHunk,
  side: "LEFT" | "RIGHT",
  start: number,
  end: number,
): string[] {
  const out: string[] = [];
  let oldLine = hunk.oldStart;
  let newLine = hunk.newStart;
  for (const line of hunk.body) {
    const mark = line[0];
    if (mark === "\\") continue;
    const onOld = mark !== "+";
    const onNew = mark !== "-";
    const current = side === "LEFT" ? oldLine : newLine;
    if ((side === "LEFT" ? onOld : onNew) && current >= start && current <= end)
      out.push(line.slice(1));
    if (onOld) oldLine++;
    if (onNew) newLine++;
  }
  return out;
}
