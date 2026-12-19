import type {
  Actor,
  ChangedFile,
  CommitInfo,
  DashboardTab,
  DiffSide,
  FileStatus,
  PullDetail,
  PullSummary,
  ReactionContent,
  ReactionGroup,
  ReviewDecision,
  ReviewSummary,
  ReviewThread,
  TimelineEntry,
} from "../../shared/types.ts";
import { REACTION_CONTENTS } from "../../shared/types.ts";
import { summarizeChecks, type GqlStatusCheckRollup } from "./checks.ts";

// ---- GraphQL payload shapes (only the fields we query) ----------------------

interface GqlReview {
  author: Actor | null;
  state: string;
  submittedAt: string | null;
  commit: { oid: string } | null;
}

export interface GqlPullSummary {
  id: string;
  number: number;
  title: string;
  url: string;
  isDraft: boolean;
  state: "OPEN" | "CLOSED" | "MERGED";
  createdAt: string;
  updatedAt: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  headRefName: string;
  baseRefName: string;
  headRefOid: string;
  reviewDecision: ReviewDecision;
  author: Actor | null;
  repository: { name: string; owner: { login: string } };
  labels: { nodes: Array<{ name: string; color: string } | null> } | null;
  comments: { totalCount: number };
  reviewThreads: {
    totalCount: number;
    nodes: Array<{ isResolved: boolean; comments: { totalCount: number } } | null>;
  };
  reviewRequests: {
    nodes: Array<{
      requestedReviewer: { __typename: string; login?: string; slug?: string } | null;
    } | null>;
  } | null;
  latestOpinionatedReviews: { nodes: Array<GqlReview | null> } | null;
  viewerLatestReview: GqlReview | null;
  commits: {
    nodes: Array<{
      commit: { oid: string; statusCheckRollup: GqlStatusCheckRollup | null };
    } | null>;
  };
}

export interface GqlReactionGroup {
  content: ReactionContent;
  viewerHasReacted: boolean;
  reactors: { totalCount: number };
}

/** Reaction fields of a Reactable node (`reactionGroups` is nullable in GitHub's schema). */
export interface GqlReactable {
  viewerCanReact?: boolean;
  reactionGroups?: GqlReactionGroup[] | null;
}

interface GqlComment extends GqlReactable {
  id: string;
  author: Actor | null;
  body: string;
  bodyHTML: string;
  createdAt: string;
  url: string;
}

export interface GqlThread {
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
  comments: { nodes: Array<(GqlComment & { databaseId: number | null; state: string }) | null> };
}

export interface GqlPullDetail
  extends Omit<GqlPullSummary, "comments" | "reviewThreads">, GqlReactable {
  body: string;
  bodyHTML: string;
  baseRefOid: string;
  mergeable: string;
  comments: { totalCount: number; nodes: Array<GqlComment | null> };
  reviews: {
    nodes: Array<
      | (GqlComment & { state: string; submittedAt: string | null; commit: { oid: string } | null })
      | null
    >;
  };
  reviewThreads: { totalCount: number; nodes: Array<GqlThread | null> };
}

export interface GqlCommit {
  oid: string;
  messageHeadline: string;
  messageBody: string;
  authoredDate: string;
  committedDate: string;
  additions: number;
  deletions: number;
  changedFilesIfAvailable: number | null;
  author: {
    name: string | null;
    avatarUrl: string | null;
    user: { login: string; avatarUrl: string } | null;
  } | null;
  parents: { nodes: Array<{ oid: string } | null> };
  statusCheckRollup: GqlStatusCheckRollup | null;
}

export interface RestFile {
  filename: string;
  previous_filename?: string | null;
  status: string;
  additions: number;
  deletions: number;
  patch?: string | null;
  sha: string | null;
}

// ---- Mappers ---------------------------------------------------------------

const SEARCH_FILTERS: Record<DashboardTab, string> = {
  "review-requested": "review-requested:@me",
  reviewed: "reviewed-by:@me -author:@me",
  authored: "author:@me",
  involved: "involves:@me -author:@me",
};

export function dashboardSearchQuery(tab: DashboardTab): string {
  return `is:pr is:open archived:false ${SEARCH_FILTERS[tab]} sort:updated-desc`;
}

function compact<T>(items: Array<T | null | undefined> | undefined): T[] {
  return (items ?? []).filter((item): item is T => item != null);
}

function mapReview(review: GqlReview): ReviewSummary {
  return {
    author: review.author,
    state: review.state,
    submittedAt: review.submittedAt,
    commitOid: review.commit?.oid ?? null,
  };
}

export function mapPullSummary(node: GqlPullSummary): PullSummary {
  const threads = compact(node.reviewThreads.nodes);
  const threadComments = threads.reduce((sum, t) => sum + t.comments.totalCount, 0);
  const lastCommit = compact(node.commits.nodes).at(-1)?.commit;
  return {
    id: node.id,
    number: node.number,
    title: node.title,
    url: node.url,
    repo: { owner: node.repository.owner.login, name: node.repository.name },
    author: node.author,
    isDraft: node.isDraft,
    state: node.state,
    createdAt: node.createdAt,
    updatedAt: node.updatedAt,
    additions: node.additions,
    deletions: node.deletions,
    changedFiles: node.changedFiles,
    headRefName: node.headRefName,
    baseRefName: node.baseRefName,
    headOid: node.headRefOid,
    reviewDecision: node.reviewDecision,
    labels: compact(node.labels?.nodes),
    commentCount: node.comments.totalCount + threadComments,
    threadCount: node.reviewThreads.totalCount,
    unresolvedThreadCount: threads.filter((t) => !t.isResolved).length,
    checks: summarizeChecks(lastCommit?.statusCheckRollup),
    reviewRequests: compact(node.reviewRequests?.nodes)
      .map((r) => r.requestedReviewer?.login ?? r.requestedReviewer?.slug)
      .filter((name): name is string => Boolean(name)),
    latestReviews: compact(node.latestOpinionatedReviews?.nodes).map(mapReview),
    viewerLatestReview: node.viewerLatestReview ? mapReview(node.viewerLatestReview) : null,
    draftCount: 0,
  };
}

