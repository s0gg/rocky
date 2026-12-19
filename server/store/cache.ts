import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

export interface Cache {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  /** Returns the cached value or loads, stores and returns it. Concurrent calls share one load. */
  getOrLoad<T>(key: string, loader: () => Promise<T>): Promise<T>;
}

/**
 * Cache for immutable data (anything addressed by commit sha). Values live in
 * memory (bounded LRU) and as JSON files under `dir`.
 */
export function createDiskCache({
  dir,
  memoryEntries = 300,
}: {
  dir: string;
  memoryEntries?: number;
}): Cache {
  const memory = new Map<string, unknown>();
  const inflight = new Map<string, Promise<unknown>>();

  const fileFor = (key: string) => {
    const digest = createHash("sha256").update(key).digest("hex");
    return {
      folder: join(dir, digest.slice(0, 2)),
      file: join(dir, digest.slice(0, 2), `${digest}.json`),
    };
  };

  const remember = (key: string, value: unknown) => {
    memory.delete(key);
    memory.set(key, value);
    if (memory.size > memoryEntries) {
      const oldest = memory.keys().next().value;
      if (oldest !== undefined) memory.delete(oldest);
    }
  };

  const cache: Cache = {
    async get<T>(key: string) {
      if (memory.has(key)) {
        const value = memory.get(key) as T;
        remember(key, value);
        return value;
      }
      try {
        const value = JSON.parse(await readFile(fileFor(key).file, "utf8")) as T;
        remember(key, value);
        return value;
      } catch {
        return undefined;
      }
    },

    async set(key, value) {
      remember(key, value);
      const { folder, file } = fileFor(key);
      await mkdir(folder, { recursive: true });
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
      await writeFile(tmp, JSON.stringify(value));
      await rename(tmp, file);
    },

    async getOrLoad<T>(key: string, loader: () => Promise<T>) {
      const cached = await cache.get<T>(key);
      if (cached !== undefined) return cached;
      const running = inflight.get(key);
      if (running) return running as Promise<T>;
      const load = loader()
        .then(async (value) => {
          await cache.set(key, value);
          return value;
        })
        .finally(() => inflight.delete(key));
      inflight.set(key, load);
      return load;
    },
  };
  return cache;
}
