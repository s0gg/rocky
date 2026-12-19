import { describe, expect, it } from "vite-plus/test";
import { computePatch, isBinaryText, patienceLineOps, type LineOp } from "./computePatch.ts";

const lines = (n: number, prefix = "line") =>
  Array.from({ length: n }, (_, i) => `${prefix} ${i + 1}`).join("\n") + "\n";

/** Applies a GitHub-style patch (hunks only) to `old`, to check that a patch is correct. */
function applyPatch(old: string, patch: string): string {
  const source = old === "" ? [] : old.split("\n");
  const hasEol = old === "" || old.endsWith("\n");
  if (hasEol && source.length > 0) source.pop();
  const out: string[] = [];
  let cursor = 0;
  let newEol = hasEol;
  let last: "old" | "new" | "both" = "both";
  for (const line of patch.split("\n")) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/.exec(line);
    if (header) {
      const start = Number(header[1]);
      const count = header[2] === undefined ? 1 : Number(header[2]);
      const firstIndex = count === 0 ? start : start - 1;
      out.push(...source.slice(cursor, firstIndex));
      cursor = firstIndex;
      newEol = hasEol;
      continue;
    }
    const kind = line[0];
    const text = line.slice(1);
    if (kind === " ") {
      expect(source[cursor]).toBe(text);
      out.push(text);
      cursor++;
      last = "both";
    } else if (kind === "-") {
      expect(source[cursor]).toBe(text);
      cursor++;
      last = "old";
    } else if (kind === "+") {
      out.push(text);
      newEol = true;
      last = "new";
    } else if (kind === "\\") {
      if (last !== "old") newEol = false;
    }
  }
  out.push(...source.slice(cursor));
  if (cursor < source.length) newEol = hasEol;
  if (out.length === 0) return "";
  return out.join("\n") + (newEol ? "\n" : "");
}

describe("computePatch", () => {
  it("returns an empty patch for identical contents", () => {
    expect(computePatch("a\nb\n", "a\nb\n")).toEqual({ patch: "", additions: 0, deletions: 0 });
  });

  it("writes hunks with three lines of context like git", () => {
    const old = lines(10);
    const next = old.replace("line 5\n", "line five\n");
    expect(computePatch(old, next)).toEqual({
      patch: [
        "@@ -2,7 +2,7 @@",
        " line 2",
        " line 3",
        " line 4",
        "-line 5",
        "+line five",
        " line 6",
        " line 7",
        " line 8",
      ].join("\n"),
      additions: 1,
      deletions: 1,
    });
  });

  it("omits the line count when a range has exactly one line", () => {
    expect(computePatch("a\n", "b\n").patch).toBe("@@ -1 +1 @@\n-a\n+b");
  });

  it("describes added and removed files", () => {
    expect(computePatch("", "a\nb\n")).toEqual({
      patch: "@@ -0,0 +1,2 @@\n+a\n+b",
      additions: 2,
      deletions: 0,
    });
    expect(computePatch("a\nb\n", "")).toEqual({
      patch: "@@ -1,2 +0,0 @@\n-a\n-b",
      additions: 0,
      deletions: 2,
    });
  });

  it("marks lines without a trailing newline", () => {
    expect(computePatch("a\nb", "a\nb\n").patch).toBe(
      "@@ -1,2 +1,2 @@\n a\n-b\n\\ No newline at end of file\n+b",
    );
    expect(computePatch("a\n", "a\nb").patch).toBe(
      "@@ -1 +1,2 @@\n a\n+b\n\\ No newline at end of file",
    );
    expect(computePatch("x\na", "y\na").patch).toBe(
      "@@ -1,2 +1,2 @@\n-x\n+y\n a\n\\ No newline at end of file",
    );
  });

  it("splits distant changes into separate hunks and merges close ones", () => {
    const old = lines(30);
    const far = old.replace("line 3\n", "LINE 3\n").replace("line 25\n", "LINE 25\n");
    const farHunks = computePatch(old, far)
      .patch.split("\n")
      .filter((l) => l.startsWith("@@"));
    expect(farHunks).toEqual(["@@ -1,6 +1,6 @@", "@@ -22,7 +22,7 @@"]);

    const near = old.replace("line 3\n", "LINE 3\n").replace("line 9\n", "LINE 9\n");
    const nearHunks = computePatch(old, near)
      .patch.split("\n")
      .filter((l) => l.startsWith("@@"));
    expect(nearHunks).toEqual(["@@ -1,12 +1,12 @@"]);
  });

  it("produces patches that turn the old contents into the new ones", () => {
    const cases: Array<[string, string]> = [
      [lines(40), lines(40).replace("line 1\n", "").replace("line 40\n", "line 40\nline 41\n")],
      ["a\nb\nc", "c\nb\na"],
      ["", "only"],
      ["only", ""],
      [lines(12), lines(12, "other")],
    ];
    for (const [old, next] of cases) {
      expect(applyPatch(old, computePatch(old, next).patch)).toBe(next);
    }
  });

  it("falls back to a fast diff when the exact diff takes too long", () => {
    // Shuffled, mostly unique lines make Myers' algorithm slow; the fallback must still be correct.
    const old =
      Array.from({ length: 4000 }, (_, i) => `row ${(i * 7919) % 4001}`).join("\n") + "\n";
    const next =
      Array.from({ length: 4000 }, (_, i) =>
        i % 3 === 0 ? `new ${i}` : `row ${(i * 7919) % 4001}`,
      )
        .reverse()
        .join("\n") + "\n";
    const started = performance.now();
    const result = computePatch(old, next, { timeoutMs: 1 });
    expect(performance.now() - started).toBeLessThan(5000);
    expect(applyPatch(old, result.patch)).toBe(next);
  });
});

