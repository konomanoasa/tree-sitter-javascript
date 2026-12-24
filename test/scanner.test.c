#include <assert.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <string.h>

#ifdef TREE_SITTER_REUSE_ALLOCATOR
#include <stdlib.h>
void *(*ts_current_calloc)(size_t, size_t) = calloc;
void (*ts_current_free)(void *) = free;
#endif
#include "../src/tree_sitter/parser.h"

#define COUNT(array) (sizeof(array) / sizeof((array)[0]))

struct MockLexer {
  TSLexer lexer;
  const int32_t *input;
  size_t length;
  size_t offset;
  size_t mark;
};

static void mock_advance(TSLexer *lexer, bool skip) {
  (void)skip;
  struct MockLexer *mock = (struct MockLexer *)lexer;
  if (mock->offset < mock->length) {
    mock->offset += 1;
  }
  lexer->lookahead =
    mock->offset < mock->length ? mock->input[mock->offset] : 0;
}

static void mock_mark_end(TSLexer *lexer) {
  struct MockLexer *mock = (struct MockLexer *)lexer;
  mock->mark = mock->offset;
}

static bool mock_eof(const TSLexer *lexer) {
  const struct MockLexer *mock = (const struct MockLexer *)lexer;
  return mock->offset == mock->length;
}

static void
init_mock_lexer(struct MockLexer *mock, const int32_t *input, size_t length) {
  *mock = (struct MockLexer){
    .lexer =
      {
        .lookahead = length == 0 ? 0 : input[0],
        .result_symbol = UINT16_MAX,
        .advance = mock_advance,
        .mark_end = mock_mark_end,
        .eof = mock_eof,
      },
    .input = input,
    .length = length,
    .mark = SIZE_MAX,
  };
}

#ifdef TEST_SCRIPT
#include "../js_script/src/scanner.c"
#define scanner_create tree_sitter_js_script_external_scanner_create
#define scanner_destroy tree_sitter_js_script_external_scanner_destroy
#else
#include "../src/scanner.c"
#define scanner_create tree_sitter_js_module_external_scanner_create
#define scanner_destroy tree_sitter_js_module_external_scanner_destroy
#endif

static bool scan_one(
  void *state,
  struct MockLexer *mock,
  const int32_t *input,
  size_t length,
  unsigned token
) {
  bool valid[TOKEN_COUNT] = {false};
  valid[token] = true;
  init_mock_lexer(mock, input, length);
  return scan(state, &mock->lexer, valid);
}

static ScannerState saved_and_restored(ScannerState state) {
  char buffer[TREE_SITTER_SERIALIZATION_BUFFER_SIZE];
  ScannerState restored;
  deserialize(&restored, buffer, serialize(&state, buffer));
  return restored;
}

static void test_an_empty_buffer_replaces_the_state_with_the_first_one(void) {
  ScannerState state = {
    .regexp = {.mode = REGEXP_V, .capture_count = 1},
    .context = GENERATOR,
    .after_line_break = true,
    .arrow_possible = true,
  };
  deserialize(&state, NULL, 0);
  assert(state.regexp.mode == JAVASCRIPT && state.regexp.capture_count == 0);
  assert(state.context == TOP_LEVEL);
  assert(!state.after_line_break && !state.arrow_possible);
}

static void test_only_the_state_of_the_top_level_needs_no_bytes(void) {
  char buffer[TREE_SITTER_SERIALIZATION_BUFFER_SIZE];
  for (unsigned context = 0; context < CONTEXT_COUNT; ++context) {
    ScannerState state = {.context = (unsigned char)context};
    assert((serialize(&state, buffer) == 0) == (context == TOP_LEVEL));
    assert(saved_and_restored(state).context == context);
  }
}

