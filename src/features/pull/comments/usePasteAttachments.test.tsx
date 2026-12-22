/** @vitest-environment happy-dom */
import { act, cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { MAX_IMAGE_BYTES, MAX_VIDEO_BYTES } from "../../../../shared/attachments.ts";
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
          onDragOver={paste.onDragOver}
          onDrop={paste.onDrop}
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

/** Drops files (or text); returns whether the browser's own drop was prevented. */
function drop(files: File[], types = files.length ? ["Files"] : ["text/plain"]): boolean {
  const target = screen.getByRole("textbox");
  const over = createEvent.dragOver(target, { dataTransfer: { files, types } });
  fireEvent(target, over);
  const event = createEvent.drop(target, { dataTransfer: { files, types } });
  fireEvent(target, event);
  expect(over.defaultPrevented).toBe(event.defaultPrevented);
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
  describe("videos", () => {
    const video = (type = "video/mp4", size = 1) => file(type, size);

    it("puts a video's path alone in its paragraph, which GitHub shows as a player", async () => {
      render(<Field initial="before after" />);
      area().setSelectionRange(7, 7);
      const clip = video();
      expect(paste([clip])).toBe(true);
      expect(pasteAttachment).toHaveBeenCalledWith(PR, clip);
      expect(value()).toMatch(/^before \n\n!\[Saving video… \d+\]\(\)\n\nafter$/);

      await settle(() => uploads[0]!.resolve("/vid/1.mp4"));
      expect(value()).toBe("before \n\n/vid/1.mp4\n\nafter");
      expect(area().selectionStart).toBe("before \n\n/vid/1.mp4".length);
    });

    it.each([
      ["", 0, "/vid/1.mp4"],
      ["a\n\n", 3, "a\n\n/vid/1.mp4"],
      ["a\nb", 2, "a\n\n/vid/1.mp4\n\nb"],
      ["a\n", 2, "a\n\n/vid/1.mp4"],
      ["\n\nb", 0, "/vid/1.mp4\n\nb"],
    ])("adds only the blank lines that %j at %i needs", async (initial, at, expected) => {
      render(<Field initial={initial} />);
      area().setSelectionRange(at, at);
      paste([video()]);
      await settle(() => uploads[0]!.resolve("/vid/1.mp4"));
      expect(value()).toBe(expected);
    });

    it("separates a video from the images pasted with it", async () => {
      render(<Field />);
      paste([file(), video("video/webm"), file()]);
      await settle(() => {
        uploads[0]!.resolve("/img/1.png");
        uploads[1]!.resolve("/vid/2.webm");
        uploads[2]!.resolve("/img/3.png");
      });
      expect(value()).toBe("![image](/img/1.png)\n\n/vid/2.webm\n\n![image](/img/3.png)");
    });

    it("allows videos up to 100 MB", () => {
      render(<Field />);
      paste([video("video/quicktime", MAX_IMAGE_BYTES + 1)]);
      expect(pasteAttachment).toHaveBeenCalledOnce();
      paste([video("video/mp4", MAX_VIDEO_BYTES + 1)]);
      expect(screen.getByRole("alert").textContent).toBe("Videos can be at most 100 MB.");
      expect(pasteAttachment).toHaveBeenCalledOnce();
    });

    it("refuses video types GitHub does not take", () => {
      render(<Field />);
      expect(paste([video("video/x-msvideo")])).toBe(true);
      expect(screen.getByRole("alert").textContent).toMatch(/MP4, MOV and WebM videos/);
      expect(pasteAttachment).not.toHaveBeenCalled();
    });
  });

  describe("dropping files", () => {
    it("adds dropped images and videos like pasted ones", async () => {
      render(<Field initial="text" />);
      area().setSelectionRange(4, 4);
      expect(drop([file(), file("video/mp4")])).toBe(true);
      expect(pasteAttachment).toHaveBeenCalledTimes(2);
      await settle(() => {
        uploads[0]!.resolve("/img/1.png");
        uploads[1]!.resolve("/vid/2.mp4");
      });
      expect(value()).toBe("text\n\n![image](/img/1.png)\n\n/vid/2.mp4");
    });

    it("tells why other files cannot be added, instead of opening them", () => {
      render(<Field />);
      expect(drop([file("application/pdf")])).toBe(true);
      expect(screen.getByRole("alert").textContent).toMatch(/Only PNG/);
      expect(pasteAttachment).not.toHaveBeenCalled();
    });

    it("leaves dropped text to the browser", () => {
      render(<Field />);
      expect(drop([])).toBe(false);
      expect(pasteAttachment).not.toHaveBeenCalled();
    });
  });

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
