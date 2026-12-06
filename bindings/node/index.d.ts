import type { Language } from "tree-sitter";

type Grammar = Language & {
  HIGHLIGHTS_QUERY: string;
};

export declare const js_module: Grammar;
export declare const js_script: Grammar;
