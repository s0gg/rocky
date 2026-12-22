/** @vitest-environment happy-dom */
import { act, cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { localAttachmentPath } from "../../../../shared/attachments.ts";
import { pasteAttachment } from "../../../api/hooks.ts";
import { Composer } from "./Composer.tsx";

const rendered = vi.hoisted(() => ({ html: "" }));
vi.mock("../../../api/hooks.ts", () => ({
  pasteAttachment: vi.fn(),
  useRenderMarkdown: () => ({
    mutate: vi.fn(),
    isPending: false,
    isError: false,
    data: { html: rendered.html },
  }),
}));

const PR = { owner: "acme", repo: "app", number: 7 };

afterEach(cleanup);

describe("Composer", () => {
  it("cannot be saved until a pasted image is stored", async () => {
    let finish!: (value: { path: string }) => void;
    vi.mocked(pasteAttachment).mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const onSubmit = vi.fn();
    render(<Composer pr={{ owner: "acme", repo: "app", number: 7 }} onSubmit={onSubmit} />);
    const textarea = screen.getByRole("textbox");
    const save = screen.getByRole<HTMLButtonElement>("button", { name: "Save draft" });

    fireEvent(
      textarea,
      createEvent.paste(textarea, {
        clipboardData: {
          files: [new File(["x"], "x.png", { type: "image/png" })],
          getData: () => "",
        },
      }),
    );
    expect(save.disabled).toBe(true);
    fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });
    expect(onSubmit).not.toHaveBeenCalled();

    await act(async () => finish({ path: "/img/1.png" }));
    fireEvent.click(save);
    expect(onSubmit).toHaveBeenCalledWith("![image](/img/1.png)");
  });

  it("takes dropped files", async () => {
    vi.mocked(pasteAttachment).mockResolvedValue({ path: "/vid/1.mp4" });
    const onSubmit = vi.fn();
    render(<Composer pr={PR} onSubmit={onSubmit} />);
    const textarea = screen.getByRole("textbox");
    const files = [new File(["x"], "x.mp4", { type: "video/mp4" })];
    fireEvent(textarea, createEvent.drop(textarea, { dataTransfer: { files, types: ["Files"] } }));
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(onSubmit).toHaveBeenCalledWith("/vid/1.mp4");
  });

  it("shows added videos as players in the preview", () => {
    const video = localAttachmentPath(PR, "33333333-3333-4333-8333-333333333333.mp4");
    const image = localAttachmentPath(PR, "11111111-1111-4111-8111-111111111111.png");
    rendered.html = `<p dir="auto">Steps:</p>\n<p dir="auto">${video}</p>\n<p dir="auto">${image}</p><p>See ${video}</p>`;
    const { container } = render(<Composer pr={PR} initialValue="x" onSubmit={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));

    const players = container.querySelectorAll("video");
    expect(players).toHaveLength(1);
    expect(players[0]!.getAttribute("src")).toBe(video);
    expect(players[0]!.hasAttribute("controls")).toBe(true);
    // An image's path is only text, and so is a video's in the middle of a sentence.
    expect(container.textContent).toContain(image);
    expect(container.textContent).toContain(`See ${video}`);
  });
});
