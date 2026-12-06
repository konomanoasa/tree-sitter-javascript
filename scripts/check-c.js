import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { grammars, root, tokenName } from "./tree-sitter.js";

const [mode, ...extra] = process.argv.slice(2);
if (
  extra.length ||
  ![undefined, "--test", "--sanitize", "--write"].includes(mode)
)
  throw new Error(
    "Usage: node scripts/check-c.js [--write | --test | --sanitize]",
  );

const llvm = process.platform === "darwin" ? "/opt/homebrew/opt/llvm/bin/" : "";
const clang = process.env.CC ?? `${llvm}clang`;
const warnings = ["-Wall", "-Wextra", "-Werror", "-pedantic"];
const scanners = grammars.map(({ path }) => join(path, "src", "scanner.c"));
const contract = "test/scanner.test.c";
const sources = [...scanners, "common/scanner.h", contract];
const options = Object.freeze({ cwd: root, stdio: "inherit" });

function checkExternalTokenOrder(directory, src) {
  const grammar = JSON.parse(
    readFileSync(join(root, src, "grammar.json"), "utf8"),
  );
  const assertions = grammar.externals.map(
    (token, index) =>
      `typedef char external_${index}[${tokenName(token)} == ${index} ? 1 : -1];`,
  );
  assertions.push(
    `typedef char external_count[TOKEN_COUNT == ${grammar.externals.length} ? 1 : -1];`,
  );
  const path = join(directory, "token-order.c");
  writeFileSync(path, ['#include "tokens.h"', ...assertions, ""].join("\n"));
  execFileSync(
    clang,
    ["-std=c99", ...warnings, `-I${src}`, "-fsyntax-only", path],
    options,
  );
}

function checkAllocatorSymbols(directory, scanner) {
  const object = join(directory, "scanner.o");
  execFileSync(
    clang,
    [
      "-std=c17",
      ...warnings,
      "-DTREE_SITTER_REUSE_ALLOCATOR",
      "-c",
      scanner,
      "-o",
      object,
    ],
    options,
  );
  const output = execFileSync("nm", ["-u", object], { encoding: "utf8" });
  const symbols = new Set(
    output
      .trim()
      .split("\n")
      .map((line) => line.trim().split(/ +/).at(-1)?.replace(/^_/, "")),
  );
  const allocators = ["malloc", "calloc", "realloc", "free"];
  if (
    allocators.some((name) => symbols.has(name)) ||
    !allocators.some((name) => symbols.has(`ts_current_${name}`))
  )
    throw new Error("Scanner must use the Tree-sitter allocator.");
}

function main() {
  if (mode === "--write") {
    execFileSync(`${llvm}clang-format`, ["-i", ...sources], options);
    return;
  }
  const directory = mkdtempSync(join(tmpdir(), "javascript-scanner-"));
  try {
    if (!mode) {
      for (const source of sources)
        execFileSync(
          `${llvm}clangd`,
          ["--log=error", "--tweaks=", `--check=${source}`],
          options,
        );
      for (const scanner of scanners) checkAllocatorSymbols(directory, scanner);
      execFileSync(
        `${llvm}clang-format`,
        ["--dry-run", "--Werror", ...sources],
        options,
      );
      return;
    }
    for (const { path } of grammars)
      checkExternalTokenOrder(directory, join(path, "src"));
    const sanitizer =
      mode === "--sanitize"
        ? [
            "-O1",
            "-g",
            "-fsanitize=address,undefined",
            "-fno-omit-frame-pointer",
            "-fno-sanitize-recover=all",
          ]
        : [];
    const binary = join(
      directory,
      process.platform === "win32" ? "scanner.exe" : "scanner",
    );
    for (const standard of ["c99", "c17"])
      for (const allocator of [[], ["-DTREE_SITTER_REUSE_ALLOCATOR"]])
        for (const language of [[], ["-DTEST_SCRIPT"]]) {
          execFileSync(
            clang,
            [
              `-std=${standard}`,
              ...warnings,
              ...sanitizer,
              ...allocator,
              ...language,
              contract,
              "-o",
              binary,
            ],
            options,
          );
          execFileSync(binary, [], options);
        }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
main();
