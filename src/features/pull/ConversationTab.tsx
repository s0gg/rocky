import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import type { Reactable, TimelineEntry } from "../../../shared/types.ts";
import { useAddDraft } from "../../api/hooks.ts";
import { CheckIconFor } from "../../components/ChecksBadge.tsx";
import { Markdown } from "../../components/Markdown.tsx";
import { Avatar, Button, Checkbox, LabelChip, RelativeTime } from "../../components/ui.tsx";
import {
  FEED_ITEM_KINDS,
  FEED_SORTS,
  THREAD_STATUSES,
  buildFeed,
  feedAuthors,
  feedItemId,
  filterFeed,
  readFeedParams,
  sortFeed,
  writeFeedParams,
  type FeedItem,
  type FeedItemKind,
  type FeedParams,
  type FeedSort,
  type ThreadStatus,
} from "../../lib/conversation.ts";
import { cx } from "../../lib/cx.ts";
import { useStoredState } from "../../lib/useStoredState.ts";
import { Composer } from "./comments/Composer.tsx";
import { DraftCard } from "./comments/DraftCard.tsx";
import { ReactionList, ReactionPicker } from "./comments/Reactions.tsx";
import { ThreadView } from "./comments/ThreadView.tsx";
import { usePullContext } from "./PullContext.tsx";

const REVIEW_STATE_TEXT: Record<string, { text: string; className: string }> = {
  APPROVED: { text: "approved these changes", className: "text-success" },
  CHANGES_REQUESTED: { text: "requested changes", className: "text-danger" },
  COMMENTED: { text: "reviewed", className: "text-fg-muted" },
  DISMISSED: { text: "reviewed (dismissed)", className: "text-fg-muted" },
};

export function ConversationTab() {
  const { pr, pull, state } = usePullContext();
  const addDraft = useAddDraft(pr);
  const [composerKey, setComposerKey] = useState(0);
  const commentDrafts = (state?.drafts ?? []).filter((d) => d.kind === "comment");
  const feed = useMemo(() => buildFeed(pull.timeline, pull.threads), [pull.timeline, pull.threads]);

  return (
    <div className="h-full overflow-auto">
      <div className="mx-auto flex max-w-6xl gap-6 px-4 py-4">
        <div className="min-w-0 flex-1 space-y-4">
          <CommentBox
            author={pull.author}
            createdAt={pull.createdAt}
            html={pull.bodyHTML}
            url={pull.url}
            subject={pull}
          />
          {feed.length > 0 && <Feed feed={feed} />}

          <section className="space-y-2 border-t border-border pt-4">
            <h2 className="text-sm font-semibold">Add a comment</h2>
            {commentDrafts.map((draft) => (
              <DraftCard key={draft.id} draft={draft} />
            ))}
            <Composer
              key={composerKey}
              repo={pr}
              autoFocus={false}
              placeholder="Comment on this pull request (saved as a draft and posted when you submit your review)"
              busy={addDraft.isPending}
              onSubmit={(body) =>
                addDraft.mutate(
                  { kind: "comment", body },
                  { onSuccess: () => setComposerKey((k) => k + 1) },
                )
              }
            />
          </section>
        </div>

        <aside className="hidden w-64 shrink-0 space-y-5 text-xs lg:block">
          <SidebarSection title="Reviewers">
            {pull.reviewRequests.map((name) => (
              <div key={name} className="flex items-center gap-2 py-0.5">
                <span className="h-2 w-2 rounded-full bg-attention" />
                {name}
                <span className="text-fg-muted">requested</span>
              </div>
            ))}
            {pull.latestReviews.map((review, i) => (
              <div key={`${review.author?.login}-${i}`} className="flex items-center gap-2 py-0.5">
                <Avatar actor={review.author} size={16} />
                {review.author?.login}
                <span className={REVIEW_STATE_TEXT[review.state]?.className ?? "text-fg-muted"}>
                  {review.state}
                </span>
              </div>
            ))}
            {pull.reviewRequests.length === 0 && pull.latestReviews.length === 0 && (
              <span className="text-fg-muted">None</span>
            )}
          </SidebarSection>
          {pull.labels.length > 0 && (
            <SidebarSection title="Labels">
              <div className="flex flex-wrap gap-1">
                {pull.labels.map((label) => (
                  <LabelChip key={label.name} label={label} />
                ))}
              </div>
            </SidebarSection>
          )}
          {pull.checks && (
            <SidebarSection title={`Checks (${pull.checks.total})`}>
              <ul className="space-y-0.5">
                {pull.checks.runs.map((run, i) => (
                  <li key={`${run.name}-${i}`} className="flex items-center gap-1.5">
                    <CheckIconFor bucket={run.bucket} size={12} />
                    {run.url ? (
                      <a
                        href={run.url}
                        target="_blank"
                        rel="noreferrer"
                        data-no-preview
                        className="truncate hover:text-accent"
                      >
                        {run.name}
                      </a>
                    ) : (
                      <span className="truncate">{run.name}</span>
                    )}
                  </li>
                ))}
              </ul>
            </SidebarSection>
          )}
        </aside>
      </div>
    </div>
  );
}