static void test_restoring_regexp_mode_preserves_lookahead_and_raw_nul(void) {
  struct MockLexer mock;
  const int32_t pattern[] = {'/', '(', '?', '<', 'x', '>', 'a', ')', '/', 'v'};
  const int32_t nul[] = {0};
  const int32_t close[] = {'/', 'v'};
  ScannerState *initial = scanner_create();
  assert(initial);
  assert(scan_one(initial, &mock, pattern, COUNT(pattern), RX_OPEN_V));
  assert(mock.mark == 1 && mock.offset == COUNT(pattern));
  ScannerState state = saved_and_restored(*initial);
  scanner_destroy(initial);
  assert(state.regexp.mode == REGEXP_V);
  assert(state.regexp.capture_count == 1 && state.regexp.has_named_capture);
  assert(!scan_one(&state, &mock, NULL, 0, RX_SOURCE_CHARACTER));
  assert(
    scan_one(&state, &mock, nul, COUNT(nul), RX_SOURCE_CHARACTER) &&
    mock.offset == 1
  );
  assert(
    scan_one(&state, &mock, close, COUNT(close), RX_CLOSE_WITH_FLAGS) &&
    mock.offset == 1
  );
  assert(state.regexp.mode == JAVASCRIPT);
}

static void test_recovery_only_supplies_an_unambiguous_regexp_delimiter(void) {
  const struct {
    int32_t pattern[6];
    bool recover;
  } cases[] = {
    {{'/', '(', 'a', 'b', '/', 'u'}, true},
    {{'/', '\\', '/', 'b', '/', 'u'}, false},
    {{'/', '[', '/', ']', '/', 'u'}, false},
  };
  const int32_t close[] = {'/', 'u'};
  bool all[TOKEN_COUNT];
  for (size_t i = 0; i < COUNT(all); ++i) all[i] = true;
  for (size_t i = 0; i < COUNT(cases); ++i) {
    struct MockLexer mock;
    ScannerState state = {0};
    assert(scan_one(
      &state,
      &mock,
      cases[i].pattern,
      COUNT(cases[i].pattern),
      RX_OPEN_U
    ));
    state = saved_and_restored(state);
    init_mock_lexer(&mock, close, COUNT(close));
    assert(scan(&state, &mock.lexer, all) == cases[i].recover);
    if (!cases[i].recover)
      assert(scan_one(&state, &mock, close, COUNT(close), RX_CLOSE_WITH_FLAGS));
    assert(mock.lexer.result_symbol == RX_CLOSE_WITH_FLAGS && mock.offset == 1);
    assert(state.regexp.mode == JAVASCRIPT);
  }
}

static void test_overlapping_regexp_classes_mark_only_the_opening_slash(void) {
  struct MockLexer mock;
  ScannerState state = {0};
  const int32_t pattern[] = {'/', '[', 'a', '/', '[', 'b', '/', '[', 'c'};
  assert(scan_one(&state, &mock, pattern, COUNT(pattern), RX_OPEN_ORDINARY));
  assert(mock.lexer.result_symbol == RX_OPEN_ORDINARY);
  assert(mock.mark == 1 && state.regexp.has_inner_slash);
}

static void test_an_unclosed_slash_spares_its_line_another_full_scan(void) {
  const int32_t text[] = {'/', '[', '/', '[', '/', '[', ';', '\n', 'x'};
  const int32_t line_break[] = {'\n'};
  for (int recovering = 0; recovering < 2; ++recovering) {
    const bool divides[TOKEN_COUNT] = {
      [DIVIDE] = true,
      [ERROR_SENTINEL] = recovering,
    };
    struct MockLexer mock;
    ScannerState state = {0};
    assert(!scan_one(&state, &mock, text, COUNT(text), RX_OPEN_ORDINARY));
    init_mock_lexer(&mock, text, COUNT(text));
    assert(scan(&state, &mock.lexer, divides));
    assert(mock.lexer.result_symbol == DIVIDE && mock.mark == 1);
    state = saved_and_restored(state);
    for (size_t i = 2; i <= 4; i += 2) {
      assert(
        !scan_one(&state, &mock, text + i, COUNT(text) - i, RX_OPEN_ORDINARY)
      );
      assert(mock.offset == 1);
      init_mock_lexer(&mock, text + i, COUNT(text) - i);
      assert(!scan(&state, &mock.lexer, divides) && mock.offset == 1);
    }
    assert(state.slash_unclosed);
    assert(scan_one(&state, &mock, line_break, COUNT(line_break), WHITESPACE));
    assert(!state.slash_unclosed);
  }
}

