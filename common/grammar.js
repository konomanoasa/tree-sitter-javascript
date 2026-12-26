import {
  regexIdentifierContinue,
  regexIdentifierStart,
} from "../unicode/characters.js";
import tokens from "./tokens.json" with { type: "json" };

const reservedWords = [
  ...tokens.reservedWords,
  ...tokens.strictWords,
  "await",
  "yield",
].sort();

// Lower immediate token precedence to preserve names, numbers and braces during recovery.
function immediate(content) {
  return token.immediate(prec(-1, content));
}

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
    ...(includeIn ? [wordRelation($._private_name, "in")] : []),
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

function access($, object) {
  return seq(
    field("object", object),
    choice($._dot_property, $._computed_member_property),
  );
}

function taggedTemplate($, tag) {
  return seq(field("tag", tag), field("template", $.tagged_template_string));
}

function call($, callee, optionalChain) {
  return seq(
    field("function", callee),
    ...(optionalChain ? [alias($._optional_chain_operator, "?.")] : []),
    field("arguments", $.arguments),
  );
}

function assignmentExpression($, script) {
  const operators = [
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
  ];
  return choice(
    infix(
      $._assignable,
      choice(...operators, "&&=", "||=", "??="),
      $._assignment,
    ),
    infix(
      choice($.assignment_array_pattern, $.assignment_object_pattern),
      "=",
      $._assignment,
    ),
    ...(script
      ? [
          seq(
            field("left", $._call_target),
            field("operator", choice(...operators)),
            $._non_strict,
            field("right", $._assignment),
          ),
        ]
      : []),
  );
}

function updateExpression($, script) {
  const postfix = field(
    "operator",
    choice(
      alias($._postfix_increment, "++"),
      alias($._postfix_decrement, "--"),
    ),
  );
  const argument = field("argument", $._assignable);
  return choice(
    seq(
      field("operator", choice("++", "--")),
      script
        ? choice(
            argument,
            seq(
              $._non_strict,
              field("argument", choice($._assignable, $._call_target)),
            ),
          )
        : argument,
    ),
    seq(argument, postfix),
    ...(script
      ? // Recovery can silently insert one _non_strict.
        [
          seq(
            field("argument", $._call_target),
            postfix,
            $._non_strict,
            $._non_strict,
          ),
        ]
      : []),
  );
}

const publicNames = {
  access_after_call: "member_expression",
  annex_for_declarator: "variable_declarator",
  assignment_rest_property: "assignment_rest",
  async_invoke: "call_expression",
  bare_binding: "variable_declarator",
  binary_operation: "binary_expression",
  boolean_operation: "binary_expression",
  coalesce: "binary_expression",
  continued_access: "member_expression",
  continued_call: "call_expression",
  escaped_await: "identifier",
  escaped_identifier: "identifier",
  escaped_sloppy: "identifier",
  for_initialized_declarator: "variable_declarator",
  function_body: "statement_block",
  initialized_declarator: "variable_declarator",
  inner_empty_statement: "empty_statement",
  invoke: "call_expression",
  labelled_function: "labelled_statement",
  member_access: "member_expression",
  new_with_arguments: "new_expression",
  new_without_arguments: "new_expression",
  object_method: "method_definition",
  optional_access: "member_expression",
  optional_call: "call_expression",
  parenthesized_call_target: "parenthesized_expression",
  parenthesized_target: "parenthesized_expression",
  power: "binary_expression",
  relational_operation: "binary_expression",
  shift_operation: "binary_expression",
  super_access: "member_expression",
  super_call: "call_expression",
  tag_call: "tagged_template",
  tag_member: "tagged_template",
  tagged_template_string: "template_string",
};

function withPublicNames(rules) {
  const symbols = ($) =>
    new Proxy($, {
      get(_, property) {
        const name = String(property);
        const plain = name.replace(/^no_in_/, "");
        const base = publicNames[plain] ?? plain;
        return base === name ? $[name] : alias($[name], $[base]);
      },
    });
  return Object.fromEntries(
    Object.entries(rules).map(([name, build]) => [
      name,
      ($) => build(symbols($)),
    ]),
  );
}

