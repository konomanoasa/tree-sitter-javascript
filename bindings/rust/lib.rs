use tree_sitter_language::LanguageFn;

unsafe extern "C" {
  fn tree_sitter_js_module() -> *const ();
  fn tree_sitter_js_script() -> *const ();
}

pub const LANGUAGE: LanguageFn =
  unsafe { LanguageFn::from_raw(tree_sitter_js_module) };
pub const NODE_TYPES: &str = include_str!("../../src/node-types.json");
pub const HIGHLIGHTS_QUERY: &str = concat!(
  include_str!("../../common/queries/highlights.scm"),
  include_str!("../../queries/highlights.scm")
);

pub const LANGUAGE_SCRIPT: LanguageFn =
  unsafe { LanguageFn::from_raw(tree_sitter_js_script) };
pub const NODE_TYPES_SCRIPT: &str =
  include_str!("../../js_script/src/node-types.json");
pub const HIGHLIGHTS_QUERY_SCRIPT: &str = concat!(
  include_str!("../../common/queries/highlights.scm"),
  include_str!("../../js_script/queries/highlights.scm")
);
