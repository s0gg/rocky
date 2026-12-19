import { describe, expect, it } from "vite-plus/test";
import { REACTION_CONTENTS, type ReactionContent } from "../../shared/types.ts";
import {
  dashboardSearchQuery,
  mapCommit,
  mapPullDetail,
  mapPullSummary,
  mapRestFile,
  type GqlPullDetail,
  type GqlPullSummary,
} from "./mappers.ts";

const actor = {
  login: "alice",
  avatarUrl: "https://avatars/alice",
  url: "https://github.com/alice",
};

function gqlSummary(overrides: Partial<GqlPullSummary> = {}): GqlPullSummary {
  return {
    id: "PR_1",
    number: 42,
    title: "Add feature",
    url: "https://github.com/acme/app/pull/42",
    isDraft: false,
    state: "OPEN",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-02T00:00:00Z",
    additions: 10,
    deletions: 3,
    changedFiles: 2,
    headRefName: "feature",
    baseRefName: "main",
    headRefOid: "head111",
    reviewDecision: "REVIEW_REQUIRED",
    author: actor,
    repository: { name: "app", owner: { login: "acme" } },
    labels: { nodes: [{ name: "bug", color: "d73a4a" }] },
    comments: { totalCount: 2 },
    reviewThreads: {
      totalCount: 3,
      nodes: [
        { isResolved: false, comments: { totalCount: 2 } },
        { isResolved: true, comments: { totalCount: 1 } },
        { isResolved: false, comments: { totalCount: 1 } },
      ],
    },
    reviewRequests: {
      nodes: [
        { requestedReviewer: { __typename: "User", login: "bob" } },
        { requestedReviewer: { __typename: "Team", slug: "core" } },
        { requestedReviewer: null },
      ],
    },
    latestOpinionatedReviews: {
      nodes: [
        {
          author: actor,
          state: "APPROVED",
          submittedAt: "2026-01-02T00:00:00Z",
          commit: { oid: "c1" },
        },
      ],
    },
    viewerLatestReview: null,
    commits: { nodes: [{ commit: { oid: "head111", statusCheckRollup: { state: "SUCCESS" } } }] },
    ...overrides,
  };
}

describe("dashboardSearchQuery", () => {
  it("builds a search query per tab", () => {
    expect(dashboardSearchQuery("review-requested")).toBe(
      "is:pr is:open archived:false review-requested:@me sort:updated-desc",
    );
    expect(dashboardSearchQuery("reviewed")).toBe(
      "is:pr is:open archived:false reviewed-by:@me -author:@me sort:updated-desc",
    );
    expect(dashboardSearchQuery("authored")).toBe(
      "is:pr is:open archived:false author:@me sort:updated-desc",
    );
    expect(dashboardSearchQuery("involved")).toBe(
      "is:pr is:open archived:false involves:@me -author:@me sort:updated-desc",
    );
  });
});

describe("mapPullSummary", () => {
  it("maps the core fields", () => {
    const pull = mapPullSummary(gqlSummary());
    expect(pull).toMatchObject({
      id: "PR_1",
      number: 42,
      title: "Add feature",
      repo: { owner: "acme", name: "app" },
      author: actor,
      headOid: "head111",
      reviewDecision: "REVIEW_REQUIRED",
      labels: [{ name: "bug", color: "d73a4a" }],
      draftCount: 0,
    });
  });

  it("counts conversation and review comments, and unresolved threads", () => {
    const pull = mapPullSummary(gqlSummary());
    expect(pull.commentCount).toBe(2 + 2 + 1 + 1);
    expect(pull.threadCount).toBe(3);
    expect(pull.unresolvedThreadCount).toBe(2);
  });

  it("lists requested users and teams", () => {
    expect(mapPullSummary(gqlSummary()).reviewRequests).toEqual(["bob", "core"]);
  });

  it("maps reviews and checks", () => {
    const pull = mapPullSummary(
      gqlSummary({
        viewerLatestReview: {
          author: actor,
          state: "COMMENTED",
          submittedAt: "2026-01-01T00:00:00Z",
          commit: { oid: "old" },
        },
      }),
    );
    expect(pull.latestReviews).toEqual([
      { author: actor, state: "APPROVED", submittedAt: "2026-01-02T00:00:00Z", commitOid: "c1" },
    ]);
    expect(pull.viewerLatestReview).toMatchObject({ state: "COMMENTED", commitOid: "old" });
    expect(pull.checks?.state).toBe("SUCCESS");
  });

  it("handles a deleted author and missing checks", () => {
    const pull = mapPullSummary(gqlSummary({ author: null, commits: { nodes: [] } }));
    expect(pull.author).toBeNull();
    expect(pull.checks).toBeNull();
  });
});

