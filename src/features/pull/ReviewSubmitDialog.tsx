import { XIcon } from "@primer/octicons-react";
import { Dialog } from "radix-ui";
import { useEffect, useRef, useState } from "react";
import type { Draft, ReviewEvent, SubmitReviewResponse } from "../../../shared/types.ts";
import { useSetReviewBody, useSubmitReview } from "../../api/hooks.ts";
import { Button } from "../../components/ui.tsx";
import { cx } from "../../lib/cx.ts";
import { commentLocation } from "../../lib/format.ts";
import { DraftCard } from "./comments/DraftCard.tsx";
import { usePasteAttachments } from "./comments/usePasteAttachments.ts";
import { EMPTY_STATE, usePullContext } from "./PullContext.tsx";

const EVENTS: Array<{ value: ReviewEvent; label: string; help: string }> = [
  {
    value: "COMMENT",
    label: "Comment",
    help: "Submit general feedback without explicit approval.",
  },
  {
    value: "APPROVE",
    label: "Approve",
    help: "Submit feedback and approve merging these changes.",
  },
  {
    value: "REQUEST_CHANGES",
    label: "Request changes",
    help: "Submit feedback that must be addressed before merging.",
  },
];

export function ReviewSubmitDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  // The body is mounted only while open, so its form state starts fresh each time.
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      {open && <SubmitDialogBody />}
    </Dialog.Root>
  );
}

