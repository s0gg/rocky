import type { SelectedLineRange } from "@pierre/diffs";
import type { CodeViewHandle } from "@pierre/diffs/react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  ColumnsIcon,
  RowsIcon,
  ScreenFullIcon,
  ScreenNormalIcon,
  SidebarCollapseIcon,
  SidebarExpandIcon,
  XIcon,
} from "@primer/octicons-react";
import { useCallback, useEffect, useMemo, useRef, useState, type Ref } from "react";
import { useSearchParams } from "react-router";
import type { CommitInfo, ReviewThread, ThreadDraft } from "../../../../shared/types.ts";
import { useFileCommits, useFiles, useUpdateViewed } from "../../../api/hooks.ts";
import { Button, EmptyState, ErrorMessage, Kbd, Spinner } from "../../../components/ui.tsx";
import {
  locateThread,
  toAnnotationSide,
  type ReviewAnnotation,
  type ThreadLocation,
} from "../../../lib/annotations.ts";
import {
  fileItemId,
  hunkItemId,
  layoutDiffList,
  type DiffListEntry,
} from "../../../lib/diffList.ts";
import { buildReviewModel, nextUnit, totalProgress } from "../../../lib/reviewModel.ts";
import {
  commentSupport,
  commitsInDiff,
  parseScope,
  scopeRequest,
  scopeToSearch,
  type DiffScope,
} from "../../../lib/scope.ts";
import { useStoredState } from "../../../lib/useStoredState.ts";
import {
  planCommits,
  planSync,
  planUnits,
  shownViewed,
  type SyncContext,
} from "../../../lib/viewedSync.ts";
import { EMPTY_STATE, usePullContext } from "../PullContext.tsx";
import { CommitInfoPanel } from "./CommitInfoPanel.tsx";
import { DiffList, type ComposerTarget, type DiffListController } from "./DiffList.tsx";
import { FileTreePanel } from "./FileTreePanel.tsx";
import { ScopeSelector } from "./ScopeSelector.tsx";