static void test_regexp_set_characters_stop_at_raw_line_terminators(void) {
  const int32_t terminators[] = {'\n', '\r', 0x2028, 0x2029};
  ScannerState state = {.regexp = {.mode = REGEXP_V}};
  struct MockLexer mock;
  for (size_t i = 0; i < COUNT(terminators); ++i)
    assert(
      !scan_one(&state, &mock, &terminators[i], 1, CLASS_SET_RAW_CHARACTER)
    );
}

static void test_rejected_tokens_preserve_the_previous_line_break(void) {
  struct MockLexer mock;
  const int32_t line_break[] = {' ', 0x2028, 'x'};
  const int32_t broken_comment[] = {'/', '*', '\n'};
  const int32_t next[] = {'x'};
  const bool operand[TOKEN_COUNT] = {
    [WHITESPACE] = true,
    [RESTRICTED_OPERAND] = true
  };
  ScannerState state = {0};
  assert(!scan_one(
    &state,
    &mock,
    broken_comment,
    COUNT(broken_comment),
    BLOCK_COMMENT_START
  ));
  assert(!state.after_line_break);
  init_mock_lexer(&mock, line_break, COUNT(line_break));
  assert(scan(&state, &mock.lexer, operand) && mock.mark == 2);
  state = saved_and_restored(state);
  assert(!scan_one(&state, &mock, next, COUNT(next), RESTRICTED_OPERAND));
  assert(state.after_line_break);
  assert(scan_one(&state, &mock, next, COUNT(next), ASI) && mock.mark == 0);
  assert(!state.after_line_break);
}

static void test_a_template_escape_needs_a_character_after_the_backslash(void) {
  const int32_t backslash[] = {'\\'};
  const bool valid[TOKEN_COUNT] = {
    [TEMPLATE_CHARS] = true,
    [SIMPLE_ESCAPE] = true,
    [INVALID_TEMPLATE_ESCAPE] = true,
  };
  ScannerState state = {0};
  struct MockLexer mock;
  init_mock_lexer(&mock, backslash, COUNT(backslash));
  assert(!scan(&state, &mock.lexer, valid));
}

static void test_layout_before_new_target_refuses_other_tokens(void) {
  const int32_t space[] =
    {' ', '/', '*', '*', '/', ' ', 't', 'a', 'r', 'g', 'e', 't'};
  const int32_t comment[] =
    {'/', '*', '*', '/', ' ', 't', 'a', 'r', 'g', 'e', 't'};
  const int32_t fraction[] = {' ', '5'};
  const int32_t sign[] = {'/', '*', '*', '/', '+', '5'};
  const bool valid[TOKEN_COUNT] = {
    [WHITESPACE] = true,
    [BLOCK_COMMENT_START] = true,
    [DECIMAL_RUN] = true,
  };
  ScannerState state = {0};
  struct MockLexer mock;
  init_mock_lexer(&mock, space, COUNT(space));
  assert(scan(&state, &mock.lexer, valid));
  assert(
    mock.lexer.result_symbol == WHITESPACE &&
    mock.mark == 1 &&
    mock.offset == 12
  );
  init_mock_lexer(&mock, comment, COUNT(comment));
  assert(scan(&state, &mock.lexer, valid));
  assert(
    mock.lexer.result_symbol == BLOCK_COMMENT_START &&
    mock.mark == 2 &&
    mock.offset == 11
  );
  init_mock_lexer(&mock, fraction, COUNT(fraction));
  assert(!scan(&state, &mock.lexer, valid));
  init_mock_lexer(&mock, sign, COUNT(sign));
  assert(!scan(&state, &mock.lexer, valid));
}

static void test_fixed_unicode_digits_stop_before_the_next_escape(void) {
  const int32_t text[] = {'A', 'B', 'C', 'D', '\\', 'u', '0', '0', '4', '1'};
  ScannerState state = {0};
  struct MockLexer mock;
  assert(scan_one(&state, &mock, text, COUNT(text), HEX4_DIGITS));
  assert(mock.lexer.result_symbol == HEX4_DIGITS && mock.offset == 4);
}

