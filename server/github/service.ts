import type {
  ChangedFile,
  CommitInfo,
  DashboardResponse,
  DashboardTab,
  FileCommitsResponse,
  FilesResponse,
  PullDetail,
  ReactionContent,
  ReactionGroup,
  ReactorsResponse,
} from "../../shared/types.ts";
import type { Cache } from "../store/cache.ts";
import type { PullKey } from "../store/reviewStore.ts";
import { GitHubError, type GitHubClient } from "./client.ts";
import { mapWithConcurrency } from "./concurrency.ts";
import { fillMissingPatches } from "./fillPatches.ts";
import {
  dashboardSearchQuery,
  mapCommit,
  mapPullDetail,
  mapPullSummary,
  mapReactions,
  mapRestFile,
  type GqlCommit,
  type GqlPullDetail,
  type GqlPullSummary,
  type GqlReactable,
  type RestFile,
} from "./mappers.ts";
import {
  ADD_REACTION_MUTATION,
  DASHBOARD_QUERY,
  PULL_COMMITS_QUERY,
  PULL_DETAIL_QUERY,
  REACTORS_QUERY,
  REMOVE_REACTION_MUTATION,
  RESOLVE_THREAD_MUTATION,
  UNRESOLVE_THREAD_MUTATION,
  VIEWER_QUERY,
  pullConnectionPageQuery,
} from "./queries.ts";

export interface RepoKey {
  owner: string;
  repo: string;
}

/** GitHub caps the files of compare/commit responses at this many entries. */
const FILE_LIST_CAP = 300;
/** GitHub caps the PR files API at this many entries. */
const PULL_FILE_LIST_CAP = 3000;
/** Bump when the patches Rocky computes change, so cached file lists are rebuilt. */
const PATCHED_CACHE_VERSION = "v1";
const FULL_SHA = /^[0-9a-f]{40}$/i;

interface PageInfo {
  hasNextPage: boolean;
  endCursor: string | null;
}

interface Connection<T> {
  pageInfo?: PageInfo;
  nodes: Array<T | null>;
}

export type GitHubService = ReturnType<typeof createGitHubService>;

