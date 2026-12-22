/** @vitest-environment happy-dom */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { PullDetail, ReactionGroup, ReactResponse, ReviewState } from "../../shared/types.ts";
import { keys, useReact, useUpdateViewed } from "./hooks.ts";
import { apiSend } from "./http.ts";

vi.mock("./http.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./http.ts")>()),
  apiSend: vi.fn(),
}));

afterEach(() => {
  vi.mocked(apiSend).mockReset();
});

const pr = { owner: "acme", repo: "app", number: 1 };
const heart = (count: number, viewerHasReacted: boolean): ReactionGroup => ({
  content: "HEART",
  count,
  viewerHasReacted,
});

function setup() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  client.setQueryData(keys.pull(pr), {
    id: "PR_1",
    reactions: [],
    timeline: [],
    threads: [],
  } as unknown as PullDetail);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useReact(pr, "PR_1"), { wrapper });
  const reactions = () => client.getQueryData<PullDetail>(keys.pull(pr))!.reactions;
  return { result, reactions };
}

function deferred() {
  const resolvers: Array<(value: ReactResponse) => void> = [];
  vi.mocked(apiSend).mockImplementation(
    () => new Promise<ReactResponse>((resolve) => resolvers.push(resolve)) as Promise<never>,
  );
  return resolvers;
}

describe("useReact", () => {
  it("shows the reaction at once, then takes GitHub's counts", async () => {
    const resolvers = deferred();
    const { result, reactions } = setup();
    act(() => result.current.toggle("HEART"));
    await waitFor(() => expect(reactions()).toEqual([heart(1, true)]));
    await waitFor(() => expect(resolvers).toHaveLength(1));
    expect(apiSend).toHaveBeenCalledWith("POST", "/api/reactions/PR_1", {
      content: "HEART",
      reacted: true,
    });
    act(() => resolvers[0]!({ reactions: [heart(5, true)] }));
    await waitFor(() => expect(reactions()).toEqual([heart(5, true)]));
  });

  it("shows the reaction before React draws again", () => {
    deferred();
    const { result, reactions } = setup();
    result.current.toggle("HEART");
    expect(reactions()).toEqual([heart(1, true)]);
  });

  it("takes the reaction back when GitHub refuses it", async () => {
    vi.mocked(apiSend).mockRejectedValueOnce(new Error("forbidden"));
    const { result, reactions } = setup();
    act(() => result.current.toggle("HEART"));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(reactions()).toEqual([]);
  });

  it("sends changes to one subject one at a time without flickering in between", async () => {
    const resolvers = deferred();
    const { result, reactions } = setup();
    // Both clicks land before React draws again: the second must still undo the first.
    act(() => {
      result.current.toggle("HEART");
      result.current.toggle("HEART");
    });
    await waitFor(() => expect(resolvers).toHaveLength(1));
    expect(reactions()).toEqual([]);

    act(() => resolvers[0]!({ reactions: [heart(1, true)] }));
    await waitFor(() => expect(resolvers).toHaveLength(2));
    expect(reactions()).toEqual([]);
    expect(vi.mocked(apiSend).mock.calls.map((call) => call[2])).toEqual([
      { content: "HEART", reacted: true },
      { content: "HEART", reacted: false },
    ]);

    // The last answer wins: by then someone else had reacted too.
    act(() => resolvers[1]!({ reactions: [heart(1, false)] }));
    await waitFor(() => expect(reactions()).toEqual([heart(1, false)]));
  });
});

describe("useUpdateViewed", () => {
  const before: ReviewState = {
    viewedUnits: { u1: "2026-01-01T00:00:00.000Z" },
    viewedCommits: {},
    unviewedCommits: {},
    viewedChanges: {},
    drafts: [],
    reviewBody: "",
  };
  function setupViewed() {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    client.setQueryData(keys.state(pr), before);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useUpdateViewed(pr), { wrapper });
    const state = () => client.getQueryData<ReviewState>(keys.state(pr))!;
    return { result, state };
  }
  const update = { units: { unviewed: ["u1"] }, commits: { viewed: ["c1"] } };

  it("shows the marks at once and sends them together", async () => {
    vi.mocked(apiSend).mockReturnValue(new Promise(() => {}));
    const { result, state } = setupViewed();
    act(() => result.current.mutate(update));
    await waitFor(() => expect(Object.keys(state().viewedCommits)).toEqual(["c1"]));
    expect(state().viewedUnits).toEqual({});
    expect(apiSend).toHaveBeenCalledWith("PUT", "/api/repos/acme/app/pulls/1/state/viewed", update);
  });

  it("puts the marks back when saving fails", async () => {
    vi.mocked(apiSend).mockRejectedValue(new Error("offline"));
    const { result, state } = setupViewed();
    act(() => result.current.mutate(update));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(state()).toEqual(before);
  });
});
