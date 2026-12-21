import { describe, expect, it } from "vite-plus/test";
import { splitPatch } from "./patch.ts";
import { findTestLine, testChange } from "./testChanges.ts";

const at = (startLine: number, endLine: number, line = startLine) => ({
  startLine,
  endLine,
  line,
  key: '"x"',
});

describe("testChange", () => {
  it("tells new, changed and untouched tests apart", () => {
    const hunks = splitPatch(
      [
        "@@ -1,8 +1,12 @@",
        ' test("a", () => {', // 1
        "-  old();",
        "+  new();", // 2
        " });", // 3
        " ", // 4
        '+test("b", () => {', // 5
        "+  added();", // 6
        "+});", // 7
        "+", // 8
        ' test("c", () => {', // 9
        "   same();", // 10
        " });", // 11
      ].join("\n"),
    );
    expect(testChange(at(1, 3), hunks)).toBe("changed");
    expect(testChange(at(5, 7), hunks)).toBe("new");
    expect(testChange(at(9, 11), hunks)).toBeNull();
    // Beyond the hunk.
    expect(testChange(at(20, 30), hunks)).toBeNull();
  });

  it("is not misled when the diff pairs up the closing lines of neighbors", () => {
    const added = splitPatch(
      [
        "@@ -1,3 +1,7 @@",
        ' test("a", () => {', // 1
        "   same();", // 2
        "+});", // 3
        "+", // 4
        '+test("b", () => {', // 5
        "+  added();", // 6
        " });", // 7
      ].join("\n"),
    );
    expect(testChange(at(1, 3), added)).toBeNull();
    expect(testChange(at(5, 7), added)).toBe("new");

    const removed = splitPatch(
      [
        "@@ -1,7 +1,3 @@",
        ' test("a", () => {', // 1
        "   same();", // 2
        "-});",
        "-",
        '-test("b", () => {',
        "-  gone();",
        " });", // 3
      ].join("\n"),
    );
    expect(testChange(at(1, 3), removed)).toBeNull();
  });

  it("notices lines that were only removed", () => {
    const hunks = splitPatch(
      [
        "@@ -1,6 +1,4 @@",
        "-before();",
        ' test("a", () => {', // 1
        "-  expect(x);",
        " });", // 2
        ' test("b", () => {});', // 3
        "-after();",
        " end();", // 4
      ].join("\n"),
    );
    expect(testChange(at(1, 2), hunks)).toBe("changed");
    expect(testChange(at(3, 3), hunks)).toBeNull();
  });

  it("calls a renamed test changed", () => {
    const hunks = splitPatch(
      ["@@ -1,3 +1,3 @@", '-test("a", () => {', '+test("b", () => {', "   same();", " });"].join(
        "\n",
      ),
    );
    expect(testChange(at(1, 3), hunks)).toBe("changed");
  });

  it("does not call a test new that was moved or indented", () => {
    const hunks = splitPatch(
      [
        "@@ -1,2 +1,6 @@",
        '-test("a", () => {',
        "-});",
        '+describe("g", () => {', // 1
        '+  test("a", () => {', // 2
        "+  });", // 3
        '+  test("b", () => {', // 4
        "+  });", // 5
        "+});", // 6
        "@@ -20,1 +25,1 @@",
        "-fn adds_more() {}",
        "+fn adds() {}", // 25
      ].join("\n"),
    );
    expect(testChange({ ...at(2, 3), key: '"a"' }, hunks)).toBe("changed");
    expect(testChange({ ...at(4, 5), key: '"b"' }, hunks)).toBe("new");
    expect(testChange({ ...at(25, 25), key: "fn adds" }, hunks)).toBe("new");
  });

  it("looks at the row and at the code of a parameterized test", () => {
    const hunks = splitPatch(
      [
        "@@ -1,8 +1,9 @@",
        " it.each([", // 1
        '   { n: "a" },', // 2
        '+  { n: "b" },', // 3
        ' ])("$n", () => {', // 4
        "   same();", // 5
        " });", // 6
        ' it.each([{ n: "c" }])("$n", () => {', // 7
        "-  old();",
        "+  changed();", // 8
        " });", // 9
      ].join("\n"),
    );
    const first = { line: 4, startLine: 4, endLine: 6 };
    const second = { line: 7, startLine: 7, endLine: 9 };
    expect(testChange({ ...at(2, 2), body: first }, hunks)).toBeNull();
    expect(testChange({ ...at(3, 3), body: first }, hunks)).toBe("new");
    expect(testChange({ ...at(7, 7), body: second }, hunks)).toBe("changed");
  });

  it("does not call a test new when part of it lies outside the hunk", () => {
    const hunks = splitPatch(["@@ -9,0 +10,2 @@", "+  one();", "+  two();"].join("\n"));
    expect(testChange(at(5, 11), hunks)).toBe("changed");
  });
});

describe("findTestLine", () => {
  const hunks = splitPatch(
    ["@@ -10,2 +10,3 @@", " a", "+b", " c", "@@ -40,1 +41,2 @@", " d", "+e"].join("\n"),
  );

  it("prefers the line of the name", () => {
    expect(findTestLine(at(9, 14, 11), hunks, "RIGHT")).toEqual({ hunk: 0, line: 11 });
  });

  it("falls back to the first line of the test in the diff", () => {
    expect(findTestLine(at(5, 11), hunks, "RIGHT")).toEqual({ hunk: 0, line: 10 });
    expect(findTestLine(at(30, 50), hunks, "RIGHT")).toEqual({ hunk: 1, line: 41 });
  });

  it("falls back to the code a row runs", () => {
    const body = { line: 41, startLine: 41, endLine: 45 };
    expect(findTestLine({ ...at(30, 30), body }, hunks, "RIGHT")).toEqual({ hunk: 1, line: 41 });
  });

  it("finds nothing for a test outside the diff", () => {
    expect(findTestLine(at(20, 30), hunks, "RIGHT")).toBeNull();
  });

  it("uses the old lines of a deleted file", () => {
    expect(findTestLine(at(40, 40), hunks, "LEFT")).toEqual({ hunk: 1, line: 40 });
  });
});
