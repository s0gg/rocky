import { SmileyIcon } from "@primer/octicons-react";
import { Popover, Tooltip } from "radix-ui";
import { useState } from "react";
import { REACTION_CONTENTS, type Reactable } from "../../../../shared/types.ts";
import { useReact, useReactors } from "../../../api/hooks.ts";
import { cx } from "../../../lib/cx.ts";
import { REACTION_EMOJI, REACTION_NAMES, reactorsLabel } from "../../../lib/reactions.ts";
import { usePullContext } from "../PullContext.tsx";

function ReactionError({ error }: { error: Error | null }) {
  return (
    <span className="text-xs text-danger">
      Couldn't update the reaction: {error?.message ?? "unknown error"}
    </span>
  );
}

/** The reactions people left, as GitHub shows them under a comment. Click one to toggle yours. */
export function ReactionList({ subject }: { subject: Reactable }) {
  const { pr } = usePullContext();
  const react = useReact(pr, subject.id);
  // Names cost a request, so they are only fetched once someone looks.
  const [looked, setLooked] = useState(false);
  const reactors = useReactors(subject.id, looked);
  if (subject.reactions.length === 0 && !react.isError) return null;

  return (
    <Tooltip.Provider delayDuration={300}>
      <div
        className="mt-2 flex flex-wrap items-center gap-1"
        onPointerEnter={() => setLooked(true)}
        onFocus={() => setLooked(true)}
      >
        {subject.reactions.map((group) => {
          const logins =
            reactors.data?.groups.find((g) => g.content === group.content)?.logins ?? null;
          return (
            <Tooltip.Root key={group.content}>
              <Tooltip.Trigger asChild>
                <button
                  type="button"
                  aria-pressed={group.viewerHasReacted}
                  aria-disabled={!subject.viewerCanReact}
                  aria-label={`${REACTION_NAMES[group.content]} (${group.count})`}
                  onClick={() => {
                    if (subject.viewerCanReact) react.toggle(group.content);
                  }}
                  className={cx(
                    "inline-flex h-6 items-center gap-1 rounded-full border px-2 text-xs",
                    group.viewerHasReacted
                      ? "border-accent bg-accent-subtle text-accent"
                      : "border-border bg-canvas-subtle text-fg-muted",
                    subject.viewerCanReact ? "hover:border-accent" : "cursor-default",
                  )}
                >
                  <span>{REACTION_EMOJI[group.content]}</span>
                  <span>{group.count}</span>
                </button>
              </Tooltip.Trigger>
              <Tooltip.Portal>
                <Tooltip.Content
                  side="top"
                  sideOffset={4}
                  className="z-50 max-w-xs rounded-md bg-fg px-2 py-1 text-xs text-canvas shadow"
                >
                  {reactorsLabel(group.content, group.count, logins)}
                </Tooltip.Content>
              </Tooltip.Portal>
            </Tooltip.Root>
          );
        })}
        {react.isError && <ReactionError error={react.error} />}
      </div>
    </Tooltip.Provider>
  );
}

/** A smiley button that opens the eight reactions; picking one toggles yours. */
export function ReactionPicker({ subject }: { subject: Reactable }) {
  const { pr } = usePullContext();
  const react = useReact(pr, subject.id);
  const [open, setOpen] = useState(false);
  if (!subject.viewerCanReact) return null;
  const mine = new Set(subject.reactions.filter((g) => g.viewerHasReacted).map((g) => g.content));

  return (
    <span className="inline-flex items-center gap-2">
      {react.isError && <ReactionError error={react.error} />}
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
          <button
            type="button"
            aria-label="Add reaction"
            title="Add reaction"
            className="inline-flex h-5 w-5 items-center justify-center rounded text-fg-muted hover:bg-canvas-inset hover:text-accent"
          >
            <SmileyIcon size={14} />
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            side="top"
            align="end"
            sideOffset={4}
            className="z-50 flex gap-0.5 rounded-md border border-border bg-canvas p-1 shadow-lg"
          >
            {REACTION_CONTENTS.map((content) => (
              <button
                key={content}
                type="button"
                aria-label={REACTION_NAMES[content]}
                aria-pressed={mine.has(content)}
                title={REACTION_NAMES[content]}
                onClick={() => {
                  react.toggle(content);
                  setOpen(false);
                }}
                className={cx(
                  "h-8 w-8 rounded-md text-base hover:bg-canvas-inset",
                  mine.has(content) && "bg-accent-subtle",
                )}
              >
                {REACTION_EMOJI[content]}
              </button>
            ))}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </span>
  );
}
