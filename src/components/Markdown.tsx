import DOMPurify from "dompurify";
import { useMemo } from "react";
import { cx } from "../lib/cx.ts";
import { absoluteGitHubUrl } from "../lib/format.ts";

DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  // Make links GitHub writes relative to github.com absolute, so they neither
  // point at this app nor escape the link preview.
  for (const attribute of ["href", "src"]) {
    const value = node.getAttribute(attribute);
    if (value) node.setAttribute(attribute, absoluteGitHubUrl(value));
  }
  if (node.tagName === "A" && node.getAttribute("href")) {
    node.setAttribute("target", "_blank");
    node.setAttribute("rel", "noreferrer");
  }
});

/**
 * Renders HTML produced by GitHub (bodyHTML / markdown API), sanitized again
 * locally. Links inside are picked up by the link preview handler.
 */
export function Markdown({ html, className }: { html: string; className?: string }) {
  const clean = useMemo(() => DOMPurify.sanitize(html, { ADD_ATTR: ["target"] }), [html]);
  if (!clean.trim()) {
    return (
      <p className={cx("text-sm text-fg-muted italic", className)}>No description provided.</p>
    );
  }
  return (
    <div
      className={cx("markdown-body text-sm", className)}
      dangerouslySetInnerHTML={{ __html: clean }}
    />
  );
}
