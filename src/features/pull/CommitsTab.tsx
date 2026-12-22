import { FileDiffIcon } from "@primer/octicons-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { useUpdateViewed } from "../../api/hooks.ts";
import { ChecksBadge } from "../../components/ChecksBadge.tsx";
import { Avatar, Button, Checkbox, DiffStat, RelativeTime, Spinner } from "../../components/ui.tsx";
import { cx } from "../../lib/cx.ts";
import { shortOid } from "../../lib/format.ts";
import { scopeToSearch } from "../../lib/scope.ts";
import { planCommits } from "../../lib/viewedSync.ts";
import { EMPTY_STATE, usePullContext } from "./PullContext.tsx";

/**
 * Commit list with per-commit "viewed" checks and range selection: click a row
 * to anchor it, Shift-click another to select the range in between.
 */
export function CommitsTab() {
  const { pr, commits, state = EMPTY_STATE } = usePullContext();
  const updateViewed = useUpdateViewed(pr);
  const setViewed = (oids: string[], viewed: boolean) =>
    updateViewed.mutate(planCommits(state, oids, viewed));
  const navigate = useNavigate();
  const [anchor, setAnchor] = useState<number | null>(null);
  const [selection, setSelection] = useState<[number, number] | null>(null);

  if (!commits) return <Spinner label="Loading commits…" />;
  const base = `/${pr.owner}/${pr.repo}/pull/${pr.number}/files`;
  const filesLink = (from: number, to: number) => {
    const search = scopeToSearch(
      from === 0 && to === commits.length - 1 && commits.length > 1
        ? { kind: "all" }
        : { kind: "range", from, to },
      commits,
    );
    return search ? `${base}?${search}` : base;
  };
  const viewedCount = commits.filter((c) => state.viewedCommits[c.oid]).length;

  const onRowClick = (index: number, shift: boolean) => {
    if (shift && anchor !== null) {
      setSelection([Math.min(anchor, index), Math.max(anchor, index)]);
    } else {
      setAnchor(index);
      setSelection([index, index]);
    }
  };

  return (
    <div className="h-full overflow-auto">
      <div className="mx-auto max-w-5xl px-4 py-4">
        <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
          <span className="text-fg-muted">
            {viewedCount} of {commits.length} commits viewed
          </span>
          <span className="text-xs text-fg-muted">
            Click to select, Shift+click to select a range
          </span>
          <div className="flex-1" />
          {selection && (
            <>
              <span className="text-xs">
                {selection[0] === selection[1]
                  ? `Commit ${selection[0] + 1} selected`
                  : `Commits ${selection[0] + 1}–${selection[1] + 1} selected`}
              </span>
              <Button
                size="sm"
                variant="primary"
                onClick={() => navigate(filesLink(selection[0], selection[1]))}
              >
                <FileDiffIcon />
                View changes in selection
              </Button>
              <Button
                size="sm"
                onClick={() =>
                  setViewed(
                    commits.slice(selection[0], selection[1] + 1).map((c) => c.oid),
                    true,
                  )
                }
              >
                Mark selection as viewed
              </Button>
            </>
          )}
        </div>
        <ol className="overflow-hidden rounded-md border border-border">
          {commits.map((commit, index) => {
            const viewed = Boolean(state.viewedCommits[commit.oid]);
            const selected = selection && index >= selection[0] && index <= selection[1];
            return (
              <li
                key={commit.oid}
                className={cx(
                  "flex cursor-pointer items-center gap-3 border-b border-border-muted px-3 py-2 last:border-b-0 select-none",
                  selected ? "bg-accent-subtle" : "hover:bg-canvas-subtle",
                )}
                onClick={(e) => onRowClick(index, e.shiftKey)}
              >
                <Checkbox
                  checked={viewed}
                  onChange={(checked) => setViewed([commit.oid], checked)}
                  title="Viewed"
                />
                <span className="w-6 text-right text-xs text-fg-muted">{index + 1}</span>
                <div className="min-w-0 flex-1">
                  <div className={cx("truncate text-sm font-medium", viewed && "text-fg-muted")}>
                    {commit.messageHeadline}
                  </div>
                  <div className="flex items-center gap-2 text-xs text-fg-muted">
                    {commit.author.avatarUrl && (
                      <Avatar
                        actor={{
                          login: commit.author.login ?? commit.author.name,
                          avatarUrl: commit.author.avatarUrl,
                        }}
                        size={14}
                      />
                    )}
                    <span>{commit.author.login ?? commit.author.name}</span>
                    <RelativeTime iso={commit.committedDate} />
                    {commit.parents.length > 1 && (
                      <span className="rounded bg-canvas-inset px-1">merge</span>
                    )}
                  </div>
                </div>
                <ChecksBadge checks={commit.checks} showCount={false} />
                <DiffStat additions={commit.additions} deletions={commit.deletions} />
                <span className="font-mono text-xs text-fg-muted">{shortOid(commit.oid)}</span>
                <div className="flex gap-1" onClick={(e) => e.stopPropagation()}>
                  <Link to={filesLink(index, index)}>
                    <Button size="sm" title="Changes in this commit">
                      Changes
                    </Button>
                  </Link>
                  <Link to={filesLink(0, index)}>
                    <Button size="sm" title="Changes from the first commit up to this one">
                      Up to here
                    </Button>
                  </Link>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
