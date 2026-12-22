import { describe, expect, it } from "vite-plus/test";
import {
  attachmentKind,
  attachmentProblem,
  findLocalAttachments,
  isLocalAttachmentPath,
  localAttachmentPath,
  MAX_IMAGE_BYTES,
  MAX_VIDEO_BYTES,
  replaceLocalAttachments,
} from "./attachments.ts";

const PR = { owner: "acme", repo: "app.js", number: 7 };
const A = "11111111-1111-4111-8111-111111111111.png";
const B = "22222222-2222-4222-8222-222222222222.webp";

describe("local images", () => {
  it("finds the images a text refers to, each once", () => {
    const text = `![a](${localAttachmentPath(PR, A)}) and <img src="${localAttachmentPath(PR, B)}"> ![a](${localAttachmentPath(PR, A)})`;
    expect(findLocalAttachments(text)).toEqual([
      { ...PR, name: A },
      { ...PR, name: B },
    ]);
  });

  it("ignores other images and API paths", () => {
    expect(
      findLocalAttachments(
        "![x](https://github.com/user-attachments/assets/11111111-1111-4111-8111-111111111111) " +
          "/api/repos/acme/app/pulls/7/images/../../state /api/repos/acme/app/pulls/7/images/x.png",
      ),
    ).toEqual([]);
  });

  it("replaces references, including absolute ones to this app", () => {
    const text = `![a](${localAttachmentPath(PR, A)})\n![b](http://127.0.0.1:4747${localAttachmentPath(PR, B)})`;
    expect(replaceLocalAttachments(text, (image) => `https://up/${image.name}`)).toBe(
      `![a](https://up/${A})\n![b](https://up/${B})`,
    );
  });

  it("recognizes a path that is exactly a local image", () => {
    expect(isLocalAttachmentPath(localAttachmentPath(PR, A))).toBe(true);
    expect(isLocalAttachmentPath(`${localAttachmentPath(PR, A)}/more`)).toBe(false);
    expect(isLocalAttachmentPath("/acme/app/commit/abc")).toBe(false);
  });
});

describe("videos", () => {
  const VIDEO = "33333333-3333-4333-8333-333333333333.mp4";

  it("finds videos, which are referred to by their bare path", () => {
    const text = `Before\n\n${localAttachmentPath(PR, VIDEO)}\n\nAfter`;
    expect(findLocalAttachments(text)).toEqual([{ ...PR, name: VIDEO }]);
    expect(isLocalAttachmentPath(localAttachmentPath(PR, VIDEO))).toBe(true);
  });

  it.each([
    ["image/png", "image"],
    ["image/webp", "image"],
    ["video/mp4", "video"],
    ["video/quicktime", "video"],
    ["video/webm", "video"],
    ["video/x-matroska", null],
    ["image/svg+xml", null],
  ])("sorts %s as %s", (type, kind) => {
    expect(attachmentKind(type)).toBe(kind);
  });

  it("tells the kind of a stored file from its name", () => {
    expect(attachmentKind(VIDEO)).toBe("video");
    expect(attachmentKind("x/11111111-1111-4111-8111-111111111111.mov")).toBe("video");
    expect(attachmentKind(A)).toBe("image");
  });
});

describe("attachmentProblem", () => {
  it("allows images up to 10 MB and videos up to 100 MB", () => {
    expect(attachmentProblem({ type: "image/png", size: MAX_IMAGE_BYTES })).toBeNull();
    expect(attachmentProblem({ type: "video/mp4", size: MAX_VIDEO_BYTES })).toBeNull();
    expect(attachmentProblem({ type: "image/png", size: MAX_IMAGE_BYTES + 1 })).toMatch(
      /Images can be at most 10 MB/,
    );
    expect(attachmentProblem({ type: "video/webm", size: MAX_VIDEO_BYTES + 1 })).toMatch(
      /Videos can be at most 100 MB/,
    );
  });

  it("names the types that can be added", () => {
    expect(attachmentProblem({ type: "video/x-msvideo", size: 1 })).toBe(
      "Only PNG, JPEG, GIF and WebP images and MP4, MOV and WebM videos can be added.",
    );
  });
});
