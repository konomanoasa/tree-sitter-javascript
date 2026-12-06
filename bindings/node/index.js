import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import load from "node-gyp-build";

const binding = load(fileURLToPath(new URL("../..", import.meta.url)));

function read(path) {
  return readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
}

const common = read("common/queries/highlights.scm");

function language(name, path) {
  const result = binding[name];
  result.nodeTypeInfo = JSON.parse(read(`${path}/src/node-types.json`));
  result.HIGHLIGHTS_QUERY = common + read(`${path}/queries/highlights.scm`);
  return result;
}

export const js_module = language("js_module", ".");
export const js_script = language("js_script", "js_script");
