import Foundation
import SwiftTreeSitter
import TreeSitterJavascript
import XCTest

final class TreeSitterJavascriptTests: XCTestCase {
  func testJsModuleHighlightsFunction() throws {
    try checkHighlights(
      Language(language: tree_sitter_js_module()),
      source: "export function match(x) { return /[a&&b]/v.test(x); }",
      grammar: "js_module", rootType: "module",
      function: NSRange(location: 16, length: 5),
      keyword: "keyword.import", range: NSRange(location: 0, length: 6))
  }

  func testJsScriptHighlightsFunction() throws {
    try checkHighlights(
      Language(language: tree_sitter_js_script()),
      source: "function match(x) { with (x) {} }",
      grammar: "js_script", rootType: "script",
      function: NSRange(location: 9, length: 5),
      keyword: "keyword", range: NSRange(location: 20, length: 4))
  }

  private func checkHighlights(
    _ language: Language, source: String, grammar: String, rootType: String,
    function: NSRange, keyword: String, range: NSRange
  ) throws {
    let parser = Parser()
    try parser.setLanguage(language)
    let tree = try XCTUnwrap(parser.parse(source))
    let root = try XCTUnwrap(tree.rootNode)
    XCTAssertEqual(root.nodeType, rootType)
    XCTAssertFalse(root.hasError)
    XCTAssertEqual(root.range, NSRange(location: 0, length: source.utf16.count))

    let query = try Query(
      language: language, data: bundledHighlights(for: grammar))
    let highlights = query.execute(in: tree).resolve(
      with: .init(string: source)
    ).highlights()
    XCTAssertEqual(
      highlights.filter { $0.name == "function" }.map(\.range), [function])
    XCTAssertEqual(
      highlights.filter { $0.name == keyword }.map(\.range), [range])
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
    let queries = root.appendingPathComponent("queries")
    let common = try Data(
      contentsOf: queries.appendingPathComponent("highlights.scm"))
    let specific = try Data(
      contentsOf: queries.appendingPathComponent("\(grammar)/highlights.scm"))
    return common + specific
  }
}
