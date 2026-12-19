import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  FoldIcon,
  UnfoldIcon,
} from "@primer/octicons-react";
import { useState } from "react";
import type { CommitInfo } from "../../../../shared/types.ts";
import { ChecksBadge } from "../../../components/ChecksBadge.tsx";
import { Avatar, Button, DiffStat, RelativeTime } from "../../../components/ui.tsx";
import { linkifyMessage } from "../../../lib/commitMessage.ts";
import { shortOid } from "../../../lib/format.ts";
import { useStoredState } from "../../../lib/useStoredState.ts";

interface Repo {
  owner: string;
  repo: string;
}

/**
 * The message, author and stats of the commits the Files view is limited to:
 * one commit in full, or a range as a list whose messages expand on demand.
 */
export function CommitInfoPanel({
  commits,
  from,
  to,
  repo,
  onShowCommit,
}: {
  commits: CommitInfo[];
  /** Inclusive positions in `commits`. */
  from: number;
  to: number;
  repo: Repo;
  /** Limit the view to the commit at this position. */
  onShowCommit: (index: number) => void;
}) {
  const [stored, setStored] = useStoredState<"1" | "0">("rocky.commitInfo", "1", ["1", "0"]);
  const open = stored === "1";
  const toggle = (
    <button
      type="button"
      className="mt-0.5 shrink-0 rounded p-0.5 text-fg-muted hover:bg-canvas-inset hover:text-fg"
      aria-label={open ? "Hide commit details" : "Show commit details"}
      aria-expanded={open}
      title={open ? "Hide commit details" : "Show commit details"}
      onClick={() => setStored(open ? "0" : "1")}
    >
      {open ? <ChevronDownIcon size={16} /> : <ChevronRightIcon size={16} />}
    </button>
  );

  return (
    <section
      aria-label="Commit details"
      className="shrink-0 border-b border-border bg-canvas-subtle px-3 py-2"
    >
      {from === to ? (
        <SingleCommit
          commits={commits}
          index={from}
          repo={repo}
          open={open}
          toggle={toggle}
          onShowCommit={onShowCommit}
        />
      ) : (
        <CommitRange
          commits={commits}
          from={from}
          to={to}
          repo={repo}
          open={open}
          toggle={toggle}
          onShowCommit={onShowCommit}
        />
      )}
    </section>
  );
}

function SingleCommit({
  commits,
  index,
  repo,
  open,
  toggle,
  onShowCommit,
}: {
  commits: CommitInfo[];
  index: number;
  repo: Repo;
  open: boolean;
  toggle: React.ReactNode;
  onShowCommit: (index: number) => void;
}) {
  const commit = commits[index]!;
  const body = commit.messageBody.trim();
  return (
    <div className="flex items-start gap-2">
      {toggle}
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2 text-xs text-fg-muted">
          <span className="shrink-0">{`Commit ${index + 1} of ${commits.length}`}</span>
          {open ? (
            <Sha oid={commit.oid} />
          ) : (
            <span className="min-w-0 truncate text-sm font-semibold text-fg">
              {commit.messageHeadline}
            </span>
          )}
        </div>
        {open && (
          <>
            <h2 className="text-sm font-semibold break-words">{commit.messageHeadline}</h2>
            <CommitMeta commit={commit} />
            {body && <MessageBody message={body} repo={repo} />}
          </>
        )}
      </div>
      <div className="flex shrink-0 gap-1">
        <Button
          size="sm"
          aria-label="Previous commit"
          title="Previous commit"
          disabled={index === 0}
          onClick={() => onShowCommit(index - 1)}
        >
          <ChevronLeftIcon />
        </Button>
        <Button
          size="sm"
          aria-label="Next commit"
          title="Next commit"
          disabled={index === commits.length - 1}
          onClick={() => onShowCommit(index + 1)}
        >
          <ChevronRightIcon />
        </Button>
      </div>
    </div>
  );
}

