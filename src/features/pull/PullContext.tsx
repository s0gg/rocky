import { createContext, useContext, useMemo } from "react";
import { useParams } from "react-router";
import type { CommitInfo, PullDetail, ReviewState } from "../../../shared/types.ts";
import type { PullRef } from "../../api/http.ts";

export interface PullContextValue {
  pr: PullRef;
  pull: PullDetail;
  commits: CommitInfo[] | undefined;
  state: ReviewState | undefined;
}

export const PullContext = createContext<PullContextValue | null>(null);

export function usePullContext(): PullContextValue {
  const value = useContext(PullContext);
  if (!value) throw new Error("usePullContext must be used inside PullLayout");
  return value;
}

export const EMPTY_STATE: ReviewState = {
  viewedUnits: {},
  viewedCommits: {},
  unviewedCommits: {},
  viewedChanges: {},
  drafts: [],
  reviewBody: "",
};

/** The PR addressed by the current route (/:owner/:repo/pull/:number). */
export function usePullRef(): PullRef {
  const params = useParams();
  return useMemo(
    () => ({ owner: params.owner!, repo: params.repo!, number: Number(params.number) }),
    [params.owner, params.repo, params.number],
  );
}
