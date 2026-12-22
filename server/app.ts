import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import {
  attachmentTooLarge,
  findLocalAttachments,
  isAttachmentType,
  localAttachmentPath,
  maxAttachmentBytes,
  UNSUPPORTED_ATTACHMENT,
  type AttachmentType,
} from "../shared/attachments.ts";
import {
  DASHBOARD_TABS,
  type DashboardTab,
  type LinkPreview,
  type PasteAttachmentResponse,
  type PostCommentResponse,
  type ReactResponse,
} from "../shared/types.ts";
import { GitHubError, type GitHubClient } from "./github/client.ts";
import { uploadRepositoryId } from "./github/attachments.ts";
import type { GitHubService } from "./github/service.ts";
import { postComment } from "./github/postComment.ts";
import { submitReview } from "./github/submitReview.ts";
import { byteRange } from "./range.ts";
import type { AttachmentStore } from "./store/attachmentStore.ts";
import type { PullKey, ReviewStore } from "./store/reviewStore.ts";
import {
  parseBodyField,
  parseDraftInput,
  parseReactRequest,
  parseViewedUpdate,
  parseSubmit,
  type Parsed,
} from "./validate.ts";

export interface AppDeps {
  github: GitHubService;
  client: GitHubClient;
  store: ReviewStore;
  attachments: AttachmentStore;
  previewer: { preview(url: string): Promise<LinkPreview> };
}

/** How long an attachment that no draft refers to is kept; its comment may still be open. */
const ABANDONED_ATTACHMENT_MS = 7 * 24 * 60 * 60 * 1000;

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function isLoopbackHost(host: string | undefined): boolean {
  if (!host) return false;
  const hostname = host.startsWith("[")
    ? host.slice(0, host.indexOf("]") + 1)
    : host.split(":")[0]!;
  return LOOPBACK_HOSTS.has(hostname.toLowerCase());
}

function isLoopbackOrigin(origin: string): boolean {
  try {
    return isLoopbackHost(new URL(origin).host);
  } catch {
    return false;
  }
}

class HttpError extends Error {
  readonly status: ContentfulStatusCode;
  constructor(status: ContentfulStatusCode, message: string) {
    super(message);
    this.status = status;
  }
}

function unwrap<T>(parsed: Parsed<T>): T {
  if (!parsed.ok) throw new HttpError(400, parsed.error);
  return parsed.value;
}

function pullKey(c: Context): PullKey {
  const number = Number(c.req.param("number"));
  if (!Number.isInteger(number) || number <= 0)
    throw new HttpError(400, "Invalid pull request number.");
  return { owner: c.req.param("owner")!, repo: c.req.param("repo")!, number };
}

function repoKey(c: Context) {
  return { owner: c.req.param("owner")!, repo: c.req.param("repo")! };
}

async function readJson(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new HttpError(400, "Invalid JSON body.");
  }
}

