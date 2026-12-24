import assert from "node:assert/strict";
import { test } from "node:test";
import { js_module, js_script } from "../bindings/node/index.js";
import { createParser } from "./support/parser.js";

for (const [goal, language] of Object.entries({ js_module, js_script })) {
  test(`${goal} a call across a line break keeps the preceding expression separate from the comment`, () => {
    const parser = createParser(language);
    for (const [source, kind] of [
      ["function() {}", "function_expression"],
      ["function f() { 'use strict'; }", "function_expression"],
      ["function* g() {}", "generator_expression"],
      ["async function() {}", "async_function_expression"],
      ["async function* g() {}", "async_generator_expression"],
      ["/a/", "regex_literal"],
      ["/a/gi", "regex_literal"],
      [`\`a\${x}\``, "template_string"],
      ["tag`\\9`", "tagged_template"],
    ]) {
      const root = parser.parse(`const y = ${source} /*gap*/\n(x);`).rootNode;
      assert.equal(root.hasError, false, source);
      const [call] = root.descendantsOfType("call_expression");
      const callee = call.childForFieldName("function");
      assert.equal(callee?.type, kind);
      assert.equal(callee?.text, source);
      assert.equal(callee?.nextNamedSibling?.text, "/*gap*/");
      assert.equal(call.childForFieldName("arguments")?.text, "(x)");
    }
  });

  test(`${goal} strict directives preserve parameters and leave body syntax checks active`, () => {
    const parser = createParser(language);
    for (const parameters of [
      "eval",
      "\\u0061rguments",
      "{x}",
      "a = 1",
      "...xs",
    ]) {
      const source = `function f(${parameters}) { "use strict"; return 1; }`;
      const root = parser.parse(source).rootNode;
      assert.equal(root.hasError, false, source);
      const [list] = root.descendantsOfType("formal_parameters");
      assert.equal(list.text, `(${parameters})`);
      assert.equal(
        parser.parse(source.replace("return 1", "with(x) {}")).rootNode
          .hasError,
        true,
        source,
      );
    }
  });

  test(`${goal} an unclosed character class cannot consume a line terminator`, () => {
    const parser = createParser(language);
    for (const end of ["\n", "\r", "\u2028", "\u2029"]) {
      const source = `/[a/[b${end}]/;`;
      assert.equal(parser.parse(source).rootNode.hasError, true, source);
    }
  });

  test(`${goal} regular expression flags preserve the pattern body, supplementary identifier and lazy modifier`, () => {
    const parser = createParser(language);
    for (const flags of ["", "u", "v", "gg", "uu", "vv"]) {
      const root = parser.parse(`/(?<𝒜>a)\\1{2}?/${flags};`).rootNode;
      assert.equal(root.hasError, false);
      const [literal] = root.descendantsOfType("regex_literal");
      assert.equal(
        literal.childForFieldName("flags")?.text,
        flags || undefined,
      );
      const [pattern] = root.descendantsOfType("regex_pattern");
      assert.equal(
        pattern.childForFieldName("body")?.type,
        "regex_disjunction",
      );
      assert.equal(
        pattern.descendantsOfType("regex_identifier_text")[0].text,
        "𝒜",
      );
      const [quantifier] = pattern.descendantsOfType("regex_quantifier");
      assert.equal(quantifier.childForFieldName("modifier")?.text, "?");
    }
  });

  test(`${goal} a group name takes any surrogate pair only without the u and v flags`, () => {
    const parser = createParser(language);
    for (const [source, valid] of Object.entries({
      "/(?<😀>a)\\k<😀>/;": true,
      "/(?<a😀>a)/;": true,
      "/(?<😀>a)/u;": false,
      "/(?<a😀>a)/v;": false,
      "/(?<a>a)\\k<a😀>/u;": false,
    }))
      assert.equal(parser.parse(source).rootNode.hasError, !valid, source);
  });
}

test("Script starts strict code only after a string that the next line does not continue", () => {
  const parser = createParser(js_script);
  for (const [next, strict] of [
    ["+ x", false],
    ["- x", false],
    ["* x", false],
    ["/ x", false],
    ["in x", false],
    ["instanceof x", false],
    ["(x)", false],
    ["[x]", false],
    ["`x`", false],
    ["?.x", false],
    ["x", true],
    ["++x", true],
    ["!x", true],
    ["{}", true],
  ]) {
    const source = `"use strict"\n${next}\nwith (a) b;`;
    assert.equal(parser.parse(source).rootNode.hasError, strict, source);
  }
});

test("Script restores await as a call or an operator across nested generator methods", () => {
  const parser = createParser(js_script);
  const root = parser.parse(
    "async function* outer() { const o = { *g(a = await(x)) { const h = async function*() { yield await(y); }; yield await(z); } }; yield await(w); }",
  ).rootNode;
  assert.equal(root.hasError, false);
  assert.deepEqual(
    root.descendantsOfType("call_expression").map((node) => node.text),
    ["await(x)", "await(z)"],
  );
  assert.deepEqual(
    root.descendantsOfType("await_expression").map((node) => node.text),
    ["await(y)", "await(w)"],
  );
});
