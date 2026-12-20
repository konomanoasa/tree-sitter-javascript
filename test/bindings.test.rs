use konomanoasa_tree_sitter_javascript as grammar;
use tree_sitter::{Language, Parser, Query, QueryCursor, StreamingIterator};

fn assert_binding(
  name: &str,
  language: Language,
  node_types: &str,
  highlights: &str,
  source: &str,
  root_kind: &str,
) {
  let mut parser = Parser::new();
  parser.set_language(&language).unwrap();
  assert_eq!(language.name(), Some(name));
  let tree = parser.parse(source, None).unwrap();
  let root = tree.root_node();
  assert_eq!(root.kind(), root_kind);
  assert_eq!(root.byte_range(), 0..source.len());
  assert!(!root.has_error());
  assert!(node_types.contains(&format!("\"{root_kind}\"")));
  let query = Query::new(&language, highlights).unwrap();
  let mut cursor = QueryCursor::new();
  let mut captures = cursor.captures(&query, root, source.as_bytes());
  let mut names = Vec::new();
  while let Some((matched, index)) = captures.next() {
    let capture = matched.captures()[*index];
    if query.capture_names()[capture.index as usize] == "function" {
      names.push(capture.node.utf8_text(source.as_bytes()).unwrap());
    }
  }
  assert_eq!(names, ["match"]);
}

#[test]
fn js_module_parses_and_highlights_a_function() {
  assert_binding(
    "js_module",
    grammar::LANGUAGE_JS_MODULE.into(),
    grammar::NODE_TYPES_JS_MODULE,
    grammar::HIGHLIGHTS_QUERY_JS_MODULE,
    "export function match(x) { return /[a&&b]/v.test(x); }",
    "module",
  );
}

#[test]
fn js_script_parses_and_highlights_a_function() {
  assert_binding(
    "js_script",
    grammar::LANGUAGE_JS_SCRIPT.into(),
    grammar::NODE_TYPES_JS_SCRIPT,
    grammar::HIGHLIGHTS_QUERY_JS_SCRIPT,
    "function match(x) { return /[a&&b]/v.test(x); }",
    "script",
  );
}
