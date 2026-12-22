import type { ComponentProps } from "react";
import type { DraftInput } from "../../../../shared/types.ts";
import { useAddDraft, usePostComment } from "../../../api/hooks.ts";
import { Composer } from "./Composer.tsx";

type Passed = Omit<
  ComponentProps<typeof Composer>,
  "onSubmit" | "onPost" | "busy" | "posting" | "error"
>;

/**
 * A composer for a new comment, reply or comment on the diff, which is either
 * saved as a draft for the review or posted to GitHub at once.
 */
export function CommentComposer({
  toInput,
  onDone,
  ...props
}: Passed & {
  /** What to save or post for the text written. */
  toInput: (body: string) => DraftInput;
  /** Called once the text was saved or posted. */
  onDone: () => void;
}) {
  const addDraft = useAddDraft(props.pr);
  const post = usePostComment(props.pr);
  return (
    <Composer
      {...props}
      busy={addDraft.isPending}
      posting={post.isPending}
      error={post.error?.message ?? addDraft.error?.message}
      onSubmit={(body) => addDraft.mutate(toInput(body), { onSuccess: onDone })}
      onPost={(body) => post.mutate(toInput(body), { onSuccess: onDone })}
    />
  );
}
