import { describe, expect, it } from "vite-plus/test";
import type { ReviewThread } from "../../shared/types.ts";
import { COMMENT_ICON, directoryRowStatus, fileRowStatus } from "./fileTreeStatus.ts";

const thread = (isResolved: boolean): ReviewThread =>
  ({ id: String(Math.random()), isResolved }) as ReviewThread;

const progress = (viewed: number, total: number) => ({
  viewed,
  total,
  complete: viewed === total,
});

describe("fileRowStatus", () => {
  it("shows nothing for an unviewed file without comments", () => {
    for (const total of [1, 4]) {
      expect(fileRowStatus({ progress: progress(0, total), threads: [], drafts: 0 })).toEqual({
        decoration: null,
        attributes: {},
      });
    }
  });

  it("marks a viewed file with a check and dims it", () => {
    const status = fileRowStatus({ progress: progress(3, 3), threads: [], drafts: 0 });
    expect(status.decoration).toEqual({
      text: "Viewed",
      title: "Viewed",
      parts: [{ text: "✓", color: "var(--color-success)" }],
    });
    expect(status.attributes).toEqual({ "data-rocky-viewed": "true" });
  });

  it("counts viewed hunks of a partly viewed file", () => {
    expect(fileRowStatus({ progress: progress(1, 4), threads: [], drafts: 0 }).decoration).toEqual({
      text: "1 of 4 hunks viewed",
      title: "1 of 4 hunks viewed",
      parts: [{ text: "1/4" }],
    });
  });

  it("shows comments with an icon, highlighting unresolved threads", () => {
    const status = fileRowStatus({
      progress: progress(0, 1),
      threads: [thread(false), thread(true)],
      drafts: 1,
    });
    expect(status.decoration).toEqual({
      text: "2 threads, 1 unresolved, 1 draft",
      title: "2 threads, 1 unresolved, 1 draft",
      leadingIcon: COMMENT_ICON,
      parts: [{ text: "3", color: "var(--color-attention)" }],
    });
    expect(status.attributes).toEqual({ "data-rocky-comments": "unresolved" });
  });

  it("keeps settled comments muted", () => {
    const status = fileRowStatus({ progress: progress(0, 1), threads: [thread(true)], drafts: 0 });
    expect(status.decoration).toMatchObject({
      text: "1 thread",
      parts: [{ text: "1" }],
    });
    expect(status.attributes).toEqual({ "data-rocky-comments": "settled" });
  });

  it("shows comments and the viewed state together", () => {
    const status = fileRowStatus({ progress: progress(2, 2), threads: [thread(false)], drafts: 0 });
    expect(status.decoration).toEqual({
      text: "1 thread, 1 unresolved; Viewed",
      title: "1 thread, 1 unresolved; Viewed",
      leadingIcon: COMMENT_ICON,
      parts: [
        { text: "1", color: "var(--color-attention)" },
        { text: " ✓", color: "var(--color-success)" },
      ],
    });
    expect(status.attributes).toEqual({
      "data-rocky-comments": "unresolved",
      "data-rocky-viewed": "true",
    });
  });
});

describe("directoryRowStatus", () => {
  it("checks and dims a folder once every file in it is viewed", () => {
    expect(directoryRowStatus([progress(2, 2), progress(1, 1)])).toEqual({
      decoration: {
        text: "All files viewed",
        title: "All files viewed",
        parts: [{ text: "✓", color: "var(--color-success)" }],
      },
      attributes: { "data-rocky-viewed": "true" },
    });
  });

  it("shows nothing while any file is left", () => {
    expect(directoryRowStatus([progress(2, 2), progress(1, 3)])).toEqual({
      decoration: null,
      attributes: {},
    });
    expect(directoryRowStatus([])).toEqual({ decoration: null, attributes: {} });
  });
});