// Two _unmatchable tokens prevent recovery from completing a state-sharing alternative.
const expressions = {
  _expression: ($) => choice($._assignment, $.sequence_expression),
  sequence_expression: ($) =>
    seq($._assignment, repeat1(seq(",", $._assignment))),
  _assignment: ($) => choice($._assignment_without_yield, $.yield_expression),
  _assignment_without_yield: ($) =>
    choice(
      $._short_circuit,
      $.conditional_expression,
      $.assignment_expression,
      $.arrow_function,
    ),
  assignment_expression: ($) => assignmentExpression($),
  _assignable: ($) =>
    choice(
      $._binding_identifier,
      $.member_access,
      $.access_after_call,
      $.super_access,
      $.parenthesized_target,
    ),
  parenthesized_target: ($) => seq("(", $._assignable, ")"),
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
    patternList("{", $._assignment_property, $.assignment_rest_property, "}"),
  assignment_rest_property: ($) => seq("...", field("argument", $._assignable)),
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
  conditional_expression: ($) =>
    seq(
      field("condition", $._short_circuit),
      $._conditional_consequence,
      field("alternative", $._assignment),
    ),
  _conditional_consequence: ($) =>
    seq("?", field("consequence", $._assignment), ":"),
  _short_circuit: ($) => choice($._logical_or, $.coalesce),
  coalesce: ($) =>
    choice(
      infix(choice($._bitwise_or, $.coalesce), "??", $._bitwise_or),
      seq(infix($.boolean_operation, "??", $._unmatchable), $._unmatchable),
    ),
  _logical_or: ($) => choice($._bitwise_or, $.boolean_operation),
  boolean_operation: ($) =>
    choice(
      prec.left(1, infix($._logical_or, "||", $._logical_or)),
      prec.left(2, infix($._logical_or, "&&", $._logical_or)),
      seq(
        infix($.coalesce, choice("||", "&&"), $._unmatchable),
        $._unmatchable,
      ),
    ),
  _bitwise_or: ($) => choice($._relational, $.binary_operation),
  binary_operation: ($) =>
    binaryLevels($._bitwise_or, [
      ["|"],
      ["^"],
      ["&"],
      ["==", "!=", "===", "!=="],
    ]),
  _relational: ($) => choice($._shift, $.relational_operation),
  relational_operation: ($) => relationalOperation($),
  _shift: ($) => choice($._exponentiation, $.shift_operation),
  shift_operation: ($) =>
    binaryLevels($._shift, [
      ["<<", ">>", ">>>"],
      [alias($._plus, "+"), alias($._minus, "-")],
      ["*", "/", "%"],
    ]),
  _exponentiation: ($) => choice($._unary, $.power),
  power: ($) => infix($._update, "**", $._exponentiation),
  _unary: ($) => choice($._update, $.unary_expression, $.await_expression),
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
  await_expression: ($) =>
    seq(alias($._await, "await"), field("argument", $._unary)),
  _update: ($) => choice($._left_hand_side, $.update_expression),
  update_expression: ($) => updateExpression($),
  _new: ($) => choice($._member, $.new_without_arguments),
  new_without_arguments: ($) => seq("new", field("constructor", $._new)),
  _member: ($) =>
    choice(
      $._primary,
      $.meta_property,
      $.super_access,
      $.tag_member,
      $.member_access,
      $.new_with_arguments,
    ),
  member_access: ($) => access($, $._member),
  _open_computed_member: ($) => seq("[", field("property", $._expression)),
  _computed_member_property: ($) => seq($._open_computed_member, "]"),
  new_with_arguments: ($) =>
    seq(
      "new",
      field("constructor", $._member),
      field("arguments", $.arguments),
    ),
  _call: ($) =>
    choice(
      $.import_call,
      $.super_call,
      $.tag_call,
      $.invoke,
      $.async_invoke,
      $.access_after_call,
    ),
  meta_property: () =>
    choice(seq("new", ".", "target"), seq("import", ".", "meta")),
  super_access: ($) =>
    seq(
      field("object", alias("super", $.super)),
      choice($._super_dot_property, $._computed_member_property),
    ),
  super_call: ($) => call($, alias("super", $.super), false),
  import_call: ($) => seq($._open_import_call, ")"),
  _open_import_call: ($) =>
    seq(
      "import",
      "(",
      field("source", $._assignment),
      optional(
        seq(",", optional(seq(field("options", $._assignment), optional(",")))),
      ),
    ),
  invoke: ($) => call($, choice($._call, $._member), false),
  access_after_call: ($) => access($, $._call),
  _optional_chain: ($) =>
    choice(
      $.optional_access,
      $.optional_call,
      $.continued_access,
      $.continued_call,
    ),
  _left_hand_side: ($) => choice($._new, $._call, $._optional_chain),
  _optional_base: ($) => choice($._member, $._call, $._optional_chain),
  optional_access: ($) =>
    choice(
      seq(
        field("object", $._optional_base),
        alias($._optional_chain_operator, "?."),
        choice(
          field("property", $._member_property_identifier),
          $._computed_member_property,
        ),
      ),
      seq(
        field("object", $.new_without_arguments),
        alias($._optional_chain_operator, "?."),
        field("property", $._unmatchable),
        $._unmatchable,
      ),
    ),
  optional_call: ($) => call($, $._optional_base, true),
  continued_access: ($) => access($, $._optional_chain),
  continued_call: ($) => call($, $._optional_chain, false),
  _argument: ($) => choice($._assignment, $.spread_element),
  // Isolate empty calls so recovery cannot absorb later tokens as arguments.
  _open_arguments: () => "(",
  arguments: ($) =>
    choice(seq($._open_arguments, ")"), seq("(", commaList($._argument), ")")),
  _primary: ($) =>
    choice(
      $._binding_identifier,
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
      ...functionKinds.map((kind) => $[`${kind}_expression`]),
      $.class_expression,
    ),
  this: () => "this",
  tag_member: ($) => taggedTemplate($, $._member),
  tag_call: ($) => taggedTemplate($, $._call),
  template_string: ($) => template($, false),
  tagged_template_string: ($) => template($, true),
  template_substitution: ($) =>
    seq("$", token.immediate("{"), field("expression", $._expression), "}"),
  parenthesized_expression: ($) => seq("(", $._expression, ")"),
  _open_array: ($) =>
    seq("[", repeat(seq(optional($._argument), ",")), optional($._argument)),
  array: ($) => seq($._open_array, "]"),
  _object_member: ($) =>
    choice(
      $.property,
      $._binding_identifier,
      $.spread_element,
      $.object_method,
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
  _initializer: ($) => seq("=", field("value", $._assignment)),
  yield_expression: ($) =>
    prec.right(
      seq(
        alias($._yield, "yield"),
        optional(
          seq(
            $._restricted_operand,
            optional("*"),
            field("argument", $._assignment),
          ),
        ),
      ),
    ),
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

const functionKinds = [
  "function",
  "async_function",
  "generator",
  "async_generator",
];
const arrowScopes = ["arrow", "async_arrow", "concise", "async_concise"];
const scopes = [...functionKinds, "module", ...arrowScopes];

function contexts(script) {
  return [...functionKinds, "module", ...(script ? ["script"] : [])];
}

function scopeTokens($, script) {
  return [
    ...contexts(script).flatMap((context) =>
      scopes.map((scope) => $[`_${context}_to_${scope}`]),
    ),
    ...contexts(script).map((context) => $[`_restore_${context}`]),
  ];
}

function scopeRules(script, name, scope, contents) {
  const from = (context) => `${name}_from_${context}`;
  const rules = {};
  for (const context of contexts(script))
    rules[from(context)] = ($) => {
      const start = $[`_${context}_to_${scope}`];
      return seq(
        arrowScopes.includes(scope) ? alias(start, "=>") : start,
        choice(
          contents($),
          ...(scope.startsWith("async_") && arrowScopes.includes(scope)
            ? []
            : [seq($._arrow_saved, contents($), $._arrow_restored)]),
        ),
      );
    };
  rules[name] = ($) =>
    choice(
      ...contexts(script).map((context) =>
        prec(-1, seq($[from(context)], $[`_leave_${context}`])),
      ),
    );
  return rules;
}

function functionRules(script) {
  const body = ($) =>
    field("body", script ? $.function_body : $.statement_block);
  const scope = (name, kind, contents) =>
    scopeRules(script, name, kind, contents);
  const rules = {
    _function: ($) => seq(field("parameters", $.formal_parameters), body($)),
    _named_function: ($) =>
      seq(optional(field("name", $._binding_identifier)), $._function),
    ...scope("_getter", "function", ($) => seq("(", ")", body($))),
    ...scope("_setter", "function", ($) =>
      seq("(", field("parameter", $._binding_element), ")", body($)),
    ),
    ...scope("_static_block", "module", ($) =>
      field("body", $.statement_block),
    ),
    ...scope("_arrow_block", "arrow", body),
    ...scope("_async_arrow_block", "async_arrow", body),
    _concise_body: ($) =>
      seq(
        field("body", $._assignment_without_yield),
        choice($._end, $._closer),
      ),
    _closer: ($) =>
      seq(choice(")", "]", "}", ",", ":", ";"), $._unmatchable, $._unmatchable),
    ...scope("_arrow_expression", "concise", ($) => $._concise_body),
    ...scope(
      "_async_arrow_expression",
      "async_concise",
      ($) => $._concise_body,
    ),
    _arrow_parameters: ($) =>
      field("parameters", choice($._binding_identifier, $.formal_parameters)),
    _async_arrow_tail: ($) =>
      seq(
        $._arrow_parameters,
        choice($._async_arrow_block, $._async_arrow_expression),
      ),
    arrow_function: ($) =>
      choice(
        seq($._arrow_parameters, choice($._arrow_block, $._arrow_expression)),
        seq(alias($._async_list_word, "async"), $._async_arrow_tail),
        seq(
          alias($._async_inner_list_word, "async"),
          $._async_arrow_tail,
          $._arrow_restored,
        ),
      ),
    async_invoke: ($) =>
      choice(
        seq(
          field("function", alias($._async_list_word, $.identifier)),
          field("arguments", $.arguments),
          choice($._async_list_end, $._closer),
        ),
        seq(
          field("function", alias($._async_inner_list_word, $.identifier)),
          field("arguments", $.arguments),
        ),
      ),
  };
  for (const context of contexts(script))
    rules[`_leave_${context}`] = ($) =>
      choice(
        $[`_restore_${context}`],
        $._closer,
        // The alias keeps the next member name out of node-types.json.
        seq(alias($.identifier, ";"), $._unmatchable, $._unmatchable),
      );
  for (const kind of functionKinds) {
    const asynchronous = kind.startsWith("async");
    const head = ($) => [
      ...(asynchronous ? [alias($._async_modifier, "async")] : []),
      boundedWord($, "function"),
      ...(kind.endsWith("generator") ? ["*"] : []),
    ];
    Object.assign(rules, {
      ...scope(`_${kind}_scope`, kind, ($) => $._function),
      ...scope(`_named_${kind}_scope`, kind, ($) => $._named_function),
      [`${kind}_declaration`]: ($) =>
        seq(
          ...(asynchronous ? [$._async_declaration_start] : []),
          ...head($),
          field("name", $._binding_identifier),
          // A required token after the brace prevents missing-brace recovery at EOF.
          choice(
            $[`_${kind}_scope`],
            $[`_${kind}_scope_from_${script ? "script" : "module"}`],
          ),
        ),
      [`${kind}_expression`]: ($) => seq(...head($), $[`_named_${kind}_scope`]),
    });
  }
  return rules;
}

function strictCode($, start, contents) {
  return choice(contents, seq(start, contents, optional($._strict_end)));
}

function methods($, name) {
  const property = field("name", name);
  const asynchronous = alias($._async_modifier, "async");
  return choice(
    seq(property, $._function_scope),
    seq("*", property, $._generator_scope),
    seq(asynchronous, property, $._async_function_scope),
    seq(asynchronous, "*", property, $._async_generator_scope),
    seq("get", property, $._getter),
    seq("set", property, $._setter),
  );
}

function classRules(script) {
  const definition = ($, name) => {
    const contents = seq(name, $._class_tail);
    return seq(
      boundedWord($, "class"),
      script ? strictCode($, $._strict_class, contents) : contents,
    );
  };
  return {
    class_declaration: ($) =>
      definition($, field("name", $._binding_identifier)),
    class_expression: ($) =>
      definition($, optional(field("name", $._binding_identifier))),
    _class_tail: ($) =>
      seq(optional($._class_heritage), field("body", $.class_body)),
    _class_heritage: ($) =>
      seq(boundedWord($, "extends"), field("heritage", $._left_hand_side)),
    class_body: ($) => seq($._open_class_body, "}"),
    _open_class_body: ($) =>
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
      ),
    class_static_block: ($) => seq("static", $._static_block),
    static_method: ($) => seq("static", $.method_definition),
    class_field: ($) =>
      seq(
        optional("static"),
        field("name", $._method_name),
        optional($._initializer),
        $._semicolon,
      ),
    _method_name: ($) => choice($._property_name, $._private_name),
    method_definition: ($) => methods($, $._method_name),
    object_method: ($) => methods($, $._property_name),
  };
}

function declarators($, initialized = false) {
  return separated(
    initialized ? $.initialized_declarator : $.variable_declarator,
  );
}

function initializedBinding($) {
  return seq(field("name", $._binding), $._initializer);
}

function jumpStatement($, keyword) {
  return seq(
    keyword,
    optional(seq($._restricted_operand, field("label", $._binding_identifier))),
    $._semicolon,
  );
}

function statementRules(script) {
  const annexFunction = ($, name) =>
    seq($._annex_function_start, field(name, $.function_declaration));
  const ifClause = ($, name) =>
    choice(
      field(name, $._statement),
      ...(script ? [annexFunction($, name)] : []),
    );
  const labelled = ($, body) =>
    seq($._expression_start, field("label", $._binding_identifier), ":", body);
  function iterationHead($, operator) {
    const keyword = boundedWord($, operator);
    const target =
      script && operator === "in"
        ? choice(
            $._iteration_target,
            seq(boundedWord($, "var"), $.annex_for_declarator),
          )
        : $._iteration_target;
    const head = [field("left", target), keyword];
    return script
      ? [
          choice(
            seq(...head),
            seq(field("left", $._call_target), keyword, $._non_strict),
          ),
        ]
      : head;
  }
  const forStart = ($) =>
    choice(
      $._for_of_start,
      $._for_async_of_start,
      ...(script ? [$._for_let_start] : []),
    );
  return {
    _item: ($) =>
      choice(
        $._nonempty_statement,
        $._declaration,
        ...(script ? [$.labelled_function] : []),
      ),
    _inner_item: ($) =>
      choice($._item, $.return_statement, $.inner_empty_statement),
    inner_empty_statement: () => ";",
    _statement: ($) =>
      choice($._nonempty_statement, $.return_statement, $.empty_statement),
    _nonempty_statement: ($) =>
      choice(
        $.statement_block,
        $.variable_statement,
        $.expression_statement,
        $.if_statement,
        ...(script ? [$.with_statement] : []),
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
      ),
    _declaration: ($) =>
      choice(
        $.lexical_declaration,
        $.class_declaration,
        ...functionKinds.map((kind) => $[`${kind}_declaration`]),
      ),
    statement_block: ($) => seq("{", $._block_tail),
    _block_tail: ($) => seq(repeat($._inner_item), "}"),
    empty_statement: () => ";",
    expression_statement: ($) =>
      seq(
        $._expression_start,
        field("expression", $._expression),
        $._semicolon,
      ),
    labelled_statement: ($) => labelled($, field("body", $._statement)),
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
      choice(field("name", $._binding_identifier), initializedBinding($)),
    initialized_declarator: initializedBinding,
    ...(script
      ? {
          function_body: ($) =>
            seq("{", strictCode($, $._strict_body, $._block_tail)),
          labelled_function: ($) =>
            labelled(
              $,
              choice(
                annexFunction($, "body"),
                field("body", $.labelled_function),
              ),
            ),
          annex_for_declarator: ($) =>
            seq(
              field("name", $._binding_identifier),
              alias($._annex_initializer, "="),
              field("value", $._no_in_assignment),
            ),
          with_statement: ($) =>
            seq(
              alias($._with_statement_keyword, "with"),
              "(",
              field("object", $._expression),
              ")",
              field("body", $._statement),
            ),
        }
      : {}),
    _condition: ($) => seq("(", field("condition", $._expression), ")"),
    if_statement: ($) =>
      prec.right(
        seq(
          "if",
          $._condition,
          ifClause($, "consequence"),
          optional(seq(boundedWord($, "else"), ifClause($, "alternative"))),
        ),
      ),
    while_statement: ($) =>
      seq("while", $._condition, field("body", $._statement)),
    do_statement: ($) =>
      seq(
        "do",
        field("body", $._statement),
        "while",
        $._condition,
        choice(";", $._do_semicolon),
      ),
    for_statement: ($) =>
      seq("for", $._for_clauses, field("body", $._statement)),
    _for_clauses: ($) =>
      seq(
        "(",
        forStart($),
        optional(
          field(
            "initializer",
            choice(
              $._no_in_expression,
              seq(
                boundedWord($, choice("var", "let")),
                separated($._for_declarator),
              ),
              seq(
                boundedWord($, "const"),
                separated($.for_initialized_declarator),
              ),
            ),
          ),
        ),
        ";",
        optional(field("condition", $._expression)),
        ";",
        optional(field("update", $._expression)),
        ")",
      ),
    _for_declarator: ($) =>
      choice(
        $.bare_binding,
        $.for_initialized_declarator,
        ...(script ? [$.annex_for_declarator] : []),
      ),
    bare_binding: ($) => field("name", $._binding_identifier),
    for_initialized_declarator: ($) =>
      seq(field("name", $._binding), "=", field("value", $._no_in_assignment)),
    _iteration_target: ($) =>
      choice(
        $._assignment_target,
        seq(boundedWord($, choice("var", "let", "const")), $._binding),
      ),
    for_in_statement: ($) =>
      seq("for", $._for_in_head, field("body", $._statement)),
    _for_in_head: ($) =>
      seq(
        "(",
        forStart($),
        ...iterationHead($, "in"),
        field("right", $._expression),
        ")",
      ),
    for_of_statement: ($) =>
      seq("for", $._for_of_head, field("body", $._statement)),
    _for_of_head: ($) =>
      seq(
        choice(
          seq("(", $._for_of_start),
          seq(
            alias($._await, "await"),
            "(",
            ...(script ? [choice($._for_of_start, $._for_async_of_start)] : []),
          ),
        ),
        ...iterationHead($, "of"),
        field("right", $._assignment),
        ")",
      ),
    break_statement: ($) => jumpStatement($, "break"),
    continue_statement: ($) => jumpStatement($, "continue"),
    _misplaced_return: ($) =>
      seq(choice($._return, "return"), $._unmatchable, $._unmatchable),
    return_statement: ($) =>
      seq(
        choice(alias($._return, "return"), $._misplaced_return),
        optional(seq($._restricted_operand, field("argument", $._expression))),
        $._semicolon,
      ),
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
        repeat($._inner_item),
      ),
    switch_default: ($) => seq("default", ":", repeat($._inner_item)),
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
  };
}

