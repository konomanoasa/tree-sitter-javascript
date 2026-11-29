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

#include "../src/scanner.c"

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
  return tree_sitter_javascript_external_scanner_scan(
    state,
    &mock->lexer,
    valid
  );
}

static void test_restoring_regexp_mode_preserves_lookahead_and_raw_nul(void) {
  struct MockLexer mock;
  const int32_t pattern[] = {'/', '(', '?', '<', 'x', '>', 'a', ')', '/', 'v'};
  const int32_t nul[] = {0};
  const int32_t close[] = {'/', 'v'};
  char buffer[TREE_SITTER_SERIALIZATION_BUFFER_SIZE];
  void *state = tree_sitter_javascript_external_scanner_create();
  assert(state);
  assert(scan_one(state, &mock, pattern, COUNT(pattern), RX_OPEN_V));
  assert(mock.mark == 1 && mock.offset == COUNT(pattern));
  unsigned length =
    tree_sitter_javascript_external_scanner_serialize(state, buffer);
  assert(
    length == 6 && buffer[0] == REGEXP_V && buffer[1] == 1 && buffer[2] == 1
  );
  tree_sitter_javascript_external_scanner_destroy(state);
  state = tree_sitter_javascript_external_scanner_create();
  assert(state);
  tree_sitter_javascript_external_scanner_deserialize(state, buffer, length);
  assert(!scan_one(state, &mock, NULL, 0, RX_NUL));
  assert(scan_one(state, &mock, nul, COUNT(nul), RX_NUL) && mock.offset == 1);
  assert(
    scan_one(state, &mock, close, COUNT(close), RX_CLOSE_WITH_FLAGS) &&
    mock.offset == 1
  );
  assert(tree_sitter_javascript_external_scanner_serialize(state, buffer) == 0);
  tree_sitter_javascript_external_scanner_destroy(state);
}

static void test_rejected_tokens_preserve_the_previous_line_break(void) {
  struct MockLexer mock;
  const int32_t whitespace[] = {' ', 0x2028};
  const int32_t broken_comment[] = {'/', '*', '\n'};
  const int32_t next[] = {'x'};
  char buffer[TREE_SITTER_SERIALIZATION_BUFFER_SIZE];
  void *state = tree_sitter_javascript_external_scanner_create();
  assert(state);
  assert(
    !scan_one(state, &mock, broken_comment, COUNT(broken_comment), COMMENT)
  );
  assert(tree_sitter_javascript_external_scanner_serialize(state, buffer) == 0);
  assert(scan_one(state, &mock, whitespace, COUNT(whitespace), WHITESPACE));
  unsigned length =
    tree_sitter_javascript_external_scanner_serialize(state, buffer);
  assert(length == 6 && buffer[1] == 2);
  tree_sitter_javascript_external_scanner_deserialize(state, buffer, length);
  assert(!scan_one(state, &mock, next, COUNT(next), RESTRICTED_OPERAND));
  assert(scan_one(state, &mock, next, COUNT(next), ASI) && mock.mark == 0);
  tree_sitter_javascript_external_scanner_deserialize(
    state,
    buffer,
    length - 1
  );
  assert(tree_sitter_javascript_external_scanner_serialize(state, buffer) == 0);
  tree_sitter_javascript_external_scanner_destroy(state);
}

static void test_a_template_escape_needs_a_character_after_the_backslash(void) {
  const int32_t backslash[] = {'\\'};
  const bool valid[TOKEN_COUNT] = {
    [TEMPLATE_CHARS] = true,
    [TEMPLATE_ESCAPE] = true,
    [INVALID_TEMPLATE_ESCAPE] = true,
  };
  ScannerState state = {0};
  struct MockLexer mock;
  init_mock_lexer(&mock, backslash, COUNT(backslash));
  assert(
    !tree_sitter_javascript_external_scanner_scan(&state, &mock.lexer, valid)
  );
}

int main(void) {
  test_a_template_escape_needs_a_character_after_the_backslash();
  test_restoring_regexp_mode_preserves_lookahead_and_raw_nul();
  test_rejected_tokens_preserve_the_previous_line_break();
  return 0;
}
