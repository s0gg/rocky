import type { CodeViewDiffItem, SelectedLineRange } from "@pierre/diffs";
import { CodeView, type CodeViewHandle } from "@pierre/diffs/react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CommentIcon,
  ScreenFullIcon,
} from "@primer/octicons-react";
import { useCallback, useImperativeHandle, useMemo, useRef, type Ref } from "react";
import type { DiffSide, ReviewThread, ThreadDraft } from "../../../../shared/types.ts";
import { useAddDraft } from "../../../api/hooks.ts";
import { Checkbox } from "../../../components/ui.tsx";
import { cx } from "../../../lib/cx.ts";
import {
  annotationKey,
  hunkContains,
  placeAnnotations,
  toAnnotationSide,
  toDiffSide,
  type PlacedAnnotations,
  type ReviewAnnotation,
  type ReviewLineAnnotation,
} from "../../../lib/annotations.ts";
import { BASE_DIFF_OPTIONS } from "../../../lib/diffOptions.ts";
import { createDiffCache, type DiffListEntry } from "../../../lib/diffList.ts";
import { stableHash } from "../../../lib/hash.ts";
import { hunkLines } from "../../../lib/patch.ts";
import { fileProgress, type ReviewModel } from "../../../lib/reviewModel.ts";
import type { DiffScope } from "../../../lib/scope.ts";
import { Composer } from "../comments/Composer.tsx";
import { DraftCard } from "../comments/DraftCard.tsx";
import { ThreadView } from "../comments/ThreadView.tsx";
import { usePullContext } from "../PullContext.tsx";
import { FileHeader } from "./FileHeader.tsx";

export interface ComposerTarget {
  path: string;
  side: DiffSide;
  line: number;
  startLine?: number;
  startSide?: DiffSide;
}

export interface DiffListController {
  /** Commit the shown diff ends at. */
  head: string;
  viewed: Record<string, string>;
  currentUnit: string | null;
  comments: { enabled: boolean; leftSide: boolean };
  threadsByPath: Map<string, ReviewThread[]>;
  draftsByPath: Map<string, ThreadDraft[]>;
  composer: ComposerTarget | null;
  setComposer: (target: ComposerTarget | null) => void;
  setViewed: (unitIds: string[], viewed: boolean) => void;
  toggleFileOpen: (path: string, open: boolean) => void;
  toggleHunkOpen: (unitId: string, open: boolean) => void;
  setCurrent: (unitId: string) => void;
  /** Unfolds a hunk, scrolls to one of its lines and highlights it. */
  showLine: (unitId: string, side: DiffSide, line: number) => void;
  focusUnit?: (unitId: string) => void;
  selectScope: (scope: DiffScope) => void;
}

type Item = CodeViewDiffItem<ReviewAnnotation>;

function versionOf(signature: string): number {
  return Number.parseInt(stableHash(signature).slice(0, 12), 16);
}

