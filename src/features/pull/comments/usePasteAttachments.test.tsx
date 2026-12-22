/** @vitest-environment happy-dom */
import { act, cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { MAX_IMAGE_BYTES } from "../../../../shared/attachments.ts";
import { pasteAttachment } from "../../../api/hooks.ts";
import { usePasteAttachments } from "./usePasteAttachments.ts";

vi.mock("../../../api/hooks.ts", () => ({ pasteAttachment: vi.fn() }));

const PR = { owner: "acme", repo: "app", number: 7 };

function Field({ initial = "" }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  const [shown, setShown] = useState(true);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const paste = usePasteAttachments({ pr: PR, textarea, setValue });
  return (
    <>
      {shown && (
        <textarea
          ref={textarea}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onPaste={paste.onPaste}
        />
      )}
      <output>{value}</output>
      <button type="button" onClick={() => setShown(false)}>
        Hide
      </button>
      {paste.isPending && <p>Pending</p>}
      {paste.error && <p role="alert">{paste.error}</p>}
    </>
  );
}

const file = (type = "image/png", size = 1) => new File([new Uint8Array(size)], "x", { type });

/** Pastes files (and text); returns whether the browser's own paste was prevented. */
function paste(files: File[], text: Record<string, string> = {}): boolean {
  const target = screen.getByRole("textbox");
  const event = createEvent.paste(target, {
    clipboardData: { files, getData: (type: string) => text[type] ?? "" },
  });
  fireEvent(target, event);
  return event.defaultPrevented;
}

const area = () => screen.getByRole<HTMLTextAreaElement>("textbox");
const value = () => screen.getByRole("status").textContent;

let uploads: Array<{ resolve: (path: string) => void; reject: (error: Error) => void }>;
const settle = (fn: () => void) =>
  act(async () => {
    fn();
    await Promise.resolve();
  });

beforeEach(() => {
  uploads = [];
  vi.mocked(pasteAttachment).mockImplementation(
    () =>
      new Promise((resolve, reject) => {
        uploads.push({ resolve: (path) => resolve({ path }), reject });
      }),
  );
});

afterEach(() => {
  cleanup();
  vi.mocked(pasteAttachment).mockReset();
});

describe("usePasteAttachments", () => {
  it("stores a pasted image and refers to it at the cursor", async () => {
    render(<Field initial="before after" />);
    area().setSelectionRange(7, 7);
    const image = file();

    expect(paste([image])).toBe(true);
    expect(pasteAttachment).toHaveBeenCalledWith(PR, image);
    expect(value()).toMatch(/^before !\[Saving image… \d+\]\(\)after$/);
    expect(screen.queryByText("Pending")).not.toBeNull();

    await settle(() => uploads[0]!.resolve("/img/1.png"));
    expect(value()).toBe("before ![image](/img/1.png)after");
    expect(area().value).toBe(value());
    expect(area().selectionStart).toBe("before ![image](/img/1.png)".length);
    expect(screen.queryByText("Pending")).toBeNull();
  });

  it("replaces the selected text", async () => {
    render(<Field initial="a OLD b" />);
    area().setSelectionRange(2, 5);
    paste([file()]);
    await settle(() => uploads[0]!.resolve("/img/1.png"));
    expect(value()).toBe("a ![image](/img/1.png) b");
  });

  it("keeps the order of several images, whichever is stored first", async () => {
    render(<Field />);
    paste([file(), file("image/jpeg")]);
    await settle(() => uploads[1]!.resolve("/img/2.jpg"));
    expect(screen.queryByText("Pending")).not.toBeNull();
    await settle(() => uploads[0]!.resolve("/img/1.png"));
    expect(value()).toBe("![image](/img/1.png)\n![image](/img/2.jpg)");
  });

  it("keeps what is typed in the meantime", async () => {
    render(<Field />);
    paste([file()]);
    fireEvent.change(area(), { target: { value: `${area().value} typed` } });
    await settle(() => uploads[0]!.resolve("/img/1.png"));
    expect(value()).toBe("![image](/img/1.png) typed");
  });

  it("finishes while the text field is not shown (preview)", async () => {
    render(<Field />);
    paste([file()]);
    fireEvent.click(screen.getByRole("button", { name: "Hide" }));
    await settle(() => uploads[0]!.resolve("/img/1.png"));
    expect(value()).toBe("![image](/img/1.png)");
  });

  it("removes the placeholder and tells why when an image is refused", async () => {
    render(<Field initial="text" />);
    area().setSelectionRange(4, 4);
    paste([file()]);
    await settle(() => uploads[0]!.reject(new Error("Needs write access.")));
    expect(value()).toBe("text");
    expect(screen.getByRole("alert").textContent).toBe("Needs write access.");

    paste([file()]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("refuses unsupported and oversized images without storing them", () => {
    render(<Field />);
    expect(paste([file("image/bmp")])).toBe(true);
    expect(screen.getByRole("alert").textContent).toMatch(/PNG, JPEG, GIF and WebP/);
    paste([file("image/png", MAX_IMAGE_BYTES + 1)]);
    expect(screen.getByRole("alert").textContent).toMatch(/10 MB/);
    expect(pasteAttachment).not.toHaveBeenCalled();
    expect(value()).toBe("");
  });

  it("leaves other pastes to the browser", () => {
    render(<Field />);
    expect(paste([], { "text/plain": "hello" })).toBe(false);
    expect(paste([file("application/pdf")])).toBe(false);
    expect(pasteAttachment).not.toHaveBeenCalled();
  });

  it("prefers formatted text over its picture (cells copied from a spreadsheet)", () => {
    render(<Field />);
    expect(paste([file()], { "text/plain": "1\t2", "text/html": "<table></table>" })).toBe(false);
    expect(pasteAttachment).not.toHaveBeenCalled();
  });

  it("takes an image copied from a web page, which comes with HTML only", () => {
    render(<Field />);
    expect(paste([file()], { "text/html": '<img src="x">' })).toBe(true);
    expect(pasteAttachment).toHaveBeenCalledOnce();
  });
});