interface ScrollRequest {
  id: string;
  /** Lines to scroll to and highlight within the item, or null for the item's top. */
  range: SelectedLineRange | null;
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

export function FilesTab() {
  const { commits } = usePullContext();
  if (!commits) return <Spinner label="Loading commits…" />;
  return <FilesView commits={commits} />;
}

function FilesView({ commits }: { commits: CommitInfo[] }) {
  const { pr, pull, state: savedState } = usePullContext();
  const state = savedState ?? EMPTY_STATE;
  const [params, setParams] = useSearchParams();
  const scope = useMemo(() => parseScope(params, commits), [params, commits]);
  const request = useMemo(
    () => scopeRequest(scope, commits, { baseOid: pull.baseOid, headOid: pull.headOid }),
    [scope, commits, pull.baseOid, pull.headOid],
  );
  const files = useFiles(pr, request);
  const review = useMemo(() => buildReviewModel(files.data?.files ?? []), [files.data]);
  const fileCommits = useFileCommits(pr, true);
  // The commits of the diff on screen, which may still be the previous scope's.
  const sync = useMemo<SyncContext>(
    () => ({
      scope: files.data ? commitsInDiff(commits, files.data.base, files.data.head) : [],
      fileCommits: fileCommits.data?.files ?? null,
      truncated: files.data?.truncated,
    }),
    [commits, files.data, fileCommits.data],
  );
  const viewed = useMemo(() => shownViewed(review, state, sync), [review, state, sync]);
  const updateViewed = useUpdateViewed(pr);

  // Files viewed in other views (they share hunks) mark their commits once seen here.
  const synced = useRef<string | null>(null);
  const { mutate: saveViewed, isPending: savingViewed } = updateViewed;
  const settled = savedState && files.data && !files.isPlaceholderData && !savingViewed;
  useEffect(() => {
    if (!settled) return;
    const update = planSync(review, state, sync);
    const key = update && JSON.stringify(update);
    if (!update || key === synced.current) return;
    synced.current = key;
    saveViewed(update);
  }, [settled, review, state, sync, saveViewed]);
  const comments = useMemo(() => commentSupport(scope, commits), [scope, commits]);
  const focusMode = params.get("view") === "focus";

  const [diffStyle, setDiffStyle] = useStoredState<"split" | "unified">(
    "rocky.diffStyle",
    "split",
    ["split", "unified"],
  );
  const [showTree, setShowTree] = useStoredState<"1" | "0">("rocky.showTree", "1", ["1", "0"]);
  const [fileOpen, setFileOpen] = useState(() => new Map<string, boolean>());
  const [hunkOpen, setHunkOpen] = useState(() => new Map<string, boolean>());
  const [pickedUnit, setCurrentUnit] = useState<string | null>(null);
  const [composer, setComposer] = useState<ComposerTarget | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  /** Path of a thread that was linked to but is not part of the shown changes. */
  const [unplacedThreadPath, setUnplacedThreadPath] = useState<string | null>(null);
  const viewer = useRef<CodeViewHandle<ReviewAnnotation, undefined>>(null);

  const threadsByPath = useMemo(() => {
    const map = new Map<string, ReviewThread[]>();
    for (const thread of pull.threads)
      map.set(thread.path, [...(map.get(thread.path) ?? []), thread]);
    return map;
  }, [pull.threads]);
  const draftsByPath = useMemo(() => {
    const map = new Map<string, ThreadDraft[]>();
    for (const draft of state.drafts) {
      if (draft.kind === "thread") map.set(draft.path, [...(map.get(draft.path) ?? []), draft]);
    }
    return map;
  }, [state.drafts]);

  const entries = useMemo(
    () => layoutDiffList(review, viewed, { fileOpen, hunkOpen }),
    [review, viewed, fileOpen, hunkOpen],
  );

  // Until the user picks a hunk, the current one is the first unviewed hunk.
  const currentUnit =
    pickedUnit && review.unitById.has(pickedUnit)
      ? pickedUnit
      : (nextUnit(review.unitOrder, null, 1, viewed) ?? review.unitOrder[0] ?? null);

  const setScope = useCallback(
    (next: DiffScope) => {
      const search = new URLSearchParams(scopeToSearch(next, commits));
      if (focusMode) search.set("view", "focus");
      setParams(search);
      setComposer(null);
    },
    [commits, focusMode, setParams],
  );

  const setFocusMode = useCallback(
    (on: boolean) => {
      const search = new URLSearchParams(params);
      if (on) search.set("view", "focus");
      else search.delete("view");
      setParams(search, { replace: true });
    },
    [params, setParams],
  );

  const scrollToItem = useCallback((id: string) => {
    // Let the viewer apply new items (e.g. a just-expanded file) before scrolling.
    requestAnimationFrame(() => viewer.current?.scrollTo({ type: "item", id, align: "start" }));
  }, []);

  const goToUnit = useCallback(
    (unitId: string | null) => {
      if (!unitId) return;
      setCurrentUnit(unitId);
      const unit = review.unitById.get(unitId);
      if (unit) setSelectedPath(unit.path);
      if (!focusMode && unit) {
        if (unit.hunkIndex === null) {
          scrollToItem(fileItemId(unit.path));
        } else {
          setFileOpen((m) => (m.get(unit.path) === false ? new Map(m).set(unit.path, true) : m));
          // The first hunk of a file scrolls to the file header for context.
          scrollToItem(unit.hunkIndex === 0 ? fileItemId(unit.path) : hunkItemId(unitId));
        }
      }
    },
    [review, focusMode, scrollToItem],
  );

  const setUnitsViewed = useCallback(
    (ids: string[], value: boolean) => {
      if (ids.length) updateViewed.mutate(planUnits(review, state, sync, ids, value));
      // Clear manual overrides so the default (collapse when viewed) applies.
      setHunkOpen((m) => {
        if (!ids.some((id) => m.has(id))) return m;
        const next = new Map(m);
        for (const id of ids) next.delete(id);
        return next;
      });
    },
    [updateViewed, review, state, sync],
  );

  const [scrollRequest, setScrollRequest] = useState<ScrollRequest | null>(null);
  /** Opens a place in the diff, even inside viewed (collapsed or hidden) code, and scrolls to it. */
  const reveal = ({ path, unitId, range }: ThreadLocation) => {
    setSelectedPath(path);
    setFileOpen((m) => new Map(m).set(path, true));
    if (unitId) {
      setHunkOpen((m) => new Map(m).set(unitId, true));
      setCurrentUnit(unitId);
    }
    setScrollRequest(
      unitId && range ? { id: hunkItemId(unitId), range } : { id: fileItemId(path), range: null },
    );
  };

  // `?thread=<id>` (from the Conversation tab) opens that thread's lines once the
  // diff has loaded. The state is adjusted during render, guarded by the last handled
  // link, so each link applies once.
  const linkedThread = params.get("thread");
  const [handledThread, setHandledThread] = useState<string | null>(null);
  if (linkedThread && linkedThread !== handledThread && files.data && !files.isPlaceholderData) {
    setHandledThread(linkedThread);
    const thread = pull.threads.find((t) => t.id === linkedThread);
    const target = thread ? locateThread(review, thread, { leftSide: comments.leftSide }) : null;
    setUnplacedThreadPath(thread && !target ? thread.path : null);
    if (target) reveal(target);
  }

  useEffect(() => {
    if (!scrollRequest) return;
    const { id, range } = scrollRequest;
    // Wait for the viewer to take the newly opened items before scrolling into them.
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => {
        const handle = viewer.current;
        if (!handle) return;
        if (!range) {
          handle.scrollTo({ type: "item", id, align: "start" });
          return;
        }
        handle.scrollTo({ type: "range", id, range, align: "center" });
        handle.setSelectedLines({ id, range });
      });
    });
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
    };
  }, [scrollRequest]);

  const controller: DiffListController = {
    head: files.data?.head ?? pull.headOid,
    viewed,
    currentUnit,
    comments,
    threadsByPath,
    draftsByPath,
    composer,
    setComposer,
    setViewed: (ids, value) => {
      setUnitsViewed(ids, value);
      const unit = ids.length === 1 ? review.unitById.get(ids[0]!) : undefined;
      if (unit)
        setFileOpen((m) =>
          m.has(unit.path) ? new Map([...m].filter(([p]) => p !== unit.path)) : m,
        );
    },
    toggleFileOpen: (path, open) => setFileOpen((m) => new Map(m).set(path, open)),
    toggleHunkOpen: (unitId, open) => setHunkOpen((m) => new Map(m).set(unitId, open)),
    setCurrent: setCurrentUnit,
    showLine: (unitId, side, line) => {
      const unit = review.unitById.get(unitId);
      if (!unit) return;
      reveal({
        path: unit.path,
        unitId,
        range: { start: line, end: line, side: toAnnotationSide(side) },
      });
    },
    focusUnit: (unitId) => {
      setCurrentUnit(unitId);
      setFocusMode(true);
    },
    selectScope: setScope,
  };

  const toggleCurrentViewed = useCallback(() => {
    if (!currentUnit) return;
    const value = !viewed[currentUnit];
    setUnitsViewed([currentUnit], value);
    if (value) {
      const next = nextUnit(
        review.unitOrder,
        currentUnit,
        1,
        { ...viewed, [currentUnit]: "now" },
        { wrap: true },
      );
      if (focusMode || next) goToUnit(next ?? currentUnit);
    }
  }, [currentUnit, viewed, review, focusMode, setUnitsViewed, goToUnit]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        isTyping(event.target)
      )
        return;
      if (document.querySelector("[role=dialog]")) return;
      const order = review.unitOrder;
      switch (event.key) {
        case "j":
          goToUnit(nextUnit(order, currentUnit, 1));
          break;
        case "k":
          goToUnit(nextUnit(order, currentUnit, -1));
          break;
        case "n":
          goToUnit(nextUnit(order, currentUnit, 1, viewed, { wrap: true }));
          break;
        case "p":
          goToUnit(nextUnit(order, currentUnit, -1, viewed, { wrap: true }));
          break;
        case "v":
          toggleCurrentViewed();
          break;
        case "o":
          if (currentUnit) {
            const entry = entries.find((e) => e.kind === "hunk" && e.unitId === currentUnit);
            if (entry?.kind === "hunk") controller.toggleHunkOpen(currentUnit, entry.collapsed);
          }
          break;
        case "f":
          setFocusMode(!focusMode);
          break;
        case "s":
          setDiffStyle(diffStyle === "split" ? "unified" : "split");
          break;
        case "t":
          setShowTree(showTree === "1" ? "0" : "1");
          break;
        case "Escape":
          if (composer) setComposer(null);
          else if (focusMode) setFocusMode(false);
          break;
        default:
          return;
      }
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // When leaving focus mode, keep the current hunk in view.
  const wasFocus = useRef(focusMode);
  useEffect(() => {
    if (wasFocus.current && !focusMode && currentUnit) goToUnit(currentUnit);
    wasFocus.current = focusMode;
  }, [focusMode, currentUnit, goToUnit]);

  const progress = totalProgress(review, viewed);
  const scopeCommits = scope.kind === "all" ? commits : commits.slice(scope.from, scope.to + 1);
  const scopeCommitsViewed = scopeCommits.every((c) => state.viewedCommits[c.oid]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <Button
          size="sm"
          variant="invisible"
          onClick={() => setShowTree(showTree === "1" ? "0" : "1")}
          title="Toggle file tree (t)"
        >
          {showTree === "1" ? <SidebarExpandIcon /> : <SidebarCollapseIcon />}
        </Button>
        <ScopeSelector
          scope={scope}
          commits={commits}
          viewedCommits={state.viewedCommits}
          onChange={setScope}
        />
        {scope.kind === "range" && (
          <Button
            size="sm"
            variant={scopeCommitsViewed ? "invisible" : "default"}
            onClick={() =>
              updateViewed.mutate(
                planCommits(
                  state,
                  scopeCommits.map((c) => c.oid),
                  !scopeCommitsViewed,
                ),
              )
            }
            title="Mark the commits in view as viewed"
          >
            <CheckIcon />
            {scopeCommitsViewed ? "Commits viewed" : "Mark commits as viewed"}
          </Button>
        )}
        <ProgressBar viewed={progress.viewedUnits} total={progress.totalUnits} />
        <span className="text-xs text-fg-muted">
          {progress.viewedUnits}/{progress.totalUnits} hunks · {progress.viewedFiles}/
          {progress.totalFiles} files viewed
        </span>
        {files.isFetching && (
          <span className="h-3 w-3 animate-spin rounded-full border-2 border-border border-t-accent" />
        )}
        <div className="flex-1" />
        {!comments.enabled && (
          <span
            className="text-xs text-attention"
            title="GitHub review comments are attached to the latest commit"
          >
            Comments are disabled for this range
          </span>
        )}
        <Button
          size="sm"
          onClick={() =>
            goToUnit(nextUnit(review.unitOrder, currentUnit, 1, viewed, { wrap: true }))
          }
          title="Next unviewed hunk (n)"
        >
          <ArrowDownIcon />
          Next unviewed
        </Button>
        <Button
          size="sm"
          onClick={() => setDiffStyle(diffStyle === "split" ? "unified" : "split")}
          title="Toggle split/unified (s)"
        >
          {diffStyle === "split" ? <ColumnsIcon /> : <RowsIcon />}
          {diffStyle === "split" ? "Split" : "Unified"}
        </Button>
        <Button
          size="sm"
          variant={focusMode ? "primary" : "default"}
          onClick={() => setFocusMode(!focusMode)}
          title="Focus mode (f)"
        >
          {focusMode ? <ScreenNormalIcon /> : <ScreenFullIcon />}
          Focus
        </Button>
      </div>
      {scope.kind === "range" && (
        <CommitInfoPanel
          commits={commits}
          from={scope.from}
          to={scope.to}
          repo={pr}
          onShowCommit={(index) => setScope({ kind: "range", from: index, to: index })}
        />
      )}
      {unplacedThreadPath && (
        <div className="flex shrink-0 items-center gap-2 border-b border-attention/40 bg-attention-subtle px-3 py-1 text-xs text-attention">
          <span>
            <span className="font-mono">{unplacedThreadPath}</span> is not part of the changes shown
            here, so the thread cannot be shown in place.
          </span>
          <button
            type="button"
            className="ml-auto"
            title="Dismiss"
            onClick={() => setUnplacedThreadPath(null)}
          >
            <XIcon size={12} />
          </button>
        </div>
      )}
      {files.data?.truncated && (
        <div className="shrink-0 border-b border-attention/40 bg-attention-subtle px-3 py-1 text-xs text-attention">
          Only some of the changed files in this range are shown because of GitHub API limits.
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        {showTree === "1" && review.files.length > 0 && (
          <aside className="w-80 shrink-0 border-r border-border">
            <FileTreePanel
              model={review}
              viewed={viewed}
              threadsByPath={threadsByPath}
              draftsByPath={draftsByPath}
              selectedPath={selectedPath}
              onSetViewed={(ids, value) => {
                setUnitsViewed(ids, value);
                // Let the marked files fold or unfold by their new state.
                const paths = new Set(ids.map((id) => review.unitById.get(id)?.path));
                setFileOpen((m) =>
                  [...m.keys()].some((p) => paths.has(p))
                    ? new Map([...m].filter(([p]) => !paths.has(p)))
                    : m,
                );
              }}
              onSelect={(path) => {
                setSelectedPath(path);
                const file = review.fileByPath.get(path);
                if (!file) return;
                if (focusMode) {
                  goToUnit(
                    nextUnit(
                      file.units.map((u) => u.id),
                      null,
                      1,
                      viewed,
                    ) ??
                      file.units[0]?.id ??
                      null,
                  );
                } else {
                  scrollToItem(fileItemId(path));
                }
              }}
            />
          </aside>
        )}
        <div className="min-w-0 flex-1">
          {files.isPending && <Spinner label="Loading changes…" />}
          {files.isError && <ErrorMessage error={files.error} />}
          {files.data && review.files.length === 0 && (
            <EmptyState title="No changes in this range" />
          )}
          {files.data && review.files.length > 0 && !focusMode && (
            <DiffList
              review={review}
              entries={entries}
              diffStyle={diffStyle}
              controller={controller}
              viewerRef={viewer}
            />
          )}
          {files.data && review.files.length > 0 && focusMode && (
            <FocusView
              review={review}
              currentUnit={currentUnit}
              viewed={viewed}
              diffStyle={diffStyle}
              controller={controller}
              viewerRef={viewer}
              onNavigate={goToUnit}
              onToggleViewed={toggleCurrentViewed}
            />
          )}
        </div>
      </div>
      <ShortcutHints />
    </div>
  );
}

function ProgressBar({ viewed, total }: { viewed: number; total: number }) {
  const ratio = total ? viewed / total : 0;
  return (
    <div
      className="h-1.5 w-32 overflow-hidden rounded-full bg-canvas-inset"
      title={`${Math.round(ratio * 100)}%`}
    >
      <div className="h-full bg-success transition-all" style={{ width: `${ratio * 100}%` }} />
    </div>
  );
}

function FocusView({
  review,
  currentUnit,
  viewed,
  diffStyle,
  controller,
  viewerRef,
  onNavigate,
  onToggleViewed,
}: {
  review: ReturnType<typeof buildReviewModel>;
  currentUnit: string | null;
  viewed: Record<string, string>;
  diffStyle: "split" | "unified";
  controller: DiffListController;
  viewerRef: Ref<CodeViewHandle<ReviewAnnotation, undefined>>;
  onNavigate: (unitId: string | null) => void;
  onToggleViewed: () => void;
}) {
  const unit = currentUnit ? review.unitById.get(currentUnit) : undefined;
  const file = unit ? review.fileByPath.get(unit.path) : undefined;
  const entries = useMemo<DiffListEntry[]>(() => {
    if (!unit || !file) return [];
    const header: DiffListEntry = {
      kind: "file",
      id: fileItemId(file.file.path),
      file: file.file,
      model: file,
      open: true,
    };
    if (unit.hunkIndex === null) return [header];
    return [
      header,
      {
        kind: "hunk",
        id: hunkItemId(unit.id),
        file: file.file,
        model: file,
        hunkIndex: unit.hunkIndex,
        unitId: unit.id,
        collapsed: false,
      },
    ];
  }, [unit, file]);

  if (!unit || !file) return <EmptyState title="No hunks" />;
  const position = review.unitOrder.indexOf(unit.id) + 1;
  const remaining = review.unitOrder.filter((id) => !viewed[id]).length;
  const isViewed = Boolean(viewed[unit.id]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-border-muted bg-canvas-subtle px-3 py-1.5 text-xs">
        <span className="font-semibold">
          {position} / {review.unitOrder.length}
        </span>
        <span className="text-fg-muted">{remaining} unviewed</span>
        <div className="flex-1" />
        <Button
          size="sm"
          onClick={() => onNavigate(nextUnit(review.unitOrder, unit.id, -1))}
          title="Previous hunk (k)"
        >
          <ArrowUpIcon /> Previous
        </Button>
        <Button
          size="sm"
          onClick={() => onNavigate(nextUnit(review.unitOrder, unit.id, 1))}
          title="Next hunk (j)"
        >
          <ArrowDownIcon /> Next
        </Button>
        <Button
          size="sm"
          variant={isViewed ? "default" : "primary"}
          onClick={onToggleViewed}
          title="Mark as viewed and go to the next unviewed hunk (v)"
        >
          <CheckIcon />
          {isViewed ? "Mark as unviewed" : "Mark viewed & next"}
        </Button>
      </div>
      {remaining === 0 && (
        <div className="shrink-0 bg-success-subtle px-3 py-1.5 text-xs text-success">
          All hunks viewed.
        </div>
      )}
      <div className="min-h-0 flex-1">
        <DiffList
          key={unit.id}
          review={review}
          entries={entries}
          diffStyle={diffStyle}
          controller={{ ...controller, focusUnit: undefined }}
          viewerRef={viewerRef}
        />
      </div>
    </div>
  );
}

function ShortcutHints() {
  const hints: Array<[string, string]> = [
    ["j / k", "next / previous hunk"],
    ["n / p", "next / previous unviewed"],
    ["v", "toggle viewed"],
    ["o", "expand / collapse"],
    ["f", "focus mode"],
    ["s", "split/unified"],
    ["t", "file tree"],
  ];
  return (
    <div className="flex shrink-0 flex-wrap gap-x-4 gap-y-1 border-t border-border bg-canvas-subtle px-3 py-1 text-[11px] text-fg-muted">
      {hints.map(([key, label]) => (
        <span key={key}>
          <Kbd>{key}</Kbd> {label}
        </span>
      ))}
      <span>Click + next to a line number to comment (drag for multiple lines)</span>
    </div>
  );
}
