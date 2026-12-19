/** Holds the title this module set, so a title the page set is never touched. */
const OWN = "data-overflow-title";

function isEllipsis(element: HTMLElement): boolean {
  return getComputedStyle(element).textOverflow === "ellipsis";
}

function isCutShort(element: Element): boolean {
  return (
    element instanceof HTMLElement &&
    element.scrollWidth > element.clientWidth &&
    isEllipsis(element)
  );
}

/** Sets (or, with null, removes) the title this module manages on an element. */
function setTitle(element: HTMLElement, text: string | null) {
  const current = element.getAttribute("title");
  const ours = current !== null && current === element.getAttribute(OWN);
  if (current !== null && !ours) return;
  if (text) {
    element.setAttribute("title", text);
    element.setAttribute(OWN, text);
  } else if (ours) {
    element.removeAttribute("title");
    element.removeAttribute(OWN);
  }
}

function update(path: EventTarget[]) {
  const elements = path.filter((node): node is HTMLElement => node instanceof HTMLElement);
  // An item that names its full text (a file tree row, whose label is cut into
  // several pieces) gets it whenever any piece of it is cut short.
  const item = elements.find((element) => element.dataset.fullText !== undefined);
  if (item) {
    const cut = isCutShort(item) || [...item.querySelectorAll("*")].some(isCutShort);
    setTitle(item, cut ? (item.dataset.fullText ?? null) : null);
    return;
  }
  const element = elements.find(isEllipsis);
  if (!element) return;
  const text = (element.textContent ?? "").replace(/\s+/g, " ").trim();
  setTitle(element, element.scrollWidth > element.clientWidth ? text : null);
}

/**
 * Lets the reader see the whole of any text cut short with an ellipsis: on
 * hover, such an element gets its full text as its title (or, inside an
 * element with `data-full-text`, that element gets that text). Elements that
 * fit, or that already have a title of their own, are left alone.
 *
 * Listens to pointer moves rather than mouseover: moves between elements
 * inside a shadow root (the file tree) send no mouseover beyond that root.
 * Each element is looked at once per visit, when the pointer reaches it.
 */
export function installOverflowTitles(root: Document): () => void {
  let last: EventTarget | undefined;
  const onMove = (event: Event) => {
    const path = event.composedPath();
    if (path[0] === last) return;
    last = path[0];
    update(path);
  };
  root.addEventListener("mousemove", onMove, { capture: true, passive: true });
  return () => root.removeEventListener("mousemove", onMove, { capture: true });
}