function SubmitDialogBody() {
  const { pr, pull, state = EMPTY_STATE } = usePullContext();
  const [body, setBody] = useState(state.reviewBody);
  const [event, setEvent] = useState<ReviewEvent>("COMMENT");
  const [result, setResult] = useState<SubmitReviewResponse | null>(null);
  const saveBody = useSetReviewBody(pr);
  const submit = useSubmitReview(pr);
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const isAuthor = pull.author?.login === pull.viewerLogin;

  const pendingBody = useRef<string | null>(null);
  const { mutate: saveBodyNow } = saveBody;

  // Flush an unsaved summary when the dialog closes.
  useEffect(
    () => () => {
      clearTimeout(saveTimer.current);
      if (pendingBody.current !== null) saveBodyNow(pendingBody.current);
    },
    [saveBodyNow],
  );

  const onBodyChange = (value: string) => {
    setBody(value);
    latestBody.current = value;
    pendingBody.current = value;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      pendingBody.current = null;
      saveBodyNow(value);
    }, 500);
  };

  const summary = useRef<HTMLTextAreaElement>(null);
  const latestBody = useRef(body);
  const paste = usePasteAttachments({
    pr,
    textarea: summary,
    setValue: (update) => onBodyChange(update(latestBody.current)),
  });

  const threadById = new Map(pull.threads.map((t) => [t.id, t]));
  const describe = (draft: Draft): string => {
    if (draft.kind === "thread") return commentLocation(draft);
    if (draft.kind === "reply") {
      const thread = threadById.get(draft.threadId);
      return thread
        ? `Reply → ${commentLocation({ ...thread, line: thread.line ?? thread.originalLine, side: thread.diffSide })}`
        : "Reply";
    }
    return "Conversation comment";
  };

  const groups: Array<{ title: string; drafts: Draft[] }> = [
    { title: "Line and file comments", drafts: state.drafts.filter((d) => d.kind === "thread") },
    { title: "Replies", drafts: state.drafts.filter((d) => d.kind === "reply") },
    { title: "Conversation comments", drafts: state.drafts.filter((d) => d.kind === "comment") },
  ];

  const onSubmit = () => {
    clearTimeout(saveTimer.current);
    pendingBody.current = null;
    submit.mutate({ event, body }, { onSuccess: (response) => setResult(response) });
  };

  return (
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40" />
      <Dialog.Content className="fixed top-1/2 left-1/2 z-50 flex max-h-[90vh] w-[min(760px,95vw)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-lg border border-border bg-canvas shadow-2xl">
        <div className="flex items-center border-b border-border px-4 py-3">
          <Dialog.Title className="font-semibold">Submit review</Dialog.Title>
          <Dialog.Description className="ml-3 text-xs text-fg-muted">
            Posts {state.drafts.length} {state.drafts.length === 1 ? "draft" : "drafts"} to GitHub
            at once
          </Dialog.Description>
          <div className="flex-1" />
          <Dialog.Close asChild>
            <Button variant="invisible" size="sm" title="Close">
              <XIcon />
            </Button>
          </Dialog.Close>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-auto p-4">
          {groups.map(
            (group) =>
              group.drafts.length > 0 && (
                <section key={group.title}>
                  <h3 className="mb-2 text-xs font-semibold text-fg-muted">
                    {group.title} ({group.drafts.length})
                  </h3>
                  <div className="space-y-2">
                    {group.drafts.map((draft) => (
                      <div key={draft.id}>
                        <DraftCard draft={draft} context={describe(draft)} />
                        {result?.failures.find((f) => f.draftId === draft.id) && (
                          <p className="mt-1 text-xs text-danger">
                            Failed: {result.failures.find((f) => f.draftId === draft.id)?.message}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              ),
          )}
          {state.drafts.length === 0 && <p className="text-sm text-fg-muted">No drafts.</p>}
          <section>
            <h3 className="mb-2 text-xs font-semibold text-fg-muted">Summary</h3>
            <textarea
              ref={summary}
              value={body}
              onChange={(e) => onBodyChange(e.target.value)}
              rows={4}
              placeholder="Leave a comment on the whole review (optional)"
              className="w-full rounded-md border border-border bg-canvas p-2 text-sm focus:border-accent focus:outline-none"
              onKeyDown={(e) => e.stopPropagation()}
              onPaste={paste.onPaste}
              onDragOver={paste.onDragOver}
              onDrop={paste.onDrop}
            />
            {paste.error && (
              <p role="alert" className="mt-1 text-xs text-danger">
                {paste.error}
              </p>
            )}
          </section>
          <section className="space-y-1">
            {EVENTS.map((option) => {
              const disabled = isAuthor && option.value !== "COMMENT";
              return (
                <label
                  key={option.value}
                  className={cx(
                    "flex items-start gap-2 text-sm",
                    disabled ? "opacity-50" : "cursor-pointer",
                  )}
                >
                  <input
                    type="radio"
                    name="review-event"
                    className="mt-1"
                    checked={event === option.value}
                    disabled={disabled}
                    onChange={() => setEvent(option.value)}
                  />
                  <span>
                    <span className="font-medium">{option.label}</span>
                    <span className="block text-xs text-fg-muted">{option.help}</span>
                  </span>
                </label>
              );
            })}
          </section>
          {result && (
            <div
              className={cx(
                "rounded-md border p-3 text-sm",
                result.ok
                  ? "border-success/40 bg-success-subtle"
                  : "border-danger/40 bg-danger-subtle",
              )}
            >
              {result.ok ? (
                <>
                  Review submitted.
                  {result.reviewUrl && (
                    <a
                      href={result.reviewUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="ml-2 text-accent underline"
                      data-no-preview
                    >
                      View on GitHub
                    </a>
                  )}
                </>
              ) : (
                <>
                  <p className="font-medium text-danger">The review could not be submitted.</p>
                  {result.submittedDraftIds.length > 0 && (
                    <p className="text-xs">
                      {result.submittedDraftIds.length} already added to your pending review on
                      GitHub. Fix the rest and submit again.
                    </p>
                  )}
                  {result.failures
                    .filter((f) => f.draftId === null)
                    .map((f, i) => (
                      <p key={i} className="text-xs text-danger">
                        {f.message}
                      </p>
                    ))}
                </>
              )}
            </div>
          )}
          {submit.isError && <p className="text-sm text-danger">{submit.error.message}</p>}
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-border px-4 py-3">
          <Dialog.Close asChild>
            <Button>Close</Button>
          </Dialog.Close>
          <Button
            variant="primary"
            onClick={onSubmit}
            disabled={submit.isPending || paste.isPending}
          >
            {submit.isPending ? "Submitting…" : "Submit review"}
          </Button>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  );
}
