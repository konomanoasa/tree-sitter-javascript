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

function boundedWord($, token) {
  return seq(token, $._word_boundary);
}

function separated(member) {
  return seq(member, repeat(seq(",", member)));
}

function commaList(member) {
  return seq(separated(member), optional(","));
}

function leadingItems(item, elision = false) {
  return repeat1(seq(elision ? optional(item) : item, ","));
}

function patternList(open, leading, item, rest, close) {
  return seq(open, optional(leading), optional(choice(item, rest)), close);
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
    seq(argument, postfix, optional($._closed)),
    ...(script
      ? [
          seq(
            field("argument", $._call_target),
            postfix,
            $._non_strict,
            optional($._closed),
          ),
        ]
      : []),
  );
}

function addModeRules(target, mode, rules, local, prefix = "") {
  const symbols = ($) =>
    new Proxy(
      {},
      {
        get(_, name) {
          if (typeof name !== "string") return undefined;
          if (name.startsWith("public_")) return $[prefix + name.slice(7)];
          if (Object.hasOwn(rules, name)) {
            const symbol = $[local(mode, name)];
            return name.startsWith("_")
              ? symbol
              : alias(symbol, $[prefix + name]);
          }
          const [, other, rule] = name.match(/^_(\w+?)__(\w+)$/) ?? [];
          return $[other ? local(other, rule) : name];
        },
      },
    );
  for (const [name, build] of Object.entries(rules)) {
    const key = local(mode, name);
    if (!Object.hasOwn(target, key)) target[key] = ($) => build(symbols($));
  }
}

const expressions = {
  _expression: ($) => choice($._assignment, $.sequence_expression),
  sequence_expression: ($) =>
    seq($._assignment, repeat1(seq(",", $._assignment))),
  _assignment: ($) =>
    choice($._short_circuit, $.conditional_expression, $.assignment_expression),
  assignment_expression: assignmentExpression,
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
    patternList(
      "[",
      leadingItems($._assignment_element, true),
      $._assignment_element,
      $.assignment_rest,
      "]",
    ),
  assignment_object_pattern: ($) =>
    patternList(
      "{",
      leadingItems($._assignment_property),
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
  conditional_expression: ($) =>
    seq(
      field("condition", $._short_circuit),
      $._conditional_consequence,
      field("alternative", $._assignment),
    ),
  _conditional_consequence: ($) =>
    seq("?", field("consequence", $._assignment), ":"),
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
  update_expression: updateExpression,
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
  _member_access: ($) => access($, $._member),
  _open_computed_member: ($) => seq("[", field("property", $._expression)),
  _computed_member_property: ($) => seq($._open_computed_member, "]"),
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
      alias($._async_invoke, $.call_expression),
      alias($._access_after_call, $.member_expression),
    ),
  meta_property: () =>
    choice(seq("new", ".", "target"), seq("import", ".", "meta")),
  _super_access: ($) =>
    seq(
      field("object", alias("super", $.super)),
      choice($._super_dot_property, $._computed_member_property),
    ),
  _super_call: ($) => call($, alias("super", $.super), false),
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
  _invoke: ($) => call($, choice($._call, $._member), false),
  _access_after_call: ($) => access($, $._call),
  _optional_chain: ($) =>
    choice(
      alias($._optional_access, $.member_expression),
      alias($._optional_call, $.call_expression),
      alias($._continued_access, $.member_expression),
      alias($._continued_call, $.call_expression),
    ),
  _left_hand_side: ($) => choice($._new, $._call, $._optional_chain),
  _optional_base: ($) => choice($._member, $._call, $._optional_chain),
  _optional_access: ($) =>
    seq(
      field("object", $._optional_base),
      alias($._optional_chain_operator, "?."),
      choice(
        field("property", $._member_property_identifier),
        $._computed_member_property,
      ),
    ),
  _optional_call: ($) => call($, $._optional_base, true),
  _continued_access: ($) => access($, $._optional_chain),
  _continued_call: ($) => call($, $._optional_chain, false),
  _argument: ($) => choice($._assignment, $.spread_element),
  _open_arguments: ($) => seq("(", optional(commaList($._argument))),
  arguments: ($) => seq($._open_arguments, ")"),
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
    seq("$", token.immediate("{"), field("expression", $._expression), "}"),
  parenthesized_expression: ($) => seq("(", $._expression, ")"),
  _open_array: ($) =>
    seq("[", repeat(seq(optional($._argument), ",")), optional($._argument)),
  array: ($) => seq($._open_array, "]"),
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

function blockBody($, mode, body = "statement_block") {
  return field("body", alias($[`_${mode}__${body}`], $.public_statement_block));
}

function parameters($, mode, body) {
  const rule =
    body === "directive_body" ? "simple_parameters" : "formal_parameters";
  return alias($[`_${mode}__${rule}`], $.public_formal_parameters);
}

function withFunctionBody(build) {
  return choice(build("function_body"), build("directive_body"));
}

function bindingRule(body, script) {
  return script && body === "directive_body"
    ? "strict_binding_identifier"
    : "binding_identifier";
}

function withoutOuterArrow($, ...rules) {
  return choice(
    seq(...rules),
    seq($._arrow_saved, ...rules, $._arrow_restored),
  );
}

function awaitNames($) {
  return [
    alias("await", $.public_identifier),
    alias($._escaped_await, $.public_identifier),
  ];
}

function functionTail($, mode, body) {
  const tail = [
    field("parameters", parameters($, mode, body)),
    blockBody($, mode, body),
  ];
  return mode.includes("generator")
    ? withoutOuterArrow($, ...tail)
    : seq(...tail);
}

function functionName($, form, mode, binding, script) {
  if (!script || form === "declaration") return $[`_${binding}`];
  return mode === "generator"
    ? choice($[`_async_generator__${binding}`], ...awaitNames($))
    : $[`_${mode}__${binding}`];
}

function functionRules(form, script = false) {
  const rules = {};
  for (const [kind, mode] of functionModes) {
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
        withFunctionBody((body) => {
          const binding = bindingRule(body, script);
          const name = field(
            "name",
            functionName($, form, mode, binding, script),
          );
          return seq(
            form === "declaration" ? name : optional(name),
            functionTail($, mode, body),
          );
        }),
      );
  }
  return rules;
}

