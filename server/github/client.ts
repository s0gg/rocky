import type { TokenProvider } from "./token.ts";

export class GitHubError extends Error {
  readonly status: number;
  readonly details: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.name = "GitHubError";
    this.status = status;
    this.details = details;
  }
}

export interface RestOptions {
  method?: string;
  /** Sent as JSON. */
  body?: unknown;
  /** Sent as is, instead of `body`. */
  bytes?: Uint8Array<ArrayBuffer>;
  accept?: string;
  /** Safe to resend after a network failure. Defaults to true for GET. */
  idempotent?: boolean;
  /** Overrides the client's timeout, for requests that take long to send. */
  timeoutMs?: number;
}

export interface GitHubClient {
  rest<T = unknown>(path: string, options?: RestOptions): Promise<T>;
  restText(path: string, accept: string, options?: Omit<RestOptions, "accept">): Promise<string>;
  restPaginate<T>(path: string, options?: { maxPages?: number }): Promise<T[]>;
  graphql<T = unknown>(query: string, variables?: Record<string, unknown>): Promise<T>;
}

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const API_BASE = "https://api.github.com";
const DEFAULT_TIMEOUT_MS = 30_000;

const isMutation = (query: string) => /^\s*mutation\b/.test(query);

export function createGitHubClient({
  tokenProvider,
  fetch = globalThis.fetch,
  apiBase = API_BASE,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}: {
  tokenProvider: TokenProvider;
  fetch?: Fetch;
  apiBase?: string;
  /** Abort a request that has not produced a response within this time. */
  timeoutMs?: number;
}): GitHubClient {
  const toUrl = (path: string) => (path.startsWith("http") ? path : `${apiBase}${path}`);

  async function send(url: string, options: RestOptions, retried = false): Promise<Response> {
    const token = await tokenProvider.get();
    const headers: Record<string, string> = {
      authorization: `Bearer ${token}`,
      accept: options.accept ?? "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "user-agent": "rocky-pr-review",
    };
    const method = options.method ?? "GET";
    const init: RequestInit = { method, headers };
    if (options.body !== undefined) {
      headers["content-type"] = "application/json";
      init.body = JSON.stringify(options.body);
    } else if (options.bytes) {
      headers["content-type"] = "application/octet-stream";
      init.body = options.bytes;
    }
    let response: Response;
    try {
      response = await fetchWithTimeout(url, init, options.timeoutMs ?? timeoutMs);
    } catch (error) {
      // Connections to GitHub occasionally stall or reset; resend only what is safe to repeat.
      const idempotent = options.idempotent ?? method === "GET";
      if (idempotent && !retried) return send(url, options, true);
      throw error;
    }
    if (response.status === 401 && !retried) {
      tokenProvider.invalidate();
      return send(url, options, true);
    }
    if (!response.ok) {
      const details = await response.json().catch(() => null);
      const message =
        details && typeof details === "object" && "message" in details
          ? String(details.message)
          : `GitHub request failed with ${response.status}`;
      throw new GitHubError(response.status, message, details);
    }
    return response;
  }

  async function fetchWithTimeout(url: string, init: RequestInit, ms: number): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(new Error(`GitHub request timed out after ${ms}ms: ${url}`)),
      ms,
    );
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async rest<T>(path: string, options: RestOptions = {}) {
      const response = await send(toUrl(path), options);
      if (response.status === 204) return undefined as T;
      return (await response.json()) as T;
    },

    async restText(path, accept, options = {}) {
      const response = await send(toUrl(path), { ...options, accept });
      return response.text();
    },

    async restPaginate<T>(path: string, { maxPages = 30 }: { maxPages?: number } = {}) {
      const items: T[] = [];
      let url: string | null = toUrl(path);
      for (let page = 0; url && page < maxPages; page++) {
        const response = await send(url, {});
        items.push(...((await response.json()) as T[]));
        url = nextLink(response.headers.get("link"));
      }
      return items;
    },

    async graphql<T>(query: string, variables: Record<string, unknown> = {}) {
      const response = await send(toUrl("/graphql"), {
        method: "POST",
        body: { query, variables },
        idempotent: !isMutation(query),
      });
      const payload = (await response.json()) as { data?: T; errors?: Array<{ message: string }> };
      if (payload.errors?.length) {
        throw new GitHubError(200, payload.errors.map((e) => e.message).join("; "), payload.errors);
      }
      return payload.data as T;
    },
  };
}

function nextLink(header: string | null): string | null {
  if (!header) return null;
  for (const part of header.split(",")) {
    const match = /<([^>]+)>;\s*rel="next"/.exec(part);
    if (match) return match[1] ?? null;
  }
  return null;
}