export function DiffList({
  review,
  entries,
  diffStyle,
  controller,
  viewerRef,
}: {
  review: ReviewModel;
  entries: DiffListEntry[];
  diffStyle: "split" | "unified";
  controller: DiffListController;
  viewerRef?: Ref<CodeViewHandle<ReviewAnnotation, undefined>>;
}) {
  const { pr, pull } = usePullContext();
  const addDraft = useAddDraft(pr);
  const { comments, threadsByPath, draftsByPath, composer } = controller;

  const diffFor = useMemo(() => createDiffCache(review), [review]);

  const placements = useMemo(() => {
    const map = new Map<string, PlacedAnnotations>();
    if (!comments.enabled) return map;
    for (const file of review.files) {
      const threads = threadsByPath.get(file.file.path) ?? [];
      const drafts = draftsByPath.get(file.file.path) ?? [];
      if (threads.length || drafts.length) {
        map.set(
          file.file.path,
          placeAnnotations(file.hunks, threads, drafts, { leftSide: comments.leftSide }),
        );
      }
    }
    return map;
  }, [review, threadsByPath, draftsByPath, comments.enabled, comments.leftSide]);

  const entryById = useMemo(() => new Map(entries.map((e) => [e.id, e])), [entries]);

  const items = useMemo<Item[]>(
    () =>
      entries.flatMap((entry): Item[] => {
        const fileDiff = diffFor(entry.id);
        if (!fileDiff) return [];
        if (entry.kind === "file")
          return [{ id: entry.id, type: "diff", fileDiff, collapsed: true }];

        const placed = placements.get(entry.file.path);
        const annotations: ReviewLineAnnotation[] = [
          ...(placed?.byHunk.get(entry.hunkIndex) ?? []),
        ];
        const firstHunk = entry.model.hunks[0]?.index === entry.hunkIndex;
        if (
          firstHunk &&
          placed &&
          (placed.fileLevel.threads.length || placed.fileLevel.drafts.length)
        ) {
          annotations.unshift({
            side: "additions",
            lineNumber: 0,
            metadata: {
              kind: "file-notes",
              threads: placed.fileLevel.threads,
              drafts: placed.fileLevel.drafts,
            },
          });
        }
        const hunk = entry.model.hunks[entry.hunkIndex]!;
        if (
          composer &&
          composer.path === entry.file.path &&
          hunkContains(hunk, composer.side, composer.line)
        ) {
          annotations.push({
            side: toAnnotationSide(composer.side),
            lineNumber: composer.line,
            metadata: { kind: "composer", ...composer },
          });
        }
        const signature = `${entry.collapsed}|${annotations.map(annotationKey).join(",")}`;
        return [
          {
            id: entry.id,
            type: "diff",
            fileDiff,
            collapsed: entry.collapsed,
            annotations,
            version: versionOf(signature),
          },
        ];
      }),
    [entries, diffFor, placements, composer],
  );

  const { setComposer } = controller;
  const viewer = useRef<CodeViewHandle<ReviewAnnotation, undefined>>(null);
  useImperativeHandle(viewerRef, () => viewer.current!, []);
  const closeComposer = () => {
    setComposer(null);
    viewer.current?.clearSelectedLines();
  };
  const onGutterUtilityClick = useCallback(
    (range: SelectedLineRange, context: { item: { id: string } }) => {
      const entry = entryById.get(context.item.id);
      if (!entry || entry.kind !== "hunk") return;
      const side = toDiffSide(range.endSide ?? range.side ?? "additions");
      if (side === "LEFT" && !comments.leftSide) {
        alert("Comments on deleted lines are only available when viewing all commits.");
        return;
      }
      const start = Math.min(range.start, range.end);
      const end = Math.max(range.start, range.end);
      const startSide = range.side ? toDiffSide(range.side) : side;
      setComposer({
        path: entry.file.path,
        side,
        line: end,
        ...(start !== end || startSide !== side ? { startLine: start, startSide } : {}),
      });
    },
    [entryById, comments.leftSide, setComposer],
  );

  const options = useMemo(
    () => ({
      ...BASE_DIFF_OPTIONS,
      diffStyle,
      hunkSeparators: "simple" as const,
      stickyHeaders: true,
      enableGutterUtility: comments.enabled,
      enableLineSelection: comments.enabled,
      onGutterUtilityClick,
    }),
    [diffStyle, comments.enabled, onGutterUtilityClick],
  );

  const renderCustomHeader = (item: { id: string }) => {
    const entry = entryById.get(item.id);
    if (!entry) return null;
    if (entry.kind === "file") return <FileHeader entry={entry} controller={controller} />;
    return (
      <HunkHeader entry={entry} controller={controller} placed={placements.get(entry.file.path)} />
    );
  };

  const renderAnnotation = (
    annotation: ReviewLineAnnotation | { metadata?: ReviewAnnotation },
    ...rest: unknown[]
  ) => {
    const meta = annotation.metadata;
    const item = rest[1] as { id: string } | undefined;
    const entry = item ? entryById.get(item.id) : undefined;
    if (!meta) return null;
    switch (meta.kind) {
      case "thread":
        return (
          <div className="p-2 font-sans">
            <ThreadView thread={meta.thread} />
          </div>
        );
      case "draft":
        return (
          <div className="p-2 font-sans">
            <DraftCard draft={meta.draft} />
          </div>
        );
      case "file-notes":
        return (
          <div className="space-y-2 p-2 font-sans">
            {meta.threads.map((thread) => (
              <ThreadView key={thread.id} thread={thread} showPath />
            ))}
            {meta.drafts.map((draft) => (
              <DraftCard
                key={draft.id}
                draft={draft}
                context={`${draft.path}${draft.subjectType === "FILE" ? " (file)" : `:${draft.line}`}`}
              />
            ))}
          </div>
        );
      case "composer": {
        const hunk = entry?.kind === "hunk" ? entry.model.hunks[entry.hunkIndex] : undefined;
        const suggestion =
          hunk && meta.side === "RIGHT" && (meta.startSide ?? meta.side) === "RIGHT"
            ? hunkLines(hunk, "RIGHT", meta.startLine ?? meta.line, meta.line).join("\n")
            : undefined;
        const path = entry?.file.path ?? "";
        return (
          <div className="p-2 font-sans">
            <div className="mb-1 text-xs text-fg-muted">
              Comment on {path}:{meta.startLine ? `${meta.startLine}-${meta.line}` : meta.line}
              {meta.side === "LEFT" ? " (old)" : ""}
            </div>
            <Composer
              pr={pr}
              suggestion={suggestion}
              busy={addDraft.isPending}
              onCancel={closeComposer}
              onSubmit={(body) =>
                addDraft.mutate(
                  {
                    kind: "thread",
                    path,
                    subjectType: "LINE",
                    line: meta.line,
                    side: meta.side,
                    ...(meta.startLine !== undefined
                      ? { startLine: meta.startLine, startSide: meta.startSide ?? meta.side }
                      : {}),
                    commitOid: pull.headOid,
                    body,
                  },
                  { onSuccess: closeComposer },
                )
              }
            />
          </div>
        );
      }
    }
  };

  return (
    <CodeView<ReviewAnnotation>
      ref={viewer}
      className="h-full overflow-auto"
      items={items}
      options={options}
      renderCustomHeader={renderCustomHeader}
      renderAnnotation={renderAnnotation as never}
    />
  );
}

