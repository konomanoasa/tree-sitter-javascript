package tree_sitter_javascript_test

import (
	"testing"

	grammar "github.com/konomanoasa/tree-sitter-javascript/bindings/go"
	sitter "github.com/tree-sitter/go-tree-sitter"
)

func TestLanguagesParseJavaScriptModuleAndScript(t *testing.T) {
	for _, tc := range []struct {
		name     string
		language *sitter.Language
		source   string
		rootKind string
	}{
		{"js_module", sitter.NewLanguage(grammar.LanguageJsModule()), "export function match(x) { return /[a&&b]/v.test(x); }", "module"},
		{"js_script", sitter.NewLanguage(grammar.LanguageJsScript()), "function match(x) { return /[a&&b]/v.test(x); }", "script"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			parser := sitter.NewParser()
			defer parser.Close()
			if err := parser.SetLanguage(tc.language); err != nil {
				t.Fatal(err)
			}
			source := []byte(tc.source)
			tree := parser.Parse(source, nil)
			if tree == nil {
				t.Fatal("parser returned no tree")
			}
			defer tree.Close()
			root := tree.RootNode()
			if root.Kind() != tc.rootKind || root.HasError() || root.Utf8Text(source) != tc.source {
				t.Fatalf("expected a complete %s, got %s", tc.rootKind, root.ToSexp())
			}
		})
	}
}
