import tokens from "./src/tokens.json" with { type: "json" };
import { identifierContinue, identifierStart } from "./unicode/identifiers.js";
import data from "./unicode/properties.json" with { type: "json" };

import { characterClass } from "./unicode/ranges.js";

const { reservedWords } = tokens;

// The word lexer stops before an escape even when it continues the same IdentifierName.
function boundedWord($, token) {
  return seq(token, $._word_boundary);
}

function separated(member) {
  return seq(member, repeat(seq(",", member)));
}

function commaList(member) {
  return seq(separated(member), optional(","));
}

function patternList(open, element, rest, close) {
  const beforeComma = open === "[" ? optional(element) : element;
  return seq(
    open,
    repeat(seq(beforeComma, ",")),
    optional(choice(element, rest)),
    close,
  );
}

function infix(left, operator, right) {
  return seq(
    field("left", left),
    field("operator", operator),
    field("right", right),
  );
}

function conditionalExpression($, consequence) {
  return seq(
    field("condition", $._short_circuit),
    "?",
    field("consequence", consequence),
    ":",
    field("alternative", $._assignment),
  );
}

function relationalOperation($, includeIn = true) {
  const wordRelation = (left, operator) =>
    seq(
      field("left", left),
      boundedWord($, field("operator", operator)),
      field("right", $._shift),
    );
  return choice(
    infix($._relational, choice("<", ">", "<=", ">="), $._shift),
    wordRelation(
      $._relational,
      includeIn ? choice("in", "instanceof") : "instanceof",
    ),
    ...(includeIn ? [wordRelation($.private_identifier, "in")] : []),
  );
}

function binaryLevels(operand, levels) {
  return choice(
    ...levels.map((ops, level) =>
      prec.left(
        level + 1,
        infix(operand, ops.length === 1 ? ops[0] : choice(...ops), operand),
      ),
    ),
  );
}
function access($, object, optionalChain) {
  const dot = optionalChain ? alias($._optional_chain_operator, "?.") : ".";
  return seq(
    field("object", object),
    choice(
      seq(
        dot,
        field("property", choice($._identifier_name, $.private_identifier)),
      ),
      seq(
        ...(optionalChain ? [alias($._optional_chain_operator, "?.")] : []),
        "[",
        field("property", $._expression),
        "]",
      ),
    ),
  );
}

function taggedTemplate($, tag) {
  return seq(
    field("tag", tag),
    field(
      "template",
      alias($._tagged_template_string, $.public_template_string),
    ),
  );
}

function call($, callee, optionalChain) {
  return seq(
    field("function", callee),
    ...(optionalChain ? [alias($._optional_chain_operator, "?.")] : []),
    field("arguments", $.arguments),
  );
}

