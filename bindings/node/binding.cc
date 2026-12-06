#include <napi.h>

struct TSLanguage;
extern "C" const TSLanguage *tree_sitter_js_module();
extern "C" const TSLanguage *tree_sitter_js_script();

namespace {

constexpr napi_type_tag language_type_tag = {
  0x8AF2E5212AD58ABF,
  0xD5006CAD83ABBA16
};

struct Grammar {
  const char *name;
  const TSLanguage *(*language)();
};

constexpr Grammar grammars[] = {
  {"js_module", tree_sitter_js_module},
  {"js_script", tree_sitter_js_script}
};

Napi::Object Init(Napi::Env env, Napi::Object exports) {
  for (const auto &grammar : grammars) {
    auto language = Napi::External<TSLanguage>::New(
      env,
      const_cast<TSLanguage *>(grammar.language())
    );
    language.TypeTag(&language_type_tag);
    auto binding = Napi::Object::New(env);
    binding["language"] = language;
    exports[grammar.name] = binding;
  }
  return exports;
}

}

NODE_API_MODULE(tree_sitter_javascript_binding, Init)
