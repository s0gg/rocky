import { describe, expect, it } from "vite-plus/test";
import { countTests, mayContainTests, testOutline, type TestNode } from "./testOutline.ts";

/** The outline as indented text: groups end with "/", modes follow in brackets. */
function draw(nodes: TestNode[], indent = ""): string[] {
  return nodes.flatMap((node) => [
    `${indent}${node.name}${node.kind === "group" ? "/" : ""}${node.mode ? ` [${node.mode}]` : ""}`,
    ...draw(node.children, `${indent}  `),
  ]);
}
const ts = (source: string, path = "a.test.ts") => draw(testOutline(path, source));
const rust = (source: string) => draw(testOutline("src/lib.rs", source));

describe("mayContainTests", () => {
  it.each([
    "src/a.test.ts",
    "src/a.spec.tsx",
    "src/__tests__/a.ts",
    "tests/login.ts",
    "e2e/login.ts",
    "cypress/login.cy.js",
    "mod_test.ts",
    "a.test.mts",
  ])("looks into the script %s", (path) => {
    expect(mayContainTests(path)).toBe(true);
  });

  it("looks into every Rust file, since unit tests live next to the code", () => {
    expect(mayContainTests("src/lib.rs")).toBe(true);
  });

  it.each(["src/a.ts", "src/latest.ts", "src/contest/a.ts", "tests/data.json", "a.test.ts.snap"])(
    "leaves %s alone",
    (path) => {
      expect(mayContainTests(path)).toBe(false);
      expect(testOutline(path, 'test("a", () => {});')).toEqual([]);
    },
  );
});

