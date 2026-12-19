import { describe, expect, it, vi } from "vite-plus/test";
import { createFakeClient } from "./github/testing.ts";
import { createPreviewer, isPrivateAddress, parseGitHubUrl, parseHtmlMeta } from "./preview.ts";

describe("parseGitHubUrl", () => {
  it("recognizes issues and pull requests", () => {
    expect(parseGitHubUrl("https://github.com/acme/app/issues/12")).toEqual({
      kind: "issue",
      owner: "acme",
      repo: "app",
      number: 12,
    });
    expect(parseGitHubUrl("https://github.com/acme/app/pull/34/files#diff-abc")).toEqual({
      kind: "issue",
      owner: "acme",
      repo: "app",
      number: 34,
    });
    expect(parseGitHubUrl("https://github.com/acme/app/issues/12#issuecomment-1")).toMatchObject({
      number: 12,
    });
  });

  it("recognizes commits, including commits inside a PR", () => {
    expect(parseGitHubUrl("https://github.com/acme/app/commit/abc1234")).toEqual({
      kind: "commit",
      owner: "acme",
      repo: "app",
      sha: "abc1234",
    });
    expect(parseGitHubUrl("https://github.com/acme/app/pull/3/commits/def5678")).toEqual({
      kind: "commit",
      owner: "acme",
      repo: "app",
      sha: "def5678",
    });
  });

  it("recognizes file links with line ranges", () => {
    expect(parseGitHubUrl("https://github.com/acme/app/blob/abc123/src/a%20b.ts#L10-L20")).toEqual({
      kind: "blob",
      owner: "acme",
      repo: "app",
      ref: "abc123",
      path: "src/a b.ts",
      startLine: 10,
      endLine: 20,
    });
    expect(parseGitHubUrl("https://github.com/acme/app/blob/main/README.md#L5")).toMatchObject({
      startLine: 5,
      endLine: 5,
    });
    expect(parseGitHubUrl("https://github.com/acme/app/blob/main/README.md")).toMatchObject({
      startLine: null,
      endLine: null,
    });
  });

  it("returns null for other URLs", () => {
    expect(parseGitHubUrl("https://github.com/acme")).toBeNull();
    expect(parseGitHubUrl("https://github.com/acme/app")).toBeNull();
    expect(parseGitHubUrl("https://example.com/acme/app/issues/1")).toBeNull();
    expect(parseGitHubUrl("not a url")).toBeNull();
  });
});

describe("parseHtmlMeta", () => {
  it("prefers Open Graph tags and resolves relative images", () => {
    const html = `<html><head>
      <title>Fallback &amp; title</title>
      <meta content="OG Title" property="og:title">
      <meta property="og:description" content="Desc &quot;quoted&quot;" />
      <meta property="og:image" content="/img.png">
      <meta property="og:site_name" content="Example">
    </head></html>`;
    expect(parseHtmlMeta(html, "https://example.com/a/b")).toEqual({
      title: "OG Title",
      description: 'Desc "quoted"',
      image: "https://example.com/img.png",
      siteName: "Example",
    });
  });

  it("falls back to <title> and meta description", () => {
    const html = `<title>Plain &#x41;&#66;</title><meta name="description" content="d">`;
    expect(parseHtmlMeta(html, "https://example.com")).toEqual({
      title: "Plain AB",
      description: "d",
      image: null,
      siteName: null,
    });
  });
});

describe("isPrivateAddress", () => {
  it("flags loopback, private and link-local addresses", () => {
    for (const address of [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.0.1",
      "169.254.169.254",
      "0.0.0.0",
      "::1",
      "fd00::1",
      "fe80::1",
      "::ffff:127.0.0.1",
    ]) {
      expect(isPrivateAddress(address), address).toBe(true);
    }
  });

  it("allows public addresses", () => {
    for (const address of ["8.8.8.8", "172.32.0.1", "140.82.112.3", "2606:4700::1111"]) {
      expect(isPrivateAddress(address), address).toBe(false);
    }
  });
});