export function createGitHubService({ client, cache }: { client: GitHubClient; cache: Cache }) {
  const repoPath = ({ owner, repo }: RepoKey) =>
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

  async function remainingPages<T>(
    pr: PullKey,
    connection: "comments" | "reviews" | "reviewThreads",
    first: Connection<T>,
  ): Promise<Array<T | null>> {
    const nodes = [...first.nodes];
    let pageInfo = first.pageInfo;
    while (pageInfo?.hasNextPage && pageInfo.endCursor) {
      const data = await client.graphql<{
        repository: { pullRequest: Record<string, Connection<T>> };
      }>(pullConnectionPageQuery(connection), {
        owner: pr.owner,
        name: pr.repo,
        number: pr.number,
        after: pageInfo.endCursor,
      });
      const page = data.repository.pullRequest[connection]!;
      nodes.push(...page.nodes);
      pageInfo = page.pageInfo;
    }
    return nodes;
  }

  /** Raw text of a file, or null when it does not exist at `ref`. Not cached. */
  async function rawContents(repo: RepoKey, ref: string, path: string): Promise<string | null> {
    const encodedPath = path.split("/").map(encodeURIComponent).join("/");
    try {
      return await client.restText(
        `${repoPath(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`,
        "application/vnd.github.raw",
      );
    } catch (error) {
      if (error instanceof GitHubError && error.status === 404) return null;
      throw error;
    }
  }

  /** The compare response as GitHub gives it (patches may be missing). */
  function rawCompare(repo: RepoKey, base: string, head: string): Promise<FilesResponse> {
    return cache.getOrLoad(`compare:${repo.owner}/${repo.repo}:${base}...${head}`, async () => {
      const data = await client.rest<{ merge_base_commit: { sha: string }; files?: RestFile[] }>(
        `${repoPath(repo)}/compare/${base}...${head}?per_page=100`,
      );
      const files = (data.files ?? []).map(mapRestFile);
      return {
        base: data.merge_base_commit.sha,
        head,
        files,
        truncated: files.length >= FILE_LIST_CAP,
      };
    });
  }

  /** The commit's files as GitHub gives them (patches may be missing). */
  function rawCommit(repo: RepoKey, sha: string): Promise<FilesResponse> {
    return cache.getOrLoad(`commit:${repo.owner}/${repo.repo}:${sha}`, async () => {
      const data = await client.rest<{
        sha: string;
        parents: Array<{ sha: string }>;
        files?: RestFile[];
      }>(`${repoPath(repo)}/commits/${sha}`);
      const files = (data.files ?? []).map(mapRestFile);
      return {
        base: data.parents[0]?.sha ?? "",
        head: data.sha,
        files,
        truncated: files.length >= FILE_LIST_CAP,
      };
    });
  }

  async function withComputedPatches(
    repo: RepoKey,
    response: FilesResponse,
  ): Promise<FilesResponse> {
    const files = await fillMissingPatches(response.files, {
      base: response.base,
      head: response.head,
      load: (ref, path) => rawContents(repo, ref, path),
    });
    return { ...response, files };
  }

  const service = {
    async viewer() {
      const data = await client.graphql<{ viewer: { login: string; avatarUrl: string } }>(
        VIEWER_QUERY,
      );
      return data.viewer;
    },

    async dashboard(tab: DashboardTab, first = 50): Promise<DashboardResponse> {
      const data = await client.graphql<{
        search: { issueCount: number; nodes: Array<Partial<GqlPullSummary> | null> };
      }>(DASHBOARD_QUERY, { q: dashboardSearchQuery(tab), first });
      const pulls = data.search.nodes
        .filter((node): node is GqlPullSummary => Boolean(node && "number" in node))
        .map(mapPullSummary);
      return { tab, total: data.search.issueCount, pulls };
    },

    async pull(pr: PullKey): Promise<PullDetail> {
      const data = await client.graphql<{
        viewer: { login: string };
        repository: { pullRequest: GqlPullDetail | null };
      }>(PULL_DETAIL_QUERY, { owner: pr.owner, name: pr.repo, number: pr.number });
      const node = data.repository.pullRequest;
      if (!node) throw new GitHubError(404, "Pull request not found");
      node.comments.nodes = await remainingPages(pr, "comments", node.comments);
      node.reviews.nodes = await remainingPages(pr, "reviews", node.reviews);
      node.reviewThreads.nodes = await remainingPages(pr, "reviewThreads", node.reviewThreads);
      return mapPullDetail(node, data.viewer.login);
    },

    async commits(pr: PullKey): Promise<CommitInfo[]> {
      const commits: CommitInfo[] = [];
      let after: string | null = null;
      do {
        const data: {
          repository: { pullRequest: { commits: Connection<{ commit: GqlCommit }> } };
        } = await client.graphql(PULL_COMMITS_QUERY, {
          owner: pr.owner,
          name: pr.repo,
          number: pr.number,
          after,
        });
        const page = data.repository.pullRequest.commits;
        for (const node of page.nodes) if (node) commits.push(mapCommit(node.commit));
        after = page.pageInfo?.hasNextPage ? page.pageInfo.endCursor : null;
      } while (after);
      return commits;
    },

    /** Files changed between two commits (three-dot), with every patch GitHub could not give computed. */
    compareFiles(repo: RepoKey, base: string, head: string): Promise<FilesResponse> {
      return cache.getOrLoad(
        `compare-patched:${PATCHED_CACHE_VERSION}:${repo.owner}/${repo.repo}:${base}...${head}`,
        async () => withComputedPatches(repo, await rawCompare(repo, base, head)),
      );
    },

    /**
     * Files of the whole PR. A large compare response drops the patches of its
     * later files, so those are taken from the PR files API, which keeps far
     * more of them, as long as the file's blob is the same in both.
     */
    pullFiles(pr: PullKey, { base, head }: { base: string; head: string }): Promise<FilesResponse> {
      const key = `pull-patched:${PATCHED_CACHE_VERSION}:${pr.owner}/${pr.repo}#${pr.number}:${base}...${head}`;
      return cache.getOrLoad(key, async () => {
        const compared = await rawCompare(pr, base, head);
        if (!compared.truncated && compared.files.every((file) => file.patch)) return compared;
        const fromPull = (
          await client.restPaginate<RestFile>(
            `${repoPath(pr)}/pulls/${pr.number}/files?per_page=100`,
          )
        ).map(mapRestFile);
        if (compared.truncated) {
          return withComputedPatches(pr, {
            base: compared.base,
            head,
            files: fromPull,
            truncated: fromPull.length >= PULL_FILE_LIST_CAP,
          });
        }
        const byPath = new Map(fromPull.map((file) => [file.path, file]));
        const sameChange = (a: ChangedFile, b: ChangedFile | undefined): b is ChangedFile =>
          Boolean(b?.patch) &&
          a.blobSha === b!.blobSha &&
          a.status === b!.status &&
          a.previousPath === b!.previousPath;
        const files = compared.files.map((file) => {
          if (file.patch) return file;
          const other = byPath.get(file.path);
          return sameChange(file, other) ? other : file;
        });
        return withComputedPatches(pr, { ...compared, files });
      });
    },

    /** Files changed by one commit, relative to its first parent. */
    commitFiles(repo: RepoKey, sha: string): Promise<FilesResponse> {
      return cache.getOrLoad(
        `commit-patched:${PATCHED_CACHE_VERSION}:${repo.owner}/${repo.repo}:${sha}`,
        async () => withComputedPatches(repo, await rawCommit(repo, sha)),
      );
    },

    async fileCommits(pr: PullKey): Promise<FileCommitsResponse> {
      const commits = await service.commits(pr);
      // Only paths are needed here, so skip computing missing patches.
      const results = await mapWithConcurrency(commits, 6, (c) => rawCommit(pr, c.oid));
      const files: Record<string, string[]> = {};
      const add = (path: string, oid: string) => {
        const list = (files[path] ??= []);
        if (list.at(-1) !== oid) list.push(oid);
      };
      results.forEach((result, i) => {
        const oid = commits[i]!.oid;
        for (const file of result.files) {
          add(file.path, oid);
          if (file.previousPath) add(file.previousPath, oid);
        }
      });
      return { files };
    },

    fileContents(repo: RepoKey, ref: string, path: string): Promise<string | null> {
      if (!FULL_SHA.test(ref)) return rawContents(repo, ref, path);
      return cache.getOrLoad(`contents:${repo.owner}/${repo.repo}:${ref}:${path}`, () =>
        rawContents(repo, ref, path),
      );
    },

    renderMarkdown(repo: RepoKey, text: string): Promise<string> {
      return client.restText("/markdown", "text/html", {
        method: "POST",
        body: { text, mode: "gfm", context: `${repo.owner}/${repo.repo}` },
      });
    },

    /** Adds or removes the viewer's reaction; returns the subject's reactions afterwards. */
    async react(
      subjectId: string,
      content: ReactionContent,
      reacted: boolean,
    ): Promise<ReactionGroup[]> {
      const input = { input: { subjectId, content } };
      const subject = reacted
        ? (
            await client.graphql<{ addReaction: { subject: GqlReactable } }>(
              ADD_REACTION_MUTATION,
              input,
            )
          ).addReaction.subject
        : (
            await client.graphql<{ removeReaction: { subject: GqlReactable } }>(
              REMOVE_REACTION_MUTATION,
              input,
            )
          ).removeReaction.subject;
      return mapReactions(subject.reactionGroups);
    },

    async reactors(subjectId: string): Promise<ReactorsResponse> {
      const data = await client.graphql<{
        node: {
          reactionGroups?: Array<{
            content: ReactionContent;
            reactors: { totalCount: number; nodes: Array<{ login?: string } | null> };
          }> | null;
        } | null;
      }>(REACTORS_QUERY, { id: subjectId });
      const groups = (data.node?.reactionGroups ?? [])
        .filter((g) => g.reactors.totalCount > 0)
        .map((g) => ({
          content: g.content,
          count: g.reactors.totalCount,
          logins: g.reactors.nodes.flatMap((n) => (n?.login ? [n.login] : [])),
        }));
      return { groups };
    },

    async setThreadResolved(threadId: string, resolved: boolean): Promise<void> {
      await client.graphql(resolved ? RESOLVE_THREAD_MUTATION : UNRESOLVE_THREAD_MUTATION, {
        input: { threadId },
      });
    },
  };
  return service;
}
