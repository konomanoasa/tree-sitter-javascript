import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import Parser from "tree-sitter";
import { js_module, js_script } from "../bindings/node/index.js";
import { createTreeSitter, root } from "../scripts/tree-sitter.js";
import { createParser } from "./support/parser.js";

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

for (const [goal, language] of Object.entries({ js_module, js_script })) {
  test(`${goal}: class members keep name roles distinct from async and generator keywords`, () => {
    const source = 'class C { async *"items"() { yield await task; } }';
    const root = createParser(language).parse(source).rootNode;
    assert.equal(root.hasError, false);
    const query = new Parser.Query(language, language.HIGHLIGHTS_QUERY);
    const roles = new Map();
    for (const { name, node } of query.captures(root)) {
      if (["class", "async", "items", "yield", "await"].includes(node.text)) {
        roles.set(node.startIndex, [node.text, name]);
      }
    }
    assert.deepEqual(
      [...roles.values()],
      [
        ["class", "keyword.type"],
        ["async", "keyword.coroutine"],
        ["items", "function.method"],
        ["yield", "keyword.return"],
        ["await", "keyword.coroutine"],
      ],
    );
  });

  test(`${goal}: tokens without their owner keep only the capture that every owner shares`, () => {
    const parser = createParser(language);
    const query = new Parser.Query(language, language.HIGHLIGHTS_QUERY);
    for (const [source, expected] of Object.entries({
      "\\": [],
      "x ? y :": ["x variable", "y variable"],
      "1e": ["1 number", "e number"],
      "x.": ["x variable"],
      "x in": ["x variable", "in keyword"],
      "x = {": ["x variable"],
      "`a${x": ["` punctuation.delimiter", "a string", "x variable"],
      "/\\p": ["\\p character.special"],
      ...(language === js_module && {
        "export default": ["export keyword.import", "default keyword"],
      }),
    })) {
      const roles = new Map();
      for (const { name, node } of query.captures(
        parser.parse(source).rootNode,
      )) {
        roles.set(node.startIndex, `${node.text} ${name}`);
      }
      assert.deepEqual([...roles.values()], expected, source);
    }
  });

  test(`${goal} regular expressions highlight references and repetition counts`, () => {
    const parser = createParser(language);
    const query = new Parser.Query(language, language.HIGHLIGHTS_QUERY);
    for (const flags of ["", "u", "v"]) {
      const root = parser.parse(`/(?<𝒜>a)\\1{2}?/${flags};`).rootNode;
      assert.deepEqual(
        query
          .captures(root)
          .filter(
            ({ name }) => name === "string.special.symbol" || name === "number",
          )
          .map(({ name, node }) => [name, node.text]),
        [
          ["string.special.symbol", "\\"],
          ["string.special.symbol", "1"],
          ["number", "2"],
        ],
      );
    }
  });

  test(`${goal}: number and string escape captures cover the individual source leaves`, () => {
    const parser = createParser(language);
    const script = language === js_script;
    const root = parser.parse(
      String.raw`0xCA_FEn; 1.25E-3; "\u{1F600}\u0041\x41\n";` +
        (script ? String.raw` "\123\8";` : ""),
    ).rootNode;
    assert.equal(root.hasError, false);
    const captures = new Parser.Query(
      language,
      language.HIGHLIGHTS_QUERY,
    ).captures(root);
    for (const [name, expected] of [
      ["number", ["0x", "CA", "_", "FE", "n", "1", ".", "25", "E", "-", "3"]],
      [
        "string.escape",
        [
          "\\u",
          "{",
          "1F600",
          "}",
          "\\u",
          "0041",
          "\\x",
          "41",
          "\\n",
          ...(script ? ["\\", "123", "\\8"] : []),
        ],
      ],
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

  test(`${goal}: escaped names keep the role of their owner`, () => {
    const source = String.raw`class C { f\u0069eld = 1; m\u0065thod() {} get g\u0065t() {} }
({ k\u0065y: o.c\u0061ll(), k: o.t\u0061g${"`t`"} });
({ p\u0061ir: v } = o);
const { p\u0061ttern: w } = o;`;
    const root = createParser(language).parse(source).rootNode;
    assert.equal(root.hasError, false);
    const query = new Parser.Query(language, language.HIGHLIGHTS_QUERY);
    const roles = new Map();
    for (const { name, node } of query.captures(root)) {
      if (node.type === "identifier_text") {
        roles.set(node.startIndex, [node.text, name]);
      }
    }
    assert.deepEqual(
      [...roles.values()],
      [
        ["f", "variable.member"],
        ["eld", "variable.member"],
        ["m", "function.method"],
        ["thod", "function.method"],
        ["g", "function.method"],
        ["t", "function.method"],
        ["k", "property"],
        ["y", "property"],
        ["c", "function.method.call"],
        ["ll", "function.method.call"],
        ["t", "function.method.call"],
        ["g", "function.method.call"],
        ["p", "property"],
        ["ir", "property"],
        ["p", "property"],
        ["ttern", "property"],
      ],
    );
  });
}

test("Script field initializers distinguish calls to await from coroutine keywords", () => {
  const source =
    "class A { static x = await(v); } async function* g() { class B { x = yield await(v); } }";
  const root = createParser(js_script).parse(source).rootNode;
  assert.equal(root.hasError, false);
  const roles = new Map();
  const query = new Parser.Query(js_script, js_script.HIGHLIGHTS_QUERY);
  for (const { name, node } of query.captures(root)) {
    if (node.text === "await" || node.text === "yield")
      roles.set(node.startIndex, [node.text, name]);
  }
  assert.deepEqual(
    [...roles.values()],
    [
      ["await", "function.call"],
      ["yield", "keyword.return"],
      ["await", "keyword.coroutine"],
    ],
  );
});

test("Module import attribute keys keep the property role when escaped", () => {
  const root = createParser(js_module).parse(
    String.raw`import x from "m" with { t\u0079pe: "json" };`,
  ).rootNode;
  assert.equal(root.hasError, false);
  const query = new Parser.Query(js_module, js_module.HIGHLIGHTS_QUERY);
  const roles = new Map();
  for (const { name, node } of query.captures(root)) {
    if (node.type === "identifier_text") roles.set(node.startIndex, name);
  }
  assert.deepEqual([...roles.values()], ["property", "property"]);
});

test("The CLI highlights Module and Script source by leaf with the selected scope", () => {
  using runner = createTreeSitter();
  const { directory, configPath: config } = runner;
  const allowed = Object.keys(
    JSON.parse(readFileSync(join(root, ".tsqueryrc.json"), "utf8"))
      .valid_captures.highlights,
  );
  const firstThemeColor = 17;
  writeFileSync(
    config,
    JSON.stringify({
      ...JSON.parse(readFileSync(config, "utf8")),
      theme: Object.fromEntries(
        allowed.map((name, i) => [name, i + firstThemeColor]),
      ),
    }),
  );
  const captures = join(directory, "captures.txt");
  writeFileSync(captures, `${allowed.join("\n")}\n`);
  const sourcePath = join(directory, "input.js");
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
      ["await", "keyword.coroutine"],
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
      ['"', "punctuation.delimiter"],
      ["some", "module"],
      ["\\u002d", "string.escape"],
      ["name", "module"],
      ['"', "punctuation.delimiter"],
      [" "],
      ["from", "keyword.import"],
      [" "],
      ['"', "punctuation.delimiter"],
      ["m", "string"],
      ['"', "punctuation.delimiter"],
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
      ["x", "variable.member"],
      [";", "punctuation.delimiter"],
    ],
    [
      ["`", "punctuation.delimiter"],
      ["\\u{1F600}", "string.escape"],
      ["${", "punctuation.special"],
      [".5e+1", "number"],
      ["}", "punctuation.special"],
      ["\\u0041", "string.escape"],
      ["`", "punctuation.delimiter"],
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
      ['"', "punctuation.delimiter"],
      ["m", "string"],
      ['"', "punctuation.delimiter"],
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
      ["/", "punctuation.delimiter"],
      ["[", "punctuation.bracket"],
      ["a", "string.regexp"],
      ["&&", "operator"],
      ["b", "string.regexp"],
      ["]", "punctuation.bracket"],
      ["+?", "operator"],
      ["/", "punctuation.delimiter"],
      ["v", "keyword.modifier"],
      [";", "punctuation.delimiter"],
    ],
    [
      ["x", "variable"],
      ["?", "operator"],
      ["{", "punctuation.bracket"],
      ["y", "property"],
      [":", "punctuation.delimiter"],
      ["1", "number"],
      ["}", "punctuation.bracket"],
      [":", "operator"],
      ["/", "punctuation.delimiter"],
      ["(", "punctuation.bracket"],
      ["?", "punctuation.special"],
      ["i", "keyword.modifier"],
      ["-", "operator"],
      [":", "punctuation.delimiter"],
      ["\\n", "string.escape"],
      ["\\d", "character.special"],
      [")", "punctuation.bracket"],
      ["=", "string.regexp"],
      ["?", "operator"],
      ["/", "punctuation.delimiter"],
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
      ["/", "punctuation.delimiter"],
      ["\\p", "character.special"],
      ["{", "punctuation.bracket"],
      ["Lu", "character.special"],
      ["}", "punctuation.bracket"],
      ["/", "punctuation.delimiter"],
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
  function check(scope, segments) {
    const source = segments.map(([text]) => text).join("");
    writeFileSync(sourcePath, source);
    const result = runner.run(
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
        scope,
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
  const memberRoles = [
    ["(", "punctuation.bracket"],
    ["{", "punctuation.bracket"],
    ['"', "punctuation.delimiter"],
    ["key", "property"],
    ['"', "punctuation.delimiter"],
    [":", "punctuation.delimiter"],
    ["obj", "variable"],
    [".", "punctuation.delimiter"],
    ["field", "variable.member"],
    ["[", "punctuation.bracket"],
    ["i", "variable"],
    ["]})", "punctuation.bracket"],
  ];
  for (const scope of ["source.js", "source.js.script"])
    check(scope, memberRoles);
  for (const segments of cases) check("source.js", segments);
  check("source.js.script", [
    ["with", "keyword"],
    [" "],
    ["(", "punctuation.bracket"],
    ["await", "variable"],
    [")", "punctuation.bracket"],
    [" "],
    ["077", "number"],
    [";", "punctuation.delimiter"],
    [" "],
    ["<!-- note", "comment"],
  ]);
});

test("Unicode property name, separator and value have distinct captures", () => {
  for (const language of [js_module, js_script]) {
    const parser = createParser(language);
    const query = new Parser.Query(language, language.HIGHLIGHTS_QUERY);
    for (const flags of ["u", "v"]) {
      const root = parser.parse(`/\\p{Script=Greek}/${flags};`).rootNode;
      const final = new Map(
        query.captures(root).map(({ node, name }) => [node.text, name]),
      );
      assert.deepEqual(
        ["\\p", "Script", "=", "Greek"].map((key) => final.get(key)),
        [
          "character.special",
          "character.special",
          "punctuation.delimiter",
          "character.special",
        ],
      );
    }
  }
});

test("comments capture only their original leaves", () => {
  for (const lang of [js_module, js_script]) {
    const root = createParser(lang).parse("#!run\n/* note */ x; //y").rootNode;
    assert.equal(root.hasError, false);
    const query = new Parser.Query(lang, lang.HIGHLIGHTS_QUERY);
    assert.deepEqual(
      query
        .captures(root)
        .filter(({ name }) => name === "comment")
        .map(({ node }) => [node.text, node.childCount]),
      [
        ["#!", 0],
        ["run", 0],
        ["/*", 0],
        [" note ", 0],
        ["*/", 0],
        ["//", 0],
        ["y", 0],
      ],
    );
  }
});
