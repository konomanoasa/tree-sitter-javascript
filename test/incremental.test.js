import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import Parser from "tree-sitter";
import javascript from "../bindings/node/index.js";
import { runTreeSitter } from "../scripts/tree-sitter.js";

function createParser() {
  const parser = new Parser();
  parser.setLanguage(javascript);
  return parser;
}

function point(source, index) {
  const lines = source.slice(0, index).split("\n");
  return { row: lines.length - 1, column: lines.at(-1)?.length ?? 0 };
}

function replace(tree, source, before, after) {
  const startIndex = source.indexOf(before);
  assert.notEqual(startIndex, -1, before);
  const oldEndIndex = startIndex + before.length;
  const newEndIndex = startIndex + after.length;
  const next = source.slice(0, startIndex) + after + source.slice(oldEndIndex);
  tree.edit({
    startIndex,
    oldEndIndex,
    newEndIndex,
    startPosition: point(source, startIndex),
    oldEndPosition: point(source, oldEndIndex),
    newEndPosition: point(next, newEndIndex),
  });
  return next;
}

function snapshot(node) {
  return [
    node.type,
    node.isNamed,
    node.isMissing,
    node.startIndex,
    node.endIndex,
    node.children.map((child, index) => [
      node.fieldNameForChild(index),
      snapshot(child),
    ]),
  ];
}

const cases = [
  {
    name: "Changing the function kind reparses an unchanged field initializer",
    initial: "async function f(){class C{x = await value;}}",
    edits: [
      ["async function", "function", true],
      ["function", "async function*", false],
      ["await", "yield await", false],
    ],
  },
  {
    name: "Removing the boundary after as joins it to the escaped import alias",
    initial: String.raw`import * as \u0061 from "m";`,
    edits: [
      [String.raw`as \u0061`, String.raw`as\u0061`, true],
      [String.raw`as\u0061`, String.raw`as/*gap*/\u0061`, false],
    ],
  },
  {
    name: "Reusing the left operand preserves multiline relational, logical and conditional operators",
    initial: "x\nin data\n&& flag\n?.5 : other;",
    edits: [
      ["data", "values", false],
      ["flag", "ready", false],
      [".5 ", ".50", false],
    ],
  },
  {
    name: "Editing a comment between async and function changes an unbraced if body",
    initial: "if (c) async /*\n*/ function f(){}",
    edits: [
      ["/*\n*/", "/* */", true],
      ["/* */", "/*\n*/", false],
    ],
  },
  {
    name: "Editing a suffix flag changes the parse of an unchanged character class",
    initial: "export default /[a&&b]/;",
    edits: [
      ["/;", "/v;", false],
      ["/v;", "/u;", false],
      ["/u;", "/;", false],
    ],
  },
  {
    name: "Breaking and restoring a Unicode quantifier repairs the statements after the pattern",
    initial: "x = /a{1}/u; y = 1;\nz = 2;",
    edits: [
      ["{1}", "{", true],
      ["{", "{1}", false],
      ["y = 1", "y = 3", false],
    ],
  },
  {
    name: "Editing a field name changes whether the next computed method needs ASI",
    initial: "class C { x\n[key](){} }",
    edits: [
      ["x\n", "get\n", false],
      ["get\n", "async\n", false],
      ["async\n", "async ", false],
    ],
  },
  {
    name: "Removing and restoring a numeric token boundary invalidates and repairs the expression",
    initial: "42n instanceof Object;",
    edits: [
      ["n ", "n", true],
      ["n", "n/* gap */", false],
    ],
  },
  {
    name: "Editing digit groups changes radix, suffix and exponent boundaries",
    initial: "const x = 0xCA_FE_01n;",
    edits: [
      ["0xCA_FE_01n", "0B10_01n", false],
      ["10_01", "10_02", true],
      ["10_02", "10_01", false],
      ["0B10_01n", "10_01.25E-03", false],
      ["25E-03", "25e03", false],
      ["e03", "e+/*gap*/03", true],
      ["e+/*gap*/03", "e+0_3", false],
      ["01.25e+0_3", "01.toString()", true],
      ["01.toString()", "01..toString()", false],
    ],
  },
  {
    name: "Code point edits switch tagged escapes between valid and invalid and repair EOF",
    initial: `t\`\\u{10FFFF}\${x}\\u0041\``,
    edits: [
      ["10FFFF", "110000", false],
      ["110000", "0001F600", false],
      ["\\u{0001F600}", "\\u0042", false],
      ["0042", "00Z2", false],
      ["t`", "`", true],
      ["00Z2", "0042", false],
      ["0041`", "{000041", true],
      ["{000041", "{000041}`", false],
    ],
  },
  {
    name: "Removing and restoring a template delimiter repairs the module",
    initial: `const s = \`head\${\`nested\${value}\`}\`;`,
    edits: [
      ["value}`", "value`", true],
      ["value`", "value}`", false],
      ["value", "別名", false],
    ],
  },
  {
    name: "Edits to comments change the restricted return operand",
    initial: "function f(){return /*x*/ value}",
    edits: [
      ["/*x*/", "/*x\ny*/", false],
      ["/*x\ny*/", " ", false],
      ["return  ", "return\n", false],
    ],
  },
  {
    name: "Moving a line break across an index switches between postfix and prefix updates",
    initial: "function* f(){x[yield\n]++\ny;}",
    edits: [
      ["\n]++\n", "]\n++", false],
      ["]\n++", "]++", true],
      ["]++", "\n]++", true],
      ["++y", "++\ny", false],
    ],
  },
  {
    name: "Changing the preceding statement switches slash between division and RegExp",
    initial: "x /a/g;",
    edits: [
      ["x ", "x; ", false],
      ["x; ", "x ", false],
    ],
  },
  {
    name: "Adding a capture after an escape changes a legacy octal into a backreference",
    initial: String.raw`const p = /\1a/;`,
    edits: [
      ["1a", "1(a)", false],
      ["1(a)", "1a", false],
    ],
  },
];
for (const entry of cases) {
  test(entry.name, () => {
    const parser = createParser();
    const reference = createParser();
    let source = entry.initial;
    let tree = parser.parse(source);
    assert.equal(tree.rootNode.hasError, false);
    for (const [before, after, error] of entry.edits) {
      source = replace(tree, source, before, after);
      tree = parser.parse(source, tree);
      const fresh = reference.parse(source);
      assert.equal(fresh.rootNode.hasError, error, source);
      assert.equal(tree.rootNode.hasError, error, source);
      if (error) {
        assert.deepEqual(
          snapshot(fresh.rootNode),
          snapshot(reference.parse(source).rootNode),
        );
      } else {
        assert.deepEqual(
          snapshot(tree.rootNode),
          snapshot(fresh.rootNode),
          source,
        );
      }
    }
  });
}

