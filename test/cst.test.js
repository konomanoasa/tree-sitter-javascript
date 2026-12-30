import assert from "node:assert/strict";
import { test } from "node:test";
import { js_module, js_script } from "../bindings/node/index.js";
import scriptTypes from "../js_script/src/node-types.json" with {
  type: "json",
};
import moduleTypes from "../src/node-types.json" with { type: "json" };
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
class C { static async *m(a = /**/ 1) {} static { f(); } }
function f({ p, ...q }, ...r) { return new r.s(...q)?.t; }
[g.h = /**/ 1, ...j] = /**/ ({ n: o } = async (u) => u);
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
