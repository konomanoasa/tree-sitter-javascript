import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { js_module, js_script } from "../bindings/node/index.js";
import { createTreeSitter } from "../scripts/tree-sitter.js";
import { snapshot } from "./support/cst.js";
import { createParser, replace } from "./support/parser.js";

const before = "const before = 0;";
const after = "const after = 1;";
const both = [before, after];

function assertDeclarations(root, goal, declarations) {
  if (declarations.length) assert.equal(root.type, goal);
  for (const source of declarations) {
    assert.ok(
      root.namedChildren.some(
        (node) =>
          node.type === "lexical_declaration" &&
          !node.hasError &&
          node.text === source,
      ),
      source,
    );
  }
}

for (const [goal, language] of Object.entries({
  module: js_module,
  script: js_script,
})) {
  const open = "(".repeat(21);
  const nested = `${open}value${")".repeat(21)};`;
  const cases = [
    {
      name: "a missing right operand before a block close preserves both declarations",
      statement: "if (ok) { x = a + b }",
      edit: ["+ b", "+"],
      error: true,
      kept: both,
    },
    {
      name: "restoring the class body opener before a private field restores the following declaration",
      statement: "class C extends B { static #p = 1; }",
      edit: ["B { ", "B "],
      error: true,
      kept: [before],
    },
    {
      name: "a missing closing parenthesis after two for-loop semicolons preserves both declarations",
      statement: "function f() { for (;;) ; }",
      edit: ["(;;)", "(;;"],
      error: true,
      kept: both,
    },
    {
      name: "adding and removing a yield initializer in a for-in head",
      statement: "function* g() { for (var k in obj) {} }",
      edit: ["k in", "k = yield in"],
      error: goal === "module",
      kept: goal === "module" ? [before] : both,
    },
    ...(goal === "script"
      ? [
          {
            name: "a strict generator recovers after removing its for-in initializer",
            statement: 'function* g() { "use strict"; for (var k in obj) {} }',
            edit: ["k in", "k = yield in"],
            error: true,
            kept: [before],
          },
        ]
      : []),
    ...["", "u"].map((flags) => ({
      name: `a missing group close in /()/${flags} preserves both declarations`,
      statement: `const r = /()/${flags};`,
      edit: ["()/", "(/"],
      error: true,
      kept: both,
    })),
    {
      name: "a missing class and regexp close before a line break preserves both declarations",
      statement: "const r = /[/[/[]/;",
      edit: ["[]/;", "[;"],
      error: true,
      kept: both,
    },
    {
      name: "repairing a group around a class containing a slash restores both declarations",
      statement: "const r = /([a/b])/;",
      edit: ["])/", "]/"],
      error: true,
      kept: [],
    },
    {
      name: "repairing an invalid if condition restores both declarations",
      statement: "if (ok) { run(); }",
      edit: ["ok", "@"],
      error: true,
      kept: goal === "module" ? both : [before],
    },
    {
      name: "a missing block close after an if condition preserves the preceding declaration",
      statement: "if (ok) { run(); }",
      edit: ["run(); }", "run();"],
      error: true,
      kept: [before],
    },
    {
      name: "an unclosed function declaration preserves the preceding declaration",
      statement: "function f() {}",
      edit: ["{}", "{"],
      error: true,
      kept: [before],
    },
    {
      name: "a missing generator body close before an immediate call preserves both declarations",
      statement: "const a = (function* () {yield 1;})()",
      edit: ["})()", ")()"],
      error: true,
      kept: both,
    },
    {
      name: "restoring a quote before a line break restores the following declaration",
      statement: "const s = 'text';",
      edit: ["text';", "text"],
      error: true,
      kept: [before],
    },
    {
      name: "restoring a substitution close returns the following declaration to the root",
      statement: `const t = \`x\${a} tail\`;`,
      edit: ["a} tail", "a tail"],
      error: true,
      kept: [before],
    },
    {
      name: "completing deeply nested parentheses restores both declarations",
      statement: nested,
      edit: [nested, open],
      error: true,
      kept: [],
    },
  ];
  for (const {
    name,
    statement,
    edit: [original, changed],
    error,
    kept,
  } of cases) {
    test(`${goal}: ${name}`, () => {
      const parser = createParser(language);
      const reference = createParser(language);
      const initial = [before, statement, after].join("\n");
      let tree = parser.parse(initial);
      assert.equal(tree.rootNode.hasError, false);
      const broken = replace(tree, initial, original, changed);
      tree = parser.parse(broken, tree);
      const fresh = reference.parse(broken);
      for (const root of [fresh.rootNode, tree.rootNode]) {
        assert.equal(root.hasError, error);
        assertDeclarations(root, goal, kept);
      }
      if (!error)
        assert.deepEqual(snapshot(tree.rootNode), snapshot(fresh.rootNode));

      const repaired = replace(tree, broken, changed, original);
      assert.equal(repaired, initial);
      tree = parser.parse(repaired, tree);
      assert.equal(tree.rootNode.hasError, false);
      assertDeclarations(tree.rootNode, goal, both);
      assert.deepEqual(
        snapshot(tree.rootNode),
        snapshot(reference.parse(repaired).rootNode),
      );
    });
  }
}

for (const [goal, statement] of [
  ["module", "export {x, @};"],
  ...["module", "script"].map((goal) => [
    goal,
    "class C extends B static #p = 1; }",
  ]),
]) {
  test(`${goal}: the CLI preserves both declarations around ${statement}`, () => {
    using runner = createTreeSitter();
    const input = join(runner.directory, `${goal}.js`);
    const query = join(runner.directory, "declarations.scm");
    writeFileSync(input, [before, statement, after].join("\n"));
    writeFileSync(
      query,
      `(${goal} (lexical_declaration (variable_declarator name: (identifier) @name)))`,
    );
    const result = runner.run([
      "query",
      "--scope",
      goal === "module" ? "source.js" : "source.js.script",
      "--captures",
      query,
      input,
    ]);
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(
      Array.from(
        result.stdout.matchAll(/text: `([^`]+)`$/gm),
        (match) => match[1],
      ),
      ["before", "after"],
    );
  });
}