test("UTF-8 byte edits reclassify a hashbang terminator and a return keyword", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "javascript-byte-edits-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const input = join(directory, "module.mjs");
  function parse(source, edits) {
    writeFileSync(input, source);
    const result = runTreeSitter(["parse", input, ...edits], {
      env: { TREE_SITTER_LIBDIR: directory },
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return result.stdout;
  }

  // Splice the last byte of U+202F and U+200C onto the prefix of U+2028.
  const edited = parse(
    "#!x\u2028\u202fy;\nfunction f(){return\u2028a\u200cx;}",
    ["--edits", "1,21 4 ", "0,5 3 "],
  );
  const fresh = parse("#!x\u202fy;\nfunction f(){return\u200cx;}", []);
  assert.equal(edited, fresh);
});

test("A local function edit reuses unchanged declarations on both sides", () => {
  const parser = createParser();
  const source = Array.from(
    { length: 100 },
    (_, i) => `export function f${i}(){return ${i};}\n`,
  ).join("");
  const original = parser.parse(source);
  const next = replace(original, source, "return 50", "return 51");
  const edited = parser.parse(next, original);
  for (const index of [10, 90]) {
    const declaration = original.rootNode.namedChild(index)?.firstNamedChild;
    assert.ok(declaration);
    assert.equal(declaration.type, "function_declaration");
    assert.equal(
      edited.rootNode.namedChild(index)?.firstNamedChild?.id,
      declaration.id,
    );
  }
  assert.deepEqual(
    snapshot(edited.rootNode),
    snapshot(createParser().parse(next).rootNode),
  );
});
