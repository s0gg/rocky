import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createDiskCache } from "./cache.ts";

describe("disk cache", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "rocky-cache-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("returns undefined for a missing key", async () => {
    await expect(createDiskCache({ dir }).get("nope")).resolves.toBeUndefined();
  });

  it("stores and reads values, also from a new instance", async () => {
    await createDiskCache({ dir }).set("commit:abc", { files: [1, 2] });
    await expect(createDiskCache({ dir }).get("commit:abc")).resolves.toEqual({ files: [1, 2] });
  });

  it("loads a value only once, even for concurrent requests", async () => {
    const cache = createDiskCache({ dir });
    const loader = vi.fn(async () => "value");
    const results = await Promise.all([cache.getOrLoad("k", loader), cache.getOrLoad("k", loader)]);
    expect(results).toEqual(["value", "value"]);
    await expect(cache.getOrLoad("k", loader)).resolves.toBe("value");
    expect(loader).toHaveBeenCalledOnce();
  });

  it("does not cache failed loads", async () => {
    const cache = createDiskCache({ dir });
    await expect(
      cache.getOrLoad("k", async () => Promise.reject(new Error("boom"))),
    ).rejects.toThrow("boom");
    await expect(cache.getOrLoad("k", async () => "ok")).resolves.toBe("ok");
  });

  it("treats a corrupted entry as a miss", async () => {
    const cache = createDiskCache({ dir });
    await cache.set("k", "v");
    const [name] = await readdir(dir, { recursive: true }).then((names) =>
      names.filter((n) => n.endsWith(".json")),
    );
    await writeFile(join(dir, name!), "{not json");
    await expect(createDiskCache({ dir }).get("k")).resolves.toBeUndefined();
  });
});
