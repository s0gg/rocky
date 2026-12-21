import {
  findLocalImages,
  IMAGE_EXTENSIONS,
  localImagePath,
  replaceLocalImages,
} from "../../shared/images.ts";
import type { ImageStore, StoredImage } from "../store/imageStore.ts";
import type { PullKey } from "../store/reviewStore.ts";
import { GitHubError, type GitHubClient } from "./client.ts";
import { IMAGE_REPOSITORY_QUERY } from "./queries.ts";

const UPLOAD_URL = "https://uploads.github.com/user-attachments/assets";
const UPLOAD_TIMEOUT_MS = 120_000;
const CAN_UPLOAD = ["ADMIN", "MAINTAIN", "WRITE"];

/**
 * The ID images for a repository are uploaded under. Fails when the viewer cannot
 * write to the repository, because GitHub then refuses uploads made with a token
 * (its website, which signs in differently, does not).
 */
export async function imageRepositoryId(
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
      `GitHub only accepts images from people with write access to ${owner}/${repo}.`,
    );
  }
  return databaseId;
}

/** Uploads an image the way `gh pr comment --attach` does and returns its URL. */
export async function uploadImage(
  client: GitHubClient,
  repositoryId: number,
  { type, bytes }: StoredImage,
): Promise<string> {
  const query = new URLSearchParams({
    name: `image.${IMAGE_EXTENSIONS[type]}`,
    content_type: type,
    repository_id: String(repositoryId),
  });
  let asset: { url?: string };
  try {
    asset = await client.rest(`${UPLOAD_URL}?${query.toString()}`, {
      method: "POST",
      bytes,
      timeoutMs: UPLOAD_TIMEOUT_MS,
    });
  } catch (error) {
    if (error instanceof GitHubError && error.status === 404) {
      throw new GitHubError(404, "GitHub requires write access to the repository.");
    }
    throw error;
  }
  if (!asset.url) throw new Error("GitHub returned no image URL.");
  return asset.url;
}

/**
 * Uploads the pasted images that `texts` refer to, each once. The returned
 * functions tell what is wrong with a text's images and put the uploaded URLs
 * into a text.
 */
export async function publishImages({
  client,
  images,
  pr,
  texts,
}: {
  client: GitHubClient;
  images: ImageStore;
  pr: PullKey;
  texts: readonly string[];
}): Promise<{ errorIn(text: string): string | null; resolve(text: string): string }> {
  const urls = new Map<string, string>();
  const errors = new Map<string, string>();
  let repositoryId: Promise<number> | undefined;

  for (const image of findLocalImages(texts.join("\n"))) {
    const path = localImagePath(image, image.name);
    try {
      const own = path === localImagePath(pr, image.name);
      const stored = own ? await images.get(pr, image.name) : null;
      if (!stored) {
        errors.set(path, "A pasted image is no longer available. Paste it again.");
        continue;
      }
      let url = await images.uploadedUrl(pr, image.name);
      if (!url) {
        repositoryId ??= imageRepositoryId(client, pr);
        url = await uploadImage(client, await repositoryId, stored);
        await images.setUploadedUrl(pr, image.name, url);
      }
      urls.set(path, url);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.set(path, `Could not upload an image: ${message}`);
    }
  }

  return {
    errorIn: (text) =>
      findLocalImages(text)
        .map((image) => errors.get(localImagePath(image, image.name)))
        .find((message) => message !== undefined) ?? null,
    resolve: (text) =>
      replaceLocalImages(text, (image) => {
        const path = localImagePath(image, image.name);
        return urls.get(path) ?? path;
      }),
  };
}
