/** @vitest-environment happy-dom */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { ChangedFile } from "../../../../shared/types.ts";
import { buildReviewModel } from "../../../lib/reviewModel.ts";
import { TestsPopover } from "./TestsPopover.tsx";

vi.mock("../PullContext.tsx", () => ({
  usePullContext: () => ({ pr: { owner: "acme", repo: "app", number: 1 } }),
}));

const fetchMock = vi.fn<(url: string) => Promise<Response>>();
beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

const text = (body: string) => new Response(body, { headers: { "content-type": "text/plain" } });

const SOURCE = [
  'describe("cart", () => {',
  '  it("adds", () => {',
  "    add();",
  "  });",
  '  it("is new", () => {',
  "    check();",
  "  });",
  "});",
  ...Array.from({ length: 10 }, () => ""),
  'it.skip("far away", () => {});',
].join("\n");

const PATCH = [
  "@@ -1,5 +1,8 @@",
  ' describe("cart", () => {',
  '   it("adds", () => {',
  "-    old();",
  "+    add();",
  "   });",
  '+  it("is new", () => {',
  "+    check();",
  "+  });",
  " });",
].join("\n");

function setup(overrides: Partial<ChangedFile> = {}) {
  const review = buildReviewModel([
    {
      path: "src/cart.test.ts",
      status: "modified",
      additions: 4,
      deletions: 1,
      patch: PATCH,
      blobSha: "b",
      ...overrides,
    },
  ]);
  const onShowLine = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <TestsPopover model={review.files[0]!} head="abc" onShowLine={onShowLine} />
    </QueryClientProvider>,
  );
  return { onShowLine, unitId: review.unitOrder[0]! };
}
const open = async () => {
  fireEvent.click(await screen.findByRole("button", { name: /tests? in this file/ }));
  return screen.getByRole("dialog");
};

describe("TestsPopover", () => {
  it("lists the file's tests as a tree and tells what the diff does to them", async () => {
    fetchMock.mockResolvedValue(text(SOURCE));
    setup();
    const dialog = await open();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/repos/acme/app/contents/abc?path=src%2Fcart.test.ts",
      expect.anything(),
    );
    expect(dialog.textContent).toContain("3 tests · 1 new · 1 changed");
    const group = within(dialog).getByText("cart").closest("li")!;
    const items = within(group).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual(["addschanged", "is newnew"]);
    const last = within(dialog).getByText("far away").closest("li")!;
    expect(group.contains(last)).toBe(false);
    expect(last.textContent).toBe("far awayskipped");
  });

  it("goes to a test in the diff, and only offers it for tests that are there", async () => {
    fetchMock.mockResolvedValue(text(SOURCE));
    const { onShowLine, unitId } = setup();
    const dialog = await open();
    expect(within(dialog).queryByRole("button", { name: "far away" })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "is new" }));
    expect(onShowLine).toHaveBeenCalledWith(unitId, "RIGHT", 5);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("reads new files from the diff, where marking every test as new says nothing", async () => {
    const lines = SOURCE.split("\n");
    setup({
      status: "added",
      patch: [`@@ -0,0 +1,${lines.length} @@`, ...lines.map((line) => `+${line}`)].join("\n"),
    });
    const dialog = await open();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(dialog.textContent).toContain("3 tests");
    expect(dialog.textContent).not.toContain("new ·");
    expect(within(dialog).getByText("adds").closest("li")!.textContent).toBe("adds");
  });

  it("goes to the old lines of a deleted file", async () => {
    const { onShowLine, unitId } = setup({
      status: "removed",
      patch: '@@ -1,1 +0,0 @@\n-it("gone", () => {});',
    });
    const dialog = await open();
    fireEvent.click(within(dialog).getByRole("button", { name: "gone" }));
    expect(onShowLine).toHaveBeenCalledWith(unitId, "LEFT", 1);
  });

  it("shows nothing for files without tests", async () => {
    fetchMock.mockResolvedValue(text("export const helper = 1;"));
    setup();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole("button")).toBeNull());
  });

  it("does not read files that cannot have tests", () => {
    setup({ path: "src/cart.ts" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says so when the file could not be read", async () => {
    fetchMock.mockResolvedValue(Response.json({ error: "Rate limited" }, { status: 429 }));
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "Could not list the tests" }));
    expect(screen.getByRole("alert").textContent).toContain("Rate limited");
  });
});
