[
  "export"
  "as"
  "from"
  "with"
] @keyword.import

(export_declaration
  "default" @keyword.import)

(switch_default
  "default" @keyword.conditional)

[
  (named_imports
    [
      "{"
      "}"
    ] @punctuation.bracket)
  (named_exports
    [
      "{"
      "}"
    ] @punctuation.bracket)
  (import_attributes
    [
      "{"
      "}"
    ] @punctuation.bracket)
]

(import_attribute
  ":" @punctuation.delimiter)

[
  (namespace_import
    alias: [
      (identifier
        !part) @module
      (identifier
        (identifier_text) @module)
    ])
  (namespace_export
    alias: [
      (identifier
        !part) @module
      (identifier
        (identifier_text) @module)
    ])
  (namespace_export
    alias: (string
      (string_content) @module))
]

(import_attribute
  key: [
    (identifier
      !part) @property
    (identifier
      (identifier_text) @property)
    (string
      (string_content) @property)
  ])

"meta" @variable.member
