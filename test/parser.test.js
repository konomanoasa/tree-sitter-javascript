import assert from "node:assert/strict";
import { test } from "node:test";
import { js_module, js_script } from "../bindings/node/index.js";
import { createParser } from "./support/parser.js";

for (const [goal, language] of Object.entries({ js_module, js_script })) {
  test(`${goal} regular expression flags preserve the pattern body, surrogate pair and lazy modifier`, () => {
    const parser = createParser(language);
    for (const flags of ["", "u", "v"]) {
      const root = parser.parse(`/(?<😀>a)\\1{2}?/${flags};`).rootNode;
      assert.equal(root.hasError, false);
      const [pattern] = root.descendantsOfType("regex_pattern");
      assert.equal(
        pattern.childForFieldName("body")?.type,
        "regex_disjunction",
      );
      assert.equal(
        pattern.descendantsOfType("regex_unicode_surrogate_pair")[0].text,
        "😀",
      );
      const [quantifier] = pattern.descendantsOfType("regex_quantifier");
      assert.equal(quantifier.childForFieldName("modifier")?.text, "?");
    }
  });
}
