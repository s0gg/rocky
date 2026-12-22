import { isLocalAttachmentPath } from "../../shared/attachments.ts";

export function relativeTime(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "";
  const date = new Date(iso);
  const seconds = Math.round((now.getTime() - date.getTime()) / 1000);
  if (seconds < 45) return "just now";
  const ago = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"} ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return ago(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (hours < 24) return ago(hours, "hour");
  const days = Math.round(hours / 24);
  if (days === 1) return "yesterday";
  if (days < 30) return ago(days, "day");
  return date.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

export function absoluteTime(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleString("en-US") : "";
}

export function shortOid(oid: string): string {
  return oid.slice(0, 7);
}

/**
 * GitHub's HTML links some things (such as the commit of a permalink embed) relative to
 * github.com. Images and videos added to a draft are served by this app and stay as they are.
 */
export function absoluteGitHubUrl(href: string): string {
  if (isLocalAttachmentPath(href)) return href;
  return href.startsWith("/") && !href.startsWith("//") ? `https://github.com${href}` : href;
}

/** Route to a commit's diff inside the pull request on screen, when that pull request contains it. */
export function commitPathInPull(
  commit: { owner: string; repo: string; oid: string },
  pull: { owner: string; repo: string; number: number; commitOids: readonly string[] } | null,
): string | null {
  if (!pull) return null;
  const sameRepo =
    pull.owner.toLowerCase() === commit.owner.toLowerCase() &&
    pull.repo.toLowerCase() === commit.repo.toLowerCase();
  if (!sameRepo || !pull.commitOids.includes(commit.oid)) return null;
  return `/${pull.owner}/${pull.repo}/pull/${pull.number}/files?commit=${commit.oid}`;
}

/** Maps a github.com pull request URL to the matching route in this app. */
export function appPathForGitHubUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.hostname !== "github.com") return null;
  const [owner, repo, type, number, tab, sha] = url.pathname.split("/").filter(Boolean);
  if (!owner || !repo || type !== "pull" || !/^\d+$/.test(number ?? "")) return null;
  const base = `/${owner}/${repo}/pull/${number}`;
  if (tab === "commits" && sha) return `${base}/files?commit=${sha}`;
  if (tab === "files" || tab === "commits") return `${base}/${tab}`;
  return base;
}

/** "path:line", "path:start-end", "path:line (old)" or "path (file)" for a thread or draft. */
export function commentLocation(at: {
  path: string;
  subjectType: "LINE" | "FILE";
  line?: number | null;
  startLine?: number | null;
  side?: "LEFT" | "RIGHT" | null;
}): string {
  if (at.subjectType === "FILE") return `${at.path} (file)`;
  const range =
    at.startLine && at.startLine !== at.line ? `${at.startLine}-${at.line}` : `${at.line ?? "?"}`;
  return `${at.path}:${range}${at.side === "LEFT" ? " (old)" : ""}`;
}