function HunkHeader({
  entry,
  controller,
  placed,
}: {
  entry: Extract<DiffListEntry, { kind: "hunk" }>;
  controller: DiffListController;
  placed: PlacedAnnotations | undefined;
}) {
  const hunk = entry.model.hunks[entry.hunkIndex]!;
  const viewed = Boolean(controller.viewed[entry.unitId]);
  const current = controller.currentUnit === entry.unitId;
  const threads = (placed?.byHunk.get(entry.hunkIndex) ?? []).filter(
    (a) => a.metadata.kind === "thread",
  );
  const unresolved = threads.filter(
    (a) => a.metadata.kind === "thread" && !a.metadata.thread.isResolved,
  ).length;
  const progress = fileProgress(entry.model, controller.viewed);

  return (
    <div
      className={cx(
        "flex h-9 w-full items-center gap-2 border-y border-border-muted px-2 font-sans text-xs",
        viewed ? "bg-canvas-subtle text-fg-muted" : "bg-canvas",
        current && "shadow-[inset_3px_0_0_var(--color-accent)]",
      )}
      onClick={() => controller.setCurrent(entry.unitId)}
    >
      <button
        type="button"
        className="text-fg-muted hover:text-fg"
        title={entry.collapsed ? "Expand" : "Collapse"}
        onClick={(e) => {
          e.stopPropagation();
          controller.toggleHunkOpen(entry.unitId, entry.collapsed);
        }}
      >
        {entry.collapsed ? <ChevronRightIcon /> : <ChevronDownIcon />}
      </button>
      <Checkbox
        checked={viewed}
        onChange={(checked) => controller.setViewed([entry.unitId], checked)}
        title="Mark this hunk as viewed (v)"
      />
      <span className="max-w-[40%] truncate text-fg-muted" dir="rtl" title={entry.file.path}>
        <bdi>{entry.file.path}</bdi>
      </span>
      <span className="shrink-0 text-fg-muted">
        hunk {entry.hunkIndex + 1}/{progress.total}
      </span>
      <code className="min-w-0 flex-1 truncate font-mono text-accent">
        {hunk.header.replace(/^(@@[^@]*@@).*$/, "$1")}
        {hunk.context && <span className="ml-2 text-fg-muted">{hunk.context}</span>}
      </code>
      {threads.length > 0 && (
        <span
          className={cx("flex items-center gap-1", unresolved ? "text-attention" : "text-fg-muted")}
          title={`${threads.length} threads, ${unresolved} unresolved`}
        >
          <CommentIcon size={12} />
          {threads.length}
        </span>
      )}
      {controller.focusUnit && (
        <button
          type="button"
          className="rounded p-1 text-fg-muted hover:bg-canvas-inset hover:text-fg"
          title="Focus on this hunk (f)"
          onClick={(e) => {
            e.stopPropagation();
            controller.focusUnit?.(entry.unitId);
          }}
        >
          <ScreenFullIcon size={12} />
        </button>
      )}
    </div>
  );
}
