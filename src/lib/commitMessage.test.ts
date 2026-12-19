import { describe, expect, it } from "vite-plus/test";
import { linkifyMessage } from "./commitMessage.ts";

const repo = { owner: "acme", repo: "app" };

describe("linkifyMessage", () => {
  it("returns plain text as one piece", () => {
    expect(linkifyMessage("Fix the bug\n\nDetails", repo)).toEqual([
      { text: "Fix the bug\n\nDetails" },
    ]);
  });

  it("links URLs without trailing punctuation", () => {
    expect(linkifyMessage("See https://example.com/a?b=1. Then go", repo)).toEqual([
      { text: "See " },
      { text: "https://example.com/a?b=1", href: "https://example.com/a?b=1" },
      { text: ". Then go" },
    ]);
  });

  it("keeps a closing parenthesis outside the URL unless it is part of it", () => {
    expect(linkifyMessage("(see https://example.com/x)", repo)).toEqual([
      { text: "(see " },
      { text: "https://example.com/x", href: "https://example.com/x" },
      { text: ")" },
    ]);
    expect(linkifyMessage("https://en.wikipedia.org/wiki/A_(b)", repo)).toEqual([
      { text: "https://en.wikipedia.org/wiki/A_(b)", href: "https://en.wikipedia.org/wiki/A_(b)" },
    ]);
  });

  it("links issue and pull request references in this repository", () => {
    expect(linkifyMessage("Fixes #12 (#345)", repo)).toEqual([
      { text: "Fixes " },
      { text: "#12", href: "https://github.com/acme/app/issues/12" },
      { text: " (" },
      { text: "#345", href: "https://github.com/acme/app/issues/345" },
      { text: ")" },
    ]);
  });

  it("links references to other repositories", () => {
    expect(linkifyMessage("Refs other-org/lib.js#7", repo)).toEqual([
      { text: "Refs " },
      { text: "other-org/lib.js#7", href: "https://github.com/other-org/lib.js/issues/7" },
    ]);
  });

  it("leaves # inside words and URL fragments alone", () => {
    expect(linkifyMessage("color#123 and https://example.com/#456", repo)).toEqual([
      { text: "color#123 and " },
      { text: "https://example.com/#456", href: "https://example.com/#456" },
    ]);
  });
});
