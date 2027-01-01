# tree-sitter-javascript

[![CI](https://github.com/konomanoasa/tree-sitter-javascript/actions/workflows/ci.yaml/badge.svg)](https://github.com/konomanoasa/tree-sitter-javascript/actions/workflows/ci.yaml)
[![crates.io](https://img.shields.io/crates/v/konomanoasa-tree-sitter-javascript?color=ea7233)](https://crates.io/crates/konomanoasa-tree-sitter-javascript)
[![npm](https://img.shields.io/npm/v/@konomanoasa/tree-sitter-javascript?color=ea7233)](https://www.npmjs.com/package/@konomanoasa/tree-sitter-javascript)
[![pkg.go.dev](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fpkg.go.dev%2Fv1%2Fmodule%2Fgithub.com%2Fkonomanoasa%2Ftree-sitter-javascript&query=%24.version&label=pkg.go.dev&color=ea7233)](https://pkg.go.dev/github.com/konomanoasa/tree-sitter-javascript/bindings/go)
[![PyPI](https://img.shields.io/pypi/v/konomanoasa-tree-sitter-javascript?color=ea7233)](https://pypi.org/project/konomanoasa-tree-sitter-javascript/)
[![Swift Package Index](https://img.shields.io/github/v/tag/konomanoasa/tree-sitter-javascript?sort=semver&label=swift%20package%20index&color=ea7233)](https://swiftpackageindex.com/konomanoasa/tree-sitter-javascript)
[![Wasm](https://img.shields.io/github/v/release/konomanoasa/tree-sitter-javascript?label=wasm&color=ea7233)](https://github.com/konomanoasa/tree-sitter-javascript/releases/latest)

[Tree-sitter](https://tree-sitter.github.io/tree-sitter/) grammars for
ECMAScript 2026.

These grammars were written from scratch.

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

## Specification

[ECMA-262, 17th edition](https://262.ecma-international.org/17.0/)

## Licenses

- [MIT](LICENSE)
- [Unicode License V3](LICENSE-UNICODE)
