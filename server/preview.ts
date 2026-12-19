import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { LinkPreview } from "../shared/types.ts";
import type { GitHubClient } from "./github/client.ts";
import { ISSUE_OR_PULL_QUERY } from "./github/queries.ts";
import type { RepoKey } from "./github/service.ts";

export type GitHubTarget =
  | { kind: "issue"; owner: string; repo: string; number: number }
  | { kind: "commit"; owner: string; repo: string; sha: string }
  | {
      kind: "blob";
      owner: string;
      repo: string;
      ref: string;
      path: string;
      startLine: number | null;
      endLine: number | null;
    };

export function parseGitHubUrl(raw: string): GitHubTarget | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.hostname !== "github.com" && url.hostname !== "www.github.com") return null;
  const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  const [owner, repo, type, ...rest] = parts;
  if (!owner || !repo || !type) return null;

  if ((type === "issues" || type === "pull") && /^\d+$/.test(rest[0] ?? "")) {
    if (type === "pull" && rest[1] === "commits" && rest[2]) {
      return { kind: "commit", owner, repo, sha: rest[2] };
    }
    return { kind: "issue", owner, repo, number: Number(rest[0]) };
  }
  if (type === "commit" && rest[0]) return { kind: "commit", owner, repo, sha: rest[0] };
  if (type === "blob" && rest.length >= 2) {
    const lines = /^#L(\d+)(?:-L(\d+))?$/.exec(url.hash);
    const startLine = lines ? Number(lines[1]) : null;
    const endLine = lines ? Number(lines[2] ?? lines[1]) : null;
    return {
      kind: "blob",
      owner,
      repo,
      ref: rest[0]!,
      path: rest.slice(1).join("/"),
      startLine,
      endLine,
    };
  }
  return null;
}

// ---- HTML metadata -----------------------------------------------------------

function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .trim();
}

function metaContent(html: string, key: string): string | null {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const name = /\b(?:property|name)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    if (name?.toLowerCase() !== key) continue;
    const content = /\bcontent\s*=\s*"([^"]*)"|\bcontent\s*=\s*'([^']*)'/i.exec(tag);
    const value = content?.[1] ?? content?.[2];
    if (value) return decodeEntities(value);
  }
  return null;
}

export function parseHtmlMeta(html: string, baseUrl: string) {
  const title =
    metaContent(html, "og:title") ?? /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? null;
  const image = metaContent(html, "og:image");
  let resolvedImage: string | null = null;
  if (image) {
    try {
      resolvedImage = new URL(image, baseUrl).toString();
    } catch {
      resolvedImage = null;
    }
  }
  return {
    title: title ? decodeEntities(title) : null,
    description: metaContent(html, "og:description") ?? metaContent(html, "description"),
    image: resolvedImage,
    siteName: metaContent(html, "og:site_name"),
  };
}

// ---- SSRF guard ------------------------------------------------------------

export function isPrivateAddress(address: string): boolean {
  let ip = address.toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (mapped) ip = mapped[1]!;
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number) as [number, number];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  if (isIP(ip) === 6) {
    return ip === "::" || ip === "::1" || /^f[cd]/.test(ip) || /^fe[89ab]/.test(ip);
  }
  return true;
}

// ---- Previewer -------------------------------------------------------------

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;
type Lookup = (hostname: string) => Promise<string[]>;

const defaultLookup: Lookup = async (hostname) =>
  (await dnsLookup(hostname, { all: true })).map((entry) => entry.address);

const MAX_HTML_BYTES = 512 * 1024;
const MAX_BLOB_CHARS = 400_000;

async function readLimited(response: Response, limit: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < limit) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
  }
  await reader.cancel().catch(() => undefined);
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, limit));
}

