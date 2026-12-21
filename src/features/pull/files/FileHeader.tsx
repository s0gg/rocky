import {
  ChevronDownIcon,
  ChevronRightIcon,
  CommentIcon,
  CopyIcon,
  FileIcon,
} from "@primer/octicons-react";
import { Popover } from "radix-ui";
import { useState } from "react";
import type { FileStatus } from "../../../../shared/types.ts";
import { useAddDraft } from "../../../api/hooks.ts";
import { Checkbox, DiffStat } from "../../../components/ui.tsx";
import { cx } from "../../../lib/cx.ts";
import type { DiffListEntry } from "../../../lib/diffList.ts";
import { fileProgress } from "../../../lib/reviewModel.ts";
import { Composer } from "../comments/Composer.tsx";
import { DraftCard } from "../comments/DraftCard.tsx";
import { ThreadView } from "../comments/ThreadView.tsx";
import { usePullContext } from "../PullContext.tsx";
import type { DiffListController } from "./DiffList.tsx";
import { FileCommitsPopover } from "./FileCommitsPopover.tsx";
import { TestsPopover } from "./TestsPopover.tsx";

const STATUS: Partial<Record<FileStatus, { text: string; className: string }>> = {
  added: { text: "Added", className: "bg-success-subtle text-success" },
  removed: { text: "Deleted", className: "bg-danger-subtle text-danger" },
  renamed: { text: "Renamed", className: "bg-done-subtle text-done" },
  copied: { text: "Copied", className: "bg-done-subtle text-done" },
};

export function FileHeader({
  entry,
  controller,
}: {
  entry: Extract<DiffListEntry, { kind: "file" }>;
  controller: DiffListController;
}) {
  const { file, model } = entry;
  const progress = fileProgress(model, controller.viewed);
  const status = STATUS[file.status];
  const threads = controller.threadsByPath.get(file.path) ?? [];
  const drafts = controller.draftsByPath.get(file.path) ?? [];
  const unresolved = threads.filter((t) => !t.isResolved).length;

  return (
    <div
      className={cx(
        "flex h-10 w-full items-center gap-2 rounded-t-md border border-border px-2 font-sans text-sm",
        progress.complete ? "bg-canvas-subtle" : "bg-canvas-inset",
      )}
    >
      <button
        type="button"
        className="text-fg-muted hover:text-fg"
        title={entry.open ? "Collapse file" : "Expand file"}
        onClick={() => controller.toggleFileOpen(file.path, !entry.open)}
      >
        {entry.open ? <ChevronDownIcon /> : <ChevronRightIcon />}
      </button>
      <Checkbox
        checked={progress.complete}
        onChange={(checked) =>
          controller.setViewed(
            model.units.map((u) => u.id),
            checked,
          )
        }
        title="Mark the whole file as viewed"
        label={<span className="text-fg-muted">Viewed</span>}
      />
      <FileIcon size={14} className="shrink-0 text-fg-muted" />
      <span className="min-w-0 truncate font-mono text-[13px] font-semibold" title={file.path}>
        {file.previousPath && file.previousPath !== file.path && (
          <span className="font-normal text-fg-muted">{file.previousPath} → </span>
        )}
        {file.path}
      </span>
      <button
        type="button"
        className="shrink-0 text-fg-muted hover:text-fg"
        title="Copy path"
        onClick={() => void navigator.clipboard.writeText(file.path)}
      >
        <CopyIcon size={12} />
      </button>
      {status && (
        <span className={cx("shrink-0 rounded px-1.5 text-xs", status.className)}>
          {status.text}
        </span>
      )}
      {file.patchComputed && (
        <span
          className="shrink-0 rounded border border-border px-1.5 text-xs text-fg-muted"
          title="GitHub did not include this diff, so Rocky computed it from the file contents. It may align lines slightly differently from GitHub."
        >
          Computed diff
        </span>
      )}
      {!file.patch && (
        <span className="shrink-0 text-xs text-fg-muted">
          {file.status === "renamed" && file.additions + file.deletions === 0
            ? "No content changes"
            : "Diff not available (binary or too large)"}
        </span>
      )}
      <div className="flex-1" />
      <span
        className={cx("shrink-0 text-xs", progress.complete ? "text-success" : "text-fg-muted")}
        title="Hunks viewed"
      >
        {progress.viewed}/{progress.total}
      </span>
      <DiffStat additions={file.additions} deletions={file.deletions} />
      <TestsPopover model={model} head={controller.head} onShowLine={controller.showLine} />
      <FileNotesPopover
        path={file.path}
        enabled={controller.comments.enabled}
        count={threads.length + drafts.length}
        unresolved={unresolved}
        controller={controller}
      />
      <FileCommitsPopover
        path={file.path}
        previousPath={file.previousPath}
        onSelectScope={controller.selectScope}
      />
    </div>
  );
}

/** Threads and drafts about the whole file, plus a composer for a new file-level comment. */
function FileNotesPopover({
  path,
  enabled,
  count,
  unresolved,
  controller,
}: {
  path: string;
  enabled: boolean;
  count: number;
  unresolved: number;
  controller: DiffListController;
}) {
  const { pr, pull } = usePullContext();
  const [open, setOpen] = useState(false);
  const addDraft = useAddDraft(pr);
  const threads = (controller.threadsByPath.get(path) ?? []).filter(
    (t) => t.subjectType === "FILE",
  );
  const drafts = (controller.draftsByPath.get(path) ?? []).filter((d) => d.subjectType === "FILE");

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className={cx(
            "inline-flex h-6 items-center gap-1 rounded px-1.5 text-xs hover:bg-canvas-inset",
            unresolved ? "text-attention" : "text-fg-muted hover:text-fg",
          )}
          title={
            enabled
              ? `Comment on this file (${count} threads and drafts on this file)`
              : `${count} threads and drafts on this file`
          }
        >
          <CommentIcon size={14} />
          {count > 0 && count}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={4}
          className="z-50 max-h-[70vh] w-[560px] space-y-2 overflow-auto rounded-md border border-border bg-canvas p-3 shadow-lg"
          onKeyDown={(e) => e.stopPropagation()}
        >
          <div className="truncate text-xs font-semibold text-fg-muted">
            File comments on {path}
          </div>
          {threads.map((thread) => (
            <ThreadView key={thread.id} thread={thread} />
          ))}
          {drafts.map((draft) => (
            <DraftCard key={draft.id} draft={draft} />
          ))}
          {enabled ? (
            <Composer
              pr={pr}
              autoFocus={threads.length === 0}
              placeholder="Comment on the whole file (saved as a draft)"
              busy={addDraft.isPending}
              onSubmit={(body) =>
                addDraft.mutate(
                  { kind: "thread", path, subjectType: "FILE", commitOid: pull.headOid, body },
                  { onSuccess: () => setOpen(false) },
                )
              }
            />
          ) : (
            <p className="text-xs text-fg-muted">
              Comments can only be added while the selected range includes the latest commit.
            </p>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