describe("patienceLineOps", () => {
  const apply = (a: string[], b: string[], ops: LineOp[]) => {
    const out: string[] = [];
    let i = 0;
    let j = 0;
    for (const op of ops) {
      if (op.kind === "equal") {
        for (let k = 0; k < op.count; k++) expect(a[i + k]).toBe(b[j + k]);
        out.push(...a.slice(i, i + op.count));
        i += op.count;
        j += op.count;
      } else if (op.kind === "delete") {
        i += op.count;
      } else {
        out.push(...b.slice(j, j + op.count));
        j += op.count;
      }
    }
    expect(i).toBe(a.length);
    return out;
  };

  it("keeps unique lines as anchors around moved blocks", () => {
    const a = ["fn a() {", "  x", "}", "fn b() {", "  y", "}"];
    const b = ["fn b() {", "  y", "}", "fn a() {", "  x", "}"];
    const ops = patienceLineOps(a, b);
    expect(apply(a, b, ops)).toEqual(b);
    const kept = ops.filter((op) => op.kind === "equal").reduce((n, op) => n + op.count, 0);
    expect(kept).toBeGreaterThanOrEqual(3);
  });

  it("deletes before inserting within a replaced block", () => {
    expect(patienceLineOps(["a", "x", "b"], ["a", "y", "b"])).toEqual([
      { kind: "equal", count: 1 },
      { kind: "delete", count: 1 },
      { kind: "insert", count: 1 },
      { kind: "equal", count: 1 },
    ]);
  });

  it("handles inputs with no common lines and deeply nested anchors", () => {
    expect(patienceLineOps(["a"], ["b"])).toEqual([
      { kind: "delete", count: 1 },
      { kind: "insert", count: 1 },
    ]);
    const a = Array.from({ length: 20000 }, (_, i) => `u${i}`);
    const b = [...a].reverse();
    expect(apply(a, b, patienceLineOps(a, b))).toEqual(b);
  });
});

describe("isBinaryText", () => {
  it("detects NUL characters near the start", () => {
    expect(isBinaryText("\u0089PNG\r\n\u001a\n\u0000\u0000\u0000\rIHDR")).toBe(true);
    expect(isBinaryText("plain text\n")).toBe(false);
    expect(isBinaryText("x".repeat(10000) + "\u0000")).toBe(false);
  });
});
