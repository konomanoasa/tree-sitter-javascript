import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { js_module, js_script } from "../bindings/node/index.js";
import scriptTypes from "../js_script/src/node-types.json" with {
  type: "json",
};
import { createTreeSitter } from "../scripts/tree-sitter.js";
import moduleTypes from "../src/node-types.json" with { type: "json" };
import { snapshot } from "./support/cst.js";
import { createParser } from "./support/parser.js";

test("node metadata requires numeric digits, expression operands, member properties and a single arrow body", () => {
  for (const { type, field, multiple } of [
    { type: "arrow_function", field: "body", multiple: false },
    { type: "bigint", multiple: false },
    { type: "computed_property_name", multiple: false },
    { type: "member_expression", field: "property", multiple: false },
    { type: "number", multiple: true },
    { type: "parenthesized_expression", multiple: false },
    { type: "sequence_expression", multiple: true },
  ]) {
    for (const nodeTypes of [moduleTypes, scriptTypes]) {
      const node = nodeTypes.find(
        (entry) => entry.named && entry.type === type,
      );
      const label = field ? `${type}.${field}` : type;
      const children = field ? node?.fields?.[field] : node?.children;
      assert.ok(children, label);
      assert.deepEqual(
        [children.required, children.multiple],
        [true, multiple],
        label,
      );
    }
  }
});

test("only Script exposes octal_escape_digits as an escape_sequence value", () => {
  for (const { types, octal } of [
    { types: moduleTypes, octal: false },
    { types: scriptTypes, octal: true },
  ]) {
    const sequence = types.find((node) => node.type === "escape_sequence");
    const value = sequence?.fields?.value;
    assert.ok(value);
    for (const nodes of [types, value.types]) {
      assert.equal(
        nodes.some((node) => node.named && node.type === "octal_escape_digits"),
        octal,
      );
    }
  }
});

test("Script metadata gives each branch and labelled body of Annex B functions one node", () => {
  for (const { type, field, required } of [
    { type: "if_statement", field: "consequence", required: true },
    { type: "if_statement", field: "alternative", required: false },
    { type: "labelled_statement", field: "body", required: true },
  ]) {
    const node = scriptTypes.find(
      (entry) => entry.named && entry.type === type,
    );
    const children = node?.fields?.[field];
    assert.ok(children, `${type}.${field}`);
    assert.deepEqual(
      [children.required, children.multiple],
      [required, false],
      `${type}.${field}`,
    );
  }
});

test("class_field.value permits one optional expression including await and yield", () => {
  for (const types of [moduleTypes, scriptTypes]) {
    const field = types.find((node) => node.type === "class_field");
    const value = field?.fields?.value;
    assert.ok(value);
    assert.deepEqual([value.required, value.multiple], [false, false]);
    for (const type of [
      "await_expression",
      "yield_expression",
      "call_expression",
    ]) {
      assert.ok(
        value.types.some((node) => node.named && node.type === type),
        type,
      );
    }
  }
});

test("a field name finds the first direct child that has the field and no deeper node", () => {
  const source = String.raw`a ?? b ?? c;
var x = 1, [y] = z;
let [v] = 1;
for (const k of [1]);
try {} catch (e) {} finally {}
class C { static async *m(a = 1) {} static { f(); } }
function f({ p, ...q }, ...r) { return new r.s(...q)?.t; }
[g.h = 1, ...j] = ({ n: o } = async (u) => u);
\u0061_ = 1_0.5e1;
/(?<a>b|c){1,2}?\k<a>\1\u0041[d-e]/;
/(?i-m:[f&&g--h])\p{L}\u{41}(?<=i)/u;
/[[j]&&\q{k}][l-m]/v;`;
  for (const { language, types, modules } of [
    {
      language: js_module,
      types: moduleTypes,
      modules: `import w, { default as A } from "m" with { k: "v" };
export { default as B } from "m";
export default function* D(E) {}`,
    },
    { language: js_script, types: scriptTypes, modules: "" },
  ]) {
    const names = new Set(
      types.flatMap((node) => Object.keys(node.fields ?? {})),
    );
    const root = createParser(language).parse(source + modules).rootNode;
    assert.equal(root.hasError, false);
    const nodes = [root];
    for (const node of nodes) {
      nodes.push(...node.children);
      for (const name of names) {
        const index = node.children.findIndex(
          (_, index) => node.fieldNameForChild(index) === name,
        );
        assert.equal(
          node.childForFieldName(name)?.id,
          node.children[index]?.id,
          `${node.type}.${name}: ${node.text}`,
        );
      }
    }
  }
});

test("a parse resumed after an interruption gives the separators of a list no field", () => {
  const elementLimit = 110;
  for (const parser of [createParser(js_module), createParser(js_script)]) {
    for (const { type, open, element, separator, close } of [
      {
        type: "binary_digits",
        open: "0b",
        element: "1",
        separator: "_",
        close: ";",
      },
      {
        type: "decimal_digits",
        open: "",
        element: "1",
        separator: "_",
        close: ";",
      },
      {
        type: "regex_class_intersection",
        open: "/[",
        element: "a",
        separator: "&&",
        close: "]/v;",
      },
      {
        type: "regex_class_subtraction",
        open: "/[",
        element: "a",
        separator: "--",
        close: "]/v;",
      },
    ]) {
      let interruptions = 0;
      for (let count = 2; count <= elementLimit; count++) {
        const source =
          open + Array(count).fill(element).join(separator) + close;
        for (let allowed = 0; ; allowed++) {
          let calls = 0;
          const progressCallback = () => calls++ >= allowed;
          parser.reset();
          if (parser.parse(source, null, { progressCallback })) break;
          interruptions += 1;
          const [list] = parser.parse(source).rootNode.descendantsOfType(type);
          assert.deepEqual(
            list.children.map((node, index) => [
              node.isNamed,
              Boolean(list.fieldNameForChild(index)),
            ]),
            Array.from({ length: 2 * count - 1 }, (_, index) => [
              index % 2 === 0,
              index % 2 === 0,
            ]),
            `${type} with ${count} elements stopped after ${allowed} calls`,
          );
        }
      }
      assert.ok(interruptions > 0, type);
    }
  }
});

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

