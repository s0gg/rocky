import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { localAttachmentPath } from "../../shared/attachments.ts";
import { createAttachmentStore, type AttachmentStore } from "../store/attachmentStore.ts";
import { createReviewStore, type ReviewStore } from "../store/reviewStore.ts";
import { GitHubError } from "./client.ts";
import { postComment } from "./postComment.ts";
import { createFakeClient } from "./testing.ts";

const PR = { owner: "acme", repo: "app", number: 7 };
const URL = "https://github.com/acme/app/pull/7#discussion_r1";

const handlers = {
  ThreadFirstComment: () => ({ node: { comments: { nodes: [{ databaseId: 123 }] } } }),
  ImageRepository: () => ({ repository: { databaseId: 42, viewerPermission: "WRITE" } }),
};

describe("postComment", () => {
  let dir: string;
  let store: ReviewStore;
  let attachments: AttachmentStore;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "rocky-post-"));
    store = createReviewStore({ dir: join(dir, "reviews") });
    attachments = createAttachmentStore({ dir: join(dir, "images") });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const post = (client: ReturnType<typeof createFakeClient>["client"], input: object) =>
    postComment({ client, store, attachments, pr: PR, input: input as never });

  it("posts a conversation comment at once", async () => {
    const { client, restCalls, graphqlCalls } = createFakeClient({
      rest: () => ({ html_url: URL }),
    });
    await expect(post(client, { kind: "comment", body: "Looks good" })).resolves.toEqual({
      ok: true,
      url: URL,
    });
    expect(graphqlCalls).toEqual([]);
    expect(restCalls).toEqual([
      {
        path: "/repos/acme/app/issues/7/comments",
        options: { method: "POST", body: { body: "Looks good" } },
      },
    ]);
  });

  it("replies to a thread at once, as a reply to its first comment", async () => {
    const { client, restCalls, graphqlCalls } = createFakeClient({
      graphql: handlers,
      rest: () => ({ html_url: URL }),
    });
    const result = await post(client, { kind: "reply", threadId: "PRRT_1", body: "Agreed" });
    expect(result).toEqual({ ok: true, url: URL });
    expect(graphqlCalls[0]).toMatchObject({
      operation: "ThreadFirstComment",
      variables: { id: "PRRT_1" },
    });
    expect(restCalls).toEqual([
      {
        path: "/repos/acme/app/pulls/7/comments/123/replies",
        options: { method: "POST", body: { body: "Agreed" } },
      },
    ]);
  });

  it("refuses to reply to a thread whose first comment cannot be found", async () => {
    const { client, restCalls } = createFakeClient({
      graphql: { ThreadFirstComment: () => ({ node: null }) },
    });
    const result = await post(client, { kind: "reply", threadId: "PRRT_1", body: "x" });
    expect(result).toEqual({ ok: false, message: expect.stringMatching(/thread/i) });
    expect(restCalls).toEqual([]);
  });

  it.each([
    [
      "a line",
      { subjectType: "LINE", line: 3, side: "RIGHT" },
      { line: 3, side: "RIGHT", subject_type: "line" },
    ],
    [
      "a range of lines",
      { subjectType: "LINE", line: 5, side: "RIGHT", startLine: 2, startSide: "LEFT" },
      { line: 5, side: "RIGHT", start_line: 2, start_side: "LEFT", subject_type: "line" },
    ],
    [
      "a range of one line",
      { subjectType: "LINE", line: 5, side: "LEFT", startLine: 5, startSide: "LEFT" },
      { line: 5, side: "LEFT", subject_type: "line" },
    ],
    ["a file", { subjectType: "FILE" }, { subject_type: "file" }],
  ])("comments on %s at once", async (_name, fields, expected) => {
    const { client, restCalls } = createFakeClient({ rest: () => ({ html_url: URL }) });
    const input = { kind: "thread", path: "src/a.ts", commitOid: "abc", body: "nit", ...fields };
    expect(await post(client, input)).toEqual({ ok: true, url: URL });
    expect(restCalls).toEqual([
      {
        path: "/repos/acme/app/pulls/7/comments",
        options: {
          method: "POST",
          body: { body: "nit", commit_id: "abc", path: "src/a.ts", ...expected },
        },
      },
    ]);
  });

  it("passes on what GitHub refuses", async () => {
    const { client } = createFakeClient({
      rest: () => {
        throw new GitHubError(422, "Validation Failed");
      },
    });
    await expect(post(client, { kind: "comment", body: "x" })).rejects.toThrow("Validation Failed");
  });

  describe("with images and videos", () => {
    const add = (type: "image/png" | "video/mp4") => attachments.add(PR, type, new Uint8Array([1]));

    it("uploads them first and removes those no draft still needs", async () => {
      const [image, video, shared] = [
        await add("image/png"),
        await add("video/mp4"),
        await add("image/png"),
      ];
      await store.addDraft(PR, {
        kind: "comment",
        body: `![image](${localAttachmentPath(PR, shared)})`,
      });
      let n = 0;
      const { client, restCalls } = createFakeClient({
        graphql: handlers,
        rest: (path) =>
          path.startsWith("https://uploads.github.com")
            ? { url: `https://up/${++n}` }
            : { html_url: URL },
      });
      const body = [
        `![image](${localAttachmentPath(PR, image)})`,
        localAttachmentPath(PR, video),
        `![image](${localAttachmentPath(PR, shared)})`,
      ].join("\n\n");

      expect(await post(client, { kind: "comment", body })).toEqual({ ok: true, url: URL });
      expect(restCalls.at(-1)!.options.body).toEqual({
        body: "![image](https://up/1)\n\nhttps://up/2\n\n![image](https://up/3)",
      });
      await expect(attachments.get(PR, image)).resolves.toBeNull();
      await expect(attachments.get(PR, video)).resolves.toBeNull();
      await expect(attachments.get(PR, shared)).resolves.not.toBeNull();
    });

    it("posts nothing when one cannot be uploaded", async () => {
      const image = await add("image/png");
      const { client, restCalls } = createFakeClient({
        graphql: handlers,
        rest: () => {
          throw new GitHubError(422, "Size is too big");
        },
      });
      const body = `![image](${localAttachmentPath(PR, image)})`;
      expect(await post(client, { kind: "comment", body })).toEqual({
        ok: false,
        message: "Could not upload an image: Size is too big",
      });
      expect(restCalls.filter((call) => !call.path.startsWith("https://uploads"))).toEqual([]);
      await expect(attachments.get(PR, image)).resolves.not.toBeNull();
    });
  });
});
