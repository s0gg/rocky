import type { SyntaxNodeRef } from "@lezer/common";
import { parser } from "@lezer/rust";
import type { LineLookup, TestNode } from "./testOutline.ts";

/** Last part of the attributes that make a function a test: `test`, `tokio::test`, `rstest`… */
const TEST_ATTRIBUTE = /^(?:g?test|\w+_test|rstest|quickcheck|proptest|test_case|test_matrix)$/;

/** Last parts of the names in an attribute; those of `cfg_attr(condition, …)` if it wraps some. */
function attributeNames(attribute: string): string[] {
  const path = /^\s*(\w+(?:\s*::\s*\w+)*)/.exec(attribute)?.[1];
  if (!path) return [];
  if (path !== "cfg_attr") return [path.split("::").at(-1)!.trim()];
  const wrapped: string[] = [""];
  let depth = 0;
  for (const char of attribute.slice(path.length).replace(/"(?:\\.|[^"\\])*"/g, "")) {
    if (char === "(") depth++;
    if (char === ")") depth--;
    if (char === "," && depth === 1) wrapped.push("");
    else wrapped[wrapped.length - 1] += char;
  }
  // Only sometimes ignored is not ignored.
  return wrapped
    .slice(1)
    .flatMap(attributeNames)
    .filter((name) => name !== "ignore");
}

/**
 * Reads the token stream rather than the syntax tree, so that tests inside
 * macro calls (`proptest! { … }`) are found, and syntax newer than the parser
 * does not get in the way.
 */
export function rustTests(source: string, lineAt: LineLookup): TestNode[] {
  const top: TestNode[] = [];
  /** One entry per open brace; null for braces that are neither a module's nor a test's. */
  const open: Array<TestNode | null> = [];
  /** Attributes since the last item. */
  let attributes: { from: number; names: string[] } | null = null;
  /** The last `fn` or `mod`, or the module just named; what follows must follow directly. */
  let previous: {
    keyword: "fn" | "mod";
    /** Start of the item with its attributes, and of the keyword. */
    from: number;
    start: number;
    to: number;
    module?: TestNode;
  } | null = null;
  /** A test whose body has not started yet. */
  let awaitingBody: TestNode | null = null;

  const attach = (node: TestNode) =>
    (open.findLast((entry) => entry !== null)?.children ?? top).push(node);
  const remember = (keyword: "fn" | "mod", { from: start, to }: SyntaxNodeRef) => {
    previous = { keyword, from: attributes?.from ?? start, start, to };
  };
  const takePrevious = (ref: SyntaxNodeRef) => {
    const taken = previous;
    previous = null;
    return taken && source.slice(taken.to, ref.from).trim() === "" ? taken : null;
  };

  const enter = (ref: SyntaxNodeRef): boolean | void => {
    // A template, not tests by itself.
    if (ref.name === "MacroDefinition") return false;
    // Inside macro calls, attributes are only brackets after a "#".
    const before = source.slice(Math.max(0, ref.from - 8), ref.from);
    if (ref.name === "Attribute" || (source[ref.from] === "[" && /#\s*$/.test(before))) {
      attributes ??= { from: ref.from, names: [] };
      const text = source.slice(source.indexOf("[", ref.from) + 1, ref.to);
      attributes.names.push(...attributeNames(text));
      return false;
    }

    switch (ref.name) {
      case "{": {
        const module = takePrevious(ref)?.module ?? null;
        if (module) attach(module);
        open.push(module ?? awaitingBody);
        awaitingBody = null;
        attributes = null;
        break;
      }
      case "}": {
        const closed = open.pop();
        if (closed) closed.endLine = lineAt(ref.from);
        attributes = null;
        break;
      }
      case ";":
        attributes = null;
        break;
      case "fn":
      case "mod":
        remember(ref.name, ref);
        break;
      case "Identifier":
      case "BoundIdentifier": {
        const name = source.slice(ref.from, ref.to);
        // Keywords are plain names inside macro calls.
        if (name === "fn" || name === "mod") {
          remember(name, ref);
          break;
        }
        const item = takePrevious(ref);
        if (!item || item.module) break;
        const line = lineAt(ref.from);
        const kind = item.keyword === "mod" ? "group" : "test";
        const node: TestNode = {
          kind,
          name,
          key: source.slice(item.start, ref.to),
          line,
          startLine: lineAt(item.from),
          endLine: line,
          children: [],
        };
        if (kind === "group") {
          previous = { ...item, to: ref.to, module: node };
          break;
        }
        if (attributes?.names.some((attribute) => TEST_ATTRIBUTE.test(attribute))) {
          if (attributes.names.includes("ignore")) node.mode = "skip";
          attach(node);
          awaitingBody = node;
        }
        attributes = null;
        break;
      }
    }
  };
  parser.parse(source).iterate({ enter });
  return withoutEmptyGroups(top);
}

function withoutEmptyGroups(nodes: TestNode[]): TestNode[] {
  return nodes.flatMap((node) => {
    const children = withoutEmptyGroups(node.children);
    return node.kind === "group" && children.length === 0 ? [] : [{ ...node, children }];
  });
}