const parameterRules = {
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
};

function withoutIn(rules) {
  const names = new Set([
    "_expression",
    "sequence_expression",
    "_assignment",
    "_assignment_without_yield",
    "assignment_expression",
    "conditional_expression",
    "_short_circuit",
    "coalesce",
    "_logical_or",
    "boolean_operation",
    "_bitwise_or",
    "binary_operation",
    "_relational",
    "relational_operation",
    "arrow_function",
    ...Object.keys(rules).filter((name) =>
      /^_(async_)?arrow_(expression|tail)/.test(name),
    ),
    "_concise_body",
    "yield_expression",
  ]);
  const noInName = (name) =>
    name.startsWith("_") ? `_no_in${name}` : `no_in_${name}`;
  const symbols = ($) =>
    new Proxy($, {
      get(_, property) {
        const name = String(property);
        return $[names.has(name) ? noInName(name) : name];
      },
    });
  return Object.fromEntries(
    Object.keys(rules)
      .filter((name) => names.has(name))
      .map((name) => [
        noInName(name),
        name === "relational_operation"
          ? ($) => relationalOperation(symbols($), false)
          : ($) => rules[name](symbols($)),
      ]),
  );
}

const sloppyExpressions = {
  assignment_expression: ($) => assignmentExpression($, true),
  update_expression: ($) => updateExpression($, true),
  _call_target: ($) =>
    choice($.invoke, $.async_invoke, $.parenthesized_call_target),
  parenthesized_call_target: ($) => seq("(", $._call_target, ")"),
  meta_property: () => seq("new", ".", "target"),
};

