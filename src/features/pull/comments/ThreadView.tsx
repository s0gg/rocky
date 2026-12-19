import { CheckIcon, ChevronDownIcon, ChevronRightIcon, ReplyIcon } from "@primer/octicons-react";
import { useState } from "react";
import { Link } from "react-router";
import type { ReviewThread } from "../../../../shared/types.ts";
import { useAddDraft, useResolveThread } from "../../../api/hooks.ts";
import { Markdown } from "../../../components/Markdown.tsx";
import { Avatar, Button, RelativeTime } from "../../../components/ui.tsx";
import { cx } from "../../../lib/cx.ts";
import { commentLocation } from "../../../lib/format.ts";
import { usePullContext } from "../PullContext.tsx";
import { Composer } from "./Composer.tsx";
import { DraftCard } from "./DraftCard.tsx";
import { ReactionList, ReactionPicker } from "./Reactions.tsx";

function threadLabel(thread: ReviewThread): string {
  return commentLocation({
    ...thread,
    line: thread.line ?? thread.originalLine,
    startLine: thread.startLine ?? thread.originalStartLine,
    side: thread.diffSide,
  });
}

export function ThreadView({
  thread,
  showPath = false,
  linkPathToFiles = false,
}: {
  thread: ReviewThread;
  showPath?: boolean;
  /** Make the path a link to this thread in the Files changed tab (from a sibling route). */
  linkPathToFiles?: boolean;
}) {
  const { pr, state } = usePullContext();
  const [open, setOpen] = useState(!thread.isResolved);
  const [replying, setReplying] = useState(false);
  const addDraft = useAddDraft(pr);
  const resolve = useResolveThread(pr);
  const replyDrafts = (state?.drafts ?? []).filter(
    (d) => d.kind === "reply" && d.threadId === thread.id,
  );

  return (
    <div
      className={cx(
        "rounded-md border bg-canvas text-sm",
        thread.isResolved ? "border-border-muted" : "border-border",
      )}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center gap-2 border-b border-border-muted bg-canvas-subtle px-2 py-1 text-xs">
        <button
          type="button"
          className="text-fg-muted"
          onClick={() => setOpen(!open)}
          title={open ? "Collapse" : "Expand"}
        >
          {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
        </button>
        {showPath &&
          (linkPathToFiles ? (
            <Link
              to={`files?${new URLSearchParams({ thread: thread.id })}`}
              className="truncate font-mono text-fg-muted hover:text-accent hover:underline"
              title="Show in Files changed"
            >
              {threadLabel(thread)}
            </Link>
          ) : (
            <span className="truncate font-mono text-fg-muted">{threadLabel(thread)}</span>
          ))}
        {!open && thread.comments[0] && (
          <span className="truncate text-fg-muted">
            {thread.comments[0].author?.login}: {thread.comments[0].body.slice(0, 80)}
          </span>
        )}
        {thread.isOutdated && (
          <span className="rounded-full bg-attention-subtle px-2 text-attention">Outdated</span>
        )}
        {thread.isResolved && (
          <span className="rounded-full bg-done-subtle px-2 text-done">Resolved</span>
        )}
        {thread.comments.some((c) => c.state === "PENDING") && (
          <span className="rounded-full bg-attention-subtle px-2 text-attention">
            Pending on GitHub
          </span>
        )}
        <div className="flex-1" />
        {replyDrafts.length > 0 && (
          <span className="text-accent">
            {replyDrafts.length} reply {replyDrafts.length === 1 ? "draft" : "drafts"}
          </span>
        )}
        {(thread.isResolved ? thread.viewerCanUnresolve : thread.viewerCanResolve) && (
          <Button
            size="sm"
            variant="invisible"
            disabled={resolve.isPending}
            onClick={() => resolve.mutate({ threadId: thread.id, resolved: !thread.isResolved })}
          >
            <CheckIcon size={12} />
            {thread.isResolved ? "Unresolve" : "Resolve"}
          </Button>
        )}
      </div>
      {open && (
        <div className="space-y-3 p-3">
          {thread.comments.map((comment) => (
            <div key={comment.id} className="flex gap-2">
              <Avatar actor={comment.author} size={24} />
              <div className="min-w-0 flex-1">
                <div className="mb-0.5 flex items-center gap-2 text-xs text-fg-muted">
                  <span className="font-semibold text-fg">{comment.author?.login ?? "ghost"}</span>
                  <a
                    href={comment.url}
                    target="_blank"
                    rel="noreferrer"
                    data-no-preview
                    className="hover:underline"
                  >
                    <RelativeTime iso={comment.createdAt} />
                  </a>
                  {comment.state === "PENDING" ? (
                    <span className="text-attention">Pending</span>
                  ) : (
                    <span className="ml-auto">
                      <ReactionPicker subject={comment} />
                    </span>
                  )}
                </div>
                <Markdown html={comment.bodyHTML} />
                <ReactionList subject={comment} />
              </div>
            </div>
          ))}
          {replyDrafts.map((draft) => (
            <DraftCard key={draft.id} draft={draft} />
          ))}
          {thread.viewerCanReply &&
            (replying ? (
              <Composer
                repo={pr}
                placeholder="Write a reply (saved as a draft)"
                busy={addDraft.isPending}
                onCancel={() => setReplying(false)}
                onSubmit={(body) =>
                  addDraft.mutate(
                    { kind: "reply", threadId: thread.id, body },
                    { onSuccess: () => setReplying(false) },
                  )
                }
              />
            ) : (
              <button
                type="button"
                className="flex w-full items-center gap-2 rounded-md border border-border px-3 py-1.5 text-left text-xs text-fg-muted hover:border-accent"
                onClick={() => setReplying(true)}
              >
                <ReplyIcon size={14} />
                Reply…
              </button>
            ))}
        </div>
      )}
    </div>
  );
}
