import { CheckIcon, HistoryIcon } from "@primer/octicons-react";
import { Popover } from "radix-ui";
import { useState } from "react";
import { useFileCommits } from "../../../api/hooks.ts";
import { ErrorMessage, RelativeTime, Spinner } from "../../../components/ui.tsx";
import { shortOid } from "../../../lib/format.ts";
import type { DiffScope } from "../../../lib/scope.ts";
import { usePullContext } from "../PullContext.tsx";
import { FileCommitDialog, type FileCommitEntry } from "./FileCommitDialog.tsx";

/**
 * Lists the PR commits that modified a file. Picking one shows the file's
 * change in that commit over the page, without leaving the current diff.
 */
export function FileCommitsPopover({
  path,
  previousPath,
  onSelectScope,
}: {
  path: string;
  previousPath?: string;
  onSelectScope: (scope: DiffScope) => void;
}) {
  const { pr, commits, state } = usePullContext();
  const [open, setOpen] = useState(false);
  /** Which of `touching` is shown in the dialog. */
  const [shown, setShown] = useState<number | null>(null);
  const fileCommits = useFileCommits(pr, open || shown !== null);
  const oids = new Set([
    ...(fileCommits.data?.files[path] ?? []),
    ...(previousPath ? (fileCommits.data?.files[previousPath] ?? []) : []),
  ]);
  const touching: FileCommitEntry[] = (commits ?? [])
    .map((commit, index) => ({ commit, index }))
    .filter(({ commit }) => oids.has(commit.oid));

  return (
    <>
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
          <button
            type="button"
            className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-xs text-fg-muted hover:bg-canvas-inset hover:text-fg"
            title="Commits that changed this file"
            onClick={(e) => e.stopPropagation()}
          >
            <HistoryIcon size={14} />
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            align="end"
            sideOffset={4}
            className="z-50 max-h-96 w-[460px] overflow-auto rounded-md border border-border bg-canvas p-2 shadow-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-1 truncate px-1 text-xs font-semibold text-fg-muted">
              Commits that changed {path}
            </div>
            {fileCommits.isPending && <Spinner />}
            {fileCommits.isError && <ErrorMessage error={fileCommits.error} />}
            {fileCommits.data && touching.length === 0 && (
              <p className="px-1 text-xs text-fg-muted">
                None found. The file may have changed through a merge commit.
              </p>
            )}
            <ul>
              {touching.map(({ commit, index }, position) => (
                <li key={commit.oid}>
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 rounded px-1 py-1 text-left text-xs hover:bg-canvas-subtle"
                    title="Show this file's change in the commit"
                    onClick={() => {
                      setShown(position);
                      setOpen(false);
                    }}
                  >
                    <span className="w-5 text-right text-fg-muted">{index + 1}</span>
                    <span className="w-4">
                      {state?.viewedCommits[commit.oid] && (
                        <CheckIcon size={12} className="text-success" />
                      )}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{commit.messageHeadline}</span>
                    <span className="text-fg-muted">
                      <RelativeTime iso={commit.committedDate} />
                    </span>
                    <span className="font-mono text-fg-muted">{shortOid(commit.oid)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      {shown !== null && touching[shown] && (
        <FileCommitDialog
          path={path}
          previousPath={previousPath}
          entries={touching}
          position={shown}
          totalCommits={commits?.length ?? 0}
          onPositionChange={setShown}
          onOpenCommit={({ index }) => {
            setShown(null);
            onSelectScope({ kind: "range", from: index, to: index });
          }}
          onClose={() => setShown(null)}
        />
      )}
    </>
  );
}
