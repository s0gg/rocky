import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  ChangedFile,
  CommitInfo,
  DashboardResponse,
  DashboardTab,
  Draft,
  DraftInput,
  FileCommitsResponse,
  FilesResponse,
  LinkPreview,
  PasteAttachmentResponse,
  PostCommentResponse,
  PullDetail,
  ReactionContent,
  ReactionGroup,
  ReactorsResponse,
  ReactResponse,
  ReviewState,
  SetViewedRequest,
  SubmitReviewRequest,
  SubmitReviewResponse,
} from "../../shared/types.ts";
import { wholeFile } from "../lib/patch.ts";
import { findReactions, toggleReaction, updateReactions } from "../lib/reactions.ts";
import type { ScopeRequest } from "../lib/scope.ts";
import { mayContainTests, testOutline } from "../lib/testOutline.ts";
import { apiGet, apiSend, apiUpload, pullPath, repoPath, type PullRef } from "./http.ts";

export const keys = {
  viewer: ["viewer"] as const,
  dashboard: (tab: DashboardTab) => ["dashboard", tab] as const,
  pull: (pr: PullRef) => ["pull", pr.owner, pr.repo, pr.number] as const,
  commits: (pr: PullRef) => ["commits", pr.owner, pr.repo, pr.number] as const,
  files: (pr: PullRef, request: ScopeRequest | null) =>
    ["files", pr.owner, pr.repo, pr.number, request] as const,
  fileCommits: (pr: PullRef) => ["file-commits", pr.owner, pr.repo, pr.number] as const,
  state: (pr: PullRef) => ["state", pr.owner, pr.repo, pr.number] as const,
  preview: (url: string) => ["preview", url] as const,
  reactors: (subjectId: string) => ["reactors", subjectId] as const,
  tests: (pr: PullRef, ref: string, path: string) =>
    ["tests", pr.owner, pr.repo, ref, path] as const,
};

export function useViewer() {
  return useQuery({
    queryKey: keys.viewer,
    queryFn: ({ signal }) => apiGet<{ login: string; avatarUrl: string }>("/api/viewer", signal),
    staleTime: Infinity,
  });
}

export function useDashboard(tab: DashboardTab) {
  return useQuery({
    queryKey: keys.dashboard(tab),
    queryFn: ({ signal }) => apiGet<DashboardResponse>(`/api/dashboard?tab=${tab}`, signal),
    refetchInterval: 120_000,
    placeholderData: keepPreviousData,
  });
}

export function usePull(pr: PullRef) {
  return useQuery({
    queryKey: keys.pull(pr),
    queryFn: ({ signal }) => apiGet<PullDetail>(pullPath(pr), signal),
    refetchInterval: 120_000,
  });
}

export function useCommits(pr: PullRef) {
  return useQuery({
    queryKey: keys.commits(pr),
    queryFn: ({ signal }) => apiGet<CommitInfo[]>(`${pullPath(pr)}/commits`, signal),
  });
}

export function filesUrl(pr: PullRef, request: ScopeRequest): string {
  switch (request.kind) {
    case "pull":
      return `${pullPath(pr)}/files?base=${request.base}&head=${request.head}`;
    case "commit":
      return `${repoPath(pr)}/commits/${request.sha}/files`;
    case "compare":
      return `${repoPath(pr)}/compare/${request.base}/${request.head}`;
  }
}

export function useFiles(pr: PullRef, request: ScopeRequest | null) {
  return useQuery({
    queryKey: keys.files(pr, request),
    queryFn: ({ signal }) => apiGet<FilesResponse>(filesUrl(pr, request!), signal),
    enabled: request !== null,
    staleTime: Infinity,
    placeholderData: keepPreviousData,
  });
}

export function useFileCommits(pr: PullRef, enabled: boolean) {
  return useQuery({
    queryKey: keys.fileCommits(pr),
    queryFn: ({ signal }) => apiGet<FileCommitsResponse>(`${pullPath(pr)}/file-commits`, signal),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function useReviewState(pr: PullRef) {
  return useQuery({
    queryKey: keys.state(pr),
    queryFn: ({ signal }) => apiGet<ReviewState>(`${pullPath(pr)}/state`, signal),
    staleTime: Infinity,
  });
}

export function useSetViewed(pr: PullRef) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (request: SetViewedRequest) =>
      apiSend<ReviewState>("PUT", `${pullPath(pr)}/state/viewed`, request),
    onMutate: async (request) => {
      await client.cancelQueries({ queryKey: keys.state(pr) });
      const previous = client.getQueryData<ReviewState>(keys.state(pr));
      if (previous) {
        const field = request.kind === "unit" ? "viewedUnits" : "viewedCommits";
        const next = { ...previous[field] };
        const at = new Date().toISOString();
        for (const id of request.ids) {
          if (request.viewed) next[id] = at;
          else delete next[id];
        }
        client.setQueryData<ReviewState>(keys.state(pr), { ...previous, [field]: next });
      }
      return { previous };
    },
    onError: (_error, _request, context) => {
      if (context?.previous) client.setQueryData(keys.state(pr), context.previous);
    },
    onSuccess: (state) => client.setQueryData(keys.state(pr), state),
  });
}

function useDraftMutation<TArgs>(pr: PullRef, fn: (args: TArgs) => Promise<unknown>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => client.invalidateQueries({ queryKey: keys.state(pr) }),
  });
}

export function useAddDraft(pr: PullRef) {
  return useDraftMutation(pr, (input: DraftInput) =>
    apiSend<Draft>("POST", `${pullPath(pr)}/drafts`, input),
  );
}

/** Posts a comment, reply or comment on the diff to GitHub at once, outside the review. */
export function usePostComment(pr: PullRef) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: DraftInput) =>
      apiSend<PostCommentResponse>("POST", `${pullPath(pr)}/comments`, input),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.pull(pr) }),
  });
}

