#include "tree_sitter/parser.h"

#include "tree_sitter/alloc.h"

#include <stdint.h>
#include <string.h>

#include "tokens.h"

static void advance(TSLexer *lexer) {
  lexer->advance(lexer, false);
}

static bool line_end(int32_t c) {
  return c == '\r' || c == '\n' || c == 0x2028 || c == 0x2029;
}

static bool whitespace(int32_t c) {
  return line_end(c) ||
    c == ' ' ||
    c == '\t' ||
    c == '\v' ||
    c == '\f' ||
    c == 0xa0 ||
    c == 0x1680 ||
    (c >= 0x2000 && c <= 0x200a) ||
    c == 0x202f ||
    c == 0x205f ||
    c == 0x3000 ||
    c == 0xfeff;
}

static unsigned identifier_kind(uint32_t c) {
  if (c < sizeof(ascii_identifier_kind)) return ascii_identifier_kind[c];
  size_t low = 0, high = sizeof(id_ranges) / sizeof(id_ranges[0]);
  while (low < high) {
    size_t mid = low + (high - low) / 2;
    if (c < id_ranges[mid].first) high = mid;
    else if (c > id_ranges[mid].last) low = mid + 1;
    else return id_ranges[mid].kind;
  }
  return 0;
}

static bool is_ascii_digit(int32_t character) {
  return character >= '0' && character <= '9';
}

