// Keeps viewed commits and viewed files in step through the changes that link
// them (what one commit did to one file; see shared/viewed.ts):
//
// - A file in a view shows as viewed when every change it is made of is viewed,
//   that is, when each commit in the view that changed it is viewed.
// - Viewing all of a file's hunks marks those changes viewed, and a commit
//   becomes viewed once all of its changes are.
// - Changes the view cancels out (a file changed and changed back) are not
//   shown, so they need no viewing there.
// - Unchecking works the same way back. Hunks marked before a change of their
//   file was unchecked no longer count in views that include that change.

import type { ChangedFile, ReviewState, ViewedUpdate } from "../../shared/types.ts";
import { changeKey, splitChangeKey } from "../../shared/viewed.ts";
import type { FileModel, ReviewModel } from "./reviewModel.ts";

export interface SyncContext {
  /** Commits of the pull request in the view. */
  scope: readonly string[];
  /** Path -> commits that changed it, or null while that is not known. */
  fileCommits: Readonly<Record<string, readonly string[]>> | null;
  /** True when the view may leave out changed files. */
  truncated?: boolean;
}

type Viewed = Record<string, string>;

/** The changes a file in the view is made of: one for each commit in the view that changed it. */
function changesOf(file: ChangedFile, { scope, fileCommits }: SyncContext): string[] {
  if (!fileCommits) return [];
  const inScope = new Set(scope);
  const keys = new Set<string>();
  for (const path of [file.path, file.previousPath]) {
    if (!path || !Object.hasOwn(fileCommits, path)) continue;
    for (const oid of fileCommits[path]!) if (inScope.has(oid)) keys.add(changeKey(oid, path));
  }
  return [...keys];
}

/** Whether a change is viewed, and since when it is (or is not); a change without a mark of its own follows its commit. */
function markOf(state: ReviewState, key: string): { viewed: boolean; at: string | null } {
  if (Object.hasOwn(state.viewedChanges, key)) return state.viewedChanges[key]!;
  const { oid } = splitChangeKey(key);
  const viewedAt = state.viewedCommits[oid];
  if (viewedAt) return { viewed: true, at: viewedAt };
  return { viewed: false, at: state.unviewedCommits[oid] ?? null };
}

/** Path lists by commit. */
function pathsByCommit(fileCommits: SyncContext["fileCommits"]): Map<string, string[]> {
  const paths = new Map<string, string[]>();
  for (const [path, oids] of Object.entries(fileCommits ?? {})) {
    for (const oid of oids) paths.set(oid, [...(paths.get(oid) ?? []), path]);
  }
  return paths;
}

/** Which hunks of a view show as viewed: unit id -> ISO time. */
export function shownViewed(model: ReviewModel, state: ReviewState, ctx: SyncContext): Viewed {
  const shown: Viewed = {};
  for (const file of model.files) {
    const marks = changesOf(file.file, ctx).map((key) => markOf(state, key));
    const latest = (viewed: boolean) =>
      marks
        .filter((mark) => mark.viewed === viewed && mark.at)
        .map((mark) => mark.at!)
        .sort()
        .at(-1);
    const covered = marks.length > 0 && marks.every((mark) => mark.viewed);
    const unviewedSince = latest(false);
    for (const unit of file.units) {
      const at = state.viewedUnits[unit.id];
      if (covered) shown[unit.id] = latest(true) ?? at ?? "";
      else if (at && (!unviewedSince || at >= unviewedSince)) shown[unit.id] = at;
    }
  }
  return shown;
}

function filesOf(model: ReviewModel, ids: readonly string[]): FileModel[] {
  const paths = new Set(ids.map((id) => model.unitById.get(id)?.path));
  return model.files.filter((file) => paths.has(file.file.path));
}

