// swift-tools-version: 6.0

import PackageDescription

let package = Package(
  name: "TreeSitterJavascript",
  products: [
    .library(name: "TreeSitterJavascript", targets: ["TreeSitterJavascript"])
  ],
  dependencies: [
    .package(
      url: "https://github.com/tree-sitter/swift-tree-sitter", exact: "0.10.0")
  ],
  targets: [
    .target(
      name: "TreeSitterJavascript",
      path: ".",
      sources: [
        "src/parser.c", "src/scanner.c",
        "js_script/src/parser.c", "js_script/src/scanner.c",
      ],
      resources: [.copy("queries")],
      publicHeadersPath: "bindings/swift",
      cSettings: [.headerSearchPath("src")]
    ),
    .testTarget(
      name: "TreeSitterJavascriptTests",
      dependencies: [
        "TreeSitterJavascript",
        .product(name: "SwiftTreeSitter", package: "swift-tree-sitter"),
      ],
      path: "test/swift",
      exclude: ["build.test.js"]
    ),
  ],
  cLanguageStandard: .c17
)
