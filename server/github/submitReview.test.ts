import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { createReviewStore, type ReviewStore } from "../store/reviewStore.ts";
import { GitHubError } from "./client.ts";
import { submitReview } from "./submitReview.ts";
import { createFakeClient } from "./testing.ts";

const PR = { owner: "acme", repo: "app", number: 7 };

function pendingReview(id: string | null) {
  return () => ({
    repository: {
      pullRequest: { id: "PR_node", headRefOid: "head", reviews: { nodes: id ? [{ id }] : [] } },
    },
  });
}

const defaultHandlers = {
  PendingReview: pendingReview(null),
  AddReview: () => ({ addPullRequestReview: { pullRequestReview: { id: "REV_new" } } }),
  AddThread: () => ({ addPullRequestReviewThread: { thread: { id: "T_new" } } }),
  AddThreadReply: () => ({ addPullRequestReviewThreadReply: { comment: { id: "C_new" } } }),
  SubmitReview: () => ({
    submitPullRequestReview: { pullRequestReview: { id: "REV_new", url: "https://review" } },
  }),
  AddComment: () => ({ addComment: { commentEdge: { node: { id: "IC" } } } }),
};

describe("submitReview", () => {
  let dir: string;
  let store: ReviewStore;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "rocky-submit-"));
    let n = 0;
    store = createReviewStore({ dir, newId: () => `d${++n}` });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("creates a pending review, attaches drafts, submits it and posts conversation comments", async () => {
    await store.addDraft(PR, {
      kind: "thread",
      path: "a.ts",
      subjectType: "LINE",
      line: 3,
      side: "RIGHT",
      commitOid: "head",
      body: "nit",
    });
    await store.addDraft(PR, { kind: "reply", threadId: "T_old", body: "agreed" });
    await store.addDraft(PR, { kind: "comment", body: "Overall looks good" });
    await store.setReviewBody(PR, "summary");
    const { client, graphqlCalls } = createFakeClient({ graphql: defaultHandlers });

    const result = await submitReview({ client, store, pr: PR, event: "APPROVE", body: "summary" });

    expect(result).toEqual({
      ok: true,
      submittedDraftIds: ["d1", "d2", "d3"],
      reviewUrl: "https://review",
      failures: [],
    });
    expect(graphqlCalls.map((c) => c.operation)).toEqual([
      "PendingReview",
      "AddReview",
      "AddThread",
      "AddThreadReply",
      "SubmitReview",
      "AddComment",
    ]);
    expect(graphqlCalls[1]!.variables).toEqual({
      input: { pullRequestId: "PR_node", commitOID: "head" },
    });
    expect(graphqlCalls[2]!.variables).toEqual({
      input: {
        pullRequestReviewId: "REV_new",
        path: "a.ts",
        body: "nit",
        subjectType: "LINE",
        line: 3,
        side: "RIGHT",
      },
    });
    expect(graphqlCalls[3]!.variables).toEqual({
      input: { pullRequestReviewId: "REV_new", pullRequestReviewThreadId: "T_old", body: "agreed" },
    });
    expect(graphqlCalls[4]!.variables).toEqual({
      input: { pullRequestReviewId: "REV_new", event: "APPROVE", body: "summary" },
    });
    expect(graphqlCalls[5]!.variables).toEqual({
      input: { subjectId: "PR_node", body: "Overall looks good" },
    });

    const state = await store.get(PR);
    expect(state.drafts).toEqual([]);
    expect(state.reviewBody).toBe("");
  });

  it("reuses an existing pending review", async () => {
    await store.addDraft(PR, {
      kind: "thread",
      path: "a.ts",
      subjectType: "LINE",
      line: 1,
      side: "LEFT",
      commitOid: "head",
      body: "x",
    });
    const { client, graphqlCalls } = createFakeClient({
      graphql: { ...defaultHandlers, PendingReview: pendingReview("REV_existing") },
    });
    await submitReview({ client, store, pr: PR, event: "COMMENT", body: "" });
    expect(graphqlCalls.map((c) => c.operation)).toEqual([
      "PendingReview",
      "AddThread",
      "SubmitReview",
    ]);
    expect(graphqlCalls[1]!.variables).toMatchObject({
      input: { pullRequestReviewId: "REV_existing" },
    });
  });

  it("sends multi-line and file-level threads", async () => {
    await store.addDraft(PR, {
      kind: "thread",
      path: "a.ts",
      subjectType: "LINE",
      startLine: 2,
      startSide: "RIGHT",
      line: 5,
      side: "RIGHT",
      commitOid: "head",
      body: "range",
    });
    await store.addDraft(PR, {
      kind: "thread",
      path: "b.ts",
      subjectType: "FILE",
      commitOid: "head",
      body: "file",
    });
    const { client, graphqlCalls } = createFakeClient({ graphql: defaultHandlers });
    await submitReview({ client, store, pr: PR, event: "COMMENT", body: "" });
    const threads = graphqlCalls
      .filter((c) => c.operation === "AddThread")
      .map((c) => c.variables.input);
    expect(threads).toEqual([
      {
        pullRequestReviewId: "REV_new",
        path: "a.ts",
        body: "range",
        subjectType: "LINE",
        line: 5,
        side: "RIGHT",
        startLine: 2,
        startSide: "RIGHT",
      },
      { pullRequestReviewId: "REV_new", path: "b.ts", body: "file", subjectType: "FILE" },
    ]);
  });

  it("does not submit when a draft fails, keeping only the failed draft locally", async () => {
    await store.addDraft(PR, {
      kind: "thread",
      path: "a.ts",
      subjectType: "LINE",
      line: 1,
      side: "RIGHT",
      commitOid: "head",
      body: "ok",
    });
    await store.addDraft(PR, {
      kind: "thread",
      path: "a.ts",
      subjectType: "LINE",
      line: 999,
      side: "RIGHT",
      commitOid: "head",
      body: "bad",
    });
    const { client, graphqlCalls } = createFakeClient({
      graphql: {
        ...defaultHandlers,
        AddThread: (vars) => {
          const input = vars.input as { line: number };
          if (input.line === 999) throw new GitHubError(200, "Line could not be resolved");
          return { addPullRequestReviewThread: { thread: { id: "T" } } };
        },
      },
    });

    const result = await submitReview({ client, store, pr: PR, event: "COMMENT", body: "" });

    expect(result.ok).toBe(false);
    expect(result.submittedDraftIds).toEqual(["d1"]);
    expect(result.failures).toEqual([{ draftId: "d2", message: "Line could not be resolved" }]);
    expect(graphqlCalls.map((c) => c.operation)).not.toContain("SubmitReview");
    expect((await store.get(PR)).drafts.map((d) => d.id)).toEqual(["d2"]);
  });

  it("posts only conversation comments when there is nothing for a review", async () => {
    await store.addDraft(PR, { kind: "comment", body: "hello" });
    const { client, graphqlCalls } = createFakeClient({ graphql: defaultHandlers });
    const result = await submitReview({ client, store, pr: PR, event: "COMMENT", body: "" });
    expect(result.ok).toBe(true);
    expect(graphqlCalls.map((c) => c.operation)).toEqual(["PendingReview", "AddComment"]);
  });

  it("submits an approval without drafts", async () => {
    const { client, graphqlCalls } = createFakeClient({ graphql: defaultHandlers });
    const result = await submitReview({ client, store, pr: PR, event: "APPROVE", body: "" });
    expect(result.ok).toBe(true);
    expect(graphqlCalls.map((c) => c.operation)).toEqual([
      "PendingReview",
      "AddReview",
      "SubmitReview",
    ]);
  });

  it("reports that there is nothing to submit", async () => {
    const { client } = createFakeClient({ graphql: defaultHandlers });
    const result = await submitReview({ client, store, pr: PR, event: "COMMENT", body: "  " });
    expect(result.ok).toBe(false);
    expect(result.failures[0]!.message).toMatch(/nothing to submit/i);
  });

  it("reports a failed submit and keeps the review body", async () => {
    await store.setReviewBody(PR, "keep me");
    const { client } = createFakeClient({
      graphql: {
        ...defaultHandlers,
        SubmitReview: () => {
          throw new GitHubError(422, "Review body is required");
        },
      },
    });
    const result = await submitReview({
      client,
      store,
      pr: PR,
      event: "REQUEST_CHANGES",
      body: "keep me",
    });
    expect(result).toMatchObject({
      ok: false,
      failures: [{ draftId: null, message: "Review body is required" }],
    });
    expect((await store.get(PR)).reviewBody).toBe("keep me");
  });
});
