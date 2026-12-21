import { describe, expect, it } from "vite-plus/test";
import { GitHubError } from "./client.ts";
import { imageRepositoryId, uploadImage } from "./images.ts";
import { createFakeClient } from "./testing.ts";

const REPO = { owner: "acme", repo: "app" };
const repository = (viewerPermission: string | null) => ({
  ImageRepository: () => ({ repository: { databaseId: 42, viewerPermission } }),
});

describe("imageRepositoryId", () => {
  it.each(["ADMIN", "MAINTAIN", "WRITE", null])("allows permission %s", async (permission) => {
    const { client } = createFakeClient({ graphql: repository(permission) });
    await expect(imageRepositoryId(client, REPO)).resolves.toBe(42);
  });

  it.each(["READ", "TRIAGE"])("refuses permission %s", async (permission) => {
    const { client } = createFakeClient({ graphql: repository(permission) });
    await expect(imageRepositoryId(client, REPO)).rejects.toMatchObject({
      status: 403,
      message: expect.stringMatching(/write access to acme\/app/),
    });
  });
});

describe("uploadImage", () => {
  const image = { type: "image/png" as const, bytes: new Uint8Array([1, 2]) };

  it("sends the bytes to GitHub's attachment endpoint", async () => {
    const { client, restCalls } = createFakeClient({
      rest: () => ({ url: "https://github.com/user-attachments/assets/abc" }),
    });
    await expect(uploadImage(client, 42, image)).resolves.toBe(
      "https://github.com/user-attachments/assets/abc",
    );
    expect(restCalls).toHaveLength(1);
    expect(restCalls[0]!.path).toBe(
      "https://uploads.github.com/user-attachments/assets?name=image.png&content_type=image%2Fpng&repository_id=42",
    );
    expect(restCalls[0]!.options).toMatchObject({ method: "POST", bytes: image.bytes });
  });

  it("explains GitHub's 404 as missing write access", async () => {
    const { client } = createFakeClient();
    await expect(uploadImage(client, 42, image)).rejects.toThrow(/write access/);
  });

  it("passes on other errors", async () => {
    const { client } = createFakeClient({
      rest: () => {
        throw new GitHubError(422, "Size is too big");
      },
    });
    await expect(uploadImage(client, 42, image)).rejects.toThrow("Size is too big");
  });

  it("fails when GitHub returns no URL", async () => {
    const { client } = createFakeClient({ rest: () => ({}) });
    await expect(uploadImage(client, 42, image)).rejects.toThrow(/no image URL/);
  });
});
