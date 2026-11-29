import unittest
from types import CapsuleType

import tree_sitter_javascript

from tree_sitter import Language, Parser, Query, QueryCursor


class BindingsTest(unittest.TestCase):
    def test_language_capsule_parses_source(self):
        capsule = tree_sitter_javascript.language()
        self.assertIsInstance(capsule, CapsuleType)
        language = Language(capsule)
        self.assertEqual(language.name, "javascript")
        source = b"export const pattern = /[a&&b]/v;"
        tree = Parser(language).parse(source)
        self.assertEqual(tree.root_node.type, "module")
        self.assertFalse(tree.root_node.has_error)
        self.assertEqual(tree.root_node.text, source)

    def test_packaged_highlights_capture_function_name(self):
        language = Language(tree_sitter_javascript.language())
        tree = Parser(language).parse(b"export function match(x) { return x; }")
        query = Query(language, tree_sitter_javascript.HIGHLIGHTS_QUERY)
        captures = QueryCursor(query).captures(tree.root_node)
        self.assertEqual(
            [node.text for node in captures["function"]], [b"match"]
        )


if __name__ == "__main__":
    unittest.main()
