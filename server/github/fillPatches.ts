import type { ChangedFile } from "../../shared/types.ts";
import { computePatch, isBinaryText } from "../diff/computePatch.ts";
import { GitHubError } from "./client.ts";
import { mapWithConcurrency } from "./concurrency.ts";

/** Extensions of files that are binary for sure, so their contents are not even downloaded. */
const BINARY_EXTENSIONS = new Set(
  (
    "png jpg jpeg gif webp avif ico bmp tif tiff heic psd ai sketch fig pdf " +
    "zip gz tgz bz2 xz 7z rar jar war zst " +
    "woff woff2 ttf otf eot mp3 mp4 m4a mov avi mkv webm wav ogg flac " +
    "exe dll so dylib bin o a class pyc wasm sqlite db lockb"
  ).split(" "),
);

/** Beyond this many characters on both sides together a diff is not worth computing. */
const MAX_TEXT_LENGTH = 30_000_000;

function looksBinary(path: string): boolean {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 && BINARY_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}

export interface FillOptions {
  /** Commit the diff starts from. */
  base: string;
  /** Commit the diff ends at. */
  head: string;
  /** Raw text of `path` at `ref`, or null when the file does not exist there. */
  load: (ref: string, path: string) => Promise<string | null>;
  concurrency?: number;
}

/**
 * GitHub leaves `patch` out for large files, and for every file once a compare
 * response gets big. Computes those patches from the file contents instead.
 * Returns new file objects; the input is not modified.
 */
export async function fillMissingPatches(
  files: ChangedFile[],
  { base, head, load, concurrency = 6 }: FillOptions,
): Promise<ChangedFile[]> {
  const fill = async (file: ChangedFile): Promise<ChangedFile> => {
    if (file.patch || looksBinary(file.path)) return file;
    let oldText: string;
    let newText: string;
    try {
      [oldText, newText] = await Promise.all([
        file.status === "added"
          ? ""
          : load(base, file.previousPath ?? file.path).then((t) => t ?? ""),
        file.status === "removed" ? "" : load(head, file.path).then((t) => t ?? ""),
      ]);
    } catch (error) {
      // GitHub refuses some files (for example over its size limit): keep them without a diff.
      if (error instanceof GitHubError && error.status >= 400 && error.status < 500) return file;
      throw error;
    }
    if (oldText.length + newText.length > MAX_TEXT_LENGTH) return file;
    if (isBinaryText(oldText) || isBinaryText(newText)) return file;
    const computed = computePatch(oldText, newText);
    if (!computed.patch) return file;
    return { ...file, ...computed, patchComputed: true };
  };
  return mapWithConcurrency(files, concurrency, fill);
}