describe("previewer", () => {
  it("previews an issue or pull request via GraphQL", async () => {
    const { client } = createFakeClient({
      graphql: {
        IssueOrPull: () => ({
          repository: {
            issueOrPullRequest: {
              __typename: "PullRequest",
              title: "Fix",
              url: "https://github.com/acme/app/pull/3",
              state: "OPEN",
              isDraft: true,
              createdAt: "2026-01-01T00:00:00Z",
              bodyHTML: "<p>b</p>",
              additions: 1,
              deletions: 2,
              author: null,
              labels: { nodes: [] },
            },
          },
        }),
      },
    });
    const previewer = createPreviewer({ client, fileContents: vi.fn() });
    await expect(previewer.preview("https://github.com/acme/app/pull/3")).resolves.toEqual({
      kind: "pull",
      url: "https://github.com/acme/app/pull/3",
      repo: { owner: "acme", name: "app" },
      number: 3,
      title: "Fix",
      state: "OPEN",
      isDraft: true,
      author: null,
      bodyHTML: "<p>b</p>",
      createdAt: "2026-01-01T00:00:00Z",
      labels: [],
      additions: 1,
      deletions: 2,
    });
  });

  it("previews a file with the requested lines", async () => {
    const fileContents = vi.fn(async () => "l1\nl2\nl3");
    const previewer = createPreviewer({ client: createFakeClient().client, fileContents });
    const preview = await previewer.preview("https://github.com/acme/app/blob/abc/x.ts#L2");
    expect(fileContents).toHaveBeenCalledWith({ owner: "acme", repo: "app" }, "abc", "x.ts");
    expect(preview).toMatchObject({
      kind: "blob",
      path: "x.ts",
      startLine: 2,
      endLine: 2,
      content: "l1\nl2\nl3",
      truncated: false,
    });
  });

  it("previews a commit with its files", async () => {
    const { client } = createFakeClient({
      rest: () => ({
        sha: "abc",
        html_url: "https://github.com/acme/app/commit/abc",
        commit: { message: "Fix it", author: { name: "Alice", date: "2026-01-01T00:00:00Z" } },
        author: { login: "alice", avatar_url: "https://a" },
        files: [{ filename: "a.ts", status: "modified", additions: 1, deletions: 0, patch: "@@" }],
      }),
    });
    const previewer = createPreviewer({ client, fileContents: vi.fn() });
    await expect(previewer.preview("https://github.com/acme/app/commit/abc")).resolves.toEqual({
      kind: "commit",
      url: "https://github.com/acme/app/commit/abc",
      repo: { owner: "acme", name: "app" },
      oid: "abc",
      message: "Fix it",
      author: { name: "Alice", login: "alice", avatarUrl: "https://a" },
      date: "2026-01-01T00:00:00Z",
      files: [{ path: "a.ts", status: "modified", additions: 1, deletions: 0, patch: "@@" }],
    });
  });

  it("fetches Open Graph metadata for other sites", async () => {
    const fetchWeb = vi.fn(
      async () => new Response(`<title>Hi</title>`, { headers: { "content-type": "text/html" } }),
    );
    const previewer = createPreviewer({
      client: createFakeClient().client,
      fileContents: vi.fn(),
      fetchWeb,
      lookup: async () => ["93.184.216.34"],
    });
    await expect(previewer.preview("https://example.com/page")).resolves.toEqual({
      kind: "web",
      url: "https://example.com/page",
      title: "Hi",
      description: null,
      image: null,
      siteName: null,
    });
  });

  it("refuses to fetch private network addresses and non-http URLs", async () => {
    const fetchWeb = vi.fn();
    const previewer = createPreviewer({
      client: createFakeClient().client,
      fileContents: vi.fn(),
      fetchWeb,
      lookup: async () => ["10.0.0.5"],
    });
    await expect(previewer.preview("http://intranet.example/")).rejects.toThrow(/private/i);
    await expect(previewer.preview("file:///etc/passwd")).rejects.toThrow(/http/i);
    expect(fetchWeb).not.toHaveBeenCalled();
  });
});