const expressions = {
  _expression: ($) => choice($._assignment, $.sequence_expression),
  sequence_expression: ($) =>
    seq($._assignment, repeat1(seq(",", $._assignment))),
  _assignment: ($) =>
    choice($._short_circuit, $.conditional_expression, $.assignment_expression),
  assignment_expression: ($) =>
    choice(
      infix(
        $._assignable,
        choice(
          "=",
          "+=",
          "-=",
          "*=",
          "/=",
          "%=",
          "**=",
          "<<=",
          ">>=",
          ">>>=",
          "&=",
          "|=",
          "^=",
          "&&=",
          "||=",
          "??=",
        ),
        $._assignment,
      ),
      infix(
        choice($.assignment_array_pattern, $.assignment_object_pattern),
        "=",
        $._assignment,
      ),
    ),
  _assignable: ($) =>
    choice(
      $._binding_identifier,
      alias($._member_access, $.member_expression),
      alias($._access_after_call, $.member_expression),
      alias($._super_access, $.member_expression),
      alias($._parenthesized_target, $.public_parenthesized_expression),
    ),
  _parenthesized_target: ($) => seq("(", $._assignable, ")"),
  _assignment_target: ($) =>
    choice(
      $._assignable,
      $.assignment_array_pattern,
      $.assignment_object_pattern,
    ),
  _assignment_element: ($) =>
    choice($._assignment_target, $.assignment_default),
  assignment_default: ($) =>
    seq(
      field("left", $._assignment_target),
      "=",
      field("right", $._assignment),
    ),
  assignment_rest: ($) => seq("...", field("argument", $._assignment_target)),
  assignment_array_pattern: ($) =>
    patternList("[", $._assignment_element, $.assignment_rest, "]"),
  assignment_object_pattern: ($) =>
    patternList(
      "{",
      $._assignment_property,
      alias($._assignment_rest_property, $.public_assignment_rest),
      "}",
    ),
  _assignment_rest_property: ($) =>
    seq("...", field("argument", $._assignable)),
  _assignment_property: ($) =>
    choice(
      $._binding_identifier,
      $.shorthand_assignment_pattern,
      $.assignment_pair,
    ),
  assignment_pair: ($) =>
    seq(
      field("name", $._property_name),
      ":",
      field("value", $._assignment_element),
    ),
  conditional_expression: ($) => conditionalExpression($, $._assignment),
  _short_circuit: ($) =>
    choice($._logical_or, alias($._coalesce, $.binary_expression)),
  _coalesce: ($) =>
    infix(
      choice($._bitwise_or, alias($._coalesce, $.binary_expression)),
      "??",
      $._bitwise_or,
    ),
  _logical_or: ($) =>
    choice($._bitwise_or, alias($._boolean_operation, $.binary_expression)),
  _boolean_operation: ($) =>
    choice(
      prec.left(1, infix($._logical_or, "||", $._logical_or)),
      prec.left(2, infix($._logical_or, "&&", $._logical_or)),
    ),
  _bitwise_or: ($) =>
    choice($._relational, alias($._binary_operation, $.binary_expression)),
  _binary_operation: ($) =>
    binaryLevels($._bitwise_or, [
      ["|"],
      ["^"],
      ["&"],
      ["==", "!=", "===", "!=="],
    ]),
  _relational: ($) =>
    choice($._shift, alias($._relational_operation, $.binary_expression)),
  _relational_operation: ($) => relationalOperation($),
  _shift: ($) =>
    choice($._exponentiation, alias($._shift_operation, $.binary_expression)),
  _shift_operation: ($) =>
    binaryLevels($._shift, [
      ["<<", ">>", ">>>"],
      [alias($._plus, "+"), alias($._minus, "-")],
      ["*", "/", "%"],
    ]),
  _exponentiation: ($) =>
    choice($._unary, alias($._power, $.binary_expression)),
  _power: ($) => infix($._update, "**", $._exponentiation),
  _unary: ($) => choice($._update, $.unary_expression),
  unary_expression: ($) =>
    seq(
      field(
        "operator",
        choice(
          "delete",
          "void",
          "typeof",
          alias($._plus, "+"),
          alias($._minus, "-"),
          "~",
          "!",
        ),
      ),
      field("argument", $._unary),
    ),
  _update: ($) => choice($._left_hand_side, $.update_expression),
  update_expression: ($) =>
    choice(
      seq(
        field("operator", choice("++", "--")),
        field("argument", $._assignable),
      ),
      seq(
        field("argument", $._assignable),
        field(
          "operator",
          choice(
            alias($._postfix_increment, "++"),
            alias($._postfix_decrement, "--"),
          ),
        ),
      ),
    ),
  _new: ($) =>
    choice($._member, alias($._new_without_arguments, $.new_expression)),
  _new_without_arguments: ($) => seq("new", field("constructor", $._new)),
  _member: ($) =>
    choice(
      $._primary,
      $.meta_property,
      alias($._super_access, $.member_expression),
      alias($._tag_member, $.tagged_template),
      alias($._member_access, $.member_expression),
      alias($._new_with_arguments, $.new_expression),
    ),
  _member_access: ($) => access($, $._member, false),
  _new_with_arguments: ($) =>
    seq(
      "new",
      field("constructor", $._member),
      field("arguments", $.arguments),
    ),
  _call: ($) =>
    choice(
      $.import_call,
      alias($._super_call, $.call_expression),
      alias($._tag_call, $.tagged_template),
      alias($._invoke, $.call_expression),
      alias($._access_after_call, $.member_expression),
    ),
  meta_property: () =>
    choice(seq("new", ".", "target"), seq("import", ".", "meta")),
  _super_access: ($) =>
    seq(
      field("object", alias("super", $.super)),
      choice(
        seq(".", field("property", $._identifier_name)),
        seq("[", field("property", $._expression), "]"),
      ),
    ),
  _super_call: ($) => call($, alias("super", $.super), false),
  import_call: ($) =>
    seq(
      "import",
      "(",
      field("source", $._assignment),
      optional(
        seq(",", optional(seq(field("options", $._assignment), optional(",")))),
      ),
      ")",
    ),
  _invoke: ($) => call($, choice($._call, $._member), false),
  _access_after_call: ($) => access($, $._call, false),
  _optional_chain: ($) =>
    choice(
      alias($._optional_access, $.member_expression),
      alias($._optional_call, $.call_expression),
      alias($._continued_access, $.member_expression),
      alias($._continued_call, $.call_expression),
    ),
  _left_hand_side: ($) => choice($._new, $._call, $._optional_chain),
  _optional_base: ($) => choice($._member, $._call, $._optional_chain),
  _optional_access: ($) => access($, $._optional_base, true),
  _optional_call: ($) => call($, $._optional_base, true),
  _continued_access: ($) => access($, $._optional_chain, false),
  _continued_call: ($) => call($, $._optional_chain, false),
  _argument: ($) => choice($._assignment, $.spread_element),
  _argument_list: ($) => commaList($._argument),
  arguments: ($) => seq("(", optional($._argument_list), ")"),
  _primary: ($) =>
    choice(
      $._identifier,
      $._numeric_literal,
      $.boolean,
      $.null,
      $.string,
      $.regex_literal,
      $.template_string,
      $.this,
      $.array,
      $.object,
      $.parenthesized_expression,
    ),
  this: () => "this",
  _tag_member: ($) => taggedTemplate($, $._member),
  _tag_call: ($) => taggedTemplate($, $._call),
  template_string: ($) => template($, false),
  _tagged_template_string: ($) => template($, true),
  template_substitution: ($) =>
    seq("${", field("expression", $._expression), "}"),
  parenthesized_expression: ($) => seq("(", $._expression, ")"),
  _array_elements: ($) =>
    choice(
      repeat1(seq(optional($._argument), ",")),
      seq(repeat(seq(optional($._argument), ",")), $._argument),
    ),
  array: ($) => seq("[", optional($._array_elements), "]"),
  _object_member: ($) =>
    choice(
      $.property,
      $._identifier,
      $.spread_element,
      alias($._object_method, $.public_method_definition),
    ),
  _object_members: ($) => commaList($._object_member),
  object: ($) => seq("{", optional($._object_members), "}"),
  property: ($) =>
    seq(field("name", $._property_name), ":", field("value", $._assignment)),
  _property_name: ($) =>
    choice(
      $._identifier_name,
      $.string,
      $._numeric_literal,
      $.computed_property_name,
    ),
  computed_property_name: ($) => seq("[", $._assignment, "]"),
  spread_element: ($) => seq("...", field("argument", $._assignment)),
};

function template($, tagged) {
  return seq(
    "`",
    repeat(
      choice(
        alias($._template_chars, $.template_content),
        $._escape,
        ...(tagged
          ? [alias($._invalid_template_escape, $.invalid_escape_sequence)]
          : []),
        $.template_substitution,
      ),
    ),
    "`",
  );
}

const functionModes = [
  ["function", "ordinary"],
  ["generator", "generator"],
  ["async_function", "async"],
  ["async_generator", "async_generator"],
];

function blockBody($, mode) {
  return field(
    "body",
    alias($[`_${mode}__statement_block`], $.public_statement_block),
  );
}

function functionTail($, mode) {
  return [
    field(
      "parameters",
      alias($[`_${mode}__formal_parameters`], $.public_formal_parameters),
    ),
    blockBody($, mode),
  ];
}

function functionRules() {
  const rules = {};
  for (const [kind, mode] of functionModes) {
    for (const form of ["declaration", "expression"]) {
      rules[`${kind}_${form}`] = ($) =>
        seq(
          ...(mode.startsWith("async") && form === "declaration"
            ? [$._async_declaration_start]
            : []),
          ...(mode.startsWith("async")
            ? [alias($._async_modifier, "async")]
            : []),
          boundedWord($, "function"),
          ...(mode.includes("generator") ? ["*"] : []),
          form === "declaration"
            ? field("name", $._binding_identifier)
            : optional(field("name", $._binding_identifier)),
          ...functionTail($, mode),
        );
    }
  }
  return rules;
}

const functions = functionRules();

function declarators($, initialized = false) {
  const item = initialized
    ? alias($._initialized_declarator, $.public_variable_declarator)
    : $.variable_declarator;
  return separated(item);
}
function method($, name, kind, mode) {
  return seq(...kind, field("name", name), ...functionTail($, mode));
}

function arrowFunction($, mode, formalParameters) {
  return seq(
    ...(mode === "async" ? [alias($._async_modifier, "async")] : []),
    field("parameters", choice($._binding_identifier, formalParameters)),
    alias($._arrow, "=>"),
    choice(
      blockBody($, mode),
      seq($._concise_start, field("body", $[`_${mode}__assignment`])),
    ),
  );
}

