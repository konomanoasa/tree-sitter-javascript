import sys
from pathlib import Path

from setuptools import Extension, setup

Path("dist/metadata").mkdir(parents=True, exist_ok=True)

setup(
    options={
        "build": {"build_base": "dist/build"},
        "egg_info": {"egg_base": "dist/metadata"},
    },
    ext_modules=[
        Extension(
            "tree_sitter_javascript.binding",
            sources=[
                "bindings/python/binding.c",
                "js_script/src/parser.c",
                "js_script/src/scanner.c",
                "src/parser.c",
                "src/scanner.c",
            ],
            include_dirs=["src"],
            depends=sorted(
                path.as_posix()
                for path in [
                    *Path("src").rglob("*.h"),
                    *Path("common").glob("*.h"),
                    *Path("js_script/src").rglob("*.h"),
                ]
            ),
            extra_compile_args=["/std:c17", "/utf-8"]
            if sys.platform == "win32"
            else ["-std=c17"],
        )
    ],
)
