import type { GitStatusEntry } from "@pierre/trees";
import { FileTree, useFileTree } from "@pierre/trees/react";
import { useEffect, useLayoutEffect, useRef } from "react";
import type { FileStatus, ReviewThread, ThreadDraft } from "../../../../shared/types.ts";
import { Checkbox } from "../../../components/ui.tsx";
import { filesUnder, treePathOps, treePaths } from "../../../lib/fileTreePaths.ts";
import {
  TREE_CSS,
  TREE_SPRITE_SHEET,
  directoryRowStatus,
  fileRowStatus,
  type FileRowStatus,
} from "../../../lib/fileTreeStatus.ts";
import { compareTreeEntries, fileProgress, type ReviewModel } from "../../../lib/reviewModel.ts";
import { useStoredState } from "../../../lib/useStoredState.ts";
import { TreeRowMenu } from "./TreeRowMenu.tsx";

const GIT_STATUS: Partial<Record<FileStatus, GitStatusEntry["status"]>> = {
  added: "added",
  copied: "added",
  removed: "deleted",
  modified: "modified",
  changed: "modified",
  renamed: "renamed",
};

const LABELS = {
  searchPlaceholder: "Filter files…",
  searchAriaLabel: "Filter files",
  gitStatusTitles: { added: "Added", deleted: "Deleted", modified: "Modified", renamed: "Renamed" },
  containsGitStatusTitle: "Contains changes",
} as const;

const ICONS = { set: "complete", colored: true, spriteSheet: TREE_SPRITE_SHEET } as const;

const NO_STATUS: FileRowStatus = { decoration: null, attributes: {} };

/** Row menus open from a button on the hovered or focused row, or a right-click. */
const COMPOSITION = { contextMenu: { triggerMode: "both" } } as const;

function gitStatus(model: ReviewModel): GitStatusEntry[] {
  return model.files.flatMap(({ file }) => {
    const status = GIT_STATUS[file.status];
    return status ? [{ path: file.path, status }] : [];
  });
}

/**
 * Sidebar tree of changed files. Each file row shows its comments (threads and
 * drafts, highlighted while any thread is unresolved) and how much of it has
 * been viewed ("2/5", or ✓ when complete, with the row dimmed); a folder gets a
 * ✓ once every file inside is viewed. These win over the name when the row is
 * too narrow. A row's menu marks the file or the whole folder as viewed, and
 * viewed files can be hidden from the tree.
 */
export function FileTreePanel({
  model,
  viewed,
  threadsByPath,
  draftsByPath,
  selectedPath,
  onSelect,
  onSetViewed,
}: {
  model: ReviewModel;
  viewed: Record<string, string>;
  threadsByPath: Map<string, ReviewThread[]>;
  draftsByPath: Map<string, ThreadDraft[]>;
  selectedPath: string | null;
  onSelect: (path: string) => void;
  onSetViewed: (unitIds: string[], value: boolean) => void;
}) {
  const latest = useRef({ model, viewed, threadsByPath, draftsByPath, onSelect });
  useLayoutEffect(() => {
    latest.current = { model, viewed, threadsByPath, draftsByPath, onSelect };
  });
  const [hideViewed, setHideViewed] = useStoredState<"1" | "0">("rocky.tree.hideViewed", "0", [
    "1",
    "0",
  ]);
  const paths = treePaths(model, viewed, hideViewed === "1");
  const hiddenCount = model.files.length - paths.length;

  const statusOf = (kind: "directory" | "file", path: string): FileRowStatus => {
    const current = latest.current;
    if (kind === "directory") {
      return directoryRowStatus(
        filesUnder(current.model, path).map((f) => fileProgress(f, current.viewed)),
      );
    }
    const file = current.model.fileByPath.get(path);
    if (!file) return NO_STATUS;
    return fileRowStatus({
      progress: fileProgress(file, current.viewed),
      threads: current.threadsByPath.get(path) ?? [],
      drafts: current.draftsByPath.get(path)?.length ?? 0,
    });
  };

  const { model: tree } = useFileTree({
    paths,
    initialExpansion: "open",
    flattenEmptyDirectories: true,
    density: "compact",
    search: true,
    labels: LABELS,
    icons: ICONS,
    unsafeCSS: TREE_CSS,
    gitStatus: gitStatus(model),
    sort: compareTreeEntries,
    composition: COMPOSITION,
    onSelectionChange: (selected) => {
      const path = selected.at(-1);
      if (path && latest.current.model.fileByPath.has(path)) latest.current.onSelect(path);
    },
    renderRowDecoration: ({ item }) => statusOf(item.kind, item.path).decoration,
    getRowAttributes: (row) => ({
      ...statusOf(row.kind, row.path).attributes,
      // Shown on hover when the name is cut short (see installOverflowTitles).
      "data-full-text": row.path.replace(/\/$/, ""),
    }),
  });

  // Follow the file list (a new diff scope, or files hidden or shown) by
  // editing the tree in place, which keeps the folders the reader collapsed.
  const pathKey = paths.join("\n");
  const shownPaths = useRef(paths);
  useEffect(() => {
    const next = pathKey ? pathKey.split("\n") : [];
    const ops = treePathOps(shownPaths.current, next);
    shownPaths.current = next;
    if (ops.length > 0) tree.batch(ops);
  }, [pathKey, tree]);

  // Re-render rows so decorations pick up the latest viewed and comment state
  // (setLabels always re-renders; setGitStatus skips unchanged input).
  useEffect(() => {
    tree.setGitStatus(gitStatus(model));
    tree.setLabels(LABELS);
  }, [tree, model, viewed, threadsByPath, draftsByPath]);

  useEffect(() => {
    if (selectedPath && tree.getItem(selectedPath)) tree.scrollToPath(selectedPath);
  }, [tree, selectedPath]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-border-muted px-3 py-1.5">
        <Checkbox
          checked={hideViewed === "1"}
          onChange={(checked) => setHideViewed(checked ? "1" : "0")}
          title="Leave fully viewed files out of the tree"
          label={<span className="text-fg-muted">Hide viewed files</span>}
        />
        {hideViewed === "1" && hiddenCount > 0 && (
          <span className="ml-auto text-xs text-fg-muted">{hiddenCount} hidden</span>
        )}
      </div>
      {hideViewed === "1" && paths.length === 0 && (
        <p className="shrink-0 px-3 py-2 text-xs text-fg-muted">Every file has been viewed.</p>
      )}
      <FileTree
        model={tree}
        className="min-h-0 flex-1"
        renderContextMenu={(item, context) => (
          <TreeRowMenu
            item={item}
            anchorRect={context.anchorRect}
            files={filesUnder(model, item.path)}
            viewed={viewed}
            onSetViewed={onSetViewed}
            close={() => context.close()}
          />
        )}
      />
    </div>
  );
}
