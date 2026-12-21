import type { SyntaxNode } from "@lezer/common";
import { parser } from "@lezer/javascript";
import type { LineLookup, TestNode } from "./testOutline.ts";
import { fillName, isText, literalText, tableRows } from "./testOutlineRows.ts";

const ROOTS = new Map<string, Pick<TestNode, "kind" | "mode">>([
  ["describe", { kind: "group" }],
  ["suite", { kind: "group" }],
  ["context", { kind: "group" }],
  ["fdescribe", { kind: "group", mode: "only" }],
  ["fcontext", { kind: "group", mode: "only" }],
  ["xdescribe", { kind: "group", mode: "skip" }],
  ["xcontext", { kind: "group", mode: "skip" }],
  ["test", { kind: "test" }],
  ["it", { kind: "test" }],
  ["specify", { kind: "test" }],
  ["fit", { kind: "test", mode: "only" }],
  ["xit", { kind: "test", mode: "skip" }],
  ["xtest", { kind: "test", mode: "skip" }],
  ["xspecify", { kind: "test", mode: "skip" }],
]);

/** What may follow a test function, as in `test.concurrent.only`; other members are not tests. */
const MODIFIERS = new Map<string, Partial<Pick<TestNode, "kind" | "mode">>>([
  ["only", { mode: "only" }],
  ["skip", { mode: "skip" }],
  ["ignore", { mode: "skip" }],
  ["fixme", { mode: "skip" }],
  ["todo", { mode: "todo" }],
  ["describe", { kind: "group" }],
  ["suite", { kind: "group" }],
  ["concurrent", {}],
  ["sequential", {}],
  ["serial", {}],
  ["parallel", {}],
  ["shuffle", {}],
  ["fail", {}],
  ["fails", {}],
  ["failing", {}],
]);

/** Members that are called first and return the test function: `it.each(rows)("name", fn)`. */
const FACTORIES = new Set(["each", "for", "if", "skipIf", "runIf", "todoIf"]);

/** Playwright also calls these inside a test: `test.skip(condition, reason)`. */
const CONDITIONAL = new Set(["skip", "fixme", "fail"]);

const FUNCTIONS = new Set(["ArrowFunction", "FunctionExpression"]);
const NOT_ARGUMENTS = new Set(["(", ")", ",", "LineComment", "BlockComment", "⚠"]);

const oneLine = (name: string) => name.replace(/\s+/g, " ").trim();

