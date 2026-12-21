import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Draft, DraftInput, ReviewState, SetViewedRequest } from "../../shared/types.ts";

export interface PullKey {
  owner: string;
  repo: string;
  number: number;
}

export interface ReviewStore {
  get(pr: PullKey): Promise<ReviewState>;
  setViewed(pr: PullKey, request: SetViewedRequest): Promise<ReviewState>;
  addDraft(pr: PullKey, input: DraftInput): Promise<Draft>;
  updateDraft(pr: PullKey, id: string, patch: { body: string }): Promise<Draft | null>;
  deleteDraft(pr: PullKey, id: string): Promise<void>;
  removeDrafts(pr: PullKey, ids: string[]): Promise<void>;
  setReviewBody(pr: PullKey, body: string): Promise<void>;
  draftCount(pr: PullKey): Promise<number>;
}

const emptyState = (): ReviewState => ({
  viewedUnits: {},
  viewedCommits: {},
  drafts: [],
  reviewBody: "",
});

const SAFE_SEGMENT = /^[A-Za-z0-9_.-]+$/;

function assertSegment(value: string) {
  if (!SAFE_SEGMENT.test(value) || value === "." || value === "..") {
    throw new Error(`Invalid repository segment: ${value}`);
  }
}

/** `dir/owner/repo/number`, refusing names that would lead out of `dir`. */
export function pullDir(dir: string, pr: PullKey): string {
  assertSegment(pr.owner);
  assertSegment(pr.repo);
  if (!Number.isInteger(pr.number) || pr.number <= 0)
    throw new Error(`Invalid PR number: ${pr.number}`);
  return join(dir, pr.owner, pr.repo, String(pr.number));
}

/** Persists per-PR review state as JSON files under `dir/owner/repo/number.json`. */
export function createReviewStore({
  dir,
  now = () => new Date(),
  newId = () => randomUUID(),
}: {
  dir: string;
  now?: () => Date;
  newId?: () => string;
}): ReviewStore {
  const locks = new Map<string, Promise<unknown>>();

  const fileFor = (pr: PullKey) => `${pullDir(dir, pr)}.json`;

  async function read(file: string): Promise<ReviewState> {
    try {
      return {
        ...emptyState(),
        ...(JSON.parse(await readFile(file, "utf8")) as Partial<ReviewState>),
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyState();
      throw error;
    }
  }

  async function write(file: string, state: ReviewState) {
    await mkdir(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, JSON.stringify(state, null, 2));
    await rename(tmp, file);
  }

  /** Runs read-modify-write operations on one file strictly one after another. */
  function update<T>(pr: PullKey, fn: (state: ReviewState) => T): Promise<T> {
    const file = fileFor(pr);
    const previous = locks.get(file) ?? Promise.resolve();
    const run = previous
      .catch(() => undefined)
      .then(async () => {
        const state = await read(file);
        const result = fn(state);
        await write(file, state);
        return result;
      });
    locks.set(file, run);
    return run;
  }

  return {
    async get(pr) {
      const file = fileFor(pr);
      await locks.get(file)?.catch(() => undefined);
      return read(file);
    },

    setViewed(pr, { kind, ids, viewed }) {
      return update(pr, (state) => {
        const target = kind === "unit" ? state.viewedUnits : state.viewedCommits;
        const at = now().toISOString();
        for (const id of ids) {
          if (viewed) target[id] = at;
          else delete target[id];
        }
        return state;
      });
    },

    addDraft(pr, input) {
      return update(pr, (state) => {
        const at = now().toISOString();
        const draft = { ...input, id: newId(), createdAt: at, updatedAt: at } as Draft;
        state.drafts.push(draft);
        return draft;
      });
    },

    updateDraft(pr, id, { body }) {
      return update(pr, (state) => {
        const draft = state.drafts.find((d) => d.id === id);
        if (!draft) return null;
        draft.body = body;
        draft.updatedAt = now().toISOString();
        return draft;
      });
    },

    async deleteDraft(pr, id) {
      await update(pr, (state) => {
        state.drafts = state.drafts.filter((d) => d.id !== id);
      });
    },

    async removeDrafts(pr, ids) {
      const remove = new Set(ids);
      await update(pr, (state) => {
        state.drafts = state.drafts.filter((d) => !remove.has(d.id));
      });
    },

    async setReviewBody(pr, body) {
      await update(pr, (state) => {
        state.reviewBody = body;
      });
    },

    async draftCount(pr) {
      return (await this.get(pr)).drafts.length;
    },
  };
}
