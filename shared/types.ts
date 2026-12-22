// Types shared between the local server and the browser client.

export interface Actor {
  login: string;
  avatarUrl: string;
  url?: string;
}

export interface Label {
  name: string;
  color: string;
}

export interface RepoRef {
  owner: string;
  name: string;
}

export type CheckBucket = "success" | "failure" | "pending" | "skipped" | "neutral";

export interface CheckRunSummary {
  name: string;
  /** Normalized bucket used for coloring. */
  bucket: CheckBucket;
  /** Raw conclusion/state reported by GitHub. */
  rawState: string;
  url: string | null;
  workflow: string | null;
}

export interface ChecksSummary {
  /** Rolled-up state from GitHub (SUCCESS, FAILURE, PENDING, ...). */
  state: string | null;
  total: number;
  counts: Record<CheckBucket, number>;
  runs: CheckRunSummary[];
}

export type ReviewDecision = "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null;

export type DashboardTab = "review-requested" | "reviewed" | "authored" | "involved";

export const DASHBOARD_TABS: readonly DashboardTab[] = [
  "review-requested",
  "reviewed",
  "authored",
  "involved",
];

export interface ReviewSummary {
  author: Actor | null;
  state: string;
  submittedAt: string | null;
  commitOid: string | null;
}

export interface PullSummary {
  id: string;
  number: number;
  title: string;
  url: string;
  repo: RepoRef;
  author: Actor | null;
  isDraft: boolean;
  state: "OPEN" | "CLOSED" | "MERGED";
  createdAt: string;
  updatedAt: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  headRefName: string;
  baseRefName: string;
  headOid: string;
  reviewDecision: ReviewDecision;
  labels: Label[];
  /** Conversation comments + review thread comments. */
  commentCount: number;
  threadCount: number;
  unresolvedThreadCount: number;
  checks: ChecksSummary | null;
  /** Logins of requested users and slugs of requested teams. */
  reviewRequests: string[];
  latestReviews: ReviewSummary[];
  viewerLatestReview: ReviewSummary | null;
  /** Number of local drafts not yet submitted (filled in by the local server). */
  draftCount: number;
}

export interface DashboardResponse {
  tab: DashboardTab;
  total: number;
  pulls: PullSummary[];
}

export type ReactionContent =
  | "THUMBS_UP"
  | "THUMBS_DOWN"
  | "LAUGH"
  | "HOORAY"
  | "CONFUSED"
  | "HEART"
  | "ROCKET"
  | "EYES";

/** Every reaction GitHub offers, in the order GitHub shows them. */
export const REACTION_CONTENTS: readonly ReactionContent[] = [
  "THUMBS_UP",
  "THUMBS_DOWN",
  "LAUGH",
  "HOORAY",
  "CONFUSED",
  "HEART",
  "ROCKET",
  "EYES",
];

/** One emoji left on something, and how many people left it. */
export interface ReactionGroup {
  content: ReactionContent;
  count: number;
  viewerHasReacted: boolean;
}

/** Something people can react to: the PR, a conversation comment, a review or a review comment. */
export interface Reactable {
  /** Node id used to add or remove reactions. */
  id: string;
  /** Reactions with at least one person, in GitHub's order. */
  reactions: ReactionGroup[];
  viewerCanReact: boolean;
}

export interface ReactRequest {
  content: ReactionContent;
  /** True to add the viewer's reaction, false to remove it. */
  reacted: boolean;
}

export interface ReactResponse {
  reactions: ReactionGroup[];
}

/** Who reacted to one subject, for each reaction (logins capped per reaction). */
export interface ReactorsResponse {
  groups: Array<{ content: ReactionContent; count: number; logins: string[] }>;
}

export interface ReviewComment extends Reactable {
  id: string;
  databaseId: number | null;
  author: Actor | null;
  body: string;
  bodyHTML: string;
  createdAt: string;
  url: string;
  /** PENDING comments belong to the viewer's pending review on GitHub. */
  state: string;
}

export type DiffSide = "LEFT" | "RIGHT";

export interface ReviewThread {
  id: string;
  path: string;
  subjectType: "LINE" | "FILE";
  line: number | null;
  startLine: number | null;
  originalLine: number | null;
  originalStartLine: number | null;
  diffSide: DiffSide;
  startDiffSide: DiffSide | null;
  isResolved: boolean;
  isOutdated: boolean;
  viewerCanResolve: boolean;
  viewerCanUnresolve: boolean;
  viewerCanReply: boolean;
  comments: ReviewComment[];
}

export type TimelineEntry =
  | (Reactable & {
      kind: "comment";
      id: string;
      author: Actor | null;
      bodyHTML: string;
      body: string;
      createdAt: string;
      url: string;
    })
  | (Reactable & {
      kind: "review";
      id: string;
      author: Actor | null;
      bodyHTML: string;
      body: string;
      state: string;
      createdAt: string;
      url: string;
      commitOid: string | null;
    });

export interface PullDetail extends PullSummary {
  /** Reactions to the PR description. */
  reactions: ReactionGroup[];
  viewerCanReact: boolean;
  bodyHTML: string;
  body: string;
  baseOid: string;
  mergeable: string;
  viewerLogin: string;
  timeline: TimelineEntry[];
  threads: ReviewThread[];
}

