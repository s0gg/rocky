import { describe, expect, it, vi } from "vite-plus/test";
import { createGhTokenProvider } from "./token.ts";

describe("createGhTokenProvider", () => {
  it("reads the token from `gh auth token` and trims it", async () => {
    const exec = vi.fn(async () => "gho_secret\n");
    const provider = createGhTokenProvider({ exec });
    await expect(provider.get()).resolves.toBe("gho_secret");
    expect(exec).toHaveBeenCalledWith("gh", ["auth", "token", "--hostname", "github.com"]);
  });

  it("caches the token until invalidated", async () => {
    let n = 0;
    const exec = vi.fn(async () => `token${++n}`);
    const provider = createGhTokenProvider({ exec });
    await provider.get();
    await expect(provider.get()).resolves.toBe("token1");
    provider.invalidate();
    await expect(provider.get()).resolves.toBe("token2");
    expect(exec).toHaveBeenCalledTimes(2);
  });

  it("explains how to log in when gh fails", async () => {
    const exec = vi.fn(async () => {
      throw new Error("no oauth token");
    });
    const provider = createGhTokenProvider({ exec });
    await expect(provider.get()).rejects.toThrow(/gh auth login/);
  });

  it("rejects an empty token", async () => {
    const provider = createGhTokenProvider({ exec: async () => "  \n" });
    await expect(provider.get()).rejects.toThrow(/gh auth login/);
  });
});
