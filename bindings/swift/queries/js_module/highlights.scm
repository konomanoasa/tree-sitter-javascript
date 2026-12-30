[
  (comment_marker)
  (comment_text)
  "*/"
  "#!"
] @comment

[
  (identifier
    !part) @variable
  (identifier
    (identifier_text) @variable)
]

[
  (private_identifier
    !part) @variable.member
  (private_identifier
    (identifier_text) @variable.member)
]

[
  "true"
  "false"
] @boolean

"null" @constant.builtin

[
  "this"
  (super)
] @variable.builtin

[
  "'"
  "\""
  "`"
] @punctuation.delimiter

[
  (string_content)
  (template_content)
] @string

[
  "("
  ")"
  "["
  "]"
] @punctuation.bracket

[
  ","
  ";"
] @punctuation.delimiter

[
  "!"
  "!="
  "!=="
  "%"
  "%="
  "&"
  "&&"
  "&&="
  "&="
  "*"
  "**"
  "**="
  "*="
  "++"
  "+="
  "--"
  "-="
  "..."
  "/="
  "<<"
  "<<="
  "<="
  "=="
  "==="
  "=>"
  ">="
  ">>"
  ">>="
  ">>>"
  ">>>="
  "?."
  "??"
  "??="
  "^"
  "^="
  "|"
  "|="
  "||"
  "||="
  "~"
] @operator

[
  "const"
  "let"
  "var"
  "extends"
  "debugger"
  "break"
  "continue"
  "in"
] @keyword

[
  "if"
  "else"
  "switch"
  "case"
] @keyword.conditional

[
  "for"
  "of"
  "while"
  "do"
] @keyword.repeat

"import" @keyword.import

[
  "static"
  "get"
  "set"
] @keyword.modifier

"function" @keyword.function

"class" @keyword.type

[
  "return"
  "yield"
] @keyword.return

[
  "try"
  "catch"
  "finally"
  "throw"
] @keyword.exception

[
  "async"
  "await"
] @keyword.coroutine

[
  "instanceof"
  "typeof"
  "delete"
  "void"
  "new"
] @keyword.operator

"target" @variable.member

(for_in_statement
  "in" @keyword.repeat)

(binary_expression
  "in" @keyword.operator)

[
  (binary_expression
    [
      "+"
      "-"
      "/"
      "<"
      ">"
    ] @operator)
  (unary_expression
    [
      "+"
      "-"
    ] @operator)
  (conditional_expression
    [
      "?"
      ":"
    ] @operator)
  (assignment_expression
    "=" @operator)
  (assignment_pattern
    "=" @operator)
  (assignment_default
    "=" @operator)
  (shorthand_assignment_pattern
    "=" @operator)
  (variable_declarator
    "=" @operator)
  (class_field
    "=" @operator)
]

[
  (member_expression
    "." @punctuation.delimiter)
  (meta_property
    "." @punctuation.delimiter)
  (property
    ":" @punctuation.delimiter)
  (pair_pattern
    ":" @punctuation.delimiter)
  (assignment_pair
    ":" @punctuation.delimiter)
  (labelled_statement
    ":" @punctuation.delimiter)
  (switch_case
    ":" @punctuation.delimiter)
  (switch_default
    ":" @punctuation.delimiter)
]

[
  (statement_block
    [
      "{"
      "}"
    ] @punctuation.bracket)
  (switch_statement
    [
      "{"
      "}"
    ] @punctuation.bracket)
  (class_body
    [
      "{"
      "}"
    ] @punctuation.bracket)
  (object
    [
      "{"
      "}"
    ] @punctuation.bracket)
  (object_pattern
    [
      "{"
      "}"
    ] @punctuation.bracket)
  (assignment_object_pattern
    [
      "{"
      "}"
    ] @punctuation.bracket)
]

(template_substitution
  [
    "$"
    "{"
    "}"
  ] @punctuation.special)

[
  (escape_sequence
    !value)
  (invalid_escape_sequence)
  (hex2_digits)
  (hex4_digits)
  (code_point)
] @string.escape

(escape_sequence
  [
    "{"
    "}"
  ] @string.escape)

[
  "0b"
  "0B"
  "0o"
  "0O"
  "0x"
  "0X"
  "_"
  "e"
  "E"
  "n"
  (binary_digits
    !group)
  (octal_digits
    !group)
  (decimal_digits
    !group)
  (hex_digits
    !group)
  (digit_group)
] @number