export interface CommitInfo {
  oid: string;
  messageHeadline: string;
  messageBody: string;
  authoredDate: string;
  committedDate: string;
  author: { name: string; login: string | null; avatarUrl: string | null };
  parents: string[];
  checks: ChecksSummary | null;
  additions: number;
  deletions: number;
  changedFiles: number;
}

export type FileStatus =
  | "added"
  | "removed"
  | "modified"
  | "renamed"
  | "copied"
  | "changed"
  | "unchanged";

export interface ChangedFile {
  path: string;
  previousPath?: string;
  status: FileStatus;
  additions: number;
  deletions: number;
  /** Unified diff hunks as returned by GitHub; absent for binary or very large files. */
  patch?: string;
  /** True when GitHub omitted the patch and Rocky computed it from the file contents. */
  patchComputed?: boolean;
  /** Blob sha of the new file (GitHub's `sha` field). */
  blobSha: string | null;
}

export interface FilesResponse {
  /** Commit the diff starts from (exclusive). */
  base: string;
  /** Commit the diff ends at (inclusive). */
  head: string;
  files: ChangedFile[];
  /** True when GitHub capped the file list. */
  truncated: boolean;
}

/** Map from file path to the oids (in PR order) of PR commits that touched it. */
export interface FileCommitsResponse {
  files: Record<string, string[]>;
}

// ---- Local review state ----------------------------------------------------

interface DraftBase {
  id: string;
  body: string;
  createdAt: string;
  updatedAt: string;
}

export interface ThreadDraft extends DraftBase {
  kind: "thread";
  path: string;
  subjectType: "LINE" | "FILE";
  line?: number;
  side?: DiffSide;
  startLine?: number;
  startSide?: DiffSide;
  /** Head commit the line numbers refer to. */
  commitOid: string;
}

export interface ReplyDraft extends DraftBase {
  kind: "reply";
  threadId: string;
}

export interface CommentDraft extends DraftBase {
  kind: "comment";
}

export type Draft = ThreadDraft | ReplyDraft | CommentDraft;

/** Fields a client sends when creating a draft (id and timestamps are assigned by the server). */
export type DraftInput =
  | Omit<ThreadDraft, "id" | "createdAt" | "updatedAt">
  | Omit<ReplyDraft, "id" | "createdAt" | "updatedAt">
  | Omit<CommentDraft, "id" | "createdAt" | "updatedAt">;

export interface ReviewState {
  /** Review-unit id (hunk or whole file) -> ISO time it was marked viewed. */
  viewedUnits: Record<string, string>;
  /** Commit oid -> ISO time it was marked viewed. */
  viewedCommits: Record<string, string>;
  /**
   * Commit oid -> ISO time it was last marked not viewed. Hunks marked viewed
   * before then, in a view that includes the commit, no longer count.
   */
  unviewedCommits: Record<string, string>;
  /**
   * The change a commit made to a file (see `changeKey`) -> its own mark, which
   * takes the place of the commit's. Links viewed commits and viewed files.
   */
  viewedChanges: Record<string, ChangeMark>;
  drafts: Draft[];
  /** Summary text for the review that will be submitted. */
  reviewBody: string;
}

export interface ChangeMark {
  viewed: boolean;
  /** ISO time it was marked. */
  at: string;
}

interface Marks {
  viewed?: string[];
  unviewed?: string[];
}

/** Viewed marks to change together, at one moment. */
export interface ViewedUpdate {
  /** Review-unit ids. */
  units?: Marks;
  /** Commit oids. */
  commits?: Marks;
  /** Change keys; `cleared` ones fall back to their commit's mark. */
  changes?: Marks & { cleared?: string[] };
}

export type ReviewEvent = "COMMENT" | "APPROVE" | "REQUEST_CHANGES";

export interface SubmitReviewRequest {
  event: ReviewEvent;
  body: string;
}

export interface SubmitFailure {
  draftId: string | null;
  message: string;
}

export interface SubmitReviewResponse {
  ok: boolean;
  submittedDraftIds: string[];
  reviewUrl: string | null;
  failures: SubmitFailure[];
}

// ---- Link previews ---------------------------------------------------------

export type LinkPreview =
  | {
      kind: "issue" | "pull";
      url: string;
      repo: RepoRef;
      number: number;
      title: string;
      state: string;
      isDraft: boolean;
      author: Actor | null;
      bodyHTML: string;
      createdAt: string;
      labels: Label[];
      additions: number | null;
      deletions: number | null;
    }
  | {
      kind: "commit";
      url: string;
      repo: RepoRef;
      oid: string;
      message: string;
      author: { name: string; login: string | null; avatarUrl: string | null };
      date: string;
      files: Pick<ChangedFile, "path" | "status" | "additions" | "deletions" | "patch">[];
    }
  | {
      kind: "blob";
      url: string;
      repo: RepoRef;
      ref: string;
      path: string;
      startLine: number | null;
      endLine: number | null;
      content: string;
      truncated: boolean;
    }
  | {
      kind: "web";
      url: string;
      title: string | null;
      description: string | null;
      image: string | null;
      siteName: string | null;
    };

export interface ApiError {
  error: string;
}

/** A comment posted to GitHub at once, outside the review. */
export interface PostCommentResponse {
  url: string;
}

/** An image or video added to a comment, stored locally until the review is submitted. */
export interface PasteAttachmentResponse {
  /** Path in this app's API, for use in Markdown. */
  path: string;
}
