// Sorting and filtering of the Conversation tab's feed: conversation comments,
// reviews and review threads shown as one list.

import type { Actor, ReviewThread, TimelineEntry } from "../../shared/types.ts";

export type FeedItemKind = "comment" | "review" | "thread";

export const FEED_ITEM_KINDS: readonly FeedItemKind[] = ["comment", "review", "thread"];

export type FeedItem =
  | { kind: "comment" | "review"; entry: TimelineEntry }
  | { kind: "thread"; thread: ReviewThread };

export type FeedSort = "oldest" | "newest" | "active";

export const FEED_SORTS: readonly FeedSort[] = ["oldest", "newest", "active"];

export type ThreadStatus = "all" | "unresolved" | "resolved" | "outdated";

export const THREAD_STATUSES: readonly ThreadStatus[] = [
  "all",
  "unresolved",
  "resolved",
  "outdated",
];

export interface FeedFilter {
  /** Kinds of item to show. */
  kinds: readonly FeedItemKind[];
  /** Narrows review threads; comments and reviews are not affected. */
  status: ThreadStatus;
  /** Login whose items to show (for threads: any comment by them). */
  author: string | null;
  /** Words that must all appear in an item's text, authors or path. */
  query: string;
  /** Hide bot comments, and threads in which only bots commented. */
  hideBots: boolean;
}

export const DEFAULT_FEED_FILTER: FeedFilter = {
  kinds: FEED_ITEM_KINDS,
  status: "all",
  author: null,
  query: "",
  hideBots: false,
};

export function buildFeed(
  timeline: readonly TimelineEntry[],
  threads: readonly ReviewThread[],
): FeedItem[] {
  return [
    ...timeline.map((entry): FeedItem => ({ kind: entry.kind, entry })),
    ...threads.map((thread): FeedItem => ({ kind: "thread", thread })),
  ];
}

export function feedItemId(item: FeedItem): string {
  return item.kind === "thread" ? item.thread.id : item.entry.id;
}

/** GitHub App actors have an /apps/ URL; REST-style logins end in [bot]. */
export function isBot(actor: Actor | null): boolean {
  if (!actor) return false;
  return actor.login.endsWith("[bot]") || /\/apps\//.test(actor.url ?? "");
}

function itemActors(item: FeedItem): Array<Actor | null> {
  return item.kind === "thread" ? item.thread.comments.map((c) => c.author) : [item.entry.author];
}

function startedAt(item: FeedItem): string {
  return item.kind === "thread" ? (item.thread.comments[0]?.createdAt ?? "") : item.entry.createdAt;
}

function lastActiveAt(item: FeedItem): string {
  if (item.kind !== "thread") return item.entry.createdAt;
  let latest = "";
  for (const comment of item.thread.comments)
    if (comment.createdAt > latest) latest = comment.createdAt;
  return latest;
}

/** Returns a sorted copy; items at the same time keep their given order. */
export function sortFeed(items: readonly FeedItem[], sort: FeedSort): FeedItem[] {
  const key = sort === "active" ? lastActiveAt : startedAt;
  const direction = sort === "oldest" ? 1 : -1;
  return [...items].sort((a, b) => direction * key(a).localeCompare(key(b)));
}

function matchesStatus(thread: ReviewThread, status: ThreadStatus): boolean {
  switch (status) {
    case "all":
      return true;
    case "unresolved":
      return !thread.isResolved;
    case "resolved":
      return thread.isResolved;
    case "outdated":
      return thread.isOutdated;
  }
}

function searchText(item: FeedItem): string {
  const parts =
    item.kind === "thread"
      ? [item.thread.path, ...item.thread.comments.flatMap((c) => [c.author?.login ?? "", c.body])]
      : [item.entry.author?.login ?? "", item.entry.body];
  return parts.join("\n").toLowerCase();
}

export function filterFeed(items: readonly FeedItem[], filter: FeedFilter): FeedItem[] {
  const terms = filter.query.toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    if (!filter.kinds.includes(item.kind)) return false;
    if (item.kind === "thread" && !matchesStatus(item.thread, filter.status)) return false;
    const actors = itemActors(item);
    if (filter.hideBots && actors.length > 0 && actors.every(isBot)) return false;
    if (filter.author !== null && !actors.some((a) => (a?.login ?? "ghost") === filter.author))
      return false;
    if (terms.length) {
      const text = searchText(item);
      if (!terms.every((term) => text.includes(term))) return false;
    }
    return true;
  });
}

export interface FeedAuthor {
  login: string;
  /** Comments, reviews and thread comments written by this author. */
  count: number;
  bot: boolean;
}

/** Everyone who wrote something in the feed, most active first. */
export function feedAuthors(items: readonly FeedItem[]): FeedAuthor[] {
  const byLogin = new Map<string, FeedAuthor>();
  for (const item of items) {
    for (const actor of itemActors(item)) {
      const login = actor?.login ?? "ghost";
      const known = byLogin.get(login);
      if (known) known.count++;
      else byLogin.set(login, { login, count: 1, bot: isBot(actor) });
    }
  }
  return [...byLogin.values()].sort((a, b) => b.count - a.count || a.login.localeCompare(b.login));
}

/** The part of the filter kept in the URL (hiding bots is a stored preference). */
export type FeedParams = Omit<FeedFilter, "hideBots">;

export function readFeedParams(params: URLSearchParams): FeedParams {
  const show = params.get("show");
  const status = params.get("threads") as ThreadStatus | null;
  return {
    kinds:
      show === null
        ? FEED_ITEM_KINDS
        : FEED_ITEM_KINDS.filter((kind) => show.split(",").includes(kind)),
    status: status && THREAD_STATUSES.includes(status) ? status : "all",
    author: params.get("author") || null,
    query: params.get("q") ?? "",
  };
}

/** Returns a copy of params with the given fields set; defaults are left out of the URL. */
export function writeFeedParams(
  params: URLSearchParams,
  patch: Partial<FeedParams>,
): URLSearchParams {
  const next = new URLSearchParams(params);
  const set = (name: string, value: string | null) => {
    if (value === null) next.delete(name);
    else next.set(name, value);
  };
  if (patch.kinds !== undefined) {
    const all = FEED_ITEM_KINDS.every((kind) => patch.kinds!.includes(kind));
    set("show", all ? null : FEED_ITEM_KINDS.filter((k) => patch.kinds!.includes(k)).join(","));
  }
  if (patch.status !== undefined) set("threads", patch.status === "all" ? null : patch.status);
  if (patch.author !== undefined) set("author", patch.author);
  if (patch.query !== undefined) set("q", patch.query === "" ? null : patch.query);
  return next;
}