function javascriptRules(script) {
  const rules = {
    ...expressions,
    ...(script ? sloppyExpressions : {}),
    ...parameterRules,
    ...functionRules(script),
    ...classRules(script),
    ...statementRules(script),
  };
  return withPublicNames({ ...rules, ...withoutIn(rules) });
}

function javascriptConflicts($, script) {
  return [
    [$._open_arguments, $.formal_parameters],
    [$._member, $._binding],
    [$.rest_property, $._member, $._assignable],
    [$._member, $._assignable],
    [$._member, $._assignable, $._binding],
    [$._object_member, $._assignment_property],
    [$._object_member, $._assignment_property, $._binding_property],
    [$._open_array, $.array_pattern, $.assignment_array_pattern],
    [$._open_array, $.assignment_array_pattern],
    [$.array_pattern, $.assignment_array_pattern],
    [$._assignable, $._binding],
    [$._assignable, $._unary],
    ...(script ? [[$._call_target, $._unary]] : []),
    [$._assignable, $._member],
    [$.assignment_expression, $._assignment_target],
    [$.assignment_object_pattern, $.object],
    [$.assignment_object_pattern, $.object, $.object_pattern],
    [$.assignment_object_pattern, $.object_pattern],
    [$._assignment_property, $._binding_property],
    [$.object, $.object_pattern],
  ];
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
              alias($.indirect_exports, $.named_exports),
            ),
          ),
          $._from_clause,
          $._semicolon,
        ),
        field("declaration", choice($._declaration, $.variable_statement)),
        seq(
          boundedWord($, "default"),
          choice(
            seq(
              $._default_declaration_start,
              field(
                "declaration",
                choice(
                  ...functionKinds.map((kind) =>
                    alias($[`${kind}_expression`], $[`${kind}_declaration`]),
                  ),
                  alias($.class_expression, $.class_declaration),
                ),
              ),
            ),
            seq(
              $._default_expression_start,
              field("value", $._assignment_without_yield),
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
  export_specifier: ($) => exportSpecifier($, $._binding_identifier),
  indirect_exports: ($) =>
    seq(
      "{",
      repeat(seq($.export_specifier, ",")),
      alias($.indirect_specifier, $.export_specifier),
      repeat(
        seq(
          ",",
          choice(
            $.export_specifier,
            alias($.indirect_specifier, $.export_specifier),
          ),
        ),
      ),
      optional(","),
      "}",
    ),
  indirect_specifier: ($) =>
    exportSpecifier($, choice($.string, $._reserved_name)),
  _export_name: ($) => choice($._identifier_name, $.string),
};

const identifierStart = `[$_${regexIdentifierStart}]`;
const identifierPart = `[$${regexIdentifierContinue}]`;
const word = new RustRegex(`${identifierStart}${identifierPart}*`);

function digitRules(name, base = name) {
  const first = `_${name}_run`;
  const digits = `${base}_digits`;
  const separated = `separated_${name}`;
  const next = `_next_${base}_group`;
  return {
    [`_${name}_digits`]: ($) =>
      choice(alias($[first], $[digits]), alias($[separated], $[digits])),
    [separated]: ($) =>
      seq(field("group", alias($[first], $.digit_group)), repeat1($[next])),
    [next]: ($) =>
      seq(
        alias($._numeric_separator, "_"),
        field("group", alias($[`_${base}_run`], $.digit_group)),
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

function unicodeEscapeValue($) {
  return choice(
    field("value", $.hex4_digits),
    seq(token.immediate("{"), field("value", $.code_point), immediate("}")),
  );
}

const lexical = {
  _numeric_literal: ($) => choice($.number, $.bigint),
  number: ($) =>
    choice(
      seq($._decimal_integer, $._decimal_integer_end),
      boundedWord(
        $,
        choice(
          $._radix_integer,
          seq($._decimal_integer, $._decimal_suffix),
          seq(".", $._decimal_digits, optional($.exponent_part)),
        ),
      ),
    ),
  bigint: ($) =>
    boundedWord(
      $,
      seq(choice($._decimal_integer, $._radix_integer), immediate("n")),
    ),
  _decimal_integer: ($) =>
    choice(alias("0", $.decimal_digits), $._nonzero_digits),
  _decimal_suffix: ($) =>
    choice(
      $.exponent_part,
      seq(
        token.immediate("."),
        optional($._decimal_digits),
        optional($.exponent_part),
      ),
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
  hex2_digits: () => immediate(/[0-9a-fA-F]{2}/),
  escape_sequence: ($) =>
    choice(
      seq(alias($._string_hex_start, "\\x"), field("value", $.hex2_digits)),
      seq(alias($._string_unicode_start, "\\u"), unicodeEscapeValue($)),
    ),
  boolean: () => choice("true", "false"),
  null: () => "null",
  string: ($) =>
    choice(quoted($, '"', $._double_string), quoted($, "'", $._single_string)),
};

const regexpExternals = ($) => [
  $._decimal_start,
  $._octal_start,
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
  return seq(field("start", start), field("operator", "-"), field("end", end));
}

function regexpCharacters($, excluded) {
  const range = (characters) =>
    new RustRegex(`[${characters}&&[^${excluded}]]`);
  return [
    token(
      choice(
        range(String.raw`\x01-\u{d7ff}`),
        range(String.raw`\u{e000}-\u{ffff}`),
      ),
    ),
    $._rx_source_character,
  ].map((character) => alias(character, $.public_source_character));
}

function bracedQuantifier($) {
  return seq(
    field("opening", alias($._quantifier_open, "{")),
    choice(
      field("count", $.decimal_digits),
      seq(
        field("minimum", $.decimal_digits),
        ",",
        optional(field("maximum", $.decimal_digits)),
      ),
    ),
    field("closing", "}"),
  );
}

function unicodeEscape($) {
  return choice(
    seq(
      alias($._unicode_pair_start, "\\u"),
      field("digits", $.hex_lead_surrogate),
      alias($._unicode_pair_separator, "\\u"),
      field("digits", $.hex_trail_surrogate),
    ),
    seq(
      alias($._unicode_lead_start, "\\u"),
      field("digits", $.hex_lead_surrogate),
    ),
    seq(
      alias($._unicode_trail_start, "\\u"),
      field("digits", $.hex_trail_surrogate),
    ),
    seq(
      alias($._unicode_non_surrogate_start, "\\u"),
      field("digits", $.hex_non_surrogate),
    ),
    seq(
      alias($._unicode_code_point_start, "\\u"),
      field("opening", "{"),
      field("digits", $.code_point),
      field("closing", "}"),
    ),
  );
}

function lookaround($, operators) {
  return seq(
    field("opening", "("),
    "?",
    operators,
    optional(field("body", $.disjunction)),
    field("closing", ")"),
  );
}

function classRangesRules(unicode) {
  const member = ($, atom) =>
    unicode ? choice($[atom], $[`set_${atom}`]) : $[atom];
  return {
    nonempty_class_ranges: ($) =>
      choice(
        seq(repeat1($._class_range), optional($._class_tail)),
        $._class_tail,
      ),
    _class_range: ($) => classRange($.class_atom, $.class_atom),
    _class_tail: ($) =>
      seq(member($, "class_atom"), optional($.nonempty_class_ranges_no_dash)),
    nonempty_class_ranges_no_dash: ($) =>
      seq(
        repeat(member($, "class_atom_no_dash")),
        choice(
          member($, "class_atom"),
          seq(
            classRange($.class_atom_no_dash, $.class_atom),
            optional($.nonempty_class_ranges),
          ),
        ),
      ),
    class_atom: ($) => choice("-", $.class_atom_no_dash),
    class_atom_no_dash: ($) =>
      choice(
        ...regexpCharacters($, String.raw`\r\n\u2028\u2029\\\]-`),
        $.class_escape,
        ...(!unicode ? [alias($._class_literal_backslash, "\\")] : []),
      ),
    class_escape: ($) =>
      choice(
        "\\b",
        $.character_escape,
        ...(unicode
          ? ["\\-"]
          : [
              $.character_class_escape,
              seq(alias($._class_control_start, "\\c"), $.class_control_letter),
            ]),
      ),
    ...(unicode
      ? {
          set_class_atom: ($) => $.set_class_atom_no_dash,
          set_class_atom_no_dash: ($) => $.set_class_escape,
          set_class_escape: ($) => $.character_class_escape,
        }
      : { class_control_letter: () => /[0-9_]/ }),
  };
}

function classSetRules() {
  return {
    class_set_expression: ($) =>
      choice($.class_union, $.class_intersection, $.class_subtraction),
    class_union: ($) => repeat1(choice($.class_set_range, $.class_set_operand)),
    class_intersection: ($) =>
      seq(field("left", $.class_set_operand), repeat1($._intersected_operand)),
    _intersected_operand: ($) =>
      seq(
        alias($._class_intersection, "&&"),
        field("right", $.class_set_operand),
      ),
    class_subtraction: ($) =>
      seq(field("left", $.class_set_operand), repeat1($._subtracted_operand)),
    _subtracted_operand: ($) =>
      seq(
        alias($._class_subtraction, "--"),
        field("right", $.class_set_operand),
      ),
    class_set_range: ($) =>
      classRange($.class_set_character, $.class_set_character),
    class_set_operand: ($) =>
      choice($.nested_class, $.class_string_disjunction, $.class_set_character),
    nested_class: ($) =>
      choice(
        seq(
          field("opening", "["),
          optional(alias($._class_negation, "^")),
          optional($.class_set_expression),
          field("closing", "]"),
        ),
        $.character_class_escape,
      ),
    class_string_disjunction: ($) =>
      seq(
        "\\q",
        field("opening", "{"),
        optional($.class_string_disjunction_contents),
        field("closing", "}"),
      ),
    class_string_disjunction_contents: ($) =>
      alternation($.non_empty_class_string),
    non_empty_class_string: ($) => repeat1($.class_set_character),
    class_set_character: ($) =>
      choice(
        alias($._class_set_raw_character, $.public_source_character),
        $.character_escape,
        $.class_set_reserved_punctuator,
        "\\b",
      ),
    class_set_reserved_punctuator: () => /\\[&\-!#%,:;<=>@`~]/,
  };
}

const regexpNumericRules = {
  quantifier: ($) => seq($.quantifier_prefix, optional(field("modifier", "?"))),
  quantifier_prefix: ($) =>
    choice(field("operator", choice("*", "+", "?")), bracedQuantifier($)),
  decimal_digits: () => /[0-9]+/,
  decimal_escape: ($) =>
    seq(alias($._decimal_start, "\\"), field("group", $.decimal_digits)),
  hex_escape_sequence: ($) =>
    seq(
      alias($._hex_start, "\\x"),
      field("digits", alias(/[0-9A-Fa-f]{2}/, $.public_hex_digits)),
    ),
};

function regexpUnicodeEscapeRules(unicode) {
  return {
    reg_exp_unicode_escape_sequence: ($) =>
      unicode
        ? unicodeEscape($)
        : seq(
            alias($._unicode_fixed_start, "\\u"),
            field("digits", $.hex4_digits),
          ),
    hex_lead_surrogate: ($) => $.hex4_digits,
    hex_trail_surrogate: ($) => $.hex4_digits,
    hex_non_surrogate: ($) => $.hex4_digits,
    hex4_digits: () => /[0-9A-Fa-f]{4}/,
    code_point: ($) => $.hex_digits,
    hex_digits: () => /[0-9A-Fa-f]+/,
    ...(unicode
      ? {
          unicode_property_value_expression: ($) => {
            const value = (node) =>
              choice(
                alias($._property_word, node),
                alias($._property_with_digits, node),
              );
            return choice(
              seq(
                field(
                  "name",
                  alias($._property_word, $.public_unicode_property_name),
                ),
                "=",
                value($.public_unicode_property_value),
              ),
              value($.public_lone_unicode_property_name_or_value),
            );
          },
          _property_word: () => /[A-Za-z_]+/,
          _property_with_digits: () => /[A-Za-z_]*[0-9][A-Za-z_0-9]*/,
        }
      : {}),
  };
}

const ordinaryRegexpEscapes = regexpUnicodeEscapeRules(false);
const unicodeRegexpEscapes = regexpUnicodeEscapeRules(true);

function definitions(mode) {
  const unicode = mode !== "ordinary";
  const sets = mode === "v";
  const atomName = unicode ? "atom" : "extended_atom";
  const patternCharacterName = unicode
    ? "pattern_character"
    : "extended_pattern_character";
  return {
    pattern: ($) => field("body", $.disjunction),
    disjunction: ($) => alternation($.alternative),
    alternative: ($) => repeat1($.term),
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
        $.atom_escape,
        $.character_class,
        seq(
          field("opening", "("),
          optional($.group_specifier),
          optional(field("body", $.disjunction)),
          field("closing", ")"),
        ),
        seq(
          field("opening", "("),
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
          field("closing", ")"),
        ),
        ...(!unicode
          ? [alias($._literal_backslash, "\\"), $.invalid_braced_quantifier]
          : []),
      ),
    ...(!unicode ? { invalid_braced_quantifier: bracedQuantifier } : {}),
    [patternCharacterName]: ($) =>
      choice(
        ...regexpCharacters(
          $,
          unicode
            ? String.raw`/\r\n\u2028\u2029$()*+.?\[\]^{|}\\`
            : String.raw`/\r\n\u2028\u2029$()*+.?\[^{|\\`,
        ),
        ...(!unicode
          ? [alias($._literal_open_brace, $.public_source_character)]
          : []),
      ),
    group_specifier: ($) => seq("?", $.group_name),
    group_name: ($) =>
      seq(
        field("opening", "<"),
        field("name", $.reg_exp_identifier_name),
        field("closing", ">"),
      ),
    reg_exp_identifier_name: ($) => {
      const start = alias($._rx_name_start, $.public_identifier_text);
      return choice(
        start,
        seq(
          optional(start),
          repeat1(
            seq(
              unicode
                ? $.reg_exp_unicode_escape_sequence
                : $.identifier_unicode_escape_sequence,
              optional(alias($._rx_name_part, $.public_identifier_text)),
            ),
          ),
        ),
      );
    },
    regular_expression_modifiers: () => /[ims]+/,
    ...regexpNumericRules,
    ...(unicode ? unicodeRegexpEscapes : ordinaryRegexpEscapes),
    atom_escape: ($) =>
      choice(
        $.decimal_escape,
        $.character_class_escape,
        $.character_escape,
        seq(alias($._named_reference_start, "\\k"), $.group_name),
      ),
    character_escape: ($) =>
      choice(
        $.control_escape,
        seq(alias($._control_start, "\\c"), $.ascii_letter),
        alias($._null_zero, "\\0"),
        $.hex_escape_sequence,
        $.reg_exp_unicode_escape_sequence,
        $.identity_escape,
        ...(!unicode ? [$.legacy_octal_escape_sequence] : []),
      ),
    control_escape: () => /\\[fnrtv]/,
    ascii_letter: () => /[A-Za-z]/,
    ...(!unicode ? { identifier_unicode_escape_sequence: unicodeEscape } : {}),
    identity_escape: ($) =>
      unicode
        ? choice($.syntax_character, "\\/")
        : $.source_character_identity_escape,
    ...(unicode
      ? {
          syntax_character: () =>
            token(seq("\\", choice(..."^$\\.*+?()[]{}|"))),
        }
      : {}),
    ...(!unicode
      ? {
          source_character_identity_escape: ($) =>
            choice($._identity_source, /\\[89]/),
          legacy_octal_escape_sequence: ($) =>
            seq(alias($._octal_start, "\\"), field("digits", $.octal_digits)),
          octal_digits: () => /[0-3][0-7]{0,2}|[4-7][0-7]?/,
        }
      : {}),
    character_class_escape: ($) =>
      unicode
        ? choice(
            /\\[dDsSwW]/,
            seq(
              choice("\\p", "\\P"),
              field("opening", "{"),
              $.unicode_property_value_expression,
              field("closing", "}"),
            ),
          )
        : /\\[dDsSwW]/,
    character_class: ($) =>
      seq(
        field("opening", "["),
        optional(sets ? alias($._class_negation, "^") : "^"),
        optional(sets ? $.class_set_expression : $.nonempty_class_ranges),
        field("closing", "]"),
      ),
    ...(sets ? classSetRules() : classRangesRules(unicode)),
  };
}

const regexpModes = ["ordinary", "u", "v"];
const regexpNames = {
  identifier_unicode_escape_sequence: "reg_exp_unicode_escape_sequence",
  set_class_atom: "class_atom",
  set_class_atom_no_dash: "class_atom_no_dash",
  set_class_escape: "class_escape",
};

function regexpRuleName(mode, name) {
  if (Object.hasOwn(regexpNumericRules, name)) mode = "ordinary";
  else if (mode === "v" && Object.hasOwn(unicodeRegexpEscapes, name))
    mode = "u";
  return name.startsWith("_") ? `_rx_${mode}${name}` : `rx_${mode}_${name}`;
}

function regexpSymbols($, mode, rules) {
  return new Proxy($, {
    get(_, property) {
      const name = String(property);
      if (name.startsWith("public_")) return $[`regex_${name.slice(7)}`];
      if (!Object.hasOwn(rules, name)) return $[name];
      const symbol = $[regexpRuleName(mode, name)];
      return name.startsWith("_")
        ? symbol
        : alias(symbol, $[`regex_${regexpNames[name] ?? name}`]);
    },
  });
}

function regexpConflicts($) {
  return [
    [$.rx_ordinary_nonempty_class_ranges_no_dash],
    [$.rx_u_nonempty_class_ranges_no_dash],
  ];
}

const regexpRules = {
  regex_literal: ($) =>
    seq(
      $._open_regex,
      choice(
        alias($._rx_close, "/"),
        seq(alias($._rx_close_with_flags, "/"), field("flags", $.regex_flags)),
      ),
    ),
  _open_regex: ($) =>
    choice(
      ...regexpModes.map((mode) =>
        seq(
          alias($[`_rx_open_${mode}`], "/"),
          field("pattern", alias($[`rx_${mode}_pattern`], $.regex_pattern)),
        ),
      ),
    ),
  regex_flags: () => immediate(/[dgimsuvy]+/),
};
for (const mode of regexpModes) {
  const rules = definitions(mode);
  for (const [name, build] of Object.entries(rules))
    regexpRules[regexpRuleName(mode, name)] ??= ($) =>
      build(regexpSymbols($, mode, rules));
}

const passThroughRules = [
  "_expression",
  "_assignment",
  "_short_circuit",
  "_logical_or",
  "_bitwise_or",
  "_relational",
  "_shift",
  "_exponentiation",
  "_update",
  "_left_hand_side",
  "_new",
  "_call",
  "_optional_chain",
  "_optional_base",
  "_primary",
  "_no_in_logical_or",
  "_argument",
  "_property_name",
  "_method_name",
  "_member_property_identifier",
  "_name",
  "_reserved_name",
  "_private_name",
  "_numeric_literal",
  "_escape",
  "_item",
  "_inner_item",
  "_nonempty_statement",
  "_declaration",
  "_semicolon",
];

export default function defineGrammar(goal) {
  const script = goal === "script";
  return grammar({
    name: goal === "module" ? "js_module" : "js_script",
    word: ($) => $.identifier,
    reserved: {
      global: () => reservedWords,
    },
    extras: ($) => [$._whitespace, $.comment, $._continued],
    inline: ($) => passThroughRules.map((name) => $[name]),
    conflicts: ($) => [
      ...regexpConflicts($),
      ...javascriptConflicts($, script),
    ],
    externals: ($) => [
      ...scopeTokens($, script),
      $._await,
      $._yield,
      $._return,
      $._source_start,
      $._hashbang_start,
      $._unicode_identifier,
      $._escaped_identifier_start,
      $._escaped_reserved_identifier_start,
      $._simple_escape,
      $._optional_chain_operator,
      $._rx_source_character,
      $._rx_name_start,
      $._rx_name_part,
      $._single_string,
      $._double_string,
      $._continued,
      $._whitespace,
      $._line_comment_start,
      $._block_comment_start,
      $.comment_text,
      $._line_comment_end,
      $._block_comment_end,
      $._template_chars,
      $._invalid_template_escape,
      $._rx_open_ordinary,
      $._rx_open_u,
      $._rx_open_v,
      $._rx_close,
      $._rx_close_with_flags,
      $._asi,
      $._restricted_operand,
      $._expression_start,
      $._end,
      $._async_declaration_start,
      $._postfix_increment,
      $._postfix_decrement,
      $._async_list_end,
      $._arrow_saved,
      $._arrow_restored,
      $._async_modifier,
      $._async_list_word,
      $._async_inner_list_word,
      $._do_semicolon,
      $.private_identifier,
      $._escaped_private_start,
      $._private_name_text,
      $.identifier_text,
      $._identifier_escape_start,
      $._identifier_end,
      ...(script
        ? [
            $._await_word,
            $._escaped_await_start,
            $._sloppy_word,
            $._escaped_sloppy_start,
            $._with_statement_keyword,
            $._strict_body,
            $._strict_class,
            $._strict_end,
            $._annex_function_start,
            $._annex_initializer,
            $._non_strict,
            $._legacy_octal_integer,
            $._legacy_decimal_integer,
            "let",
            $._for_let_start,
          ]
        : [
            $._default_expression_start,
            $._default_declaration_start,
            "with",
            "from",
          ]),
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
      $._string_hex_start,
      ...(script ? [$._string_octal_start] : []),
      $._string_unicode_start,
      $.hex4_digits,
      $.code_point,
      $._plus,
      $._minus,
      $._error_sentinel,
      ...regexpExternals($),
      "(",
      "[",
      "*",
      "/",
      "in",
      "instanceof",
    ],
    rules: {
      [goal]: ($) =>
        seq(
          choice($._source_start, $.hashbang_comment),
          repeat(
            choice(
              ...(script ? [] : [$.export_declaration, $.import_declaration]),
              $._item,
              $.empty_statement,
              $._misplaced_return,
            ),
          ),
        ),
      hashbang_comment: ($) =>
        seq(
          alias($._hashbang_start, "#!"),
          optional($.comment_text),
          $._line_comment_end,
        ),
      comment: ($) =>
        choice(
          seq(
            alias($._line_comment_start, $.comment_marker),
            optional($.comment_text),
            $._line_comment_end,
          ),
          seq(
            alias($._block_comment_start, $.comment_marker),
            optional($.comment_text),
            alias($._block_comment_end, "*/"),
          ),
        ),
      ...(script ? {} : modules),
      _dot_property: ($) =>
        seq(".", field("property", $._member_property_identifier)),
      _super_dot_property: ($) =>
        seq(".", field("property", $._identifier_name)),
      _member_property_identifier: ($) =>
        choice($._identifier_name, $._private_name),
      _identifier_name: ($) => choice($._name, $._reserved_name),
      _reserved_name: ($) =>
        choice(
          alias($.escaped_reserved_identifier, $.identifier),
          ...reservedWords.map((word) => alias(word, $.identifier)),
        ),
      _semicolon: ($) => choice(";", $._asi),
      _name: ($) =>
        choice(
          $.identifier,
          alias($._unicode_identifier, $.identifier),
          ...(script
            ? [
                alias($._sloppy_word, $.identifier),
                alias($.escaped_sloppy, $.identifier),
              ]
            : []),
          prec(-1, alias($._async_modifier, $.identifier)),
          alias($.escaped_identifier, $.identifier),
          ...["as", "from", "get", "meta", "of", "set", "target"].map((name) =>
            alias(name, $.identifier),
          ),
        ),
      _binding_identifier: ($) =>
        choice(
          $._name,
          ...(script
            ? [
                alias($._await_word, $.identifier),
                alias($.escaped_await, $.identifier),
              ]
            : []),
        ),
      ...javascriptRules(script),

      escaped_identifier: ($) =>
        seq($._escaped_identifier_start, $._identifier_body),
      escaped_reserved_identifier: ($) =>
        seq($._escaped_reserved_identifier_start, $._identifier_body),
      ...(script
        ? {
            escaped_await: ($) =>
              seq($._escaped_await_start, $._identifier_body),
            escaped_sloppy: ($) =>
              seq($._escaped_sloppy_start, $._identifier_body),
          }
        : {}),
      _private_name: ($) =>
        choice(
          $.private_identifier,
          alias($.escaped_private, $.private_identifier),
        ),
      escaped_private: ($) =>
        seq(
          $._escaped_private_start,
          field("part", alias($._private_name_text, $.identifier_text)),
          repeat($._identifier_part),
          $._identifier_end,
        ),
      _identifier_body: ($) =>
        seq(repeat1($._identifier_part), $._identifier_end),
      _identifier_part: ($) =>
        field(
          "part",
          choice(
            $.identifier_text,
            alias($.identifier_escape, $.escape_sequence),
          ),
        ),
      identifier_escape: ($) =>
        seq(alias($._identifier_escape_start, "\\u"), unicodeEscapeValue($)),
      identifier: () => word,
      _unmatchable: () => /[^\s\S]/,
      ...lexical,
      ...(script
        ? {
            number: ($) =>
              choice(
                lexical.number($),
                boundedWord($, alias($._legacy_octal_integer, $.octal_digits)),
                seq(
                  alias($._legacy_decimal_integer, $.decimal_digits),
                  $._decimal_integer_end,
                ),
                boundedWord(
                  $,
                  seq(
                    alias($._legacy_decimal_integer, $.decimal_digits),
                    $._decimal_suffix,
                  ),
                ),
              ),
            octal_escape_digits: () => immediate(/[0-3][0-7]{0,2}|[4-7][0-7]?/),
            escape_sequence: ($) =>
              choice(
                lexical.escape_sequence($),
                seq(
                  alias($._string_octal_start, "\\"),
                  field("value", $.octal_escape_digits),
                ),
              ),
          }
        : {}),
      ...regexpRules,
    },
  });
}
