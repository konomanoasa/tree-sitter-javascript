use konomanoasa_tree_sitter_javascript as grammar;
use tree_sitter::{Parser, Query, QueryCursor, StreamingIterator};

#[test]
fn both_goals_parse_and_highlight_a_function() {
  for (name, grammar, nodes, highlights, goal, prefix) in [
    (
      "js_module",
      grammar::LANGUAGE_JS_MODULE,
      grammar::NODE_TYPES_JS_MODULE,
      grammar::HIGHLIGHTS_QUERY_JS_MODULE,
      "module",
      "export ",
    ),
    (
      "js_script",
      grammar::LANGUAGE_JS_SCRIPT,
      grammar::NODE_TYPES_JS_SCRIPT,
      grammar::HIGHLIGHTS_QUERY_JS_SCRIPT,
      "script",
      "",
    ),
  ] {
    let source =
      format!("{prefix}function match(x) {{ return /[a&&b]/v.test(x); }}");
    let language = grammar.into();
    let mut parser = Parser::new();
    parser.set_language(&language).unwrap();
    assert_eq!(language.name(), Some(name));
    let tree = parser.parse(&source, None).unwrap();
    let root = tree.root_node();
    assert_eq!(root.kind(), goal);
    assert_eq!(root.byte_range(), 0..source.len());
    assert!(!root.has_error());
    assert!(nodes.contains(&format!("\"{goal}\"")));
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
}