#ifdef TEST_SCRIPT
static void test_a_strict_directive_ends_before_a_continued_string(void) {
  struct MockLexer mock;
  const int32_t text[] =
    {'"', 'u', 's', 'e', ' ', 's', 't', 'r', 'i', 'c', 't', '"', '\n', '+'};
  const int32_t close[] = {'}'};
  ScannerState state = {0};
  assert(!scan_one(&state, &mock, text, COUNT(text), STRICT_BODY));
  assert(!state.strict);
  assert(scan_one(&state, &mock, text, COUNT(text) - 1, STRICT_BODY));
  assert(mock.mark == 0);
  state = saved_and_restored(state);
  assert(state.strict);
  assert(scan_one(&state, &mock, close, COUNT(close), STRICT_END));
  assert(!state.strict);
}
#endif

static void test_a_nested_generator_restores_the_keywords_around_it(void) {
  const int32_t open[] = {'('};
  const int32_t close[] = {'}'};
  const int32_t await_word[] = {'a', 'w', 'a', 'i', 't'};
  const int32_t yield_word[] = {'y', 'i', 'e', 'l', 'd'};
  ScannerState state = {.context = ASYNC_FUNCTION};
  struct MockLexer mock;
  assert(
    scan_one(&state, &mock, open, COUNT(open), ASYNC_FUNCTION_TO_GENERATOR)
  );
  assert(mock.mark == 0);
  state = saved_and_restored(state);
  assert(scan_one(&state, &mock, yield_word, COUNT(yield_word), YIELD));
  assert(mock.mark == COUNT(yield_word));
  assert(!scan_one(&state, &mock, await_word, COUNT(await_word), AWAIT));
  assert(scan_one(&state, &mock, close, COUNT(close), RESTORE_ASYNC_FUNCTION));
  assert(mock.mark == 0);
  assert(!scan_one(&state, &mock, yield_word, COUNT(yield_word), YIELD));
  assert(scan_one(&state, &mock, await_word, COUNT(await_word), AWAIT));
}

static void test_only_an_uninterrupted_async_list_accepts_its_arrow(void) {
  const int32_t async[] = {'a', 's', 'y', 'n', 'c', '('};
  const int32_t nested[] = {'x'};
  const int32_t arrow[] = {'=', '>', '{'};
  const int32_t keyword[] = {'y', 'i', 'e', 'l', 'd'};
  const bool word[TOKEN_COUNT] = {
    [ASYNC_MODIFIER] = true,
    [ASYNC_LIST_WORD] = true,
    [ASYNC_INNER_LIST_WORD] = true,
  };
  const unsigned start = GENERATOR_TO_ASYNC_ARROW;
  ScannerState state = {.context = GENERATOR}, body;
  struct MockLexer mock;
  assert(!scan_one(&state, &mock, arrow, COUNT(arrow), start));
  init_mock_lexer(&mock, async, COUNT(async));
  assert(scan(&state, &mock.lexer, word));
  assert(mock.lexer.result_symbol == ASYNC_LIST_WORD && mock.mark == 5);
  init_mock_lexer(&mock, async, COUNT(async));
  assert(scan(&state, &mock.lexer, word));
  assert(mock.lexer.result_symbol == ASYNC_INNER_LIST_WORD);
  assert(scan_one(&state, &mock, nested, COUNT(nested), ARROW_SAVED));
  assert(mock.mark == 0);
  assert(!scan_one(&state, &mock, arrow, COUNT(arrow), start));
  assert(scan_one(&state, &mock, nested, COUNT(nested), ARROW_RESTORED));
  assert(mock.mark == 0);
  state = body = saved_and_restored(state);
  assert(scan_one(&body, &mock, arrow, COUNT(arrow), start) && mock.mark == 2);
  assert(body.context == ASYNC_FUNCTION && !body.arrow_possible);
  assert(scan_one(&state, &mock, keyword, COUNT(keyword), YIELD));
  assert(!scan_one(&state, &mock, arrow, COUNT(arrow), start));
}