/** What marking hunks of a view (un)viewed changes, commits and changes included. */
export function planUnits(
  model: ReviewModel,
  state: ReviewState,
  ctx: SyncContext,
  ids: readonly string[],
  viewed: boolean,
): ViewedUpdate {
  const shown = shownViewed(model, state, ctx);
  const chosen = new Set(ids);
  const paths = pathsByCommit(ctx.fileCommits);
  const units = { viewed: viewed ? [...ids] : [], unviewed: viewed ? [] : [...ids] };
  const changes = { viewed: [] as string[], unviewed: [] as string[] };
  const commits = { viewed: [] as string[], unviewed: [] as string[] };
  const oidsOf = (keys: string[]) => [...new Set(keys.map((key) => splitChangeKey(key).oid))];

  if (viewed) {
    const done = (file: FileModel) =>
      file.units.every((unit) => chosen.has(unit.id) || shown[unit.id]);
    // Files viewed in other views (they share hunks) settle here as well.
    for (const file of model.files) {
      if (!done(file)) continue;
      for (const key of changesOf(file.file, ctx)) {
        if (!markOf(state, key).viewed) changes.viewed.push(key);
      }
    }
    const shownPaths = new Set(model.files.flatMap((f) => [f.file.path, f.file.previousPath]));
    const inScope = new Set(ctx.scope);
    const settled = new Set(changes.viewed);
    const cancelledOut = (key: string) => {
      const { oid, path } = splitChangeKey(key);
      return !ctx.truncated && inScope.has(oid) && !shownPaths.has(path);
    };
    // Once the whole view is viewed, so are its commits that show nothing in it.
    const candidates = new Set(oidsOf(changes.viewed));
    if (ctx.fileCommits && model.files.length > 0 && model.files.every(done)) {
      for (const oid of ctx.scope) if (!state.viewedCommits[oid]) candidates.add(oid);
    }
    for (const oid of candidates) {
      const keys = (paths.get(oid) ?? []).map((path) => changeKey(oid, path));
      if (keys.every((key) => settled.has(key) || cancelledOut(key) || markOf(state, key).viewed)) {
        commits.viewed.push(oid);
      }
    }
  } else {
    for (const file of filesOf(model, ids)) {
      const keys = changesOf(file.file, ctx).filter((key) => markOf(state, key).viewed);
      if (keys.length === 0) continue;
      // The rest of the file stays as it shows now, though its changes no longer are viewed.
      for (const unit of file.units) {
        if (shown[unit.id] && !chosen.has(unit.id)) units.viewed.push(unit.id);
      }
      changes.unviewed.push(...keys);
    }
    const unsettled = new Set(changes.unviewed);
    for (const oid of oidsOf(changes.unviewed)) {
      if (!state.viewedCommits[oid]) continue;
      // The commit's other changes stay viewed, now on their own.
      for (const path of paths.get(oid) ?? []) {
        const key = changeKey(oid, path);
        if (!unsettled.has(key) && !Object.hasOwn(state.viewedChanges, key)) {
          changes.viewed.push(key);
        }
      }
      commits.unviewed.push(oid);
    }
  }
  return { units, commits, changes };
}

/**
 * What the view needs to agree with commits: the changes of files whose hunks
 * were all viewed, some of them in other views. Null when it already agrees.
 */
export function planSync(
  model: ReviewModel,
  state: ReviewState,
  ctx: SyncContext,
): ViewedUpdate | null {
  const update = planUnits(model, state, ctx, [], true);
  const pending = (update.changes?.viewed?.length ?? 0) + (update.commits?.viewed?.length ?? 0);
  return pending > 0 ? update : null;
}

/** What marking commits (un)viewed changes: their changes follow them again. */
export function planCommits(
  state: ReviewState,
  oids: readonly string[],
  viewed: boolean,
): ViewedUpdate {
  const marked = new Set(oids);
  const cleared = Object.keys(state.viewedChanges).filter((key) =>
    marked.has(splitChangeKey(key).oid),
  );
  return {
    commits: viewed ? { viewed: [...oids] } : { unviewed: [...oids] },
    changes: { cleared },
  };
}
