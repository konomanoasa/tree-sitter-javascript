import Foundation
import SwiftTreeSitter
import TreeSitterJavascript
import XCTest

final class TreeSitterJavascriptTests: XCTestCase {
  func testJsModuleHighlightsFunction() throws {
    try checkHighlights(
      Language(language: tree_sitter_js_module()),
      source: "export function match(x) { return /[a&&b]/v.test(x); }",
      resources: "TreeSitterJsModuleParser", rootType: "module",
      ranges: [NSRange(location: 16, length: 5)])
  }

  func testJsScriptHighlightsFunction() throws {
    try checkHighlights(
      Language(language: tree_sitter_js_script()),
      source: "function match(x) { return /[a&&b]/v.test(x); }",
      resources: "TreeSitterJsScriptParser", rootType: "script",
      ranges: [NSRange(location: 9, length: 5)])
  }

  private func checkHighlights(
    _ language: Language, source: String, resources: String, rootType: String,
    ranges: [NSRange]
  ) throws {
    let parser = Parser()
    try parser.setLanguage(language)
    let tree = try XCTUnwrap(parser.parse(source))
    let root = try XCTUnwrap(tree.rootNode)
    XCTAssertEqual(root.nodeType, rootType)
    XCTAssertFalse(root.hasError)
    XCTAssertEqual(root.range, NSRange(location: 0, length: source.utf16.count))

    let query = try Query(
      language: language,
      data: bundledHighlights(for: "TreeSitterJavascript")
        + bundledHighlights(for: resources))
    let highlights = query.execute(in: tree).resolve(
      with: .init(string: source)
    ).highlights()
    let matches = highlights.filter { $0.name == "function" }.map(\.range)
    XCTAssertEqual(matches, ranges)
  }

  private func bundledHighlights(for target: String) throws -> Data {
    #if os(macOS)
      let runner = Bundle(for: Self.self).bundleURL
    #else
      let runner = URL(fileURLWithPath: CommandLine.arguments[0])
        .resolvingSymlinksInPath()
    #endif
    let products = runner.deletingLastPathComponent()
    let entries = try FileManager.default.contentsOfDirectory(
      at: products, includingPropertiesForKeys: nil)
    let resources = try XCTUnwrap(
      entries.first {
        $0.deletingPathExtension().lastPathComponent.hasSuffix("_\(target)")
      },
      "Missing \(target) resources in \(products.path)")
    let root = Bundle(url: resources)?.resourceURL ?? resources
    return try Data(
      contentsOf: root.appendingPathComponent("queries/highlights.scm"))
  }
}
