/** @vitest-environment happy-dom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { ChangedFile } from "../../../../shared/types.ts";
import { buildReviewModel } from "../../../lib/reviewModel.ts";
import { TreeRowMenu } from "./TreeRowMenu.tsx";

const TWO_HUNKS = "@@ -1 +1 @@\n-a\n+b\n@@ -9 +9 @@\n-c\n+d";
const file = (path: string): ChangedFile => ({
  path,
  status: "modified",
  additions: 2,
  deletions: 2,
  patch: TWO_HUNKS,
  blobSha: path,
});

const model = buildReviewModel(["src/a.ts", "src/b.ts", "src/c.ts"].map(file));
const files = model.files;
const ids = (...paths: string[]) =>
  paths.flatMap((p) => model.fileByPath.get(p)!.units.map((u) => u.id));
const viewedOf = (unitIds: string[]) => Object.fromEntries(unitIds.map((id) => [id, "x"]));
const anchorRect = { top: 100, bottom: 120, left: 280, right: 300, width: 20, height: 20 };

afterEach(cleanup);

function renderMenu(props: Partial<Parameters<typeof TreeRowMenu>[0]> = {}) {
  const onSetViewed = vi.fn();
  const close = vi.fn();
  render(
    <TreeRowMenu
      item={{ kind: "directory", path: "src/", name: "src" }}
      anchorRect={anchorRect}
      files={files}
      viewed={{}}
      onSetViewed={onSetViewed}
      close={close}
      {...props}
    />,
  );
  return { onSetViewed, close };
}

describe("TreeRowMenu", () => {
  it("marks every file in a folder as viewed", () => {
    const { onSetViewed, close } = renderMenu({ viewed: viewedOf(ids("src/a.ts")) });
    expect(screen.getByRole("menu", { name: "src/" })).toBeTruthy();
    expect(screen.getByText("1 of 3 files viewed")).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "Mark folder as viewed" }));
    expect(onSetViewed).toHaveBeenCalledWith(ids("src/a.ts", "src/b.ts", "src/c.ts"), true);
    expect(close).toHaveBeenCalled();
  });

  it("unmarks a folder", () => {
    const all = ids("src/a.ts", "src/b.ts", "src/c.ts");
    const { onSetViewed } = renderMenu({ viewed: viewedOf(all) });
    expect(screen.queryByRole("menuitem", { name: "Mark folder as viewed" })).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: "Mark folder as not viewed" }));
    expect(onSetViewed).toHaveBeenCalledWith(all, false);
  });

  it("offers only what changes something", () => {
    renderMenu();
    expect(screen.getAllByRole("menuitem").map((el) => el.textContent)).toEqual([
      "Mark folder as viewed",
    ]);
  });

  it("works on a single file", () => {
    const { onSetViewed } = renderMenu({
      item: { kind: "file", path: "src/b.ts", name: "b.ts" },
      files: [model.fileByPath.get("src/b.ts")!],
      viewed: viewedOf(ids("src/b.ts").slice(0, 1)),
    });
    expect(screen.getByText("1 of 2 hunks viewed")).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "Mark file as viewed" }));
    expect(onSetViewed).toHaveBeenCalledWith(ids("src/b.ts"), true);
  });

  it("takes focus and moves between items with the arrow keys", () => {
    renderMenu({ viewed: viewedOf(ids("src/a.ts")) });
    const [first, second] = screen.getAllByRole("menuitem");
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(second);
  });

  it("renders outside the tree, marked as part of its menu", () => {
    renderMenu();
    const menu = screen.getByRole("menu");
    expect(menu.closest("[data-file-tree-context-menu-root='true']")).toBeTruthy();
    expect(menu.parentElement?.parentElement).toBe(document.body);
  });
});
