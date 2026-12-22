// Files pasted into a comment (attachments) are kept on this machine, and the
// text refers to them by their path in this app's API. Submitting the review
// uploads them and replaces the references.
//
// The path says "images" because images were the first attachments; drafts
// saved since then refer to it.

/** Image types that can be added. GitHub also takes SVG, but an SVG can run scripts when opened. */
export const IMAGE_EXTENSIONS = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
} as const;

/** The video types GitHub takes. Whether one plays depends on its codec and the browser. */
export const VIDEO_EXTENSIONS = {
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
} as const;

export const ATTACHMENT_EXTENSIONS = { ...IMAGE_EXTENSIONS, ...VIDEO_EXTENSIONS };

export type AttachmentType = keyof typeof ATTACHMENT_EXTENSIONS;
export type AttachmentKind = "image" | "video";

export const isAttachmentType = (type: string): type is AttachmentType =>
  Object.hasOwn(ATTACHMENT_EXTENSIONS, type);

// Types and extensions of both kinds, looked up by either.
const KINDS = new Map<string, AttachmentKind>(
  (
    [
      ["image", IMAGE_EXTENSIONS],
      ["video", VIDEO_EXTENSIONS],
    ] as const
  ).flatMap(([kind, extensions]) =>
    Object.entries(extensions).flatMap(([type, extension]) => [
      [type, kind],
      [extension, kind],
    ]),
  ),
);

/** Whether a type, or the name of a stored attachment, is an image or a video. */
export function attachmentKind(type: AttachmentType): AttachmentKind;
export function attachmentKind(typeOrName: string): AttachmentKind | null;
export function attachmentKind(typeOrName: string): AttachmentKind | null {
  const extension = /\.(\w+)$/.exec(typeOrName)?.[1];
  return KINDS.get(extension ?? typeOrName) ?? null;
}

/** GitHub's limit for images. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
/**
 * GitHub's limit for videos in repositories of paid plans. On the free plan it is
 * 10 MB, which only GitHub can tell.
 */
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024;

export const maxAttachmentBytes = (type: AttachmentType): number =>
  attachmentKind(type) === "video" ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;

export const UNSUPPORTED_ATTACHMENT =
  "Only PNG, JPEG, GIF and WebP images and MP4, MOV and WebM videos can be added.";
const TOO_LARGE: Record<AttachmentKind, string> = {
  image: "Images can be at most 10 MB.",
  video: "Videos can be at most 100 MB.",
};

export const attachmentTooLarge = (type: AttachmentType): string => TOO_LARGE[attachmentKind(type)];

/** What keeps a file from being added, if anything. */
export function attachmentProblem({ type, size }: { type: string; size: number }): string | null {
  if (!isAttachmentType(type)) return UNSUPPORTED_ATTACHMENT;
  if (size > maxAttachmentBytes(type)) return attachmentTooLarge(type);
  return null;
}

export interface LocalAttachment {
  owner: string;
  repo: string;
  number: number;
  name: string;
}

const EXTENSION = Object.values(ATTACHMENT_EXTENSIONS).join("|");
const PATH = String.raw`/api/repos/([\w.-]+)/([\w.-]+)/pulls/(\d+)/images/([0-9a-f-]{36}\.(?:${EXTENSION}))`;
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
