/** @vitest-environment happy-dom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { DraftInput } from "../../../../shared/types.ts";
import { CommentComposer } from "./CommentComposer.tsx";

interface FakeMutation {
  mutate: ReturnType<typeof vi.fn>;
  isPending: boolean;
  error: Error | null;
}
const mutations = vi.hoisted(() => ({
  addDraft: null as unknown as FakeMutation,
  post: null as unknown as FakeMutation,
}));
vi.mock("../../../api/hooks.ts", () => ({
  pasteAttachment: vi.fn(),
  useRenderMarkdown: () => ({ mutate: vi.fn(), isPending: false, isError: false, data: null }),
  useAddDraft: () => mutations.addDraft,
  usePostComment: () => mutations.post,
}));

const PR = { owner: "acme", repo: "app", number: 7 };
const toInput = (body: string): DraftInput => ({ kind: "reply", threadId: "T", body });

/** A mutation that succeeds at once. */
const succeeding = (): FakeMutation => ({
  mutate: vi.fn((_input: unknown, options?: { onSuccess?: () => void }) => options?.onSuccess?.()),
  isPending: false,
  error: null,
});

beforeEach(() => {
  mutations.addDraft = succeeding();
  mutations.post = succeeding();
});
afterEach(cleanup);

function show(onDone = vi.fn()) {
  render(
    <CommentComposer
      pr={PR}
      toInput={toInput}
      onDone={onDone}
      initialValue="Agreed"
      postLabel="Reply now"
    />,
  );
  return onDone;
}

describe("CommentComposer", () => {
  it("saves a draft", () => {
    const onDone = show();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(mutations.addDraft.mutate).toHaveBeenCalledWith(toInput("Agreed"), expect.anything());
    expect(mutations.post.mutate).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledOnce();
  });

  it("posts to GitHub at once", () => {
    const onDone = show();
    fireEvent.click(screen.getByRole("button", { name: "Reply now" }));
    expect(mutations.post.mutate).toHaveBeenCalledWith(toInput("Agreed"), expect.anything());
    expect(mutations.addDraft.mutate).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledOnce();
  });

  it("keeps the text and tells why posting failed", () => {
    mutations.post = {
      mutate: vi.fn(),
      isPending: false,
      error: new Error("Could not upload a video: too big"),
    };
    const onDone = show();
    expect(screen.getByRole("alert").textContent).toBe("Could not upload a video: too big");
    expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe("Agreed");
    expect(onDone).not.toHaveBeenCalled();
  });

  it("shows that it is posting", () => {
    mutations.post = { mutate: vi.fn(), isPending: true, error: null };
    show();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Posting…" }).disabled).toBe(true);
  });
});