export function useUpdateDraft(pr: PullRef) {
  return useDraftMutation(pr, ({ id, body }: { id: string; body: string }) =>
    apiSend<Draft>("PATCH", `${pullPath(pr)}/drafts/${encodeURIComponent(id)}`, { body }),
  );
}

export function useDeleteDraft(pr: PullRef) {
  return useDraftMutation(pr, (id: string) =>
    apiSend<void>("DELETE", `${pullPath(pr)}/drafts/${encodeURIComponent(id)}`),
  );
}

export function useSetReviewBody(pr: PullRef) {
  return useDraftMutation(pr, (body: string) =>
    apiSend<void>("PUT", `${pullPath(pr)}/state/review-body`, { body }),
  );
}

export function useSubmitReview(pr: PullRef) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (request: SubmitReviewRequest) =>
      apiSend<SubmitReviewResponse>("POST", `${pullPath(pr)}/submit`, request),
    onSettled: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: keys.state(pr) }),
        client.invalidateQueries({ queryKey: keys.pull(pr) }),
        client.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
    },
  });
}

export function useResolveThread(pr: PullRef) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ threadId, resolved }: { threadId: string; resolved: boolean }) =>
      apiSend<void>("POST", `/api/threads/${encodeURIComponent(threadId)}/resolve`, { resolved }),
    onSettled: () => client.invalidateQueries({ queryKey: keys.pull(pr) }),
  });
}

const reactionPath = (subjectId: string) => `/api/reactions/${encodeURIComponent(subjectId)}`;

/**
 * Toggles the viewer's reactions on one subject of the PR (the PR, a comment,
 * a review or a review comment).
 *
 * `toggle` reads the current state from the cache and shows the change at
 * once, before React draws again, so quick clicks alternate as intended. The
 * change is taken back if GitHub refuses it. Changes to one subject are sent
 * one at a time, and GitHub's counts are only applied once none are left to
 * send, so they neither race nor flicker.
 */
export function useReact(pr: PullRef, subjectId: string) {
  const client = useQueryClient();
  const mutationKey = ["react", subjectId];
  const apply = (update: (groups: ReactionGroup[]) => ReactionGroup[]) =>
    client.setQueryData<PullDetail>(
      keys.pull(pr),
      (pull) => pull && updateReactions(pull, subjectId, update),
    );
  const mutation = useMutation({
    mutationKey,
    scope: { id: `react:${subjectId}` },
    mutationFn: ({ content, reacted }: { content: ReactionContent; reacted: boolean }) =>
      apiSend<ReactResponse>("POST", reactionPath(subjectId), { content, reacted }),
    onError: (_error, { content, reacted }) =>
      apply((groups) => toggleReaction(groups, content, !reacted)),
    onSuccess: ({ reactions }) => {
      // This mutation still counts as pending here.
      if (client.isMutating({ mutationKey }) <= 1) apply(() => reactions);
    },
    onSettled: () => client.invalidateQueries({ queryKey: keys.reactors(subjectId) }),
  });

  const toggle = (content: ReactionContent) => {
    const groups = findReactions(client.getQueryData<PullDetail>(keys.pull(pr)), subjectId);
    const reacted = !groups?.some((g) => g.content === content && g.viewerHasReacted);
    // A refetch already under way must not overwrite the change; keep the data as it is now.
    void client.cancelQueries({ queryKey: keys.pull(pr) }, { revert: false });
    apply((current) => toggleReaction(current, content, reacted));
    mutation.mutate({ content, reacted });
  };

  return { toggle, isError: mutation.isError, error: mutation.error };
}

/** Who reacted to a subject; only fetched once `enabled` (on hover). */
export function useReactors(subjectId: string, enabled: boolean) {
  return useQuery({
    queryKey: keys.reactors(subjectId),
    queryFn: ({ signal }) => apiGet<ReactorsResponse>(reactionPath(subjectId), signal),
    enabled,
    staleTime: 60_000,
  });
}

export function useRenderMarkdown(repo: { owner: string; repo: string }) {
  return useMutation({
    mutationFn: (text: string) =>
      apiSend<{ html: string }>("POST", `${repoPath(repo)}/markdown`, { text }),
  });
}

export function useLinkPreview(url: string | null) {
  return useQuery({
    queryKey: keys.preview(url ?? ""),
    queryFn: ({ signal }) =>
      apiGet<LinkPreview>(`/api/preview?url=${encodeURIComponent(url!)}`, signal),
    enabled: url !== null,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/** Stores an image or video on this machine; it is uploaded to GitHub with the review. */
export function pasteAttachment(pr: PullRef, file: File) {
  return apiUpload<PasteAttachmentResponse>(`${pullPath(pr)}/images`, file);
}

function fetchFileContents(
  repo: { owner: string; repo: string },
  ref: string,
  path: string,
  signal: AbortSignal,
) {
  return apiGet<string>(
    `${repoPath(repo)}/contents/${encodeURIComponent(ref)}?path=${encodeURIComponent(path)}`,
    signal,
  );
}

/** The tests a changed file defines at `ref`; for a deleted file, those it had. */
export function useTests(pr: PullRef, ref: string, file: ChangedFile) {
  return useQuery({
    queryKey: keys.tests(pr, ref, file.path),
    queryFn: async ({ signal }) =>
      testOutline(
        file.path,
        wholeFile(file) ?? (await fetchFileContents(pr, ref, file.path, signal)),
      ),
    // Nothing is left to read at `ref` of a deleted file without a diff.
    enabled: mayContainTests(file.path) && (file.status !== "removed" || Boolean(file.patch)),
    staleTime: Infinity,
  });
}
