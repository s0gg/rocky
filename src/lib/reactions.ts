// Emoji reactions: labels, and updating cached pull data when the viewer reacts.

import {
  REACTION_CONTENTS,
  type PullDetail,
  type ReactionContent,
  type ReactionGroup,
} from "../../shared/types.ts";

export const REACTION_EMOJI: Record<ReactionContent, string> = {
  THUMBS_UP: "👍",
  THUMBS_DOWN: "👎",
  LAUGH: "😄",
  HOORAY: "🎉",
  CONFUSED: "😕",
  HEART: "❤️",
  ROCKET: "🚀",
  EYES: "👀",
};

export const REACTION_NAMES: Record<ReactionContent, string> = {
  THUMBS_UP: "thumbs up",
  THUMBS_DOWN: "thumbs down",
  LAUGH: "laugh",
  HOORAY: "hooray",
  CONFUSED: "confused",
  HEART: "heart",
  ROCKET: "rocket",
  EYES: "eyes",
};

/** The groups after the viewer adds (`reacted`) or removes their `content` reaction. */
export function toggleReaction(
  groups: ReactionGroup[],
  content: ReactionContent,
  reacted: boolean,
): ReactionGroup[] {
  const existing = groups.find((g) => g.content === content);
  if (reacted) {
    if (existing?.viewerHasReacted) return groups;
    const added: ReactionGroup = existing
      ? { content, count: existing.count + 1, viewerHasReacted: true }
      : { content, count: 1, viewerHasReacted: true };
    return [...groups.filter((g) => g.content !== content), added].sort(
      (a, b) => REACTION_CONTENTS.indexOf(a.content) - REACTION_CONTENTS.indexOf(b.content),
    );
  }
  if (!existing?.viewerHasReacted) return groups;
  return existing.count > 1
    ? groups.map((g) =>
        g.content === content ? { content, count: g.count - 1, viewerHasReacted: false } : g,
      )
    : groups.filter((g) => g.content !== content);
}

/**
 * Applies `update` to the reactions of the subject with `subjectId` (the PR,
 * a timeline entry or a review comment). Unchanged parts keep their identity.
 */
export function updateReactions(
  pull: PullDetail,
  subjectId: string,
  update: (groups: ReactionGroup[]) => ReactionGroup[],
): PullDetail {
  if (pull.id === subjectId) return { ...pull, reactions: update(pull.reactions) };
  const entryIndex = pull.timeline.findIndex((e) => e.id === subjectId);
  if (entryIndex >= 0) {
    const timeline = [...pull.timeline];
    const entry = timeline[entryIndex]!;
    timeline[entryIndex] = { ...entry, reactions: update(entry.reactions) };
    return { ...pull, timeline };
  }
  const threadIndex = pull.threads.findIndex((t) => t.comments.some((c) => c.id === subjectId));
  if (threadIndex < 0) return pull;
  const threads = [...pull.threads];
  const thread = threads[threadIndex]!;
  threads[threadIndex] = {
    ...thread,
    comments: thread.comments.map((c) =>
      c.id === subjectId ? { ...c, reactions: update(c.reactions) } : c,
    ),
  };
  return { ...pull, threads };
}

/** The reactions of the subject with `subjectId`, or null when the PR has no such subject. */
export function findReactions(
  pull: PullDetail | undefined,
  subjectId: string,
): ReactionGroup[] | null {
  if (!pull) return null;
  if (pull.id === subjectId) return pull.reactions;
  const entry = pull.timeline.find((e) => e.id === subjectId);
  if (entry) return entry.reactions;
  for (const thread of pull.threads) {
    const comment = thread.comments.find((c) => c.id === subjectId);
    if (comment) return comment.reactions;
  }
  return null;
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** Tooltip text for one reaction; `logins` is null until the names are loaded. */
export function reactorsLabel(
  content: ReactionContent,
  count: number,
  logins: string[] | null,
): string {
  const what = `reacted with ${REACTION_NAMES[content]}`;
  if (!logins?.length) return `${count} ${count === 1 ? "person" : "people"} ${what}`;
  if (logins.length >= count) return `${joinNames(logins)} ${what}`;
  return `${logins.join(", ")} and ${count - logins.length} more ${what}`;
}

/** A short signature of reactions, for keys that must change when they do. */
export function reactionsKey(groups: ReactionGroup[]): string {
  return (
    groups.map((g) => `${g.content}${g.count}${g.viewerHasReacted ? "*" : ""}`).join("+") || "-"
  );
}