#ifdef TEST_SCRIPT
static void test_await_excludes_an_async_arrow_only_as_a_name(void) {
  const int32_t name[] = {'a', 'w', 'a', 'i', 't', ')'};
  const int32_t property[] = {'a', 'w', 'a', 'i', 't', ' ', ':'};
  const bool valid[TOKEN_COUNT] = {
    [AWAIT_WORD] = true,
    [ESCAPED_RESERVED_IDENTIFIER_START] = true
  };
  ScannerState state = {.arrow_possible = true};
  struct MockLexer mock;
  init_mock_lexer(&mock, property, COUNT(property));
  assert(!scan(&state, &mock.lexer, valid) && state.arrow_possible);
  init_mock_lexer(&mock, name, COUNT(name));
  assert(scan(&state, &mock.lexer, valid) && !state.arrow_possible);
  assert(mock.lexer.result_symbol == AWAIT_WORD && mock.mark == 5);
}
#endif

static void test_hex_lookahead_marks_only_the_prefix(void) {
  const bool valid[TOKEN_COUNT] = {
    [SIMPLE_ESCAPE] = true,
    [STRING_HEX_START] = true
  };
  ScannerState state = {0};
  const int32_t text[] = {'\\', 'x', '4', '1'};
  struct MockLexer mock;
  init_mock_lexer(&mock, text, COUNT(text));
  assert(scan(&state, &mock.lexer, valid));
  assert(
    mock.lexer.result_symbol == STRING_HEX_START &&
    mock.mark == 2 &&
    mock.offset == 4
  );
}

static void test_recovery_keeps_private_names_intact(void) {
  const int32_t text[] = {'#', 'p', ' '};
  const bool valid[TOKEN_COUNT] = {
    [ERROR_SENTINEL] = true,
    [PRIVATE_IDENTIFIER] = true
  };
  struct MockLexer mock;
  ScannerState state = {0};
  init_mock_lexer(&mock, text, COUNT(text));
  assert(scan(&state, &mock.lexer, valid));
  assert(mock.lexer.result_symbol == PRIVATE_IDENTIFIER && mock.mark == 2);
}

static void test_a_comment_keeps_a_line_break_that_separates_tokens(void) {
  const struct {
    int32_t text[7];
    size_t offset;
    bool separates;
  } cases[] = {
    {{'/', '*', '\n', '*', '/', 'x', 'y'}, 7, true},
    {{'/', '*', '\n', '*', '/', ',', 'y'}, 6, false},
    {{'/', '*', '\n', '*', '/', ' ', ','}, 7, false},
  };
  const bool valid[TOKEN_COUNT] = {
    [BLOCK_COMMENT_START] = true,
    [RESTRICTED_OPERAND] = true,
  };
  for (size_t i = 0; i < COUNT(cases); ++i) {
    ScannerState state = {0};
    struct MockLexer mock;
    init_mock_lexer(&mock, cases[i].text, COUNT(cases[i].text));
    assert(scan(&state, &mock.lexer, valid));
    assert(mock.lexer.result_symbol == BLOCK_COMMENT_START);
    assert(mock.mark == 2 && mock.offset == cases[i].offset);
    assert(saved_and_restored(state).after_line_break == cases[i].separates);
  }
}

static void test_a_statement_without_a_semicolon_ends_before_layout(void) {
  const struct {
    int32_t text[6];
    size_t length;
    unsigned token;
  } cases[] = {
    {{'\n', 'x'}, 2, ASI},
    {{' ', '}'}, 2, ASI},
    {{' ', '\n'}, 2, ASI},
    {{'/', '*', '\n', '*', '/', 'x'}, 6, ASI},
    {{' ', '/', '/', '\n', 'x'}, 5, ASI},
    {{'\n', ','}, 2, CONTINUED},
    {{'/', '*', '*', '/', 'x'}, 5, CONTINUED},
    {{'\n', ';'}, 2, CONTINUED},
  };
  const bool valid[TOKEN_COUNT] = {
    [ASI] = true,
    [CONTINUED] = true,
    [WHITESPACE] = true,
    [LINE_COMMENT_START] = true,
    [BLOCK_COMMENT_START] = true,
  };
  for (size_t i = 0; i < COUNT(cases); ++i) {
    ScannerState state = {0};
    struct MockLexer mock;
    init_mock_lexer(&mock, cases[i].text, cases[i].length);
    assert(scan(&state, &mock.lexer, valid));
    assert(mock.lexer.result_symbol == cases[i].token && mock.mark == 0);
  }
}

