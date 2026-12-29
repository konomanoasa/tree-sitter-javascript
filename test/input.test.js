import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { js_module, js_script } from "../bindings/node/index.js";
import { createTreeSitter } from "../scripts/tree-sitter.js";
import { snapshot } from "./support/cst.js";
import { createParser } from "./support/parser.js";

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