const SORT_LABELS: Record<FeedSort, string> = {
  oldest: "Oldest first",
  newest: "Newest first",
  active: "Recently active",
};

const KIND_LABELS: Record<FeedItemKind, string> = {
  comment: "Comments",
  review: "Reviews",
  thread: "Threads",
};

const STATUS_LABELS: Record<ThreadStatus, string> = {
  all: "All threads",
  unresolved: "Unresolved",
  resolved: "Resolved",
  outdated: "Outdated",
};

const CLEARED: FeedParams = { kinds: FEED_ITEM_KINDS, status: "all", author: null, query: "" };

const SELECT_CLASS =
  "h-7 rounded-md border border-border bg-canvas-subtle px-1.5 text-xs disabled:opacity-50";

/**
 * Conversation comments, reviews and review threads as one list that can be
 * sorted and filtered. Filters live in the URL so they survive navigating to a
 * thread and back; the sort order and hiding bots are remembered preferences.
 */
function Feed({ feed }: { feed: FeedItem[] }) {
  const [params, setParams] = useSearchParams();
  const [sort, setSort] = useStoredState<FeedSort>("rocky.conversation.sort", "oldest", FEED_SORTS);
  const [bots, setBots] = useStoredState<"show" | "hide">("rocky.conversation.bots", "show", [
    "show",
    "hide",
  ]);
  const filter = { ...readFeedParams(params), hideBots: bots === "hide" };
  const visible = sortFeed(filterFeed(feed, filter), sort);
  const filtered =
    filter.kinds.length !== FEED_ITEM_KINDS.length ||
    filter.status !== "all" ||
    filter.author !== null ||
    filter.query !== "";
  // flushSync: router navigations are transitions by default, so without it a
  // quick second change (or the next keystroke) would start from the old URL.
  const update = (patch: Partial<FeedParams>) =>
    setParams((prev) => writeFeedParams(prev, patch), { replace: true, flushSync: true });
  const clear = () => update(CLEARED);

  const authors = feedAuthors(feed);
  if (filter.author && !authors.some((a) => a.login === filter.author))
    authors.push({ login: filter.author, count: 0, bot: false });
  const kindCounts = Object.fromEntries(
    FEED_ITEM_KINDS.map((kind) => [kind, feed.filter((item) => item.kind === kind).length]),
  ) as Record<FeedItemKind, number>;
  const threads = feed.flatMap((item) => (item.kind === "thread" ? [item.thread] : []));
  const statusCounts: Record<ThreadStatus, number> = {
    all: threads.length,
    unresolved: threads.filter((t) => !t.isResolved).length,
    resolved: threads.filter((t) => t.isResolved).length,
    outdated: threads.filter((t) => t.isOutdated).length,
  };
  const noun = feed.length === 1 ? "item" : "items";

  return (
    <section className="space-y-4">
      <div className="sticky top-0 z-10 space-y-2 border-b border-border bg-canvas py-2">
        <div className="flex items-center gap-2">
          <input
            type="search"
            aria-label="Filter comments"
            placeholder="Filter by text, author or path…"
            value={filter.query}
            onChange={(e) => update({ query: e.target.value })}
            className="h-7 min-w-0 flex-1 rounded-md border border-border bg-canvas px-2 text-xs"
          />
          <select
            aria-label="Sort"
            value={sort}
            onChange={(e) => setSort(e.target.value as FeedSort)}
            className={SELECT_CLASS}
          >
            {FEED_SORTS.map((value) => (
              <option key={value} value={value}>
                {SORT_LABELS[value]}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Show" className="flex">
            {FEED_ITEM_KINDS.map((kind, i) => {
              const on = filter.kinds.includes(kind);
              return (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    update({
                      kinds: on ? filter.kinds.filter((k) => k !== kind) : [...filter.kinds, kind],
                    })
                  }
                  className={cx(
                    "flex h-7 items-center gap-1 border border-border px-2 text-xs",
                    i === 0 && "rounded-l-md",
                    i === FEED_ITEM_KINDS.length - 1 && "rounded-r-md",
                    i > 0 && "-ml-px",
                    on
                      ? "z-[1] border-accent bg-accent-subtle font-semibold text-accent"
                      : "bg-canvas-subtle text-fg-muted hover:text-fg",
                  )}
                >
                  {KIND_LABELS[kind]}
                  <span className="font-normal">{kindCounts[kind]}</span>
                </button>
              );
            })}
          </div>
          <select
            aria-label="Thread status"
            value={filter.status}
            disabled={!filter.kinds.includes("thread")}
            onChange={(e) => update({ status: e.target.value as ThreadStatus })}
            className={SELECT_CLASS}
          >
            {THREAD_STATUSES.map((value) => (
              <option key={value} value={value}>
                {STATUS_LABELS[value]} ({statusCounts[value]})
              </option>
            ))}
          </select>
          <select
            aria-label="Author"
            value={filter.author ?? ""}
            onChange={(e) => update({ author: e.target.value || null })}
            className={cx(SELECT_CLASS, "max-w-40")}
          >
            <option value="">Any author</option>
            {authors.map((author) => (
              <option key={author.login} value={author.login}>
                {author.login}
                {author.bot ? " [bot]" : ""} ({author.count})
              </option>
            ))}
          </select>
          <Checkbox
            label="Hide bots"
            checked={filter.hideBots}
            onChange={(checked) => setBots(checked ? "hide" : "show")}
          />
          <span className="ml-auto text-xs text-fg-muted">
            {visible.length === feed.length
              ? `${feed.length} ${noun}`
              : `${visible.length} of ${feed.length} ${noun}`}
          </span>
          {filtered && (
            <Button size="sm" variant="invisible" onClick={clear}>
              Clear filters
            </Button>
          )}
        </div>
      </div>

      {visible.map((item) => (
        <div key={feedItemId(item)} data-feed-item={feedItemId(item)}>
          {item.kind === "thread" ? (
            <div className="pl-11">
              <ThreadView thread={item.thread} showPath linkPathToFiles />
            </div>
          ) : (
            <TimelineItem entry={item.entry} />
          )}
        </div>
      ))}

      {visible.length === 0 && (
        <div className="flex flex-col items-center gap-2 py-6 text-sm text-fg-muted">
          Nothing matches these filters.
          {filtered ? (
            <Button size="sm" onClick={clear}>
              Clear filters
            </Button>
          ) : (
            filter.hideBots && (
              <Button size="sm" onClick={() => setBots("show")}>
                Show bots
              </Button>
            )
          )}
        </div>
      )}
    </section>
  );
}

function SidebarSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-b border-border-muted pb-4">
      <h3 className="mb-2 font-semibold text-fg-muted">{title}</h3>
      {children}
    </section>
  );
}

