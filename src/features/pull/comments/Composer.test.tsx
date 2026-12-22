/** @vitest-environment happy-dom */
import { act, cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { pasteAttachment } from "../../../api/hooks.ts";
import { Composer } from "./Composer.tsx";

vi.mock("../../../api/hooks.ts", () => ({
  pasteAttachment: vi.fn(),
  useRenderMarkdown: () => ({ mutate: vi.fn(), isPending: false, isError: false, data: null }),
}));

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
});
