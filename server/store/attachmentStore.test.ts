import { mkdtemp, readdir, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { createAttachmentStore, type AttachmentStore } from "./attachmentStore.ts";

const PR = { owner: "acme", repo: "app", number: 7 };
const bytes = (...values: number[]) => new Uint8Array(values);

describe("image store", () => {
  let dir: string;
  let attachments: AttachmentStore;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "rocky-images-"));
    attachments = createAttachmentStore({ dir });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("stores an image and reads it back with its type", async () => {
    const name = await attachments.add(PR, "image/jpeg", bytes(1, 2, 3));
    expect(name).toMatch(/^[0-9a-f-]{36}\.jpg$/);
    const image = await attachments.get(PR, name);
    expect(image?.type).toBe("image/jpeg");
    expect([...image!.bytes]).toEqual([1, 2, 3]);
  });

  it("stores a video and reads it back with its type", async () => {
    const name = await attachments.add(PR, "video/quicktime", bytes(4, 5));
    expect(name).toMatch(/^[0-9a-f-]{36}\.mov$/);
    const video = await attachments.get(PR, name);
    expect(video?.type).toBe("video/quicktime");
    expect([...video!.bytes]).toEqual([4, 5]);
    await attachments.setUploadedUrl(PR, name, "https://up/2");
    await expect(attachments.uploadedUrl(PR, name)).resolves.toBe("https://up/2");
  });

  it("keeps the attachments of each pull request apart", async () => {
    const name = await attachments.add(PR, "image/png", bytes(1));
    await expect(attachments.get({ ...PR, number: 8 }, name)).resolves.toBeNull();
  });

  it("does not read anything but its own images", async () => {
    await expect(attachments.get(PR, "../../secret.png")).resolves.toBeNull();
    await expect(attachments.get(PR, "notes.txt")).resolves.toBeNull();
    await expect(attachments.get({ ...PR, owner: ".." }, "x")).rejects.toThrow(/invalid/i);
  });

  it("remembers where an image was uploaded", async () => {
    const name = await attachments.add(PR, "image/png", bytes(1));
    await expect(attachments.uploadedUrl(PR, name)).resolves.toBeNull();
    await attachments.setUploadedUrl(PR, name, "https://up/1");
    await expect(attachments.uploadedUrl(PR, name)).resolves.toBe("https://up/1");
  });

  it("removes images together with their uploaded URL", async () => {
    const name = await attachments.add(PR, "image/png", bytes(1));
    await attachments.setUploadedUrl(PR, name, "https://up/1");
    await attachments.remove(PR, [name, "33333333-3333-4333-8333-333333333333.png"]);
    await expect(attachments.get(PR, name)).resolves.toBeNull();
    expect(await readdir(join(dir, "acme", "app", "7"))).toEqual([]);
  });

  it("prunes old images that are no longer used", async () => {
    const [used, abandoned, recent] = [
      await attachments.add(PR, "image/png", bytes(1)),
      await attachments.add(PR, "image/png", bytes(2)),
      await attachments.add(PR, "image/png", bytes(3)),
    ];
    const old = new Date("2026-01-01T00:00:00Z");
    for (const name of [used, abandoned]) await utimes(join(dir, "acme/app/7", name), old, old);

    await attachments.prune(PR, {
      keep: new Set([used]),
      before: new Date("2026-01-02T00:00:00Z"),
    });

    await expect(attachments.get(PR, used)).resolves.not.toBeNull();
    await expect(attachments.get(PR, abandoned)).resolves.toBeNull();
    await expect(attachments.get(PR, recent)).resolves.not.toBeNull();
  });

  it("has nothing to prune before the first image", async () => {
    await expect(
      attachments.prune(PR, { keep: new Set(), before: new Date() }),
    ).resolves.toBeUndefined();
  });
});
