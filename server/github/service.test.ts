import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { createDiskCache, type Cache } from "../store/cache.ts";
import { GitHubError } from "./client.ts";
import { createGitHubService } from "./service.ts";
import { createFakeClient } from "./testing.ts";

const PR = { owner: "acme", repo: "app", number: 7 };
const REPO = { owner: "acme", repo: "app" };

function pullNode(overrides: Record<string, unknown> = {}) {
  return {
    id: "PR_1",
    number: 7,
    title: "T",
    url: "u",
    isDraft: false,
    state: "OPEN",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    additions: 1,
    deletions: 1,
    changedFiles: 1,
    headRefName: "f",
    baseRefName: "main",
    headRefOid: "head",
    reviewDecision: null,
    author: null,
    repository: { name: "app", owner: { login: "acme" } },
    labels: { nodes: [] },
    reviewRequests: { nodes: [] },
    latestOpinionatedReviews: { nodes: [] },
    viewerLatestReview: null,
    commits: { nodes: [] },
    comments: { totalCount: 0, nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
    reviewThreads: { totalCount: 0, nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
    ...overrides,
  };
}

function thread(id: string) {
  return {
    id,
    path: "a.ts",
    subjectType: "LINE",
    line: 1,
    startLine: null,
    originalLine: 1,
    originalStartLine: null,
    diffSide: "RIGHT",
    startDiffSide: null,
    isResolved: false,
    isOutdated: false,
    viewerCanResolve: true,
    viewerCanUnresolve: false,
    viewerCanReply: true,
    comments: { nodes: [] },
  };
}

function commitNode(oid: string, parent: string) {
  return {
    commit: {
      oid,
      messageHeadline: oid,
      messageBody: "",
      authoredDate: "2026-01-01T00:00:00Z",
      committedDate: "2026-01-01T00:00:00Z",
      additions: 0,
      deletions: 0,
      changedFilesIfAvailable: 0,
      author: null,
      parents: { nodes: [{ oid: parent }] },
      statusCheckRollup: null,
    },
  };
}

const restFile = (filename: string, extra: Record<string, unknown> = {}) => ({
  filename,
  status: "modified",
  additions: 1,
  deletions: 0,
  patch: "@@ -1 +1 @@\n-a\n+b",
  sha: `sha-${filename}`,
  ...extra,
});

describe("GitHub service", () => {
  let dir: string;
  let cache: Cache;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "rocky-svc-"));
    cache = createDiskCache({ dir });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("searches the dashboard with the tab's query and skips non-PR nodes", async () => {
    const { client, graphqlCalls } = createFakeClient({
      graphql: {
        Dashboard: () => ({ search: { issueCount: 2, nodes: [pullNode(), {}] } }),
      },
    });
    const service = createGitHubService({ client, cache });
    const result = await service.dashboard("authored");
    expect(graphqlCalls[0]!.variables).toEqual({
      q: "is:pr is:open archived:false author:@me sort:updated-desc",
      first: 50,
    });
    expect(result.total).toBe(2);
    expect(result.pulls.map((p) => p.number)).toEqual([7]);
  });

  it("loads PR details and follows pagination of review threads", async () => {
    const { client, graphqlCalls } = createFakeClient({
      graphql: {
        PullDetail: () => ({
          viewer: { login: "me" },
          repository: {
            pullRequest: pullNode({
              body: "",
              bodyHTML: "",
              baseRefOid: "base",
              mergeable: "MERGEABLE",
              reviews: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
              reviewThreads: {
                totalCount: 2,
                nodes: [thread("T1")],
                pageInfo: { hasNextPage: true, endCursor: "c1" },
              },
            }),
          },
        }),
        PullConnectionPage: () => ({
          repository: {
            pullRequest: {
              reviewThreads: {
                nodes: [thread("T2")],
                pageInfo: { hasNextPage: false, endCursor: null },
              },
            },
          },
        }),
      },
    });
    const service = createGitHubService({ client, cache });
    const pull = await service.pull(PR);
    expect(pull.viewerLogin).toBe("me");
    expect(pull.threads.map((t) => t.id)).toEqual(["T1", "T2"]);
    expect(graphqlCalls[1]!.variables).toMatchObject({ after: "c1", number: 7 });
  });

  it("loads all commits across pages", async () => {
    const { client } = createFakeClient({
      graphql: {
        PullCommits: (vars) =>
          vars.after
            ? {
                repository: {
                  pullRequest: {
                    commits: {
                      pageInfo: { hasNextPage: false, endCursor: null },
                      nodes: [commitNode("c2", "c1")],
                    },
                  },
                },
              }
            : {
                repository: {
                  pullRequest: {
                    commits: {
                      pageInfo: { hasNextPage: true, endCursor: "x" },
                      nodes: [commitNode("c1", "base")],
                    },
                  },
                },
              },
      },
    });
    const service = createGitHubService({ client, cache });
    const commits = await service.commits(PR);
    expect(commits.map((c) => c.oid)).toEqual(["c1", "c2"]);
    expect(commits[1]!.parents).toEqual(["c1"]);
  });

  it("compares two commits and caches the result", async () => {
    const { client, restCalls } = createFakeClient({
      rest: (path) => {
        expect(path).toBe("/repos/acme/app/compare/aaa...bbb?per_page=100");
        return { merge_base_commit: { sha: "aaa" }, files: [restFile("x.ts")] };
      },
    });
    const service = createGitHubService({ client, cache });
    const first = await service.compareFiles(REPO, "aaa", "bbb");
    expect(first).toEqual({
      base: "aaa",
      head: "bbb",
      truncated: false,
      files: [
        {
          path: "x.ts",
          status: "modified",
          additions: 1,
          deletions: 0,
          patch: "@@ -1 +1 @@\n-a\n+b",
          blobSha: "sha-x.ts",
        },
      ],
    });
    await service.compareFiles(REPO, "aaa", "bbb");
    expect(restCalls).toHaveLength(1);
  });

  it("uses the merge base for the full PR diff and falls back to the PR files API when compare is capped", async () => {
    const many = Array.from({ length: 300 }, (_, i) => restFile(`f${i}`));
    const { client, restCalls } = createFakeClient({
      rest: (path) => {
        if (path.startsWith("/repos/acme/app/compare/"))
          return { merge_base_commit: { sha: "mb" }, files: many };
        if (path === "/repos/acme/app/pulls/7/files?per_page=100")
          return [...many, restFile("f300")];
        throw new GitHubError(404, "Not Found");
      },
    });
    const service = createGitHubService({ client, cache });
    const result = await service.pullFiles(PR, { base: "main-tip", head: "head" });
    expect(result.base).toBe("mb");
    expect(result.head).toBe("head");
    expect(result.files).toHaveLength(301);
    expect(result.truncated).toBe(false);
    expect(restCalls.map((c) => c.path)).toEqual([
      "/repos/acme/app/compare/main-tip...head?per_page=100",
      "/repos/acme/app/pulls/7/files?per_page=100",
    ]);
  });

  it("computes the patches a compare leaves out from the file contents, once", async () => {
    const { client, restCalls } = createFakeClient({
      rest: (path) => {
        if (path.startsWith("/repos/acme/app/compare/"))
          return {
            merge_base_commit: { sha: "mb" },
            files: [restFile("x.ts", { patch: null, additions: 0 })],
          };
        if (path === "/repos/acme/app/contents/x.ts?ref=mb") return "a\n";
        if (path === "/repos/acme/app/contents/x.ts?ref=bbb") return "b\n";
        throw new GitHubError(404, "Not Found");
      },
    });
    const service = createGitHubService({ client, cache });
    const result = await service.compareFiles(REPO, "aaa", "bbb");
    expect(result.files[0]).toMatchObject({
      patch: "@@ -1 +1 @@\n-a\n+b",
      additions: 1,
      deletions: 1,
      patchComputed: true,
    });
    const calls = restCalls.length;
    await service.compareFiles(REPO, "aaa", "bbb");
    expect(restCalls).toHaveLength(calls);
  });

  it("takes patches the compare leaves out from the PR files API when the blob is the same", async () => {
    const { client, restCalls } = createFakeClient({
      rest: (path) => {
        if (path.startsWith("/repos/acme/app/compare/"))
          return {
            merge_base_commit: { sha: "mb" },
            files: [
              restFile("a.ts"),
              restFile("b.ts", { patch: null, additions: 0 }),
              restFile("c.ts", { patch: null, additions: 0 }),
            ],
          };
        if (path === "/repos/acme/app/pulls/7/files?per_page=100")
          return [
            restFile("a.ts"),
            restFile("b.ts", { patch: "@@ -1 +1,2 @@\n b\n+c", additions: 2 }),
            restFile("c.ts", { sha: "sha-of-a-newer-push", patch: "@@ -1 +1 @@\n-z\n+zz" }),
          ];
        if (path === "/repos/acme/app/contents/c.ts?ref=mb") return "old\n";
        if (path === "/repos/acme/app/contents/c.ts?ref=head") return "new\n";
        throw new GitHubError(404, "Not Found");
      },
    });
    const service = createGitHubService({ client, cache });
    const result = await service.pullFiles(PR, { base: "main-tip", head: "head" });
    expect(result.files.map((f) => [f.path, f.patch, f.additions, f.patchComputed])).toEqual([
      ["a.ts", "@@ -1 +1 @@\n-a\n+b", 1, undefined],
      ["b.ts", "@@ -1 +1,2 @@\n b\n+c", 2, undefined],
      ["c.ts", "@@ -1 +1 @@\n-old\n+new", 1, true],
    ]);
    expect(restCalls.map((c) => c.path)).toEqual([
      "/repos/acme/app/compare/main-tip...head?per_page=100",
      "/repos/acme/app/pulls/7/files?per_page=100",
      "/repos/acme/app/contents/c.ts?ref=mb",
      "/repos/acme/app/contents/c.ts?ref=head",
    ]);
  });

  it("computes the missing patches of a commit against its first parent", async () => {
    const { client } = createFakeClient({
      rest: (path) => {
        if (path.endsWith("/commits/c2"))
          return {
            sha: "c2",
            parents: [{ sha: "c1" }],
            files: [restFile("y.ts", { patch: null })],
          };
        if (path === "/repos/acme/app/contents/y.ts?ref=c1") return "1\n";
        if (path === "/repos/acme/app/contents/y.ts?ref=c2") return "2\n";
        throw new GitHubError(404, "Not Found");
      },
    });
    const service = createGitHubService({ client, cache });
    const result = await service.commitFiles(REPO, "c2");
    expect(result.files[0]!.patch).toBe("@@ -1 +1 @@\n-1\n+2");
  });

  it("loads the files of a single commit relative to its first parent", async () => {
    const { client } = createFakeClient({
      rest: () => ({ sha: "c2", parents: [{ sha: "c1" }], files: [restFile("y.ts")] }),
    });
    const service = createGitHubService({ client, cache });
    const result = await service.commitFiles(REPO, "c2");
    expect(result).toMatchObject({ base: "c1", head: "c2", truncated: false });
    expect(result.files[0]!.path).toBe("y.ts");
  });

  it("maps each file to the PR commits that touched it, including old names of renames", async () => {
    const { client, restCalls } = createFakeClient({
      graphql: {
        PullCommits: () => ({
          repository: {
            pullRequest: {
              commits: {
                pageInfo: { hasNextPage: false, endCursor: null },
                nodes: [commitNode("c1", "base"), commitNode("c2", "c1")],
              },
            },
          },
        }),
      },
      rest: (path) => {
        if (path.endsWith("/commits/c1"))
          return {
            sha: "c1",
            parents: [{ sha: "base" }],
            files: [restFile("a.ts"), restFile("b.ts")],
          };
        if (path.endsWith("/commits/c2"))
          return {
            sha: "c2",
            parents: [{ sha: "c1" }],
            files: [
              restFile("a.ts", { patch: null }),
              restFile("c.ts", { status: "renamed", previous_filename: "b.ts" }),
            ],
          };
        throw new GitHubError(404, "Not Found");
      },
    });
    const service = createGitHubService({ client, cache });
    await expect(service.fileCommits(PR)).resolves.toEqual({
      files: { "a.ts": ["c1", "c2"], "b.ts": ["c1", "c2"], "c.ts": ["c2"] },
    });
    expect(restCalls.some((call) => call.path.includes("/contents/"))).toBe(false);
  });

  it("returns raw file contents and null for missing files", async () => {
    const { client, restCalls } = createFakeClient({
      rest: (path, options) => {
        expect(options.accept).toBe("application/vnd.github.raw");
        if (path.includes("missing")) throw new GitHubError(404, "Not Found");
        return "file body";
      },
    });
    const service = createGitHubService({ client, cache });
    const sha = "0123456789abcdef0123456789abcdef01234567";
    await expect(service.fileContents(REPO, sha, "dir/a b.ts")).resolves.toBe("file body");
    expect(restCalls[0]!.path).toBe(`/repos/acme/app/contents/dir/a%20b.ts?ref=${sha}`);
    await service.fileContents(REPO, sha, "dir/a b.ts");
    expect(restCalls).toHaveLength(1);
    await expect(service.fileContents(REPO, sha, "missing.ts")).resolves.toBeNull();
  });

  it("renders markdown in the repository context", async () => {
    const { client, restCalls } = createFakeClient({ rest: () => "<p>hi</p>" });
    const service = createGitHubService({ client, cache });
    await expect(service.renderMarkdown(REPO, "hi")).resolves.toBe("<p>hi</p>");
    expect(restCalls[0]).toEqual({
      path: "/markdown",
      options: {
        method: "POST",
        accept: "text/html",
        body: { text: "hi", mode: "gfm", context: "acme/app" },
      },
    });
  });

  it("adds and removes the viewer's reaction and returns the subject's reactions", async () => {
    const after = [
      { content: "HEART", viewerHasReacted: true, reactors: { totalCount: 2 } },
      { content: "EYES", viewerHasReacted: false, reactors: { totalCount: 0 } },
    ];
    const { client, graphqlCalls } = createFakeClient({
      graphql: {
        AddReaction: () => ({ addReaction: { subject: { reactionGroups: after } } }),
        RemoveReaction: () => ({ removeReaction: { subject: { reactionGroups: null } } }),
      },
    });
    const service = createGitHubService({ client, cache });
    await expect(service.react("IC_1", "HEART", true)).resolves.toEqual([
      { content: "HEART", count: 2, viewerHasReacted: true },
    ]);
    await expect(service.react("IC_1", "HEART", false)).resolves.toEqual([]);
    expect(graphqlCalls).toEqual([
      { operation: "AddReaction", variables: { input: { subjectId: "IC_1", content: "HEART" } } },
      {
        operation: "RemoveReaction",
        variables: { input: { subjectId: "IC_1", content: "HEART" } },
      },
    ]);
  });

  it("lists who reacted to a subject", async () => {
    const { client, graphqlCalls } = createFakeClient({
      graphql: {
        Reactors: (_vars, call) => ({
          node:
            call === 0
              ? {
                  reactionGroups: [
                    {
                      content: "THUMBS_UP",
                      reactors: {
                        totalCount: 30,
                        nodes: [{ login: "a" }, null, {}, { login: "b" }],
                      },
                    },
                    { content: "EYES", reactors: { totalCount: 0, nodes: [] } },
                  ],
                }
              : null,
        }),
      },
    });
    const service = createGitHubService({ client, cache });
    await expect(service.reactors("IC_1")).resolves.toEqual({
      groups: [{ content: "THUMBS_UP", count: 30, logins: ["a", "b"] }],
    });
    await expect(service.reactors("gone")).resolves.toEqual({ groups: [] });
    expect(graphqlCalls[0]).toEqual({ operation: "Reactors", variables: { id: "IC_1" } });
  });

  it("resolves and unresolves threads", async () => {
    const { client, graphqlCalls } = createFakeClient({
      graphql: { ResolveThread: () => ({}), UnresolveThread: () => ({}) },
    });
    const service = createGitHubService({ client, cache });
    await service.setThreadResolved("T1", true);
    await service.setThreadResolved("T1", false);
    expect(graphqlCalls).toEqual([
      { operation: "ResolveThread", variables: { input: { threadId: "T1" } } },
      { operation: "UnresolveThread", variables: { input: { threadId: "T1" } } },
    ]);
  });
});
