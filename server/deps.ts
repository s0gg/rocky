import { homedir } from "node:os";
import { join } from "node:path";
import type { AppDeps } from "./app.ts";
import { createGitHubClient } from "./github/client.ts";
import { createGitHubService } from "./github/service.ts";
import { createGhTokenProvider } from "./github/token.ts";
import { createPreviewer } from "./preview.ts";
import { createDiskCache } from "./store/cache.ts";
import { createAttachmentStore } from "./store/attachmentStore.ts";
import { createReviewStore } from "./store/reviewStore.ts";

export function dataDir(): string {
  return (
    process.env.ROCKY_DATA_DIR ??
    join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "rocky")
  );
}

export function cacheDir(): string {
  return (
    process.env.ROCKY_CACHE_DIR ??
    join(process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "rocky")
  );
}

/** Wires the real dependencies: token from `gh`, GitHub API client, local stores. */
export function createDeps(): AppDeps {
  const client = createGitHubClient({ tokenProvider: createGhTokenProvider() });
  const github = createGitHubService({ client, cache: createDiskCache({ dir: cacheDir() }) });
  const store = createReviewStore({ dir: join(dataDir(), "reviews") });
  const attachments = createAttachmentStore({ dir: join(dataDir(), "images") });
  const previewer = createPreviewer({
    client,
    fileContents: (repo, ref, path) => github.fileContents(repo, ref, path),
  });
  return { github, client, store, attachments, previewer };
}
