import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { attachmentKind, isLocalAttachmentPath } from "../../../../shared/attachments.ts";
import { useRenderMarkdown } from "../../../api/hooks.ts";
import type { PullRef } from "../../../api/http.ts";
import { Markdown } from "../../../components/Markdown.tsx";
import { Button, Kbd, Spinner } from "../../../components/ui.tsx";
import { cx } from "../../../lib/cx.ts";
import { usePasteAttachments } from "./usePasteAttachments.ts";

/**
 * GitHub shows a video whose address is a paragraph of its own as a player, but
 * renders the path of one that is only stored here as text.
 */
function withVideoPlayers(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const paragraph of doc.querySelectorAll("p")) {
    const path = paragraph.textContent.trim();
    if (paragraph.children.length > 0 || !isLocalAttachmentPath(path)) continue;
    if (attachmentKind(path) !== "video") continue;
    const video = doc.createElement("video");
    video.setAttribute("src", path);
    video.setAttribute("controls", "");
    video.setAttribute("muted", "");
    paragraph.replaceWith(video);
  }
  return doc.body.innerHTML;
}

/**
 * Markdown textarea with a GitHub-rendered preview. Saving stores a local draft,
 * which is sent to GitHub with the review; `onPost`, when given, offers to post
 * the text at once instead.
 */
export function Composer({
  pr,
  initialValue = "",
  placeholder = "Leave a comment (Markdown)",
  submitLabel = "Save draft",
  postLabel = "Add single comment",
  autoFocus = true,
  busy = false,
  posting = false,
  error,
  onSubmit,
  onPost,
  onCancel,
  suggestion,
}: {
  pr: PullRef;
  initialValue?: string;
  placeholder?: string;
  submitLabel?: string;
  postLabel?: string;
  autoFocus?: boolean;
  busy?: boolean;
  posting?: boolean;
  /** Why saving or posting failed. */
  error?: string | null;
  onSubmit: (body: string) => void;
  onPost?: (body: string) => void;
  onCancel?: () => void;
  /** Lines to prefill when inserting a ```suggestion block. */
  suggestion?: string;
}) {
  const [value, setValue] = useState(initialValue);
  const [tab, setTab] = useState<"write" | "preview">("write");
  const textarea = useRef<HTMLTextAreaElement>(null);
  const render = useRenderMarkdown(pr);
  const paste = usePasteAttachments({ pr, textarea, setValue });
  const canSubmit = value.trim() !== "" && !busy && !posting && !paste.isPending;

  useEffect(() => {
    if (autoFocus) textarea.current?.focus();
  }, [autoFocus]);

  const submit = () => {
    if (canSubmit) onSubmit(value);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    event.stopPropagation();
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      submit();
    } else if (event.key === "Escape" && onCancel) {
      event.preventDefault();
      onCancel();
    }
  };

  const insertSuggestion = () => {
    const block = `\`\`\`suggestion\n${suggestion ?? ""}\n\`\`\`\n`;
    setValue((v) => (v && !v.endsWith("\n") ? `${v}\n${block}` : `${v}${block}`));
    textarea.current?.focus();
  };

  return (
    <div className="rounded-md border border-border bg-canvas" onClick={(e) => e.stopPropagation()}>
      <div className="flex items-center gap-1 border-b border-border bg-canvas-subtle px-2 pt-1">
        {(["write", "preview"] as const).map((t) => (
          <button
            key={t}
            type="button"
            className={cx(
              "-mb-px rounded-t-md border px-3 py-1 text-xs",
              tab === t
                ? "border-border border-b-canvas bg-canvas font-medium"
                : "border-transparent text-fg-muted",
            )}
            onClick={() => {
              setTab(t);
              if (t === "preview" && value.trim()) render.mutate(value);
            }}
          >
            {t === "write" ? "Write" : "Preview"}
          </button>
        ))}
        <div className="flex-1" />
        {suggestion !== undefined && (
          <Button
            variant="invisible"
            size="sm"
            onClick={insertSuggestion}
            title="Insert a suggestion block"
          >
            ± Suggest
          </Button>
        )}
      </div>
      <div className="p-2">
        {tab === "write" ? (
          <textarea
            ref={textarea}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={paste.onPaste}
            onDragOver={paste.onDragOver}
            onDrop={paste.onDrop}
            placeholder={placeholder}
            rows={Math.min(14, Math.max(3, value.split("\n").length + 1))}
            className="w-full resize-y rounded border border-border bg-canvas p-2 font-sans text-sm focus:border-accent focus:outline-none"
          />
        ) : (
          <div className="min-h-16 p-2">
            {render.isPending ? (
              <Spinner />
            ) : render.isError ? (
              <span className="text-danger">{render.error.message}</span>
            ) : (
              <Markdown html={withVideoPlayers(render.data?.html ?? "")} />
            )}
          </div>
        )}
        {(paste.error ?? error) && (
          <p role="alert" className="mt-1 text-xs text-danger">
            {paste.error ?? error}
          </p>
        )}
        <div className="mt-2 flex items-center justify-end gap-2">
          <span className="mr-auto text-xs text-fg-muted">
            <Kbd>Ctrl</Kbd>+<Kbd>Enter</Kbd> to save · paste or drop images and videos
          </span>
          {onCancel && (
            <Button size="sm" onClick={onCancel}>
              Cancel
            </Button>
          )}
          {onPost && (
            <Button
              size="sm"
              disabled={!canSubmit}
              title="Post to GitHub now, instead of with the review"
              onClick={() => canSubmit && onPost(value)}
            >
              {posting ? "Posting…" : postLabel}
            </Button>
          )}
          <Button size="sm" variant="primary" disabled={!canSubmit} onClick={submit}>
            {submitLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
