import Foundation
import SwiftTreeSitter
import TreeSitterJavascript
import XCTest

final class TreeSitterJavascriptTests: XCTestCase {
  func testJsModuleParsesEmptyInputAndRunsHighlights() throws {
    try checkLanguage(
      Language(language: tree_sitter_js_module()), grammar: "js_module")
  }

  func testJsScriptParsesEmptyInputAndRunsHighlights() throws {
    try checkLanguage(
      Language(language: tree_sitter_js_script()), grammar: "js_script")
  }

  private func checkLanguage(_ language: Language, grammar: String) throws {
    let parser = Parser()
    try parser.setLanguage(language)
    let tree = try XCTUnwrap(parser.parse(""))
    _ = try XCTUnwrap(tree.rootNode)

    let query = try Query(
      language: language, data: bundledHighlights(for: grammar))
    for _ in query.execute(in: tree) {}
  }

  private func bundledHighlights(for grammar: String) throws -> Data {
    #if os(macOS)
      let runner = Bundle(for: Self.self).bundleURL
    #else
      let runner = URL(fileURLWithPath: CommandLine.arguments[0])
        .resolvingSymlinksInPath()
    #endif
    let products = runner.deletingLastPathComponent()
    let entries = try FileManager.default.contentsOfDirectory(
      at: products, includingPropertiesForKeys: nil)
    let target = "TreeSitterJavascript"
    let resources = try XCTUnwrap(
      entries.first {
        $0.deletingPathExtension().lastPathComponent.hasSuffix("_\(target)")
      },
      "Missing \(target) resources in \(products.path)")
    let root = Bundle(url: resources)?.resourceURL ?? resources
    return try Data(
      contentsOf: root.appendingPathComponent(
        "queries/\(grammar)/highlights.scm"))
  }
}
