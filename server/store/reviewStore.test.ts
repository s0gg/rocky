import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { createReviewStore, type ReviewStore } from "./reviewStore.ts";

const PR = { owner: "acme", repo: "app", number: 7 };

describe("review store", () => {
  let dir: string;
  let store: ReviewStore;
  let now: number;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "rocky-store-"));
    now = Date.parse("2026-01-01T00:00:00Z");
    let seq = 0;
    store = createReviewStore({ dir, now: () => new Date(now), newId: () => `d${++seq}` });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("returns an empty state for an unknown PR", async () => {
    await expect(store.get(PR)).resolves.toEqual({
      viewedUnits: {},
      viewedCommits: {},
      unviewedCommits: {},
      viewedChanges: {},
      drafts: [],
      reviewBody: "",
    });
  });

  it("marks and unmarks units, commits and changes as viewed", async () => {
    const at = "2026-01-01T00:00:00.000Z";
    await store.updateViewed(PR, { units: { viewed: ["u1", "u2"] } });
    await store.updateViewed(PR, {
      units: { unviewed: ["u1"] },
      commits: { viewed: ["c1"], unviewed: ["c2"] },
      changes: { viewed: ["c1:a.ts"] },
    });
    const state = await store.get(PR);
    expect(state.viewedUnits).toEqual({ u2: at });
    expect(state.viewedCommits).toEqual({ c1: at });
    expect(state.unviewedCommits).toEqual({ c2: at });
    expect(state.viewedChanges).toEqual({ "c1:a.ts": { viewed: true, at } });
  });

  it("reads state saved before changes were tracked", async () => {
    await mkdir(join(dir, "acme", "app"), { recursive: true });
    const old = { viewedUnits: { u1: "t" }, viewedCommits: {}, drafts: [], reviewBody: "" };
    await writeFile(join(dir, "acme", "app", "7.json"), JSON.stringify(old));
    const state = await store.get(PR);
    expect(state.viewedChanges).toEqual({});
    expect(state.unviewedCommits).toEqual({});
    expect(state.viewedUnits).toEqual({ u1: "t" });
  });

  it("persists state to a JSON file per PR", async () => {
    await store.updateViewed(PR, { units: { viewed: ["u1"] } });
    const raw = JSON.parse(await readFile(join(dir, "acme", "app", "7.json"), "utf8"));
    expect(raw.viewedUnits).toHaveProperty("u1");
    const reopened = createReviewStore({ dir });
    expect((await reopened.get(PR)).viewedUnits).toHaveProperty("u1");
  });

  it("keeps PRs separate", async () => {
    await store.updateViewed(PR, { units: { viewed: ["u1"] } });
    expect((await store.get({ ...PR, number: 8 })).viewedUnits).toEqual({});
  });

  it("adds, updates and deletes drafts", async () => {
    const draft = await store.addDraft(PR, {
      kind: "thread",
      path: "a.ts",
      subjectType: "LINE",
      line: 3,
      side: "RIGHT",
      commitOid: "head",
      body: "first",
    });
    expect(draft).toMatchObject({ id: "d1", body: "first", createdAt: "2026-01-01T00:00:00.000Z" });

    now += 60_000;
    const updated = await store.updateDraft(PR, "d1", { body: "edited" });
    expect(updated).toMatchObject({
      id: "d1",
      body: "edited",
      updatedAt: "2026-01-01T00:01:00.000Z",
    });
    expect((await store.get(PR)).drafts).toHaveLength(1);

    await store.deleteDraft(PR, "d1");
    expect((await store.get(PR)).drafts).toEqual([]);
  });

  it("returns null when updating a missing draft", async () => {
    await expect(store.updateDraft(PR, "nope", { body: "x" })).resolves.toBeNull();
  });

  it("removes several drafts at once", async () => {
    await store.addDraft(PR, { kind: "comment", body: "a" });
    await store.addDraft(PR, { kind: "comment", body: "b" });
    await store.addDraft(PR, { kind: "reply", threadId: "T1", body: "c" });
    await store.removeDrafts(PR, ["d1", "d3"]);
    expect((await store.get(PR)).drafts.map((d) => d.id)).toEqual(["d2"]);
  });

  it("stores the review body", async () => {
    await store.setReviewBody(PR, "LGTM");
    expect((await store.get(PR)).reviewBody).toBe("LGTM");
  });

  it("serializes concurrent writes without losing updates", async () => {
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        store.updateViewed(PR, { units: { viewed: [`u${i}`] } }),
      ),
    );
    expect(Object.keys((await store.get(PR)).viewedUnits)).toHaveLength(20);
  });

  it("counts drafts for many PRs", async () => {
    await store.addDraft(PR, { kind: "comment", body: "a" });
    await store.addDraft(PR, { kind: "comment", body: "b" });
    await expect(store.draftCount(PR)).resolves.toBe(2);
    await expect(store.draftCount({ ...PR, number: 99 })).resolves.toBe(0);
  });

  it("rejects path traversal in PR coordinates", async () => {
    await expect(store.get({ owner: "..", repo: "x", number: 1 })).rejects.toThrow();
    await expect(store.get({ owner: "a/b", repo: "x", number: 1 })).rejects.toThrow();
  });
});
