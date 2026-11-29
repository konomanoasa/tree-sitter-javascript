import assert from "node:assert/strict";
import test from "node:test";
import javascript from "@konomanoasa/tree-sitter-javascript";
import Parser from "tree-sitter";

test("The Node.js binding parses a module and exposes its node metadata and query", () => {
  const parser = new Parser();
  parser.setLanguage(javascript);
  const source = "export function match(x) { return /[a&&b]/v.test(x); }";
  const root = parser.parse(source).rootNode;
  assert.equal(root.type, "module");
  assert.equal(root.hasError, false);
  assert.equal(root.text, source);
  assert.ok(
    javascript.nodeTypeInfo.some(
      (node) => node.named && node.type === "regex_class_intersection",
    ),
  );
  const query = new Parser.Query(javascript, javascript.HIGHLIGHTS_QUERY);
  assert.deepEqual(
    query
      .captures(root)
      .filter(({ name }) => name === "function")
      .map(({ node }) => node.text),
    ["match"],
  );
});
