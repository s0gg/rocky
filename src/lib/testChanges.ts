import type { DiffSide } from "../../shared/types.ts";
import { hunkContains } from "./annotations.ts";
import type { PatchHunk } from "./patch.ts";
import type { TestLines, TestNode } from "./testOutline.ts";

/** Blank lines and lines like `});`, which a diff may pair up with those of a neighboring test. */
const INSIGNIFICANT = /^[\s)\]};,]*$/;

type Change = "new" | "changed" | null;

/** What a diff does to a test of the new file: adds it, changes part of it, or nothing (null). */
export function testChange(
  { key, body, ...own }: Pick<TestNode, keyof TestLines | "key" | "body">,
  hunks: readonly PatchHunk[],
): Change {
  const change = linesChange(own, hunks);
  // Written anew, but the test was there before: it was moved, indented or edited.
  if (change === "new" && wasRemoved(key, hunks)) return "changed";
  return change ?? (body && linesChange(body, hunks) ? "changed" : null);
}

function wasRemoved(key: string, hunks: readonly PatchHunk[]): boolean {
  return hunks.some((hunk) =>
    hunk.body.some((text) => {
      const at = text.startsWith("-") ? text.indexOf(key) : -1;
      return at > 0 && !/\w/.test(text[at + key.length] ?? "");
    }),
  );
}

function linesChange({ startLine, endLine }: TestLines, hunks: readonly PatchHunk[]): Change {
  let added = false;
  let removed = false;
  let kept = false;
  let seen = 0;
  for (const hunk of hunks) {
    let line = hunk.newStart;
    let removing = false;
    /** The removed lines start by closing the test above, so they were not part of it. */
    let removesNeighbor = false;
    for (const text of hunk.body) {
      const mark = text[0];
      if (mark === "\\") continue;
      const significant = !INSIGNIFICANT.test(text.slice(1));
      if (mark === "-") {
        if (!removing) removesNeighbor = !significant && text.length > 1;
        removing = true;
        if (significant && !removesNeighbor && startLine < line && line <= endLine) removed = true;
        continue;
      }
      removing = false;
      if (startLine <= line && line <= endLine) {
        seen++;
        if (significant && mark === "+") added = true;
        else if (significant) kept = true;
      }
      line++;
    }
  }
  if (!added && !removed) return null;
  return added && !kept && seen === endLine - startLine + 1 ? "new" : "changed";
}

/** Where the diff shows a test: its name if possible, else the first of its lines in a hunk. */
export function findTestLine(
  { line, startLine, endLine, body }: TestLines & { body?: TestLines },
  hunks: readonly PatchHunk[],
  side: DiffSide,
): { hunk: number; line: number } | null {
  const named = hunks.find((hunk) => hunkContains(hunk, side, line));
  if (named) return { hunk: named.index, line };
  for (const hunk of hunks) {
    const first = Math.max(startLine, side === "LEFT" ? hunk.oldStart : hunk.newStart);
    if (first <= endLine && hunkContains(hunk, side, first))
      return { hunk: hunk.index, line: first };
  }
  return body ? findTestLine(body, hunks, side) : null;
}
