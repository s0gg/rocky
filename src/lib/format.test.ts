import { describe, expect, it } from "vite-plus/test";
import {
  absoluteGitHubUrl,
  appPathForGitHubUrl,
  commentLocation,
  commitPathInPull,
  relativeTime,
  shortOid,
} from "./format.ts";

describe("relativeTime", () => {
  const now = new Date("2026-03-10T12:00:00Z");

  it("formats recent times in English", () => {
    expect(relativeTime("2026-03-10T11:59:40Z", now)).toBe("just now");
    expect(relativeTime("2026-03-10T11:59:00Z", now)).toBe("1 minute ago");
    expect(relativeTime("2026-03-10T11:55:00Z", now)).toBe("5 minutes ago");
    expect(relativeTime("2026-03-10T11:00:00Z", now)).toBe("1 hour ago");
    expect(relativeTime("2026-03-10T09:00:00Z", now)).toBe("3 hours ago");
    expect(relativeTime("2026-03-09T12:00:00Z", now)).toBe("yesterday");
    expect(relativeTime("2026-03-08T12:00:00Z", now)).toBe("2 days ago");
  });

  it("falls back to a date for old times", () => {
    expect(relativeTime("2025-12-01T12:00:00Z", now)).toBe("Dec 1, 2025");
  });

  it("handles missing input", () => {
    expect(relativeTime(null, now)).toBe("");
  });
});

describe("shortOid", () => {
  it("abbreviates to 7 characters", () => {
    expect(shortOid("0123456789abcdef")).toBe("0123456");
  });
});

describe("appPathForGitHubUrl", () => {
  it("maps pull request URLs to Rocky routes", () => {
    expect(appPathForGitHubUrl("https://github.com/acme/app/pull/12")).toBe("/acme/app/pull/12");
    expect(appPathForGitHubUrl("https://github.com/acme/app/pull/12/files")).toBe(
      "/acme/app/pull/12/files",
    );
    expect(appPathForGitHubUrl("https://github.com/acme/app/pull/12/commits/abc")).toBe(
      "/acme/app/pull/12/files?commit=abc",
    );
  });

  it("returns null for anything else", () => {
    expect(appPathForGitHubUrl("https://github.com/acme/app/issues/12")).toBeNull();
    expect(appPathForGitHubUrl("https://example.com/acme/app/pull/12")).toBeNull();
    expect(appPathForGitHubUrl("nope")).toBeNull();
  });
});

describe("commentLocation", () => {
  const base = { path: "src/a.ts", subjectType: "LINE" as const };

  it("formats single lines, ranges and old-side lines", () => {
    expect(commentLocation({ ...base, line: 12, side: "RIGHT" })).toBe("src/a.ts:12");
    expect(commentLocation({ ...base, line: 14, startLine: 10, side: "RIGHT" })).toBe(
      "src/a.ts:10-14",
    );
    expect(commentLocation({ ...base, line: 3, side: "LEFT" })).toBe("src/a.ts:3 (old)");
  });

  it("formats file comments and unknown lines", () => {
    expect(commentLocation({ ...base, subjectType: "FILE" })).toBe("src/a.ts (file)");
    expect(commentLocation({ ...base, line: null })).toBe("src/a.ts:?");
  });
});

describe("absoluteGitHubUrl", () => {
  it("resolves site-relative links in GitHub's HTML against github.com", () => {
    expect(absoluteGitHubUrl("/acme/app/commit/abc123")).toBe(
      "https://github.com/acme/app/commit/abc123",
    );
  });

  it("keeps the path of pasted images, which this app serves", () => {
    const path = "/api/repos/acme/app/pulls/7/images/11111111-1111-4111-8111-111111111111.png";
    expect(absoluteGitHubUrl(path)).toBe(path);
  });

  it("keeps absolute, protocol-relative, fragment and other links", () => {
    for (const href of [
      "https://github.com/acme/app/pull/1",
      "//example.com/x",
      "#L10",
      "mailto:a@example.com",
      "relative/path",
    ]) {
      expect(absoluteGitHubUrl(href)).toBe(href);
    }
  });
});

describe("commitPathInPull", () => {
  const pull = { owner: "Acme", repo: "App", number: 7, commitOids: ["c1", "c2"] };

  it("routes to the commit's diff when the pull request on screen contains it", () => {
    expect(commitPathInPull({ owner: "acme", repo: "app", oid: "c2" }, pull)).toBe(
      "/Acme/App/pull/7/files?commit=c2",
    );
  });

  it("returns null for other repositories, foreign commits or no pull request", () => {
    expect(commitPathInPull({ owner: "acme", repo: "other", oid: "c2" }, pull)).toBeNull();
    expect(commitPathInPull({ owner: "acme", repo: "app", oid: "zz" }, pull)).toBeNull();
    expect(commitPathInPull({ owner: "acme", repo: "app", oid: "c1" }, null)).toBeNull();
  });
});
