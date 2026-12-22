import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ATTACHMENT_EXTENSIONS, type AttachmentType } from "../../shared/attachments.ts";
import { pullDir, type PullKey } from "./reviewStore.ts";

export interface StoredAttachment {
  type: AttachmentType;
  bytes: Uint8Array<ArrayBuffer>;
}

export interface AttachmentStore {
  /** Stores an attachment and returns its name. */
  add(pr: PullKey, type: AttachmentType, bytes: Uint8Array): Promise<string>;
  get(pr: PullKey, name: string): Promise<StoredAttachment | null>;
  /** Where the attachment was uploaded to, so that a retried submit does not upload it again. */
  uploadedUrl(pr: PullKey, name: string): Promise<string | null>;
  setUploadedUrl(pr: PullKey, name: string, url: string): Promise<void>;
  remove(pr: PullKey, names: Iterable<string>): Promise<void>;
  /** Removes attachments stored before a date, except those in `keep`. */
  prune(pr: PullKey, options: { keep: ReadonlySet<string>; before: Date }): Promise<void>;
}

const NAME = /^[0-9a-f-]{36}\.(\w+)$/;
const TYPES = new Map(
  Object.entries(ATTACHMENT_EXTENSIONS).map(([type, extension]) => [
    extension as string,
    type as AttachmentType,
  ]),
);

function typeOf(name: string): AttachmentType | null {
  const extension = NAME.exec(name)?.[1];
  return (extension && TYPES.get(extension)) || null;
}

async function orNull<T>(promise: Promise<T>): Promise<T | null> {
  try {
    return await promise;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** Keeps attachments as files under `dir/owner/repo/number/`, with their uploaded URL beside them. */
export function createAttachmentStore({ dir }: { dir: string }): AttachmentStore {
  const urlFile = (file: string) => `${file}.url`;

  async function write(file: string, data: string | Uint8Array) {
    const tmp = `${file}.${randomUUID()}.tmp`;
    await writeFile(tmp, data);
    await rename(tmp, file);
  }

  const store: AttachmentStore = {
    async add(pr, type, bytes) {
      const folder = pullDir(dir, pr);
      await mkdir(folder, { recursive: true });
      const name = `${randomUUID()}.${ATTACHMENT_EXTENSIONS[type]}`;
      await write(join(folder, name), bytes);
      return name;
    },

    async get(pr, name) {
      const folder = pullDir(dir, pr);
      const type = typeOf(name);
      if (!type) return null;
      const data = await orNull(readFile(join(folder, name)));
      return data && { type, bytes: new Uint8Array(data) };
    },

    async uploadedUrl(pr, name) {
      if (!typeOf(name)) return null;
      return orNull(readFile(urlFile(join(pullDir(dir, pr), name)), "utf8"));
    },

    async setUploadedUrl(pr, name, url) {
      if (!typeOf(name)) throw new Error(`Invalid attachment name: ${name}`);
      await write(urlFile(join(pullDir(dir, pr), name)), url);
    },

    async remove(pr, names) {
      const folder = pullDir(dir, pr);
      for (const name of names) {
        if (!typeOf(name)) continue;
        await rm(join(folder, name), { force: true });
        await rm(urlFile(join(folder, name)), { force: true });
      }
    },

    async prune(pr, { keep, before }) {
      const folder = pullDir(dir, pr);
      const names = (await orNull(readdir(folder))) ?? [];
      for (const name of names) {
        if (!typeOf(name) || keep.has(name)) continue;
        const info = await orNull(stat(join(folder, name)));
        if (info && info.mtime < before) await store.remove(pr, [name]);
      }
    },
  };
  return store;
}
