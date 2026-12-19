import { describe, expect, it } from "vite-plus/test";
import { stableHash } from "./hash.ts";

describe("stableHash", () => {
  it("returns the same value for the same input", () => {
    expect(stableHash("hello")).toBe(stableHash("hello"));
  });

  it("returns different values for different inputs", () => {
    expect(stableHash("hello")).not.toBe(stableHash("hellp"));
    expect(stableHash("")).not.toBe(stableHash(" "));
  });

  it("returns a fixed-length lowercase hex string", () => {
    expect(stableHash("anything")).toMatch(/^[0-9a-f]{14}$/);
    expect(stableHash("")).toMatch(/^[0-9a-f]{14}$/);
  });

  it("handles non-ASCII text", () => {
    expect(stableHash("日本語")).not.toBe(stableHash("日本人"));
  });
});
