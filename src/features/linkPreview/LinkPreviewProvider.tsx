import { ArrowLeftIcon, LinkExternalIcon, XIcon } from "@primer/octicons-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../../components/ui.tsx";
import { PreviewContent } from "./PreviewContent.tsx";

interface PreviewState {
  stack: string[];
  x: number;
  y: number;
}

const PANEL_WIDTH = 640;
const PANEL_HEIGHT = 520;

function previewableHref(anchor: HTMLAnchorElement): string | null {
  if (anchor.closest("[data-no-preview]")) return null;
  let url: URL;
  try {
    url = new URL(anchor.href, location.href);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.origin === location.origin) return null;
  return url.toString();
}

/**
 * Intercepts plain left clicks on external links and shows a preview popup in
 * place instead of navigating. Modified clicks (Ctrl/Cmd/Shift/middle) keep the
 * browser's default behavior. Listens in the capture phase, so components that
 * stop click propagation (threads, drafts, composers) still get previews.
 */
export function LinkPreviewProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<PreviewState | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = event
        .composedPath()
        .find(
          (node): node is HTMLAnchorElement =>
            node instanceof HTMLAnchorElement && node.hasAttribute("href"),
        );
      if (!anchor) return;
      const href = previewableHref(anchor);
      if (!href) return;
      event.preventDefault();
      const insidePanel = panelRef.current?.contains(anchor) ?? false;
      setState((current) =>
        insidePanel && current
          ? { ...current, stack: [...current.stack, href] }
          : { stack: [href], x: event.clientX, y: event.clientY },
      );
    };
    document.addEventListener("click", onClick, { capture: true });
    return () => document.removeEventListener("click", onClick, { capture: true });
  }, []);

  const close = useCallback(() => setState(null), []);

  useEffect(() => {
    if (!state) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    const onPointer = (event: PointerEvent) => {
      if (panelRef.current && !event.composedPath().includes(panelRef.current)) close();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [state, close]);

  return (
    <>
      {children}
      {state && (
        <PreviewPanel
          ref={panelRef}
          state={state}
          onBack={() => setState({ ...state, stack: state.stack.slice(0, -1) })}
          onClose={close}
        />
      )}
    </>
  );
}

function PreviewPanel({
  ref,
  state,
  onBack,
  onClose,
}: {
  ref: React.RefObject<HTMLDivElement | null>;
  state: PreviewState;
  onBack: () => void;
  onClose: () => void;
}) {
  const url = state.stack.at(-1)!;
  const width = Math.min(PANEL_WIDTH, window.innerWidth - 16);
  const height = Math.min(PANEL_HEIGHT, window.innerHeight - 16);
  const left = Math.max(8, Math.min(state.x - 24, window.innerWidth - width - 8));
  const below = state.y + 16;
  const top = below + height <= window.innerHeight - 8 ? below : Math.max(8, state.y - height - 12);
  const position = { left, top };

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="Link preview"
      className="fixed z-[60] flex flex-col overflow-hidden rounded-lg border border-border bg-canvas shadow-2xl"
      style={{
        left: position.left,
        top: position.top,
        width: `min(${PANEL_WIDTH}px, calc(100vw - 16px))`,
        height: `min(${PANEL_HEIGHT}px, calc(100vh - 16px))`,
      }}
    >
      <div className="flex items-center gap-1 border-b border-border bg-canvas-subtle px-2 py-1">
        {state.stack.length > 1 && (
          <Button variant="invisible" size="sm" onClick={onBack} title="Back">
            <ArrowLeftIcon />
          </Button>
        )}
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-fg-muted" title={url}>
          {url}
        </span>
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          data-no-preview
          className="inline-flex h-7 items-center gap-1 rounded px-2 text-xs text-fg-muted hover:bg-canvas-inset hover:text-fg"
          title="Open in new tab"
        >
          <LinkExternalIcon size={14} />
        </a>
        <Button variant="invisible" size="sm" onClick={onClose} title="Close (Esc)">
          <XIcon />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <PreviewContent key={url} url={url} onNavigate={onClose} />
      </div>
    </div>
  );
}
