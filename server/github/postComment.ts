import type { DraftInput, ThreadDraft } from "../../shared/types.ts";
import type { AttachmentStore } from "../store/attachmentStore.ts";
import type { PullKey, ReviewStore } from "../store/reviewStore.ts";
import { publishAttachments, removePostedAttachments } from "./attachments.ts";
import type { GitHubClient } from "./client.ts";
import { THREAD_FIRST_COMMENT_QUERY } from "./queries.ts";

export type PostCommentResult = { ok: true; url: string } | { ok: false; message: string };

/** The REST fields of a comment on the diff (GitHub's "Add single comment"). */
function diffComment(thread: Omit<ThreadDraft, "id" | "createdAt" | "updatedAt">, body: string) {
  const fields: Record<string, unknown> = {
    body,
    commit_id: thread.commitOid,
    path: thread.path,
  };
  if (thread.subjectType === "FILE") return { ...fields, subject_type: "file" };
  fields.line = thread.line;
  fields.side = thread.side;
  if (thread.startLine !== undefined && thread.startLine !== thread.line) {
    fields.start_line = thread.startLine;
    fields.start_side = thread.startSide ?? thread.side;
  }
  return { ...fields, subject_type: "line" };
}

async function firstCommentId(client: GitHubClient, threadId: string): Promise<number | null> {
  const data = await client.graphql<{
    node: { comments?: { nodes: Array<{ databaseId: number | null }> } } | null;
  }>(THREAD_FIRST_COMMENT_QUERY, { id: threadId });
  return data.node?.comments?.nodes[0]?.databaseId ?? null;
}

/**
 * Posts a comment, a reply or a comment on the diff to GitHub at once, outside
 * any review. Uses the REST API, whose endpoints for this publish the comment
 * straight away. The images and videos in it are uploaded first; when one
 * fails, nothing is posted.
 */
export async function postComment({
  client,
  store,
  attachments,
  pr,
  input,
}: {
  client: GitHubClient;
  store: ReviewStore;
  attachments: AttachmentStore;
  pr: PullKey;
  input: DraftInput;
}): Promise<PostCommentResult> {
  const uploads = await publishAttachments({ client, attachments, pr, texts: [input.body] });
  const problem = uploads.errorIn(input.body);
  if (problem) return { ok: false, message: problem };
  const body = uploads.resolve(input.body);

  const repo = `/repos/${pr.owner}/${pr.repo}`;
  let path: string;
  let fields: Record<string, unknown> = { body };
  if (input.kind === "comment") {
    path = `${repo}/issues/${pr.number}/comments`;
  } else if (input.kind === "reply") {
    const id = await firstCommentId(client, input.threadId);
    if (id === null) return { ok: false, message: "The thread to reply to was not found." };
    path = `${repo}/pulls/${pr.number}/comments/${id}/replies`;
  } else {
    path = `${repo}/pulls/${pr.number}/comments`;
    fields = diffComment(input, body);
  }
  const comment = await client.rest<{ html_url: string }>(path, { method: "POST", body: fields });

  const { drafts, reviewBody } = await store.get(pr);
  await removePostedAttachments({
    attachments,
    pr,
    posted: [input.body],
    unposted: [reviewBody, ...drafts.map((draft) => draft.body)],
  });
  return { ok: true, url: comment.html_url };
}
