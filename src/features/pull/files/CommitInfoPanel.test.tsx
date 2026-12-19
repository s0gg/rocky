/** @vitest-environment happy-dom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { CommitInfo } from "../../../../shared/types.ts";
import { CommitInfoPanel } from "./CommitInfoPanel.tsx";

const commit = (n: number, messageBody = ""): CommitInfo => ({
  oid: `${n}`.repeat(40).slice(0, 40),
  messageHeadline: `Commit number ${n}`,
  messageBody,
  authoredDate: "2026-12-01T00:00:00Z",
  committedDate: "2026-12-01T00:00:00Z",
  author: { name: "Alice Doe", login: n === 3 ? null : "alice", avatarUrl: null },
  parents: [],
  checks: null,
  additions: 10 + n,
  deletions: n,
  changedFiles: n,
});
const commits = [
  commit(1, "First body"),
  commit(2, "Why this change\n\nFixes #12"),
  commit(3),
  commit(4, "Last body"),
];
const repo = { owner: "acme", repo: "app" };

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function show(from: number, to: number) {
  const onShowCommit = vi.fn();
  render(
    <CommitInfoPanel
      commits={commits}
      from={from}
      to={to}
      repo={repo}
      onShowCommit={onShowCommit}
    />,
  );
  return onShowCommit;
}

describe("CommitInfoPanel for one commit", () => {
  it("shows the commit's message, author and stats", () => {
    show(1, 1);
    expect(screen.getByText("Commit 2 of 4")).toBeTruthy();
    expect(screen.getByText("Commit number 2")).toBeTruthy();
    const body = screen.getByTestId("commit-body");
    expect(body.textContent).toBe("Why this change\n\nFixes #12");
    expect(screen.getByRole("link", { name: "#12" }).getAttribute("href")).toBe(
      "https://github.com/acme/app/issues/12",
    );
    expect(screen.getByText("alice")).toBeTruthy();
    expect(screen.getByText("+12")).toBeTruthy();
    expect(screen.getByText("2 files")).toBeTruthy();
    expect(screen.getByText("2222222")).toBeTruthy();
  });

  it("falls back to the author name and shows no body when there is none", () => {
    show(2, 2);
    expect(screen.getByText("Alice Doe")).toBeTruthy();
    expect(screen.queryByTestId("commit-body")).toBeNull();
  });

  it("steps to the previous and next commit", () => {
    const onShowCommit = show(1, 1);
    fireEvent.click(screen.getByRole("button", { name: "Previous commit" }));
    expect(onShowCommit).toHaveBeenLastCalledWith(0);
    fireEvent.click(screen.getByRole("button", { name: "Next commit" }));
    expect(onShowCommit).toHaveBeenLastCalledWith(2);
  });

  it("disables stepping past either end", () => {
    show(0, 0);
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Previous commit" }).disabled,
    ).toBe(true);
    cleanup();
    show(3, 3);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Next commit" }).disabled).toBe(
      true,
    );
  });

  it("collapses to the headline and remembers it", () => {
    show(1, 1);
    fireEvent.click(screen.getByRole("button", { name: "Hide commit details" }));
    expect(screen.queryByTestId("commit-body")).toBeNull();
    expect(screen.getByText("Commit number 2")).toBeTruthy();
    cleanup();
    show(1, 1);
    expect(screen.queryByTestId("commit-body")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show commit details" }));
    expect(screen.getByTestId("commit-body")).toBeTruthy();
  });
});

describe("CommitInfoPanel for a range", () => {
  it("lists every commit in the range", () => {
    show(1, 3);
    expect(screen.getByText("Commits 2–4 of 4")).toBeTruthy();
    for (const n of [2, 3, 4]) expect(screen.getByText(`Commit number ${n}`)).toBeTruthy();
    expect(screen.queryByText("Commit number 1")).toBeNull();
    expect(screen.queryByRole("button", { name: "Previous commit" })).toBeNull();
  });

  it("expands a commit's message on demand", () => {
    show(1, 3);
    expect(screen.queryByTestId("commit-body")).toBeNull();
    const toggle = screen.getByRole("button", { name: "Show message of commit 4" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByTestId("commit-body").textContent).toBe("Last body");
    // Commit 3 has no body to show.
    expect(screen.queryByRole("button", { name: "Show message of commit 3" })).toBeNull();
  });

  it("expands or folds every message at once", () => {
    show(1, 3);
    fireEvent.click(screen.getByRole("button", { name: "Expand all messages" }));
    expect(screen.getAllByTestId("commit-body")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Collapse all messages" }));
    expect(screen.queryByTestId("commit-body")).toBeNull();
  });

  it("narrows the view to one commit of the range", () => {
    const onShowCommit = show(1, 3);
    fireEvent.click(screen.getByRole("button", { name: "Show only commit 3" }));
    expect(onShowCommit).toHaveBeenCalledWith(2);
  });
});