static void test_layout_inside_a_statement_is_decided_once(void) {
  const int32_t text[] = {'\n', '/', '*', '*', '/', ' ', ','};
  const struct {
    size_t offset;
    unsigned token;
    size_t mark;
  } steps[] = {
    {0, CONTINUED, 0},
    {0, WHITESPACE, 1},
    {1, BLOCK_COMMENT_START, 2},
    {5, WHITESPACE, 1},
  };
  const bool valid[TOKEN_COUNT] = {
    [ASI] = true,
    [CONTINUED] = true,
    [WHITESPACE] = true,
    [BLOCK_COMMENT_START] = true,
  };
  ScannerState state = {0};
  for (size_t i = 0; i < COUNT(steps); ++i) {
    struct MockLexer mock;
    state = saved_and_restored(state);
    init_mock_lexer(
      &mock,
      text + steps[i].offset,
      COUNT(text) - steps[i].offset
    );
    assert(scan(&state, &mock.lexer, valid));
    assert(
      mock.lexer.result_symbol == steps[i].token && mock.mark == steps[i].mark
    );
  }
  assert(!state.continued && !state.after_line_break && !state.covered);
}

static void test_the_first_token_of_a_layout_reads_up_to_the_next_token(void) {
  const int32_t text[] = {
    '\n',
    '/',
    '*',
    '*',
    '/',
    '/',
    '*',
    '*',
    '/',
    ' ',
    '/',
    '*',
    '*',
    '/',
    ' ',
    'x',
    ';'
  };
  const struct {
    size_t offset;
    unsigned token;
    size_t end;
  } steps[] = {
    {0, WHITESPACE, 16},
    {1, BLOCK_COMMENT_START, 6},
    {5, BLOCK_COMMENT_START, 11},
    {9, WHITESPACE, 11},
    {10, BLOCK_COMMENT_START, 16},
    {14, WHITESPACE, 16},
  };
  ScannerState state = {0};
  for (size_t i = 0; i < COUNT(steps); ++i) {
    size_t offset = steps[i].offset;
    struct MockLexer mock;
    state = saved_and_restored(state);
    assert(scan_one(
      &state,
      &mock,
      text + offset,
      COUNT(text) - offset,
      steps[i].token
    ));
    assert(offset + mock.offset == steps[i].end);
  }
  assert(!state.covered);
}

int main(void) {
  test_a_comment_keeps_a_line_break_that_separates_tokens();
  test_a_statement_without_a_semicolon_ends_before_layout();
  test_layout_inside_a_statement_is_decided_once();
  test_the_first_token_of_a_layout_reads_up_to_the_next_token();
  test_recovery_keeps_private_names_intact();
  test_hex_lookahead_marks_only_the_prefix();
  test_a_template_escape_needs_a_character_after_the_backslash();
  test_fixed_unicode_digits_stop_before_the_next_escape();
  test_a_nested_generator_restores_the_keywords_around_it();
  test_only_an_uninterrupted_async_list_accepts_its_arrow();
#ifdef TEST_SCRIPT
  test_await_excludes_an_async_arrow_only_as_a_name();
  test_a_strict_directive_ends_before_a_continued_string();
#endif
  test_layout_before_new_target_refuses_other_tokens();
  test_an_empty_buffer_replaces_the_state_with_the_first_one();
  test_only_the_state_of_the_top_level_needs_no_bytes();
  test_restoring_regexp_mode_preserves_lookahead_and_raw_nul();
  test_recovery_only_supplies_an_unambiguous_regexp_delimiter();
  test_overlapping_regexp_classes_mark_only_the_opening_slash();
  test_an_unclosed_slash_spares_its_line_another_full_scan();
  test_regexp_set_characters_stop_at_raw_line_terminators();
  test_rejected_tokens_preserve_the_previous_line_break();
  return 0;
}
