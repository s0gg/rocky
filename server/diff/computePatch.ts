import { diffArrays, type ChangeObject } from "diff";

/** A run of lines that are kept, removed from the old text or added in the new one. */
export interface LineOp {
  kind: "equal" | "delete" | "insert";
  count: number;
}

export interface ComputedPatch {
  /** Hunks in the format of GitHub's `patch` field (no file headers); empty when nothing changed. */
  patch: string;
  additions: number;
  deletions: number;
}

const NO_NEWLINE = "\\ No newline at end of file";
/** Appended to a last line without a newline, so it never equals a line that has one. */
const NO_EOL_MARK = "\u0000";
/** Beyond this nesting the patience diff stops looking for anchors and replaces the block. */
const MAX_ANCHOR_DEPTH = 64;
/** Blocks without anchors up to this many lines are diffed exactly. */
const SMALL_BLOCK_LINES = 2000;

interface SplitText {
  lines: string[];
  /** What lines are compared by: the lines, with a mark on a last line that lacks its newline. */
  keys: string[];
  eol: boolean;
}

function splitLines(text: string): SplitText {
  if (text === "") return { lines: [], keys: [], eol: true };
  const lines = text.split("\n");
  const eol = lines.at(-1) === "";
  if (eol) lines.pop();
  const keys = eol ? lines : [...lines.slice(0, -1), lines.at(-1)! + NO_EOL_MARK];
  return { lines, keys, eol };
}

/** Text files never contain NUL; git uses the same test on the first 8000 bytes. */
export function isBinaryText(text: string): boolean {
  return text.slice(0, 8000).includes("\u0000");
}

/** Merges adjacent runs and orders each changed block as deletions, then insertions (like git). */
function normalize(ops: Iterable<LineOp>): LineOp[] {
  const out: LineOp[] = [];
  let deleted = 0;
  let inserted = 0;
  const flush = () => {
    if (deleted) out.push({ kind: "delete", count: deleted });
    if (inserted) out.push({ kind: "insert", count: inserted });
    deleted = inserted = 0;
  };
  for (const op of ops) {
    if (op.count === 0) continue;
    if (op.kind === "delete") deleted += op.count;
    else if (op.kind === "insert") inserted += op.count;
    else {
      flush();
      const last = out.at(-1);
      if (last?.kind === "equal") last.count += op.count;
      else out.push({ kind: "equal", count: op.count });
    }
  }
  flush();
  return out;
}

function fromChanges(changes: ChangeObject<string[]>[]): LineOp[] {
  return changes.map((change) => ({
    kind: change.added ? "insert" : change.removed ? "delete" : "equal",
    count: change.value.length,
  }));
}

/** Longest chain of pairs increasing in both coordinates; pairs come sorted by the first one. */
function longestIncreasing(pairs: Array<[number, number]>): Array<[number, number]> {
  const tails: number[] = [];
  const previous = new Array<number>(pairs.length).fill(-1);
  for (let k = 0; k < pairs.length; k++) {
    const value = pairs[k]![1];
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairs[tails[mid]!]![1] < value) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) previous[k] = tails[lo - 1]!;
    tails[lo] = k;
  }
  const chain: Array<[number, number]> = [];
  for (let k = tails.at(-1) ?? -1; k >= 0; k = previous[k]!) chain.push(pairs[k]!);
  return chain.reverse();
}

/** Lines occurring exactly once on each side, as aligned (old index, new index) anchors. */
function uniqueAnchors(
  a: string[],
  b: string[],
  [a0, a1, b0, b1]: [number, number, number, number],
): Array<[number, number]> {
  const seen = new Map<string, { inA: number; inB: number; ia: number; ib: number }>();
  for (let i = a0; i < a1; i++) {
    const entry = seen.get(a[i]!);
    if (entry) entry.inA++;
    else seen.set(a[i]!, { inA: 1, inB: 0, ia: i, ib: -1 });
  }
  for (let j = b0; j < b1; j++) {
    const entry = seen.get(b[j]!);
    if (entry) {
      entry.inB++;
      entry.ib = j;
    }
  }
  // Map order is insertion order, so the pairs are already sorted by old index.
  const pairs: Array<[number, number]> = [];
  for (const entry of seen.values()) {
    if (entry.inA === 1 && entry.inB === 1) pairs.push([entry.ia, entry.ib]);
  }
  return longestIncreasing(pairs);
}

/**
 * Patience diff: aligns lines that are unique on both sides, then recurses
 * between them. Runs in roughly linear time, unlike Myers' algorithm, at the
 * cost of a less minimal result for blocks without unique lines.
 */