[
  (number
    "." @number)
  (exponent_part
    [
      "+"
      "-"
    ] @number)
]

[
  (formal_parameters
    [
      (identifier
        !part) @variable.parameter
      (identifier
        (identifier_text) @variable.parameter)
    ])
  (arrow_function
    parameters: [
      (identifier
        !part) @variable.parameter
      (identifier
        (identifier_text) @variable.parameter)
    ])
  (formal_parameters
    (assignment_pattern
      left: [
        (identifier
          !part) @variable.parameter
        (identifier
          (identifier_text) @variable.parameter)
      ]))
  (formal_parameters
    (rest_pattern
      argument: [
        (identifier
          !part) @variable.parameter
        (identifier
          (identifier_text) @variable.parameter)
      ]))
  (method_definition
    parameter: [
      (identifier
        !part) @variable.parameter
      (identifier
        (identifier_text) @variable.parameter)
    ])
  (method_definition
    parameter: (assignment_pattern
      left: [
        (identifier
          !part) @variable.parameter
        (identifier
          (identifier_text) @variable.parameter)
      ]))
]

[
  (labelled_statement
    label: [
      (identifier
        !part) @label
      (identifier
        (identifier_text) @label)
    ])
  (continue_statement
    label: [
      (identifier
        !part) @label
      (identifier
        (identifier_text) @label)
    ])
  (break_statement
    label: [
      (identifier
        !part) @label
      (identifier
        (identifier_text) @label)
    ])
]

[
  (function_declaration
    name: [
      (identifier
        !part) @function
      (identifier
        (identifier_text) @function)
    ])
  (function_expression
    name: [
      (identifier
        !part) @function
      (identifier
        (identifier_text) @function)
    ])
  (async_function_declaration
    name: [
      (identifier
        !part) @function
      (identifier
        (identifier_text) @function)
    ])
  (async_function_expression
    name: [
      (identifier
        !part) @function
      (identifier
        (identifier_text) @function)
    ])
  (generator_declaration
    name: [
      (identifier
        !part) @function
      (identifier
        (identifier_text) @function)
    ])
  (generator_expression
    name: [
      (identifier
        !part) @function
      (identifier
        (identifier_text) @function)
    ])
  (async_generator_declaration
    name: [
      (identifier
        !part) @function
      (identifier
        (identifier_text) @function)
    ])
  (async_generator_expression
    name: [
      (identifier
        !part) @function
      (identifier
        (identifier_text) @function)
    ])
]

[
  (class_declaration
    name: [
      (identifier
        !part) @type.definition
      (identifier
        (identifier_text) @type.definition)
    ])
  (class_expression
    name: [
      (identifier
        !part) @type.definition
      (identifier
        (identifier_text) @type.definition)
    ])
]

(new_expression
  constructor: [
    (identifier
      !part) @type
    (identifier
      (identifier_text) @type)
  ])

[
  (property
    name: [
      (identifier
        !part) @property
      (identifier
        (identifier_text) @property)
      (string
        (string_content) @property)
    ])
  (class_field
    name: [
      (identifier
        !part) @variable.member
      (identifier
        (identifier_text) @variable.member)
      (string
        (string_content) @variable.member)
    ])
  (pair_pattern
    name: [
      (identifier
        !part) @property
      (identifier
        (identifier_text) @property)
      (string
        (string_content) @property)
    ])
  (assignment_pair
    name: [
      (identifier
        !part) @property
      (identifier
        (identifier_text) @property)
      (string
        (string_content) @property)
    ])
  (member_expression
    [
      "."
      "?."
    ]
    property: [
      (identifier
        !part) @variable.member
      (identifier
        (identifier_text) @variable.member)
    ])
]

(method_definition
  name: [
    (identifier
      !part) @function.method
    (identifier
      (identifier_text) @function.method)
    (string
      (string_content) @function.method)
    (private_identifier
      !part) @function.method
    (private_identifier
      (identifier_text) @function.method)
  ])

[
  (call_expression
    function: [
      (identifier
        !part) @function.call
      (identifier
        (identifier_text) @function.call)
    ])
  (tagged_template
    tag: [
      (identifier
        !part) @function.call
      (identifier
        (identifier_text) @function.call)
    ])
]

