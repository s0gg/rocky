// Viewed marks of hunks, commits and the changes that link them. A change is
// what one commit did to one file: a commit is viewed when all of its changes
// are, and a file in a view is viewed when the changes it shows are.

import type { ReviewState, ViewedUpdate } from "./types.ts";

/** The change commit `oid` made to `path`. */
export const changeKey = (oid: string, path: string): string => `${oid}:${path}`;

export function splitChangeKey(key: string): { oid: string; path: string } {
  const colon = key.indexOf(":");
  return { oid: key.slice(0, colon), path: key.slice(colon + 1) };
}

/** Applies an update as of `at` (an ISO time), without changing `state`. */
export function applyViewedUpdate(
  state: ReviewState,
  { units = {}, commits = {}, changes = {} }: ViewedUpdate,
  at: string,
): ReviewState {
  const viewedUnits = { ...state.viewedUnits };
  for (const id of units.viewed ?? []) viewedUnits[id] = at;
  for (const id of units.unviewed ?? []) delete viewedUnits[id];

  const viewedCommits = { ...state.viewedCommits };
  const unviewedCommits = { ...state.unviewedCommits };
  for (const oid of commits.viewed ?? []) {
    viewedCommits[oid] = at;
    delete unviewedCommits[oid];
  }
  for (const oid of commits.unviewed ?? []) {
    delete viewedCommits[oid];
    unviewedCommits[oid] = at;
  }

  const viewedChanges = { ...state.viewedChanges };
  for (const key of changes.cleared ?? []) delete viewedChanges[key];
  for (const key of changes.viewed ?? []) viewedChanges[key] = { viewed: true, at };
  for (const key of changes.unviewed ?? []) viewedChanges[key] = { viewed: false, at };

  return { ...state, viewedUnits, viewedCommits, unviewedCommits, viewedChanges };
}
