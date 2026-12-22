#ifndef TREE_SITTER_JAVASCRIPT_H_
#define TREE_SITTER_JAVASCRIPT_H_

typedef struct TSLanguage TSLanguage;

#ifdef __cplusplus
extern "C" {
#endif

const TSLanguage *tree_sitter_js_module(void);
const TSLanguage *tree_sitter_js_script(void);

#ifdef __cplusplus
}
#endif

#endif
