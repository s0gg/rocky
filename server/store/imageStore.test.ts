import { mkdtemp, readdir, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { createImageStore, type ImageStore } from "./imageStore.ts";

const PR = { owner: "acme", repo: "app", number: 7 };
const bytes = (...values: number[]) => new Uint8Array(values);

describe("image store", () => {
  let dir: string;
  let images: ImageStore;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "rocky-images-"));
    images = createImageStore({ dir });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("stores an image and reads it back with its type", async () => {
    const name = await images.add(PR, "image/jpeg", bytes(1, 2, 3));
    expect(name).toMatch(/^[0-9a-f-]{36}\.jpg$/);
    const image = await images.get(PR, name);
    expect(image?.type).toBe("image/jpeg");
    expect([...image!.bytes]).toEqual([1, 2, 3]);
  });

  it("keeps the images of each pull request apart", async () => {
    const name = await images.add(PR, "image/png", bytes(1));
    await expect(images.get({ ...PR, number: 8 }, name)).resolves.toBeNull();
  });

  it("does not read anything but its own images", async () => {
    await expect(images.get(PR, "../../secret.png")).resolves.toBeNull();
    await expect(images.get(PR, "notes.txt")).resolves.toBeNull();
    await expect(images.get({ ...PR, owner: ".." }, "x")).rejects.toThrow(/invalid/i);
  });

  it("remembers where an image was uploaded", async () => {
    const name = await images.add(PR, "image/png", bytes(1));
    await expect(images.uploadedUrl(PR, name)).resolves.toBeNull();
    await images.setUploadedUrl(PR, name, "https://up/1");
    await expect(images.uploadedUrl(PR, name)).resolves.toBe("https://up/1");
  });

  it("removes images together with their uploaded URL", async () => {
    const name = await images.add(PR, "image/png", bytes(1));
    await images.setUploadedUrl(PR, name, "https://up/1");
    await images.remove(PR, [name, "33333333-3333-4333-8333-333333333333.png"]);
    await expect(images.get(PR, name)).resolves.toBeNull();
    expect(await readdir(join(dir, "acme", "app", "7"))).toEqual([]);
  });

  it("prunes old images that are no longer used", async () => {
    const [used, abandoned, recent] = [
      await images.add(PR, "image/png", bytes(1)),
      await images.add(PR, "image/png", bytes(2)),
      await images.add(PR, "image/png", bytes(3)),
    ];
    const old = new Date("2026-01-01T00:00:00Z");
    for (const name of [used, abandoned]) await utimes(join(dir, "acme/app/7", name), old, old);

    await images.prune(PR, { keep: new Set([used]), before: new Date("2026-01-02T00:00:00Z") });

    await expect(images.get(PR, used)).resolves.not.toBeNull();
    await expect(images.get(PR, abandoned)).resolves.toBeNull();
    await expect(images.get(PR, recent)).resolves.not.toBeNull();
  });

  it("has nothing to prune before the first image", async () => {
    await expect(
      images.prune(PR, { keep: new Set(), before: new Date() }),
    ).resolves.toBeUndefined();
  });
});
