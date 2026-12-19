import {
  REACTION_CONTENTS,
  type DiffSide,
  type DraftInput,
  type ReactionContent,
  type ReactRequest,
  type ReviewEvent,
  type SetViewedRequest,
} from "../shared/types.ts";

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const fail = (error: string): Parsed<never> => ({ ok: false, error });
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isSide = (v: unknown): v is DiffSide => v === "LEFT" || v === "RIGHT";
const isLine = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;
const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

export function parseDraftInput(input: unknown): Parsed<DraftInput> {
  if (!isRecord(input)) return fail("Expected an object.");
  if (!nonEmpty(input.body)) return fail("body must not be empty.");
  const body = input.body;

  switch (input.kind) {
    case "comment":
      return { ok: true, value: { kind: "comment", body } };
    case "reply":
      if (!nonEmpty(input.threadId)) return fail("threadId is required.");
      return { ok: true, value: { kind: "reply", threadId: input.threadId, body } };
    case "thread": {
      if (!nonEmpty(input.path)) return fail("path is required.");
      if (!nonEmpty(input.commitOid)) return fail("commitOid is required.");
      if (input.subjectType === "FILE") {
        return {
          ok: true,
          value: {
            kind: "thread",
            subjectType: "FILE",
            path: input.path,
            commitOid: input.commitOid,
            body,
          },
        };
      }
      if (input.subjectType !== "LINE") return fail("subjectType must be LINE or FILE.");
      if (!isLine(input.line) || !isSide(input.side)) return fail("line and side are required.");
      const value: DraftInput = {
        kind: "thread",
        subjectType: "LINE",
        path: input.path,
        commitOid: input.commitOid,
        line: input.line,
        side: input.side,
        body,
      };
      if (input.startLine !== undefined) {
        if (!isLine(input.startLine) || !isSide(input.startSide))
          return fail("startLine and startSide must be valid.");
        value.startLine = input.startLine;
        value.startSide = input.startSide;
      }
      return { ok: true, value };
    }
    default:
      return fail("kind must be thread, reply or comment.");
  }
}

export function parseSetViewed(input: unknown): Parsed<SetViewedRequest> {
  if (!isRecord(input)) return fail("Expected an object.");
  if (input.kind !== "unit" && input.kind !== "commit") return fail("kind must be unit or commit.");
  if (!Array.isArray(input.ids) || !input.ids.every((id) => typeof id === "string")) {
    return fail("ids must be a list of strings.");
  }
  if (typeof input.viewed !== "boolean") return fail("viewed must be a boolean.");
  return {
    ok: true,
    value: { kind: input.kind, ids: input.ids as string[], viewed: input.viewed },
  };
}

const EVENTS: readonly ReviewEvent[] = ["COMMENT", "APPROVE", "REQUEST_CHANGES"];

export function parseSubmit(input: unknown): Parsed<{ event: ReviewEvent; body: string }> {
  if (!isRecord(input)) return fail("Expected an object.");
  if (!EVENTS.includes(input.event as ReviewEvent))
    return fail("event must be COMMENT, APPROVE or REQUEST_CHANGES.");
  const body = typeof input.body === "string" ? input.body : "";
  return { ok: true, value: { event: input.event as ReviewEvent, body } };
}

export function parseBodyField(input: unknown): Parsed<string> {
  if (!isRecord(input) || typeof input.body !== "string") return fail("body must be a string.");
  return { ok: true, value: input.body };
}

export function parseReactRequest(input: unknown): Parsed<ReactRequest> {
  if (!isRecord(input)) return fail("Expected an object.");
  if (!REACTION_CONTENTS.includes(input.content as ReactionContent))
    return fail(`content must be one of ${REACTION_CONTENTS.join(", ")}.`);
  if (typeof input.reacted !== "boolean") return fail("reacted must be a boolean.");
  return { ok: true, value: { content: input.content as ReactionContent, reacted: input.reacted } };
}