describe("testOutline for TypeScript", () => {
  it("nests tests in their groups", () => {
    expect(
      ts(`
        import { describe, it } from "vitest";
        describe("cart", () => {
          beforeEach(() => reset());
          it("starts empty", () => {});
          describe('when full', function () {
            test("refuses more", async () => { await x(); }, 5000);
          });
        });
        test("alone", run);
      `),
    ).toEqual(["cart/", "  starts empty", "  when full/", "    refuses more", "alone"]);
  });

  it("lists a parameterized test once per row, as the runner does", () => {
    expect(
      ts(`
        describe.each([1, 2])("size %i", (n) => {
          it("fits", () => {});
        });
        it.each<Row>([
          { title: "adds", a: 1, at: { x: 5 } },
          // A row of its own.
          { title: \`takes\`, "a": -1, at },
        ])("$title $a at $at.x.", ({ a }) => {});
        test.for([["a", true], ["b", null]])("%s is %s (%#, %$), 100%%", () => {});
        test.each\`
          a    | b
          \${1} | \${"x"}
          \${2} | \${{ y: 1 }}
        \`("$a and $b", ({ a, b }) => {});
        const kinds: Kind[] = ["c", Kind.D] as const;
        test.concurrent.each(kinds)("kind %s", () => {});
        test.each([caseA])("$name", () => {});
      `),
    ).toEqual([
      "size 1/",
      "  fits",
      "size 2/",
      "  fits",
      "adds 1 at 5.",
      "takes -1 at ${at.x}.",
      "a is true (0, 1), 100%",
      "b is null (1, 2), 100%",
      "1 and x",
      "2 and { y: 1 }",
      "kind c",
      "kind ${Kind.D}",
      "${caseA.name}",
    ]);
  });

  it("lists a parameterized test once when its rows cannot be told apart", () => {
    expect(
      ts(`
        it.each(load())("row $x of %s", () => {});
        it.each([1, 2])("costs $5", () => {});
        it.each([{ a: 1 }])("has no $b", () => {});
        it.each([{ a: 1 }, ...more])("a is $a", () => {});
        it.skipIf([1, 2])("is %s", () => {});
      `),
    ).toEqual(["row $x of %s", "costs $5", "has no $b", "a is 1", "a is $a", "is %s"]);
  });

  it("shortens long values", () => {
    const [name] = ts(`it.each([[${JSON.stringify("x".repeat(500))}], [{ a: 1 }]])("%s!", f);`);
    expect(name!.length).toBeLessThan(150);
    expect(name).toMatch(/^x+…!$/);
  });

  it("marks skipped, planned and focused tests", () => {
    expect(
      ts(`
        describe.skip("a", () => { it.only("b", () => {}); });
        it.todo("c");
        it("d");
        xit("e", () => {});
        fdescribe("f", () => { test.skipIf(ci)("g", () => {}); });
        test.fixme("h", async () => {});
      `),
    ).toEqual([
      "a/ [skip]",
      "  b [only]",
      "c [todo]",
      "d [todo]",
      "e [skip]",
      "f/ [only]",
      "  g",
      "h [skip]",
    ]);
  });

  it("shows the parts of a name that are only known at run time as ${…}", () => {
    expect(
      ts(`
        describe(Cart, () => {
          describe(Cart.name, () => {
            for (const n of [1, 2]) it(\`takes \${n} items\`, () => {});
            cases.forEach(({ title }) => { it(title, () => {}); });
            it("a" + ' long ' + name, () => {});
          });
        });
      `),
    ).toEqual([
      "${Cart}/",
      "  ${Cart.name}/",
      "    takes ${n} items",
      "    ${title}",
      "    a long ${name}",
    ]);
  });

  it("unescapes names and keeps them on one line", () => {
    expect(
      ts(`
        it('doesn\\'t break', () => {});
        it("a \\"b\\" \\u3042\\n c", () => {});
        it(\`two
            lines \\\`x\\\`\`, () => {});
      `),
    ).toEqual(["doesn't break", 'a "b" あ c', "two lines `x`"]);
  });

  it("reads Playwright tests without mistaking its helpers for tests", () => {
    expect(
      ts(`
        const base = test.extend<Fixtures>({ page: async ({}, use) => { await use(1); } });
        const signedIn = base.extend({});
        test.use({ locale: "ja" });
        test.describe.configure({ mode: "parallel" });
        test.describe("login", () => {
          test.beforeEach("open", async ({ page }) => {});
          test.skip(isCI, "not in CI");
          test.skip(({ browserName }) => browserName === "webkit", "broken");
          test("works", { tag: "@fast" }, async ({ page }) => {
            test.slow();
            test.skip(true, reason);
            await test.step("fill in", async () => {});
          });
          signedIn("greets", async () => {});
        });
      `),
    ).toEqual(["login/", "  works", "  greets"]);
  });

  it("reads tests of Node.js and Deno", () => {
    expect(
      ts(`
        test("parent", async (t) => {
          await t.test("child", () => {});
          assert(/a/.test("a"));
          pattern.test(value, 1);
        });
        Deno.test("deno", () => {});
        Deno.test.ignore("ignored", () => {});
        Deno.test({ name: "options", fn() {} });
        Deno.test(function named() {});
      `),
    ).toEqual(["parent", "  child", "deno", "ignored [skip]", "options", "named"]);
  });

  it("ignores comments, strings and other calls", () => {
    expect(
      ts(`
        // it("commented out", () => {});
        /* describe("gone", () => {}); */
        const code = 'it("quoted", () => {})';
        const template = \`test("templated", () => {})\`;
        it(/* why */ "real", // because
          () => {});
        context.set("key", () => {});
        unit("no", () => {});
        obj.it("no", () => {});
        it.each([1, 2]);
        toString("no", () => {});
        it.constructor("no", () => {});
        const context = createContext();
      `),
    ).toEqual(["real"]);
  });

  it("reads TSX, and generics and casts that are not JSX in .ts", () => {
    expect(
      ts(
        `it("renders", () => { render(<App a={() => <b>it("x", () => 1)</b>} />); });`,
        "a.test.tsx",
      ),
    ).toEqual(["renders"]);
    expect(
      ts(`it("casts", () => { const a = <T>(x: T) => <Foo>x; }); it("next", () => {});`),
    ).toEqual(["casts", "next"]);
  });

  it("carries on after code it cannot read", () => {
    expect(
      ts(`
        describe("a", () => {
          it("b", () => { const = ; });
          it("c", () => {});
        });
        it("d", () => {});
      `),
    ).toEqual(["a/", "  b", "  c", "d"]);
  });
});

