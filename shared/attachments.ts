// Files pasted into a comment (attachments) are kept on this machine, and the
// text refers to them by their path in this app's API. Submitting the review
// uploads them and replaces the references.
//
// The path says "images" because images were the first attachments; drafts
// saved since then refer to it.

/** Types that can be pasted. GitHub also takes SVG, but an SVG can run scripts when opened. */
export const IMAGE_EXTENSIONS = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
} as const;

export type AttachmentType = keyof typeof IMAGE_EXTENSIONS;

export const isAttachmentType = (type: string): type is AttachmentType =>
  Object.hasOwn(IMAGE_EXTENSIONS, type);

/** GitHub's limit for images. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export const UNSUPPORTED_ATTACHMENT = "Only PNG, JPEG, GIF and WebP images can be pasted.";
export const IMAGE_TOO_LARGE = "Images can be at most 10 MB.";

export interface LocalAttachment {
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

export function localAttachmentPath(
  pr: { owner: string; repo: string; number: number },
  name: string,
): string {
  return `/api/repos/${pr.owner}/${pr.repo}/pulls/${pr.number}/images/${name}`;
}

export const isLocalAttachmentPath = (path: string): boolean => EXACT.test(path);

export function replaceLocalAttachments(
  text: string,
  replace: (attachment: LocalAttachment) => string,
): string {
  return text.replace(REFERENCE, (_match, owner: string, repo: string, number: string, name) =>
    replace({ owner, repo, number: Number(number), name: name as string }),
  );
}

/** The local attachments `text` refers to, each once. */
export function findLocalAttachments(text: string): LocalAttachment[] {
  const found = new Map<string, LocalAttachment>();
  replaceLocalAttachments(text, (attachment) => {
    found.set(localAttachmentPath(attachment, attachment.name), attachment);
    return "";
  });
  return [...found.values()];
}
