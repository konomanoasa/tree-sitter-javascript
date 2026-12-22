import assert from "node:assert/strict";
import { test } from "node:test";
import { js_module, js_script } from "@konomanoasa/tree-sitter-javascript";
import Parser from "tree-sitter";

const cases = [
  { name: "js_module", language: js_module, goal: "module", prefix: "export " },
  { name: "js_script", language: js_script, goal: "script", prefix: "" },
];

for (const { name, language, goal, prefix } of cases) {
  test(`Node.js ${name} parses a function and exposes node metadata and highlights`, () => {
    const parser = new Parser();
    parser.setLanguage(language);
    assert.equal(parser.getLanguage(), language);
    const source = `${prefix}function match(x) { return /[a&&b]/v.test(x); }`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.type, goal);
    assert.equal(root.hasError, false);
    assert.equal(root.text, source);
    assert.ok(
      language.nodeTypeInfo.some(
        (node) => node.named && node.type === "regex_class_intersection",
      ),
    );
    const query = new Parser.Query(language, language.HIGHLIGHTS_QUERY);
    assert.deepEqual(
      query
        .captures(root)
        .filter(({ name }) => name === "function")
        .map(({ node }) => node.text),
      ["match"],
    );
  });
}
