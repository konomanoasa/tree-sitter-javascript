import unittest
from importlib.resources import files
from types import CapsuleType

import tree_sitter_javascript as grammar

from tree_sitter import Language, Parser, Query, QueryCursor


class BindingsTest(unittest.TestCase):
    def test_languages_parse_source_and_capture_the_function_name(self):
        for capsule, query_text, name, goal, prefix in (
            (
                grammar.language_js_module(),
                grammar.HIGHLIGHTS_QUERY_JS_MODULE,
                "js_module",
                "module",
                b"export ",
            ),
            (
                grammar.language_js_script(),
                grammar.HIGHLIGHTS_QUERY_JS_SCRIPT,
                "js_script",
                "script",
                b"",
            ),
        ):
            with self.subTest(goal=goal):
                self.assertIsInstance(capsule, CapsuleType)
                language = Language(capsule)
                self.assertEqual(language.name, name)
                source = (
                    prefix + b"function match(x) { return /[a&&b]/v.test(x); }"
                )
                tree = Parser(language).parse(source)
                self.assertEqual(tree.root_node.type, goal)
                self.assertFalse(tree.root_node.has_error)
                self.assertEqual(tree.root_node.text, source)
                query = Query(language, query_text)
                captures = QueryCursor(query).captures(tree.root_node)
                self.assertEqual(
                    [node.text for node in captures["function"]], [b"match"]
                )

    def test_package_contains_python_type_files(self):
        package = files(grammar)
        for filename in ("binding.pyi", "py.typed"):
            with self.subTest(filename=filename):
                self.assertTrue(package.joinpath(filename).is_file())


if __name__ == "__main__":
    unittest.main()