function optionalOperandStatement($, keyword, name, operand) {
  return seq(
    keyword,
    optional(seq($._restricted_operand, field(name, operand))),
    $._semicolon,
  );
}

function statementRules(mode, asynchronous) {
  return {
    _item: ($) => choice($._statement, $._declaration),
    _statement: ($) =>
      choice(
        $.statement_block,
        $.variable_statement,
        $.expression_statement,
        $.empty_statement,
        $.if_statement,
        $.while_statement,
        $.do_statement,
        $.for_statement,
        $.for_in_statement,
        $.for_of_statement,
        $.continue_statement,
        $.break_statement,
        $.labelled_statement,
        $.throw_statement,
        $.try_statement,
        $.switch_statement,
        $.debugger_statement,
        ...(mode === "module" ? [] : [$.return_statement]),
      ),
    _declaration: ($) =>
      choice(
        $.lexical_declaration,
        $.class_declaration,
        ...functionModes.map(([name]) => $[`${name}_declaration`]),
      ),
    statement_block: ($) => seq("{", repeat($._item), "}"),
    empty_statement: () => ";",
    expression_statement: ($) =>
      seq(
        $._expression_start,
        field("expression", $._expression),
        $._semicolon,
      ),
    labelled_statement: ($) =>
      seq(
        $._expression_start,
        field("label", $._identifier),
        ":",
        field("body", $._statement),
      ),
    variable_statement: ($) =>
      seq(boundedWord($, "var"), declarators($), $._semicolon),
    lexical_declaration: ($) =>
      seq(
        choice(
          seq(boundedWord($, field("kind", "let")), declarators($)),
          seq(boundedWord($, field("kind", "const")), declarators($, true)),
        ),
        $._semicolon,
      ),
    variable_declarator: ($) =>
      choice(field("name", $._binding_identifier), $._initialized_declarator),
    _initialized_declarator: ($) =>
      seq(field("name", $._binding), $._initializer),
    _initializer: ($) => seq("=", field("value", $._assignment)),
    _binding: ($) =>
      choice($._binding_identifier, $.array_pattern, $.object_pattern),
    _binding_element: ($) => choice($._binding, $.assignment_pattern),
    assignment_pattern: ($) =>
      seq(field("left", $._binding), "=", field("right", $._assignment)),
    rest_pattern: ($) => seq("...", field("argument", $._binding)),
    array_pattern: ($) =>
      patternList("[", $._binding_element, $.rest_pattern, "]"),
    object_pattern: ($) =>
      patternList("{", $._binding_property, $.rest_property, "}"),
    _binding_property: ($) =>
      choice(
        $.pair_pattern,
        $._binding_identifier,
        $.shorthand_assignment_pattern,
      ),
    pair_pattern: ($) =>
      seq(
        field("name", $._property_name),
        ":",
        field("value", $._binding_element),
      ),
    shorthand_assignment_pattern: ($) =>
      seq(
        field("left", $._binding_identifier),
        "=",
        field("right", $._assignment),
      ),
    rest_property: ($) => seq("...", field("argument", $._binding_identifier)),
    formal_parameters: ($) =>
      patternList("(", $._binding_element, $.rest_pattern, ")"),
    ...functions,
    arrow_function: ($) =>
      choice(
        arrowFunction($, "ordinary", $.formal_parameters),
        // A parenthesized async head must also match Arguments in the enclosing context.
        arrowFunction(
          $,
          "async",
          alias(
            asynchronous
              ? $._async__formal_parameters
              : $._ordinary__formal_parameters,
            $.public_formal_parameters,
          ),
        ),
      ),
    if_statement: ($) =>
      prec.right(
        seq(
          "if",
          "(",
          field("condition", $._expression),
          ")",
          field("consequence", $._statement),
          optional(
            seq(boundedWord($, "else"), field("alternative", $._statement)),
          ),
        ),
      ),
    while_statement: ($) =>
      seq(
        "while",
        "(",
        field("condition", $._expression),
        ")",
        field("body", $._statement),
      ),
    do_statement: ($) =>
      seq(
        "do",
        field("body", $._statement),
        "while",
        "(",
        field("condition", $._expression),
        ")",
        choice(";", $._do_semicolon),
      ),
    for_statement: ($) =>
      seq(
        "for",
        "(",
        choice($._for_of_start, $._for_async_of_start),
        optional(
          field(
            "initializer",
            choice(
              $._no_in_expression,
              seq(
                boundedWord($, choice("var", "let")),
                separated($._for_declarator),
              ),
              seq(boundedWord($, "const"), separated($._for_initialized)),
            ),
          ),
        ),
        ";",
        optional(field("condition", $._expression)),
        ";",
        optional(field("update", $._expression)),
        ")",
        field("body", $._statement),
      ),
    _for_declarator: ($) =>
      choice(
        alias($._bare_binding, $.public_variable_declarator),
        $._for_initialized,
      ),
    _bare_binding: ($) => field("name", $._binding_identifier),
    _for_initialized: ($) =>
      alias($._for_initialized_declarator, $.public_variable_declarator),
    _for_initialized_declarator: ($) =>
      seq(field("name", $._binding), "=", field("value", $._no_in_assignment)),
    _iteration_target: ($) =>
      choice(
        $._assignment_target,
        seq(boundedWord($, choice("var", "let", "const")), $._binding),
      ),
    for_in_statement: ($) =>
      seq(
        "for",
        "(",
        choice($._for_of_start, $._for_async_of_start),
        field("left", $._iteration_target),
        boundedWord($, "in"),
        field("right", $._expression),
        ")",
        field("body", $._statement),
      ),
    for_of_statement: ($) =>
      seq(
        "for",
        choice(
          seq("(", $._for_of_start),
          ...(asynchronous ? [seq("await", "(")] : []),
        ),
        field("left", $._iteration_target),
        boundedWord($, "of"),
        field("right", $._assignment),
        ")",
        field("body", $._statement),
      ),
    break_statement: ($) =>
      optionalOperandStatement($, "break", "label", $._identifier),
    continue_statement: ($) =>
      optionalOperandStatement($, "continue", "label", $._identifier),
    return_statement: ($) =>
      optionalOperandStatement($, "return", "argument", $._expression),
    throw_statement: ($) =>
      seq(
        "throw",
        $._restricted_operand,
        field("argument", $._expression),
        $._semicolon,
      ),
    debugger_statement: ($) => seq("debugger", $._semicolon),
    switch_statement: ($) =>
      seq(
        "switch",
        "(",
        field("value", $._expression),
        ")",
        "{",
        repeat($.switch_case),
        optional(seq($.switch_default, repeat($.switch_case))),
        "}",
      ),
    switch_case: ($) =>
      seq(
        boundedWord($, "case"),
        field("value", $._expression),
        ":",
        repeat($._item),
      ),
    switch_default: ($) => seq("default", ":", repeat($._item)),
    try_statement: ($) =>
      seq(
        "try",
        field("body", $.statement_block),
        choice(
          seq(
            field("handler", $.catch_clause),
            optional(field("finalizer", $.finally_clause)),
          ),
          field("finalizer", $.finally_clause),
        ),
      ),
    catch_clause: ($) =>
      seq(
        "catch",
        optional(seq("(", field("parameter", $._binding), ")")),
        field("body", $.statement_block),
      ),
    finally_clause: ($) => seq("finally", field("body", $.statement_block)),
    class_declaration: ($) =>
      seq(
        boundedWord($, "class"),
        field("name", $._binding_identifier),
        $._class_tail,
      ),
    class_expression: ($) =>
      seq(
        boundedWord($, "class"),
        optional(field("name", $._binding_identifier)),
        $._class_tail,
      ),
    _class_tail: ($) =>
      seq(
        optional(
          seq(boundedWord($, "extends"), field("heritage", $._left_hand_side)),
        ),
        field("body", $.class_body),
      ),
    class_body: ($) =>
      seq(
        "{",
        repeat(
          choice(
            ";",
            $.method_definition,
            $.class_field,
            $.class_static_block,
            $.static_method,
          ),
        ),
        "}",
      ),
    class_static_block: ($) => seq("static", blockBody($, "module")),
    static_method: ($) => seq("static", $.method_definition),
    class_field: ($) =>
      seq(
        optional("static"),
        field("name", $._method_name),
        optional($._initializer),
        $._semicolon,
      ),
    _method_name: ($) => choice($._property_name, $.private_identifier),
    method_definition: ($) => methods($, $._method_name),
    _object_method: ($) => methods($, $._property_name),
  };
}

