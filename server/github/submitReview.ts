import { findLocalAttachments } from "../../shared/attachments.ts";
import type {
  CommentDraft,
  Draft,
  ReplyDraft,
  ReviewEvent,
  SubmitFailure,
  SubmitReviewResponse,
  ThreadDraft,
} from "../../shared/types.ts";
import type { AttachmentStore } from "../store/attachmentStore.ts";
import type { PullKey, ReviewStore } from "../store/reviewStore.ts";
import type { GitHubClient } from "./client.ts";
import { publishAttachments } from "./attachments.ts";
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

interface Submission {
  client: GitHubClient;
  store: ReviewStore;
  pr: PullKey;
  event: ReviewEvent;
  body: string;
}

/**
 * Publishes the locally stored drafts of a PR as one GitHub review.
 *
 * The images and videos added to them are uploaded first; when one fails, nothing is posted.
 */
export async function submitReview({
  attachments,
  ...submission
}: Submission & { attachments: AttachmentStore }): Promise<SubmitReviewResponse> {
  const { client, store, pr, body } = submission;
  const { drafts } = await store.get(pr);
  const texts = [{ id: null, body }, ...drafts];
  const uploads = await publishAttachments({
    client,
    attachments,
    pr,
    texts: texts.map((t) => t.body),
  });

  const failures = texts.flatMap((text): SubmitFailure[] => {
    const message = uploads.errorIn(text.body);
    return message ? [{ draftId: text.id, message }] : [];
  });
  if (failures.length > 0) return { ok: false, submittedDraftIds: [], reviewUrl: null, failures };

  const response = await postReview({
    ...submission,
    body: uploads.resolve(body),
    drafts: drafts.map((draft) => ({ ...draft, body: uploads.resolve(draft.body) })),
  });

  // An attachment is only kept for as long as something unposted refers to it.
  const left = await store.get(pr);
  const unposted = [left.reviewBody, response.ok ? "" : body, ...left.drafts.map((d) => d.body)];
  const needed = new Set(attachmentNames(unposted));
  await attachments.remove(
    pr,
    attachmentNames(texts.map((t) => t.body)).filter((name) => !needed.has(name)),
  );
  return response;
}

const attachmentNames = (texts: string[]) =>
  findLocalAttachments(texts.join("\n")).map((attachment) => attachment.name);

/**
 * Line comments and replies are attached to the viewer's pending review (created
 * if needed) one by one; each attached draft is removed from the local store at
 * once, so a retry after a failure never posts a draft twice. The review is only
 * submitted when every draft was attached. Conversation comments are posted after
 * a successful submit.
 */
async function postReview({
  client,
  store,
  pr,
  event,
  body,
  drafts,
}: Submission & { drafts: Draft[] }): Promise<SubmitReviewResponse> {
  const reviewDrafts = drafts.filter((d): d is ThreadDraft | ReplyDraft => d.kind !== "comment");
  const commentDrafts = drafts.filter((d): d is CommentDraft => d.kind === "comment");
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
