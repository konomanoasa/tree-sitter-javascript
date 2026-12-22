// swift-tools-version: 6.0

import Foundation
import PackageDescription

let testFiles = try FileManager.default.contentsOfDirectory(
  atPath: "\(Context.packageDirectory)/test/swift")

let parsers = [
  (name: "TreeSitterJsModuleParser", path: "."),
  (name: "TreeSitterJsScriptParser", path: "js_script"),
]

let parserTargets = parsers.map {
  Target.target(
    name: $0.name,
    path: $0.path,
    sources: ["src/parser.c"],
    resources: [.copy("queries")],
    publicHeadersPath: "src/tree_sitter"
  )
}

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
      dependencies: parsers.map { .target(name: $0.name) },
      path: ".",
      sources: parsers.map { "\($0.path)/src/scanner.c" },
      resources: [.copy("common/queries")],
      publicHeadersPath: "bindings/swift",
      cSettings: [.headerSearchPath("src")]
    )
  ] + parserTargets + [
    .testTarget(
      name: "TreeSitterJavascriptTests",
      dependencies: [
        "TreeSitterJavascript",
        .product(name: "SwiftTreeSitter", package: "swift-tree-sitter"),
      ],
      path: "test/swift",
      exclude: testFiles.filter { $0.hasSuffix(".js") }
    )
  ],
  cLanguageStandard: .c17
)