function methods($, name) {
  return choice(
    method($, name, [], "ordinary"),
    method($, name, ["*"], "generator"),
    method($, name, [alias($._async_modifier, "async")], "async"),
    method(
      $,
      name,
      [alias($._async_modifier, "async"), "*"],
      "async_generator",
    ),
    seq("get", field("name", name), "(", ")", blockBody($, "ordinary")),
    seq(
      "set",
      field("name", name),
      "(",
      field("parameter", $._ordinary__binding_element),
      ")",
      blockBody($, "ordinary"),
    ),
  );
}

const contextModes = [
  "module",
  "ordinary",
  "async",
  "generator",
  "async_generator",
];

const shared = new Set([
  ...Object.keys(functions),
  "this",
  "class_static_block",
  "empty_statement",
  "debugger_statement",
  "break_statement",
  "continue_statement",
  "rest_property",
]);
const containsStatement = new Set([
  "_item",
  "_statement",
  "statement_block",
  "labelled_statement",
  "if_statement",
  "while_statement",
  "do_statement",
  "for_statement",
  "for_in_statement",
  "for_of_statement",
  "try_statement",
  "catch_clause",
  "finally_clause",
  "switch_statement",
  "switch_case",
  "switch_default",
]);
function owner(mode, name) {
  if (shared.has(name)) return "common";
  return mode === "module" && !containsStatement.has(name) ? "async" : mode;
}

function local(mode, name) {
  mode = owner(mode, name);
  return `_${mode}__${name.startsWith("_") ? name.slice(1) : name}`;
}

function contextSymbols($, mode, definitions) {
  return new Proxy(
    {},
    {
      get(_, name) {
        if (typeof name !== "string") return undefined;
        if (name.startsWith("public_")) return $[name.slice(7)];
        if (!Object.hasOwn(definitions, name)) {
          const boundary = name.indexOf("__");
          return boundary > 0
            ? $[local(name.slice(1, boundary), name.slice(boundary + 2))]
            : $[name];
        }
        const symbol = $[local(mode, name)];
        return name.startsWith("_") ? symbol : alias(symbol, $[name]);
      },
    },
  );
}

function addNoInRules(rules) {
  const names = new Set([
    "_expression",
    "sequence_expression",
    "_assignment",
    "assignment_expression",
    "conditional_expression",
    "_short_circuit",
    "_coalesce",
    "_logical_or",
    "_boolean_operation",
    "_bitwise_or",
    "_binary_operation",
    "_relational",
    "_relational_operation",
    "arrow_function",
  ]);
  if (rules.yield_expression) names.add("yield_expression");
  for (const name of names) {
    rules[`_no_in_${name.replace(/^_/, "")}`] = ($) => {
      const noIn = new Proxy($, {
        get(_, key) {
          if (typeof key !== "string") return undefined;
          if (key === "_ordinary__assignment")
            return $._ordinary__no_in_assignment;
          if (key === "_async__assignment") return $._async__no_in_assignment;
          if (!names.has(key)) return $[key];
          const symbol = $[`_no_in_${key.replace(/^_/, "")}`];
          return key.startsWith("_")
            ? symbol
            : alias(symbol, $[`public_${key}`]);
        },
      });
      if (name === "_relational_operation")
        return relationalOperation(noIn, false);
      if (name === "conditional_expression")
        return conditionalExpression(noIn, $._assignment);
      return rules[name](noIn);
    };
  }
}

const contextRules = {};
for (const mode of contextModes) {
  const async = mode === "module" || mode.startsWith("async");
  const generator = mode.includes("generator");
  const coroutineExpressions = {};
  if (async) {
    coroutineExpressions.await_expression = ($) =>
      seq("await", field("argument", $._unary));
  }
  if (generator) {
    coroutineExpressions.yield_expression = ($) =>
      prec.right(
        seq(
          "yield",
          optional(
            seq(
              $._restricted_operand,
              optional("*"),
              field("argument", $._assignment),
            ),
          ),
        ),
      );
  }
  const rules = {
    ...expressions,
    ...statementRules(mode, async),
    _assignment: ($) =>
      choice(
        expressions._assignment($),
        $.arrow_function,
        ...(generator ? [$.yield_expression] : []),
      ),
    _unary: ($) =>
      choice(expressions._unary($), ...(async ? [$.await_expression] : [])),
    _primary: ($) =>
      choice(
        expressions._primary($),
        $.function_expression,
        $.generator_expression,
        $.async_function_expression,
        $.async_generator_expression,
        $.class_expression,
      ),
    ...coroutineExpressions,
  };
  addNoInRules(rules);
  for (const [name, build] of Object.entries(rules)) {
    const key = local(mode, name);
    if (!Object.hasOwn(contextRules, key))
      contextRules[key] = ($) => build(contextSymbols($, mode, rules));
  }
}

