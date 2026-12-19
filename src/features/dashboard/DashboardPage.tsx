import { CommentIcon, GitCommitIcon, NoteIcon, PeopleIcon, SyncIcon } from "@primer/octicons-react";
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { DASHBOARD_TABS, type DashboardTab, type PullSummary } from "../../../shared/types.ts";
import { useDashboard } from "../../api/hooks.ts";
import { ChecksBadge } from "../../components/ChecksBadge.tsx";
import {
  Avatar,
  Button,
  DiffStat,
  EmptyState,
  ErrorMessage,
  LabelChip,
  PullStateIcon,
  RelativeTime,
  ReviewDecisionBadge,
  Spinner,
} from "../../components/ui.tsx";
import { cx } from "../../lib/cx.ts";
import { appPathForGitHubUrl } from "../../lib/format.ts";

const TAB_LABELS: Record<DashboardTab, string> = {
  "review-requested": "Review requested",
  reviewed: "Reviewed",
  authored: "Created by me",
  involved: "Involved",
};

export function DashboardPage() {
  const [params, setParams] = useSearchParams();
  const tab = (
    DASHBOARD_TABS.includes(params.get("tab") as DashboardTab)
      ? params.get("tab")
      : "review-requested"
  ) as DashboardTab;
  const results = {
    "review-requested": useDashboard("review-requested"),
    reviewed: useDashboard("reviewed"),
    authored: useDashboard("authored"),
    involved: useDashboard("involved"),
  };
  const current = results[tab];

  return (
    <div className="h-full overflow-auto">
      <div className="mx-auto max-w-6xl px-4 py-6">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-semibold">Pull Requests</h1>
          <div className="flex-1" />
          <OpenByUrl />
          <Button
            size="sm"
            onClick={() => void current.refetch()}
            disabled={current.isFetching}
            title="Refresh"
          >
            <SyncIcon className={current.isFetching ? "animate-spin" : undefined} />
          </Button>
        </div>
        <nav className="mb-3 flex gap-1 border-b border-border">
          {DASHBOARD_TABS.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setParams(t === "review-requested" ? {} : { tab: t })}
              className={cx(
                "-mb-px flex items-center gap-2 border-b-2 px-3 py-2 text-sm",
                t === tab
                  ? "border-attention font-semibold"
                  : "border-transparent text-fg-muted hover:text-fg",
              )}
            >
              {TAB_LABELS[t]}
              {results[t].data && (
                <span className="rounded-full bg-canvas-inset px-2 text-xs">
                  {results[t].data.total}
                </span>
              )}
            </button>
          ))}
        </nav>
        {current.isPending && <Spinner label="Loading…" />}
        {current.isError && <ErrorMessage error={current.error} />}
        {current.data && current.data.pulls.length === 0 && <EmptyState title="No pull requests" />}
        {current.data && current.data.pulls.length > 0 && (
          <ul className="divide-y divide-border-muted overflow-hidden rounded-md border border-border">
            {current.data.pulls.map((pull) => (
              <PullRow key={pull.id} pull={pull} />
            ))}
          </ul>
        )}
        {current.data && current.data.total > current.data.pulls.length && (
          <p className="mt-2 text-xs text-fg-muted">
            Showing the {current.data.pulls.length} most recent of {current.data.total}
          </p>
        )}
      </div>
    </div>
  );
}

function OpenByUrl() {
  const navigate = useNavigate();
  const [value, setValue] = useState("");
  const [invalid, setInvalid] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const path = appPathForGitHubUrl(value.trim());
    if (path) void navigate(path);
    else setInvalid(true);
  };
  return (
    <form onSubmit={submit} className="flex items-center gap-2">
      <input
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          setInvalid(false);
        }}
        placeholder="Paste a pull request URL to open it"
        className={cx(
          "h-8 w-80 rounded-md border bg-canvas px-2 text-sm",
          invalid ? "border-danger" : "border-border",
        )}
      />
    </form>
  );
}

function PullRow({ pull }: { pull: PullSummary }) {
  const base = `/${pull.repo.owner}/${pull.repo.name}/pull/${pull.number}`;
  const reviewedOld = pull.viewerLatestReview && pull.viewerLatestReview.commitOid !== pull.headOid;
  return (
    <li className="flex gap-3 bg-canvas px-4 py-3 hover:bg-canvas-subtle">
      <span className="pt-0.5">
        <PullStateIcon state={pull.state} isDraft={pull.isDraft} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-sm text-fg-muted">
            {pull.repo.owner}/{pull.repo.name}
          </span>
          <Link to={base} className="font-semibold hover:text-accent">
            {pull.title}
          </Link>
          {pull.labels.map((label) => (
            <LabelChip key={label.name} label={label} />
          ))}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-muted">
          <span>#{pull.number}</span>
          <span className="flex items-center gap-1">
            <Avatar actor={pull.author} size={14} />
            {pull.author?.login ?? "ghost"}
          </span>
          <span>
            opened <RelativeTime iso={pull.createdAt} />
          </span>
          <span>
            updated <RelativeTime iso={pull.updatedAt} />
          </span>
          {pull.reviewRequests.length > 0 && (
            <span className="flex items-center gap-1" title="Requested reviewers">
              <PeopleIcon size={12} />
              {pull.reviewRequests.join(", ")}
            </span>
          )}
          {pull.latestReviews.length > 0 && (
            <span className="flex items-center gap-1">
              {pull.latestReviews.map((r, i) => (
                <span
                  key={`${r.author?.login}-${i}`}
                  className={cx(
                    "rounded-full ring-2",
                    r.state === "APPROVED"
                      ? "ring-success"
                      : r.state === "CHANGES_REQUESTED"
                        ? "ring-danger"
                        : "ring-border",
                  )}
                  title={`${r.author?.login}: ${r.state}`}
                >
                  <Avatar actor={r.author} size={14} />
                </span>
              ))}
            </span>
          )}
          {reviewedOld && (
            <span className="flex items-center gap-1 rounded-full bg-attention-subtle px-2 text-attention">
              <GitCommitIcon size={12} />
              New commits since your review
            </span>
          )}
          {pull.draftCount > 0 && (
            <span className="flex items-center gap-1 rounded-full bg-accent-subtle px-2 text-accent">
              <NoteIcon size={12} />
              {pull.draftCount} {pull.draftCount === 1 ? "draft" : "drafts"}
            </span>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-start gap-4 pt-0.5">
        <ReviewDecisionBadge decision={pull.reviewDecision} />
        <ChecksBadge checks={pull.checks} />
        <span
          className="flex items-center gap-1 text-xs text-fg-muted"
          title={`${pull.commentCount} comments, ${pull.unresolvedThreadCount} unresolved threads`}
        >
          <CommentIcon size={14} />
          {pull.commentCount}
          {pull.unresolvedThreadCount > 0 && (
            <span className="text-attention">({pull.unresolvedThreadCount})</span>
          )}
        </span>
        <DiffStat additions={pull.additions} deletions={pull.deletions} />
        <Link to={`${base}/files`} className="text-xs text-accent hover:underline">
          Files
        </Link>
      </div>
    </li>
  );
}
