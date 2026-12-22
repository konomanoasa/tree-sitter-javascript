# tree-sitter-javascript

[![CI](https://github.com/konomanoasa/tree-sitter-javascript/actions/workflows/ci.yaml/badge.svg)](https://github.com/konomanoasa/tree-sitter-javascript/actions/workflows/ci.yaml)
[![crates.io](https://img.shields.io/crates/v/konomanoasa-tree-sitter-javascript?color=ea7233)](https://crates.io/crates/konomanoasa-tree-sitter-javascript)
[![Go](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fpkg.go.dev%2Fv1%2Fmodule%2Fgithub.com%2Fkonomanoasa%2Ftree-sitter-javascript&query=%24.version&label=go&color=ea7233)](https://pkg.go.dev/github.com/konomanoasa/tree-sitter-javascript/bindings/go)
[![npm](https://img.shields.io/npm/v/@konomanoasa/tree-sitter-javascript?color=ea7233)](https://www.npmjs.com/package/@konomanoasa/tree-sitter-javascript)
[![PyPI](https://img.shields.io/pypi/v/konomanoasa-tree-sitter-javascript?color=ea7233)](https://pypi.org/project/konomanoasa-tree-sitter-javascript/)

[Tree-sitter](https://tree-sitter.github.io/tree-sitter/) grammars for
ECMAScript 2026.

## Installation

```sh
npm install @konomanoasa/tree-sitter-javascript
```

## Grammars

| Grammar ID  | Dialect           |
| ----------- | ----------------- |
| `js_module` | ECMAScript Module |
| `js_script` | ECMAScript Script |

## Development

```sh
npm ci
npm test
```

## Specifications

- [ECMA-262, 17th edition](https://262.ecma-international.org/17.0/)
- [ECMAScript 2026 regular expression patterns](https://tc39.es/ecma262/2026/multipage/text-processing.html#sec-patterns)
- [ECMAScript 2026 Annex B regular expression patterns](https://tc39.es/ecma262/2026/multipage/additional-ecmascript-features-for-web-browsers.html#sec-regular-expressions-patterns)

## Licenses

- [MIT](LICENSE)
- [Unicode License V3](LICENSE-UNICODE) (Unicode data)