/** Reactions with at least one person, in GitHub's order. */
export function mapReactions(groups: GqlReactionGroup[] | null | undefined): ReactionGroup[] {
  return (groups ?? [])
    .filter((g) => g.reactors.totalCount > 0 && REACTION_CONTENTS.includes(g.content))
    .sort((a, b) => REACTION_CONTENTS.indexOf(a.content) - REACTION_CONTENTS.indexOf(b.content))
    .map((g) => ({
      content: g.content,
      count: g.reactors.totalCount,
      viewerHasReacted: g.viewerHasReacted,
    }));
}

function reactable(node: GqlReactable): { reactions: ReactionGroup[]; viewerCanReact: boolean } {
  return {
    reactions: mapReactions(node.reactionGroups),
    viewerCanReact: node.viewerCanReact ?? false,
  };
}

function mapThread(thread: GqlThread): ReviewThread {
  return {
    id: thread.id,
    path: thread.path,
    subjectType: thread.subjectType,
    line: thread.line,
    startLine: thread.startLine,
    originalLine: thread.originalLine,
    originalStartLine: thread.originalStartLine,
    diffSide: thread.diffSide,
    startDiffSide: thread.startDiffSide,
    isResolved: thread.isResolved,
    isOutdated: thread.isOutdated,
    viewerCanResolve: thread.viewerCanResolve,
    viewerCanUnresolve: thread.viewerCanUnresolve,
    viewerCanReply: thread.viewerCanReply,
    comments: compact(thread.comments.nodes).map((c) => ({
      id: c.id,
      databaseId: c.databaseId,
      author: c.author,
      body: c.body,
      bodyHTML: c.bodyHTML,
      createdAt: c.createdAt,
      url: c.url,
      state: c.state,
      ...reactable(c),
    })),
  };
}

export function mapPullDetail(node: GqlPullDetail, viewerLogin: string): PullDetail {
  const threads = compact(node.reviewThreads.nodes);
  const summary = mapPullSummary({
    ...node,
    comments: { totalCount: node.comments.totalCount },
    reviewThreads: {
      totalCount: node.reviewThreads.totalCount,
      nodes: threads.map((t) => ({
        isResolved: t.isResolved,
        comments: { totalCount: t.comments.nodes.length },
      })),
    },
  });

  const timeline: TimelineEntry[] = [
    ...compact(node.comments.nodes).map((c): TimelineEntry => ({
      kind: "comment",
      id: c.id,
      author: c.author,
      body: c.body,
      bodyHTML: c.bodyHTML,
      createdAt: c.createdAt,
      url: c.url,
      ...reactable(c),
    })),
    ...compact(node.reviews.nodes)
      .filter((r) => r.state !== "PENDING")
      .map((r): TimelineEntry => ({
        kind: "review",
        id: r.id,
        author: r.author,
        body: r.body,
        bodyHTML: r.bodyHTML,
        state: r.state,
        createdAt: r.submittedAt ?? r.createdAt,
        url: r.url,
        commitOid: r.commit?.oid ?? null,
        ...reactable(r),
      })),
  ].sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  return {
    ...summary,
    ...reactable(node),
    body: node.body,
    bodyHTML: node.bodyHTML,
    baseOid: node.baseRefOid,
    mergeable: node.mergeable,
    viewerLogin,
    timeline,
    threads: threads.map(mapThread),
  };
}

/**
 * GitHub cuts a long subject line with "…" and starts the body with "…" and the
 * rest of it. Put the subject back together.
 */
function splitMessage(headline: string, body: string): { headline: string; body: string } {
  if (!headline.endsWith("…") || !body.startsWith("…")) return { headline, body };
  const rest = body.slice(1);
  const end = rest.indexOf("\n");
  return {
    headline: headline.slice(0, -1) + (end < 0 ? rest : rest.slice(0, end)),
    body: end < 0 ? "" : rest.slice(end).replace(/^\n+/, ""),
  };
}

export function mapCommit(node: GqlCommit): CommitInfo {
  const message = splitMessage(node.messageHeadline, node.messageBody);
  return {
    oid: node.oid,
    messageHeadline: message.headline,
    messageBody: message.body,
    authoredDate: node.authoredDate,
    committedDate: node.committedDate,
    author: {
      name: node.author?.name ?? node.author?.user?.login ?? "unknown",
      login: node.author?.user?.login ?? null,
      avatarUrl: node.author?.user?.avatarUrl ?? node.author?.avatarUrl ?? null,
    },
    parents: compact(node.parents.nodes).map((p) => p.oid),
    checks: summarizeChecks(node.statusCheckRollup),
    additions: node.additions,
    deletions: node.deletions,
    changedFiles: node.changedFilesIfAvailable ?? 0,
  };
}

export function mapRestFile(file: RestFile): ChangedFile {
  const mapped: ChangedFile = {
    path: file.filename,
    status: file.status as FileStatus,
    additions: file.additions,
    deletions: file.deletions,
    blobSha: file.sha,
  };
  if (file.previous_filename) mapped.previousPath = file.previous_filename;
  if (file.patch) mapped.patch = file.patch;
  return mapped;
}
