#include <Python.h>

#include "../../src/tree_sitter/parser.h"

const TSLanguage *tree_sitter_js_module(void);
const TSLanguage *tree_sitter_js_script(void);

static PyObject *language_js_module(PyObject *self, PyObject *args) {
  (void)self;
  (void)args;
  return PyCapsule_New(
    (void *)tree_sitter_js_module(),
    "tree_sitter.Language",
    NULL
  );
}

static PyObject *language_js_script(PyObject *self, PyObject *args) {
  (void)self;
  (void)args;
  return PyCapsule_New(
    (void *)tree_sitter_js_script(),
    "tree_sitter.Language",
    NULL
  );
}

static PyMethodDef methods[] = {
  {"language_js_module",
    language_js_module,
    METH_NOARGS,
    "Return the ECMAScript Module language capsule."},
  {"language_js_script",
    language_js_script,
    METH_NOARGS,
    "Return the ECMAScript Script language capsule."},
  {NULL, NULL, 0, NULL},
};

static struct PyModuleDef module = {
  PyModuleDef_HEAD_INIT,
  .m_name = "binding",
  .m_size = -1,
  .m_methods = methods,
};

PyMODINIT_FUNC PyInit_binding(void) {
  return PyModule_Create(&module);
}
