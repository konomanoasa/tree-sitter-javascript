import assert from "node:assert/strict";
import { test } from "node:test";
import { js_module, js_script } from "../bindings/node/index.js";
import {
  buildParser,
  createTreeSitter,
  grammars,
} from "../scripts/tree-sitter.js";
import { snapshot } from "./support/cst.js";
import { createParser, replace } from "./support/parser.js";

const before = "const before = 0;";
const after = "const after = 1;";
const both = [before, after];

function damagedCases(goal) {
  const open = "(".repeat(21);
  const nested = `${open}value${")".repeat(21)};`;
  return [
    {
      name: "a missing right operand before a block close preserves both declarations",
      statement: "if (ok) { x = a + b }",
      remove: "+ b",
      insert: "+",
      kept: both,
    },
    {
      name: "a missing class body opener before a private field preserves both declarations",
      statement: "class C extends B { static #p = 1; }",
      remove: "B { ",
      insert: "B ",
      kept: both,
    },
    {
      name: "a missing closing parenthesis after two for-loop semicolons preserves both declarations",
      statement: "function f() { for (;;) ; }",
      remove: "(;;)",
      insert: "(;;",
      kept: both,
    },
    {
      name: "a yield without an operand before in preserves the declarations around a strict generator",
      statement: 'function* g() { "use strict"; for (var k in obj) {} }',
      remove: "k in",
      insert: "k = yield in",
      kept: both,
    },
    ...["", "u"].map((flags) => ({
      name: `a missing group close in /()/${flags} preserves both declarations`,
      statement: `const r = /()/${flags};`,
      remove: "()/",
      insert: "(/",
      kept: both,
    })),
    {
      name: "a missing group name in a reference shows and preserves both declarations",
      statement: "const r = /(?<n>a)\\k<n>/u;",
      remove: "k<n>",
      insert: "k<>",
      kept: both,
    },
    {
      name: "a missing property name shows and preserves both declarations",
      statement: "const r = /\\p{L}/u;",
      remove: "{L}",
      insert: "{}",
      kept: both,
    },
    {
      name: "an update of a call in strict code shows and preserves both declarations",
      statement: 'function f() { "use strict"; g(); }',
      remove: "g();",
      insert: "g()++;",
      kept: both,
    },
    {
      name: "an optional chain after new without arguments shows and preserves both declarations",
      statement: "new o();",
      remove: "o()",
      insert: "o?.()",
      kept: both,
    },
    {
      name: "a missing class and regexp close before a line break preserves both declarations",
      statement: "const r = /[/[/[]/;",
      remove: "[]/;",
      insert: "[;",
      kept: both,
    },
    {
      name: "a missing group close after a class containing a slash damages the root",
      statement: "const r = /([a/b])/;",
      remove: "])/",
      insert: "]/",
      kept: [],
    },
    {
      name: "an invalid if condition preserves both declarations",
      statement: "if (ok) { run(); }",
      remove: "ok",
      insert: "@",
      kept: both,
    },
    {
      name: "a missing block close after an if condition preserves the preceding declaration",
      statement: "if (ok) { run(); }",
      remove: "run(); }",
      insert: "run();",
      kept: [before],
    },
    {
      name: "an unclosed function declaration preserves the preceding declaration",
      statement: "function f() {}",
      remove: "{}",
      insert: "{",
      kept: [before],
    },
    {
      name: "an unclosed block in an unclosed function preserves the preceding declaration",
      statement: "function f() { if (ok) { run(); } }",
      remove: "run(); } }",
      insert: "run();",
      kept: [before],
    },
    {
      name: "an invalid character before a function body close preserves both declarations",
      statement: "function f() { a; }",
      remove: "a;",
      insert: "a @",
      kept: both,
    },
    {
      name: "a missing function body close before the end of an argument list preserves both declarations",
      statement: "f(function () { g(); });",
      remove: "g(); }",
      insert: "g();",
      kept: both,
    },
    {
      name: "a missing generator parameter close preserves both declarations",
      statement: "const a = async function* (x = y) { await x; };",
      remove: "= y)",
      insert: "= y",
      kept: both,
    },
    {
      name: "a return outside functions preserves both declarations",
      statement: "x = y;",
      remove: "x",
      insert: "return x",
      kept: both,
    },
    {
      name: "a missing generator body close before an immediate call preserves both declarations",
      statement: "const a = (function* () {yield 1;})()",
      remove: "})()",
      insert: ")()",
      kept: both,
    },
    {
      name: "a missing quote before a line break preserves the preceding declaration",
      statement: "const s = 'text';",
      remove: "text';",
      insert: "text",
      kept: [before],
    },
    {
      name: "a missing substitution close preserves the preceding declaration",
      statement: `const t = \`x\${a} tail\`;`,
      remove: "a} tail",
      insert: "a tail",
      kept: [before],
    },
    {
      name: "a missing value and closes in deeply nested parentheses damage the root",
      statement: nested,
      remove: nested,
      insert: open,
      kept: [],
    },
    ...(goal === "module"
      ? [
          {
            name: "an invalid export specifier preserves both declarations",
            statement: "export {x, y};",
            remove: "y",
            insert: "@",
            kept: both,
          },
        ]
      : []),
  ];
}