function contextConflicts($) {
  return ["ordinary", "async", "generator", "async_generator"].flatMap(
    (mode) => {
      const rule = (name) => $[`_${mode}__${name}`];
      return [
        [$._binding_identifier, rule("arrow_function")],
        [$._binding_identifier, rule("no_in_arrow_function")],
        [$._common__rest_property, $._identifier, rule("assignable")],
        [$._identifier, rule("assignable")],
        [$._identifier, rule("assignable"), rule("binding")],
        [$._identifier, rule("assignment_property")],
        [$._identifier, rule("assignment_property"), rule("binding_property")],
        [$._identifier, rule("binding")],
        [rule("array"), rule("array_pattern")],
        [
          rule("array"),
          rule("array_pattern"),
          rule("assignment_array_pattern"),
        ],
        [rule("array"), rule("assignment_array_pattern")],
        [
          rule("array_elements"),
          rule("array_pattern"),
          rule("assignment_array_pattern"),
        ],
        [rule("array_elements"), rule("assignment_array_pattern")],
        [rule("array_pattern"), rule("assignment_array_pattern")],
        [rule("assignable"), rule("binding")],
        [rule("assignable"), rule("call")],
        [rule("assignable"), rule("member")],
        [rule("assignment_expression"), rule("assignment_target")],
        [rule("assignment_object_pattern"), rule("object")],
        [
          rule("assignment_object_pattern"),
          rule("object"),
          rule("object_pattern"),
        ],
        [rule("assignment_object_pattern"), rule("object_pattern")],
        [rule("assignment_property"), rule("binding_property")],
        [rule("object"), rule("object_pattern")],
      ];
    },
  );
}

function exportSpecifier($, name) {
  return seq(
    field("name", name),
    optional(seq(boundedWord($, "as"), field("alias", $._export_name))),
  );
}

const modules = {
  import_declaration: ($) =>
    seq(
      "import",
      optional(seq(field("clause", $.import_clause), "from")),
      field("source", $.string),
      optional(field("attributes", $.import_attributes)),
      $._semicolon,
    ),
  import_clause: ($) =>
    choice(
      $._binding_identifier,
      $.namespace_import,
      $.named_imports,
      seq(
        $._binding_identifier,
        ",",
        choice($.namespace_import, $.named_imports),
      ),
    ),
  namespace_import: ($) =>
    seq("*", boundedWord($, "as"), field("alias", $._binding_identifier)),
  named_imports: ($) => seq("{", optional(commaList($.import_specifier)), "}"),
  import_specifier: ($) =>
    choice(
      field("name", $._binding_identifier),
      seq(
        field("name", $._export_name),
        boundedWord($, "as"),
        field("alias", $._binding_identifier),
      ),
    ),
  import_attributes: ($) =>
    seq("with", "{", optional(commaList($.import_attribute)), "}"),
  import_attribute: ($) =>
    seq(field("key", $._export_name), ":", field("value", $.string)),
  export_declaration: ($) =>
    seq(
      "export",
      choice(
        seq(
          field("clause", $.named_exports),
          optional($._from_clause),
          $._semicolon,
        ),
        seq(
          field(
            "clause",
            choice(
              $.namespace_export,
              alias($._indirect_exports, $.named_exports),
            ),
          ),
          $._from_clause,
          $._semicolon,
        ),
        field(
          "declaration",
          choice(
            $._async__declaration,
            alias($._async__variable_statement, $.variable_statement),
          ),
        ),
        seq(
          boundedWord($, "default"),
          choice(
            seq(
              $._default_declaration_start,
              field(
                "declaration",
                choice(
                  ...functionModes.map(([kind]) =>
                    alias(
                      $[`_common__${kind}_expression`],
                      $[`${kind}_declaration`],
                    ),
                  ),
                  alias($._async__class_expression, $.class_declaration),
                ),
              ),
            ),
            seq(
              $._default_expression_start,
              field("value", $._async__assignment),
              $._semicolon,
            ),
          ),
        ),
      ),
    ),
  _from_clause: ($) =>
    seq(
      "from",
      field("source", $.string),
      optional(field("attributes", $.import_attributes)),
    ),
  namespace_export: ($) =>
    seq(
      "*",
      optional(seq(boundedWord($, "as"), field("alias", $._export_name))),
    ),
  named_exports: ($) =>
    seq(
      "{",
      repeat(seq($.export_specifier, ",")),
      optional($.export_specifier),
      "}",
    ),
  export_specifier: ($) => exportSpecifier($, $._identifier),
  _indirect_exports: ($) =>
    seq(
      "{",
      repeat(seq($.export_specifier, ",")),
      alias($._indirect_specifier, $.export_specifier),
      repeat(
        seq(
          ",",
          choice(
            $.export_specifier,
            alias($._indirect_specifier, $.export_specifier),
          ),
        ),
      ),
      optional(","),
      "}",
    ),
  _indirect_specifier: ($) =>
    exportSpecifier($, choice($.string, $._reserved_name)),
  _export_name: ($) => choice($._identifier_name, $.string),
};

const word = new RegExp(
  `${characterClass(identifierStart)}${characterClass(identifierContinue)}*`,
  "u",
);

function digitRules(name, base = name) {
  const first = `_${name}_run`;
  const rest = `_${base}_run`;
  const digits = `${base}_digits`;
  const separated = `_separated_${name}`;
  return {
    [`_${name}_digits`]: ($) =>
      choice(alias($[first], $[digits]), alias($[separated], $[digits])),
    [separated]: ($) =>
      seq(
        field("group", alias($[first], $.digit_group)),
        repeat1(
          seq(
            alias($._numeric_separator, "_"),
            field("group", alias($[rest], $.digit_group)),
          ),
        ),
      ),
  };
}

function quoted($, quote, content) {
  return seq(
    quote,
    repeat(choice(alias(content, $.string_content), $._escape)),
    token.immediate(quote),
  );
}

