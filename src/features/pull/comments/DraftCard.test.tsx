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

  it("leaves other Markdown as written", () => {
    const body = "**bold** ![x](https://example.com/x.png)";
    const { container } = render(<DraftCard draft={draft(body)} />);
    expect(container.textContent).toContain(body);
    expect(screen.queryByRole("img", { name: "x" })).toBeNull();
  });
});
