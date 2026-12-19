import { CheckIcon, GitCommitIcon, TriangleDownIcon } from "@primer/octicons-react";
import { Popover } from "radix-ui";
import { useState } from "react";
import type { CommitInfo } from "../../../../shared/types.ts";
import { Button, Kbd } from "../../../components/ui.tsx";
import { cx } from "../../../lib/cx.ts";
import { shortOid } from "../../../lib/format.ts";
import { scopeLabel, type DiffScope } from "../../../lib/scope.ts";

/**
 * Picks which commits the diff covers: all, a single commit, the first n
 * commits, or any contiguous range (click + Shift-click).
 */
export function ScopeSelector({
  scope,
  commits,
  viewedCommits,
  onChange,
}: {
  scope: DiffScope;
  commits: CommitInfo[];
  viewedCommits: Record<string, string>;
  onChange: (scope: DiffScope) => void;
}) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<number | null>(null);
  const firstUnviewed = commits.findIndex((c) => !viewedCommits[c.oid]);

  const choose = (next: DiffScope) => {
    onChange(
      next.kind === "range" &&
        next.from === 0 &&
        next.to === commits.length - 1 &&
        commits.length > 1
        ? { kind: "all" }
        : next,
    );
    setOpen(false);
  };

  const inScope = (index: number) =>
    scope.kind === "all" || (index >= scope.from && index <= scope.to);

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <Button size="sm" title="Commits to show">
          <GitCommitIcon size={14} />
          {scopeLabel(scope, commits)}
          <TriangleDownIcon size={14} />
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={4}
          className="z-50 flex max-h-[70vh] w-[520px] flex-col overflow-hidden rounded-md border border-border bg-canvas shadow-lg"
        >
          <div className="space-y-1 border-b border-border p-2">
            <button
              type="button"
              className={cx(
                "flex w-full items-center gap-2 rounded px-2 py-1 text-left text-sm hover:bg-canvas-subtle",
                scope.kind === "all" && "font-semibold",
              )}
              onClick={() => choose({ kind: "all" })}
            >
              All commits ({commits.length})
            </button>
            {firstUnviewed > 0 && (
              <button
                type="button"
                className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-sm hover:bg-canvas-subtle"
                onClick={() =>
                  choose({ kind: "range", from: firstUnviewed, to: commits.length - 1 })
                }
              >
                Unviewed commits only ({firstUnviewed + 1}–{commits.length})
              </button>
            )}
            <p className="px-2 text-xs text-fg-muted">
              Click a row to show that commit only, <Kbd>Shift</Kbd>+click to select a range. “Up to
              here” shows all changes from the first commit.
            </p>
          </div>
          <ol className="min-h-0 flex-1 overflow-auto p-1">
            {commits.map((commit, index) => (
              <li
                key={commit.oid}
                className={cx(
                  "group flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs select-none hover:bg-canvas-subtle",
                  inScope(index) && scope.kind === "range" && "bg-accent-subtle",
                  anchor === index && "ring-1 ring-accent",
                )}
                onClick={(e) => {
                  if (e.shiftKey && anchor !== null) {
                    choose({
                      kind: "range",
                      from: Math.min(anchor, index),
                      to: Math.max(anchor, index),
                    });
                    setAnchor(null);
                  } else if (e.shiftKey) {
                    setAnchor(index);
                  } else {
                    setAnchor(index);
                    choose({ kind: "range", from: index, to: index });
                  }
                }}
              >
                <span className="w-5 text-right text-fg-muted">{index + 1}</span>
                <span className="w-4">
                  {viewedCommits[commit.oid] && <CheckIcon size={12} className="text-success" />}
                </span>
                <span className="min-w-0 flex-1 truncate">{commit.messageHeadline}</span>
                <span className="font-mono text-fg-muted">{shortOid(commit.oid)}</span>
                <button
                  type="button"
                  className="rounded border border-border px-1.5 text-fg-muted hover:border-accent hover:text-accent"
                  title={`Changes in commits 1–${index + 1}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    choose({ kind: "range", from: 0, to: index });
                  }}
                >
                  Up to here
                </button>
              </li>
            ))}
          </ol>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
