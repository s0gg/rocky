import { mkdtemp, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { DashboardResponse, PullSummary, ReviewState } from "../shared/types.ts";
import { createApp, type AppDeps } from "./app.ts";
import { GitHubError } from "./github/client.ts";
import { createFakeClient, type RestCall } from "./github/testing.ts";
import { localAttachmentPath, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES } from "../shared/attachments.ts";
import { createAttachmentStore, type AttachmentStore } from "./store/attachmentStore.ts";
import { createReviewStore, type ReviewStore } from "./store/reviewStore.ts";

const BASE = "http://127.0.0.1:4747";

function summary(number: number): PullSummary {
  return {
    id: `PR_${number}`,
    number,
    title: "t",
    url: "u",
    repo: { owner: "acme", name: "app" },
    author: null,
    isDraft: false,
    state: "OPEN",
    createdAt: "",
    updatedAt: "",
    additions: 0,
    deletions: 0,
    changedFiles: 0,
    headRefName: "",
    baseRefName: "",
    headOid: "",
    reviewDecision: null,
    labels: [],
    commentCount: 0,
    threadCount: 0,
    unresolvedThreadCount: 0,
    checks: null,
    reviewRequests: [],
    latestReviews: [],
    viewerLatestReview: null,
    draftCount: 0,
  };
}

describe("app", () => {
  let dir: string;
  let store: ReviewStore;
  let attachments: AttachmentStore;
  let viewerPermission: string;
  let restCalls: RestCall[];
  let github: Record<string, ReturnType<typeof vi.fn>>;
  let app: ReturnType<typeof createApp>;
  let previewer: { preview: ReturnType<typeof vi.fn> };

  const request = (path: string, init: RequestInit = {}) => app.request(`${BASE}${path}`, init);
  const json = (method: string, body: unknown): RequestInit => ({
    method,
    headers: { "content-type": "application/json", origin: BASE },
    body: JSON.stringify(body),
  });

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "rocky-app-"));
    let n = 0;
    store = createReviewStore({ dir: join(dir, "reviews"), newId: () => `d${++n}` });
    attachments = createAttachmentStore({ dir: join(dir, "images") });
    viewerPermission = "WRITE";
    github = {
      viewer: vi.fn(async () => ({ login: "me", avatarUrl: "a" })),
      dashboard: vi.fn(async (tab: string) => ({ tab, total: 2, pulls: [summary(1), summary(2)] })),
      pull: vi.fn(async () => ({ number: 7 })),
      commits: vi.fn(async () => []),
      pullFiles: vi.fn(async () => ({ base: "b", head: "h", files: [], truncated: false })),
      compareFiles: vi.fn(async () => ({ base: "b", head: "h", files: [], truncated: false })),
      commitFiles: vi.fn(async () => ({ base: "p", head: "c", files: [], truncated: false })),
      fileCommits: vi.fn(async () => ({ files: {} })),
      fileContents: vi.fn(async (_repo: unknown, _ref: string, path: string) =>
        path === "missing" ? null : "body",
      ),
      renderMarkdown: vi.fn(async () => "<p>x</p>"),
      setThreadResolved: vi.fn(async () => undefined),
      react: vi.fn(async () => [{ content: "HEART", count: 1, viewerHasReacted: true }]),
      reactors: vi.fn(async () => ({ groups: [{ content: "HEART", count: 1, logins: ["me"] }] })),
    };
    previewer = { preview: vi.fn(async (url: string) => ({ kind: "web", url })) };
    const fake = createFakeClient({
      graphql: {
        ImageRepository: () => ({ repository: { databaseId: 42, viewerPermission } }),
        ThreadFirstComment: () => ({ node: { comments: { nodes: [{ databaseId: 1 }] } } }),
      },
      rest: (path) => {
        if (path.includes("/issues/7/comments")) return { html_url: "https://github.com/c/1" };
        throw new GitHubError(422, "Validation Failed");
      },
    });
    restCalls = fake.restCalls;
    const deps: AppDeps = {
      github: github as unknown as AppDeps["github"],
      client: fake.client,
      store,
      attachments,
      previewer: previewer as unknown as AppDeps["previewer"],
    };
    app = createApp(deps);
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  describe("security guards", () => {
    it("rejects requests whose Host is not a loopback name", async () => {
      const res = await app.request("http://evil.example/api/viewer");
      expect(res.status).toBe(403);
      expect((await request("/api/viewer")).status).toBe(200);
      expect((await app.request("http://localhost:5173/api/viewer")).status).toBe(200);
    });

    it("rejects cross-origin writes", async () => {
      const res = await request("/api/repos/acme/app/pulls/7/drafts", {
        ...json("POST", { kind: "comment", body: "x" }),
        headers: { "content-type": "application/json", origin: "https://evil.example" },
      });
      expect(res.status).toBe(403);
    });

    it("requires JSON for writes", async () => {
      const res = await request("/api/repos/acme/app/pulls/7/drafts", {
        method: "POST",
        headers: { "content-type": "text/plain", origin: BASE },
        body: "{}",
      });
      expect(res.status).toBe(415);
    });
  });

  it("returns the viewer", async () => {
    await expect((await request("/api/viewer")).json()).resolves.toEqual({
      login: "me",
      avatarUrl: "a",
    });
  });

  it("returns dashboard results with local draft counts", async () => {
    await store.addDraft({ owner: "acme", repo: "app", number: 2 }, { kind: "comment", body: "x" });
    const res = await request("/api/dashboard?tab=reviewed");
    expect(github.dashboard).toHaveBeenCalledWith("reviewed");
    const body = (await res.json()) as DashboardResponse;
    expect(body.pulls.map((p) => p.draftCount)).toEqual([0, 1]);
  });

  it("validates the dashboard tab", async () => {
    expect((await request("/api/dashboard?tab=nope")).status).toBe(400);
  });

  it("returns PR details and validates the PR number", async () => {
    await request("/api/repos/acme/app/pulls/7");
    expect(github.pull).toHaveBeenCalledWith({ owner: "acme", repo: "app", number: 7 });
    expect((await request("/api/repos/acme/app/pulls/abc")).status).toBe(400);
  });

  it("maps GitHub errors to HTTP statuses", async () => {
    github.pull!.mockRejectedValueOnce(new GitHubError(404, "Not Found"));
    const res = await request("/api/repos/acme/app/pulls/7");
    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toEqual({ error: "Not Found" });
  });

  it("serves file lists for the PR, ranges and single commits", async () => {
    await request("/api/repos/acme/app/pulls/7/files?base=b&head=h");
    expect(github.pullFiles).toHaveBeenCalledWith(
      { owner: "acme", repo: "app", number: 7 },
      { base: "b", head: "h" },
    );
    await request("/api/repos/acme/app/compare/aaa/bbb");
    expect(github.compareFiles).toHaveBeenCalledWith({ owner: "acme", repo: "app" }, "aaa", "bbb");
    await request("/api/repos/acme/app/commits/ccc/files");
    expect(github.commitFiles).toHaveBeenCalledWith({ owner: "acme", repo: "app" }, "ccc");
    expect((await request("/api/repos/acme/app/pulls/7/files")).status).toBe(400);
  });

  it("serves raw file contents", async () => {
    const res = await request("/api/repos/acme/app/contents/abc?path=src/a.ts");
    expect(await res.text()).toBe("body");
    expect(github.fileContents).toHaveBeenCalledWith(
      { owner: "acme", repo: "app" },
      "abc",
      "src/a.ts",
    );
    expect((await request("/api/repos/acme/app/contents/abc?path=missing")).status).toBe(404);
  });

  it("manages viewed state", async () => {
    const res = await request(
      "/api/repos/acme/app/pulls/7/state/viewed",
      json("PUT", { units: { viewed: ["u1"] }, changes: { viewed: ["c1:a.ts"] } }),
    );
    expect(res.status).toBe(200);
    const state = (await (
      await request("/api/repos/acme/app/pulls/7/state")
    ).json()) as ReviewState;
    expect(Object.keys(state.viewedUnits)).toEqual(["u1"]);
    expect(Object.keys(state.viewedChanges)).toEqual(["c1:a.ts"]);
    for (const bad of [
      { kind: "unit", ids: [], viewed: true },
      { units: { viewed: "u1" } },
      { commits: { viewed: [1] } },
      { changes: { removed: ["k"] } },
      [],
    ]) {
      const res = await request("/api/repos/acme/app/pulls/7/state/viewed", json("PUT", bad));
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }
  });

  it("creates, edits and deletes drafts", async () => {
    const created = await request(
      "/api/repos/acme/app/pulls/7/drafts",
      json("POST", {
        kind: "thread",
        path: "a.ts",
        subjectType: "LINE",
        line: 2,
        side: "RIGHT",
        commitOid: "h",
        body: "hi",
      }),
    );
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ id: "d1", kind: "thread", line: 2 });

    const edited = await request(
      "/api/repos/acme/app/pulls/7/drafts/d1",
      json("PATCH", { body: "edited" }),
    );
    expect(await edited.json()).toMatchObject({ body: "edited" });
    expect(
      (await request("/api/repos/acme/app/pulls/7/drafts/zz", json("PATCH", { body: "x" }))).status,
    ).toBe(404);

    const deleted = await request("/api/repos/acme/app/pulls/7/drafts/d1", {
      method: "DELETE",
      headers: { origin: BASE },
    });
    expect(deleted.status).toBe(204);
    expect((await store.get({ owner: "acme", repo: "app", number: 7 })).drafts).toEqual([]);
  });

  it("rejects invalid drafts", async () => {
    for (const bad of [
      { kind: "comment", body: "   " },
      {
        kind: "thread",
        path: "a.ts",
        subjectType: "LINE",
        side: "RIGHT",
        commitOid: "h",
        body: "x",
      },
      { kind: "reply", body: "x" },
      { kind: "other", body: "x" },
    ]) {
      const res = await request("/api/repos/acme/app/pulls/7/drafts", json("POST", bad));
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }
  });

  it("stores the review body", async () => {
    await request("/api/repos/acme/app/pulls/7/state/review-body", json("PUT", { body: "LGTM" }));
    expect((await store.get({ owner: "acme", repo: "app", number: 7 })).reviewBody).toBe("LGTM");
  });

  it("validates the review event on submit", async () => {
    const res = await request(
      "/api/repos/acme/app/pulls/7/submit",
      json("POST", { event: "MERGE", body: "" }),
    );
    expect(res.status).toBe(400);
  });

  describe("posting a comment at once", () => {
    const COMMENTS = "/api/repos/acme/app/pulls/7/comments";

    it("posts to GitHub and answers with the comment's address", async () => {
      const res = await request(COMMENTS, json("POST", { kind: "comment", body: "Hi" }));
      expect(res.status).toBe(201);
      await expect(res.json()).resolves.toEqual({ url: "https://github.com/c/1" });
      expect(restCalls).toEqual([
        {
          path: "/repos/acme/app/issues/7/comments",
          options: { method: "POST", body: { body: "Hi" } },
        },
      ]);
    });

    it("checks the comment like a draft", async () => {
      const res = await request(COMMENTS, json("POST", { kind: "comment", body: " " }));
      expect(res.status).toBe(400);
      expect(restCalls).toEqual([]);
    });

    it("tells why an attachment kept it from being posted", async () => {
      const name = await attachments.add(
        { owner: "acme", repo: "app", number: 7 },
        "image/png",
        new Uint8Array([1]),
      );
      const body = `![image](${localAttachmentPath({ owner: "acme", repo: "app", number: 7 }, name)})`;
      const res = await request(COMMENTS, json("POST", { kind: "comment", body }));
      expect(res.status).toBe(422);
      await expect(res.json()).resolves.toEqual({
        error: "Could not upload an image: Validation Failed",
      });
    });

    it("passes on what GitHub refuses", async () => {
      const res = await request(
        COMMENTS,
        json("POST", { kind: "reply", threadId: "T", body: "x" }),
      );
      expect(res.status).toBe(422);
    });
  });

  it("resolves threads", async () => {
    await request("/api/threads/T1/resolve", json("POST", { resolved: true }));
    expect(github.setThreadResolved).toHaveBeenCalledWith("T1", true);
  });

  it("adds and removes reactions", async () => {
    const res = await request(
      "/api/reactions/IC_1",
      json("POST", { content: "HEART", reacted: true }),
    );
    await expect(res.json()).resolves.toEqual({
      reactions: [{ content: "HEART", count: 1, viewerHasReacted: true }],
    });
    await request("/api/reactions/IC_1", json("POST", { content: "HEART", reacted: false }));
    expect(github.react).toHaveBeenNthCalledWith(1, "IC_1", "HEART", true);
    expect(github.react).toHaveBeenNthCalledWith(2, "IC_1", "HEART", false);
  });

  it("rejects unknown reactions", async () => {
    for (const body of [{ content: "SMILE", reacted: true }, { content: "HEART" }]) {
      const res = await request("/api/reactions/IC_1", json("POST", body));
      expect(res.status).toBe(400);
    }
    expect(github.react).not.toHaveBeenCalled();
  });

  it("lists who reacted", async () => {
    const res = await request("/api/reactions/IC_1");
    await expect(res.json()).resolves.toEqual({
      groups: [{ content: "HEART", count: 1, logins: ["me"] }],
    });
    expect(github.reactors).toHaveBeenCalledWith("IC_1");
  });

  it("renders markdown", async () => {
    const res = await request("/api/repos/acme/app/markdown", json("POST", { text: "x" }));
    await expect(res.json()).resolves.toEqual({ html: "<p>x</p>" });
  });

  describe("pasted images", () => {
    const PR = { owner: "acme", repo: "app", number: 7 };
    const IMAGES = "/api/repos/acme/app/pulls/7/images";
    const upload = (type: string, body: string | Uint8Array<ArrayBuffer>, origin = BASE) =>
      request(IMAGES, { method: "POST", headers: { "content-type": type, origin }, body });

    it("stores an image locally and serves it back", async () => {
      const res = await upload("image/png", new Uint8Array([1, 2, 3]));
      expect(res.status).toBe(201);
      const { path } = (await res.json()) as { path: string };
      expect(path).toMatch(/^\/api\/repos\/acme\/app\/pulls\/7\/images\/[0-9a-f-]{36}\.png$/);

      const image = await request(path);
      expect(image.status).toBe(200);
      expect(image.headers.get("content-type")).toBe("image/png");
      expect(image.headers.get("x-content-type-options")).toBe("nosniff");
      expect([...new Uint8Array(await image.arrayBuffer())]).toEqual([1, 2, 3]);
    });

    it("stores a video, which may be larger than an image", async () => {
      const bytes = new Uint8Array(MAX_IMAGE_BYTES + 1);
      const res = await upload("video/mp4", bytes);
      expect(res.status).toBe(201);
      const { path } = (await res.json()) as { path: string };
      expect(path).toMatch(/\/images\/[0-9a-f-]{36}\.mp4$/);

      const video = await request(path);
      expect(video.headers.get("content-type")).toBe("video/mp4");
      expect(video.headers.get("accept-ranges")).toBe("bytes");
      expect((await video.arrayBuffer()).byteLength).toBe(bytes.length);
    });

    it("serves part of a file, so that a video can be played from any point", async () => {
      const { path } = (await (
        await upload("video/webm", new Uint8Array([1, 2, 3, 4]))
      ).json()) as {
        path: string;
      };
      const part = await request(path, { headers: { range: "bytes=1-2" } });
      expect(part.status).toBe(206);
      expect(part.headers.get("content-range")).toBe("bytes 1-2/4");
      expect(part.headers.get("content-type")).toBe("video/webm");
      expect([...new Uint8Array(await part.arrayBuffer())]).toEqual([2, 3]);

      const outside = await request(path, { headers: { range: "bytes=4-" } });
      expect(outside.status).toBe(416);
      expect(outside.headers.get("content-range")).toBe("bytes */4");
    });

    it("answers 404 for an unknown image", async () => {
      const path = localAttachmentPath(PR, "11111111-1111-4111-8111-111111111111.png");
      expect((await request(path)).status).toBe(404);
    });

    it("accepts only the image and video types GitHub shows", async () => {
      // SVG can carry scripts, which would run with access to this API.
      for (const type of [
        "image/svg+xml",
        "image/bmp",
        "video/x-msvideo",
        "text/plain",
        "application/json",
      ]) {
        expect((await upload(type, "x")).status, type).toBe(415);
      }
    });

    it("rejects empty and oversized files", async () => {
      expect((await upload("image/png", new Uint8Array())).status).toBe(400);
      const image = await upload("image/png", new Uint8Array(MAX_IMAGE_BYTES + 1));
      expect(image.status).toBe(413);
      await expect(image.json()).resolves.toEqual({ error: "Images can be at most 10 MB." });
      const video = await upload("video/quicktime", new Uint8Array(MAX_VIDEO_BYTES + 1));
      expect(video.status).toBe(413);
      await expect(video.json()).resolves.toEqual({ error: "Videos can be at most 100 MB." });
    });

    it("rejects images from other origins", async () => {
      const res = await upload("image/png", new Uint8Array([1]), "https://evil.example");
      expect(res.status).toBe(403);
    });

    it("refuses at once when GitHub would not take the image later", async () => {
      viewerPermission = "READ";
      const res = await upload("image/png", new Uint8Array([1]));
      expect(res.status).toBe(403);
      await expect(res.json()).resolves.toEqual({ error: expect.stringMatching(/write access/) });
    });

    it("cleans up abandoned images but keeps those in drafts and the summary", async () => {
      const add = () => attachments.add(PR, "image/png", new Uint8Array([1]));
      const [inDraft, inSummary, abandoned] = [await add(), await add(), await add()];
      await store.addDraft(PR, { kind: "comment", body: localAttachmentPath(PR, inDraft) });
      await store.setReviewBody(PR, localAttachmentPath(PR, inSummary));
      const old = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
      for (const name of [inDraft, inSummary, abandoned]) {
        await utimes(join(dir, "images/acme/app/7", name), old, old);
      }

      await upload("image/png", new Uint8Array([1]));

      await expect(attachments.get(PR, inDraft)).resolves.not.toBeNull();
      await expect(attachments.get(PR, inSummary)).resolves.not.toBeNull();
      await expect(attachments.get(PR, abandoned)).resolves.toBeNull();
    });
  });

  it("previews links", async () => {
    const res = await request(`/api/preview?url=${encodeURIComponent("https://example.com")}`);
    await expect(res.json()).resolves.toEqual({ kind: "web", url: "https://example.com" });
    expect((await request("/api/preview")).status).toBe(400);
  });

  it("answers unknown API paths with 404 JSON", async () => {
    const res = await request("/api/nope");
    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toEqual({ error: "Not found" });
  });
});