describe("mapPullDetail", () => {
  it("merges conversation comments and reviews into a sorted timeline and maps threads", () => {
    const detail: GqlPullDetail = {
      ...gqlSummary(),
      body: "hello",
      bodyHTML: "<p>hello</p>",
      baseRefOid: "base000",
      mergeable: "MERGEABLE",
      comments: {
        totalCount: 1,
        nodes: [
          {
            id: "IC_1",
            author: actor,
            body: "c",
            bodyHTML: "<p>c</p>",
            createdAt: "2026-01-03T00:00:00Z",
            url: "u1",
          },
        ],
      },
      reviews: {
        nodes: [
          {
            id: "R_1",
            author: actor,
            body: "",
            bodyHTML: "",
            state: "COMMENTED",
            submittedAt: "2026-01-02T00:00:00Z",
            createdAt: "2026-01-01T12:00:00Z",
            url: "u2",
            commit: { oid: "c1" },
          },
          {
            id: "R_PENDING",
            author: actor,
            body: "",
            bodyHTML: "",
            state: "PENDING",
            submittedAt: null,
            createdAt: "2026-01-05T00:00:00Z",
            url: "u3",
            commit: null,
          },
        ],
      },
      reviewThreads: {
        totalCount: 1,
        nodes: [
          {
            id: "T_1",
            path: "src/a.ts",
            subjectType: "LINE",
            line: 10,
            startLine: null,
            originalLine: 9,
            originalStartLine: null,
            diffSide: "RIGHT",
            startDiffSide: null,
            isResolved: false,
            isOutdated: false,
            viewerCanResolve: true,
            viewerCanUnresolve: false,
            viewerCanReply: true,
            comments: {
              nodes: [
                {
                  id: "C_1",
                  databaseId: 5,
                  author: actor,
                  body: "nit",
                  bodyHTML: "<p>nit</p>",
                  createdAt: "2026-01-02T00:00:00Z",
                  url: "u4",
                  state: "SUBMITTED",
                },
              ],
            },
          },
        ],
      },
    };
    const pull = mapPullDetail(detail, "me");
    expect(pull.viewerLogin).toBe("me");
    expect(pull.baseOid).toBe("base000");
    expect(pull.timeline.map((e) => e.id)).toEqual(["R_1", "IC_1"]);
    expect(pull.timeline[0]).toMatchObject({
      kind: "review",
      state: "COMMENTED",
      createdAt: "2026-01-02T00:00:00Z",
    });
    expect(pull.threads).toHaveLength(1);
    expect(pull.threads[0]).toMatchObject({
      id: "T_1",
      path: "src/a.ts",
      line: 10,
      diffSide: "RIGHT",
    });
    expect(pull.threads[0]!.comments[0]).toMatchObject({
      id: "C_1",
      body: "nit",
      state: "SUBMITTED",
    });
  });
});

describe("mapPullDetail reactions", () => {
  const groups = (counts: Partial<Record<ReactionContent, [number, boolean]>>) =>
    REACTION_CONTENTS.map((content) => ({
      content,
      viewerHasReacted: counts[content]?.[1] ?? false,
      reactors: { totalCount: counts[content]?.[0] ?? 0 },
    }));
  const comment = {
    author: actor,
    body: "",
    bodyHTML: "",
    createdAt: "2026-01-01T00:00:00Z",
    url: "u",
  };

  it("keeps reactions someone left, in GitHub's order, on the PR and every comment", () => {
    const pull = mapPullDetail(
      {
        ...gqlSummary(),
        body: "",
        bodyHTML: "",
        baseRefOid: "b",
        mergeable: "MERGEABLE",
        viewerCanReact: true,
        reactionGroups: groups({ HEART: [2, true], THUMBS_UP: [1, false] }),
        comments: {
          totalCount: 1,
          nodes: [
            {
              ...comment,
              id: "IC_1",
              viewerCanReact: false,
              reactionGroups: groups({ EYES: [3, false] }),
            },
          ],
        },
        reviews: {
          nodes: [
            {
              ...comment,
              id: "R_1",
              state: "APPROVED",
              submittedAt: null,
              commit: null,
              viewerCanReact: true,
              reactionGroups: groups({ ROCKET: [1, true] }),
            },
          ],
        },
        reviewThreads: {
          totalCount: 1,
          nodes: [
            {
              id: "T_1",
              path: "a.ts",
              subjectType: "LINE",
              line: 1,
              startLine: null,
              originalLine: 1,
              originalStartLine: null,
              diffSide: "RIGHT",
              startDiffSide: null,
              isResolved: false,
              isOutdated: false,
              viewerCanResolve: false,
              viewerCanUnresolve: false,
              viewerCanReply: false,
              comments: {
                nodes: [
                  {
                    ...comment,
                    id: "C_1",
                    databaseId: 1,
                    state: "SUBMITTED",
                    viewerCanReact: true,
                    reactionGroups: groups({ LAUGH: [1, false], HOORAY: [4, true] }),
                  },
                ],
              },
            },
          ],
        },
      },
      "me",
    );
    expect(pull.viewerCanReact).toBe(true);
    expect(pull.reactions).toEqual([
      { content: "THUMBS_UP", count: 1, viewerHasReacted: false },
      { content: "HEART", count: 2, viewerHasReacted: true },
    ]);
    expect(pull.timeline.find((e) => e.id === "IC_1")).toMatchObject({
      viewerCanReact: false,
      reactions: [{ content: "EYES", count: 3, viewerHasReacted: false }],
    });
    expect(pull.timeline.find((e) => e.id === "R_1")).toMatchObject({
      viewerCanReact: true,
      reactions: [{ content: "ROCKET", count: 1, viewerHasReacted: true }],
    });
    expect(pull.threads[0]!.comments[0]).toMatchObject({
      viewerCanReact: true,
      reactions: [
        { content: "LAUGH", count: 1, viewerHasReacted: false },
        { content: "HOORAY", count: 4, viewerHasReacted: true },
      ],
    });
  });

  it("treats missing reaction fields as no reactions", () => {
    const pull = mapPullDetail(
      {
        ...gqlSummary(),
        body: "",
        bodyHTML: "",
        baseRefOid: "b",
        mergeable: "MERGEABLE",
        comments: { totalCount: 1, nodes: [{ ...comment, id: "IC_1" }] },
        reviews: { nodes: [] },
        reviewThreads: { totalCount: 0, nodes: [] },
      },
      "me",
    );
    expect(pull).toMatchObject({ reactions: [], viewerCanReact: false });
    expect(pull.timeline[0]).toMatchObject({ reactions: [], viewerCanReact: false });
  });
});

