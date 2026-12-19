import type {
  CommentDraft,
  ReplyDraft,
  ReviewEvent,
  SubmitFailure,
  SubmitReviewResponse,
  ThreadDraft,
} from "../../shared/types.ts";
import type { PullKey, ReviewStore } from "../store/reviewStore.ts";
import type { GitHubClient } from "./client.ts";
import {
  ADD_COMMENT_MUTATION,
  ADD_REVIEW_MUTATION,
  ADD_THREAD_MUTATION,
  ADD_THREAD_REPLY_MUTATION,
  PENDING_REVIEW_QUERY,
  SUBMIT_REVIEW_MUTATION,
} from "./queries.ts";

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

function threadInput(reviewId: string, draft: ThreadDraft) {
  const input: Record<string, unknown> = {
    pullRequestReviewId: reviewId,
    path: draft.path,
    body: draft.body,
    subjectType: draft.subjectType,
  };
  if (draft.subjectType === "LINE") {
    input.line = draft.line;
    input.side = draft.side;
    if (draft.startLine !== undefined && draft.startLine !== draft.line) {
      input.startLine = draft.startLine;
      input.startSide = draft.startSide ?? draft.side;
    }
  }
  return input;
}

/**
 * Publishes the locally stored drafts of a PR as one GitHub review.
 *
 * Line comments and replies are attached to the viewer's pending review (created
 * if needed) one by one; each attached draft is removed from the local store at
 * once, so a retry after a failure never posts a draft twice. The review is only
 * submitted when every draft was attached. Conversation comments are posted after
 * a successful submit.
 */
export async function submitReview({
  client,
  store,
  pr,
  event,
  body,
}: {
  client: GitHubClient;
  store: ReviewStore;
  pr: PullKey;
  event: ReviewEvent;
  body: string;
}): Promise<SubmitReviewResponse> {
  const state = await store.get(pr);
  const reviewDrafts = state.drafts.filter(
    (d): d is ThreadDraft | ReplyDraft => d.kind !== "comment",
  );
  const commentDrafts = state.drafts.filter((d): d is CommentDraft => d.kind === "comment");
  const needsReview = reviewDrafts.length > 0 || event !== "COMMENT" || body.trim() !== "";

  if (!needsReview && commentDrafts.length === 0) {
    return {
      ok: false,
      submittedDraftIds: [],
      reviewUrl: null,
      failures: [{ draftId: null, message: "Nothing to submit." }],
    };
  }

  const submitted: string[] = [];
  const failures: SubmitFailure[] = [];
  let reviewUrl: string | null = null;

  const pending = await client.graphql<{
    repository: {
      pullRequest: { id: string; headRefOid: string; reviews: { nodes: Array<{ id: string }> } };
    };
  }>(PENDING_REVIEW_QUERY, { owner: pr.owner, name: pr.repo, number: pr.number });
  const pull = pending.repository.pullRequest;

  if (needsReview) {
    let reviewId = pull.reviews.nodes[0]?.id;
    if (!reviewId) {
      const created = await client.graphql<{
        addPullRequestReview: { pullRequestReview: { id: string } };
      }>(ADD_REVIEW_MUTATION, { input: { pullRequestId: pull.id, commitOID: pull.headRefOid } });
      reviewId = created.addPullRequestReview.pullRequestReview.id;
    }

    for (const draft of reviewDrafts) {
      try {
        if (draft.kind === "thread") {
          await client.graphql(ADD_THREAD_MUTATION, { input: threadInput(reviewId, draft) });
        } else {
          await client.graphql(ADD_THREAD_REPLY_MUTATION, {
            input: {
              pullRequestReviewId: reviewId,
              pullRequestReviewThreadId: draft.threadId,
              body: draft.body,
            },
          });
        }
        await store.removeDrafts(pr, [draft.id]);
        submitted.push(draft.id);
      } catch (error) {
        failures.push({ draftId: draft.id, message: message(error) });
      }
    }
    if (failures.length > 0)
      return { ok: false, submittedDraftIds: submitted, reviewUrl, failures };

    try {
      const result = await client.graphql<{
        submitPullRequestReview: { pullRequestReview: { url: string } };
      }>(SUBMIT_REVIEW_MUTATION, { input: { pullRequestReviewId: reviewId, event, body } });
      reviewUrl = result.submitPullRequestReview.pullRequestReview.url;
      await store.setReviewBody(pr, "");
    } catch (error) {
      failures.push({ draftId: null, message: message(error) });
      return { ok: false, submittedDraftIds: submitted, reviewUrl, failures };
    }
  }

  for (const draft of commentDrafts) {
    try {
      await client.graphql(ADD_COMMENT_MUTATION, {
        input: { subjectId: pull.id, body: draft.body },
      });
      await store.removeDrafts(pr, [draft.id]);
      submitted.push(draft.id);
    } catch (error) {
      failures.push({ draftId: draft.id, message: message(error) });
    }
  }

  return { ok: failures.length === 0, submittedDraftIds: submitted, reviewUrl, failures };
}
