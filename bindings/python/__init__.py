from importlib.resources import files

from .binding import language_js_module, language_js_script

_queries = files(__package__).joinpath("queries")
_common = _queries.joinpath("common/highlights.scm").read_text("utf-8")
HIGHLIGHTS_QUERY: str = _common + _queries.joinpath("highlights.scm").read_text(
    "utf-8"
)
HIGHLIGHTS_QUERY_SCRIPT: str = _common + _queries.joinpath(
    "script/highlights.scm"
).read_text("utf-8")

__all__ = [
    "HIGHLIGHTS_QUERY",
    "HIGHLIGHTS_QUERY_SCRIPT",
    "language_js_module",
    "language_js_script",
]
