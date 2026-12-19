import { describe, expect, it } from "vite-plus/test";
import type { ChangedFile } from "../../shared/types.ts";
import { GitHubError } from "./client.ts";
import { fillMissingPatches } from "./fillPatches.ts";

const file = (path: string, extra: Partial<ChangedFile> = {}): ChangedFile => ({
  path,
  status: "modified",
  additions: 0,
  deletions: 0,
  blobSha: `sha-${path}`,
  ...extra,
});

function loader(contents: Record<string, string>) {
  const calls: string[] = [];
  const load = async (ref: string, path: string) => {
    calls.push(`${ref}:${path}`);
    return contents[`${ref}:${path}`] ?? null;
  };
  return { load, calls };
}

describe("fillMissingPatches", () => {
  it("computes missing patches from the contents at base and head", async () => {
    const { load, calls } = loader({
      "B:old.ts": "a\nb\n",
      "H:new.ts": "a\nc\n",
      "B:m.ts": "x\n",
      "H:m.ts": "x\ny\n",
    });
    const files = [
      file("given.ts", { patch: "@@ -1 +1 @@\n-p\n+q", additions: 1, deletions: 1 }),
      file("new.ts", { status: "renamed", previousPath: "old.ts" }),
      file("m.ts"),
    ];
    const snapshot = structuredClone(files);
    const result = await fillMissingPatches(files, { base: "B", head: "H", load });

    expect(result[0]).toEqual(files[0]);
    expect(result[1]).toEqual({
      ...files[1],
      patch: "@@ -1,2 +1,2 @@\n a\n-b\n+c",
      additions: 1,
      deletions: 1,
      patchComputed: true,
    });
    expect(result[2]).toMatchObject({ patch: "@@ -1 +1,2 @@\n x\n+y", additions: 1, deletions: 0 });
    expect(files).toEqual(snapshot);
    expect(calls.sort()).toEqual(["B:m.ts", "B:old.ts", "H:m.ts", "H:new.ts"]);
  });

  it("loads only the side that exists for added and removed files", async () => {
    const { load, calls } = loader({ "H:added.ts": "new\n", "B:gone.ts": "old\n" });
    const result = await fillMissingPatches(
      [file("added.ts", { status: "added" }), file("gone.ts", { status: "removed" })],
      { base: "B", head: "H", load },
    );
    expect(result.map((f) => f.patch)).toEqual(["@@ -0,0 +1 @@\n+new", "@@ -1 +0,0 @@\n-old"]);
    expect(calls.sort()).toEqual(["B:gone.ts", "H:added.ts"]);
  });

  it("leaves binary files and files without content changes alone", async () => {
    const { load, calls } = loader({
      "B:data.bin.txt": "a\u0000b",
      "H:data.bin.txt": "a\u0000c",
      "B:same.ts": "same\n",
      "H:moved.ts": "same\n",
    });
    const files = [
      file("logo.png"),
      file("data.bin.txt"),
      file("moved.ts", { status: "renamed", previousPath: "same.ts" }),
    ];
    const result = await fillMissingPatches(files, { base: "B", head: "H", load });
    expect(result).toEqual(files);
    expect(calls.some((call) => call.includes("logo.png"))).toBe(false);
  });

  it("skips files GitHub refuses to serve but fails on other errors", async () => {
    const refused = async () => {
      throw new GitHubError(403, "This file is too large");
    };
    const files = [file("huge.ts")];
    await expect(
      fillMissingPatches(files, { base: "B", head: "H", load: refused }),
    ).resolves.toEqual(files);

    const broken = async () => {
      throw new GitHubError(502, "Bad Gateway");
    };
    await expect(fillMissingPatches(files, { base: "B", head: "H", load: broken })).rejects.toThrow(
      "Bad Gateway",
    );
  });
});