function CommentBox({
  author,
  createdAt,
  html,
  url,
  note,
  noteClassName,
  subject,
}: {
  author: TimelineEntry["author"];
  createdAt: string;
  html: string;
  url: string;
  note?: string;
  noteClassName?: string;
  /** What reactions on this box go to. */
  subject: Reactable;
}) {
  return (
    <div className="flex gap-3">
      <Avatar actor={author} size={32} />
      <div className="min-w-0 flex-1 rounded-md border border-border">
        <div className="flex items-center gap-2 border-b border-border bg-canvas-subtle px-3 py-1.5 text-xs text-fg-muted">
          <span className="font-semibold text-fg">{author?.login ?? "ghost"}</span>
          {note && <span className={noteClassName}>{note}</span>}
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            data-no-preview
            className="hover:underline"
          >
            <RelativeTime iso={createdAt} />
          </a>
          <span className="ml-auto">
            <ReactionPicker subject={subject} />
          </span>
        </div>
        <div className="p-3">
          <Markdown html={html} />
          <ReactionList subject={subject} />
        </div>
      </div>
    </div>
  );
}

function TimelineItem({ entry }: { entry: TimelineEntry }) {
  if (entry.kind === "comment") {
    return (
      <CommentBox
        author={entry.author}
        createdAt={entry.createdAt}
        html={entry.bodyHTML}
        url={entry.url}
        subject={entry}
      />
    );
  }
  const meta = REVIEW_STATE_TEXT[entry.state] ?? { text: entry.state, className: "text-fg-muted" };
  if (!entry.body.trim()) {
    return (
      <div className="flex items-center gap-2 pl-11 text-xs text-fg-muted">
        <Avatar actor={entry.author} size={16} />
        <span className="font-semibold text-fg">{entry.author?.login}</span>
        <span className={cx(meta.className)}>{meta.text}</span>
        <RelativeTime iso={entry.createdAt} />
      </div>
    );
  }
  return (
    <CommentBox
      author={entry.author}
      createdAt={entry.createdAt}
      html={entry.bodyHTML}
      url={entry.url}
      note={meta.text}
      noteClassName={meta.className}
      subject={entry}
    />
  );
}
