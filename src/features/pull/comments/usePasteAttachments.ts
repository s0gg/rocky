import { useState, type ClipboardEvent, type RefObject } from "react";
import {
  IMAGE_TOO_LARGE,
  isAttachmentType,
  MAX_IMAGE_BYTES,
  UNSUPPORTED_ATTACHMENT,
} from "../../../../shared/attachments.ts";
import { pasteAttachment } from "../../../api/hooks.ts";
import type { PullRef } from "../../../api/http.ts";

let lastPlaceholder = 0;

function pastedImages({ clipboardData }: ClipboardEvent): File[] {
  // Spreadsheets and the like add a picture of the copied text; the text is what is wanted.
  if (clipboardData.getData("text/plain") && clipboardData.getData("text/html")) return [];
  return Array.from(clipboardData.files).filter((file) => file.type.startsWith("image/"));
}

function problemWith(images: File[]): string | null {
  if (!images.every((image) => isAttachmentType(image.type))) return UNSUPPORTED_ATTACHMENT;
  if (images.some((image) => image.size > MAX_IMAGE_BYTES)) return IMAGE_TOO_LARGE;
  return null;
}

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

/**
 * Lets images be pasted into a Markdown text field. Each is stored by the local
 * server while a placeholder marks its place in the text.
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

  const store = async (image: File, placeholder: string) => {
    setPending((n) => n + 1);
    try {
      const { path } = await pasteAttachment(pr, image);
      replace(placeholder, `![image](${path})`);
    } catch (reason) {
      replace(placeholder, "");
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setPending((n) => n - 1);
    }
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const images = pastedImages(event);
    if (images.length === 0) return;
    event.preventDefault();
    const problem = problemWith(images);
    setError(problem);
    if (problem) return;

    const placeholders = images.map(() => `![Saving image… ${++lastPlaceholder}]()`);
    const text = placeholders.join("\n");
    const field = event.currentTarget;
    const start = field.selectionStart;
    field.setRangeText(text, start, field.selectionEnd);
    field.setSelectionRange(start + text.length, start + text.length);
    const { value } = field;
    setValue(() => value);
    images.forEach((image, i) => void store(image, placeholders[i]!));
  };

  return { onPaste, isPending: pending > 0, error };
}
