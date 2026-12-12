from importlib.resources import files

from .binding import language_js_module, language_js_script

_package = files(__package__)
_common = _package.joinpath("queries/highlights.scm").read_text("utf-8")
HIGHLIGHTS_QUERY_JS_MODULE: str = _common + _package.joinpath(
    "queries_js_module/highlights.scm"
).read_text("utf-8")
HIGHLIGHTS_QUERY_JS_SCRIPT: str = _common + _package.joinpath(
    "queries_js_script/highlights.scm"
).read_text("utf-8")

__all__ = [
    "HIGHLIGHTS_QUERY_JS_MODULE",
    "HIGHLIGHTS_QUERY_JS_SCRIPT",
    "language_js_module",
    "language_js_script",
]
