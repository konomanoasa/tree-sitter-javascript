import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { js_module, js_script } from "../bindings/node/index.js";
import { createTreeSitter } from "../scripts/tree-sitter.js";
import { snapshot } from "./support/cst.js";
import { createParser, replace } from "./support/parser.js";

const cases = [
  ...[js_module, js_script].map((language) => ({
    name:
      language === js_module
        ? "Module reclassifies assignments and parameter defaults across trailing comments"
        : "Script reclassifies assignments and parameter defaults across trailing comments",
    language,
    initial: "(a = 1 /**/ /*tail*/) => 0;",
    edits: [
      ["1", "2", false],
      [" => 0", "", false],
      ["a = 2", "[a] = 2", false],
      ["2", "", true],
      ["= ", "= f(x) ", false],
      [");", ") => 0;", false],
    ],
  })),
  ...[js_module, js_script].map((language) => ({
    name:
      language === js_module
        ? "Module rechecks division after replacing a function expression with a regexp"
        : "Script rechecks division after replacing a function expression with a regexp",
    language,
    initial: "const x = function() {}\n/ 2 / 3;",
    edits: [
      ["function() {}", "/x/g", false],
      ["/ 2 / 3", ".test(s)", false],
      ["/x/g", "async function* f() {}", false],
      [".test(s)", "const y = 1", false],
    ],
  })),
  ...[js_module, js_script].map((language) => ({
    name:
      language === js_module
        ? "Module restores a Unicode regexp with slashes inside a character class"
        : "Script restores a Unicode regexp with slashes inside a character class",
    language,
    initial: "const r = /[a/[b/[c]/u;",
    edits: [
      ["c]/u;", "c", true],
      ["[c", "[c]/u;", false],
    ],
  })),
  ...[js_module, js_script].map((language) => ({
    name:
      language === js_module
        ? "Module restores a block comment before a regexp"
        : "Script restores a block comment before a regexp",
    language,
    initial: "/*note*/ /a/.test(s);",
    edits: [
      ["note*/", "note*", true],
      ["note*", "note*/", false],
    ],
  })),
  ...[js_module, js_script].map((language) => ({
    name:
      language === js_module
        ? "Module reclassifies a property when the Unicode flag changes"
        : "Script reclassifies a property when the Unicode flag changes",
    language,
    initial: "/\\p{Script=Greek}/u;",
    edits: [
      ["/u;", "/;", false],
      ["/;", "/v;", false],
      ["/v;", "/vv;", false],
      ["/vv;", "/vu;", true],
      ["/vu;", "/uu;", false],
      ["/uu;", "/u;", false],
    ],
  })),
  ...[js_module, js_script].map((language) => ({
    name:
      language === js_module
        ? "Module rechecks await after changing a nested generator modifier"
        : "Script reclassifies await calls after changing a nested generator modifier",
    language,
    initial:
      "async function* outer(){ async function* inner(){ yield await(x); } yield await(y); }",
    edits: [
      ["async function* inner", "function* inner", language === js_module],
      ["await(x)", "x", false],
      ["yield x", "for await (x of xs) yield x", true],
      ["function* inner", "async function* inner", false],
    ],
  })),
  {
    language: js_script,
    name: "Script distinguishes an await declaration from an await method inside a generator",
    initial: "function* f(){ function await(){} const o = { await(){} }; }",
    edits: [
      ["function await", "function aw\\u0061it", false],
      ["function* f", "async function* f", true],
      ["function aw\\u0061it", "function inner", false],
    ],
  },
  {
    language: js_script,
    name: "An ordinary async list restores yield as a name after an inner generator",
    initial: "async (g = function*(){ yield x; }, y = yield) => y;",
    edits: [
      ["y = yield", "y = await", true],
      [" => y", "", false],
      ["function*()", "async function*()", false],
      ["yield x", "yield await x", false],
      ["y = await", "y = yield", false],
      [");", ") => y;", false],
    ],
  },
  {
    language: js_script,
    name: "An async arrow head follows edits to the enclosing generator marker",
    initial: "function g() { async (yield) => 0; }",
    edits: [
      ["function g", "function* g", true],
      [" => 0", "", false],
      [");", ") => 0;", true],
      ["(yield)", "(yi\\u0065ld)", true],
      ["(yi\\u0065ld)", "(yield)", true],
      ["(yield)", "({yield: x})", false],
      ["{yield: x}", "{yield}", true],
      ["function* g", "function g", false],
    ],
  },
  {
    language: js_script,
    name: "Editing the arrow and a later await turns an async list between parameters and arguments",
    initial: "async (x = [[], []], y = 1) => 0;",
    edits: [
      ["y = 1", "y = await", true],
      [" => 0", "", false],
      ["y = await", "y = function*(){}", false],
      [");", ") => 0;", false],
      ["[[], []]", "await", true],
    ],
  },
  {
    language: js_script,
    name: "Completing or uncommenting an arrow apart from its list turns an async call into a function",
    initial: "async(a) =0;",
    edits: [
      ["0", ">0", false],
      ["=>", "//=>", false],
      ["//", "", false],
    ],
  },
  {
    name: "The token after a comment decides how the text before it is read",
    initial: "c/**/=f;\n[z]/**/=1;",
    edits: [
      ["=f", "=>f", false],
      ["=1", "+1", false],
      ["=>f", "=f", false],
      ["+1", "=1", false],
    ],
  },
  {
    name: "The token after a line break decides whether it ends the statement",
    initial: "b()/*\n*/ c;\n[z]\n=1;\nfor ([z]\nin y);",
    edits: [
      [" c", " -c", false],
      ["=1", "+1", false],
      ["in y", ";;", false],
      [" -c", " c", false],
      ["+1", "=1", false],
      [";;", "in y", false],
    ],
  },
  {
    name: "A changed token after a comment moves the end of the statement before the layout",
    initial: "a => b /* one */ => value\nx = y\n// two\n/= z",
    edits: [
      ["value", "{}", false],
      ["=> {}", ", value", false],
      ["z", "w", false],
      ["/= w", "", false],
    ],
  },
  {
    name: "A changed right operand keeps instanceof on the next line in its expression",
    initial: "x = a in b\ninstanceof y",
    edits: [
      ["y", "z", false],
      ["in b", "< b", false],
      ["z", "y", false],
    ],
  },
  {
    name: "The token after comments decides whether the statement before them ends",
    initial: "x = -a // one\n/* two */\nb;\ndo c; while (d) /* three */ e",
    edits: [
      ["\nb;", "\n(b);", false],
      ["(b)", "[b]", false],
      ["[b]", "b", false],
      ["// one\n/* two */\n", "/* two */ - /* one\n*/", false],
      [" - ", " ", false],
      ["*/ e", "*/; e", false],
      ["*/; e", "*/ e", false],
    ],
  },
  {
    name: "A line break before a complete statement stays its end when a string is closed",
    initial: "x = `t`\n* ''\n/* note\n */ w",
    edits: [
      ["''", "'", true],
      ["* '", "* ''", false],
    ],
  },
  {
    name: "The token after a closing parenthesis turns its list into parameters",
    initial: "([v]) + y // note",
    edits: [
      ["+", "=", true],
      ["=", "=>", false],
      ["=>", "+", false],
    ],
  },
  {
    name: "Restoring a parameter pattern keeps async before its list a modifier",
    initial: "(async (a, {b = {}} /* note */) => b);",
    edits: [
      ["(a, {b", "(ab", true],
      ["(ab", "(a, {b", false],
    ],
  },
  {
    language: js_script,
    name: "A line break after an HTML-like comment starts the next token on a new line",
    initial: "x\n/**/ --> /\n1",
    edits: [
      ["--> /", "--> \n/", false],
      ["--> \n/", "--> /", false],
    ],
  },
  {
    name: "Closing a regexp or correcting its flags replaces the division recovered in its place",
    initial: 'x = a / "["; f(/b;c/);',
    edits: [
      ["c/", "c", true],
      ["c)", "c/)", false],
      ["c/", "c/uv", true],
      ["uv", "v", false],
    ],
  },
  {
    language: js_script,
    name: "Removing an empty if body makes the following labelled function its clause",
    initial: "if (x); a: b: function f() {}",
    edits: [
      ["(x);", "(x)", true],
      ["function f() {}", "f();", false],
      ["(x)", "(x);", false],
      ["f();", "function f() {}", false],
    ],
  },
  {
    language: js_script,
    name: "A call target follows changes to its operator and enclosing directive",
    initial: "function g() { f() += 1; } (h())++;",
    edits: [
      ["+=", "&&=", true],
      ["&&=", "=", false],
      ["{ f", '{"use strict"; f', true],
      ['"use strict"; ', "", false],
    ],
  },
  {
    language: js_script,
    name: "A directive changes the body while preserving eval and the outer scope",
    initial: "function f(eval) { return eval; } with (obj) {}",
    edits: [
      ["{ return", '{"use strict"; return', false],
      ["return eval", "return 010", true],
      ['"use strict"', '("use strict")', false],
      ['("use strict"); ', "", false],
    ],
  },
  {
    language: js_script,
    name: "A Script directive changes legacy integer syntax in nested functions",
    initial: "function f() { return 077; }",
    edits: [
      ["function", '"use strict"; function', true],
      ["077", "0o77", false],
      ['"use strict"; ', "", false],
    ],
  },
  {
    name: "Module preserves parameter patterns across directive edits",
    language: js_module,
    initial: 'function f(x = 0) { "use strict"\n+1; return x; }',
    edits: [
      ["+1;", ";", false],
      ["x = 0", "x", false],
      ["(x)", "([x])", false],
      ['"use strict"', '"other"', false],
    ],
  },
  {
    name: "Module field names and initializers inherit the enclosing function's Yield and Await",
    language: js_module,
    initial:
      "async function f(){class C{[await key] = async () => await value;}}",
    edits: [
      ["async () => ", "", false],
      ["await value", "value", false],
      ["async function", "function*", true],
      ["await key", "yield key", false],
      ["= value", "= yield value", false],
      ["= yield value", "= function*(){yield value;}", false],
      ["yield key", "key", false],
      ["function* f", "function f", false],
    ],
  },
  {
    name: "Script reclassifies an unchanged await call when its enclosing function becomes async",
    language: js_script,
    initial: "function f(){class C{static x = await(v);}}",
    edits: [
      ["function f", "async function f", false],
      ["static x", "x", false],
      ["(v)", "()", true],
      ["async function f", "function f", false],
      ["x =", "static x =", false],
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
    name: "Moving in from the middle to the final branch of a for initializer requires parentheses",
    initial: "for (ok ? key in obj : alt; ; ) {}",
    edits: [
      ["key in obj : alt", "alt : key in obj", true],
      [": key in obj", ": (key in obj)", false],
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
    name: "Editing a member access distinguishes a private property from a super property",
    initial: "class C extends B { #p; m(i) { return super.default?.#p[i]; } }",
    edits: [
      ["super.default", "super.#p", true],
      ["super.#p", "this.#p", false],
      ["this.#p", "super[i]", false],
      ["?.#p", "?.[i]", false],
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
    const language = "language" in entry ? entry.language : js_module;
    const parser = createParser(language);
    const reference = createParser(language);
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

test("UTF-8 byte edits reclassify a hashbang terminator, a return keyword and the end of an escaped name", () => {
  using runner = createTreeSitter();
  const input = join(runner.directory, "module.js");
  function parse(source, edits) {
    writeFileSync(input, source);
    const result = runner.run(["parse", input, ...edits]);
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return result.stdout;
  }

  const edited = parse(
    "#!x\u2028\u202fy;\nfunction f(){return\u2028a\u200cx;}\na.\\u0062\u2028c\u200cd;",
    ["--edits", "2,10 4 ", "1,21 4 ", "0,5 3 "],
  );
  const fresh = parse(
    "#!x\u202fy;\nfunction f(){return\u200cx;}\na.\\u0062\u200cd;",
    [],
  );
  assert.equal(edited, fresh);
});

test("A local function edit reuses unchanged declarations on both sides", () => {
  for (const { language, prefix } of [
    { language: js_module, prefix: "export " },
    { language: js_script, prefix: "" },
  ]) {
    const parser = createParser(language);
    const source = Array.from(
      { length: 100 },
      (_, i) => `${prefix}function f${i}(){return ${i};}\n`,
    ).join("");
    const original = parser.parse(source);
    const next = replace(original, source, "return 50", "return 51");
    const edited = parser.parse(next, original);
    const before = original.rootNode.descendantsOfType("function_declaration");
    const after = edited.rootNode.descendantsOfType("function_declaration");
    for (const index of [10, 90]) {
      assert.ok(before[index]);
      assert.equal(after[index]?.id, before[index].id);
    }
    assert.deepEqual(
      snapshot(edited.rootNode),
      snapshot(createParser(language).parse(next).rootNode),
    );
  }
});
