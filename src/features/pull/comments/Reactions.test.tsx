/** @vitest-environment happy-dom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { Reactable, ReactorsResponse } from "../../../../shared/types.ts";
import { useReact, useReactors } from "../../../api/hooks.ts";
import { ReactionList, ReactionPicker } from "./Reactions.tsx";

vi.mock("../../../api/hooks.ts", () => ({ useReact: vi.fn(), useReactors: vi.fn() }));
vi.mock("../PullContext.tsx", () => ({
  usePullContext: () => ({ pr: { owner: "acme", repo: "app", number: 1 } }),
}));

const toggle = vi.fn();
let reactState: { isError: boolean; error: Error | null };
let reactors: ReactorsResponse;

beforeEach(() => {
  reactState = { isError: false, error: null };
  reactors = { groups: [{ content: "HEART", count: 2, logins: ["alice", "bob"] }] };
  vi.mocked(useReact).mockImplementation(
    () => ({ toggle, ...reactState }) as ReturnType<typeof useReact>,
  );
  vi.mocked(useReactors).mockImplementation(
    (_id, enabled) =>
      ({ data: enabled ? reactors : undefined }) as unknown as ReturnType<typeof useReactors>,
  );
});

afterEach(() => {
  cleanup();
  toggle.mockReset();
});

const subject = (overrides: Partial<Reactable> = {}): Reactable => ({
  id: "IC_1",
  viewerCanReact: true,
  reactions: [
    { content: "THUMBS_UP", count: 1, viewerHasReacted: false },
    { content: "HEART", count: 2, viewerHasReacted: true },
  ],
  ...overrides,
});

describe("ReactionList", () => {
  it("shows each reaction with its count and marks the viewer's own", () => {
    render(<ReactionList subject={subject()} />);
    const heart = screen.getByRole("button", { name: "heart (2)" });
    expect(heart.textContent).toBe("❤️2");
    expect(heart.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "thumbs up (1)" }).getAttribute("aria-pressed")).toBe(
      "false",
    );
    expect(vi.mocked(useReact)).toHaveBeenCalledWith(
      { owner: "acme", repo: "app", number: 1 },
      "IC_1",
    );
  });

  it("toggles the viewer's reaction when clicked", () => {
    render(<ReactionList subject={subject()} />);
    fireEvent.click(screen.getByRole("button", { name: "heart (2)" }));
    fireEvent.click(screen.getByRole("button", { name: "thumbs up (1)" }));
    expect(toggle.mock.calls).toEqual([["HEART"], ["THUMBS_UP"]]);
  });

  it("only shows reactions when the viewer cannot react", () => {
    render(<ReactionList subject={subject({ viewerCanReact: false })} />);
    const heart = screen.getByRole("button", { name: "heart (2)" });
    expect(heart.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(heart);
    expect(toggle).not.toHaveBeenCalled();
  });

  it("renders nothing without reactions", () => {
    const { container } = render(<ReactionList subject={subject({ reactions: [] })} />);
    expect(container.textContent).toBe("");
  });

  it("names who reacted once the viewer points at the reactions", async () => {
    render(<ReactionList subject={subject()} />);
    expect(vi.mocked(useReactors)).toHaveBeenLastCalledWith("IC_1", false);
    fireEvent.focus(screen.getByRole("button", { name: "heart (2)" }));
    expect(vi.mocked(useReactors)).toHaveBeenLastCalledWith("IC_1", true);
    expect((await screen.findByRole("tooltip")).textContent).toBe(
      "alice and bob reacted with heart",
    );
  });

  it("explains a failed change", () => {
    reactState = { isError: true, error: new Error("Resource not accessible") };
    render(<ReactionList subject={subject()} />);
    expect(screen.getByText("Couldn't update the reaction: Resource not accessible")).toBeTruthy();
  });
});

describe("ReactionPicker", () => {
  it("offers every reaction and toggles the chosen one", async () => {
    render(<ReactionPicker subject={subject()} />);
    fireEvent.click(screen.getByRole("button", { name: "Add reaction" }));
    const options = await screen.findAllByRole("button", { pressed: false });
    expect(screen.getByRole("button", { name: "heart" }).getAttribute("aria-pressed")).toBe("true");
    expect(options.length + 1).toBe(8);
    fireEvent.click(screen.getByRole("button", { name: "rocket" }));
    expect(toggle).toHaveBeenCalledWith("ROCKET");
    expect(screen.queryByRole("button", { name: "rocket" })).toBeNull();
  });

  it("removes the viewer's reaction when chosen again", async () => {
    render(<ReactionPicker subject={subject()} />);
    fireEvent.click(screen.getByRole("button", { name: "Add reaction" }));
    fireEvent.click(await screen.findByRole("button", { name: "heart" }));
    expect(toggle).toHaveBeenCalledWith("HEART");
  });

  it("is hidden when the viewer cannot react", () => {
    render(<ReactionPicker subject={subject({ viewerCanReact: false })} />);
    expect(screen.queryByRole("button", { name: "Add reaction" })).toBeNull();
  });

  it("explains a failed change", () => {
    reactState = { isError: true, error: new Error("forbidden") };
    render(<ReactionPicker subject={subject({ reactions: [] })} />);
    expect(screen.getByText("Couldn't update the reaction: forbidden")).toBeTruthy();
  });
});