[
  (call_expression
    function: (member_expression
      [
        "."
        "?."
      ]
      property: [
        (identifier
          !part) @function.method.call
        (identifier
          (identifier_text) @function.method.call)
        (private_identifier
          !part) @function.method.call
        (private_identifier
          (identifier_text) @function.method.call)
      ]))
  (tagged_template
    tag: (member_expression
      "."
      property: [
        (identifier
          !part) @function.method.call
        (identifier
          (identifier_text) @function.method.call)
        (private_identifier
          !part) @function.method.call
        (private_identifier
          (identifier_text) @function.method.call)
      ]))
]

(member_expression
  "["
  property: [
    (identifier
      !part) @variable
    (identifier
      (identifier_text) @variable)
  ]
  "]")

(regex_literal
  "/" @punctuation.delimiter)

(regex_source_character) @string.regexp

[
  (regex_flags)
  (regex_regular_expression_modifiers)
] @keyword.modifier

[
  (regex_atom
    "." @character.special)
  (regex_extended_atom
    "." @character.special)
]

(regex_group_name
  [
    "<"
    ">"
  ] @punctuation.bracket)

[
  "\\B"
  "<!"
] @operator

[
  (regex_assertion
    [
      "$"
      "\\b"
      "="
    ] @operator)
  (regex_quantifiable_assertion
    "=" @operator)
  (regex_quantifier_prefix
    [
      "+"
      "?"
    ] @operator)
  (regex_quantifier
    "?" @operator)
  (regex_atom
    "-" @operator)
  (regex_extended_atom
    "-" @operator)
  (regex_nonempty_class_ranges
    "-" @operator)
  (regex_nonempty_class_ranges_no_dash
    "-" @operator)
  (regex_class_set_range
    "-" @operator)
]

[
  (regex_atom
    ":" @punctuation.delimiter)
  (regex_extended_atom
    ":" @punctuation.delimiter)
  (regex_unicode_property_value_expression
    "=" @punctuation.delimiter)
]

[
  (regex_quantifier_prefix
    [
      "{"
      "}"
    ] @punctuation.bracket)
  (regex_invalid_braced_quantifier
    [
      "{"
      "}"
    ] @punctuation.bracket)
  (regex_character_class_escape
    [
      "{"
      "}"
    ] @punctuation.bracket)
  (regex_reg_exp_unicode_escape_sequence
    [
      "{"
      "}"
    ] @punctuation.bracket)
  (regex_class_string_disjunction
    [
      "{"
      "}"
    ] @punctuation.bracket)
]

[
  (regex_atom
    "?" @punctuation.special)
  (regex_extended_atom
    "?" @punctuation.special)
  (regex_assertion
    "?" @punctuation.special)
  (regex_quantifiable_assertion
    "?" @punctuation.special)
  (regex_group_specifier
    "?" @punctuation.special)
]

(regex_quantifier_prefix
  (regex_decimal_digits) @number)

(regex_invalid_braced_quantifier
  (regex_decimal_digits) @number)

(regex_decimal_escape
  "\\" @string.special.symbol
  group: (regex_decimal_digits) @string.special.symbol)

(regex_identifier_text) @label

[
  "\\u"
  "\\x"
  "\\c"
  "\\0"
  "\\-"
  "\\/"
  (regex_ascii_letter)
  (regex_control_escape)
  (regex_hex_digits)
  (regex_hex4_digits)
  (regex_octal_digits)
  (regex_source_character_identity_escape)
  (regex_class_control_letter)
  (regex_class_set_reserved_punctuator)
  (regex_syntax_character)
] @string.escape

(regex_legacy_octal_escape_sequence
  "\\" @string.escape)

(regex_class_escape
  "\\b" @string.escape)

(regex_class_set_character
  "\\b" @string.escape)

(regex_extended_atom
  "\\" @string.regexp)

(regex_class_atom_no_dash
  "\\" @string.regexp)

(regex_class_atom
  "-" @string.regexp)

[
  "\\q"
  "\\k"
] @punctuation.special

((regex_character_class_escape) @character.special
  (#any-of? @character.special "\\d" "\\D" "\\s" "\\S" "\\w" "\\W"))

[
  "\\p"
  "\\P"
  (regex_unicode_property_name)
  (regex_unicode_property_value)
  (regex_lone_unicode_property_name_or_value)
] @character.special

[
  "export"
  "as"
  "from"
  "with"
] @keyword.import

"default" @keyword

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
