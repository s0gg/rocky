import { describe, expect, it } from "vite-plus/test";
import { summarizeChecks } from "./checks.ts";

describe("summarizeChecks", () => {
  it("returns null when there is no rollup", () => {
    expect(summarizeChecks(null)).toBeNull();
    expect(summarizeChecks(undefined)).toBeNull();
  });

  it("normalizes check runs and status contexts into buckets", () => {
    const summary = summarizeChecks({
      state: "FAILURE",
      contexts: {
        totalCount: 6,
        nodes: [
          {
            __typename: "CheckRun",
            name: "test",
            status: "COMPLETED",
            conclusion: "SUCCESS",
            detailsUrl: "https://ci/1",
            checkSuite: { workflowRun: { workflow: { name: "CI" } } },
          },
          {
            __typename: "CheckRun",
            name: "lint",
            status: "COMPLETED",
            conclusion: "FAILURE",
            detailsUrl: null,
          },
          {
            __typename: "CheckRun",
            name: "build",
            status: "IN_PROGRESS",
            conclusion: null,
            detailsUrl: null,
          },
          {
            __typename: "CheckRun",
            name: "docs",
            status: "COMPLETED",
            conclusion: "SKIPPED",
            detailsUrl: null,
          },
          {
            __typename: "StatusContext",
            context: "deploy",
            state: "PENDING",
            targetUrl: "https://d",
          },
          { __typename: "StatusContext", context: "legacy", state: "ERROR", targetUrl: null },
        ],
      },
    });
    expect(summary).not.toBeNull();
    expect(summary!.state).toBe("FAILURE");
    expect(summary!.total).toBe(6);
    expect(summary!.counts).toEqual({ success: 1, failure: 2, pending: 2, skipped: 1, neutral: 0 });
    const byName = (name: string) => summary!.runs.find((r) => r.name === name);
    expect(byName("test")).toEqual({
      name: "test",
      bucket: "success",
      rawState: "SUCCESS",
      url: "https://ci/1",
      workflow: "CI",
    });
    expect(byName("build")).toMatchObject({ bucket: "pending", rawState: "IN_PROGRESS" });
    expect(byName("deploy")).toMatchObject({ bucket: "pending", url: "https://d" });
    expect(byName("legacy")).toMatchObject({ bucket: "failure" });
  });

  it("sorts failures first, then pending, then the rest", () => {
    const summary = summarizeChecks({
      state: "FAILURE",
      contexts: {
        totalCount: 3,
        nodes: [
          {
            __typename: "CheckRun",
            name: "a",
            status: "COMPLETED",
            conclusion: "SUCCESS",
            detailsUrl: null,
          },
          {
            __typename: "CheckRun",
            name: "b",
            status: "QUEUED",
            conclusion: null,
            detailsUrl: null,
          },
          {
            __typename: "CheckRun",
            name: "c",
            status: "COMPLETED",
            conclusion: "TIMED_OUT",
            detailsUrl: null,
          },
        ],
      },
    });
    expect(summary!.runs.map((r) => r.name)).toEqual(["c", "b", "a"]);
  });
});
