import assert from "node:assert/strict";
import { test } from "node:test";
import { js_module, js_script } from "../bindings/node/index.js";
import { createParser } from "./support/parser.js";

test("escapes, names and repeat counts keep their source ranges across regexp modes", () => {
  for (const parser of [createParser(js_module), createParser(js_script)]) {
    for (const flags of ["", "u", "v"]) {
      const body = String.raw`(?<word>ab){12,34}\k<word>\1\.\x41\u0041`;
      const root = parser.parse(`/${body}/${flags};`).rootNode;
      assert.equal(root.hasError, false);
      assert.deepEqual(pieces(root.descendantsOfType("regex_pattern")[0]), [
        "(",
        "?",
        "<",
        "word",
        ">",
        "a",
        "b",
        ")",
        "{",
        "12",
        ",",
        "34",
        "}",
        "\\k",
        "<",
        "word",
        ">",
        "\\",
        "1",
        "\\.",
        "\\x",
        "41",
        "\\u",
        "0041",
      ]);
    }
    const source = `new RegExp("ab+"); /\\p{Script=Greek}/u; /[a&&b]/v; \`\\x41\\u0041\\u{41}\${x}\`;`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false);
    assert.deepEqual(root.descendantsOfType("regex_pattern").map(pieces), [
      ["\\p", "{", "Script", "=", "Greek", "}"],
      ["[", "a", "&&", "b", "]"],
    ]);
    assert.deepEqual(pieces(root.descendantsOfType("string")[0]), [
      '"',
      "ab+",
      '"',
    ]);
    assert.deepEqual(pieces(root.descendantsOfType("template_string")[0]), [
      "`",
      "\\x",
      "41",
      "\\u",
      "0041",
      "\\u",
      "{",
      "41",
      "}",
      "$",
      "{",
      "x",
      "}",
      "`",
    ]);
  }
});

test("ECMAScript spaces preserve return arguments and only line terminators end the statement", () => {
  for (const parser of [createParser(js_script), createParser(js_module)]) {
    for (const [space, argument] of [
      ["\u00a0", "123"],
      ["\u200a", "123"],
      ["\ufeff", "123"],
      ["\u2028", undefined],
      ["\u2029", undefined],
    ]) {
      const source = `function f(){return${space}123}`;
      const root = parser.parse(source).rootNode;
      assert.equal(root.hasError, false, source);
      const statement = root.descendantsOfType("return_statement")[0];
      assert.equal(statement.childForFieldName("argument")?.text, argument);
    }
    for (const source of ["const\u0085x=1;", "const\u200bx=1;"]) {
      assert.equal(parser.parse(source).rootNode.hasError, true, source);
    }
  }
});

test("comment markers and bodies retain their ranges next to templates and regular expressions", () => {
  for (const parser of [createParser(js_script), createParser(js_module)]) {
    const source = `#!run\r\n/*a**b*/const x = \`\${ /a/.source }\`; /**/ // note\u2028//`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false);
    const comments = root.descendantsOfType(["comment", "hashbang_comment"]);
    assert.deepEqual(
      comments.map((node) => node.children.map((c) => c.text)),
      [
        ["#!", "run"],
        ["/*", "a**b", "*/"],
        ["/*", "*/"],
        ["//", " note"],
        ["//"],
      ],
    );
  }
});

test("only Script accepts the HTML line markers", () => {
  const source = "<!-- x\n--> y\n/a/.test(s);";
  assert.equal(createParser(js_module).parse(source).rootNode.hasError, true);
  const root = createParser(js_script).parse(source).rootNode;
  assert.equal(root.hasError, false);
  assert.deepEqual(
    root.descendantsOfType("comment").map((n) => n.children.map((c) => c.text)),
    [
      ["<!--", " x"],
      ["-->", " y"],
    ],
  );
});

function pieces(node) {
  return node.childCount ? node.children.flatMap(pieces) : [node.text];
}

test("identifier escapes have the same boundaries as string escapes", () => {
  for (const parser of [createParser(js_module), createParser(js_script)]) {
    const root = parser.parse(
      "const a\\u0062c = 'a\\u0062c'; class X { #a\\u{62}c; }",
    ).rootNode;
    assert.equal(root.hasError, false);
    assert.deepEqual(
      root
        .descendantsOfType(["identifier", "string", "private_identifier"])
        .map(pieces),
      [
        ["a", "\\u", "0062", "c"],
        ["'", "a", "\\u", "0062", "c", "'"],
        ["X"],
        ["#a", "\\u", "{", "62", "}", "c"],
      ],
    );
  }
});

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
