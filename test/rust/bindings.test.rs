use konomanoasa_tree_sitter_javascript as grammar;
use tree_sitter::{Language, Parser, Query, QueryCursor, StreamingIterator};

fn check_language(
  name: &str,
  language: Language,
  node_types: &str,
  highlights: &str,
) {
  let mut parser = Parser::new();
  parser.set_language(&language).unwrap();
  assert_eq!(language.name(), Some(name));
  let tree = parser.parse("", None).unwrap();
  let root = tree.root_node();
  assert!(!node_types.trim().is_empty());

  let query = Query::new(&language, highlights).unwrap();
  let mut cursor = QueryCursor::new();
  let mut matches = cursor.matches(&query, root, b"".as_slice());
  while matches.next().is_some() {}
}

#[test]
fn js_module_parses_empty_input_and_runs_highlights() {
  check_language(
    "js_module",
    grammar::LANGUAGE_JS_MODULE.into(),
    grammar::NODE_TYPES_JS_MODULE,
    grammar::HIGHLIGHTS_QUERY_JS_MODULE,
  );
}

#[test]
fn js_script_parses_empty_input_and_runs_highlights() {
  check_language(
    "js_script",
    grammar::LANGUAGE_JS_SCRIPT.into(),
    grammar::NODE_TYPES_JS_SCRIPT,
    grammar::HIGHLIGHTS_QUERY_JS_SCRIPT,
  );
}
