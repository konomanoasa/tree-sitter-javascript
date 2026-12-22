package tree_sitter_javascript

// #cgo CFLAGS: -std=c17
// #include "../c/tree_sitter/tree-sitter-javascript.h"
import "C"

import "unsafe"

func LanguageJsModule() unsafe.Pointer {
	return unsafe.Pointer(C.tree_sitter_js_module())
}

func LanguageJsScript() unsafe.Pointer {
	return unsafe.Pointer(C.tree_sitter_js_script())
}
