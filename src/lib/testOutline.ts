import { rustTests } from "./testOutlineRust.ts";
import { scriptTests } from "./testOutlineScript.ts";

/** Lines count from 1. */
export interface TestLines {
  /** Line of the name. */
  line: number;
  /** First and last line, including the attributes of a Rust test. */
  startLine: number;
  endLine: number;
}

/** A test case, or a group of them (a `describe` block or a Rust module). */
export interface TestNode extends TestLines {
  kind: "group" | "test";
  /** Parts only known at run time are written `${…}`. */
  name: string;
  mode?: "skip" | "todo" | "only";
  /** The code that names it, to recognize it in an older version of the file. */
  key: string;
  /**
   * For a row of a parameterized test, the name and function shared by the
   * rows; the node's own lines are then those of the row.
   */
  body?: TestLines;
  children: TestNode[];
}

const RUST_FILE = /\.rs$/;
const SCRIPT_FILE = /\.[cm]?[jt]sx?$/;
const TEST_PATH = /(?:^|[/._-])(?:tests?|specs?|e2e|cy)(?=[/._-])/i;

/**
 * Whether a file is worth reading for tests. Scripts keep tests in files or
 * folders named after them; Rust keeps unit tests next to the code.
 */
export function mayContainTests(path: string): boolean {
  return RUST_FILE.test(path) || (SCRIPT_FILE.test(path) && TEST_PATH.test(path));
}

/** The tests a file defines, in source order and nested in their groups. */
export function testOutline(path: string, source: string): TestNode[] {
  if (!mayContainTests(path)) return [];
  const lineAt = lineLookup(source);
  return RUST_FILE.test(path) ? rustTests(source, lineAt) : scriptTests(path, source, lineAt);
}

export function countTests(nodes: readonly TestNode[]): number {
  return nodes.reduce((n, node) => n + Number(node.kind === "test") + countTests(node.children), 0);
}

/** Gives the line of an offset in the source. */
export type LineLookup = (offset: number) => number;

function lineLookup(source: string): LineLookup {
  const starts = [0];
  for (let i = source.indexOf("\n"); i >= 0; i = source.indexOf("\n", i + 1)) starts.push(i + 1);
  return (offset) => {
    let low = 0;
    let high = starts.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (starts[middle]! <= offset) low = middle + 1;
      else high = middle;
    }
    return low;
  };
}
