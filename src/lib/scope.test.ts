import { describe, expect, it } from "vite-plus/test";
import {
  commentSupport,
  commitsInDiff,
  parseScope,
  scopeLabel,
  scopeRequest,
  scopeToSearch,
} from "./scope.ts";

const commits = [
  { oid: "c1", parents: ["base"] },
  { oid: "c2", parents: ["c1"] },
  { oid: "c3", parents: ["c2"] },
  { oid: "c4", parents: ["c3"] },
];
const pull = { baseOid: "main-tip", headOid: "c4" };

describe("parseScope", () => {
  it("defaults to all commits", () => {
    expect(parseScope(new URLSearchParams(""), commits)).toEqual({ kind: "all" });
  });

  it("parses a commit range by oid", () => {
    expect(parseScope(new URLSearchParams("range=c1..c3"), commits)).toEqual({
      kind: "range",
      from: 0,
      to: 2,
    });
  });

  it("normalizes a reversed range", () => {
    expect(parseScope(new URLSearchParams("range=c3..c2"), commits)).toEqual({
      kind: "range",
      from: 1,
      to: 2,
    });
  });

  it("parses a single commit", () => {
    expect(parseScope(new URLSearchParams("commit=c2"), commits)).toEqual({
      kind: "range",
      from: 1,
      to: 1,
    });
  });

  it("treats the full range as all commits", () => {
    expect(parseScope(new URLSearchParams("range=c1..c4"), commits)).toEqual({ kind: "all" });
  });

  it("falls back to all commits for unknown oids", () => {
    expect(parseScope(new URLSearchParams("range=zz..c2"), commits)).toEqual({ kind: "all" });
    expect(parseScope(new URLSearchParams("commit=zz"), commits)).toEqual({ kind: "all" });
  });

  it("accepts abbreviated oids", () => {
    const long = [
      { oid: "abcdef1234", parents: ["p"] },
      { oid: "1234567890", parents: ["abcdef1234"] },
    ];
    expect(parseScope(new URLSearchParams("commit=abcdef1"), long)).toEqual({
      kind: "range",
      from: 0,
      to: 0,
    });
  });
});

describe("scopeToSearch", () => {
  it("round-trips", () => {
    expect(scopeToSearch({ kind: "all" }, commits)).toBe("");
    expect(scopeToSearch({ kind: "range", from: 1, to: 1 }, commits)).toBe("commit=c2");
    expect(scopeToSearch({ kind: "range", from: 0, to: 2 }, commits)).toBe("range=c1..c3");
  });
});

describe("scopeRequest", () => {
  it("uses the PR files endpoint for all commits", () => {
    expect(scopeRequest({ kind: "all" }, commits, pull)).toEqual({
      kind: "pull",
      base: "main-tip",
      head: "c4",
    });
  });

  it("uses the commit endpoint for a single commit", () => {
    expect(scopeRequest({ kind: "range", from: 2, to: 2 }, commits, pull)).toEqual({
      kind: "commit",
      sha: "c3",
    });
  });

  it("compares the parent of the first commit with the last commit", () => {
    expect(scopeRequest({ kind: "range", from: 1, to: 2 }, commits, pull)).toEqual({
      kind: "compare",
      base: "c1",
      head: "c3",
    });
    expect(scopeRequest({ kind: "range", from: 0, to: 1 }, commits, pull)).toEqual({
      kind: "compare",
      base: "base",
      head: "c2",
    });
  });
});

describe("commentSupport", () => {
  it("allows comments on both sides for the whole PR", () => {
    expect(commentSupport({ kind: "all" }, commits)).toEqual({ enabled: true, leftSide: true });
  });

  it("allows only new-side comments when the range ends at the head", () => {
    expect(commentSupport({ kind: "range", from: 2, to: 3 }, commits)).toEqual({
      enabled: true,
      leftSide: false,
    });
  });

  it("disables comments when the range ends before the head", () => {
    expect(commentSupport({ kind: "range", from: 0, to: 1 }, commits)).toEqual({
      enabled: false,
      leftSide: false,
    });
  });
});

describe("scopeLabel", () => {
  it("describes the scope", () => {
    expect(scopeLabel({ kind: "all" }, commits)).toBe("All commits (4)");
    expect(scopeLabel({ kind: "range", from: 1, to: 1 }, commits)).toBe("Commit 2/4");
    expect(scopeLabel({ kind: "range", from: 0, to: 2 }, commits)).toBe("Commits 1–3/4");
  });
});

describe("commitsInDiff", () => {
  it("finds the commits a diff covers", () => {
    expect(commitsInDiff(commits, "main-tip", "c4")).toEqual(["c1", "c2", "c3", "c4"]);
    expect(commitsInDiff(commits, "base", "c1")).toEqual(["c1"]);
    expect(commitsInDiff(commits, "c1", "c3")).toEqual(["c2", "c3"]);
  });

  it("finds none when the head is not a commit of the pull request", () => {
    expect(commitsInDiff(commits, "base", "elsewhere")).toEqual([]);
  });
});