export function scriptTests(path: string, source: string, lineAt: LineLookup): TestNode[] {
  const typescript = /\.[cm]?tsx?$/.test(path);
  const jsx = !/\.[cm]?ts$/.test(path);
  const tree = parser
    .configure({ dialect: [typescript && "ts", jsx && "jsx"].filter(Boolean).join(" ") })
    .parse(source);
  const text = (node: SyntaxNode) => source.slice(node.from, node.to);
  /** Test functions made with `test.extend(…)`. */
  const extended = new Set<string>();
  /** What variables were declared with, for tables kept in one. */
  const variables = new Map<string, SyntaxNode>();

  /** `["it", "only"]` for `it.only`, `it.only.each(rows)` and so on; null for other callees. */
  const callee = (node: SyntaxNode | null): string[] | null => {
    const first = node?.firstChild ?? null;
    switch (node?.name) {
      case "VariableName":
        return [text(node)];
      case "MemberExpression": {
        const member = node.lastChild!;
        const object = member.name === "PropertyName" ? callee(first) : null;
        return object && [...object, text(member)];
      }
      case "InstantiationExpression":
        return callee(first);
      case "CallExpression":
      case "TaggedTemplateExpression": {
        const called = first?.name === "InstantiationExpression" ? first.firstChild : first;
        if (called?.name !== "MemberExpression" || !FACTORIES.has(text(called.lastChild!))) {
          return null;
        }
        return callee(called.firstChild);
      }
      default:
        return null;
    }
  };

  const nameOf = (node: SyntaxNode): string => {
    if (isText(node)) return literalText(node, source);
    if (node.name === "BinaryExpression" && node.getChild("ArithOp")) {
      return nameOf(node.firstChild!) + nameOf(node.lastChild!);
    }
    return `\${${text(node)}}`;
  };

  /** Deno also takes the name from an options object or a named function. */
  const nameWithin = (node: SyntaxNode): SyntaxNode | null => {
    if (node.name === "FunctionExpression") return node.getChild("VariableDefinition");
    if (node.name !== "ObjectExpression") return null;
    const property = node
      .getChildren("Property")
      .find((p) => p.firstChild!.name === "PropertyDefinition" && text(p.firstChild!) === "name");
    return property && isText(property.lastChild!) ? property.lastChild : null;
  };

  /** The tests a call defines: one, or one per row of a parameterized test; null for other calls. */
  const readCall = (call: SyntaxNode, insideTest: boolean): TestNode[] | null => {
    const list = call.getChild("ArgList");
    const names = list && callee(call.firstChild);
    if (!names) return null;

    const args: SyntaxNode[] = [];
    for (let arg = list.firstChild; arg; arg = arg.nextSibling) {
      if (!NOT_ARGUMENTS.has(arg.name)) args.push(arg);
    }
    const [title, second] = args;
    if (!title) return null;
    const hasFunction = args.slice(1).some((arg) => FUNCTIONS.has(arg.name));

    if (names[0] === "Deno") names.shift();
    let [root = "", ...members] = names;
    // A subtest of node:test: `t.test("name", fn)`. Not `pattern.test(text)`.
    if (insideTest && !ROOTS.has(root) && members[0] === "test" && hasFunction) {
      [root = "", ...members] = members;
    }
    const known = ROOTS.get(extended.has(root) ? "test" : root);
    if (!known) return null;
    let { kind, mode } = known;
    for (const member of members) {
      const modifier = MODIFIERS.get(member);
      if (!modifier) return null;
      kind = modifier.kind ?? kind;
      mode = modifier.mode ?? mode;
    }

    let nameNode = title;
    let name: string;
    if (second) {
      if (isText(second)) return null;
      const named = isText(title) || title.name === "BinaryExpression";
      if (!named && !hasFunction && members.some((m) => CONDITIONAL.has(m))) return null;
      name = nameOf(title);
    } else if (isText(title)) {
      // A name without a function is a test still to be written.
      mode ??= "todo";
      name = nameOf(title);
    } else {
      const inner = nameWithin(title);
      if (!inner) return null;
      nameNode = inner;
      name = isText(inner) ? nameOf(inner) : text(inner);
    }
    const shared = { kind, ...(mode && { mode }), children: [] };
    const body = {
      line: lineAt(nameNode.from),
      startLine: lineAt(nameNode.from),
      endLine: lineAt(call.to),
    };
    const rows = tableRows(call.firstChild!, source, variables);
    const filled = rows.map((row, index) => fillName(name, row, index, source));
    // Rows that look all the same are one test to the reader.
    if (filled.some((row) => row !== null)) {
      return rows.map((row, index) => {
        const value = filled[index]?.value;
        return {
          ...shared,
          name: oneLine(filled[index]?.name ?? name),
          key: text(value ?? nameNode),
          line: lineAt(value?.from ?? row.from),
          startLine: lineAt(row.from),
          endLine: lineAt(row.to),
          body,
        };
      });
    }
    return [
      {
        ...shared,
        name: oneLine(name),
        key: text(nameNode),
        ...body,
        startLine: lineAt(call.from),
      },
    ];
  };

  const top: TestNode[] = [];
  const open: Array<{ node: TestNode; to: number }> = [];
  tree.iterate({
    enter: (ref) => {
      if (ref.name === "VariableDeclaration") {
        const variable = ref.node.getChild("VariableDefinition");
        const value = ref.node.getChild("Equals")?.nextSibling;
        if (variable && value) variables.set(text(variable), value);
        if (variable && value?.name === "CallExpression") {
          if (callee(value.firstChild)?.at(-1) === "extend") extended.add(text(variable));
        }
        return;
      }
      if (ref.name !== "CallExpression") return;
      while (open.length > 0 && open.at(-1)!.to <= ref.from) open.pop();
      const parent = open.at(-1)?.node;
      const nodes = readCall(ref.node, parent?.kind === "test");
      if (!nodes) return;
      (parent?.children ?? top).push(...nodes);
      // The rows of a parameterized group share their children.
      open.push({ node: nodes[0]!, to: ref.to });
    },
  });
  return top;
}
