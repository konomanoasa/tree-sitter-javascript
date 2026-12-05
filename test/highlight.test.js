import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import Parser from "tree-sitter";
import javascript from "../bindings/node/index.js";
import { root, runTreeSitter } from "../scripts/tree-sitter.js";

function decodeEntities(text) {
  return text
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&amp;", "&");
}

function renderedCaptures(html, source) {
  const start = html.indexOf("<pre><code>");
  const end = html.indexOf("</code></pre>");
  assert.ok(start >= 0 && end >= start, html);
  const content = html.slice(start + "<pre><code>".length, end);
  const stack = [];
  const captures = [];
  let text = "";
  for (const part of content.matchAll(
    /<span class='([^']*)'>|<[/]span>|([^<]+)/g,
  )) {
    if (part[1] !== undefined) stack.push(part[1].replaceAll(" ", "."));
    else if (part[0] === "</span>") assert.notEqual(stack.pop(), undefined);
    else {
      const decoded = decodeEntities(part[2]);
      text += decoded;
      captures.push(
        ...Array(Buffer.byteLength(decoded)).fill(stack.at(-1) ?? ""),
      );
    }
  }
  assert.equal(stack.length, 0, "unclosed highlight span");
  assert.equal(
    text.replace(/\n$/, ""),
    source.replace(/\n$/, ""),
    "rendered source differs from the input",
  );
  return captures;
}

test("Number and string escape captures cover the individual source leaves", () => {
  const parser = new Parser();
  parser.setLanguage(javascript);
  const root = parser.parse(
    String.raw`0xCA_FEn; 1.25E-3; "\u{1F600}\u0041\n";`,
  ).rootNode;
  const captures = new Parser.Query(
    javascript,
    javascript.HIGHLIGHTS_QUERY,
  ).captures(root);
  for (const [name, expected] of [
    ["number", ["0x", "CA", "_", "FE", "n", "1", ".", "25", "E", "-", "3"]],
    ["string.escape", ["\\u", "{", "1F600", "}", "\\u", "0041", "\\n"]],
  ]) {
    const nodes = captures
      .filter((capture) => capture.name === name)
      .map((capture) => capture.node);
    assert.deepEqual(
      nodes.map((node) => node.text),
      expected,
    );
    assert.ok(nodes.every((node) => node.childCount === 0));
  }
});