static int hex_value(int32_t c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

static bool read_hex_digits(TSLexer *lexer, unsigned width, uint32_t *value) {
  *value = 0;
  for (unsigned i = 0; i < width; i++) {
    int digit = hex_value(lexer->lookahead);
    if (digit < 0) return false;
    *value = *value * 16 + (unsigned)digit;
    advance(lexer);
  }
  return true;
}

static bool read_code_point(TSLexer *lexer, uint32_t *value) {
  int digit = hex_value(lexer->lookahead);
  if (digit < 0) return false;
  *value = 0;
  do {
    if (*value <= 0x10ffff) *value = *value * 16 + (unsigned)digit;
    advance(lexer);
    digit = hex_value(lexer->lookahead);
  } while (digit >= 0);
  return *value <= 0x10ffff && lexer->lookahead == '}';
}

static bool read_unicode_escape(TSLexer *lexer, uint32_t *value) {
  if (lexer->lookahead != '{') return read_hex_digits(lexer, 4, value);
  advance(lexer);
  if (!read_code_point(lexer, value)) return false;
  advance(lexer);
  return true;
}

static bool string_escape_tail(TSLexer *lexer) {
  int32_t c = lexer->lookahead;
  advance(lexer);
  uint32_t value;
  if (c == 'x') return read_hex_digits(lexer, 2, &value);
  if (c == '\r' && lexer->lookahead == '\n') advance(lexer);
  if (c == '0' && is_ascii_digit(lexer->lookahead)) {
    advance(lexer);
    return false;
  }
  return c == '0' || !is_ascii_digit(c);
}

static bool read_identifier(TSLexer *lexer, char word[16], bool *escaped) {
  size_t length = 0;
  unsigned minimum = 2;
  *escaped = false;
  do {
    uint32_t c = (uint32_t)lexer->lookahead;
    if (c == '\\') {
      advance(lexer);
      if (lexer->lookahead != 'u') return false;
      advance(lexer);
      if (!read_unicode_escape(lexer, &c) || identifier_kind(c) < minimum)
        return false;
      *escaped = true;
    } else {
      if (identifier_kind(c) < minimum) break;
      advance(lexer);
    }
    if (length < 15) word[length++] = c < 128 ? (char)c : '?';
    minimum = 1;
  } while (!lexer->eof(lexer));
  word[length] = 0;
  return minimum == 1;
}

static bool reserved_word(const char *word) {
  for (
    size_t i = 0; i < sizeof(reserved_words) / sizeof(reserved_words[0]); ++i
  ) {
    if (strcmp(word, reserved_words[i]) == 0) return true;
  }
  return false;
}

enum RegexpMode { JAVASCRIPT, REGEXP_ORDINARY, REGEXP_U, REGEXP_V };

typedef struct {
  unsigned char mode;
  uint32_t capture_count;
  bool has_named_capture;
} RegexpState;

static bool is_octal_digit(int32_t character) {
  return character >= '0' && character <= '7';
}

static bool is_ascii_letter(int32_t character) {
  return (character >= 'A' && character <= 'Z') ||
    (character >= 'a' && character <= 'z');
}

static bool is_class_control_letter(int32_t character) {
  return is_ascii_digit(character) || character == '_';
}

static bool is_lead_surrogate(uint32_t value) {
  return value >= 0xd800 && value <= 0xdbff;
}

static bool is_trail_surrogate(uint32_t value) {
  return value >= 0xdc00 && value <= 0xdfff;
}

static bool is_one_of(const char *characters, int32_t character) {
  return character > 0 &&
    character < 128 &&
    strchr(characters, character) != NULL;
}

static void skip_ascii_digits(TSLexer *lexer) {
  while (is_ascii_digit(lexer->lookahead)) advance(lexer);
}

static bool emit(TSLexer *lexer, const bool *valid, enum Token token) {
  if (!valid[token]) return false;
  lexer->result_symbol = token;
  return true;
}

static bool scan_escape(TSLexer *lexer, const bool *valid) {
  advance(lexer);
  if (lexer->eof(lexer)) return false;
  if (lexer->lookahead == 'u') {
    advance(lexer);
    // A tagged template needs the invalid escape's range before emitting its prefix.
    lexer->mark_end(lexer);
    uint32_t value;
    if (!valid[INVALID_TEMPLATE_ESCAPE] || read_unicode_escape(lexer, &value))
      return emit(lexer, valid, STRING_UNICODE_START);
    lexer->mark_end(lexer);
  } else if (string_escape_tail(lexer)) {
    return emit(lexer, valid, SIMPLE_ESCAPE);
  }
  return emit(lexer, valid, INVALID_TEMPLATE_ESCAPE);
}

static bool expects_class_set_token(const bool *valid) {
  return valid[CLASS_SET_RAW_CHARACTER] ||
    valid[CLASS_NEGATION] ||
    valid[CLASS_INTERSECTION] ||
    valid[CLASS_SUBTRACTION];
}

static bool expects_digit_escape(const bool *valid) {
  return valid[DECIMAL_START] ||
    valid[NULL_ZERO] ||
    valid[OCTAL_ZERO] ||
    valid[OCTAL_NONZERO] ||
    valid[OCTAL_ZERO_TWO] ||
    valid[OCTAL_FOUR_TWO] ||
    valid[OCTAL_ZERO_THREE] ||
    valid[IDENTITY_SOURCE];
}

static bool expects_unicode_escape(const bool *valid) {
  return valid[UNICODE_FIXED_START] ||
    valid[UNICODE_PAIR_START] ||
    valid[UNICODE_LEAD_START] ||
    valid[UNICODE_TRAIL_START] ||
    valid[UNICODE_NON_SURROGATE_START] ||
    valid[UNICODE_CODE_POINT_START];
}

static bool expects_escaped_character(const bool *valid) {
  return valid[IDENTITY_SOURCE] ||
    valid[HEX_START] ||
    valid[CONTROL_START] ||
    valid[CLASS_CONTROL_START] ||
    valid[NAMED_REFERENCE_START];
}

static bool expects_pattern(const bool *valid) {
  return valid[RX_NUL] ||
    valid[RX_CLOSE] ||
    valid[RX_CLOSE_WITH_FLAGS] ||
    valid[UNICODE_PAIR_SEPARATOR] ||
    valid[LITERAL_BACKSLASH] ||
    valid[CLASS_LITERAL_BACKSLASH] ||
    valid[QUANTIFIER_OPEN] ||
    valid[LITERAL_OPEN_BRACE] ||
    expects_class_set_token(valid) ||
    expects_digit_escape(valid) ||
    expects_unicode_escape(valid) ||
    expects_escaped_character(valid);
}

// Without a pattern token, only layout and shared punctuation fit a pattern.
static bool expects_javascript(const bool *valid) {
  static const enum Token shared[] = {
    WHITESPACE,
    COMMENT,
    END_LINE_BREAK,
    CALL,
    ASSIGN,
    COMMA,
    BRACKET,
    BRACE,
    STAR,
    DIVIDE,
  };
  bool tokens[TOKEN_COUNT];
  memcpy(tokens, valid, sizeof tokens);
  for (unsigned i = 0; i < sizeof shared / sizeof *shared; ++i)
    tokens[shared[i]] = false;
  return memchr(tokens, true, sizeof tokens) != NULL;
}

static unsigned read_decimal_digit(TSLexer *lexer) {
  unsigned digit = (unsigned)(lexer->lookahead - '0');
  advance(lexer);
  return digit;
}

static bool scan_digit_escape(
  const RegexpState *scanner,
  TSLexer *lexer,
  const bool *valid
) {
  unsigned first = read_decimal_digit(lexer);
  lexer->mark_end(lexer);
  if (first == 0 && !is_ascii_digit(lexer->lookahead))
    return emit(lexer, valid, NULL_ZERO);
  if (scanner->mode != REGEXP_ORDINARY)
    return first != 0 && emit(lexer, valid, DECIMAL_START);

  uint64_t decimal = first;
  unsigned octal_length = first <= 7 ? 1 : 0;
  unsigned octal_limit = first <= 3 ? 3 : 2;
  while (
    octal_length &&
    octal_length < octal_limit &&
    is_octal_digit(lexer->lookahead)
  ) {
    decimal = decimal * 10 + read_decimal_digit(lexer);
    octal_length++;
  }
  if (first != 0 && valid[DECIMAL_START]) {
    while (
      decimal <= scanner->capture_count && is_ascii_digit(lexer->lookahead)
    )
      decimal = decimal * 10 + read_decimal_digit(lexer);
    if (decimal <= scanner->capture_count)
      return emit(lexer, valid, DECIMAL_START);
  }
  if (octal_length == 0) return emit(lexer, valid, IDENTITY_SOURCE);
  enum Token token = octal_length == 3 ? OCTAL_ZERO_THREE
    : octal_length == 2 ? (first <= 3 ? OCTAL_ZERO_TWO : OCTAL_FOUR_TWO)
    : first == 0        ? OCTAL_ZERO
                        : OCTAL_NONZERO;
  return emit(lexer, valid, token);
}

static bool scan_interval_tail(TSLexer *lexer) {
  if (!is_ascii_digit(lexer->lookahead)) return false;
  skip_ascii_digits(lexer);
  if (lexer->lookahead == '}') return true;
  if (lexer->lookahead != ',') return false;
  advance(lexer);
  skip_ascii_digits(lexer);
  return lexer->lookahead == '}';
}

static bool scan_brace(TSLexer *lexer, const bool *valid) {
  advance(lexer);
  lexer->mark_end(lexer);
  bool complete = scan_interval_tail(lexer);
  return emit(lexer, valid, complete ? QUANTIFIER_OPEN : LITERAL_OPEN_BRACE);
}

static bool scan_trail_surrogate_escape(TSLexer *lexer) {
  if (lexer->lookahead != '\\') return false;
  advance(lexer);
  if (lexer->lookahead != 'u') return false;
  advance(lexer);
  uint32_t value;
  return read_hex_digits(lexer, 4, &value) && is_trail_surrogate(value);
}

static bool scan_unicode_escape(TSLexer *lexer, const bool *valid) {
  advance(lexer);
  lexer->mark_end(lexer);
  uint32_t value;
  if (lexer->lookahead == '{' && valid[UNICODE_CODE_POINT_START])
    return read_unicode_escape(lexer, &value) &&
      emit(lexer, valid, UNICODE_CODE_POINT_START);
  if (!read_hex_digits(lexer, 4, &value))
    return emit(lexer, valid, IDENTITY_SOURCE);
  if (valid[UNICODE_FIXED_START])
    return emit(lexer, valid, UNICODE_FIXED_START);
  if (is_lead_surrogate(value))
    return emit(
      lexer,
      valid,
      scan_trail_surrogate_escape(lexer) ? UNICODE_PAIR_START
                                         : UNICODE_LEAD_START
    );
  return emit(
    lexer,
    valid,
    is_trail_surrogate(value) ? UNICODE_TRAIL_START
                              : UNICODE_NON_SURROGATE_START
  );
}

static bool scan_pair_separator(TSLexer *lexer, const bool *valid) {
  advance(lexer);
  if (lexer->lookahead != 'u') return false;
  advance(lexer);
  lexer->mark_end(lexer);
  return emit(lexer, valid, UNICODE_PAIR_SEPARATOR);
}

static bool scan_literal_backslash(TSLexer *lexer, const bool *valid) {
  advance(lexer);
  lexer->mark_end(lexer);
  if (lexer->lookahead != 'c') return false;
  advance(lexer);
  if (is_ascii_letter(lexer->lookahead)) return false;
  bool in_class = valid[CLASS_LITERAL_BACKSLASH];
  if (in_class && is_class_control_letter(lexer->lookahead)) return false;
  return emit(
    lexer,
    valid,
    in_class ? CLASS_LITERAL_BACKSLASH : LITERAL_BACKSLASH
  );
}

static bool scan_escaped_character(
  const RegexpState *scanner,
  TSLexer *lexer,
  const bool *valid
) {
  const int32_t c = lexer->lookahead;
  advance(lexer);
  lexer->mark_end(lexer);
  if (c == 'c') {
    if (is_ascii_letter(lexer->lookahead))
      return emit(lexer, valid, CONTROL_START);
    return is_class_control_letter(lexer->lookahead) &&
      emit(lexer, valid, CLASS_CONTROL_START);
  }
  if (c == 'x' && hex_value(lexer->lookahead) >= 0) {
    advance(lexer);
    if (hex_value(lexer->lookahead) >= 0) return emit(lexer, valid, HEX_START);
  }
  if (
    c == 'k' && (scanner->mode != REGEXP_ORDINARY || scanner->has_named_capture)
  )
    return lexer->lookahead == '<' && emit(lexer, valid, NAMED_REFERENCE_START);
  return !is_one_of("bdDsSwWfnrtv", c) && emit(lexer, valid, IDENTITY_SOURCE);
}

static bool scan_class_set_character(TSLexer *lexer, const bool *valid) {
  const int32_t first = lexer->lookahead;
  advance(lexer);
  lexer->mark_end(lexer);
  if (first == '^' && valid[CLASS_NEGATION])
    return emit(lexer, valid, CLASS_NEGATION);
  if (first == '-' && lexer->lookahead == '-') {
    advance(lexer);
    lexer->mark_end(lexer);
    return emit(lexer, valid, CLASS_SUBTRACTION);
  }
  if (is_one_of("&!#$%*+,.:;<=>?@^`~", first) && lexer->lookahead == first) {
    if (first != '&') return false;
    advance(lexer);
    lexer->mark_end(lexer);
    return lexer->lookahead != '&' && emit(lexer, valid, CLASS_INTERSECTION);
  }
  return !is_one_of("()[]{}/-\\|", first) &&
    emit(lexer, valid, CLASS_SET_RAW_CHARACTER);
}

static bool
scan_regexp(RegexpState *scanner, TSLexer *lexer, const bool *valid) {
  if (lexer->eof(lexer)) return false;
  const int32_t c = lexer->lookahead;
  if (c == 0 && valid[RX_NUL]) {
    advance(lexer);
    lexer->result_symbol = RX_NUL;
    return true;
  }
  if (c == '/' && (valid[RX_CLOSE] || valid[RX_CLOSE_WITH_FLAGS])) {
    advance(lexer);
    enum Token close = identifier_kind((uint32_t)lexer->lookahead)
      ? RX_CLOSE_WITH_FLAGS
      : RX_CLOSE;
    if (!emit(lexer, valid, close)) return false;
    *scanner = (RegexpState){0};
    return true;
  }
  if (scanner->mode == REGEXP_V && c != '\\' && expects_class_set_token(valid))
    return scan_class_set_character(lexer, valid);
  if (c == '\\') {
    if (valid[UNICODE_PAIR_SEPARATOR]) return scan_pair_separator(lexer, valid);
    if (valid[LITERAL_BACKSLASH] || valid[CLASS_LITERAL_BACKSLASH])
      return scan_literal_backslash(lexer, valid);
  }
  if (c == '{' && (valid[QUANTIFIER_OPEN] || valid[LITERAL_OPEN_BRACE]))
    return scan_brace(lexer, valid);
  if (is_ascii_digit(c) && expects_digit_escape(valid))
    return scan_digit_escape(scanner, lexer, valid);
  if (c == 'u' && expects_unicode_escape(valid))
    return scan_unicode_escape(lexer, valid);
  return expects_escaped_character(valid) &&
    scan_escaped_character(scanner, lexer, valid);
}

typedef struct {
  RegexpState regexp;
  bool after_line_break;
} ScannerState;

static bool open_regexp(RegexpState *state, TSLexer *lexer, const bool *valid) {
  if (!valid[RX_OPEN_ORDINARY] && !valid[RX_OPEN_U] && !valid[RX_OPEN_V])
    return false;
  lexer->mark_end(lexer);
  RegexpState next = {.mode = REGEXP_ORDINARY};
  bool in_class = false;
  while (in_class || lexer->lookahead != '/') {
    int32_t c = lexer->lookahead;
    if (lexer->eof(lexer) || line_end(c)) return false;
    advance(lexer);
    if (c == '\\') {
      if (lexer->eof(lexer) || line_end(lexer->lookahead)) return false;
      advance(lexer);
    } else if (in_class) {
      if (c == ']') in_class = false;
    } else if (c == '[') {
      in_class = true;
    } else if (c == '(') {
      bool capture = lexer->lookahead != '?';
      if (!capture) {
        advance(lexer);
        if (lexer->lookahead == '<') {
          advance(lexer);
          capture = lexer->lookahead != '=' && lexer->lookahead != '!';
          next.has_named_capture |= capture;
        }
      }
      if (capture && next.capture_count < UINT32_MAX) next.capture_count++;
    }
  }
  advance(lexer);
  unsigned flags = 0;
  while (identifier_kind((uint32_t)lexer->lookahead)) {
    int32_t c = lexer->lookahead;
    static const char letters[] = "dgimsuvy";
    if (c > 127) return false;
    const char *flag = strchr(letters, c);
    if (!flag) return false;
    unsigned bit = 1u << (flag - letters);
    if (flags & bit) return false;
    flags |= bit;
    if (c == 'u' || c == 'v') {
      if (next.mode != REGEXP_ORDINARY) return false;
      next.mode = c == 'u' ? REGEXP_U : REGEXP_V;
    }
    advance(lexer);
  }
  enum Token symbol = next.mode == REGEXP_V ? RX_OPEN_V
    : next.mode == REGEXP_U                 ? RX_OPEN_U
                                            : RX_OPEN_ORDINARY;
  if (!emit(lexer, valid, symbol)) return false;
  *state = next;
  return true;
}

static bool string_token(TSLexer *lexer, const bool *valid) {
  enum Token token = valid[SINGLE_STRING] ? SINGLE_STRING : DOUBLE_STRING;
  if (!valid[token]) return false;
  int32_t quote = token == SINGLE_STRING ? '\'' : '"';
  bool content = false;
  while (
    !lexer->eof(lexer) &&
    lexer->lookahead != quote &&
    lexer->lookahead != '\\' &&
    lexer->lookahead != '\n' &&
    lexer->lookahead != '\r'
  ) {
    advance(lexer);
    content = true;
  }
  lexer->result_symbol = token;
  return content;
}

static bool template_token(TSLexer *lexer) {
  bool content = false;
  while (
    !lexer->eof(lexer) && lexer->lookahead != '`' && lexer->lookahead != '\\'
  ) {
    if (lexer->lookahead == '$') {
      advance(lexer);
      if (lexer->lookahead == '{') break;
    } else {
      advance(lexer);
    }
    lexer->mark_end(lexer);
    content = true;
  }
  lexer->result_symbol = TEMPLATE_CHARS;
  return content;
}

void *tree_sitter_javascript_external_scanner_create(void) {
  return ts_calloc(1, sizeof(ScannerState));
}
void tree_sitter_javascript_external_scanner_destroy(void *payload) {
  ts_free(payload);
}
unsigned
tree_sitter_javascript_external_scanner_serialize(void *payload, char *buffer) {
  const ScannerState *scanner = payload;
  if (!scanner) return 0;
  const RegexpState *state = &scanner->regexp;
  if (state->mode == JAVASCRIPT && !scanner->after_line_break) return 0;
  buffer[0] = (char)state->mode;
  buffer[1] =
    (char)(state->has_named_capture | (scanner->after_line_break << 1));
  for (unsigned i = 0; i < 4; ++i)
    buffer[2 + i] = (char)(state->capture_count >> (8 * i));
  return 6;
}
void tree_sitter_javascript_external_scanner_deserialize(
  void *payload,
  const char *buffer,
  unsigned length
) {
  ScannerState *scanner = payload;
  if (!scanner) return;
  *scanner = (ScannerState){0};
  RegexpState *state = &scanner->regexp;
  if (length != 6 || (unsigned char)buffer[0] > REGEXP_V) return;
  state->mode = (unsigned char)buffer[0];
  state->has_named_capture = (buffer[1] & 1) != 0;
  scanner->after_line_break = (buffer[1] & 2) != 0;
  for (unsigned i = 0; i < 4; ++i)
    state->capture_count |= (uint32_t)(unsigned char)buffer[2 + i] << (8 * i);
}

static void consume_line_comment(TSLexer *lexer) {
  do {
    advance(lexer);
  } while (!line_end(lexer->lookahead) && !lexer->eof(lexer));
}

static bool comment_tail(TSLexer *lexer, bool *newline) {
  if (lexer->lookahead == '/') {
    consume_line_comment(lexer);
    return true;
  }
  advance(lexer);
  bool star = false;
  while (!lexer->eof(lexer)) {
    int32_t c = lexer->lookahead;
    advance(lexer);
    if (star && c == '/') return true;
    star = c == '*';
    *newline |= line_end(c);
  }
  return false;
}

static bool skip_layout(TSLexer *lexer, bool same_line) {
  for (;;) {
    while (whitespace(lexer->lookahead)) {
      if (same_line && line_end(lexer->lookahead)) return false;
      advance(lexer);
    }
    if (lexer->lookahead != '/') return true;
    advance(lexer);
    if (lexer->lookahead != '*' && lexer->lookahead != '/') return false;
    bool newline = false;
    if (!comment_tail(lexer, &newline) || (same_line && newline)) return false;
  }
}

static bool expression_word(const char *word) {
  static const char *const starters[] = {
    "await",
    "yield",
    "delete",
    "void",
    "typeof",
    "new",
    "this",
    "super",
    "true",
    "false",
    "null",
    "import",
  };
  for (size_t i = 0; i < sizeof(starters) / sizeof(starters[0]); i++) {
    if (strcmp(word, starters[i]) == 0) return true;
  }
  return !reserved_word(word);
}

static bool next_word(TSLexer *lexer, const char *expected, bool same_line) {
  if (!skip_layout(lexer, same_line)) return false;
  for (; *expected; expected++) {
    if (lexer->lookahead != *expected) return false;
    advance(lexer);
  }
  return lexer->lookahead != '\\' &&
    !identifier_kind((uint32_t)lexer->lookahead);
}

static bool continuation(
  const bool *valid,
  const char *token,
  int32_t first,
  bool word,
  bool escaped
) {
  // After get, set or static, any class element name can continue across a line break.
  if (
    valid[PRIVATE_IDENTIFIER] &&
    (word ||
      is_ascii_digit(first) ||
      first == '#' ||
      first == '\'' ||
      first == '"' ||
      !strcmp(token, ".0"))
  )
    return true;
  if (word) {
    if (escaped) return false;
    if (!strcmp(token, "with")) return valid[WITH];
    if (!strcmp(token, "from")) return valid[FROM];
    // The for headers that distinguish 'in' from 'instanceof' do not permit ASI.
    return (!strcmp(token, "in") || !strcmp(token, "instanceof")) &&
      valid[INSTANCEOF];
  }
  static const struct {
    const char *text;
    enum Token symbol;
  } contextual[] = {
    {"(", CALL},
    {"[", BRACKET},
    {"{", BRACE},
    // Optional chains also continue before a template, where tagging is an early error.
    {"`", CALL},
    {"*", STAR},
    {"/", DIVIDE},
    {"+", PLUS},
    {"-", MINUS},
    {"?.", OPTIONAL_CHAIN_OPERATOR},
    {",", COMMA},
    {"=", ASSIGN},
  };
  for (size_t i = 0; i < sizeof(contextual) / sizeof(contextual[0]); i++) {
    if (strcmp(token, contextual[i].text) == 0)
      return valid[contextual[i].symbol];
  }
  for (size_t i = 0; i < sizeof(punctuators) / sizeof(punctuators[0]); i++) {
    if (strcmp(token, punctuators[i]) == 0) return true;
  }
  return false;
}

static bool punctuation_prefix(const char *prefix) {
  static const char *const special[] = {"++", "--", "=>", "?."};
  size_t n = strlen(prefix);
  for (size_t i = 0; i < sizeof(special) / sizeof(special[0]); i++) {
    if (strncmp(special[i], prefix, n) == 0) return true;
  }
  for (size_t i = 0; i < sizeof(punctuators) / sizeof(punctuators[0]); i++) {
    if (strncmp(punctuators[i], prefix, n) == 0) return true;
  }
  return false;
}

static void
read_punctuation(TSLexer *lexer, char text[16], bool check_continuation) {
  int32_t first = lexer->lookahead;
  text[0] = first > 0 && first < 128 ? (char)first : '\1';
  advance(lexer);
  if (!check_continuation && !is_one_of("+-=?", first)) return;
  for (
    size_t i = 1; i < 4 && lexer->lookahead > 0 && lexer->lookahead < 128; i++
  ) {
    text[i] = (char)lexer->lookahead;
    if (!punctuation_prefix(text)) {
      text[i] = '\0';
      break;
    }
    advance(lexer);
  }
  if (strcmp(text, ".") == 0 && is_ascii_digit(lexer->lookahead)) text[1] = '0';
  if (strcmp(text, "?.") == 0 && is_ascii_digit(lexer->lookahead))
    text[1] = '\0';
}

static bool scan_digit_run(TSLexer *lexer, enum Token token, int radix) {
  int digit = hex_value(lexer->lookahead);
  if (digit < 0 || digit >= radix) return false;
  do {
    advance(lexer);
    digit = hex_value(lexer->lookahead);
  } while (digit >= 0 && digit < radix);
  lexer->mark_end(lexer);
  lexer->result_symbol = token;
  return true;
}

static bool numeric_marker(TSLexer *lexer, enum Token token) {
  advance(lexer);
  lexer->mark_end(lexer);
  lexer->result_symbol = token;
  return true;
}

// Layout cannot precede a required run of digits, but `new .` shares its state
// with the fraction of `new .5`, so layout there may still lead to `target`.
// Each layout token checks only the next character, keeping a long run linear.
static bool allows_layout(TSLexer *lexer, const bool *valid) {
  int32_t c = lexer->lookahead;
  return !valid[DECIMAL_RUN] || c == 't' || c == '/' || whitespace(c);
}

static bool
scan_boundary(ScannerState *state, TSLexer *lexer, const bool *valid) {
  if (valid[MODULE_START]) {
    lexer->mark_end(lexer);
    lexer->result_symbol = MODULE_START;
    if (lexer->lookahead == '#') {
      advance(lexer);
      if (lexer->lookahead == '!') {
        consume_line_comment(lexer);
        lexer->mark_end(lexer);
        lexer->result_symbol = HASHBANG_COMMENT;
      }
    }
    return true;
  }
  if (valid[HEX_RUN]) return scan_digit_run(lexer, HEX_RUN, 16);
  if (valid[OCTAL_RUN]) return scan_digit_run(lexer, OCTAL_RUN, 8);
  if (valid[BINARY_RUN]) return scan_digit_run(lexer, BINARY_RUN, 2);
  int32_t first = lexer->lookahead;
  if (valid[DECIMAL_RUN] && is_ascii_digit(first))
    return scan_digit_run(lexer, DECIMAL_RUN, 10);
  if (valid[NUMERIC_SEPARATOR] && first == '_')
    return numeric_marker(lexer, NUMERIC_SEPARATOR);
  if (valid[EXPONENT_LOWER] && first == 'e')
    return numeric_marker(lexer, EXPONENT_LOWER);
  if (valid[EXPONENT_UPPER] && first == 'E')
    return numeric_marker(lexer, EXPONENT_UPPER);
  if (valid[WORD_BOUNDARY] || valid[DECIMAL_INTEGER_END]) {
    lexer->result_symbol =
      valid[DECIMAL_INTEGER_END] ? DECIMAL_INTEGER_END : WORD_BOUNDARY;
    lexer->mark_end(lexer);
    return !(valid[DECIMAL_INTEGER_END] && first == '.') &&
      first != '\\' &&
      identifier_kind((uint32_t)first) != 2 &&
      !is_ascii_digit(first);
  }
  bool eof = lexer->eof(lexer);
  if (whitespace(first)) {
    do {
      state->after_line_break |= line_end(lexer->lookahead);
      advance(lexer);
    } while (whitespace(lexer->lookahead));
    lexer->mark_end(lexer);
    return allows_layout(lexer, valid) && emit(lexer, valid, WHITESPACE);
  }
  lexer->mark_end(lexer);
  char text[16] = {0};
  bool escaped = false;
  bool word = identifier_kind((uint32_t)first) == 2 || first == '\\';
  if (first == '/') {
    advance(lexer);
    if (lexer->lookahead == '/' || lexer->lookahead == '*') {
      if (!valid[COMMENT] || !comment_tail(lexer, &state->after_line_break))
        return false;
      lexer->mark_end(lexer);
      return allows_layout(lexer, valid) && emit(lexer, valid, COMMENT);
    }
    text[0] = '/';
  } else if (word) {
    if (!read_identifier(lexer, text, &escaped)) return false;
  } else if (!eof) {
    if (first == '#' && valid[PRIVATE_IDENTIFIER]) {
      advance(lexer);
      if (!read_identifier(lexer, text, &escaped)) return false;
      lexer->mark_end(lexer);
      return emit(lexer, valid, PRIVATE_IDENTIFIER);
    }
    read_punctuation(lexer, text, state->after_line_break && valid[ASI]);
  }

  bool newline = state->after_line_break;
  bool postfix = strcmp(text, "++") == 0 || strcmp(text, "--") == 0;
  bool arrow = strcmp(text, "=>") == 0;
  if (first != ';' && emit(lexer, valid, DO_SEMICOLON)) return true;
  if (
    valid[ASI] &&
    first != ';' &&
    (first == '}' ||
      eof ||
      (newline && !continuation(valid, text, first, word, escaped)))
  ) {
    lexer->result_symbol = ASI;
    return true;
  }
  bool restricted_operand = valid[RESTRICTED_OPERAND] &&
    !eof &&
    (word || is_ascii_digit(first) || is_one_of("([{#!~*/+-'\"`.", first));
  if (newline) {
    if (
      restricted_operand ||
      arrow ||
      (postfix && (valid[POSTFIX_INCREMENT] || valid[POSTFIX_DECREMENT]))
    )
      return false;
    if (emit(lexer, valid, END_LINE_BREAK)) return true;
  } else if (restricted_operand) {
    return emit(lexer, valid, RESTRICTED_OPERAND);
  }
  if (first != '{' && !eof && emit(lexer, valid, CONCISE_START)) return true;

  bool async = word && !escaped && strcmp(text, "async") == 0;
  if (valid[FOR_OF_START] || valid[FOR_ASYNC_OF_START]) {
    bool async_of = async && next_word(lexer, "of", false);
    return emit(lexer, valid, async_of ? FOR_ASYNC_OF_START : FOR_OF_START);
  }
  if (async && (valid[ASYNC_DECLARATION_START] || valid[EXPRESSION_START])) {
    return emit(
      lexer,
      valid,
      next_word(lexer, "function", true) ? ASYNC_DECLARATION_START
                                         : EXPRESSION_START
    );
  }
  if (valid[DEFAULT_EXPRESSION_START] || valid[DEFAULT_DECLARATION_START]) {
    bool declaration = word &&
      (!strcmp(text, "function") ||
        !strcmp(text, "class") ||
        (async && next_word(lexer, "function", true)));
    return emit(
      lexer,
      valid,
      declaration ? DEFAULT_DECLARATION_START : DEFAULT_EXPRESSION_START
    );
  }
  if (valid[EXPRESSION_START]) {
    bool starts = word
      ? expression_word(text)
      : is_ascii_digit(first) || is_one_of("([#!~+-'\"/`.", first);
    if (starts && word && !strcmp(text, "import")) {
      starts = skip_layout(lexer, false) &&
        (lexer->lookahead == '(' || lexer->lookahead == '.');
    }
    if (starts) return emit(lexer, valid, EXPRESSION_START);
  }
  if (async && valid[ASYNC_MODIFIER]) {
    lexer->mark_end(lexer);
    return skip_layout(lexer, true) && emit(lexer, valid, ASYNC_MODIFIER);
  }
  if (first == '/') return open_regexp(&state->regexp, lexer, valid);
  lexer->mark_end(lexer);
  if (escaped) {
    if (reserved_word(text))
      return emit(lexer, valid, ESCAPED_RESERVED_IDENTIFIER);
    if (!strcmp(text, "eval") || !strcmp(text, "arguments"))
      return emit(lexer, valid, ESCAPED_STRICT_NAME);
    return emit(lexer, valid, ESCAPED_IDENTIFIER);
  }
  if (!strcmp(text, "?.")) return emit(lexer, valid, OPTIONAL_CHAIN_OPERATOR);
  if (arrow) return emit(lexer, valid, ARROW);
  bool plus = first == '+';
  if (postfix)
    return emit(lexer, valid, plus ? POSTFIX_INCREMENT : POSTFIX_DECREMENT);
  if ((plus || first == '-') && text[1] == 0)
    return emit(lexer, valid, plus ? PLUS : MINUS);
  return false;
}

static bool
scan_javascript(ScannerState *scanner, TSLexer *lexer, const bool *valid) {
  if (valid[ERROR_SENTINEL]) return false;
  if (scanner->regexp.mode != JAVASCRIPT) {
    if (expects_pattern(valid))
      return scan_regexp(&scanner->regexp, lexer, valid);
    // Error recovery can leave a pattern before its closing slash.
    if (!expects_javascript(valid)) return false;
    scanner->regexp = (RegexpState){0};
  }
  if (valid[SIMPLE_ESCAPE] && lexer->lookahead == '\\')
    return scan_escape(lexer, valid);
  if (valid[TEMPLATE_CHARS]) return template_token(lexer);
  if (valid[SIMPLE_ESCAPE]) return string_token(lexer, valid);
  uint32_t value;
  if (valid[HEX4_DIGITS])
    return read_hex_digits(lexer, 4, &value) && emit(lexer, valid, HEX4_DIGITS);
  if (valid[CODE_POINT])
    return read_code_point(lexer, &value) && emit(lexer, valid, CODE_POINT);
  bool matched = scan_boundary(scanner, lexer, valid);
  if (lexer->lookahead >= 0x80) advance(lexer);
  return matched;
}

bool tree_sitter_javascript_external_scanner_scan(
  void *payload,
  TSLexer *lexer,
  const bool *valid
) {
  ScannerState *scanner = payload;
  if (!scanner) return false;
  ScannerState next = *scanner;
  if (!scan_javascript(&next, lexer, valid)) return false;
  if (lexer->result_symbol != WHITESPACE && lexer->result_symbol != COMMENT)
    next.after_line_break = false;
  *scanner = next;
  return true;
}
