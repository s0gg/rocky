import { useState, type ClipboardEvent, type DragEvent, type RefObject } from "react";
import { attachmentKind, attachmentProblem } from "../../../../shared/attachments.ts";
import { pasteAttachment } from "../../../api/hooks.ts";
import type { PullRef } from "../../../api/http.ts";

let lastPlaceholder = 0;

const isMedia = (file: File) => file.type.startsWith("image/") || file.type.startsWith("video/");

function pastedFiles({ clipboardData }: ClipboardEvent): File[] {
  // Spreadsheets and the like add a picture of the copied text; the text is what is wanted.
  if (clipboardData.getData("text/plain") && clipboardData.getData("text/html")) return [];
  return Array.from(clipboardData.files).filter(isMedia);
}

const problemWith = (files: File[]): string | null =>
  files.map(attachmentProblem).find((problem) => problem !== null) ?? null;

/** Replaces part of the text without moving the cursor away from the text around it. */
function replaceRange(textarea: HTMLTextAreaElement, start: number, end: number, text: string) {
  const { selectionStart, selectionEnd } = textarea;
  const moved = (position: number) => {
    if (position <= start) return position;
    return start + text.length + Math.max(0, position - end);
  };
  textarea.setRangeText(text, start, end);
  textarea.setSelectionRange(moved(selectionStart), moved(selectionEnd));
}

/** The newlines that make `text` a paragraph of its own between `before` and `after`. */
function asParagraph(before: string, text: string, after: string): string {
  const newlines = (count: number) => "\n".repeat(Math.max(0, 2 - count));
  const leading = before ? newlines(/\n*$/.exec(before)![0].length) : "";
  const trailing = after ? newlines(/^\n*/.exec(after)![0].length) : "";
  return `${leading}${text}${trailing}`;
}

/**
 * Lets images and videos be pasted or dropped into a Markdown text field. Each is
 * stored by the local server while a placeholder marks its place in the text.
 *
 * GitHub shows a video as a player only when its address is a paragraph of its
 * own, so videos are put on their own, between blank lines.
 */
export function usePasteAttachments({
  pr,
  textarea,
  setValue,
}: {
  pr: PullRef;
  textarea: RefObject<HTMLTextAreaElement | null>;
  setValue: (update: (value: string) => string) => void;
}) {
  const [pending, setPending] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const replace = (placeholder: string, text: string) => {
    // Change the field itself first: when React sets its value, the cursor jumps to the end.
    const field = textarea.current;
    const start = field?.value.indexOf(placeholder) ?? -1;
    if (field && start >= 0) replaceRange(field, start, start + placeholder.length, text);
    setValue((value) => value.replace(placeholder, () => text));
  };

  const store = async (file: File, placeholder: string) => {
    setPending((n) => n + 1);
    try {
      const { path } = await pasteAttachment(pr, file);
      replace(placeholder, attachmentKind(file.type) === "video" ? path : `![image](${path})`);
    } catch (reason) {
      replace(placeholder, "");
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setPending((n) => n - 1);
    }
  };

  /** Adds files at the cursor. */
  const add = (field: HTMLTextAreaElement, files: File[]) => {
    const problem = problemWith(files);
    setError(problem);
    if (problem) return;

    const placeholders = files.map(
      (file) => `![Saving ${attachmentKind(file.type)}… ${++lastPlaceholder}]()`,
    );
    const { selectionStart: start, selectionEnd: end, value } = field;
    const hasVideo = files.some((file) => attachmentKind(file.type) === "video");
    const text = hasVideo
      ? asParagraph(value.slice(0, start), placeholders.join("\n\n"), value.slice(end))
      : placeholders.join("\n");
    field.setRangeText(text, start, end);
    // After a video, the cursor goes to the end of its line rather than past the blank line.
    const cursor = start + text.trimEnd().length;
    field.setSelectionRange(cursor, cursor);
    const changed = field.value;
    setValue(() => changed);
    files.forEach((file, i) => void store(file, placeholders[i]!));
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = pastedFiles(event);
    if (files.length === 0) return;
    event.preventDefault();
    add(event.currentTarget, files);
  };

  // Without this, a dropped file would be opened in place of the app.
  const onDragOver = (event: DragEvent<HTMLTextAreaElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };

  const onDrop = (event: DragEvent<HTMLTextAreaElement>) => {
    const files = Array.from(event.dataTransfer.files);
    if (files.length === 0) return;
    event.preventDefault();
    add(event.currentTarget, files);
  };

  return { onPaste, onDragOver, onDrop, isPending: pending > 0, error };
}
