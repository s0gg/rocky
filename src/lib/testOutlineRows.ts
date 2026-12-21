import type { SyntaxNode } from "@lezer/common";

/** One row of the table of a parameterized test. */
export interface TableRow {
  from: number;
  to: number;
  /** What `%s` and the like stand for, in order. */
  values: SyntaxNode[];
  /** What `$name` stands for: a property of this value… */
  object?: SyntaxNode;
  /** …or the cell under that heading. */
  cells?: ReadonlyMap<string, SyntaxNode>;
}

const MAX_VALUE_LENGTH = 100;

const TEXTS = new Set(["String", "TemplateString"]);
/** Values that read the same in the source as in the test's name. */
const PLAIN = new Set([
  "Number",
  "BooleanLiteral",
  "null",
  "RegExp",
  "UnaryExpression",
  "ArrayExpression",
  "ObjectExpression",
]);
/** Values known only at run time, but whose properties can be named. */
const REFERENCES = new Set(["VariableName", "MemberExpression"]);

export const isText = (node: SyntaxNode) => TEXTS.has(node.name);

const ESCAPE = /\\(?:u\{([\da-f]+)\}|u([\da-f]{4})|x([\da-f]{2})|(\r?\n|[^]))/gi;

/** The text of a string literal; `${…}` in a template stays as it is, line breaks become spaces. */
export function literalText(node: SyntaxNode, source: string): string {
  return source
    .slice(node.from + 1, node.to - 1)
    .replace(ESCAPE, (_match, long, short, byte, char: string | undefined) => {
      const code = long ?? short ?? byte;
      if (code) return String.fromCodePoint(Math.min(Number.parseInt(code, 16), 0x10ffff));
      return /^[nrt]$/.test(char!) ? " " : char!.trim();
    });
}

/**
 * The rows of `it.each([…])`, `it.for([…])` or a tagged table, when they are
 * written out, directly or in a variable of the same file; empty otherwise.
 */
export function tableRows(
  callee: SyntaxNode,
  source: string,
  variables: ReadonlyMap<string, SyntaxNode>,
): TableRow[] {
  let member = callee.firstChild;
  if (member?.name === "InstantiationExpression") member = member.firstChild;
  if (member?.name !== "MemberExpression") return [];
  const factory = source.slice(member.lastChild!.from, member.lastChild!.to);
  if (factory !== "each" && factory !== "for") return [];

  if (callee.name === "TaggedTemplateExpression") return taggedRows(callee.lastChild!, source);
  let table = callee.getChild("ArgList")?.firstChild?.nextSibling ?? null;
  if (table?.name === "VariableName") {
    table = variables.get(source.slice(table.from, table.to)) ?? null;
  }
  // `[…] as const` and `[…] satisfies Row[]`.
  if (table?.name === "BinaryExpression") table = table.firstChild;
  if (table?.name !== "ArrayExpression") return [];
  return elements(table).map(({ node, spread }) => ({
    from: node.from,
    to: node.to,
    values: spread
      ? []
      : node.name === "ArrayExpression"
        ? elements(node).map((e) => e.node)
        : [node],
    ...(!spread && { object: node }),
  }));
}

function elements(array: SyntaxNode): Array<{ node: SyntaxNode; spread: boolean }> {
  const found: Array<{ node: SyntaxNode; spread: boolean }> = [];
  let spread = false;
  for (let node = array.firstChild; node; node = node.nextSibling) {
    if (node.name === "Spread") spread = true;
    else if (!/^(?:[[\],⚠]|LineComment|BlockComment)$/.test(node.name)) {
      found.push({ node, spread });
      spread = false;
    }
  }
  return found;
}

/** Rows of a table like `a | b` over `${1} | ${2}`. */
function taggedRows(template: SyntaxNode, source: string): TableRow[] {
  const all = template.getChildren("Interpolation");
  if (all.length === 0) return [];
  const headings = source
    .slice(template.from + 1, all[0]!.from)
    .split("|")
    .map((heading) => heading.trim());
  const rows: TableRow[] = [];
  for (let i = 0; i + headings.length <= all.length; i += headings.length) {
    const row = all.slice(i, i + headings.length);
    const cells = new Map<string, SyntaxNode>();
    row.forEach((cell, column) => {
      const value = cell.firstChild?.nextSibling;
      if (value) cells.set(headings[column]!, value);
    });
    rows.push({ from: row[0]!.from, to: row.at(-1)!.to, values: [], cells });
  }
  return rows;
}

const PLACEHOLDER = /%([%#$sdifjoOp])|\$([A-Za-z_]\w*(?:\.\w+)*)/g;

/**
 * Fills a row into a test's name. Returns null when that changes nothing that
 * tells rows apart; `value` is the first one used.
 */
export function fillName(
  template: string,
  row: TableRow,
  index: number,
  source: string,
): { name: string; value: SyntaxNode } | null {
  let next = 0;
  const used: SyntaxNode[] = [];
  const use = ({ text, node }: Shown) => {
    used.push(node);
    return text;
  };
  const name = template.replace(
    PLACEHOLDER,
    (match, directive: string | undefined, path: string | undefined) => {
      if (path) {
        const names = path.split(".");
        const cell = row.cells?.get(names[0]!);
        const found = cell
          ? lookUp(cell, names.slice(1), source)
          : row.object
            ? lookUp(row.object, names, source)
            : null;
        return found ? use(found) : match;
      }
      if (directive === "%") return "%";
      if (directive === "#") return String(index);
      if (directive === "$") return String(index + 1);
      const value = row.values[next++];
      return value ? use(show(value, source)) : match;
    },
  );
  return used[0] ? { name, value: used[0] } : null;
}

interface Shown {
  text: string;
  node: SyntaxNode;
}

/** What the property at `path` of a value looks like, or null if that cannot be told. */
function lookUp(node: SyntaxNode, path: string[], source: string): Shown | null {
  const [name, ...rest] = path;
  if (name === undefined) return show(node, source);
  if (REFERENCES.has(node.name)) {
    return { text: atRunTime([codeOf(node, source), ...path].join(".")), node };
  }
  if (node.name !== "ObjectExpression") return null;
  for (const property of node.getChildren("Property")) {
    const label = property.firstChild!;
    const labelText = isText(label) ? literalText(label, source) : codeOf(label, source);
    if (labelText !== name) continue;
    if (property.getChild(":")) return lookUp(property.lastChild!, rest, source);
    // `{ name }`
    return { text: atRunTime(path.join(".")), node: property };
  }
  return null;
}

function show(node: SyntaxNode, source: string): Shown {
  const code = codeOf(node, source);
  if (isText(node)) return { text: shorten(literalText(node, source)), node };
  const plain = PLAIN.has(node.name) || code === "undefined";
  return { text: plain ? shorten(code) : atRunTime(code), node };
}

const atRunTime = (code: string) => `\${${shorten(code)}}`;

const codeOf = (node: SyntaxNode, source: string) => source.slice(node.from, node.to);

function shorten(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > MAX_VALUE_LENGTH ? `${line.slice(0, MAX_VALUE_LENGTH - 1)}…` : line;
}
