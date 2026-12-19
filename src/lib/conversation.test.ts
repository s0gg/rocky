import { describe, expect, it } from "vite-plus/test";
import type { Actor, ReviewThread, TimelineEntry } from "../../shared/types.ts";
import {
  DEFAULT_FEED_FILTER,
  buildFeed,
  feedAuthors,
  feedItemId,
  filterFeed,
  isBot,
  readFeedParams,
  sortFeed,
  writeFeedParams,
  type FeedFilter,
} from "./conversation.ts";

const user = (login: string): Actor => ({
  login,
  avatarUrl: "",
  url: `https://github.com/${login}`,
});
const bot = (login: string): Actor => ({
  login,
  avatarUrl: "",
  url: `https://github.com/apps/${login}`,
});

function comment(id: string, author: Actor | null, createdAt: string, body = ""): TimelineEntry {
  return {
    kind: "comment",
    id,
    author,
    body,
    bodyHTML: body,
    createdAt,
    url: "",
    reactions: [],
    viewerCanReact: true,
  };
}

function review(
  id: string,
  author: Actor | null,
  createdAt: string,
  state = "APPROVED",
  body = "",
): TimelineEntry {
  return {
    kind: "review",
    id,
    author,
    body,
    bodyHTML: body,
    state,
    createdAt,
    url: "",
    commitOid: null,
    reactions: [],
    viewerCanReact: true,
  };
}

function thread(
  id: string,
  comments: Array<[Actor | null, string, string?]>,
  extra: Partial<ReviewThread> = {},
): ReviewThread {
  return {
    id,
    path: "src/app.ts",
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
    comments: comments.map(([author, createdAt, body = ""], i) => ({
      id: `${id}-c${i}`,
      databaseId: null,
      author,
      body,
      bodyHTML: body,
      createdAt,
      url: "",
      state: "SUBMITTED",
      reactions: [],
      viewerCanReact: true,
    })),
    ...extra,
  };
}

const filter = (patch: Partial<FeedFilter>): FeedFilter => ({ ...DEFAULT_FEED_FILTER, ...patch });
const ids = (items: ReturnType<typeof buildFeed>) => items.map(feedItemId);

describe("isBot", () => {
  it("recognizes GitHub App actors by their URL or [bot] suffix", () => {
    expect(isBot(bot("github-actions"))).toBe(true);
    expect(isBot({ login: "renovate[bot]", avatarUrl: "" })).toBe(true);
    expect(isBot(user("alice"))).toBe(false);
    expect(isBot(null)).toBe(false);
  });
});

describe("buildFeed / sortFeed", () => {
  const feed = buildFeed(
    [
      comment("c1", user("alice"), "2024-01-01T00:00:00Z"),
      review("r1", user("bob"), "2024-01-03T00:00:00Z"),
    ],
    [
      // Started second, but has the latest reply.
      thread("t1", [
        [user("bob"), "2024-01-02T00:00:00Z"],
        [user("alice"), "2024-01-05T00:00:00Z"],
      ]),
      thread("t2", [[user("carol"), "2024-01-04T00:00:00Z"]]),
    ],
  );

  it("orders oldest first by when each item started", () => {
    expect(ids(sortFeed(feed, "oldest"))).toEqual(["c1", "t1", "r1", "t2"]);
  });

  it("orders newest first by when each item started", () => {
    expect(ids(sortFeed(feed, "newest"))).toEqual(["t2", "r1", "t1", "c1"]);
  });

  it("orders by latest activity, counting thread replies", () => {
    expect(ids(sortFeed(feed, "active"))).toEqual(["t1", "t2", "r1", "c1"]);
  });

  it("keeps the given order for items at the same time and does not mutate the input", () => {
    const same = buildFeed(
      [comment("a", null, "2024-01-01T00:00:00Z"), comment("b", null, "2024-01-01T00:00:00Z")],
      [],
    );
    expect(ids(sortFeed(same, "newest"))).toEqual(["a", "b"]);
    expect(ids(same)).toEqual(["a", "b"]);
  });
});

