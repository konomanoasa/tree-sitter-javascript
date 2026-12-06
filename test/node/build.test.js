import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { npmArchive, root, run, runNpm } from "../support/build.js";

test("an npm tarball exposes both languages with their node types and highlight queries", () => {
  const directory = mkdtempSync(join(tmpdir(), "javascript-node-"));
  try {
    const tarball = npmArchive(directory);
    writeFileSync(
      join(directory, "package.json"),
      JSON.stringify({
        private: true,
        type: "module",
        allowScripts: {
          [`file:${tarball.replaceAll("\\", "/")}`]: true,
          "tree-sitter": true,
        },
      }),
    );
    runNpm(["install", tarball], directory);
    copyFileSync(
      join(root, "test/bindings.test.js"),
      join(directory, "bindings.test.js"),
    );
    const output = run(
      process.execPath,
      ["--test-reporter=tap", "bindings.test.js"],
      directory,
    );
    assert.match(output, /^# pass [1-9][0-9]*$/m);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
