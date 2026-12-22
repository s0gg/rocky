import { describe, expect, it } from "vite-plus/test";
import type { ReviewState } from "./types.ts";
import { applyViewedUpdate, changeKey, splitChangeKey } from "./viewed.ts";

const state = (partial: Partial<ReviewState> = {}): ReviewState => ({
  viewedUnits: {},
  viewedCommits: {},
  unviewedCommits: {},
  viewedChanges: {},
  drafts: [],
  reviewBody: "",
  ...partial,
});
const T0 = "2026-01-01T00:00:00.000Z";
const T1 = "2026-01-02T00:00:00.000Z";
const OID = "a".repeat(40);

describe("changeKey", () => {
  it("joins a commit and a path, which may itself contain a colon", () => {
    const key = changeKey(OID, "dir/a:b.ts");
    expect(splitChangeKey(key)).toEqual({ oid: OID, path: "dir/a:b.ts" });
  });
});

describe("applyViewedUpdate", () => {
  it("marks and unmarks units at one time", () => {
    const before = state({ viewedUnits: { u1: T0, u2: T0 } });
    const after = applyViewedUpdate(before, { units: { viewed: ["u3"], unviewed: ["u1"] } }, T1);
    expect(after.viewedUnits).toEqual({ u2: T0, u3: T1 });
    expect(before.viewedUnits).toEqual({ u1: T0, u2: T0 });
  });

  it("remembers when a commit was last marked not viewed", () => {
    const viewed = applyViewedUpdate(state(), { commits: { viewed: ["c1"] } }, T0);
    expect(viewed.viewedCommits).toEqual({ c1: T0 });
    const unviewed = applyViewedUpdate(viewed, { commits: { unviewed: ["c1"] } }, T1);
    expect(unviewed.viewedCommits).toEqual({});
    expect(unviewed.unviewedCommits).toEqual({ c1: T1 });
    const again = applyViewedUpdate(unviewed, { commits: { viewed: ["c1"] } }, T1);
    expect(again.unviewedCommits).toEqual({});
  });

  it("marks changes either way, or lets them follow their commit again", () => {
    const before = state({ viewedChanges: { k1: { viewed: true, at: T0 } } });
    const after = applyViewedUpdate(
      before,
      { changes: { viewed: ["k2"], unviewed: ["k3"], cleared: ["k1"] } },
      T1,
    );
    expect(after.viewedChanges).toEqual({
      k2: { viewed: true, at: T1 },
      k3: { viewed: false, at: T1 },
    });
  });

  it("accepts state saved before changes were tracked", () => {
    const old = { viewedUnits: {}, viewedCommits: {}, drafts: [], reviewBody: "" } as never;
    const after = applyViewedUpdate(
      old,
      { changes: { viewed: ["k"] }, commits: { unviewed: ["c"] } },
      T0,
    );
    expect(after.viewedChanges).toEqual({ k: { viewed: true, at: T0 } });
    expect(after.unviewedCommits).toEqual({ c: T0 });
  });
});