function declarators($, initialized = false) {
  const item = initialized
    ? alias($._initialized_declarator, $.public_variable_declarator)
    : $.variable_declarator;
  return separated(item);
}

function method($, name, prefix, mode) {
  return seq(
    ...prefix,
    field("name", name),
    withFunctionBody((body) => functionTail($, mode, body)),
  );
}

const asyncListModes = new Set([
  "await_reserved",
  "generator",
  "async_generator",
]);

function asyncListMode(mode, script) {
  return script && mode === "ordinary" ? "await_reserved" : mode;
}

function asyncList($, mode, script, ...rules) {
  const listMode = asyncListMode(mode, script);
  if (!asyncListModes.has(listMode)) return seq(...rules);
  const outermost = seq($._async_list_start, ...rules, $._async_list_end);
  return listMode === mode
    ? choice(outermost, seq(...rules))
    : withoutOuterArrow($, outermost);
}

function asyncInvoke($, mode, script) {
  const listArguments = $[`_${asyncListMode(mode, script)}__arguments`];
  return seq(
    field("function", alias($._async_list_word, $.public_identifier)),
    asyncList(
      $,
      mode,
      script,
      field("arguments", alias(listArguments, $.public_arguments)),
    ),
  );
}

function arrowFunction($, mode, script) {
  const generator = mode.includes("generator");
  const arrow = alias($._arrow, "=>");
  const listMode = asyncListMode(mode, script);
  const asyncArrow = asyncListModes.has(listMode)
    ? alias($._async_arrow, "=>")
    : arrow;
  return withFunctionBody((body) => {
    const binding = bindingRule(body, script);
    const asyncBinding = script
      ? `${generator ? "async_generator" : "async"}__${binding}`
      : binding;
    const conciseBody = (kind) => {
      const block = seq(blockBody($, kind, body), optional($._closed));
      return body === "directive_body"
        ? block
        : choice(
            block,
            seq($._concise_start, field("body", $[`_${kind}__assignment`])),
          );
    };
    const asyncParameters = [parameters($, listMode, body)];
    if (script && generator && body === "function_body")
      asyncParameters.push(
        alias($._bare_yield_parameters, $.public_formal_parameters),
      );
    return choice(
      seq(
        field(
          "parameters",
          choice($[`_${binding}`], parameters($, mode, body)),
        ),
        arrow,
        conciseBody("ordinary"),
      ),
      seq(
        choice(
          seq(
            alias($._async_modifier, "async"),
            field("parameters", $[`_${asyncBinding}`]),
            arrow,
          ),
          seq(
            alias($._async_list_word, "async"),
            asyncList(
              $,
              mode,
              script,
              field("parameters", choice(...asyncParameters)),
              asyncArrow,
            ),
          ),
        ),
        conciseBody("async"),
      ),
    );
  });
}