export function createApp({ github, client, store, attachments, previewer }: AppDeps) {
  const app = new Hono();

  // The server holds a GitHub token, so only answer requests addressed to a
  // loopback host name (blocks DNS rebinding) and only accept writes from our
  // own origin with a JSON body or an attachment, types other sites cannot send
  // without asking first (blocks cross-site request forgery).
  app.use("/api/*", async (c, next) => {
    if (!isLoopbackHost(c.req.header("host") ?? new URL(c.req.url).host)) {
      return c.json({ error: "Forbidden host." }, 403);
    }
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      const origin = c.req.header("origin");
      if (origin && !isLoopbackOrigin(origin)) return c.json({ error: "Forbidden origin." }, 403);
      const type = c.req.header("content-type") ?? "";
      if (c.req.method === "POST" && c.req.path.endsWith("/images")) {
        if (!isAttachmentType(type)) return c.json({ error: UNSUPPORTED_ATTACHMENT }, 415);
      } else if (c.req.method !== "DELETE" && !type.startsWith("application/json")) {
        return c.json({ error: "Expected application/json." }, 415);
      }
    }
    await next();
  });

  app.get("/api/viewer", async (c) => c.json(await github.viewer()));

  app.get("/api/dashboard", async (c) => {
    const tab = (c.req.query("tab") ?? "review-requested") as DashboardTab;
    if (!DASHBOARD_TABS.includes(tab)) throw new HttpError(400, "Unknown tab.");
    const result = await github.dashboard(tab);
    for (const pull of result.pulls) {
      pull.draftCount = await store.draftCount({
        owner: pull.repo.owner,
        repo: pull.repo.name,
        number: pull.number,
      });
    }
    return c.json(result);
  });

  app.get("/api/repos/:owner/:repo/pulls/:number", async (c) =>
    c.json(await github.pull(pullKey(c))),
  );

  app.get("/api/repos/:owner/:repo/pulls/:number/commits", async (c) =>
    c.json(await github.commits(pullKey(c))),
  );

  app.get("/api/repos/:owner/:repo/pulls/:number/files", async (c) => {
    const pr = pullKey(c);
    const base = c.req.query("base");
    const head = c.req.query("head");
    if (!base || !head) throw new HttpError(400, "base and head are required.");
    return c.json(await github.pullFiles(pr, { base, head }));
  });

  app.get("/api/repos/:owner/:repo/pulls/:number/file-commits", async (c) =>
    c.json(await github.fileCommits(pullKey(c))),
  );

  app.get("/api/repos/:owner/:repo/compare/:base/:head", async (c) =>
    c.json(await github.compareFiles(repoKey(c), c.req.param("base"), c.req.param("head"))),
  );

  app.get("/api/repos/:owner/:repo/commits/:sha/files", async (c) =>
    c.json(await github.commitFiles(repoKey(c), c.req.param("sha"))),
  );

  app.get("/api/repos/:owner/:repo/contents/:ref", async (c) => {
    const path = c.req.query("path");
    if (!path) throw new HttpError(400, "path is required.");
    const contents = await github.fileContents(repoKey(c), c.req.param("ref"), path);
    if (contents === null) throw new HttpError(404, "File not found.");
    return c.text(contents);
  });

  app.post("/api/repos/:owner/:repo/markdown", async (c) => {
    const body = (await readJson(c)) as { text?: unknown };
    if (typeof body.text !== "string") throw new HttpError(400, "text must be a string.");
    return c.json({ html: await github.renderMarkdown(repoKey(c), body.text) });
  });

  app.get("/api/reactions/:subjectId", async (c) =>
    c.json(await github.reactors(c.req.param("subjectId"))),
  );

  app.post("/api/reactions/:subjectId", async (c) => {
    const { content, reacted } = unwrap(parseReactRequest(await readJson(c)));
    const reactions = await github.react(c.req.param("subjectId"), content, reacted);
    return c.json({ reactions } satisfies ReactResponse);
  });

  app.post("/api/threads/:threadId/resolve", async (c) => {
    const body = (await readJson(c)) as { resolved?: unknown };
    if (typeof body.resolved !== "boolean") throw new HttpError(400, "resolved must be a boolean.");
    await github.setThreadResolved(c.req.param("threadId"), body.resolved);
    return c.json({ ok: true });
  });

  app.get("/api/repos/:owner/:repo/pulls/:number/state", async (c) =>
    c.json(await store.get(pullKey(c))),
  );

  app.put("/api/repos/:owner/:repo/pulls/:number/state/viewed", async (c) => {
    const pr = pullKey(c);
    return c.json(await store.updateViewed(pr, unwrap(parseViewedUpdate(await readJson(c)))));
  });

  app.put("/api/repos/:owner/:repo/pulls/:number/state/review-body", async (c) => {
    const pr = pullKey(c);
    await store.setReviewBody(pr, unwrap(parseBodyField(await readJson(c))));
    return c.json({ ok: true });
  });

  app.post("/api/repos/:owner/:repo/pulls/:number/drafts", async (c) => {
    const pr = pullKey(c);
    return c.json(await store.addDraft(pr, unwrap(parseDraftInput(await readJson(c)))), 201);
  });

  app.patch("/api/repos/:owner/:repo/pulls/:number/drafts/:id", async (c) => {
    const pr = pullKey(c);
    const body = unwrap(parseBodyField(await readJson(c)));
    const draft = await store.updateDraft(pr, c.req.param("id"), { body });
    if (!draft) throw new HttpError(404, "Draft not found.");
    return c.json(draft);
  });

  app.delete("/api/repos/:owner/:repo/pulls/:number/drafts/:id", async (c) => {
    await store.deleteDraft(pullKey(c), c.req.param("id"));
    return c.body(null, 204);
  });

  app.post(
    "/api/repos/:owner/:repo/pulls/:number/images",
    async (c, next) => {
      const type = c.req.header("content-type") ?? "";
      if (!isAttachmentType(type)) throw new HttpError(415, UNSUPPORTED_ATTACHMENT);
      const limit = bodyLimit({
        maxSize: maxAttachmentBytes(type),
        onError: (c) => c.json({ error: attachmentTooLarge(type) }, 413),
      });
      return limit(c, next);
    },
    async (c) => {
      const pr = pullKey(c);
      const type = c.req.header("content-type") as AttachmentType; // Checked above.
      const bytes = new Uint8Array(await c.req.arrayBuffer());
      if (bytes.length === 0) throw new HttpError(400, "The file is empty.");
      // Better to hear now than on submit that GitHub will not take the file.
      await uploadRepositoryId(client, pr);

      const { drafts, reviewBody } = await store.get(pr);
      const texts = [reviewBody, ...drafts.map((draft) => draft.body)].join("\n");
      await attachments.prune(pr, {
        keep: new Set(findLocalAttachments(texts).map((attachment) => attachment.name)),
        before: new Date(Date.now() - ABANDONED_ATTACHMENT_MS),
      });
      const path = localAttachmentPath(pr, await attachments.add(pr, type, bytes));
      return c.json({ path } satisfies PasteAttachmentResponse, 201);
    },
  );

  app.get("/api/repos/:owner/:repo/pulls/:number/images/:name", async (c) => {
    const attachment = await attachments.get(pullKey(c), c.req.param("name"));
    if (!attachment) throw new HttpError(404, "Attachment not found.");
    const { bytes, type } = attachment;
    const headers = {
      "content-type": type,
      "x-content-type-options": "nosniff",
      "cache-control": "private, max-age=31536000, immutable",
      // Lets a video be played from any point (and at all, in Safari).
      "accept-ranges": "bytes",
    };
    const range = byteRange(c.req.header("range"), bytes.length);
    if (range === "unsatisfiable") {
      return c.body(null, 416, { ...headers, "content-range": `bytes */${bytes.length}` });
    }
    if (!range) return c.body(bytes, 200, headers);
    return c.body(bytes.subarray(range.start, range.end + 1), 206, {
      ...headers,
      "content-range": `bytes ${range.start}-${range.end}/${bytes.length}`,
    });
  });

  app.post("/api/repos/:owner/:repo/pulls/:number/comments", async (c) => {
    const pr = pullKey(c);
    const input = unwrap(parseDraftInput(await readJson(c)));
    const result = await postComment({ client, store, attachments, pr, input });
    if (!result.ok) throw new HttpError(422, result.message);
    return c.json({ url: result.url } satisfies PostCommentResponse, 201);
  });

  app.post("/api/repos/:owner/:repo/pulls/:number/submit", async (c) => {
    const pr = pullKey(c);
    const { event, body } = unwrap(parseSubmit(await readJson(c)));
    return c.json(await submitReview({ client, store, attachments, pr, event, body }));
  });

  app.get("/api/preview", async (c) => {
    const url = c.req.query("url");
    if (!url) throw new HttpError(400, "url is required.");
    return c.json(await previewer.preview(url));
  });

  app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));

  app.onError((error, c) => {
    if (error instanceof HttpError) return c.json({ error: error.message }, error.status);
    if (error instanceof GitHubError) {
      const status = (
        error.status >= 400 && error.status < 600 ? error.status : 502
      ) as ContentfulStatusCode;
      return c.json({ error: error.message }, status);
    }
    console.error(error);
    return c.json({ error: error instanceof Error ? error.message : "Internal error" }, 500);
  });

  return app;
}
