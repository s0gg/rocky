/** @vitest-environment happy-dom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { Reactable, ReviewComment, ReviewThread } from "../../../../shared/types.ts";
import { ThreadView } from "./ThreadView.tsx";

const post = vi.hoisted(() => ({ isPending: false, error: null, mutate: vi.fn() }));
vi.mock("../../../api/hooks.ts", () => ({
  useAddDraft: () => ({ isPending: false, mutate: vi.fn() }),
  usePostComment: () => post,
  useRenderMarkdown: () => ({ mutate: vi.fn(), isPending: false, isError: false, data: null }),
  useResolveThread: () => ({ isPending: false, mutate: vi.fn() }),
}));
vi.mock("../PullContext.tsx", () => ({
  usePullContext: () => ({ pr: { owner: "acme", repo: "app", number: 1 }, state: undefined }),
}));
vi.mock("../../../components/Markdown.tsx", () => ({
  Markdown: ({ html }: { html: string }) => <div>{html}</div>,
}));
vi.mock("./Reactions.tsx", () => ({
  ReactionList: ({ subject }: { subject: Reactable }) => <span>reactions of {subject.id}</span>,
  ReactionPicker: ({ subject }: { subject: Reactable }) => (
    <button type="button">react to {subject.id}</button>
  ),
}));

afterEach(cleanup);

const comment = (id: string, state = "SUBMITTED"): ReviewComment => ({
  id,
  databaseId: null,
  author: null,
  body: id,
  bodyHTML: id,
  createdAt: "2024-01-01T00:00:00Z",
  url: "",
  state,
  reactions: [],
  viewerCanReact: true,
});

const thread: ReviewThread = {
  id: "T_1",
  path: "a.ts",
  subjectType: "LINE",
  line: 1,
  startLine: null,
  originalLine: 1,
  originalStartLine: null,
  diffSide: "RIGHT",
  startDiffSide: null,
  isResolved: false,
  isOutdated: false,
  viewerCanResolve: false,
  viewerCanUnresolve: false,
  viewerCanReply: false,
  comments: [comment("C_1"), comment("C_2"), comment("C_PENDING", "PENDING")],
};

describe("ThreadView reactions", () => {
  it("shows reactions on every comment and offers them on submitted ones", () => {
    render(
      <MemoryRouter>
        <ThreadView thread={thread} />
      </MemoryRouter>,
    );
    expect(screen.getByText("reactions of C_1")).toBeTruthy();
    expect(screen.getByText("reactions of C_2")).toBeTruthy();
    expect(screen.getByRole("button", { name: "react to C_1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "react to C_2" })).toBeTruthy();
    // A comment of the viewer's pending review on GitHub cannot be reacted to yet.
    expect(screen.queryByRole("button", { name: "react to C_PENDING" })).toBeNull();
  });
});

describe("ThreadView replies", () => {
  it("can post a reply at once", () => {
    render(
      <MemoryRouter>
        <ThreadView thread={{ ...thread, viewerCanReply: true }} />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Reply…/ }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Agreed" } });
    fireEvent.click(screen.getByRole("button", { name: "Reply now" }));
    expect(post.mutate).toHaveBeenCalledWith(
      { kind: "reply", threadId: "T_1", body: "Agreed" },
      expect.anything(),
    );
  });
});
