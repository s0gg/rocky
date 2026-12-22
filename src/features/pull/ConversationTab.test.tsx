/** @vitest-environment happy-dom */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, useLocation } from "react-router";
import { RouterProvider } from "react-router/dom";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { Actor, PullDetail, Reactable, ReviewThread } from "../../../shared/types.ts";
import { ConversationTab } from "./ConversationTab.tsx";
import { EMPTY_STATE, PullContext } from "./PullContext.tsx";

vi.mock("../../api/hooks.ts", () => ({
  useAddDraft: () => ({ isPending: false, mutate: vi.fn() }),
  usePostComment: () => ({ isPending: false, mutate: vi.fn() }),
}));
vi.mock("../../components/Markdown.tsx", () => ({
  Markdown: ({ html }: { html: string }) => <div>{html}</div>,
}));
vi.mock("./comments/ThreadView.tsx", () => ({
  ThreadView: ({ thread }: { thread: ReviewThread }) => <div>thread {thread.id}</div>,
}));
vi.mock("./comments/Reactions.tsx", () => ({
  ReactionList: ({ subject }: { subject: Reactable }) => (
    <span data-reactions={subject.id}>{subject.reactions.length} reactions</span>
  ),
  ReactionPicker: ({ subject }: { subject: Reactable }) => (
    <button type="button">react to {subject.id}</button>
  ),
}));
vi.mock("./comments/Composer.tsx", () => ({ Composer: () => null }));
vi.mock("./comments/DraftCard.tsx", () => ({ DraftCard: () => null }));

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const actor = (login: string, app = false): Actor => ({
  login,
  avatarUrl: `https://avatars.example/${login}.png`,
  url: app ? `https://github.com/apps/${login}` : `https://github.com/${login}`,
});

function thread(
  id: string,
  author: Actor,
  createdAt: string,
  extra: Partial<ReviewThread> = {},
): ReviewThread {
  return {
    id,
    path: `src/${id}.ts`,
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
    comments: [
      {
        id: `${id}-c`,
        databaseId: null,
        author,
        body: `body of ${id}`,
        bodyHTML: "",
        createdAt,
        url: "",
        state: "SUBMITTED",
        reactions: [],
        viewerCanReact: true,
      },
    ],
    ...extra,
  };
}

const pull = {
  id: "PR_1",
  reactions: [{ content: "HEART", count: 1, viewerHasReacted: false }],
  viewerCanReact: true,
  author: actor("alice"),
  createdAt: "2024-01-01T00:00:00Z",
  bodyHTML: "PR description",
  url: "https://github.com/acme/app/pull/1",
  timeline: [
    {
      kind: "comment",
      id: "c1",
      author: actor("bob"),
      body: "first comment",
      bodyHTML: "first comment",
      createdAt: "2024-01-02T00:00:00Z",
      url: "",
      reactions: [],
      viewerCanReact: true,
    },
    {
      kind: "comment",
      id: "c2",
      author: actor("ci", true),
      body: "coverage report",
      bodyHTML: "coverage report",
      createdAt: "2024-01-04T00:00:00Z",
      url: "",
      reactions: [],
      viewerCanReact: true,
    },
    {
      kind: "review",
      id: "r1",
      author: actor("carol"),
      body: "",
      bodyHTML: "",
      state: "APPROVED",
      createdAt: "2024-01-05T00:00:00Z",
      url: "",
      commitOid: null,
      reactions: [],
      viewerCanReact: true,
    },
  ],
  threads: [
    thread("t1", actor("carol"), "2024-01-03T00:00:00Z"),
    thread("t2", actor("bob"), "2024-01-06T00:00:00Z", { isResolved: true }),
  ],
  reviewRequests: [],
  latestReviews: [],
  labels: [],
  checks: null,
} as unknown as PullDetail;

function Search() {
  return <output aria-label="search">{useLocation().search}</output>;
}

/** Uses a data router like the app (createBrowserRouter), whose navigations are transitions. */
function renderTab(path = "/acme/app/pull/1") {
  const router = createMemoryRouter(
    [
      {
        path: "/:owner/:repo/pull/:number",
        element: (
          <PullContext.Provider
            value={{
              pr: { owner: "acme", repo: "app", number: 1 },
              pull,
              commits: [],
              state: EMPTY_STATE,
            }}
          >
            <ConversationTab />
            <Search />
          </PullContext.Provider>
        ),
      },
    ],
    { initialEntries: [path] },
  );
  return render(<RouterProvider router={router} />);
}

