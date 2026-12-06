[
  "export"
  "as"
  "from"
  "with"
] @keyword.import

(export_declaration
  "default" @keyword.import)

[
  (namespace_import
    alias: (identifier) @module)
  (namespace_export
    alias: (identifier) @module)
  (namespace_export
    alias: (string
      (string_content) @module))
]

(import_attribute
  key: [
    (identifier) @property
    (string
      (string_content) @property)
  ])

(meta_property
  "meta" @variable.member)