function looseNodes(node) {
  return node.children.flatMap((child) => {
    const { firstChild: first, lastChild: last } = child;
    const tight =
      !child.childCount ||
      (child.startIndex === first.startIndex &&
        child.endIndex === last.endIndex &&
        first.type !== "comment" &&
        last.type !== "comment");
    return [...(tight ? [] : [child.text]), ...looseNodes(child)];
  });
}

test("nodes start at their first token and end at their last when semicolons are omitted", () => {
  const statements = [
    "a§b++§let c = d§const e = () => {}§{ f = g§}",
    "debugger§throw a§b: for (;;) { break§continue b§}",
    "function f() { return§return a§} function* g() { yield§}",
    "class C { a§b = c§static d§get§} do a; while (b)§c§",
  ];
  for (const { language, sources } of [
    {
      language: js_module,
      sources: [
        ...statements,
        "import 'm'§import a from 'm' with {}§export { a }§export * from 'm'§export default b§",
      ],
    },
    { language: js_script, sources: statements },
  ]) {
    const parser = createParser(language);
    for (const layout of ["\n", " // x\n", "/* x */\n", " /*\n*/ // y\n"]) {
      for (const template of sources) {
        const source = template.replaceAll("§", layout);
        const root = parser.parse(source).rootNode;
        assert.equal(root.hasError, false, source);
        assert.deepEqual(looseNodes(root), [], source);
      }
    }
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

test("invalid UTF-8 triggers recovery where U+FFFD, NUL and isolated surrogates are source characters", () => {
  using runner = createTreeSitter();
  const input = join(runner.directory, "source.js");
  for (const { scope, language } of [
    { scope: "source.js_module", language: js_module },
    { scope: "source.js_script", language: js_script },
  ]) {
    const parser = createParser(language);
    for (const [before, after] of [
      ["#!a", "b\nx;"],
      ["//", ""],
      ["/*a", "b*/"],
      ["'a", "b';"],
      ['"\\', '";'],
      ["`a", "b`;"],
      ["tag`\\", "`;"],
      ["/a", "b/;"],
      ["/[", "]/u;"],
      ["/[", "]/v;"],
      ["/\\", "/;"],
    ]) {
      writeFileSync(
        input,
        Buffer.concat([
          Buffer.from(before),
          Buffer.from([0xff]),
          Buffer.from(after),
        ]),
      );
      const result = runner.run([
        "parse",
        "--scope",
        scope,
        "--encoding",
        "utf8",
        input,
      ]);
      assert.ifError(result.error);
      assert.equal(
        result.status,
        1,
        `${scope} ${before}<ff>${after}\n${result.stdout}${result.stderr}`,
      );
      assert.match(result.stdout, /\b(?:ERROR|MISSING)\b/);
      for (const c of ["\ufffd", "\0", "\ud800", "\udfff"]) {
        const source = before + c + after;
        const root = parser.parse(source).rootNode;
        assert.equal(root.hasError, false, source);
        assert.ok(
          root.descendantForIndex(before.length).text.includes(c),
          source,
        );
      }
    }
    for (const source of ["a\ud800b;", "a\udfffb;"])
      assert.equal(parser.parse(source).rootNode.hasError, true, source);
  }
});

test("UTF-16 buffer boundaries preserve the source text of each leaf", () => {
  for (const parser of [createParser(js_module), createParser(js_script)]) {
    for (const [source, expected] of [
      ["let 𝒜x = 1;", "𝒜x"],
      ["let a𝒜b = 1;", "a𝒜b"],
      ["const r = /a😀b/u;", "😀"],
      ["const r = /(?<a𝒜b>x)/u;", "a𝒜b"],
      ["const s = '\\😀';", "\\😀"],
      ["const t = `\\😀`;", "\\😀"],
    ]) {
      const index = source.search(/[\ud800-\udbff]/);
      for (let bufferSize = 2; bufferSize <= index + 2; bufferSize++) {
        const root = parser.parse(source, null, { bufferSize }).rootNode;
        assert.equal(root.hasError, false, source);
        assert.equal(root.descendantForIndex(index).text, expected, source);
      }
    }
  }
});

test("UTF-16 buffer boundaries do not change the tree of an invalid source", () => {
  for (const parser of [createParser(js_module), createParser(js_script)]) {
    for (const source of [
      "value instanceof𝒜;",
      "x in𝒜;",
      "for (x of𝒜);",
      "class A extends𝒜 {}",
      "async function𝒜() {}",
      "switch (x) { case𝒜: }",
      "x = new.target𝒜;",
      "0x𝒜",
      "1.0𝒜;",
      "/x/😀z;😀",
      "f?😀.()𝒜",
      "\ud800/x/\udc00;",
    ]) {
      const expected = snapshot(parser.parse(source).rootNode);
      for (let bufferSize = 2; bufferSize <= source.length; bufferSize++) {
        const root = parser.parse(source, null, { bufferSize }).rootNode;
        assert.equal(root.hasError, true, source);
        assert.deepEqual(snapshot(root), expected, source);
      }
    }
  }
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
