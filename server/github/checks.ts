import type { CheckBucket, CheckRunSummary, ChecksSummary } from "../../shared/types.ts";

export interface GqlCheckRun {
  __typename: "CheckRun";
  name: string;
  status: string;
  conclusion: string | null;
  detailsUrl: string | null;
  checkSuite?: { workflowRun: { workflow: { name: string } | null } | null } | null;
}

export interface GqlStatusContext {
  __typename: "StatusContext";
  context: string;
  state: string;
  targetUrl: string | null;
}

export interface GqlStatusCheckRollup {
  state: string;
  contexts?: { totalCount: number; nodes: Array<GqlCheckRun | GqlStatusContext | null> };
}

const FAILURE_STATES = new Set([
  "FAILURE",
  "ERROR",
  "TIMED_OUT",
  "CANCELLED",
  "ACTION_REQUIRED",
  "STARTUP_FAILURE",
]);
const PENDING_STATES = new Set([
  "PENDING",
  "EXPECTED",
  "QUEUED",
  "IN_PROGRESS",
  "WAITING",
  "REQUESTED",
]);

function bucketOf(state: string): CheckBucket {
  if (state === "SUCCESS") return "success";
  if (FAILURE_STATES.has(state)) return "failure";
  if (PENDING_STATES.has(state)) return "pending";
  if (state === "SKIPPED") return "skipped";
  return "neutral";
}

const ORDER: Record<CheckBucket, number> = {
  failure: 0,
  pending: 1,
  neutral: 2,
  success: 3,
  skipped: 4,
};

export function summarizeChecks(
  rollup: GqlStatusCheckRollup | null | undefined,
): ChecksSummary | null {
  if (!rollup) return null;
  const runs: CheckRunSummary[] = [];
  for (const node of rollup.contexts?.nodes ?? []) {
    if (!node) continue;
    if (node.__typename === "CheckRun") {
      const rawState = node.status === "COMPLETED" ? (node.conclusion ?? "NEUTRAL") : node.status;
      runs.push({
        name: node.name,
        bucket: bucketOf(rawState),
        rawState,
        url: node.detailsUrl,
        workflow: node.checkSuite?.workflowRun?.workflow?.name ?? null,
      });
    } else {
      runs.push({
        name: node.context,
        bucket: bucketOf(node.state),
        rawState: node.state,
        url: node.targetUrl,
        workflow: null,
      });
    }
  }
  runs.sort((a, b) => ORDER[a.bucket] - ORDER[b.bucket]);
  const counts: Record<CheckBucket, number> = {
    success: 0,
    failure: 0,
    pending: 0,
    skipped: 0,
    neutral: 0,
  };
  for (const run of runs) counts[run.bucket]++;
  return { state: rollup.state, total: rollup.contexts?.totalCount ?? runs.length, counts, runs };
}
