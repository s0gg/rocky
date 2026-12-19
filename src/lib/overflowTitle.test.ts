/** @vitest-environment happy-dom */
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { installOverflowTitles } from "./overflowTitle.ts";

let uninstall: () => void;

beforeEach(() => {
  uninstall = installOverflowTitles(document);
});

afterEach(() => {
  uninstall();
  document.body.innerHTML = "";
});

/** Gives an element the box sizes a browser would lay out. */
function size(element: HTMLElement, scrollWidth: number, clientWidth: number) {
  Object.defineProperty(element, "scrollWidth", { configurable: true, get: () => scrollWidth });
  Object.defineProperty(element, "clientWidth", { configurable: true, get: () => clientWidth });
}

function ellipsis(html: string, scrollWidth: number, clientWidth: number): HTMLElement {
  const element = document.createElement("span");
  element.style.textOverflow = "ellipsis";
  element.style.overflow = "hidden";
  element.style.whiteSpace = "nowrap";
  element.innerHTML = html;
  size(element, scrollWidth, clientWidth);
  return element;
}

/** Moves the pointer onto an element (a move, since moves between elements inside a shadow root send no mouseover beyond it). */
function hover(target: Element) {
  target.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, composed: true }));
}

/** Moves the pointer away, so that the next hover enters the element anew. */
function leave() {
  hover(document.body);
}

describe("installOverflowTitles", () => {
  it("shows the full text of a cut-short element on hover", () => {
    const element = ellipsis("A very long <b>commit</b>\n  headline", 300, 100);
    document.body.append(element);
    hover(element.querySelector("b")!);
    expect(element.title).toBe("A very long commit headline");
  });

  it("adds nothing when the text fits", () => {
    const element = ellipsis("Short", 50, 100);
    document.body.append(element);
    hover(element);
    expect(element.hasAttribute("title")).toBe(false);
  });

  it("removes its title once the text fits again", () => {
    const element = ellipsis("Grows and shrinks", 300, 100);
    document.body.append(element);
    hover(element);
    expect(element.title).toBe("Grows and shrinks");
    size(element, 300, 400);
    leave();
    hover(element);
    expect(element.hasAttribute("title")).toBe(false);
  });

  it("follows text that changed since the last hover", () => {
    const element = ellipsis("First text", 300, 100);
    document.body.append(element);
    hover(element);
    leave();
    element.textContent = "Second text";
    hover(element);
    expect(element.title).toBe("Second text");
  });

  it("leaves a title the page set alone", () => {
    const element = ellipsis("src/a/very/long/path.ts", 300, 100);
    element.title = "Copy path";
    document.body.append(element);
    hover(element);
    expect(element.title).toBe("Copy path");
    size(element, 300, 400);
    leave();
    hover(element);
    expect(element.title).toBe("Copy path");
  });

  it("uses an ancestor's data-full-text when anything inside it is cut short", () => {
    const row = document.createElement("div");
    row.dataset.fullText = "docs/database/maps.ReceivableClosingCollection.svg";
    const name = ellipsis("maps.ReceivableClosingColl", 300, 100);
    const extension = document.createElement("span");
    extension.textContent = "svg";
    row.append(name, extension);
    document.body.append(row);
    // Hovering the part that is not cut short still names the whole item.
    hover(extension);
    expect(row.title).toBe("docs/database/maps.ReceivableClosingCollection.svg");
    expect(name.hasAttribute("title")).toBe(false);
    size(name, 100, 100);
    leave();
    hover(extension);
    expect(row.hasAttribute("title")).toBe(false);
  });

  it("reaches into open shadow roots", () => {
    const host = document.createElement("div");
    const shadow = host.attachShadow({ mode: "open" });
    const row = document.createElement("div");
    row.dataset.fullText = "prisma/migrations/20261211110000_add_reassignment/migration.sql";
    const label = ellipsis("migration.sql", 300, 100);
    row.append(label);
    shadow.append(row);
    document.body.append(host);
    hover(label);
    expect(row.title).toBe("prisma/migrations/20261211110000_add_reassignment/migration.sql");
  });

  it("looks again only once the pointer reaches another element", () => {
    const element = ellipsis("Some long text", 300, 100);
    document.body.append(element);
    hover(element);
    size(element, 300, 400);
    // Moving within the same element keeps the earlier answer.
    hover(element);
    expect(element.title).toBe("Some long text");
    leave();
    hover(element);
    expect(element.hasAttribute("title")).toBe(false);
  });

  it("stops listening once uninstalled", () => {
    uninstall();
    const element = ellipsis("A very long headline", 300, 100);
    document.body.append(element);
    hover(element);
    expect(element.hasAttribute("title")).toBe(false);
    uninstall = () => {};
  });
});