function jumpStatement($, keyword) {
  return seq(
    keyword,
    optional(seq($._restricted_operand, field("label", $._identifier))),
    $._closed_semicolon,
  );
}

function statementRules(mode, asynchronous, script) {
  const annexFunction = ($) =>
    seq($._annex_function_start, $.function_declaration);
  const ifClause = ($) =>
    script ? choice($._statement, annexFunction($)) : $._statement;
  const labelled = ($, body) =>
    seq(
      $._expression_start,
      field("label", $._identifier),
      ":",
      field("body", body),
    );
  const labelledFunction = ($) =>
    alias($._labelled_function, $.public_labelled_statement);
  function iterationHead($, operator) {
    const keyword = boundedWord($, operator);
    const target =
      script && operator === "in"
        ? choice(
            $._iteration_target,
            seq(
              boundedWord($, "var"),
              alias($._annex_for_declarator, $.public_variable_declarator),
            ),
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
        $._statement,
        $._declaration,
        ...(script ? [labelledFunction($)] : []),
      ),
    _statement: ($) =>
      choice(
        $.statement_block,
        $.variable_statement,
        $.expression_statement,
        $.empty_statement,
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
        ...(["module", "script"].includes(mode) ? [] : [$.return_statement]),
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
    labelled_statement: ($) => labelled($, $._statement),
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
      choice(
        seq(field("name", $._binding_identifier), optional($._closed)),
        $._initialized_declarator,
      ),
    _initialized_declarator: ($) =>
      seq(field("name", $._binding), $._initializer),
    ...functionRules("declaration", script),
    _function_body: ($) => seq("{", $._function_scope, $._function_body_tail),
    _directive_body: ($) => seq("{", $._directive_scope, $._function_body_tail),
    _function_body_tail: ($) =>
      seq(repeat($._item), script ? alias($._scope_end, "}") : "}"),
    ...(script
      ? {
          _labelled_function: ($) =>
            labelled($, choice(annexFunction($), labelledFunction($))),
          _annex_for_declarator: ($) =>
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
          field("consequence", ifClause($)),
          optional(
            seq(boundedWord($, "else"), field("alternative", ifClause($))),
          ),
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
              seq(boundedWord($, "const"), separated($._for_initialized)),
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
        alias($._bare_binding, $.public_variable_declarator),
        $._for_initialized,
        ...(script
          ? [alias($._annex_for_declarator, $.public_variable_declarator)]
          : []),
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
          ...(asynchronous
            ? [
                seq(
                  "await",
                  "(",
                  ...(script
                    ? [choice($._for_of_start, $._for_async_of_start)]
                    : []),
                ),
              ]
            : []),
        ),
        ...iterationHead($, "of"),
        field("right", $._assignment),
        ")",
      ),
    break_statement: ($) => jumpStatement($, "break"),
    continue_statement: ($) => jumpStatement($, "continue"),
    return_statement: ($) =>
      seq(
        "return",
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
    debugger_statement: ($) => seq("debugger", $._closed_semicolon),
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
    class_declaration: ($) => classDefinition($, "declaration", script),
  };
}

const parameterRules = {
  _binding: ($) =>
    choice($._binding_identifier, $.array_pattern, $.object_pattern),
  _binding_element: ($) => choice($._binding, $.assignment_pattern),
  assignment_pattern: ($) =>
    seq(field("left", $._binding), "=", field("right", $._assignment)),
  rest_pattern: ($) => seq("...", field("argument", $._binding)),
  _leading_elements: ($) => leadingItems($._binding_element, true),
  array_pattern: ($) =>
    patternList(
      "[",
      $._leading_elements,
      $._binding_element,
      $.rest_pattern,
      "]",
    ),
  _leading_properties: ($) => leadingItems($._binding_property),
  object_pattern: ($) =>
    patternList(
      "{",
      $._leading_properties,
      $._binding_property,
      $.rest_property,
      "}",
    ),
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
  _leading_parameters: ($) => leadingItems($._binding_element),
  formal_parameters: ($) =>
    patternList(
      "(",
      $._leading_parameters,
      $._binding_element,
      $.rest_pattern,
      ")",
    ),
};

function bareYieldList(open, leading, item, bareItem, rest, bareRest, close) {
  const either = choice(item, bareItem);
  return seq(
    open,
    optional(leading),
    choice(
      seq(
        bareItem,
        optional(
          seq(
            ",",
            optional(leadingItems(either, open === "[")),
            optional(choice(either, rest, bareRest)),
          ),
        ),
      ),
      bareRest,
    ),
    close,
  );
}

const bareYieldParameterRules = {
  _bare_yield_binding: ($) =>
    choice(
      $._bare_yield_identifier,
      alias($._bare_yield_array_pattern, $.public_array_pattern),
      alias($._bare_yield_object_pattern, $.public_object_pattern),
    ),
  _bare_yield_rest_pattern: ($) =>
    seq("...", field("argument", $._bare_yield_binding)),
  _bare_yield_array_pattern: ($) =>
    bareYieldList(
      "[",
      $._leading_elements,
      $._binding_element,
      $._bare_yield_binding,
      $.rest_pattern,
      alias($._bare_yield_rest_pattern, $.public_rest_pattern),
      "]",
    ),
  _bare_yield_object_pattern: ($) =>
    bareYieldList(
      "{",
      $._leading_properties,
      $._binding_property,
      alias($._bare_yield_pair_pattern, $.public_pair_pattern),
      $.rest_property,
      alias($._bare_yield_rest_property, $.public_rest_property),
      "}",
    ),
  _bare_yield_pair_pattern: ($) =>
    seq(
      field("name", $._property_name),
      ":",
      field("value", $._bare_yield_binding),
    ),
  _bare_yield_rest_property: ($) =>
    seq("...", field("argument", $._bare_yield_identifier)),
  _bare_yield_parameters: ($) =>
    bareYieldList(
      "(",
      $._leading_parameters,
      $._binding_element,
      $._bare_yield_binding,
      $.rest_pattern,
      alias($._bare_yield_rest_pattern, $.public_rest_pattern),
      ")",
    ),
};

function classDefinition($, form, script) {
  const name = field("name", $._binding_identifier);
  return seq(
    boundedWord($, "class"),
    ...(script ? [$._class_scope] : []),
    form === "declaration" ? name : optional(name),
    $._class_tail,
  );
}

function functionAndClassRules(mode, script) {
  return {
    _initializer: ($) => seq("=", field("value", $._assignment)),
    ...parameterRules,
    ...functionRules("expression", script),
    _simple_parameters: ($) =>
      seq(
        "(",
        optional(
          commaList(
            script ? $._strict_binding_identifier : $._binding_identifier,
          ),
        ),
        ")",
      ),
    arrow_function: ($) => arrowFunction($, mode, script),
    _async_invoke: ($) => asyncInvoke($, mode, script),
    class_expression: ($) => classDefinition($, "expression", script),
    _class_tail: ($) =>
      seq(optional($._class_heritage), field("body", $.class_body)),
    _class_heritage: ($) =>
      seq(boundedWord($, "extends"), field("heritage", $._left_hand_side)),
    class_body: ($) =>
      seq($._open_class_body, script ? alias($._scope_end, "}") : "}"),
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
    class_static_block: ($) => seq("static", blockBody($, "module")),
    static_method: ($) => seq("static", $.method_definition),
    class_field: ($) =>
      seq(
        optional("static"),
        field("name", $._method_name),
        optional(choice($._initializer, $._closed)),
        $._semicolon,
      ),
    _method_name: ($) => choice($._property_name, $._private_name),
    method_definition: ($) => methods($, $._method_name, script),
    _object_method: ($) => methods($, $._property_name, script),
  };
}

function methods($, name, script) {
  const simpleSetterParameter = script
    ? $._ordinary__strict_binding_identifier
    : $._binding_identifier;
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
    seq(
      "get",
      field("name", name),
      "(",
      ")",
      withFunctionBody((body) => blockBody($, "ordinary", body)),
    ),
    seq(
      "set",
      field("name", name),
      "(",
      withFunctionBody((body) =>
        seq(
          field(
            "parameter",
            body === "directive_body"
              ? simpleSetterParameter
              : $._ordinary__binding_element,
          ),
          ")",
          blockBody($, "ordinary", body),
        ),
      ),
    ),
  );
}

const contextModes = ["ordinary", "async", "generator", "async_generator"];

const functionDeclarations = Object.keys(functionRules("declaration"));
const shared = new Set([
  ...functionDeclarations,
  ...Object.keys(functionRules("expression")),
  "this",
  "meta_property",
  "class_static_block",
  "empty_statement",
  "debugger_statement",
  "break_statement",
  "continue_statement",
  "rest_property",
  "_bare_binding",
]);
const scriptBindings = new Set([
  ...functionDeclarations,
  "break_statement",
  "continue_statement",
  "rest_property",
  "_bare_binding",
]);
const containsStatement = new Set([
  "_item",
  "_statement",
  "_function_body",
  "_directive_body",
  "_function_body_tail",
  "statement_block",
  "labelled_statement",
  "if_statement",
  "while_statement",
  "with_statement",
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
function owner(mode, name, script) {
  if (containsStatement.has(name)) return mode;
  if (shared.has(name) && !(script && scriptBindings.has(name)))
    return "common";
  if (mode === "script") return "ordinary";
  return mode === "module" ? "async" : mode;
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
      return rules[name](noIn);
    };
  }
}

function createContextRules(script) {
  const contextRules = {};
  const local = (mode, name) =>
    `_${owner(mode, name, script)}__${name.replace(/^_/, "")}`;
  for (const mode of script
    ? [...contextModes, "await_reserved", "script", "module"]
    : ["module", ...contextModes]) {
    const list = mode === "await_reserved";
    const async =
      mode === "module" || mode === "async" || mode === "async_generator";
    const generator = mode === "generator" || mode === "async_generator";
    const bareYield = script && generator;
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
            optional($._call_only),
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
      ...functionAndClassRules(mode, script),
      ...(bareYield ? bareYieldParameterRules : {}),
      ...(list ? {} : statementRules(mode, async, script)),
      ...(script
        ? {
            assignment_expression: ($) => assignmentExpression($, true),
            update_expression: ($) => updateExpression($, true),
            _call_target: ($) =>
              choice(
                alias($._invoke, $.call_expression),
                alias($._async_invoke, $.call_expression),
                alias(
                  $._parenthesized_call_target,
                  $.public_parenthesized_expression,
                ),
              ),
            _parenthesized_call_target: ($) => seq("(", $._call_target, ")"),
            meta_property: () => seq("new", ".", "target"),
            _binding_identifier: ($) =>
              choice(
                $._strict_binding_identifier,
                alias($._sloppy_binding, $.public_identifier),
                ...(!mode.includes("generator")
                  ? [alias($._sloppy_yield, $.public_identifier)]
                  : []),
              ),
            _strict_binding_identifier: ($) =>
              choice(
                $._base_binding_identifier,
                ...(["await_reserved", "generator"].includes(mode)
                  ? [seq(optional($._call_only), choice(...awaitNames($)))]
                  : async
                    ? []
                    : awaitNames($)),
              ),
            _identifier: ($) =>
              choice($._binding_identifier, $._eval_identifier),
          }
        : {}),
      _assignment: ($) =>
        choice(
          expressions._assignment($),
          $.arrow_function,
          ...(generator ? [$.yield_expression] : []),
          ...(bareYield ? [$._bare_yield_identifier] : []),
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
    if (!list) addNoInRules(rules);
    addModeRules(contextRules, mode, rules, local);
  }
  return contextRules;
}

function scriptConflicts($) {
  return [...contextModes, "await_reserved"].flatMap((mode) => {
    const list = mode === "await_reserved";
    const generator = mode.includes("generator");
    const rule = (name, context = mode) => $[`_${context}__${name}`];
    const binding = rule("binding_identifier");
    const asyncBinding = rule(
      "binding_identifier",
      generator ? "async_generator" : "async",
    );
    const ordinaryBinding = rule("binding_identifier", "ordinary");
    return [
      ...(generator
        ? [
            [rule("yield_expression"), $._yield_name],
            [rule("no_in_yield_expression"), $._yield_name],
            [rule("assignment"), rule("bare_yield_binding")],
            [rule("assignment"), rule("bare_yield_rest_property")],
            [
              rule("open_array"),
              rule("array_pattern"),
              rule("bare_yield_array_pattern"),
            ],
            [
              rule("open_array"),
              rule("array_pattern"),
              rule("bare_yield_array_pattern"),
              rule("assignment_array_pattern"),
            ],
          ]
        : []),
      [rule("simple_parameters"), binding],
      [rule("object_method"), ordinaryBinding],
      [rule("method_definition"), ordinaryBinding],
      ...["arrow_function", ...(list ? [] : ["no_in_arrow_function"])].flatMap(
        (arrow) => [
          [rule(arrow), binding],
          ...(["async", "async_generator"].includes(mode)
            ? []
            : [[rule(arrow), asyncBinding]]),
        ],
      ),
      ...(list
        ? []
        : functionModes.map(([kind]) => [
            rule(`${kind}_declaration`),
            binding,
          ])),
      ...(mode === "ordinary"
        ? functionModes.map(([kind, inner]) => [
            rule(`${kind}_expression`, "common"),
            rule(
              "binding_identifier",
              inner === "generator" ? "async_generator" : inner,
            ),
          ])
        : []),
    ];
  });
}

function contextConflicts($, script) {
  const modes = [...contextModes, ...(script ? ["await_reserved"] : [])];
  return modes.flatMap((mode) => {
    const rule = (name) => $[`_${mode}__${name}`];
    const identifier = script ? rule("identifier") : $._identifier;
    const simple = rule("simple_parameters");
    const restProperty = script
      ? rule("rest_property")
      : $._common__rest_property;
    return [
      [rule("formal_parameters"), simple],
      ...(asyncListMode(mode, script) === mode
        ? [[rule("open_arguments"), rule("formal_parameters"), simple]]
        : []),
      [identifier, rule("binding")],
      ...(script
        ? []
        : [
            [rule("object_method"), $._ordinary__binding],
            [rule("method_definition"), $._ordinary__binding],
            [rule("binding"), simple],
            [identifier, rule("binding"), simple],
            [identifier, rule("assignable"), rule("binding"), simple],
          ]),
      ...(script && mode === "ordinary"
        ? [[$._reserved_name, rule("strict_binding_identifier")]]
        : []),
      [restProperty, identifier, rule("assignable")],
      [identifier, rule("assignable")],
      [identifier, rule("assignable"), rule("binding")],
      [identifier, rule("assignment_property")],
      [identifier, rule("assignment_property"), rule("binding_property")],
      [
        rule("open_array"),
        rule("array_pattern"),
        rule("assignment_array_pattern"),
      ],
      [rule("open_array"), rule("assignment_array_pattern")],
      [rule("array_pattern"), rule("assignment_array_pattern")],
      [rule("assignable"), rule("binding")],
      [rule("assignable"), rule("call")],
      ...(script ? [[rule("call_target"), rule("call")]] : []),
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
  });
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
      $._closed_semicolon,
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
          $._closed_semicolon,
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
          $._closed_semicolon,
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

const identifierStart = `[$_${regexIdentifierStart}]`;
const identifierPart = `[$${regexIdentifierContinue}]`;
const word = new RustRegex(`${identifierStart}${identifierPart}*`);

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

function unicodeEscapeValue($) {
  return choice(
    field("value", $.hex4_digits),
    seq(
      token.immediate("{"),
      field("value", $.code_point),
      token.immediate("}"),
    ),
  );
}

function evalIdentifiers($) {
  return [
    alias("eval", $.identifier),
    alias("arguments", $.identifier),
    alias($._escaped_strict_name, $.identifier),
  ];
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
      seq(choice($._decimal_integer, $._radix_integer), token.immediate("n")),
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
  hex2_digits: () => token.immediate(/[0-9a-fA-F]{2}/),
  octal_escape_digits: () => token.immediate(/[0-3][0-7]{0,2}|[4-7][0-7]?/),
  escape_sequence: ($) =>
    choice(
      seq(alias($._string_hex_start, "\\x"), field("value", $.hex2_digits)),
      seq(
        alias($._string_octal_start, "\\"),
        field("value", $.octal_escape_digits),
      ),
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
    unicode
      ? choice($[atom], alias($[`_set_${atom}`], $[`public_${atom}`]))
      : $[atom];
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
          _set_class_atom: ($) =>
            alias($._set_class_atom_no_dash, $.public_class_atom_no_dash),
          _set_class_atom_no_dash: ($) =>
            alias($._set_class_escape, $.public_class_escape),
          _set_class_escape: ($) => $.character_class_escape,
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
      seq(
        field("left", $.class_set_operand),
        repeat1(
          seq(
            alias($._class_intersection, "&&"),
            field("right", $.class_set_operand),
          ),
        ),
      ),
    class_subtraction: ($) =>
      seq(
        field("left", $.class_set_operand),
        repeat1(
          seq(
            alias($._class_subtraction, "--"),
            field("right", $.class_set_operand),
          ),
        ),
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
          unicode_property_value_expression: ($) =>
            choice(
              seq(
                field("name", $.unicode_property_name),
                "=",
                $.unicode_property_value,
              ),
              $.lone_unicode_property_name_or_value,
            ),
          _property_word: () => /[A-Za-z_]+/,
          _property_with_digits: () => /[A-Za-z_]*[0-9][A-Za-z_0-9]*/,
          unicode_property_name: ($) => $._property_word,
          unicode_property_value: ($) =>
            choice($._property_word, $._property_with_digits),
          lone_unicode_property_name_or_value: ($) =>
            choice($._property_word, $._property_with_digits),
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
    reg_exp_identifier_name: ($) =>
      choice(
        $.identifier_text,
        seq(
          optional($.identifier_text),
          repeat1(
            seq(
              unicode
                ? $.reg_exp_unicode_escape_sequence
                : alias(
                    $._identifier_unicode_escape_sequence,
                    $.public_reg_exp_unicode_escape_sequence,
                  ),
              optional(
                alias($._identifier_part_text, $.public_identifier_text),
              ),
            ),
          ),
        ),
      ),
    identifier_text: ($) =>
      seq(
        choice($._identifier_start, $._rx_supplementary),
        optional($._identifier_part_text),
      ),
    _identifier_start: () => new RustRegex(identifierStart),
    _identifier_part_text: ($) =>
      repeat1(choice(new RustRegex(`${identifierPart}+`), $._rx_supplementary)),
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
    ...(!unicode ? { _identifier_unicode_escape_sequence: unicodeEscape } : {}),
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

function regexpRuleName(mode, name) {
  if (Object.hasOwn(regexpNumericRules, name)) mode = "ordinary";
  else if (mode === "v" && Object.hasOwn(unicodeRegexpEscapes, name))
    mode = "u";
  return `_rx_${mode}_${name}`;
}

function regexpConflicts($) {
  return [
    [$._rx_ordinary_nonempty_class_ranges_no_dash],
    [$._rx_u_nonempty_class_ranges_no_dash],
  ];
}

const regexpRules = {
  regex_literal: ($) =>
    choice(
      ...regexpModes.map((mode) =>
        seq(
          alias($[`_rx_open_${mode}`], "/"),
          field(
            "pattern",
            alias($[regexpRuleName(mode, "pattern")], $.regex_pattern),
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
for (const mode of regexpModes)
  addModeRules(regexpRules, mode, definitions(mode), regexpRuleName, "regex_");

export default function defineGrammar(goal) {
  const script = goal === "script";
  return grammar({
    name: goal === "module" ? "js_module" : "js_script",
    word: ($) => $.identifier,
    reserved: {
      global: () => reservedWords,
      binding: () => [...reservedWords, "eval", "arguments"],
    },
    extras: ($) => [$._whitespace, $.comment],
    conflicts: ($) => [
      ...regexpConflicts($),
      ...contextConflicts($, script),
      ...(script ? scriptConflicts($) : []),
    ],
    externals: ($) => [
      $._source_start,
      $._hashbang_start,
      $._unicode_identifier,
      $._escaped_identifier_start,
      $._escaped_reserved_identifier_start,
      $._simple_escape,
      $._optional_chain_operator,
      $._rx_source_character,
      $._rx_supplementary,
      $._single_string,
      $._double_string,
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
      $._concise_start,
      $._async_declaration_start,
      $._postfix_increment,
      $._postfix_decrement,
      $._arrow,
      $._async_arrow,
      $._async_list_start,
      $._async_list_end,
      $._arrow_saved,
      $._arrow_restored,
      $._call_only,
      $._async_modifier,
      $._async_list_word,
      $._do_semicolon,
      $._closed,
      $.private_identifier,
      $._escaped_private_start,
      $._private_name_text,
      $.identifier_text,
      $._identifier_escape_start,
      $._identifier_end,
      $._escaped_strict_name_start,
      $._function_scope,
      $._directive_scope,
      ...(script
        ? [
            $._escaped_await_start,
            $._sloppy_binding_word,
            $._sloppy_binding_start,
            $._sloppy_yield_word,
            $._sloppy_yield_start,
            $._with_statement_keyword,
            $._class_scope,
            $._scope_end,
            $._annex_function_start,
            $._annex_initializer,
            $._non_strict,
            $._legacy_octal_integer,
            $._legacy_decimal_integer,
            "let",
            $._for_let_start,
          ]
        : [$._default_expression_start, $._default_declaration_start]),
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
      $._string_octal_start,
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
      [goal]: ($) =>
        seq(
          choice($._source_start, $.hashbang_comment),
          repeat(
            script
              ? $._script__item
              : choice(
                  $.export_declaration,
                  $.import_declaration,
                  $._module__item,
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
      _identifier_name: ($) =>
        choice(
          script ? $._ordinary__identifier : $._identifier,
          $._reserved_name,
        ),
      _reserved_name: ($) =>
        choice(
          alias($._escaped_reserved_identifier, $.identifier),
          ...reservedWords.map((word) => alias(word, $.identifier)),
        ),
      _semicolon: ($) => choice(";", $._asi),
      _closed_semicolon: ($) => seq(optional($._closed), $._semicolon),
      [script ? "_base_binding_identifier" : "_binding_identifier"]: ($) =>
        choice(
          reserved("binding", $.identifier),
          prec(-1, alias($._async_modifier, $.identifier)),
          alias($._escaped_identifier, $.identifier),
          ...["as", "from", "get", "meta", "of", "set", "target"].map((name) =>
            alias(name, $.identifier),
          ),
        ),
      ...createContextRules(script),

      _escaped_identifier: ($) =>
        choice(
          $._unicode_identifier,
          seq($._escaped_identifier_start, $._identifier_body),
        ),
      _escaped_reserved_identifier: ($) =>
        seq($._escaped_reserved_identifier_start, $._identifier_body),
      _escaped_strict_name: ($) =>
        seq($._escaped_strict_name_start, $._identifier_body),
      ...(script
        ? {
            _escaped_await: ($) =>
              seq($._escaped_await_start, $._identifier_body),
            _sloppy_binding: ($) =>
              choice(
                $._sloppy_binding_word,
                seq($._sloppy_binding_start, $._identifier_body),
              ),
            _sloppy_yield: ($) =>
              choice(
                $._sloppy_yield_word,
                seq($._sloppy_yield_start, $._identifier_body),
              ),
          }
        : {}),
      _private_name: ($) =>
        choice(
          $.private_identifier,
          alias($._escaped_private, $.private_identifier),
        ),
      _escaped_private: ($) =>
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
            alias($._identifier_escape, $.escape_sequence),
          ),
        ),
      _identifier_escape: ($) =>
        seq(alias($._identifier_escape_start, "\\u"), unicodeEscapeValue($)),
      identifier: () => word,
      ...(!script
        ? {
            _identifier: ($) =>
              choice($._binding_identifier, ...evalIdentifiers($)),
          }
        : {}),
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
            _yield_name: ($) => alias("yield", $.identifier),
            _bare_yield_identifier: ($) =>
              prec.dynamic(
                -1,
                seq(
                  $._yield_name,
                  $._call_only,
                  $._non_strict,
                  $._arrow_restored,
                ),
              ),
            _eval_identifier: ($) => choice(...evalIdentifiers($)),
          }
        : {}),
      ...regexpRules,
    },
  });
}