test("The CLI highlights module aliases, JavaScript expressions and embedded patterns by leaf", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "javascript-highlight-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const grammars = join(directory, "parsers");
  mkdirSync(grammars);
  symlinkSync(root, join(grammars, "tree-sitter-javascript"), "junction");
  const config = join(directory, "config.json");
  const allowed = Object.keys(
    JSON.parse(readFileSync(join(root, ".tsqueryrc.json"), "utf8"))
      .valid_captures.highlights,
  );
  const firstThemeColor = 17;
  writeFileSync(
    config,
    JSON.stringify({
      "parser-directories": [grammars],
      theme: Object.fromEntries(
        allowed.map((name, i) => [name, i + firstThemeColor]),
      ),
    }),
  );
  const captures = join(directory, "captures.txt");
  writeFileSync(captures, `${allowed.join("\n")}\n`);
  const sourcePath = join(directory, "module.mjs");
  const cases = [
    [
      ["for", "keyword.repeat"],
      ["(", "punctuation.bracket"],
      ["k", "variable"],
      [" "],
      ["in", "keyword.repeat"],
      [" "],
      ["a", "variable"],
      [" "],
      ["in", "keyword.operator"],
      [" "],
      ["b", "variable"],
      [")", "punctuation.bracket"],
      [";", "punctuation.delimiter"],
      [" "],
      ["for", "keyword.repeat"],
      [" "],
      ["await", "keyword.repeat"],
      ["(", "punctuation.bracket"],
      ["x", "variable"],
      [" "],
      ["of", "keyword.repeat"],
      [" "],
      ["await", "keyword.coroutine"],
      [" "],
      ["xs", "variable"],
      [")", "punctuation.bracket"],
      [";", "punctuation.delimiter"],
    ],
    [
      ["export", "keyword.import"],
      [" "],
      ["*", "operator"],
      [" "],
      ["as", "keyword.import"],
      [" "],
      ['"', "string"],
      ["some", "module"],
      ["\\u002d", "string.escape"],
      ["name", "module"],
      ['"', "string"],
      [" "],
      ["from", "keyword.import"],
      [" "],
      ['"m"', "string"],
      [";", "punctuation.delimiter"],
    ],
    [
      ["0XCA_FE_01n", "number"],
      ["-", "operator"],
      ["1.25E-0_3", "number"],
      [";", "punctuation.delimiter"],
      [" "],
      ["1.", "number"],
      [".", "punctuation.delimiter"],
      ["x", "property"],
      [";", "punctuation.delimiter"],
    ],
    [
      ["`", "string"],
      ["\\u{1F600}", "string.escape"],
      ["${", "punctuation.special"],
      [".5e+1", "number"],
      ["}", "punctuation.special"],
      ["\\u0041", "string.escape"],
      ["`", "string"],
      [";", "punctuation.delimiter"],
    ],
    [
      ["({", "punctuation.bracket"],
      ["set", "keyword.modifier"],
      [" "],
      ["value", "function.method"],
      ["(", "punctuation.bracket"],
      ["input", "variable.parameter"],
      ["=", "operator"],
      ["fallback", "variable"],
      ["){}})", "punctuation.bracket"],
      [";", "punctuation.delimiter"],
    ],
    [
      ["import", "keyword.import"],
      [" "],
      ["{", "punctuation.bracket"],
      ["old", "variable"],
      [" "],
      ["as", "keyword.import"],
      [" "],
      ["local", "variable"],
      ["}", "punctuation.bracket"],
      [" "],
      ["from", "keyword.import"],
      [" "],
      ['"m"', "string"],
      [";", "punctuation.delimiter"],
    ],
    [
      ["x", "variable"],
      [" "],
      ["/", "operator"],
      [" "],
      ["y", "variable"],
      [";", "punctuation.delimiter"],
      [" "],
      ["/", "string.regexp"],
      ["[", "punctuation.bracket"],
      ["a", "string.regexp"],
      ["&&", "operator"],
      ["b", "string.regexp"],
      ["]", "punctuation.bracket"],
      ["+?", "operator"],
      ["/", "string.regexp"],
      ["v", "keyword.modifier"],
      [";", "punctuation.delimiter"],
    ],
    [
      ["obj", "variable"],
      [".", "punctuation.delimiter"],
      ["f", "function.method.call"],
      ["(", "punctuation.bracket"],
      [")", "punctuation.bracket"],
      [";", "punctuation.delimiter"],
      [" "],
      ["obj", "variable"],
      ["?.", "operator"],
      ["[", "punctuation.bracket"],
      ["f", "variable"],
      ["]()", "punctuation.bracket"],
      [";", "punctuation.delimiter"],
    ],
    [
      ["const", "keyword"],
      [" "],
      ["rx", "variable"],
      [" "],
      ["=", "operator"],
      [" "],
      ["/", "string.regexp"],
      ["\\p", "character.special"],
      ["{", "punctuation.bracket"],
      ["Lu", "character.special"],
      ["}", "punctuation.bracket"],
      ["/", "string.regexp"],
      ["u", "keyword.modifier"],
      [";", "punctuation.delimiter"],
      [" "],
      ["// done", "comment"],
    ],
    [
      ["let", "keyword"],
      [" "],
      ["π", "variable"],
      [" "],
      ["=", "operator"],
      [" "],
      [";", "punctuation.delimiter"],
    ],
  ];
  for (const segments of cases) {
    const source = segments.map(([text]) => text).join("");
    writeFileSync(sourcePath, source);
    const result = runTreeSitter(
      [
        "highlight",
        "--check",
        "--captures-path",
        captures,
        "--config-path",
        config,
        "--html",
        "--layout",
        "fragment",
        "--style",
        "classes",
        "--scope",
        "source.js",
        sourcePath,
      ],
      { cwd: directory },
    );
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    const html = result.stdout;
    const expected = segments.flatMap(([text, capture]) =>
      Array(Buffer.byteLength(text)).fill(capture ?? ""),
    );
    assert.deepEqual(
      renderedCaptures(html, source).slice(0, expected.length),
      expected,
      source,
    );
  }
});
