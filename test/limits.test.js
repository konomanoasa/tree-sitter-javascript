import assert from "node:assert/strict";
import { test } from "node:test";
import { js_module, js_script } from "../bindings/node/index.js";
import { createParser } from "./support/parser.js";

const commentCount = 65_536;
const comments = " /**/".repeat(commentCount);
const slashBracketCount = 4_096;
const invalidUnitCount = 1_024;
const recoveryCommentCount = 1_024;
const malformedInputs = [
  ["an unclosed regexp character class", "/[".repeat(slashBracketCount)],
  ["missing unary operands", "!;".repeat(invalidUnitCount)],
  ["unclosed arrays", "[;".repeat(invalidUnitCount)],
  ["missing property expressions", "a[;".repeat(invalidUnitCount)],
  ["commas after open brackets", "1[,".repeat(invalidUnitCount)],
  ["missing assignment values", "a = ;".repeat(invalidUnitCount)],
  [
    "unclosed catch parameters",
    "try { a(); } catch (e { }\n".repeat(invalidUnitCount),
  ],
  [
    "a long comment run after a syntax error",
    `a b/**/${" /**/".repeat(recoveryCommentCount - 1)}c;`,
  ],
];

for (const [goal, language] of Object.entries({ js_module, js_script })) {
  test(`${goal} preserves every level of deeply nested parentheses`, () => {
    const depth = 8_192;
    const source = `${"(".repeat(depth)}x${")".repeat(depth)};`;
    const root = createParser(language).parse(source).rootNode;
    assert.equal(root.hasError, false);
    let expression = root.firstNamedChild?.childForFieldName("expression");
    for (let level = 1; level <= depth; level++) {
      assert.equal(
        expression?.type,
        "parenthesized_expression",
        `level ${level}`,
      );
      expression = expression.firstNamedChild;
    }
    assert.equal(expression?.type, "identifier");
    assert.equal(expression.text, "x");
  });

  test(`${goal} preserves every term and the flag of a long regexp literal`, () => {
    const characterCount = 16_384;
    const body = "a".repeat(characterCount);
    const root = createParser(language).parse(`/${body}/u;`).rootNode;
    assert.equal(root.hasError, false);
    const [literal] = root.descendantsOfType("regex_literal");
    const pattern = literal.childForFieldName("pattern");
    assert.equal(pattern?.text, body);
    assert.equal(
      pattern.descendantsOfType("regex_term").length,
      characterCount,
    );
    assert.equal(literal.childForFieldName("flags")?.text, "u");
  });

  test(`${goal} keeps long comment runs after assignments and defaults as individual extras`, () => {
    const parser = createParser(language);
    for (const [before, after, type] of [
      ["(a = 1", ") => 0;", "assignment_pattern"],
      ["([a] = 1", ");", "assignment_expression"],
      ["[a = 1", "];", "assignment_expression"],
      ["({a: x = 1", "} = obj);", "assignment_default"],
    ]) {
      const root = parser.parse(before + comments + after).rootNode;
      assert.equal(root.hasError, false, before);
      const [assignment] = root.descendantsOfType(type);
      assert.equal(assignment.childForFieldName("right")?.text, "1");
      const nodes = root.descendantsOfType("comment");
      assert.equal(nodes.length, commentCount);
      assert.ok(nodes.every((node) => node.isExtra));
      assert.equal(nodes[0].startIndex, before.length + 1);
      assert.equal(
        nodes[commentCount - 1].endIndex,
        before.length + comments.length,
      );
    }
  });

  for (const [problem, source] of malformedInputs) {
    test(`${goal} reaches EOF and reports errors for ${problem}`, () => {
      const root = createParser(language).parse(source).rootNode;
      assert.equal(root.hasError, true);
      assert.equal(root.endIndex, source.length);
    });
  }
}
