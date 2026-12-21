import { describe, expect, it, vi } from "vite-plus/test";
import { createGitHubClient, GitHubError } from "./client.ts";

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      "content-type": "application/json",
      ...(init.headers as Record<string, string> | undefined),
    },
    ...init,
  });
}

function setup(responses: Array<Response | (() => Response)>, tokens = ["t1", "t2"]) {
  const calls: Request[] = [];
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    calls.push(new Request(input, init));
    const next = responses.shift();
    if (!next) throw new Error("unexpected fetch");
    return typeof next === "function" ? next() : next;
  });
  let tokenIndex = 0;
  const tokenProvider = {
    get: vi.fn(async () => tokens[tokenIndex]!),
    invalidate: vi.fn(() => {
      tokenIndex++;
    }),
  };
  const client = createGitHubClient({ tokenProvider, fetch });
  return { client, calls, fetch, tokenProvider };
}

describe("GitHub client", () => {
  it("sends authenticated REST requests and parses JSON", async () => {
    const { client, calls } = setup([jsonResponse({ login: "me" })]);
    await expect(client.rest("/user")).resolves.toEqual({ login: "me" });
    const req = calls[0]!;
    expect(req.url).toBe("https://api.github.com/user");
    expect(req.headers.get("authorization")).toBe("Bearer t1");
    expect(req.headers.get("accept")).toBe("application/vnd.github+json");
    expect(req.headers.get("x-github-api-version")).toBe("2022-11-28");
  });

  it("sends a JSON body for writes", async () => {
    const { client, calls } = setup([jsonResponse({ ok: true })]);
    await client.rest("/x", { method: "POST", body: { a: 1 } });
    expect(calls[0]!.method).toBe("POST");
    await expect(calls[0]!.json()).resolves.toEqual({ a: 1 });
  });

  it("sends raw bytes as they are", async () => {
    const { client, calls } = setup([jsonResponse({ url: "u" })]);
    await client.rest("https://uploads.github.com/x", {
      method: "POST",
      bytes: new Uint8Array([1, 2, 3]),
    });
    expect(calls[0]!.url).toBe("https://uploads.github.com/x");
    expect(calls[0]!.headers.get("content-type")).toBe("application/octet-stream");
    expect([...new Uint8Array(await calls[0]!.arrayBuffer())]).toEqual([1, 2, 3]);
  });

  it("throws GitHubError with status and message on failure", async () => {
    const { client } = setup([jsonResponse({ message: "Not Found" }, { status: 404 })]);
    const err = await client.rest("/nope").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitHubError);
    expect(err).toMatchObject({ status: 404, message: "Not Found" });
  });

  it("refreshes the token once on 401", async () => {
    const { client, calls, tokenProvider } = setup([
      jsonResponse({ message: "Bad credentials" }, { status: 401 }),
      jsonResponse({ login: "me" }),
    ]);
    await expect(client.rest("/user")).resolves.toEqual({ login: "me" });
    expect(tokenProvider.invalidate).toHaveBeenCalledOnce();
    expect(calls[1]!.headers.get("authorization")).toBe("Bearer t2");
  });

  it("returns raw text with a custom accept header", async () => {
    const { client, calls } = setup([new Response("diff text")]);
    await expect(
      client.restText("/repos/o/r/pulls/1", "application/vnd.github.diff"),
    ).resolves.toBe("diff text");
    expect(calls[0]!.headers.get("accept")).toBe("application/vnd.github.diff");
  });

  it("follows Link headers when paginating", async () => {
    const { client, calls } = setup([
      jsonResponse([1, 2], {
        headers: {
          link: '<https://api.github.com/items?page=2>; rel="next", <https://api.github.com/items?page=3>; rel="last"',
        },
      }),
      jsonResponse([3]),
    ]);
    await expect(client.restPaginate<number>("/items?per_page=2")).resolves.toEqual([1, 2, 3]);
    expect(calls[1]!.url).toBe("https://api.github.com/items?page=2");
  });

  it("stops paginating at maxPages", async () => {
    const page = () =>
      jsonResponse([0], { headers: { link: '<https://api.github.com/items?page=9>; rel="next"' } });
    const { client } = setup([page, page, page]);
    await expect(client.restPaginate<number>("/items", { maxPages: 2 })).resolves.toEqual([0, 0]);
  });

  it("posts GraphQL queries and returns data", async () => {
    const { client, calls } = setup([jsonResponse({ data: { viewer: { login: "me" } } })]);
    await expect(client.graphql("query { viewer { login } }", { a: 1 })).resolves.toEqual({
      viewer: { login: "me" },
    });
    expect(calls[0]!.url).toBe("https://api.github.com/graphql");
    await expect(calls[0]!.json()).resolves.toEqual({
      query: "query { viewer { login } }",
      variables: { a: 1 },
    });
  });

  it("throws on GraphQL errors", async () => {
    const { client } = setup([
      jsonResponse({ data: null, errors: [{ message: "Field x does not exist" }] }),
    ]);
    await expect(client.graphql("query { x }")).rejects.toThrow("Field x does not exist");
  });

  it("retries an idempotent request once after a network error", async () => {
    const { client, fetch } = setup([
      () => {
        throw new TypeError("fetch failed");
      },
      jsonResponse({ ok: true }),
    ]);
    await expect(client.rest("/user")).resolves.toEqual({ ok: true });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("does not retry writes after a network error", async () => {
    const { client, fetch } = setup([
      () => {
        throw new TypeError("fetch failed");
      },
      jsonResponse({ ok: true }),
    ]);
    await expect(client.rest("/x", { method: "POST", body: {} })).rejects.toThrow("fetch failed");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("retries GraphQL queries but never mutations", async () => {
    const failing = () => {
      throw new TypeError("fetch failed");
    };
    const query = setup([failing, jsonResponse({ data: { viewer: { login: "me" } } })]);
    await expect(query.client.graphql("query Viewer { viewer { login } }")).resolves.toEqual({
      viewer: { login: "me" },
    });
    expect(query.fetch).toHaveBeenCalledTimes(2);

    const mutation = setup([failing, jsonResponse({ data: {} })]);
    await expect(mutation.client.graphql("mutation AddComment { x }")).rejects.toThrow(
      "fetch failed",
    );
    expect(mutation.fetch).toHaveBeenCalledTimes(1);
  });

  it("aborts stalled requests after the timeout", async () => {
    const fetch = vi.fn(
      (_input: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
        }),
    );
    const client = createGitHubClient({
      tokenProvider: { get: async () => "t", invalidate: () => {} },
      fetch,
      timeoutMs: 20,
    });
    await expect(client.rest("/user")).rejects.toThrow(/timed out/);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