const lexical = {
  identifier: () => word,
  _identifier: ($) =>
    choice(
      $._binding_identifier,
      alias("eval", $.identifier),
      alias("arguments", $.identifier),
      alias($._escaped_strict_name, $.identifier),
    ),
  _numeric_literal: ($) => choice($.number, $.bigint),
  number: ($) =>
    choice(
      seq($._decimal_integer, $._decimal_integer_end),
      boundedWord(
        $,
        choice(
          $._radix_integer,
          seq($._decimal_integer, $.exponent_part),
          seq($._decimal_fraction, optional($.exponent_part)),
        ),
      ),
    ),
  bigint: ($) =>
    boundedWord(
      $,
      seq(choice($._decimal_integer, $._radix_integer), token.immediate("n")),
    ),
  _decimal_integer: ($) =>
    choice(alias("0", $.decimal_digits), $._nonzero_digits),
  _decimal_fraction: ($) =>
    choice(
      seq(
        $._decimal_integer,
        token.immediate("."),
        optional($._decimal_digits),
      ),
      seq(".", $._decimal_digits),
    ),
  exponent_part: ($) =>
    seq(
      choice(alias($._exponent_lower, "e"), alias($._exponent_upper, "E")),
      optional(choice(token.immediate("+"), token.immediate("-"))),
      $._decimal_digits,
    ),
  _nonzero_run: () => /[1-9][0-9]*/,
  ...digitRules("nonzero", "decimal"),
  ...digitRules("decimal"),
  ...digitRules("hex"),
  ...digitRules("octal"),
  ...digitRules("binary"),
  _radix_integer: ($) =>
    choice(
      seq(choice("0x", "0X"), $._hex_digits),
      seq(choice("0o", "0O"), $._octal_digits),
      seq(choice("0b", "0B"), $._binary_digits),
    ),
  _escape: ($) =>
    choice(alias($._simple_escape, $.escape_sequence), $.escape_sequence),
  escape_sequence: ($) =>
    seq(
      alias($._string_unicode_start, "\\u"),
      choice(
        field("value", $.hex4_digits),
        seq(
          token.immediate("{"),
          field("value", $.code_point),
          token.immediate("}"),
        ),
      ),
    ),
  boolean: () => choice("true", "false"),
  null: () => "null",
  string: ($) =>
    choice(quoted($, '"', $._double_string), quoted($, "'", $._single_string)),
};

const regexpExternals = ($) => [
  $._decimal_start,
  $._octal_zero,
  $._octal_nonzero,
  $._octal_zero_two,
  $._octal_four_two,
  $._octal_zero_three,
  $._identity_source,
  $._null_zero,
  $._hex_start,
  $._unicode_fixed_start,
  $._unicode_pair_start,
  $._unicode_lead_start,
  $._unicode_trail_start,
  $._unicode_non_surrogate_start,
  $._unicode_code_point_start,
  $._control_start,
  $._class_control_start,
  $._named_reference_start,
  $._literal_backslash,
  $._class_literal_backslash,
  $._literal_open_brace,
  $._quantifier_open,
  $._class_set_raw_character,
  $._class_intersection,
  $._class_subtraction,
  $._class_negation,
  $._unicode_pair_separator,
];

function alternation(member) {
  return choice(
    member,
    seq(optional(member), repeat1(seq("|", optional(member)))),
  );
}

function classRange(start, end) {
  return seq(field("start", start), "-", field("end", end));
}

function bracedQuantifier($) {
  return seq(
    alias($._quantifier_open, "{"),
    choice(
      field("count", $.decimal_digits),
      seq(
        field("minimum", $.decimal_digits),
        ",",
        optional(field("maximum", $.decimal_digits)),
      ),
    ),
    "}",
  );
}

function unicodeEscape($) {
  return choice(
    seq(
      alias($._unicode_pair_start, "u"),
      $.hex_lead_surrogate,
      alias($._unicode_pair_separator, "\\u"),
      $.hex_trail_surrogate,
    ),
    seq(alias($._unicode_lead_start, "u"), $.hex_lead_surrogate),
    seq(alias($._unicode_trail_start, "u"), $.hex_trail_surrogate),
    seq(alias($._unicode_non_surrogate_start, "u"), $.hex_non_surrogate),
    seq(alias($._unicode_code_point_start, "u"), "{", $.code_point, "}"),
  );
}

function lookaround($, operators) {
  return seq("(", "?", operators, optional(field("body", $.disjunction)), ")");
}

function classRangesRules(unicode) {
  return {
    nonempty_class_ranges: ($) =>
      choice(
        seq(repeat1($._class_range), optional($._class_tail)),
        $._class_tail,
      ),
    _class_range: ($) => classRange($.class_atom, $.class_atom),
    _class_tail: ($) =>
      seq($.class_atom, optional($.nonempty_class_ranges_no_dash)),
    nonempty_class_ranges_no_dash: ($) =>
      seq(
        repeat($.class_atom_no_dash),
        choice(
          $.class_atom,
          seq(
            classRange($.class_atom_no_dash, $.class_atom),
            optional($.nonempty_class_ranges),
          ),
        ),
      ),
    class_atom: ($) => choice("-", $.class_atom_no_dash),
    class_atom_no_dash: ($) =>
      choice(
        alias(new RustRegex(String.raw`[^\\\]-]`), $.public_source_character),
        alias($._rx_nul, $.public_source_character),
        seq("\\", $.class_escape),
        ...(!unicode ? [alias($._class_literal_backslash, "\\")] : []),
      ),
    class_escape: ($) =>
      choice(
        "b",
        $.character_class_escape,
        $.character_escape,
        ...(unicode
          ? ["-"]
          : [seq(alias($._class_control_start, "c"), $.class_control_letter)]),
      ),
    ...(!unicode
      ? { class_control_letter: ($) => choice($.decimal_digit, "_") }
      : {}),
  };
}

