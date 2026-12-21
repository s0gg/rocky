// Images pasted into a comment are kept on this machine, and the text refers to
// them by their path in this app's API. Submitting the review uploads them and
// replaces the references.

/** Types that can be pasted. GitHub also takes SVG, but an SVG can run scripts when opened. */
export const IMAGE_EXTENSIONS = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
} as const;

export type ImageType = keyof typeof IMAGE_EXTENSIONS;

export const isImageType = (type: string): type is ImageType =>
  Object.hasOwn(IMAGE_EXTENSIONS, type);

/** GitHub's limit for images. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export const UNSUPPORTED_IMAGE = "Only PNG, JPEG, GIF and WebP images can be pasted.";
export const IMAGE_TOO_LARGE = "Images can be at most 10 MB.";

export interface LocalImage {
  owner: string;
  repo: string;
  number: number;
  name: string;
}

const PATH = String.raw`/api/repos/([\w.-]+)/([\w.-]+)/pulls/(\d+)/images/([0-9a-f-]{36}\.(?:png|jpg|gif|webp))`;
// The address may have been copied from the browser, so take in this app's origin.
const REFERENCE = new RegExp(
  String.raw`(?:https?://(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?)?${PATH}`,
  "g",
);
const EXACT = new RegExp(`^${PATH}$`);

export function localImagePath(
  pr: { owner: string; repo: string; number: number },
  name: string,
): string {
  return `/api/repos/${pr.owner}/${pr.repo}/pulls/${pr.number}/images/${name}`;
}

export const isLocalImagePath = (path: string): boolean => EXACT.test(path);

export function replaceLocalImages(text: string, replace: (image: LocalImage) => string): string {
  return text.replace(REFERENCE, (_match, owner: string, repo: string, number: string, name) =>
    replace({ owner, repo, number: Number(number), name: name as string }),
  );
}

/** The local images `text` refers to, each once. */
export function findLocalImages(text: string): LocalImage[] {
  const found = new Map<string, LocalImage>();
  replaceLocalImages(text, (image) => {
    found.set(localImagePath(image, image.name), image);
    return "";
  });
  return [...found.values()];
}