function CommitRange({
  commits,
  from,
  to,
  repo,
  open,
  toggle,
  onShowCommit,
}: {
  commits: CommitInfo[];
  from: number;
  to: number;
  repo: Repo;
  open: boolean;
  toggle: React.ReactNode;
  onShowCommit: (index: number) => void;
}) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const inRange = commits.slice(from, to + 1);
  const withBody = inRange.filter((c) => c.messageBody.trim()).map((c) => c.oid);
  const allExpanded = withBody.length > 0 && withBody.every((oid) => expanded.has(oid));
  const flip = (oid: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(oid)) next.add(oid);
      return next;
    });

  return (
    <div className="flex items-start gap-2">
      {toggle}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-xs text-fg-muted">
          <span className="font-semibold text-fg">{`Commits ${from + 1}–${to + 1} of ${commits.length}`}</span>
          <span>{`${inRange.length} commits`}</span>
          <div className="flex-1" />
          {open && withBody.length > 0 && (
            <Button
              size="sm"
              variant="invisible"
              aria-label={allExpanded ? "Collapse all messages" : "Expand all messages"}
              title={allExpanded ? "Collapse all messages" : "Expand all messages"}
              onClick={() => setExpanded(allExpanded ? new Set() : new Set(withBody))}
            >
              {allExpanded ? <FoldIcon /> : <UnfoldIcon />}
              {allExpanded ? "Collapse all" : "Expand all"}
            </Button>
          )}
        </div>
        {open && (
          <ol className="mt-1 max-h-[40vh] overflow-auto">
            {inRange.map((commit, offset) => {
              const index = from + offset;
              const body = commit.messageBody.trim();
              const isOpen = expanded.has(commit.oid);
              return (
                <li key={commit.oid} className="group rounded px-1 py-0.5 hover:bg-canvas-inset">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="w-5 shrink-0 text-right text-fg-muted">{index + 1}</span>
                    {body ? (
                      <button
                        type="button"
                        className="flex min-w-0 flex-1 items-center gap-1 text-left"
                        aria-label={`${isOpen ? "Hide" : "Show"} message of commit ${index + 1}`}
                        aria-expanded={isOpen}
                        onClick={() => flip(commit.oid)}
                      >
                        {isOpen ? (
                          <ChevronDownIcon size={12} className="shrink-0 text-fg-muted" />
                        ) : (
                          <ChevronRightIcon size={12} className="shrink-0 text-fg-muted" />
                        )}
                        <span className="truncate font-medium">{commit.messageHeadline}</span>
                      </button>
                    ) : (
                      <span className="flex min-w-0 flex-1 items-center gap-1">
                        <span className="w-3 shrink-0" />
                        <span className="truncate font-medium">{commit.messageHeadline}</span>
                      </span>
                    )}
                    <span className="shrink-0 text-fg-muted">
                      {commit.author.login ?? commit.author.name} ·{" "}
                      <RelativeTime iso={commit.committedDate} />
                    </span>
                    <DiffStat additions={commit.additions} deletions={commit.deletions} />
                    <span className="shrink-0 font-mono text-fg-muted" title={commit.oid}>
                      {shortOid(commit.oid)}
                    </span>
                    <button
                      type="button"
                      className="shrink-0 rounded border border-border px-1.5 text-fg-muted opacity-0 group-hover:opacity-100 hover:border-accent hover:text-accent focus:opacity-100"
                      aria-label={`Show only commit ${index + 1}`}
                      title="Show only this commit"
                      onClick={() => onShowCommit(index)}
                    >
                      Only this
                    </button>
                  </div>
                  {isOpen && body && (
                    <div className="pr-2 pl-12">
                      <MessageBody message={body} repo={repo} />
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </div>
  );
}

function CommitMeta({ commit }: { commit: CommitInfo }) {
  const name = commit.author.login ?? commit.author.name;
  return (
    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-fg-muted">
      {commit.author.avatarUrl && (
        <Avatar actor={{ login: name, avatarUrl: commit.author.avatarUrl }} size={16} />
      )}
      <span className="font-medium text-fg">{name}</span>
      <RelativeTime iso={commit.committedDate} />
      {commit.parents.length > 1 && <span className="rounded bg-canvas-inset px-1">merge</span>}
      <ChecksBadge checks={commit.checks} showCount={false} />
      <DiffStat additions={commit.additions} deletions={commit.deletions} />
      {commit.changedFiles > 0 && (
        <span>{`${commit.changedFiles} ${commit.changedFiles === 1 ? "file" : "files"}`}</span>
      )}
    </div>
  );
}

function Sha({ oid }: { oid: string }) {
  return (
    <span className="flex items-center gap-1">
      <span className="font-mono" title={oid}>
        {shortOid(oid)}
      </span>
      <button
        type="button"
        className="rounded p-0.5 hover:bg-canvas-inset hover:text-fg"
        aria-label="Copy commit SHA"
        title="Copy commit SHA"
        onClick={() => void navigator.clipboard.writeText(oid)}
      >
        <CopyIcon size={12} />
      </button>
    </span>
  );
}

/** The message body as written, with URLs and issue references linked. */
function MessageBody({ message, repo }: { message: string; repo: Repo }) {
  return (
    <div
      data-testid="commit-body"
      className="mt-1.5 max-h-48 overflow-auto text-[13px] leading-5 break-words whitespace-pre-wrap"
    >
      {linkifyMessage(message, repo).map((piece, i) =>
        piece.href ? (
          <a
            key={i}
            href={piece.href}
            target="_blank"
            rel="noreferrer"
            className="text-accent hover:underline"
          >
            {piece.text}
          </a>
        ) : (
          piece.text
        ),
      )}
    </div>
  );
}