function classSetRules() {
  return {
    class_set_expression: ($) =>
      choice($.class_union, $.class_intersection, $.class_subtraction),
    class_union: ($) => repeat1(choice($.class_set_range, $.class_set_operand)),
    class_intersection: ($) =>
      seq(
        $.class_set_operand,
        repeat1(seq(alias($._class_intersection, "&&"), $.class_set_operand)),
      ),
    class_subtraction: ($) =>
      seq(
        $.class_set_operand,
        repeat1(seq(alias($._class_subtraction, "--"), $.class_set_operand)),
      ),
    class_set_range: ($) =>
      classRange($.class_set_character, $.class_set_character),
    class_set_operand: ($) =>
      choice($.nested_class, $.class_string_disjunction, $.class_set_character),
    nested_class: ($) =>
      choice(
        seq(
          "[",
          optional(alias($._class_negation, "^")),
          optional($.class_set_expression),
          "]",
        ),
        seq("\\", $.character_class_escape),
      ),
    class_string_disjunction: ($) =>
      seq("\\q", "{", optional($.class_string_disjunction_contents), "}"),
    class_string_disjunction_contents: ($) =>
      alternation($.non_empty_class_string),
    non_empty_class_string: ($) => repeat1($.class_set_character),
    class_set_character: ($) =>
      choice(
        alias($._class_set_raw_character, $.public_source_character),
        seq("\\", $.character_escape),
        seq("\\", $.class_set_reserved_punctuator),
        "\\b",
      ),
    class_set_reserved_punctuator: () => /[&\-!#%,:;<=>@`~]/,
  };
}

function definitions(mode) {
  const unicode = mode !== "ordinary";
  const sets = mode === "v";
  const atomName = unicode ? "atom" : "extended_atom";
  const patternCharacterName = unicode
    ? "pattern_character"
    : "extended_pattern_character";
  const identifierCharacters = (characters) =>
    new RustRegex(
      unicode ? characters : String.raw`[${characters}&&[\u{0}-\u{ffff}]]`,
    );
  const identifierChar = ($, character) =>
    choice(
      character,
      ...(!unicode ? [$.unicode_surrogate_pair] : []),
      seq(
        "\\",
        unicode
          ? $.reg_exp_unicode_escape_sequence
          : alias(
              $._identifier_unicode_escape_sequence,
              $.public_reg_exp_unicode_escape_sequence,
            ),
      ),
    );
  return {
    disjunction: ($) => alternation($.alternative),
    alternative: ($) => (unicode ? $._alternative : repeat1($.term)),
    ...(unicode
      ? {
          _alternative: ($) => choice($.term, seq($._alternative, $.term)),
        }
      : {}),
    term: ($) =>
      choice(
        $.assertion,
        prec.right(
          seq(
            field("operand", $[atomName]),
            optional(field("quantifier", $.quantifier)),
          ),
        ),
        ...(!unicode
          ? [
              prec(
                1,
                seq(
                  field("operand", $.quantifiable_assertion),
                  field("quantifier", $.quantifier),
                ),
              ),
            ]
          : []),
      ),
    assertion: ($) =>
      choice(
        "^",
        "$",
        "\\b",
        "\\B",
        unicode ? lookaround($, choice("=", "!")) : $.quantifiable_assertion,
        lookaround($, choice("<=", "<!")),
      ),
    ...(!unicode
      ? { quantifiable_assertion: ($) => lookaround($, choice("=", "!")) }
      : {}),
    [atomName]: ($) =>
      choice(
        $[patternCharacterName],
        ".",
        seq("\\", $.atom_escape),
        $.character_class,
        seq(
          "(",
          optional($.group_specifier),
          optional(field("body", $.disjunction)),
          ")",
        ),
        seq(
          "(",
          "?",
          optional(field("enable", $.regular_expression_modifiers)),
          optional(
            seq(
              "-",
              optional(field("disable", $.regular_expression_modifiers)),
            ),
          ),
          ":",
          optional(field("body", $.disjunction)),
          ")",
        ),
        ...(!unicode ? [alias($._literal_backslash, "\\")] : []),
      ),
    [patternCharacterName]: ($) =>
      choice(
        alias(
          new RustRegex(
            unicode
              ? String.raw`[^/\r\n\u2028\u2029$()*+.?\[\]^{|}\\]`
              : String.raw`[^/\r\n\u2028\u2029$()*+.?\[^{|\\]`,
          ),
          $.public_source_character,
        ),
        alias($._rx_nul, $.public_source_character),
        ...(!unicode
          ? [alias($._literal_open_brace, $.public_source_character)]
          : []),
      ),
    group_specifier: ($) => seq("?", $.group_name),
    group_name: ($) => seq("<", field("name", $.reg_exp_identifier_name), ">"),
    reg_exp_identifier_name: ($) =>
      seq($.reg_exp_identifier_start, repeat($.reg_exp_identifier_part)),
    reg_exp_identifier_start: ($) => identifierChar($, $.identifier_start_char),
    reg_exp_identifier_part: ($) => identifierChar($, $.identifier_part_char),
    identifier_start_char: ($) => choice($.unicode_id_start, "$", "_"),
    identifier_part_char: ($) => choice($.unicode_id_continue, "$"),
    unicode_id_start: () =>
      identifierCharacters(characterClass(data.properties.ID_Start)),
    unicode_id_continue: () =>
      identifierCharacters(characterClass(data.properties.ID_Continue)),
    ...(!unicode
      ? { unicode_surrogate_pair: () => /[\u{10000}-\u{10ffff}]/u }
      : {}),
    regular_expression_modifiers: ($) => repeat1($.regular_expression_modifier),
    regular_expression_modifier: () => /[ims]/,
    quantifier: ($) => seq($.quantifier_prefix, optional("?")),
    quantifier_prefix: ($) => choice("*", "+", "?", bracedQuantifier($)),
    decimal_digits: ($) => repeat1($.decimal_digit),
    decimal_digit: () => token(prec(1, /[0-9]/)),
    atom_escape: ($) =>
      choice(
        $.decimal_escape,
        $.character_class_escape,
        $.character_escape,
        seq(alias($._named_reference_start, "k"), $.group_name),
      ),
    decimal_escape: ($) =>
      seq(
        alias($._decimal_start, $.public_non_zero_digit),
        optional($.decimal_digits),
      ),
    character_escape: ($) =>
      choice(
        $.control_escape,
        seq(alias($._control_start, "c"), $.ascii_letter),
        alias($._null_zero, "0"),
        $.hex_escape_sequence,
        $.reg_exp_unicode_escape_sequence,
        $.identity_escape,
        ...(!unicode ? [$.legacy_octal_escape_sequence] : []),
      ),
    control_escape: () => /[fnrtv]/,
    ascii_letter: () => /[A-Za-z]/,
    hex_escape_sequence: ($) =>
      seq(alias($._hex_start, "x"), $.hex_digit, $.hex_digit),
    reg_exp_unicode_escape_sequence: ($) =>
      unicode
        ? unicodeEscape($)
        : seq(alias($._unicode_fixed_start, "u"), $.hex4_digits),
    ...(!unicode ? { _identifier_unicode_escape_sequence: unicodeEscape } : {}),
    hex_lead_surrogate: ($) => $.hex4_digits,
    hex_trail_surrogate: ($) => $.hex4_digits,
    hex_non_surrogate: ($) => $.hex4_digits,
    hex4_digits: ($) => seq($.hex_digit, $.hex_digit, $.hex_digit, $.hex_digit),
    code_point: ($) => $.hex_digits,
    hex_digits: ($) => repeat1($.hex_digit),
    hex_digit: () => /[0-9A-Fa-f]/,
    identity_escape: ($) =>
      unicode
        ? choice($.syntax_character, "/")
        : $.source_character_identity_escape,
    ...(unicode
      ? { syntax_character: () => token(choice(..."^$\\.*+?()[]{}|")) }
      : {}),
    ...(!unicode
      ? {
          source_character_identity_escape: ($) =>
            alias($._identity_source, $.public_source_character),
          legacy_octal_escape_sequence: ($) =>
            choice(
              alias($._octal_zero, "0"),
              $.non_zero_octal_digit,
              seq(
                alias($._octal_zero_two, $.public_zero_to_three),
                $.octal_digit,
              ),
              seq(
                alias($._octal_four_two, $.public_four_to_seven),
                $.octal_digit,
              ),
              seq(
                alias($._octal_zero_three, $.public_zero_to_three),
                $.octal_digit,
                $.octal_digit,
              ),
            ),
          non_zero_octal_digit: ($) =>
            alias($._octal_nonzero, $.public_octal_digit),
          octal_digit: () => /[0-7]/,
        }
      : {}),
    character_class_escape: ($) =>
      unicode
        ? choice(
            /[dDsSwW]/,
            seq(
              choice("p", "P"),
              "{",
              $.unicode_property_value_expression,
              "}",
            ),
          )
        : /[dDsSwW]/,
    ...(unicode
      ? {
          unicode_property_value_expression: ($) =>
            choice(
              seq($.unicode_property_name, "=", $.unicode_property_value),
              $.lone_unicode_property_name_or_value,
            ),
          unicode_property_name: ($) => $.unicode_property_name_characters,
          unicode_property_name_characters: ($) =>
            repeat1($.unicode_property_name_character),
          unicode_property_name_character: ($) => choice($.ascii_letter, "_"),
          unicode_property_value: ($) => $.unicode_property_value_characters,
          lone_unicode_property_name_or_value: ($) =>
            $.unicode_property_value_characters,
          unicode_property_value_characters: ($) =>
            repeat1($.unicode_property_value_character),
          unicode_property_value_character: ($) =>
            choice($.unicode_property_name_character, $.decimal_digit),
        }
      : {}),
    character_class: ($) =>
      seq(
        "[",
        optional(sets ? alias($._class_negation, "^") : "^"),
        optional(sets ? $.class_set_expression : $.nonempty_class_ranges),
        "]",
      ),
    ...(sets ? classSetRules() : classRangesRules(unicode)),
  };
}

const regexpModes = ["ordinary", "u", "v"];

function localName(mode, name) {
  return `_rx_${mode}_${name}`;
}

function symbols($, mode, rules) {
  return new Proxy(
    {},
    {
      get(_, name) {
        if (typeof name !== "string") return undefined;
        if (name.startsWith("public_")) return $[`regex_${name.slice(7)}`];
        if (!Object.hasOwn(rules, name)) return $[name];
        const local = $[localName(mode, name)];
        return name.startsWith("_") ? local : alias(local, $[`regex_${name}`]);
      },
    },
  );
}

function regexpConflicts($) {
  return regexpModes.flatMap((mode) => [
    ...(mode === "ordinary"
      ? []
      : [
          [
            $[localName(mode, "unicode_property_name")],
            $[localName(mode, "unicode_property_value_character")],
          ],
        ]),
    ...(mode === "v"
      ? []
      : [[$[localName(mode, "nonempty_class_ranges_no_dash")]]]),
  ]);
}

const regexpRules = {
  regex_literal: ($) =>
    choice(
      ...regexpModes.map((mode) =>
        seq(
          alias($[`_rx_open_${mode}`], "/"),
          field(
            "pattern",
            alias($[localName(mode, "disjunction")], $.regex_pattern),
          ),
          choice(
            alias($._rx_close, "/"),
            seq(
              alias($._rx_close_with_flags, "/"),
              field("flags", $.regex_flags),
            ),
          ),
        ),
      ),
    ),
  regex_flags: () => token.immediate(/[dgimsuvy]+/),
};
for (const mode of regexpModes) {
  const rules = definitions(mode);
  for (const [name, build] of Object.entries(rules)) {
    regexpRules[localName(mode, name)] = ($) => build(symbols($, mode, rules));
  }
}

export default grammar({
  name: "javascript",
  word: ($) => $.identifier,
  reserved: {
    global: () => reservedWords,
    binding: () => [...reservedWords, "eval", "arguments"],
  },
  extras: ($) => [$._whitespace, $.comment, $._end_line_break],
  conflicts: ($) => [...regexpConflicts($), ...contextConflicts($)],
  externals: ($) => [
    $._module_start,
    $.hashbang_comment,
    $._escaped_identifier,
    $._escaped_reserved_identifier,
    $._simple_escape,
    $._optional_chain_operator,
    $._rx_nul,
    $._single_string,
    $._double_string,
    $._whitespace,
    $.comment,
    $._template_chars,
    $._invalid_template_escape,
    $._rx_open_ordinary,
    $._rx_open_u,
    $._rx_open_v,
    $._rx_close,
    $._rx_close_with_flags,
    $._asi,
    $._restricted_operand,
    $._end_line_break,
    $._expression_start,
    $._concise_start,
    $._async_declaration_start,
    $._postfix_increment,
    $._postfix_decrement,
    $._arrow,
    $._async_modifier,
    $._do_semicolon,
    $.private_identifier,
    $._default_expression_start,
    $._default_declaration_start,
    $._escaped_strict_name,
    $._for_of_start,
    $._for_async_of_start,
    $._word_boundary,
    $._decimal_integer_end,
    $._numeric_separator,
    $._exponent_lower,
    $._exponent_upper,
    $._decimal_run,
    $._hex_run,
    $._octal_run,
    $._binary_run,
    $._string_unicode_start,
    $.hex4_digits,
    $.code_point,
    $._plus,
    $._minus,
    $._error_sentinel,
    ...regexpExternals($),
    "(",
    "=",
    ",",
    "with",
    "from",
    "[",
    "{",
    "*",
    "/",
    "instanceof",
  ],
  rules: {
    module: ($) =>
      seq(
        choice($._module_start, $.hashbang_comment),
        repeat(
          choice($.export_declaration, $.import_declaration, $._module__item),
        ),
      ),
    ...modules,
    _identifier_name: ($) => choice($._identifier, $._reserved_name),
    _reserved_name: ($) =>
      choice(
        alias($._escaped_reserved_identifier, $.identifier),
        ...reservedWords.map((word) => alias(word, $.identifier)),
      ),
    _semicolon: ($) => choice(";", $._asi),
    _binding_identifier: ($) =>
      choice(
        reserved("binding", $.identifier),
        alias($._async_modifier, $.identifier),
        alias($._escaped_identifier, $.identifier),
        ...["as", "from", "get", "meta", "of", "set", "target"].map((name) =>
          alias(name, $.identifier),
        ),
      ),
    ...contextRules,
    ...lexical,
    ...regexpRules,
  },
});
