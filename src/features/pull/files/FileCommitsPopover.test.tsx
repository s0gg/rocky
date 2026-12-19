/** @vitest-environment happy-dom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { ChangedFile, CommitInfo, FilesResponse } from "../../../../shared/types.ts";
import { useFileCommits, useFiles } from "../../../api/hooks.ts";
import { FileCommitsPopover } from "./FileCommitsPopover.tsx";

vi.mock("../../../api/hooks.ts", () => ({ useFileCommits: vi.fn(), useFiles: vi.fn() }));
vi.mock("@pierre/diffs/react", () => ({
  CodeView: ({ items }: { items: Array<{ fileDiff: { name: string } }> }) => (
    <div data-testid="diff">{items.map((i) => i.fileDiff.name).join(",")}</div>
  ),
}));

const commit = (n: number): CommitInfo => ({
  oid: `${n}`.repeat(40).slice(0, 40),
  messageHeadline: `Commit number ${n}`,
  messageBody: "",
  authoredDate: "2026-12-01T00:00:00Z",
  committedDate: "2026-12-01T00:00:00Z",
  author: { name: "Alice", login: "alice", avatarUrl: null },
  parents: [],
  checks: null,
  additions: 1,
  deletions: 1,
  changedFiles: 2,
});
const commits = [1, 2, 3, 4].map(commit);
const oid = (n: number) => commits[n - 1]!.oid;

vi.mock("../PullContext.tsx", () => ({
  usePullContext: () => ({
    pr: { owner: "acme", repo: "app", number: 1 },
    commits,
    state: { viewedCommits: {} },
  }),
}));

const changed = (path: string, patch?: string): ChangedFile => ({
  path,
  status: "modified",
  additions: 1,
  deletions: 1,
  ...(patch === undefined ? { patch: "@@ -1 +1 @@\n-a\n+b" } : patch ? { patch } : {}),
  blobSha: path,
});

let filesBySha: Record<string, ChangedFile[] | "pending">;

beforeEach(() => {
  // src/a.ts changed in commits 1, 2 and 4.
  vi.mocked(useFileCommits).mockReturnValue({
    data: { files: { "src/a.ts": [oid(1), oid(2), oid(4)], "other.ts": [oid(3)] } },
    isPending: false,
    isError: false,
  } as unknown as ReturnType<typeof useFileCommits>);
  filesBySha = {
    [oid(1)]: [changed("src/a.ts"), changed("other.ts")],
    [oid(2)]: [changed("other.ts"), changed("src/a.ts")],
    [oid(4)]: [changed("src/a.ts", "")],
  };
  vi.mocked(useFiles).mockImplementation((_pr, request) => {
    const files = request?.kind === "commit" ? filesBySha[request.sha] : undefined;
    if (files === "pending" || files === undefined) {
      return { isPending: true, isError: false, data: undefined } as unknown as ReturnType<
        typeof useFiles
      >;
    }
    const data: FilesResponse = { base: "b", head: "h", files, truncated: false };
    return { isPending: false, isError: false, data } as unknown as ReturnType<typeof useFiles>;
  });
});

afterEach(cleanup);

function setup() {
  const onSelectScope = vi.fn();
  render(<FileCommitsPopover path="src/a.ts" onSelectScope={onSelectScope} />);
  fireEvent.click(screen.getByTitle("Commits that changed this file"));
  return { onSelectScope };
}

describe("FileCommitsPopover", () => {
  it("shows the file's change in a commit without leaving the page", () => {
    const { onSelectScope } = setup();
    fireEvent.click(screen.getByRole("button", { name: /Commit number 2/ }));
    expect(onSelectScope).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("Commit number 2");
    expect(dialog.textContent).toContain("2 of 4");
    expect(vi.mocked(useFiles)).toHaveBeenLastCalledWith(
      { owner: "acme", repo: "app", number: 1 },
      { kind: "commit", sha: oid(2) },
    );
    // Only this file's diff, not the rest of the commit.
    expect(screen.getByTestId("diff").textContent).toBe("src/a.ts");
  });

  it("steps through the other commits that changed the file", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: /Commit number 2/ }));
    const older = screen.getByRole("button", { name: "Previous commit" });
    const newer = screen.getByRole("button", { name: "Next commit" });
    fireEvent.click(newer);
    // Commit 3 did not touch the file, so the next one is commit 4.
    expect(screen.getByRole("dialog").textContent).toContain("Commit number 4");
    expect((newer as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "ArrowLeft" });
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "ArrowLeft" });
    expect(screen.getByRole("dialog").textContent).toContain("Commit number 1");
    expect((older as HTMLButtonElement).disabled).toBe(true);
  });

  it("explains when there is no diff to show", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: /Commit number 4/ }));
    expect(screen.queryByTestId("diff")).toBeNull();
    expect(screen.getByRole("dialog").textContent).toContain("No diff available");
  });

  it("waits for the commit to load", () => {
    filesBySha[oid(1)] = "pending";
    setup();
    fireEvent.click(screen.getByRole("button", { name: /Commit number 1/ }));
    expect(screen.queryByTestId("diff")).toBeNull();
    expect(screen.getByRole("dialog").textContent).toContain("Commit number 1");
  });

  it("can still open the whole commit", () => {
    const { onSelectScope } = setup();
    fireEvent.click(screen.getByRole("button", { name: /Commit number 4/ }));
    fireEvent.click(screen.getByRole("button", { name: "Open whole commit" }));
    expect(onSelectScope).toHaveBeenCalledWith({ kind: "range", from: 3, to: 3 });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