const shown = () =>
  [...document.querySelectorAll("[data-feed-item]")].map((el) => el.getAttribute("data-feed-item"));
const search = () => screen.getByLabelText("search").textContent;

describe("ConversationTab feed", () => {
  it("shows comments, reviews and threads together, oldest first, below the description", () => {
    renderTab();
    expect(screen.getByText("PR description")).toBeTruthy();
    expect(shown()).toEqual(["c1", "t1", "c2", "r1", "t2"]);
    expect(screen.getByText("5 items")).toBeTruthy();
  });

  it("offers reactions on the description, comments and reviews with a body", () => {
    renderTab();
    expect(screen.getByRole("button", { name: "react to PR_1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "react to c1" })).toBeTruthy();
    expect(document.querySelector('[data-reactions="PR_1"]')!.textContent).toBe("1 reactions");
    expect(document.querySelector('[data-reactions="c2"]')).toBeTruthy();
    // r1 is an approval without a body, shown as a single line.
    expect(screen.queryByRole("button", { name: "react to r1" })).toBeNull();
  });

  it("sorts newest first and remembers the choice", () => {
    renderTab();
    fireEvent.change(screen.getByLabelText("Sort"), { target: { value: "newest" } });
    expect(shown()).toEqual(["t2", "r1", "c2", "t1", "c1"]);
    cleanup();
    renderTab();
    expect(shown()).toEqual(["t2", "r1", "c2", "t1", "c1"]);
  });

  it("toggles kinds and keeps the filter in the URL", () => {
    renderTab();
    const reviews = screen.getByRole("button", { name: /Reviews/ });
    expect(reviews.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(reviews);
    expect(reviews.getAttribute("aria-pressed")).toBe("false");
    expect(shown()).toEqual(["c1", "t1", "c2", "t2"]);
    expect(search()).toBe("?show=comment%2Cthread");
    expect(screen.getByText("4 of 5 items")).toBeTruthy();
  });

  it("applies quick successive changes on top of each other", () => {
    renderTab();
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /Comments/ }));
      fireEvent.click(screen.getByRole("button", { name: /Reviews/ }));
      fireEvent.change(screen.getByLabelText("Thread status"), { target: { value: "unresolved" } });
    });
    expect(search()).toBe("?show=thread&threads=unresolved");
    expect(shown()).toEqual(["t1"]);
  });

  it("keeps every typed character in the text filter", () => {
    renderTab();
    const input = screen.getByLabelText("Filter comments") as HTMLInputElement;
    act(() => {
      for (const value of ["f", "fi", "fir"]) fireEvent.change(input, { target: { value } });
    });
    expect(input.value).toBe("fir");
    expect(search()).toBe("?q=fir");
  });

  it("restores filters from the URL", () => {
    renderTab("/acme/app/pull/1?show=thread&threads=unresolved");
    expect(shown()).toEqual(["t1"]);
  });

  it("filters threads by status with counts in the options", () => {
    renderTab();
    const status = screen.getByLabelText("Thread status");
    expect(within(status).getByRole("option", { name: "Unresolved (1)" })).toBeTruthy();
    fireEvent.change(status, { target: { value: "resolved" } });
    expect(shown()).toEqual(["c1", "c2", "r1", "t2"]);
    expect(search()).toBe("?threads=resolved");
  });

  it("filters by author and by text", () => {
    renderTab();
    fireEvent.change(screen.getByLabelText("Author"), { target: { value: "bob" } });
    expect(shown()).toEqual(["c1", "t2"]);
    fireEvent.change(screen.getByLabelText("Filter comments"), { target: { value: "FIRST" } });
    expect(shown()).toEqual(["c1"]);
    expect(search()).toBe("?author=bob&q=FIRST");
  });

  it("hides bots and remembers it", () => {
    renderTab();
    fireEvent.click(screen.getByLabelText("Hide bots"));
    expect(shown()).toEqual(["c1", "t1", "r1", "t2"]);
    cleanup();
    renderTab();
    expect(shown()).not.toContain("c2");
  });

  it("explains an empty result and clears the filters", () => {
    renderTab("/acme/app/pull/1?q=nothing-matches");
    expect(shown()).toEqual([]);
    expect(screen.getByText("Nothing matches these filters.")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Clear filters" })[0]!);
    expect(shown()).toHaveLength(5);
    expect(search()).toBe("");
  });
});
