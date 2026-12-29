import assert from "node:assert/strict";
import { test } from "node:test";
import { js_module, js_script } from "@konomanoasa/tree-sitter-javascript";
import Parser from "tree-sitter";

const cases = [
  { name: "js_module", language: js_module },
  { name: "js_script", language: js_script },
];

for (const { name, language } of cases) {
  test(`Node.js parses empty input and runs the bundled highlights query for ${name}`, () => {
    const parser = new Parser();
    parser.setLanguage(language);
    assert.equal(parser.getLanguage(), language);
    const root = parser.parse("").rootNode;
    assert.ok(root);
    assert.ok(language.nodeTypeInfo.length > 0);
    const query = new Parser.Query(language, language.HIGHLIGHTS_QUERY);
    query.captures(root);
  });
}