function fixture({ statement, remove, insert }) {
  const source = [before, statement, after].join("\n");
  return {
    source,
    damaged: source.replace(remove, insert),
    change: `${source.indexOf(remove)} ${remove.length} ${insert}`,
  };
}

function assertKept(result, goal, damaged, kept) {
  assert.ifError(result.error);
  assert.equal(result.status, 1, result.stderr);
  const [tree] = result.stdout.trim().split(/\r?\nstdin\b/);
  const [root, ...children] = tree.split(/\r?\n {2}(?=\()/);
  assert.ok(root.startsWith(kept.length ? `(${goal} ` : "(ERROR "), root);
  for (const declaration of kept) {
    const row = damaged.split("\n").indexOf(declaration);
    const range = `[${row}, 0] - [${row}, ${declaration.length}]`;
    const child = children.find((text) =>
      text.startsWith(`(lexical_declaration ${range}`),
    );
    assert.ok(child, declaration);
    assert.doesNotMatch(child, /\((?:ERROR|MISSING)\b/);
  }
}

for (const [goal, language] of Object.entries({
  module: js_module,
  script: js_script,
})) {
  const cases = damagedCases(goal);

  test(`${goal}: the CLI keeps declarations in fresh and incremental parses`, async (t) => {
    using runner = createTreeSitter();
    const grammar = grammars.find(({ name }) => name === `js_${goal}`);
    assert.ok(grammar);
    const args = [
      "parse",
      "--lib-path",
      buildParser(runner, grammar),
      "--lang-name",
      grammar.name,
    ];
    for (const entry of cases) {
      await t.test(entry.name, () => {
        const { source, damaged, change } = fixture(entry);
        for (const result of [
          runner.run(args, { input: damaged }),
          runner.run([...args, "--edits", change], { input: source }),
        ])
          assertKept(result, goal, damaged, entry.kept);
      });
    }
  });

  test(`${goal}: damaged sources parse alike again and their repair restores the original tree`, () => {
    for (const entry of cases) {
      const { remove, insert } = entry;
      const { source, damaged } = fixture(entry);
      const parser = createParser(language);
      let tree = parser.parse(source);
      assert.equal(tree.rootNode.hasError, false, source);
      const expected = snapshot(tree.rootNode);
      assert.equal(replace(tree, source, remove, insert), damaged);
      tree = parser.parse(damaged, tree);
      const fresh = parser.parse(damaged).rootNode;
      assert.equal(fresh.hasError, true, damaged);
      assert.deepEqual(
        snapshot(parser.parse(damaged).rootNode),
        snapshot(fresh),
        damaged,
      );
      assert.equal(replace(tree, damaged, insert, remove), source);
      tree = parser.parse(source, tree);
      assert.deepEqual(snapshot(tree.rootNode), expected, source);
    }
  });
}
