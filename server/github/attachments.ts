import {
  ATTACHMENT_EXTENSIONS,
  attachmentKind,
  findLocalAttachments,
  localAttachmentPath,
  replaceLocalAttachments,
} from "../../shared/attachments.ts";
import type { AttachmentStore, StoredAttachment } from "../store/attachmentStore.ts";
import type { PullKey } from "../store/reviewStore.ts";
import { GitHubError, type GitHubClient } from "./client.ts";
import { IMAGE_REPOSITORY_QUERY } from "./queries.ts";

const UPLOAD_URL = "https://uploads.github.com/user-attachments/assets";
const CAN_UPLOAD = ["ADMIN", "MAINTAIN", "WRITE"];

/**
 * The ID attachments for a repository are uploaded under. Fails when the viewer cannot
 * write to the repository, because GitHub then refuses uploads made with a token
 * (its website, which signs in differently, does not).
 */
export async function uploadRepositoryId(
  client: GitHubClient,
  { owner, repo }: { owner: string; repo: string },
): Promise<number> {
  const data = await client.graphql<{
    repository: { databaseId: number; viewerPermission: string | null };
  }>(IMAGE_REPOSITORY_QUERY, { owner, name: repo });
  const { databaseId, viewerPermission } = data.repository;
  // There is no viewerPermission for some kinds of token; GitHub decides on upload.
  if (viewerPermission !== null && !CAN_UPLOAD.includes(viewerPermission)) {
    throw new GitHubError(
      403,
      `GitHub only accepts images and videos from people with write access to ${owner}/${repo}.`,
    );
  }
  return databaseId;
}

/** How long to wait for GitHub to take a file: two minutes, and a second for each 100 kB. */
export const uploadTimeoutMs = (bytes: number): number =>
  120_000 + Math.ceil(bytes / 100_000) * 1000;

/** Uploads a file the way `gh pr comment --attach` does and returns its URL. */
export async function uploadAttachment(
  client: GitHubClient,
  repositoryId: number,
  { type, bytes }: StoredAttachment,
): Promise<string> {
  const query = new URLSearchParams({
    name: `${attachmentKind(type)}.${ATTACHMENT_EXTENSIONS[type]}`,
    content_type: type,
    repository_id: String(repositoryId),
  });
  let asset: { url?: string };
  try {
    asset = await client.rest(`${UPLOAD_URL}?${query.toString()}`, {
      method: "POST",
      bytes,
      timeoutMs: uploadTimeoutMs(bytes.length),
    });
  } catch (error) {
    if (error instanceof GitHubError && error.status === 404) {
      throw new GitHubError(404, "GitHub requires write access to the repository.");
    }
    throw error;
  }
  if (!asset.url) throw new Error("GitHub returned no URL for the file.");
  return asset.url;
}

/**
 * Uploads the pasted attachments that `texts` refer to, each once. The returned
 * functions tell what is wrong with a text's attachments and put the uploaded URLs
 * into a text.
 */
export async function publishAttachments({
  client,
  attachments,
  pr,
  texts,
}: {
  client: GitHubClient;
  attachments: AttachmentStore;
  pr: PullKey;
  texts: readonly string[];
}): Promise<{ errorIn(text: string): string | null; resolve(text: string): string }> {
  const urls = new Map<string, string>();
  const errors = new Map<string, string>();
  let repositoryId: Promise<number> | undefined;

  for (const attachment of findLocalAttachments(texts.join("\n"))) {
    const path = localAttachmentPath(attachment, attachment.name);
    const kind = attachmentKind(attachment.name);
    try {
      const own = path === localAttachmentPath(pr, attachment.name);
      const stored = own ? await attachments.get(pr, attachment.name) : null;
      if (!stored) {
        errors.set(path, `A pasted ${kind} is no longer available. Add it again.`);
        continue;
      }
      let url = await attachments.uploadedUrl(pr, attachment.name);
      if (!url) {
        repositoryId ??= uploadRepositoryId(client, pr);
        url = await uploadAttachment(client, await repositoryId, stored);
        await attachments.setUploadedUrl(pr, attachment.name, url);
      }
      urls.set(path, url);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.set(path, `Could not upload ${kind === "video" ? "a video" : "an image"}: ${message}`);
    }
  }

  return {
    errorIn: (text) =>
      findLocalAttachments(text)
        .map((attachment) => errors.get(localAttachmentPath(attachment, attachment.name)))
        .find((message) => message !== undefined) ?? null,
    resolve: (text) =>
      replaceLocalAttachments(text, (attachment) => {
        const path = localAttachmentPath(attachment, attachment.name);
        return urls.get(path) ?? path;
      }),
  };
}

/** Removes the attachments that posted texts referred to, except those an unposted one still needs. */
export async function removePostedAttachments({
  attachments,
  pr,
  posted,
  unposted,
}: {
  attachments: AttachmentStore;
  pr: PullKey;
  posted: readonly string[];
  unposted: readonly string[];
}): Promise<void> {
  const names = (texts: readonly string[]) =>
    findLocalAttachments(texts.join("\n")).map((attachment) => attachment.name);
  const needed = new Set(names(unposted));
  await attachments.remove(
    pr,
    names(posted).filter((name) => !needed.has(name)),
  );
}
