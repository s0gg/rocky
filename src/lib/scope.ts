/** Which commits of a PR the Files view shows. Indices are inclusive positions in the PR's commit list. */
export type DiffScope = { kind: "all" } | { kind: "range"; from: number; to: number };

interface CommitRef {
  oid: string;
  parents: string[];
}

export type ScopeRequest =
  | { kind: "pull"; base: string; head: string }
  | { kind: "commit"; sha: string }
  | { kind: "compare"; base: string; head: string };

function indexOf(commits: CommitRef[], oid: string | null): number {
  if (!oid) return -1;
  const exact = commits.findIndex((c) => c.oid === oid);
  if (exact >= 0 || oid.length < 7) return exact;
  return commits.findIndex((c) => c.oid.startsWith(oid));
}

function normalize(from: number, to: number, total: number): DiffScope {
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  if (lo === 0 && hi === total - 1 && total > 1) return { kind: "all" };
  return { kind: "range", from: lo, to: hi };
}

export function parseScope(params: URLSearchParams, commits: CommitRef[]): DiffScope {
  const commit = params.get("commit");
  if (commit !== null) {
    const index = indexOf(commits, commit);
    return index < 0 ? { kind: "all" } : { kind: "range", from: index, to: index };
  }
  const range = params.get("range");
  if (range !== null) {
    const [from, to] = range.split("..");
    const fromIndex = indexOf(commits, from ?? null);
    const toIndex = indexOf(commits, to ?? null);
    if (fromIndex < 0 || toIndex < 0) return { kind: "all" };
    return normalize(fromIndex, toIndex, commits.length);
  }
  return { kind: "all" };
}

export function scopeToSearch(scope: DiffScope, commits: CommitRef[]): string {
  if (scope.kind === "all") return "";
  const from = commits[scope.from]!.oid;
  if (scope.from === scope.to) return `commit=${from}`;
  return `range=${from}..${commits[scope.to]!.oid}`;
}

export function scopeRequest(
  scope: DiffScope,
  commits: CommitRef[],
  pull: { baseOid: string; headOid: string },
): ScopeRequest {
  if (scope.kind === "all") return { kind: "pull", base: pull.baseOid, head: pull.headOid };
  const last = commits[scope.to]!;
  if (scope.from === scope.to) return { kind: "commit", sha: last.oid };
  const first = commits[scope.from]!;
  return { kind: "compare", base: first.parents[0] ?? first.oid, head: last.oid };
}

/**
 * GitHub anchors review comments to the head commit. New-side lines of any range
 * ending at the head match head lines; old-side lines only match for the whole PR.
 */
export function commentSupport(
  scope: DiffScope,
  commits: CommitRef[],
): { enabled: boolean; leftSide: boolean } {
  if (scope.kind === "all") return { enabled: true, leftSide: true };
  const endsAtHead = scope.to === commits.length - 1;
  return { enabled: endsAtHead, leftSide: false };
}

export function scopeLabel(scope: DiffScope, commits: CommitRef[]): string {
  if (scope.kind === "all") return `All commits (${commits.length})`;
  if (scope.from === scope.to) return `Commit ${scope.from + 1}/${commits.length}`;
  return `Commits ${scope.from + 1}–${scope.to + 1}/${commits.length}`;
}

/** Oids of the commits a diff from `base` (exclusive) to `head` (inclusive) is made of. */
export function commitsInDiff(commits: CommitRef[], base: string, head: string): string[] {
  const to = commits.findIndex((c) => c.oid === head);
  const from = commits.findIndex((c) => c.oid === base);
  if (to === -1 || from > to) return [];
  return commits.slice(from + 1, to + 1).map((c) => c.oid);
}
