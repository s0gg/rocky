import { describe, expect, it } from "vite-plus/test";
import type { PullDetail, ReactionGroup, ReviewComment } from "../../shared/types.ts";
import {
  findReactions,
  reactionsKey,
  reactorsLabel,
  toggleReaction,
  updateReactions,
} from "./reactions.ts";

const heart = (count: number, viewerHasReacted = false): ReactionGroup => ({
  content: "HEART",
  count,
  viewerHasReacted,
});

describe("toggleReaction", () => {
  it("adds the viewer to an existing reaction", () => {
    expect(toggleReaction([heart(2)], "HEART", true)).toEqual([heart(3, true)]);
  });

  it("adds a new reaction in GitHub's order", () => {
    const groups: ReactionGroup[] = [
      { content: "THUMBS_UP", count: 1, viewerHasReacted: false },
      { content: "EYES", count: 1, viewerHasReacted: false },
    ];
    expect(toggleReaction(groups, "HEART", true).map((g) => g.content)).toEqual([
      "THUMBS_UP",
      "HEART",
      "EYES",
    ]);
    expect(toggleReaction(groups, "HEART", true)[1]).toEqual(heart(1, true));
  });

  it("removes the viewer, dropping reactions nobody is left on", () => {
    expect(toggleReaction([heart(3, true)], "HEART", false)).toEqual([heart(2)]);
    expect(toggleReaction([heart(1, true)], "HEART", false)).toEqual([]);
  });

  it("leaves groups alone when the viewer's state already matches", () => {
    const groups = [heart(2, true)];
    expect(toggleReaction(groups, "HEART", true)).toEqual(groups);
    expect(toggleReaction([heart(2)], "HEART", false)).toEqual([heart(2)]);
    expect(toggleReaction([], "HEART", false)).toEqual([]);
  });
});

describe("updateReactions", () => {
  const reviewComment = (id: string): ReviewComment => ({
    id,
    databaseId: null,
    author: null,
    body: "",
    bodyHTML: "",
    createdAt: "",
    url: "",
    state: "SUBMITTED",
    reactions: [],
    viewerCanReact: true,
  });
  const thread = { id: "T_1", comments: [reviewComment("C_1"), reviewComment("C_2")] };
  const otherThread = { id: "T_2", comments: [reviewComment("C_3")] };
  const pull = {
    id: "PR_1",
    reactions: [],
    timeline: [
      { kind: "comment", id: "IC_1", reactions: [] },
      { kind: "review", id: "R_1", reactions: [] },
    ],
    threads: [thread, otherThread],
  } as unknown as PullDetail;
  const add = (groups: ReactionGroup[]) => toggleReaction(groups, "HEART", true);

  it("updates the PR description", () => {
    expect(updateReactions(pull, "PR_1", add).reactions).toEqual([heart(1, true)]);
  });

  it("updates a conversation comment or review", () => {
    const next = updateReactions(pull, "R_1", add);
    expect(next.timeline[1]!.reactions).toEqual([heart(1, true)]);
    expect(next.timeline[0]).toBe(pull.timeline[0]);
  });

  it("updates a review comment, keeping other threads untouched", () => {
    const next = updateReactions(pull, "C_2", add);
    expect(next.threads[0]!.comments[1]!.reactions).toEqual([heart(1, true)]);
    expect(next.threads[0]!.comments[0]).toBe(thread.comments[0]);
    expect(next.threads[1]).toBe(otherThread);
  });

  it("returns the same object when the subject is unknown", () => {
    expect(updateReactions(pull, "nope", add)).toBe(pull);
  });

  it("finds the reactions of any subject", () => {
    const next = updateReactions(updateReactions(pull, "C_3", add), "IC_1", add);
    expect(findReactions(next, "C_3")).toEqual([heart(1, true)]);
    expect(findReactions(next, "IC_1")).toEqual([heart(1, true)]);
    expect(findReactions(next, "PR_1")).toEqual([]);
    expect(findReactions(next, "nope")).toBeNull();
    expect(findReactions(undefined, "PR_1")).toBeNull();
  });
});

describe("reactorsLabel", () => {
  it("counts people until the names are known", () => {
    expect(reactorsLabel("THUMBS_UP", 1, null)).toBe("1 person reacted with thumbs up");
    expect(reactorsLabel("THUMBS_UP", 3, null)).toBe("3 people reacted with thumbs up");
  });

  it("names everyone, or the first few and how many more", () => {
    expect(reactorsLabel("HEART", 1, ["alice"])).toBe("alice reacted with heart");
    expect(reactorsLabel("HEART", 2, ["alice", "bob"])).toBe("alice and bob reacted with heart");
    expect(reactorsLabel("HEART", 3, ["alice", "bob", "carol"])).toBe(
      "alice, bob and carol reacted with heart",
    );
    expect(reactorsLabel("ROCKET", 25, ["alice", "bob"])).toBe(
      "alice, bob and 23 more reacted with rocket",
    );
  });
});

describe("reactionsKey", () => {
  it("changes whenever a count or the viewer's reaction changes", () => {
    const base = reactionsKey([heart(2)]);
    expect(reactionsKey([heart(2)])).toBe(base);
    expect(reactionsKey([heart(3)])).not.toBe(base);
    expect(reactionsKey([heart(2, true)])).not.toBe(base);
    expect(reactionsKey([])).not.toBe(base);
  });
});
