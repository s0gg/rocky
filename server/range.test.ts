import { describe, expect, it } from "vite-plus/test";
import { byteRange } from "./range.ts";

describe("byteRange", () => {
  it.each([
    ["bytes=1-2", { start: 1, end: 2 }],
    ["bytes=2-", { start: 2, end: 3 }],
    ["bytes=1-99", { start: 1, end: 3 }],
    ["bytes=-1", { start: 3, end: 3 }],
    ["bytes=-9", { start: 0, end: 3 }],
    ["bytes=0-0", { start: 0, end: 0 }],
  ])("reads %s of 4 bytes", (header, range) => {
    expect(byteRange(header, 4)).toEqual(range);
  });

  it.each(["bytes=4-", "bytes=9-10", "bytes=-0"])("cannot satisfy %s of 4 bytes", (header) => {
    expect(byteRange(header, 4)).toBe("unsatisfiable");
  });

  it.each([
    undefined,
    "",
    "bytes=2-1",
    "bytes=0-1,3-3",
    "items=0-1",
    "bytes=a-b",
    "bytes=-",
    "bytes=1-2-3",
  ])("ignores %s, so the whole file is sent", (header) => {
    expect(byteRange(header, 4)).toBeNull();
  });

  it("cannot satisfy any range of an empty file", () => {
    expect(byteRange("bytes=0-", 0)).toBe("unsatisfiable");
  });
});