describe("filterFeed", () => {
  const feed = buildFeed(
    [
      comment("c1", user("alice"), "2024-01-01T00:00:00Z", "Looks good, but see the Parser"),
      comment("c2", bot("github-actions"), "2024-01-01T00:00:00Z", "Coverage report"),
      review("r1", user("bob"), "2024-01-02T00:00:00Z", "CHANGES_REQUESTED", "Please fix"),
    ],
    [
      thread("open", [
        [user("bob"), "2024-01-02T00:00:00Z", "Rename this"],
        [user("alice"), "2024-01-03T00:00:00Z", "Done"],
      ]),
      thread("resolved", [[user("carol"), "2024-01-02T00:00:00Z", "Typo"]], {
        isResolved: true,
        path: "docs/readme.md",
      }),
      thread("outdated", [[user("carol"), "2024-01-02T00:00:00Z", "Old"]], { isOutdated: true }),
      thread("lint", [[bot("reviewdog"), "2024-01-02T00:00:00Z", "lint error"]]),
      thread("lint-answered", [
        [bot("reviewdog"), "2024-01-02T00:00:00Z", "lint error"],
        [user("bob"), "2024-01-03T00:00:00Z", "intentional"],
      ]),
    ],
  );

  it("shows everything with the default filter", () => {
    expect(filterFeed(feed, DEFAULT_FEED_FILTER)).toHaveLength(feed.length);
  });

  it("shows only the selected kinds", () => {
    expect(ids(filterFeed(feed, filter({ kinds: ["comment", "review"] })))).toEqual([
      "c1",
      "c2",
      "r1",
    ]);
    expect(filterFeed(feed, filter({ kinds: [] }))).toEqual([]);
  });

  it("applies the thread status to threads only", () => {
    expect(ids(filterFeed(feed, filter({ status: "unresolved" })))).toEqual([
      "c1",
      "c2",
      "r1",
      "open",
      "outdated",
      "lint",
      "lint-answered",
    ]);
    expect(ids(filterFeed(feed, filter({ kinds: ["thread"], status: "resolved" })))).toEqual([
      "resolved",
    ]);
    expect(ids(filterFeed(feed, filter({ kinds: ["thread"], status: "outdated" })))).toEqual([
      "outdated",
    ]);
  });

  it("matches threads where the author took part", () => {
    expect(ids(filterFeed(feed, filter({ author: "alice" })))).toEqual(["c1", "open"]);
  });

  it("hides bot comments and threads only bots took part in", () => {
    const shown = ids(filterFeed(feed, filter({ hideBots: true })));
    expect(shown).not.toContain("c2");
    expect(shown).not.toContain("lint");
    expect(shown).toContain("lint-answered");
  });

  it("matches every word of the query against bodies, authors and paths, ignoring case", () => {
    expect(ids(filterFeed(feed, filter({ query: "parser GOOD" })))).toEqual(["c1"]);
    expect(ids(filterFeed(feed, filter({ query: "done" })))).toEqual(["open"]);
    expect(ids(filterFeed(feed, filter({ query: "readme" })))).toEqual(["resolved"]);
    expect(ids(filterFeed(feed, filter({ query: "carol" })))).toEqual(["resolved", "outdated"]);
    expect(ids(filterFeed(feed, filter({ query: "   " })))).toHaveLength(feed.length);
  });
});

describe("feedAuthors", () => {
  it("counts each author's comments across items, most active first", () => {
    const feed = buildFeed(
      [
        comment("c1", user("alice"), "2024-01-01T00:00:00Z"),
        comment("c2", null, "2024-01-01T00:00:00Z"),
      ],
      [
        thread("t1", [
          [user("bob"), "2024-01-02T00:00:00Z"],
          [user("alice"), "2024-01-03T00:00:00Z"],
          [bot("reviewdog"), "2024-01-03T00:00:00Z"],
        ]),
      ],
    );
    expect(feedAuthors(feed)).toEqual([
      { login: "alice", count: 2, bot: false },
      { login: "bob", count: 1, bot: false },
      { login: "ghost", count: 1, bot: false },
      { login: "reviewdog", count: 1, bot: true },
    ]);
  });
});

describe("readFeedParams / writeFeedParams", () => {
  it("reads defaults from empty params and ignores unknown values", () => {
    expect(readFeedParams(new URLSearchParams())).toEqual({
      kinds: ["comment", "review", "thread"],
      status: "all",
      author: null,
      query: "",
    });
    expect(readFeedParams(new URLSearchParams("show=thread,bogus&threads=nope"))).toMatchObject({
      kinds: ["thread"],
      status: "all",
    });
    expect(readFeedParams(new URLSearchParams("show="))).toMatchObject({ kinds: [] });
  });

  it("round-trips a filter and drops defaults", () => {
    const params = writeFeedParams(new URLSearchParams("tab=x"), {
      kinds: ["comment", "thread"],
      status: "unresolved",
      author: "alice",
      query: "rename",
    });
    expect(params.toString()).toBe(
      "tab=x&show=comment%2Cthread&threads=unresolved&author=alice&q=rename",
    );
    expect(readFeedParams(params)).toEqual({
      kinds: ["comment", "thread"],
      status: "unresolved",
      author: "alice",
      query: "rename",
    });
    expect(
      writeFeedParams(params, {
        kinds: ["comment", "review", "thread"],
        status: "all",
        author: null,
        query: "",
      }).toString(),
    ).toBe("tab=x");
  });

  it("changes only the given fields", () => {
    const params = writeFeedParams(new URLSearchParams("author=bob&q=x"), { query: "" });
    expect(params.toString()).toBe("author=bob");
  });
});
