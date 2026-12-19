import { useEffect, useId, useRef, type CSSProperties, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { fileProgress, type FileModel } from "../../../lib/reviewModel.ts";

type AnchorRect = { top: number; right: number; bottom: number; left: number; width: number };

const MENU_WIDTH = 240;
const MENU_HEIGHT = 110;

/**
 * Where the menu goes: under the row's menu button (right-aligned to it), or at
 * the pointer for a right-click, flipped above when it would leave the window.
 */
function menuPosition(anchor: AnchorRect): CSSProperties {
  const style: CSSProperties = { position: "fixed", zIndex: 50, width: MENU_WIDTH };
  if (anchor.bottom + 4 + MENU_HEIGHT > window.innerHeight) {
    style.bottom = window.innerHeight - anchor.top + 4;
  } else {
    style.top = anchor.bottom + 4;
  }
  if (anchor.width === 0) {
    style.left = Math.max(8, Math.min(anchor.left, window.innerWidth - MENU_WIDTH - 8));
  } else {
    style.left = Math.max(8, anchor.right - MENU_WIDTH);
  }
  return style;
}

/**
 * Menu for a row of the sidebar tree: marks a folder (every file inside it) or
 * a file as viewed or not viewed. Rendered at the end of the page so the tree's
 * scroll area cannot clip it; the marker attribute tells the tree that clicks
 * in it are not outside clicks.
 */
export function TreeRowMenu({
  item,
  anchorRect,
  files,
  viewed,
  onSetViewed,
  close,
}: {
  item: { kind: "directory" | "file"; path: string; name: string };
  anchorRect: AnchorRect;
  /** The file, or every file inside the folder. */
  files: readonly FileModel[];
  viewed: Record<string, string>;
  onSetViewed: (unitIds: string[], value: boolean) => void;
  close: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const summaryId = useId();

  useEffect(() => {
    menu.current?.querySelector<HTMLElement>("[role='menuitem']")?.focus();
  }, []);

  const unitIds = files.flatMap((f) => f.units.map((u) => u.id));
  const viewedUnits = unitIds.filter((id) => viewed[id]).length;
  const folder = item.kind === "directory";
  const noun = folder ? "folder" : "file";

  let summary: string;
  if (folder) {
    const complete = files.filter((f) => fileProgress(f, viewed).complete).length;
    summary = `${complete} of ${files.length} files viewed`;
  } else if (unitIds.length > 1) {
    summary = `${viewedUnits} of ${unitIds.length} hunks viewed`;
  } else {
    summary = viewedUnits > 0 ? "Viewed" : "Not viewed";
  }

  const actions = [
    viewedUnits < unitIds.length && { label: `Mark ${noun} as viewed`, value: true },
    viewedUnits > 0 && { label: `Mark ${noun} as not viewed`, value: false },
  ].filter((a) => a !== false);

  const onKeyDown = (event: KeyboardEvent) => {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>("[role='menuitem']") ?? [])];
    const index = items.indexOf(document.activeElement as HTMLElement);
    let next: number | null = null;
    if (event.key === "ArrowDown") next = (index + 1) % items.length;
    if (event.key === "ArrowUp") next = (index - 1 + items.length) % items.length;
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = items.length - 1;
    if (next === null) return;
    event.preventDefault();
    items[next]?.focus();
  };

  return createPortal(
    <div data-file-tree-context-menu-root="true" style={menuPosition(anchorRect)}>
      <div
        ref={menu}
        role="menu"
        aria-label={item.path}
        aria-describedby={summaryId}
        onKeyDown={onKeyDown}
        className="rounded-md border border-border bg-canvas py-1 text-xs shadow-lg"
      >
        <div role="presentation" className="mb-1 border-b border-border-muted px-3 pt-1 pb-1.5">
          <div className="truncate font-mono text-fg" title={item.path}>
            {item.name}
          </div>
          <div id={summaryId} className="text-fg-muted">
            {summary}
          </div>
        </div>
        {actions.map((action) => (
          <button
            key={action.label}
            type="button"
            role="menuitem"
            className="block w-full px-3 py-1.5 text-left hover:bg-accent-subtle focus:bg-accent-subtle focus:outline-none"
            onClick={() => {
              onSetViewed(unitIds, action.value);
              close();
            }}
          >
            {action.label}
          </button>
        ))}
      </div>
    </div>,
    document.body,
  );
}