describe("mapCommit", () => {
  it("maps a commit node", () => {
    const commit = mapCommit({
      oid: "abc",
      messageHeadline: "Fix bug",
      messageBody: "details",
      authoredDate: "2026-01-01T00:00:00Z",
      committedDate: "2026-01-01T01:00:00Z",
      additions: 3,
      deletions: 1,
      changedFilesIfAvailable: 2,
      author: {
        name: "Alice",
        avatarUrl: "https://a",
        user: { login: "alice", avatarUrl: "https://b" },
      },
      parents: { nodes: [{ oid: "p1" }] },
      statusCheckRollup: null,
    });
    expect(commit).toEqual({
      oid: "abc",
      messageHeadline: "Fix bug",
      messageBody: "details",
      authoredDate: "2026-01-01T00:00:00Z",
      committedDate: "2026-01-01T01:00:00Z",
      author: { name: "Alice", login: "alice", avatarUrl: "https://b" },
      parents: ["p1"],
      checks: null,
      additions: 3,
      deletions: 1,
      changedFiles: 2,
    });
  });

  const withMessage = (messageHeadline: string, messageBody: string) =>
    mapCommit({
      oid: "abc",
      messageHeadline,
      messageBody,
      authoredDate: "2026-01-01T00:00:00Z",
      committedDate: "2026-01-01T00:00:00Z",
      additions: 0,
      deletions: 0,
      changedFilesIfAvailable: null,
      author: null,
      parents: { nodes: [] },
      statusCheckRollup: null,
    });

  it("rejoins a headline GitHub cut short and moved into the body", () => {
    const commit = withMessage(
      "Reveal the focused Quick Pick item when navigating up past a header (…",
      "…#353335)\n\n* Reveal the item\n* Keep the header",
    );
    expect(commit.messageHeadline).toBe(
      "Reveal the focused Quick Pick item when navigating up past a header (#353335)",
    );
    expect(commit.messageBody).toBe("* Reveal the item\n* Keep the header");
  });

  it("rejoins a cut headline when the body holds nothing else", () => {
    const commit = withMessage("A long subject that goes on and o…", "…n");
    expect(commit.messageHeadline).toBe("A long subject that goes on and on");
    expect(commit.messageBody).toBe("");
  });

  it("keeps a headline that merely ends with an ellipsis", () => {
    const commit = withMessage("Wait for it…", "Details");
    expect(commit.messageHeadline).toBe("Wait for it…");
    expect(commit.messageBody).toBe("Details");
  });
});

describe("mapRestFile", () => {
  it("maps a REST file entry", () => {
    expect(
      mapRestFile({
        filename: "b.ts",
        previous_filename: "a.ts",
        status: "renamed",
        additions: 1,
        deletions: 0,
        patch: "@@ -1 +1 @@",
        sha: "s1",
      }),
    ).toEqual({
      path: "b.ts",
      previousPath: "a.ts",
      status: "renamed",
      additions: 1,
      deletions: 0,
      patch: "@@ -1 +1 @@",
      blobSha: "s1",
    });
  });

  it("omits missing optional fields", () => {
    const file = mapRestFile({
      filename: "img.png",
      status: "added",
      additions: 0,
      deletions: 0,
      sha: null,
    });
    expect(file).toEqual({
      path: "img.png",
      status: "added",
      additions: 0,
      deletions: 0,
      blobSha: null,
    });
  });
});