describe("testOutline for Rust", () => {
  it("nests tests in their modules", () => {
    expect(
      rust(`
        fn helper() {}
        mod other { fn nothing() {} }
        #[cfg(test)]
        mod tests {
            use super::*;
            fn fixture() -> u8 { 1 }
            #[test]
            fn adds() { assert_eq!(1 + 1, 2); }
            mod nested {
                #[test]
                #[should_panic(expected = "}")]
                pub(crate) fn overflows() {}
            }
            #[test]
            fn subtracts() {}
        }
      `),
    ).toEqual(["tests/", "  adds", "  nested/", "    overflows", "  subtracts"]);
  });

  it("knows the attributes of common test libraries", () => {
    expect(
      rust(`
        #[tokio::test(flavor = "multi_thread")]
        async fn tokio_test() {}
        #[rstest]
        #[case::one(1)]
        #[case(2)]
        fn cases(#[case] n: u32) {}
        #[test_case(1 ; "one")]
        fn test_cases(n: u32) {}
        #[wasm_bindgen_test]
        fn wasm() {}
        #[sqlx::test(migrations = "a")]
        async fn database(pool: PgPool) -> sqlx::Result<()> { Ok(()) }
        #[quickcheck]
        fn quick(xs: Vec<u8>) -> bool { true }
        #[gtest]
        fn google() {}
      `),
    ).toEqual(["tokio_test", "cases", "test_cases", "wasm", "database", "quick", "google"]);
  });

  it("marks ignored tests", () => {
    expect(
      rust(`
        #[test]
        #[ignore = "slow"]
        fn slow() {}
        #[ignore]
        #[test]
        fn slower() {}
        #[test]
        #[cfg_attr(miri, ignore)]
        fn usual() {}
      `),
    ).toEqual(["slow [skip]", "slower [skip]", "usual"]);
  });

  it("reads test attributes that depend on the platform", () => {
    expect(
      rust(`
        #[cfg_attr(not(target_arch = "wasm32"), test)]
        #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
        fn everywhere() {}
        #[cfg_attr(all(unix, feature = "a, b"), allow(x), tokio::test(flavor = "y"))]
        async fn unix() {}
        #[cfg_attr(not(test), allow(dead_code))]
        #[cfg_attr(any(kani, test), derive(Debug))]
        fn helper() {}
      `),
    ).toEqual(["everywhere", "unix"]);
  });

  it("finds tests inside macro calls but not in macro definitions", () => {
    expect(
      rust(`
        macro_rules! make { ($name:ident) => { #[test] fn $name() {} #[test] fn template() {} } }
        mod props {
            proptest! {
                #![proptest_config(ProptestConfig::default())]
                #[test]
                fn holds(s in "\\\\PC*", n in 0..10) { prop_assert!(n < 10); }
            }
        }
      `),
    ).toEqual(["props/", "  holds"]);
  });

  it("ignores comments, strings and unrelated attributes", () => {
    expect(
      rust(`
        // #[test]
        fn a<'a>(x: &'a str) -> char { '{' }
        /* #[test] /* nested */ fn b() {} */
        /// \`\`\`
        /// #[test]
        /// fn c() {}
        /// \`\`\`
        const D: &str = r##"#[test] fn d() {} "# "##;
        #[cfg(test)]
        fn only_in_tests() {}
        #[bench]
        fn speed(b: &mut Bencher) {}
        #[test]
        // about e
        /// More about e.
        fn e() {}
        #[test]
        const F: u8 = 1;
        fn f() {}
      `),
    ).toEqual(["e"]);
  });

  it("carries on after syntax it does not know", () => {
    expect(
      rust(`
        mod tests {
            #[test]
            fn a() { let x = 1 ?? 2; if let Some(y) = z && let Some(w) = y { } }
            #[test]
            fn b() { let s = c"text"; let f = async || {}; }
        }
        #[test]
        fn c() {}
      `),
    ).toEqual(["tests/", "  a", "  b", "c"]);
  });
});

describe("positions", () => {
  it("gives the line of the name and the lines the test spans", () => {
    const [group] = testOutline(
      "a.test.ts",
      ['describe("g", () => {', "  it.each(", "    rows,", '  )("t", () => {', "  });", "});"].join(
        "\n",
      ),
    );
    expect(group).toMatchObject({ line: 1, startLine: 1, endLine: 6, key: '"g"' });
    expect(group!.children[0]).toMatchObject({ line: 4, startLine: 2, endLine: 5, key: '"t"' });
  });

  it("gives the lines of a row apart from those of the code it runs", () => {
    const nodes = testOutline(
      "a.test.ts",
      ["it.each([", "  {", '    n: "a",', "  },", '  { n: "b" },', '])("$n", () => {', "});"].join(
        "\n",
      ),
    );
    const body = { line: 6, startLine: 6, endLine: 7 };
    expect(nodes).toMatchObject([
      { name: "a", key: '"a"', line: 3, startLine: 2, endLine: 4, body },
      { name: "b", key: '"b"', line: 5, startLine: 5, endLine: 5, body },
    ]);
  });

  it("includes the attributes of a Rust test", () => {
    const [test] = testOutline(
      "src/lib.rs",
      ["fn x() {}", "#[test]", '#[should_panic = "}"]', "fn a() {", "  if b { c }", "}"].join("\n"),
    );
    expect(test).toMatchObject({ line: 4, startLine: 2, endLine: 6, key: "fn a" });
  });
});

describe("countTests", () => {
  it("counts the tests, not the groups", () => {
    const nodes = testOutline(
      "a.test.ts",
      `describe("a", () => { it("b", f); describe("c", () => { it("d", f); }); }); it("e", f);`,
    );
    expect(countTests(nodes)).toBe(3);
  });
});
