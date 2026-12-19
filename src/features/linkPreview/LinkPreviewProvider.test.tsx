/** @vitest-environment happy-dom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { LinkPreviewProvider } from "./LinkPreviewProvider.tsx";

vi.mock("./PreviewContent.tsx", () => ({
  PreviewContent: ({ url }: { url: string }) => <p>preview of {url}</p>,
}));

afterEach(cleanup);

const COMMIT = "https://github.com/acme/app/commit/abc123";

describe("LinkPreviewProvider", () => {
  it("previews external links inside elements that stop click propagation", async () => {
    render(
      <LinkPreviewProvider>
        <div onClick={(event) => event.stopPropagation()}>
          <a href={COMMIT} target="_blank" rel="noreferrer">
            abc123
          </a>
        </div>
      </LinkPreviewProvider>,
    );
    const notCanceled = fireEvent.click(screen.getByText("abc123"));
    expect(notCanceled).toBe(false);
    expect(await screen.findByRole("dialog", { name: "Link preview" })).toBeTruthy();
    expect(screen.getByText(`preview of ${COMMIT}`)).toBeTruthy();
  });

  it("leaves opted-out, same-origin and modified clicks alone", () => {
    render(
      <LinkPreviewProvider>
        <a href={COMMIT} data-no-preview>
          opted out
        </a>
        <a href="/acme/app/pull/1/files">internal</a>
        <a href={COMMIT}>modified</a>
      </LinkPreviewProvider>,
    );
    expect(fireEvent.click(screen.getByText("opted out"))).toBe(true);
    expect(fireEvent.click(screen.getByText("internal"))).toBe(true);
    expect(fireEvent.click(screen.getByText("modified"), { ctrlKey: true })).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
