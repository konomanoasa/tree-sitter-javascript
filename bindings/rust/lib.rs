use tree_sitter_language::LanguageFn;

unsafe extern "C" {
  fn tree_sitter_js_module() -> *const ();
  fn tree_sitter_js_script() -> *const ();
}

pub const LANGUAGE_JS_MODULE: LanguageFn =
  unsafe { LanguageFn::from_raw(tree_sitter_js_module) };
pub const NODE_TYPES_JS_MODULE: &str =
  include_str!("../../src/node-types.json");
pub const HIGHLIGHTS_QUERY_JS_MODULE: &str =
  include_str!("../../queries/highlights.scm");

pub const LANGUAGE_JS_SCRIPT: LanguageFn =
  unsafe { LanguageFn::from_raw(tree_sitter_js_script) };
pub const NODE_TYPES_JS_SCRIPT: &str =
  include_str!("../../js_script/src/node-types.json");
pub const HIGHLIGHTS_QUERY_JS_SCRIPT: &str =
  include_str!("../../js_script/queries/highlights.scm");
