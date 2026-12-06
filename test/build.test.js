import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  assertMetadata,
  checkMetadata,
  configuration,
  root,
  run,
} from "./support/build.js";

test("the Node.js manifest and grammar scopes describe both ECMAScript goals", {
  skip: !checkMetadata,
}, () => {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.equal(pkg.name, "@konomanoasa/tree-sitter-javascript");
  assertMetadata(
    pkg.version,
    pkg.description,
    pkg.license,
    pkg.repository?.replace(/^git[+]/, "").replace(/[.]git$/, ""),
  );
  assert.deepEqual(
    configuration.grammars.map(
      ({ name, scope, highlights, "file-types": types }) => [
        name,
        scope,
        highlights,
        types,
      ],
    ),
    [
      [
        "js_module",
        "source.js",
        ["common/queries/highlights.scm", "queries/highlights.scm"],
        ["js"],
      ],
      [
        "js_script",
        "source.js.script",
        ["common/queries/highlights.scm", "js_script/queries/highlights.scm"],
        undefined,
      ],
    ],
  );
});

test("regeneration reproduces the checked-in parser, scanner tokens, headers and node metadata", {
  skip: !checkMetadata,
}, () => {
  run(process.execPath, ["scripts/check-generated.js"]);
});
