import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { localAttachmentPath } from "../../shared/attachments.ts";
import { createAttachmentStore, type AttachmentStore } from "../store/attachmentStore.ts";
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
  let attachments: AttachmentStore;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "rocky-submit-"));
    let n = 0;
    store = createReviewStore({ dir: join(dir, "reviews"), newId: () => `d${++n}` });
    attachments = createAttachmentStore({ dir: join(dir, "images") });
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

    const result = await submitReview({
      client,
      store,
      attachments,
      pr: PR,
      event: "APPROVE",
      body: "summary",
    });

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
    await submitReview({ client, store, attachments, pr: PR, event: "COMMENT", body: "" });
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
    await submitReview({ client, store, attachments, pr: PR, event: "COMMENT", body: "" });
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

    const result = await submitReview({
      client,
      store,
      attachments,
      pr: PR,
      event: "COMMENT",
      body: "",
    });

    expect(result.ok).toBe(false);
    expect(result.submittedDraftIds).toEqual(["d1"]);
    expect(result.failures).toEqual([{ draftId: "d2", message: "Line could not be resolved" }]);
    expect(graphqlCalls.map((c) => c.operation)).not.toContain("SubmitReview");
    expect((await store.get(PR)).drafts.map((d) => d.id)).toEqual(["d2"]);
  });

  it("posts only conversation comments when there is nothing for a review", async () => {
    await store.addDraft(PR, { kind: "comment", body: "hello" });
    const { client, graphqlCalls } = createFakeClient({ graphql: defaultHandlers });
    const result = await submitReview({
      client,
      store,
      attachments,
      pr: PR,
      event: "COMMENT",
      body: "",
    });
    expect(result.ok).toBe(true);
    expect(graphqlCalls.map((c) => c.operation)).toEqual(["PendingReview", "AddComment"]);
  });

  it("submits an approval without drafts", async () => {
    const { client, graphqlCalls } = createFakeClient({ graphql: defaultHandlers });
    const result = await submitReview({
      client,
      store,
      attachments,
      pr: PR,
      event: "APPROVE",
      body: "",
    });
    expect(result.ok).toBe(true);
    expect(graphqlCalls.map((c) => c.operation)).toEqual([
      "PendingReview",
      "AddReview",
      "SubmitReview",
    ]);
  });

  it("reports that there is nothing to submit", async () => {
    const { client } = createFakeClient({ graphql: defaultHandlers });
    const result = await submitReview({
      client,
      store,
      attachments,
      pr: PR,
      event: "COMMENT",
      body: "  ",
    });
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
      attachments,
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

  describe("with pasted images", () => {
    const addImage = (...bytes: number[]) =>
      attachments.add(PR, "image/png", new Uint8Array(bytes.length ? bytes : [1]));
    const markdown = (name: string) => `![image](${localAttachmentPath(PR, name)})`;
    const handlers = {
      ...defaultHandlers,
      ImageRepository: () => ({ repository: { databaseId: 42, viewerPermission: "WRITE" } }),
    };
    /** Answers uploads with https://up/1, https://up/2, … */
    const uploads = () => {
      let n = 0;
      return () => ({ url: `https://up/${++n}` });
    };

    it("uploads them before posting and refers to the uploaded copies", async () => {
      const [a, b] = [await addImage(1), await addImage(2)];
      await store.addDraft(PR, { kind: "reply", threadId: "T", body: `see ${markdown(a)}` });
      await store.addDraft(PR, { kind: "comment", body: `${markdown(a)}${markdown(b)}` });
      const { client, graphqlCalls, restCalls } = createFakeClient({
        graphql: handlers,
        rest: uploads(),
      });

      const result = await submitReview({
        client,
        store,
        attachments,
        pr: PR,
        event: "COMMENT",
        body: `summary ${markdown(b)}`,
      });

      expect(result.ok).toBe(true);
      expect(restCalls).toHaveLength(2);
      const input = (operation: string) =>
        graphqlCalls.find((c) => c.operation === operation)!.variables.input;
      // The summary comes first, so its image is uploaded first.
      expect(input("SubmitReview")).toMatchObject({ body: "summary ![image](https://up/1)" });
      expect(input("AddThreadReply")).toMatchObject({ body: "see ![image](https://up/2)" });
      expect(input("AddComment")).toMatchObject({
        body: "![image](https://up/2)![image](https://up/1)",
      });
      await expect(attachments.get(PR, a)).resolves.toBeNull();
      await expect(attachments.get(PR, b)).resolves.toBeNull();
    });

    it("posts nothing when an image cannot be uploaded", async () => {
      const name = await addImage();
      await store.addDraft(PR, { kind: "comment", body: "no image" });
      await store.addDraft(PR, { kind: "comment", body: markdown(name) });
      const { client, graphqlCalls } = createFakeClient({
        graphql: handlers,
        rest: () => {
          throw new GitHubError(422, "Size is too big");
        },
      });
      const result = await submitReview({
        client,
        store,
        attachments,
        pr: PR,
        event: "APPROVE",
        body: "",
      });
      expect(result).toEqual({
        ok: false,
        submittedDraftIds: [],
        reviewUrl: null,
        failures: [{ draftId: "d2", message: "Could not upload an image: Size is too big" }],
      });
      expect(graphqlCalls.map((c) => c.operation)).toEqual(["ImageRepository"]);
      expect((await store.get(PR)).drafts).toHaveLength(2);
      await expect(attachments.get(PR, name)).resolves.not.toBeNull();
    });

    it("uploads a video and refers to it by its bare URL, which GitHub shows as a player", async () => {
      const name = await attachments.add(PR, "video/mp4", new Uint8Array([1]));
      const { client, graphqlCalls, restCalls } = createFakeClient({
        graphql: handlers,
        rest: uploads(),
      });
      const body = `Steps:\n\n${localAttachmentPath(PR, name)}\n\nDone`;
      const result = await submitReview({
        client,
        store,
        attachments,
        pr: PR,
        event: "COMMENT",
        body,
      });
      expect(result.ok).toBe(true);
      expect(restCalls[0]!.path).toMatch(/name=video\.mp4&content_type=video%2Fmp4/);
      expect(graphqlCalls.at(-1)!.variables.input).toMatchObject({
        body: "Steps:\n\nhttps://up/1\n\nDone",
      });
    });

    it("names the kind of attachment that could not be uploaded", async () => {
      const name = await attachments.add(PR, "video/webm", new Uint8Array([1]));
      const { client } = createFakeClient({
        graphql: handlers,
        rest: () => {
          throw new GitHubError(422, "Size is too big");
        },
      });
      const result = await submitReview({
        client,
        store,
        attachments,
        pr: PR,
        event: "COMMENT",
        body: localAttachmentPath(PR, name),
      });
      expect(result.failures).toEqual([
        { draftId: null, message: "Could not upload a video: Size is too big" },
      ]);
    });

    it("reports a video that is no longer stored", async () => {
      const gone = localAttachmentPath(PR, "33333333-3333-4333-8333-333333333333.mp4");
      const { client } = createFakeClient({ graphql: handlers, rest: uploads() });
      const result = await submitReview({
        client,
        store,
        attachments,
        pr: PR,
        event: "COMMENT",
        body: gone,
      });
      expect(result.failures).toEqual([
        { draftId: null, message: "A pasted video is no longer available. Add it again." },
      ]);
    });

    it("reports an image that is not stored for this pull request", async () => {
      const elsewhere = localAttachmentPath(
        { ...PR, number: 8 },
        "11111111-1111-4111-8111-111111111111.png",
      );
      const { client, restCalls } = createFakeClient({ graphql: handlers, rest: uploads() });
      const result = await submitReview({
        client,
        store,
        attachments,
        pr: PR,
        event: "COMMENT",
        body: `![image](${elsewhere})`,
      });
      expect(result.ok).toBe(false);
      expect(result.failures).toEqual([
        { draftId: null, message: expect.stringMatching(/add it again/i) },
      ]);
      expect(restCalls).toEqual([]);
    });

    it("does not upload an image again when a submit is retried", async () => {
      const name = await addImage();
      const body = markdown(name);
      let failing = true;
      const { client, graphqlCalls, restCalls } = createFakeClient({
        graphql: {
          ...handlers,
          SubmitReview: () => {
            if (failing) throw new GitHubError(422, "nope");
            return defaultHandlers.SubmitReview();
          },
        },
        rest: uploads(),
      });
      const submit = () =>
        submitReview({ client, store, attachments, pr: PR, event: "COMMENT", body });

      expect((await submit()).ok).toBe(false);
      await expect(attachments.get(PR, name)).resolves.not.toBeNull();
      failing = false;
      expect((await submit()).ok).toBe(true);

      expect(restCalls).toHaveLength(1);
      expect(graphqlCalls.at(-1)!.variables.input).toMatchObject({
        body: "![image](https://up/1)",
      });
    });

    it("keeps an image that a draft left behind still needs", async () => {
      const name = await addImage();
      await store.addDraft(PR, { kind: "comment", body: `first ${markdown(name)}` });
      await store.addDraft(PR, { kind: "comment", body: `second ${markdown(name)}` });
      const { client } = createFakeClient({
        graphql: {
          ...handlers,
          AddComment: (_vars, call) => {
            if (call === 1) throw new GitHubError(422, "nope");
            return defaultHandlers.AddComment();
          },
        },
        rest: uploads(),
      });
      const result = await submitReview({
        client,
        store,
        attachments,
        pr: PR,
        event: "COMMENT",
        body: "",
      });
      expect(result.submittedDraftIds).toEqual(["d1"]);
      await expect(attachments.get(PR, name)).resolves.not.toBeNull();
    });
  });
});
