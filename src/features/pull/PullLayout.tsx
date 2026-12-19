import {
  CommentDiscussionIcon,
  FileDiffIcon,
  GitCommitIcon,
  LinkExternalIcon,
  NoteIcon,
} from "@primer/octicons-react";
import { useState } from "react";
import { NavLink, Outlet } from "react-router";
import { useCommits, usePull, useReviewState } from "../../api/hooks.ts";
import { ChecksBadge } from "../../components/ChecksBadge.tsx";
import {
  Avatar,
  Button,
  DiffStat,
  ErrorMessage,
  PullStateBadge,
  ReviewDecisionBadge,
  Spinner,
} from "../../components/ui.tsx";
import { cx } from "../../lib/cx.ts";
import { PullContext, usePullRef } from "./PullContext.tsx";
import { ReviewSubmitDialog } from "./ReviewSubmitDialog.tsx";

export function PullLayout() {
  const pr = usePullRef();
  const pull = usePull(pr);
  const commits = useCommits(pr);
  const state = useReviewState(pr);
  const [submitOpen, setSubmitOpen] = useState(false);

  if (pull.isPending) return <Spinner label="Loading pull request…" />;
  if (pull.isError) return <ErrorMessage error={pull.error} />;
  const data = pull.data;
  const base = `/${pr.owner}/${pr.repo}/pull/${pr.number}`;
  const drafts = state.data?.drafts.length ?? 0;
  const viewedCommits = commits.data?.filter((c) => state.data?.viewedCommits[c.oid]).length ?? 0;

  const tab = ({ isActive }: { isActive: boolean }) =>
    cx(
      "-mb-px flex items-center gap-2 border-b-2 px-3 py-2 text-sm",
      isActive
        ? "border-attention font-semibold"
        : "border-transparent text-fg-muted hover:text-fg",
    );

  return (
    <PullContext.Provider value={{ pr, pull: data, commits: commits.data, state: state.data }}>
      <div className="flex h-full flex-col">
        <div className="shrink-0 border-b border-border px-4 pt-3">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <h1 className="text-lg leading-snug font-semibold">
                {data.title} <span className="font-normal text-fg-muted">#{data.number}</span>
              </h1>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-fg-muted">
                <PullStateBadge state={data.state} isDraft={data.isDraft} />
                <Avatar actor={data.author} size={16} />
                <span className="font-medium text-fg">{data.author?.login}</span>
                <span>
                  wants to merge{" "}
                  <code className="rounded bg-accent-subtle px-1 text-accent">
                    {data.headRefName}
                  </code>{" "}
                  into{" "}
                  <code className="rounded bg-accent-subtle px-1 text-accent">
                    {data.baseRefName}
                  </code>
                </span>
                <span className="text-fg-muted">
                  {pr.owner}/{pr.repo}
                </span>
                <DiffStat additions={data.additions} deletions={data.deletions} />
                <ReviewDecisionBadge decision={data.reviewDecision} />
                <ChecksBadge checks={data.checks} />
              </div>
            </div>
            <a
              href={data.url}
              target="_blank"
              rel="noreferrer"
              data-no-preview
              className="mt-1 inline-flex items-center gap-1 text-xs text-fg-muted hover:text-accent"
            >
              GitHub <LinkExternalIcon size={12} />
            </a>
            <Button variant="primary" onClick={() => setSubmitOpen(true)}>
              <NoteIcon />
              Submit review
              {drafts > 0 && (
                <span className="rounded-full bg-white/25 px-1.5 text-xs">{drafts}</span>
              )}
            </Button>
          </div>
          <nav className="mt-3 flex gap-1">
            <NavLink to={base} end className={tab}>
              <CommentDiscussionIcon size={14} />
              Conversation
              <span className="rounded-full bg-canvas-inset px-2 text-xs">{data.commentCount}</span>
            </NavLink>
            <NavLink to={`${base}/commits`} className={tab}>
              <GitCommitIcon size={14} />
              Commits
              <span className="rounded-full bg-canvas-inset px-2 text-xs">
                {commits.data ? `${viewedCommits}/${commits.data.length}` : "…"}
              </span>
            </NavLink>
            <NavLink to={`${base}/files`} className={tab}>
              <FileDiffIcon size={14} />
              Files changed
              <span className="rounded-full bg-canvas-inset px-2 text-xs">{data.changedFiles}</span>
            </NavLink>
          </nav>
        </div>
        <div className="min-h-0 flex-1">
          <Outlet />
        </div>
      </div>
      <ReviewSubmitDialog open={submitOpen} onOpenChange={setSubmitOpen} />
    </PullContext.Provider>
  );
}