export function createPreviewer({
  client,
  fileContents,
  fetchWeb = (input, init) => fetch(input, init),
  lookup = defaultLookup,
}: {
  client: GitHubClient;
  fileContents: (repo: RepoKey, ref: string, path: string) => Promise<string | null>;
  fetchWeb?: Fetch;
  lookup?: Lookup;
}) {
  async function assertPublic(url: URL) {
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error("Only http(s) links can be previewed.");
    }
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const addresses = isIP(host) ? [host] : await lookup(host);
    if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
      throw new Error("Links to private network addresses are not previewed.");
    }
  }

  async function previewWeb(raw: string): Promise<LinkPreview> {
    let url = new URL(raw);
    for (let hop = 0; hop < 4; hop++) {
      await assertPublic(url);
      const response = await fetchWeb(url.toString(), {
        redirect: "manual",
        signal: AbortSignal.timeout(6000),
        headers: {
          accept: "text/html,application/xhtml+xml",
          "user-agent": "Mozilla/5.0 (compatible; rocky-link-preview)",
        },
      });
      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && location) {
        url = new URL(location, url);
        continue;
      }
      const type = response.headers.get("content-type") ?? "";
      const html = type.includes("html") ? await readLimited(response, MAX_HTML_BYTES) : "";
      return { kind: "web", url: raw, ...parseHtmlMeta(html, url.toString()) };
    }
    throw new Error("Too many redirects.");
  }

  return {
    async preview(raw: string): Promise<LinkPreview> {
      const target = parseGitHubUrl(raw);
      if (!target) return previewWeb(raw);
      const repo = { owner: target.owner, name: target.repo };

      if (target.kind === "issue") {
        const data = await client.graphql<{
          repository: {
            issueOrPullRequest: {
              __typename: "Issue" | "PullRequest";
              title: string;
              url: string;
              state: string;
              isDraft?: boolean;
              createdAt: string;
              bodyHTML: string;
              additions?: number;
              deletions?: number;
              author: { login: string; avatarUrl: string; url?: string } | null;
              labels: { nodes: Array<{ name: string; color: string } | null> } | null;
            } | null;
          };
        }>(ISSUE_OR_PULL_QUERY, { owner: target.owner, name: target.repo, number: target.number });
        const item = data.repository.issueOrPullRequest;
        if (!item) throw new Error("Issue or pull request not found.");
        return {
          kind: item.__typename === "PullRequest" ? "pull" : "issue",
          url: item.url,
          repo,
          number: target.number,
          title: item.title,
          state: item.state,
          isDraft: item.isDraft ?? false,
          author: item.author,
          bodyHTML: item.bodyHTML,
          createdAt: item.createdAt,
          labels: (item.labels?.nodes ?? []).filter(
            (l): l is { name: string; color: string } => l !== null,
          ),
          additions: item.additions ?? null,
          deletions: item.deletions ?? null,
        };
      }

      if (target.kind === "commit") {
        const data = await client.rest<{
          sha: string;
          html_url: string;
          commit: { message: string; author: { name: string; date: string } | null };
          author: { login: string; avatar_url: string } | null;
          files?: Array<{
            filename: string;
            status: string;
            additions: number;
            deletions: number;
            patch?: string;
          }>;
        }>(
          `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/commits/${encodeURIComponent(target.sha)}`,
        );
        return {
          kind: "commit",
          url: data.html_url,
          repo,
          oid: data.sha,
          message: data.commit.message,
          author: {
            name: data.commit.author?.name ?? data.author?.login ?? "unknown",
            login: data.author?.login ?? null,
            avatarUrl: data.author?.avatar_url ?? null,
          },
          date: data.commit.author?.date ?? "",
          files: (data.files ?? []).map((f) => ({
            path: f.filename,
            status: f.status as "modified",
            additions: f.additions,
            deletions: f.deletions,
            ...(f.patch ? { patch: f.patch } : {}),
          })),
        };
      }

      const content = await fileContents(
        { owner: target.owner, repo: target.repo },
        target.ref,
        target.path,
      );
      if (content === null) throw new Error("File not found.");
      return {
        kind: "blob",
        url: raw,
        repo,
        ref: target.ref,
        path: target.path,
        startLine: target.startLine,
        endLine: target.endLine,
        content: content.slice(0, MAX_BLOB_CHARS),
        truncated: content.length > MAX_BLOB_CHARS,
      };
    },
  };
}
