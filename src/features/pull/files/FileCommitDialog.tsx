import type { CodeViewItem } from "@pierre/diffs";
import { CodeView } from "@pierre/diffs/react";
import { ChevronLeftIcon, ChevronRightIcon, XIcon } from "@primer/octicons-react";
import { Dialog } from "radix-ui";
import { useMemo, type KeyboardEvent } from "react";
import type { ChangedFile, CommitInfo } from "../../../../shared/types.ts";
import { useFiles } from "../../../api/hooks.ts";
import { Button, ErrorMessage, RelativeTime, Spinner } from "../../../components/ui.tsx";
import { BASE_DIFF_OPTIONS } from "../../../lib/diffOptions.ts";
import { findCommitFile } from "../../../lib/fileHistory.ts";
import { shortOid } from "../../../lib/format.ts";
import { toFileDiff } from "../../../lib/patch.ts";
import { useStoredState } from "../../../lib/useStoredState.ts";
import { usePullContext } from "../PullContext.tsx";

export interface FileCommitEntry {
  commit: CommitInfo;
  /** Position of the commit in the PR. */
  index: number;
}

const isEditable = (target: EventTarget) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

/**
 * One file's change in one commit, over the page. Steps through the other
 * commits that changed the file, and can open the whole commit instead.
 */
export function FileCommitDialog({
  path,
  previousPath,
  entries,
  position,
  totalCommits,
  onPositionChange,
  onOpenCommit,
  onClose,
}: {
  path: string;
  previousPath?: string;
  /** The PR's commits that changed the file, oldest first. */
  entries: readonly FileCommitEntry[];
  /** Which of `entries` is shown. */
  position: number;
  totalCommits: number;
  onPositionChange: (position: number) => void;
  onOpenCommit: (entry: FileCommitEntry) => void;
  onClose: () => void;
}) {
  const entry = entries[position]!;
  const { commit } = entry;
  const hasOlder = position > 0;
  const hasNewer = position < entries.length - 1;

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || isEditable(event.target)) return;
    if (event.key === "ArrowLeft" && hasOlder) onPositionChange(position - 1);
    else if (event.key === "ArrowRight" && hasNewer) onPositionChange(position + 1);
    else return;
    event.preventDefault();
  };

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40" />
        <Dialog.Content
          onKeyDown={onKeyDown}
          className="fixed top-1/2 left-1/2 z-50 flex h-[85vh] w-[min(1200px,95vw)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-lg border border-border bg-canvas shadow-2xl"
        >
          <div className="flex shrink-0 items-start gap-3 border-b border-border px-4 py-3">
            <div className="flex shrink-0 items-center gap-1 pt-0.5">
              <button
                type="button"
                aria-label="Previous commit"
                title="Previous commit that changed this file (←)"
                disabled={!hasOlder}
                onClick={() => onPositionChange(position - 1)}
                className="rounded p-1 text-fg-muted hover:bg-canvas-inset hover:text-fg disabled:opacity-40 disabled:hover:bg-transparent"
              >
                <ChevronLeftIcon />
              </button>
              <button
                type="button"
                aria-label="Next commit"
                title="Next commit that changed this file (→)"
                disabled={!hasNewer}
                onClick={() => onPositionChange(position + 1)}
                className="rounded p-1 text-fg-muted hover:bg-canvas-inset hover:text-fg disabled:opacity-40 disabled:hover:bg-transparent"
              >
                <ChevronRightIcon />
              </button>
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs text-fg-muted">
                Commit {entry.index + 1} of {totalCommits} · change {position + 1} of{" "}
                {entries.length} to this file
              </div>
              <Dialog.Title className="truncate font-semibold" title={commit.messageHeadline}>
                {commit.messageHeadline}
              </Dialog.Title>
              <Dialog.Description className="flex min-w-0 items-center gap-2 text-xs text-fg-muted">
                <span className="truncate font-mono text-fg" title={path}>
                  {path}
                </span>
                <span className="shrink-0">
                  · {commit.author.login ?? commit.author.name} ·{" "}
                  <RelativeTime iso={commit.committedDate} /> ·{" "}
                  <span className="font-mono">{shortOid(commit.oid)}</span>
                </span>
              </Dialog.Description>
            </div>
            <Button size="sm" onClick={() => onOpenCommit(entry)}>
              Open whole commit
            </Button>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close"
                className="rounded p-1 text-fg-muted hover:bg-canvas-inset hover:text-fg"
              >
                <XIcon />
              </button>
            </Dialog.Close>
          </div>
          <CommitFileDiff
            key={commit.oid}
            sha={commit.oid}
            path={path}
            previousPath={previousPath}
          />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function CommitFileDiff({
  sha,
  path,
  previousPath,
}: {
  sha: string;
  path: string;
  previousPath?: string;
}) {
  const { pr } = usePullContext();
  const files = useFiles(pr, { kind: "commit", sha });
  const file = files.data ? findCommitFile(files.data.files, path, previousPath) : null;

  if (files.isPending) return <Spinner label="Loading commit…" />;
  if (files.isError) return <ErrorMessage error={files.error} />;
  if (!file) return <Notice>This commit doesn't show a change to this file.</Notice>;
  if (!file.patch) {
    return <Notice>No diff available for this file. It may be binary or too large.</Notice>;
  }
  return <FileDiff file={file} />;
}

function FileDiff({ file }: { file: ChangedFile }) {
  const [diffStyle] = useStoredState<"split" | "unified">("rocky.diffStyle", "split", [
    "split",
    "unified",
  ]);
  const items = useMemo<CodeViewItem<undefined>[]>(
    () => [{ id: "file", type: "diff", fileDiff: toFileDiff(file) }],
    [file],
  );
  return (
    <CodeView
      className="min-h-0 flex-1 overflow-auto"
      items={items}
      options={{ ...BASE_DIFF_OPTIONS, diffStyle }}
    />
  );
}

function Notice({ children }: { children: string }) {
  return <p className="p-6 text-sm text-fg-muted">{children}</p>;
}
