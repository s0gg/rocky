import { NoteIcon, PencilIcon, TrashIcon } from "@primer/octicons-react";
import { useState, type ReactNode } from "react";
import { attachmentKind, isLocalAttachmentPath } from "../../../../shared/attachments.ts";
import type { Draft } from "../../../../shared/types.ts";
import { useDeleteDraft, useUpdateDraft } from "../../../api/hooks.ts";
import { Button } from "../../../components/ui.tsx";
import { usePullContext } from "../PullContext.tsx";
import { Composer } from "./Composer.tsx";

// An image's Markdown, or a line with nothing but a path on it (how a video is added).
const ATTACHMENT = /!\[([^\]]*)\]\(([^)\s]+)\)|^[ \t]*(\/api\/\S+)[ \t]*$/gm;

/** The draft as written, except that added images and videos are shown instead of their Markdown. */
function withAttachments(body: string): ReactNode[] {
  const pieces: ReactNode[] = [];
  let end = 0;
  for (const match of body.matchAll(ATTACHMENT)) {
    const [markdown, alt, imagePath, linePath] = match;
    const path = imagePath ?? linePath!;
    const kind = isLocalAttachmentPath(path) ? attachmentKind(path) : null;
    const className = "my-1 block max-h-64 max-w-full rounded border border-border";
    const shown =
      imagePath && kind === "image" ? (
        <img key={match.index} src={path} alt={alt} className={className} />
      ) : linePath && kind === "video" ? (
        <video key={match.index} src={path} controls muted className={className} />
      ) : null;
    if (!shown) continue;
    pieces.push(body.slice(end, match.index), shown);
    end = match.index + markdown.length;
    // A player is a line of its own; the line break after it would add an empty line.
    if (linePath && body[end] === "\n") end += 1;
  }
  return [...pieces, body.slice(end)];
}

export function DraftCard({ draft, context }: { draft: Draft; context?: string }) {
  const { pr } = usePullContext();
  const [editing, setEditing] = useState(false);
  const update = useUpdateDraft(pr);
  const remove = useDeleteDraft(pr);

  if (editing) {
    return (
      <Composer
        pr={pr}
        initialValue={draft.body}
        submitLabel="Update"
        busy={update.isPending}
        onCancel={() => setEditing(false)}
        onSubmit={(body) =>
          update.mutate({ id: draft.id, body }, { onSuccess: () => setEditing(false) })
        }
      />
    );
  }

  return (
    <div
      className="rounded-md border border-dashed border-accent/60 bg-accent-subtle/60 p-2"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="mb-1 flex items-center gap-2 text-xs text-fg-muted">
        <span className="inline-flex items-center gap-1 rounded-full bg-accent px-2 text-white">
          <NoteIcon size={12} />
          Draft
        </span>
        {context && <span className="truncate font-mono">{context}</span>}
        <div className="flex-1" />
        <Button variant="invisible" size="sm" onClick={() => setEditing(true)} title="Edit">
          <PencilIcon size={14} />
        </Button>
        <Button
          variant="invisible"
          size="sm"
          onClick={() => {
            if (confirm("Delete this draft?")) remove.mutate(draft.id);
          }}
          title="Delete"
        >
          <TrashIcon size={14} />
        </Button>
      </div>
      <div className="text-sm whitespace-pre-wrap">{withAttachments(draft.body)}</div>
    </div>
  );
}
