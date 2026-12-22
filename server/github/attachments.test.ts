import { describe, expect, it } from "vite-plus/test";
import { GitHubError } from "./client.ts";
import { uploadAttachment, uploadRepositoryId, uploadTimeoutMs } from "./attachments.ts";
import { createFakeClient } from "./testing.ts";

const REPO = { owner: "acme", repo: "app" };
const repository = (viewerPermission: string | null) => ({
  ImageRepository: () => ({ repository: { databaseId: 42, viewerPermission } }),
});

describe("uploadRepositoryId", () => {
  it.each(["ADMIN", "MAINTAIN", "WRITE", null])("allows permission %s", async (permission) => {
    const { client } = createFakeClient({ graphql: repository(permission) });
    await expect(uploadRepositoryId(client, REPO)).resolves.toBe(42);
  });

  it.each(["READ", "TRIAGE"])("refuses permission %s", async (permission) => {
    const { client } = createFakeClient({ graphql: repository(permission) });
    await expect(uploadRepositoryId(client, REPO)).rejects.toMatchObject({
      status: 403,
      message: expect.stringMatching(/write access to acme\/app/),
    });
  });
});

describe("uploadAttachment", () => {
  const image = { type: "image/png" as const, bytes: new Uint8Array([1, 2]) };

  it("sends the bytes to GitHub's attachment endpoint", async () => {
    const { client, restCalls } = createFakeClient({
      rest: () => ({ url: "https://github.com/user-attachments/assets/abc" }),
    });
    await expect(uploadAttachment(client, 42, image)).resolves.toBe(
      "https://github.com/user-attachments/assets/abc",
    );
    expect(restCalls).toHaveLength(1);
    expect(restCalls[0]!.path).toBe(
      "https://uploads.github.com/user-attachments/assets?name=image.png&content_type=image%2Fpng&repository_id=42",
    );
    expect(restCalls[0]!.options).toMatchObject({ method: "POST", bytes: image.bytes });
  });

  it("sends a video with its own type and name", async () => {
    const { client, restCalls } = createFakeClient({ rest: () => ({ url: "https://up/v" }) });
    const video = { type: "video/quicktime" as const, bytes: new Uint8Array([1]) };
    await expect(uploadAttachment(client, 42, video)).resolves.toBe("https://up/v");
    expect(restCalls[0]!.path).toBe(
      "https://uploads.github.com/user-attachments/assets?name=video.mov&content_type=video%2Fquicktime&repository_id=42",
    );
  });

  it("gives large files more time to be sent", async () => {
    const { client, restCalls } = createFakeClient({ rest: () => ({ url: "https://up/1" }) });
    await uploadAttachment(client, 42, image);
    expect(restCalls[0]!.options).toMatchObject({ timeoutMs: uploadTimeoutMs(2) });
    expect(uploadTimeoutMs(0)).toBe(120_000);
    // A 100 MB video still goes through at 100 kB/s.
    expect(uploadTimeoutMs(100 * 1024 * 1024)).toBeGreaterThan(120_000 + 1_048_576);
  });

  it("explains GitHub's 404 as missing write access", async () => {
    const { client } = createFakeClient();
    await expect(uploadAttachment(client, 42, image)).rejects.toThrow(/write access/);
  });

  it("passes on other errors", async () => {
    const { client } = createFakeClient({
      rest: () => {
        throw new GitHubError(422, "Size is too big");
      },
    });
    await expect(uploadAttachment(client, 42, image)).rejects.toThrow("Size is too big");
  });

  it("fails when GitHub returns no URL", async () => {
    const { client } = createFakeClient({ rest: () => ({}) });
    await expect(uploadAttachment(client, 42, image)).rejects.toThrow(/no URL/);
  });
});