export function patienceLineOps(a: string[], b: string[]): LineOp[] {
  const ops: LineOp[] = [];

  const replace = (a0: number, a1: number, b0: number, b1: number) => {
    const aLength = a1 - a0;
    const bLength = b1 - b0;
    if (aLength > 0 && bLength > 0 && aLength + bLength <= SMALL_BLOCK_LINES) {
      const exact = diffArrays(a.slice(a0, a1), b.slice(b0, b1), { timeout: 100 });
      if (exact) {
        ops.push(...fromChanges(exact));
        return;
      }
    }
    ops.push({ kind: "delete", count: aLength }, { kind: "insert", count: bLength });
  };

  const walk = (aLo: number, aHi: number, bLo: number, bHi: number, depth: number) => {
    let prefix = 0;
    while (aLo + prefix < aHi && bLo + prefix < bHi && a[aLo + prefix] === b[bLo + prefix]) {
      prefix++;
    }
    let suffix = 0;
    while (
      aHi - suffix > aLo + prefix &&
      bHi - suffix > bLo + prefix &&
      a[aHi - 1 - suffix] === b[bHi - 1 - suffix]
    ) {
      suffix++;
    }
    ops.push({ kind: "equal", count: prefix });
    const a0 = aLo + prefix;
    const a1 = aHi - suffix;
    const b0 = bLo + prefix;
    const b1 = bHi - suffix;
    const anchors =
      a0 < a1 && b0 < b1 && depth < MAX_ANCHOR_DEPTH ? uniqueAnchors(a, b, [a0, a1, b0, b1]) : [];
    if (anchors.length === 0) {
      replace(a0, a1, b0, b1);
    } else {
      let i = a0;
      let j = b0;
      for (const [ia, ib] of anchors) {
        walk(i, ia, j, ib, depth + 1);
        ops.push({ kind: "equal", count: 1 });
        i = ia + 1;
        j = ib + 1;
      }
      walk(i, a1, j, b1, depth + 1);
    }
    ops.push({ kind: "equal", count: suffix });
  };

  walk(0, a.length, 0, b.length, 0);
  return normalize(ops);
}

/** Minimal line diff (Myers), or a patience diff when that takes longer than `timeoutMs`. */
function lineOps(a: string[], b: string[], timeoutMs: number): LineOp[] {
  const exact = diffArrays(a, b, { timeout: timeoutMs });
  return exact ? normalize(fromChanges(exact)) : patienceLineOps(a, b);
}

const range = (start: number, count: number) => (count === 1 ? `${start}` : `${start},${count}`);

/** Computes a unified diff between two texts, in the shape GitHub returns in `patch`. */
export function computePatch(
  oldText: string,
  newText: string,
  { context = 3, timeoutMs = 1000 }: { context?: number; timeoutMs?: number } = {},
): ComputedPatch {
  const a = splitLines(oldText);
  const b = splitLines(newText);
  const ops = lineOps(a.keys, b.keys, timeoutMs);

  interface Row {
    kind: " " | "-" | "+";
    /** Old-side index of this line, or of the next old line for an insertion. */
    ai: number;
    /** New-side index of this line, or of the next new line for a deletion. */
    bi: number;
  }
  const rows: Row[] = [];
  let ai = 0;
  let bi = 0;
  let additions = 0;
  let deletions = 0;
  for (const op of ops) {
    for (let k = 0; k < op.count; k++) {
      if (op.kind === "equal") rows.push({ kind: " ", ai: ai++, bi: bi++ });
      else if (op.kind === "delete") rows.push({ kind: "-", ai: ai++, bi });
      else rows.push({ kind: "+", ai, bi: bi++ });
    }
    if (op.kind === "delete") deletions += op.count;
    if (op.kind === "insert") additions += op.count;
  }

  const out: string[] = [];
  const lastOld = a.lines.length - 1;
  const lastNew = b.lines.length - 1;
  let k = 0;
  while (k < rows.length) {
    if (rows[k]!.kind === " ") {
      k++;
      continue;
    }
    // Extend the hunk while the next change is close enough for the contexts to touch.
    let lastChange = k;
    let m = k + 1;
    while (m < rows.length) {
      if (rows[m]!.kind !== " ") {
        lastChange = m++;
        continue;
      }
      let run = m;
      while (run < rows.length && rows[run]!.kind === " ") run++;
      if (run === rows.length || run - m > 2 * context) break;
      m = run;
    }
    const start = Math.max(0, k - context);
    const stop = Math.min(rows.length, lastChange + 1 + context);
    const hunk = rows.slice(start, stop);
    const oldCount = hunk.filter((row) => row.kind !== "+").length;
    const newCount = hunk.filter((row) => row.kind !== "-").length;
    const oldStart = hunk[0]!.ai + (oldCount > 0 ? 1 : 0);
    const newStart = hunk[0]!.bi + (newCount > 0 ? 1 : 0);
    out.push(`@@ -${range(oldStart, oldCount)} +${range(newStart, newCount)} @@`);
    for (const row of hunk) {
      if (row.kind === "+") {
        out.push(`+${b.lines[row.bi]}`);
        if (row.bi === lastNew && !b.eol) out.push(NO_NEWLINE);
      } else {
        out.push(`${row.kind}${a.lines[row.ai]}`);
        if (row.ai === lastOld && !a.eol) out.push(NO_NEWLINE);
      }
    }
    k = stop;
  }
  return { patch: out.join("\n"), additions, deletions };
}
