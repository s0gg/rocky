import { describe, expect, it } from "vite-plus/test";
import { findLocalImages, isLocalImagePath, localImagePath, replaceLocalImages } from "./images.ts";

const PR = { owner: "acme", repo: "app.js", number: 7 };
const A = "11111111-1111-4111-8111-111111111111.png";
const B = "22222222-2222-4222-8222-222222222222.webp";

describe("local images", () => {
  it("finds the images a text refers to, each once", () => {
    const text = `![a](${localImagePath(PR, A)}) and <img src="${localImagePath(PR, B)}"> ![a](${localImagePath(PR, A)})`;
    expect(findLocalImages(text)).toEqual([
      { ...PR, name: A },
      { ...PR, name: B },
    ]);
  });

  it("ignores other images and API paths", () => {
    expect(
      findLocalImages(
        "![x](https://github.com/user-attachments/assets/11111111-1111-4111-8111-111111111111) " +
          "/api/repos/acme/app/pulls/7/images/../../state /api/repos/acme/app/pulls/7/images/x.png",
      ),
    ).toEqual([]);
  });

  it("replaces references, including absolute ones to this app", () => {
    const text = `![a](${localImagePath(PR, A)})\n![b](http://127.0.0.1:4747${localImagePath(PR, B)})`;
    expect(replaceLocalImages(text, (image) => `https://up/${image.name}`)).toBe(
      `![a](https://up/${A})\n![b](https://up/${B})`,
    );
  });

  it("recognizes a path that is exactly a local image", () => {
    expect(isLocalImagePath(localImagePath(PR, A))).toBe(true);
    expect(isLocalImagePath(`${localImagePath(PR, A)}/more`)).toBe(false);
    expect(isLocalImagePath("/acme/app/commit/abc")).toBe(false);
  });
});
