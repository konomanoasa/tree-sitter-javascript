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

static void test_restoring_regexp_mode_preserves_lookahead_and_raw_nul(void) {
  struct MockLexer mock;
  const int32_t pattern[] = {'/', '(', '?', '<', 'x', '>', 'a', ')', '/', 'v'};
  const int32_t nul[] = {0};
  const int32_t close[] = {'/', 'v'};
  char buffer[TREE_SITTER_SERIALIZATION_BUFFER_SIZE];
  void *state = scanner_create();
  assert(state);
  assert(scan_one(state, &mock, pattern, COUNT(pattern), RX_OPEN_V));
  assert(mock.mark == 1 && mock.offset == COUNT(pattern));
  unsigned length = serialize(state, buffer);
  assert(
    length == 6 && buffer[0] == REGEXP_V && buffer[1] == 1 && buffer[2] == 1
  );
  scanner_destroy(state);
  state = scanner_create();
  assert(state);
  deserialize(state, buffer, length);
  assert(!scan_one(state, &mock, NULL, 0, RX_NUL));
  assert(scan_one(state, &mock, nul, COUNT(nul), RX_NUL) && mock.offset == 1);
  assert(
    scan_one(state, &mock, close, COUNT(close), RX_CLOSE_WITH_FLAGS) &&
    mock.offset == 1
  );
  assert(serialize(state, buffer) == 0);
  scanner_destroy(state);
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
    ScannerState initial = {0}, restored;
    char buffer[TREE_SITTER_SERIALIZATION_BUFFER_SIZE];
    assert(scan_one(
      &initial,
      &mock,
      cases[i].pattern,
      COUNT(cases[i].pattern),
      RX_OPEN_U
    ));
    unsigned length = serialize(&initial, buffer);
    deserialize(&restored, buffer, length);
    init_mock_lexer(&mock, close, COUNT(close));
    assert(scan(&restored, &mock.lexer, all) == cases[i].recover);
    if (!cases[i].recover)
      assert(
        scan_one(&restored, &mock, close, COUNT(close), RX_CLOSE_WITH_FLAGS)
      );
    assert(mock.lexer.result_symbol == RX_CLOSE_WITH_FLAGS && mock.offset == 1);
    assert(serialize(&restored, buffer) == 0);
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

static void test_recovery_reuses_the_unterminated_class_lookahead(void) {
  const int32_t text[] = {'/', '[', '/', '[', '/', '[', ';', '\n', 'x'};
  const bool recovery[TOKEN_COUNT] = {[ERROR_SENTINEL] = true, [DIVIDE] = true};
  struct MockLexer mock;
  ScannerState state = {0};
  assert(!scan_one(&state, &mock, text, COUNT(text), RX_OPEN_ORDINARY));
  init_mock_lexer(&mock, text, COUNT(text));
  assert(scan(&state, &mock.lexer, recovery));
  assert(mock.lexer.result_symbol == DIVIDE && mock.mark == 1);
  char buffer[TREE_SITTER_SERIALIZATION_BUFFER_SIZE];
  for (size_t i = 2; i <= 4; i += 2) {
    unsigned length = serialize(&state, buffer);
    deserialize(&state, buffer, length);
    assert(
      !scan_one(&state, &mock, text + i, COUNT(text) - i, RX_OPEN_ORDINARY)
    );
    assert(mock.offset == 2);
    init_mock_lexer(&mock, text + i, COUNT(text) - i);
    assert(scan(&state, &mock.lexer, recovery));
    assert(
      mock.lexer.result_symbol == DIVIDE && mock.offset == 1 && mock.mark == 1
    );
  }
  assert(serialize(&state, buffer) == 0);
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
  const int32_t whitespace[] = {' ', 0x2028};
  const int32_t broken_comment[] = {'/', '*', '\n'};
  const int32_t next[] = {'x'};
  char buffer[TREE_SITTER_SERIALIZATION_BUFFER_SIZE];
  void *state = scanner_create();
  assert(state);
  assert(!scan_one(
    state,
    &mock,
    broken_comment,
    COUNT(broken_comment),
    BLOCK_COMMENT_START
  ));
  assert(serialize(state, buffer) == 0);
  assert(scan_one(state, &mock, whitespace, COUNT(whitespace), WHITESPACE));
  unsigned length = serialize(state, buffer);
  assert(length == 6 && buffer[1] == 2);
  deserialize(state, buffer, length);
  assert(!scan_one(state, &mock, next, COUNT(next), RESTRICTED_OPERAND));
  assert(scan_one(state, &mock, next, COUNT(next), ASI) && mock.mark == 0);
  deserialize(state, buffer, length - 1);
  assert(serialize(state, buffer) == 0);
  scanner_destroy(state);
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

static void test_layout_before_new_target_reads_only_the_next_character(void) {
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
    mock.lexer.result_symbol == WHITESPACE && mock.mark == 1 && mock.offset == 1
  );
  init_mock_lexer(&mock, comment, COUNT(comment));
  assert(scan(&state, &mock.lexer, valid));
  assert(
    mock.lexer.result_symbol == BLOCK_COMMENT_START &&
    mock.mark == 2 &&
    mock.offset == 4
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

static void test_function_scope_checks_string_continuation(void) {
  struct MockLexer mock;
  const int32_t text[] =
    {'"', 'u', 's', 'e', ' ', 's', 't', 'r', 'i', 'c', 't', '"', '\n', '+'};
  ScannerState state = {0};
  assert(scan_one(&state, &mock, text, COUNT(text), FUNCTION_SCOPE));
  assert(mock.lexer.result_symbol == FUNCTION_SCOPE && mock.mark == 0);
  assert(scan_one(&state, &mock, text, COUNT(text) - 1, DIRECTIVE_SCOPE));
  assert(mock.lexer.result_symbol == DIRECTIVE_SCOPE && mock.mark == 0);
#ifdef TEST_SCRIPT
  const int32_t close[] = {'}'};
  char buffer[TREE_SITTER_SERIALIZATION_BUFFER_SIZE];
  assert(state.strict_depth == 1);
  unsigned length = serialize(&state, buffer);
  state = (ScannerState){0};
  deserialize(&state, buffer, length);
  assert(state.strict_depth == 1);
  assert(scan_one(&state, &mock, close, COUNT(close), SCOPE_END));
  assert(state.strict_depth == 0);
#endif
}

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

static void block_comment_lookahead_preserves_the_line_break(void) {
  ScannerState state = {0}, restored = {0};
  char buffer[TREE_SITTER_SERIALIZATION_BUFFER_SIZE];
  const bool valid[TOKEN_COUNT] = {[BLOCK_COMMENT_START] = true};
  const int32_t text[] = {'/', '*', '\n', '*', '/', 'x'};
  struct MockLexer mock;
  init_mock_lexer(&mock, text, COUNT(text));
  assert(scan(&state, &mock.lexer, valid));
  assert(mock.mark == 2 && mock.offset == 5);
  unsigned length = serialize(&state, buffer);
  deserialize(&restored, buffer, length);
  assert(restored.after_line_break);
}

int main(void) {
  block_comment_lookahead_preserves_the_line_break();
  test_recovery_keeps_private_names_intact();
  test_hex_lookahead_marks_only_the_prefix();
  test_a_template_escape_needs_a_character_after_the_backslash();
  test_fixed_unicode_digits_stop_before_the_next_escape();
  test_function_scope_checks_string_continuation();
  test_layout_before_new_target_reads_only_the_next_character();
  test_restoring_regexp_mode_preserves_lookahead_and_raw_nul();
  test_recovery_only_supplies_an_unambiguous_regexp_delimiter();
  test_overlapping_regexp_classes_mark_only_the_opening_slash();
  test_recovery_reuses_the_unterminated_class_lookahead();
  test_regexp_set_characters_stop_at_raw_line_terminators();
  test_rejected_tokens_preserve_the_previous_line_break();
  return 0;
}
