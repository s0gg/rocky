/** @vitest-environment happy-dom */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { localAttachmentPath } from "../../../../shared/attachments.ts";
import type { Draft } from "../../../../shared/types.ts";
import { DraftCard } from "./DraftCard.tsx";

const PR = vi.hoisted(() => ({ owner: "acme", repo: "app", number: 7 }));
vi.mock("../../../api/hooks.ts", () => ({
  useUpdateDraft: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteDraft: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("../PullContext.tsx", () => ({ usePullContext: () => ({ pr: PR }) }));

afterEach(cleanup);

const draft = (body: string): Draft => ({
  id: "d1",
  kind: "comment",
  body,
  createdAt: "",
  updatedAt: "",
});

describe("DraftCard", () => {
  it("shows pasted images in place of their Markdown", () => {
    const path = localAttachmentPath(PR, "11111111-1111-4111-8111-111111111111.png");
    const { container } = render(<DraftCard draft={draft(`See ![the bug](${path}) here`)} />);
    expect(screen.getByRole("img", { name: "the bug" }).getAttribute("src")).toBe(path);
    expect(container.textContent).toContain("See  here");
  });

  it("shows a video that stands on its own line as a player", () => {
    const path = localAttachmentPath(PR, "33333333-3333-4333-8333-333333333333.mp4");
    const { container } = render(<DraftCard draft={draft(`Steps:\n\n${path}\n\nDone`)} />);
    const video = container.querySelector("video");
    expect(video?.getAttribute("src")).toBe(path);
    expect(video?.hasAttribute("controls")).toBe(true);
    // The player takes a line of its own, so the line break after it is not shown again.
    expect(video?.parentElement?.textContent).toBe("Steps:\n\n\nDone");
  });

  it("leaves a video's path that is part of a sentence, which GitHub shows as a link", () => {
    const path = localAttachmentPath(PR, "33333333-3333-4333-8333-333333333333.mp4");
    const { container } = render(<DraftCard draft={draft(`See ${path} here`)} />);
    expect(container.querySelector("video")).toBeNull();
    expect(container.textContent).toContain(path);
  });

  it("shows an image pasted right after other text", () => {
    const path = localAttachmentPath(PR, "11111111-1111-4111-8111-111111111111.png");
    render(<DraftCard draft={draft(`Before:![image](${path})`)} />);
    expect(screen.getByRole("img", { name: "image" }).getAttribute("src")).toBe(path);
  });

  it("leaves other Markdown as written", () => {
    const body = "**bold** ![x](https://example.com/x.png)";
    const { container } = render(<DraftCard draft={draft(body)} />);
    expect(container.textContent).toContain(body);
    expect(screen.queryByRole("img", { name: "x" })).toBeNull();
  });
});
