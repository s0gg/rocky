// GraphQL documents used by the service layer. Field selections match the
// payload types declared in mappers.ts.

const ACTOR = "login avatarUrl url";

const CHECKS = `
  statusCheckRollup {
    state
    contexts(first: 100) {
      totalCount
      nodes {
        __typename
        ... on CheckRun {
          name status conclusion detailsUrl
          checkSuite { workflowRun { workflow { name } } }
        }
        ... on StatusContext { context state targetUrl }
      }
    }
  }`;

const REVIEW = `author { ${ACTOR} } state submittedAt commit { oid }`;

const PULL_SUMMARY_FIELDS = `
  id number title url isDraft state createdAt updatedAt
  additions deletions changedFiles headRefName baseRefName headRefOid
  reviewDecision
  author { ${ACTOR} }
  repository { name owner { login } }
  labels(first: 20) { nodes { name color } }
  reviewRequests(first: 20) {
    nodes { requestedReviewer { __typename ... on User { login } ... on Team { slug } ... on Bot { login } ... on Mannequin { login } } }
  }
  latestOpinionatedReviews(first: 20) { nodes { ${REVIEW} } }
  viewerLatestReview { ${REVIEW} }
  commits(last: 1) { nodes { commit { oid ${CHECKS} } } }`;

export const VIEWER_QUERY = `query Viewer { viewer { login avatarUrl } }`;

export const DASHBOARD_QUERY = `
query Dashboard($q: String!, $first: Int!) {
  search(query: $q, type: ISSUE, first: $first) {
    issueCount
    nodes {
      ... on PullRequest {
        ${PULL_SUMMARY_FIELDS}
        comments { totalCount }
        reviewThreads(first: 100) { totalCount nodes { isResolved comments { totalCount } } }
      }
    }
  }
}`;

/** Counts only: names per reaction would multiply the query's rate-limit cost ~100x. */
const REACTION_FIELDS = `viewerCanReact reactionGroups { content viewerHasReacted reactors { totalCount } }`;

const THREAD_FIELDS = `
  id path subjectType line startLine originalLine originalStartLine diffSide startDiffSide
  isResolved isOutdated viewerCanResolve viewerCanUnresolve viewerCanReply
  comments(first: 100) { nodes { id databaseId author { ${ACTOR} } body bodyHTML createdAt url state ${REACTION_FIELDS} } }`;

const COMMENT_FIELDS = `id author { ${ACTOR} } body bodyHTML createdAt url ${REACTION_FIELDS}`;

const REVIEW_FIELDS = `id author { ${ACTOR} } body bodyHTML state submittedAt createdAt url commit { oid } ${REACTION_FIELDS}`;

export const PULL_DETAIL_QUERY = `
query PullDetail($owner: String!, $name: String!, $number: Int!) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      ${PULL_SUMMARY_FIELDS}
      body bodyHTML baseRefOid mergeable ${REACTION_FIELDS}
      comments(first: 100) { totalCount pageInfo { hasNextPage endCursor } nodes { ${COMMENT_FIELDS} } }
      reviews(first: 100) { pageInfo { hasNextPage endCursor } nodes { ${REVIEW_FIELDS} } }
      reviewThreads(first: 100) { totalCount pageInfo { hasNextPage endCursor } nodes { ${THREAD_FIELDS} } }
    }
  }
}`;

/** Fetches a further page of one PR connection (comments, reviews or reviewThreads). */
export function pullConnectionPageQuery(
  connection: "comments" | "reviews" | "reviewThreads",
): string {
  const fields = { comments: COMMENT_FIELDS, reviews: REVIEW_FIELDS, reviewThreads: THREAD_FIELDS }[
    connection
  ];
  return `
query PullConnectionPage($owner: String!, $name: String!, $number: Int!, $after: String!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      ${connection}(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { ${fields} } }
    }
  }
}`;
}

export const PULL_COMMITS_QUERY = `
query PullCommits($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      commits(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { commit {
          oid messageHeadline messageBody authoredDate committedDate additions deletions changedFilesIfAvailable
          author { name avatarUrl user { login avatarUrl } }
          parents(first: 2) { nodes { oid } }
          ${CHECKS}
        } }
      }
    }
  }
}`;

export const ISSUE_OR_PULL_QUERY = `
query IssueOrPull($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    issueOrPullRequest(number: $number) {
      __typename
      ... on Issue { title url state createdAt bodyHTML author { ${ACTOR} } labels(first: 20) { nodes { name color } } }
      ... on PullRequest {
        title url state isDraft createdAt bodyHTML additions deletions
        author { ${ACTOR} } labels(first: 20) { nodes { name color } }
      }
    }
  }
}`;

export const IMAGE_REPOSITORY_QUERY = `
query ImageRepository($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) { databaseId viewerPermission }
}`;

export const PENDING_REVIEW_QUERY = `
query PendingReview($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      id headRefOid
      reviews(states: [PENDING], first: 1) { nodes { id } }
    }
  }
}`;

/** The first comment of a review thread, which REST replies are addressed to. */
export const THREAD_FIRST_COMMENT_QUERY = `
query ThreadFirstComment($id: ID!) {
  node(id: $id) { ... on PullRequestReviewThread { comments(first: 1) { nodes { databaseId } } } }
}`;

export const ADD_REVIEW_MUTATION = `
mutation AddReview($input: AddPullRequestReviewInput!) {
  addPullRequestReview(input: $input) { pullRequestReview { id } }
}`;

export const ADD_THREAD_MUTATION = `
mutation AddThread($input: AddPullRequestReviewThreadInput!) {
  addPullRequestReviewThread(input: $input) { thread { id } }
}`;

export const ADD_THREAD_REPLY_MUTATION = `
mutation AddThreadReply($input: AddPullRequestReviewThreadReplyInput!) {
  addPullRequestReviewThreadReply(input: $input) { comment { id } }
}`;

export const SUBMIT_REVIEW_MUTATION = `
mutation SubmitReview($input: SubmitPullRequestReviewInput!) {
  submitPullRequestReview(input: $input) { pullRequestReview { id url } }
}`;

export const ADD_COMMENT_MUTATION = `
mutation AddComment($input: AddCommentInput!) {
  addComment(input: $input) { commentEdge { node { id } } }
}`;

export const RESOLVE_THREAD_MUTATION = `
mutation ResolveThread($input: ResolveReviewThreadInput!) {
  resolveReviewThread(input: $input) { thread { id isResolved } }
}`;

export const UNRESOLVE_THREAD_MUTATION = `
mutation UnresolveThread($input: UnresolveReviewThreadInput!) {
  unresolveReviewThread(input: $input) { thread { id isResolved } }
}`;

/** Who reacted to one subject; fetched on demand (hovering a reaction). */
export const REACTORS_QUERY = `
query Reactors($id: ID!) {
  node(id: $id) {
    ... on Reactable {
      reactionGroups { content reactors(first: 20) { totalCount nodes { ... on Actor { login } } } }
    }
  }
}`;

export const ADD_REACTION_MUTATION = `
mutation AddReaction($input: AddReactionInput!) {
  addReaction(input: $input) { subject { ${REACTION_FIELDS} } }
}`;

export const REMOVE_REACTION_MUTATION = `
mutation RemoveReaction($input: RemoveReactionInput!) {
  removeReaction(input: $input) { subject { ${REACTION_FIELDS} } }
}`;
