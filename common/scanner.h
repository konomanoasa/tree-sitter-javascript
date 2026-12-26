#ifndef TREE_SITTER_JAVASCRIPT_SCANNER_H
#define TREE_SITTER_JAVASCRIPT_SCANNER_H

#include <stdint.h>
#include <string.h>

#ifdef ECMASCRIPT_SCRIPT
#include "../js_script/src/tokens.h"
#include "../js_script/src/tree_sitter/parser.h"
#else
#include "../src/tokens.h"
#include "../src/tree_sitter/parser.h"
#endif

#define LENGTH(array) (sizeof(array) / sizeof((array)[0]))

static inline void advance(TSLexer *lexer) {
  lexer->advance(lexer, false);
}

static inline bool take(TSLexer *lexer, int32_t c) {
  if (lexer->lookahead != c) return false;
  advance(lexer);
  return true;
}

static inline bool at_eof(TSLexer *lexer) {
  return lexer->lookahead == 0 && lexer->eof(lexer);
}

static inline bool source_character(TSLexer *lexer) {
  return lexer->lookahead >= 0 && !at_eof(lexer);
}

static inline bool line_end(int32_t c) {
  return c == '\r' || c == '\n' || c == 0x2028 || c == 0x2029;
}

static inline bool whitespace(int32_t c) {
  if (c < 0xa0) return c == ' ' || (c >= '\t' && c <= '\r');
  return c == 0xa0 ||
    c == 0x1680 ||
    (c >= 0x2000 && c <= 0x200a) ||
    c == 0x2028 ||
    c == 0x2029 ||
    c == 0x202f ||
    c == 0x205f ||
    c == 0x3000 ||
    c == 0xfeff;
}

static inline unsigned identifier_kind(uint32_t c) {
  if (c < LENGTH(ascii_identifier_kind)) return ascii_identifier_kind[c];
  size_t low = 0, high = LENGTH(id_ranges);
  while (low < high) {
    size_t mid = low + (high - low) / 2;
    if (c < id_ranges[mid].first) high = mid;
    else if (c > id_ranges[mid].last) low = mid + 1;
    else return id_ranges[mid].kind;
  }
  return 0;
}

static inline bool is_ascii_digit(int32_t character) {
  return character >= '0' && character <= '9';
}

static inline int hex_value(int32_t c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

static inline bool
read_hex_digits(TSLexer *lexer, unsigned width, uint32_t *value) {
  *value = 0;
  for (unsigned i = 0; i < width; i++) {
    int digit = hex_value(lexer->lookahead);
    if (digit < 0) return false;
    *value = *value * 16 + (unsigned)digit;
    advance(lexer);
  }
  return true;
}

static inline bool read_code_point(TSLexer *lexer, uint32_t *value) {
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

static inline bool read_unicode_escape(TSLexer *lexer, uint32_t *value) {
  if (lexer->lookahead != '{') return read_hex_digits(lexer, 4, value);
  advance(lexer);
  if (!read_code_point(lexer, value)) return false;
  advance(lexer);
  return true;
}

static inline bool is_lead_surrogate(uint32_t value) {
  return value >= 0xd800 && value <= 0xdbff;
}

static inline bool is_trail_surrogate(uint32_t value) {
  return value >= 0xdc00 && value <= 0xdfff;
}

static inline uint32_t take_scalar(TSLexer *lexer) {
  uint32_t c = (uint32_t)lexer->lookahead;
  advance(lexer);
  if (is_lead_surrogate(c) && is_trail_surrogate((uint32_t)lexer->lookahead)) {
    c = 0x10000 + ((c - 0xd800) << 10) + (uint32_t)lexer->lookahead - 0xdc00;
    advance(lexer);
  }
  return c;
}

static inline bool string_escape_tail(TSLexer *lexer) {
  int32_t c = (int32_t)take_scalar(lexer);
  if (c == '\r') take(lexer, '\n');
  if (c == '0' && is_ascii_digit(lexer->lookahead)) {
    advance(lexer);
    return false;
  }
  return c == '0' || !is_ascii_digit(c);
}

static inline uint32_t lookahead_scalar(TSLexer *lexer) {
  uint32_t c = (uint32_t)lexer->lookahead;
  return is_lead_surrogate(c) ? take_scalar(lexer) : c;
}

static inline bool starts_supplementary(int32_t c) {
  return c > 0xffff || is_lead_surrogate((uint32_t)c);
}

static inline bool surrogate_or_supplementary(int32_t c) {
  return starts_supplementary(c) || is_trail_surrogate((uint32_t)c);
}

static inline bool identifier_candidate(int32_t c) {
  return c == '\\' ||
    starts_supplementary(c) ||
    identifier_kind((uint32_t)c) == 2;
}

typedef struct {
  int32_t first;
  char text[16];
  bool after_line_break;
  bool spaced;
  bool eof;
  bool comment;
  bool word;
  bool external;
  bool has_escape;
} Lexeme;

static inline bool read_word(TSLexer *lexer, Lexeme *lexeme) {
  size_t length = 0;
  unsigned minimum = 2;
  do {
    uint32_t c = (uint32_t)lexer->lookahead;
    if (c == '\\') {
      advance(lexer);
      if (
        !take(lexer, 'u') ||
        !read_unicode_escape(lexer, &c) ||
        identifier_kind(c) < minimum
      )
        return false;
      lexeme->external = lexeme->has_escape = true;
    } else if (starts_supplementary((int32_t)c)) {
      c = take_scalar(lexer);
      if (identifier_kind(c) < minimum) return false;
      lexeme->external = true;
    } else {
      if (identifier_kind(c) < minimum) break;
      advance(lexer);
    }
    if (length < 15) lexeme->text[length++] = c < 128 ? (char)c : '\1';
    minimum = 1;
  } while (!at_eof(lexer));
  return minimum == 1;
}

static inline bool
read_name_text(TSLexer *lexer, unsigned minimum, bool any_supplementary) {
  bool any = false;
  while (!at_eof(lexer)) {
    int32_t c = lexer->lookahead;
    if (!starts_supplementary(c) && identifier_kind((uint32_t)c) < minimum)
      break;
    uint32_t scalar = take_scalar(lexer);
    if (
      !(any_supplementary && scalar > 0xffff) &&
      identifier_kind(scalar) < minimum
    )
      break;
    lexer->mark_end(lexer);
    minimum = 1;
    any = true;
  }
  return any;
}

static inline bool
listed(const char *word, const char *const *words, size_t count) {
  for (size_t i = 0; i < count; i++)
    if (strcmp(word, words[i]) == 0) return true;
  return false;
}

static inline bool scan_private_identifier(TSLexer *lexer) {
  Lexeme name = {0};
  lexer->mark_end(lexer);
  advance(lexer);
  if (!read_word(lexer, &name)) return false;
  if (!name.has_escape) lexer->mark_end(lexer);
  lexer->result_symbol =
    name.has_escape ? ESCAPED_PRIVATE_START : PRIVATE_IDENTIFIER;
  return true;
}

static inline bool reserved_word(const char *word) {
  return listed(word, reserved_words, LENGTH(reserved_words));
}

enum RegexpMode { JAVASCRIPT, REGEXP_ORDINARY, REGEXP_U, REGEXP_V };

typedef struct {
  unsigned char mode;
  uint32_t capture_count;
  bool has_named_capture;
  bool has_inner_slash;
} RegexpState;

static inline bool is_ascii_letter(int32_t character) {
  return (character >= 'A' && character <= 'Z') ||
    (character >= 'a' && character <= 'z');
}

static inline bool is_class_control_letter(int32_t character) {
  return is_ascii_digit(character) || character == '_';
}

static inline bool is_one_of(const char *characters, int32_t character) {
  return character > 0 &&
    character < 128 &&
    strchr(characters, character) != NULL;
}

static inline void skip_ascii_digits(TSLexer *lexer) {
  while (is_ascii_digit(lexer->lookahead)) advance(lexer);
}

static inline bool emit(TSLexer *lexer, const bool *valid, enum Token token) {
  if (!valid[token]) return false;
  lexer->result_symbol = token;
  return true;
}

static inline bool scan_escape(TSLexer *lexer, const bool *valid) {
  if (!source_character(lexer)) return false;
  if (take(lexer, 'u')) {
    lexer->mark_end(lexer);
    uint32_t value;
    if (!valid[INVALID_TEMPLATE_ESCAPE] || read_unicode_escape(lexer, &value))
      return emit(lexer, valid, STRING_UNICODE_START);
    lexer->mark_end(lexer);
  } else if (take(lexer, 'x')) {
    lexer->mark_end(lexer);
    uint32_t value;
    if (read_hex_digits(lexer, 2, &value))
      return emit(lexer, valid, STRING_HEX_START);
    lexer->mark_end(lexer);
  } else if (string_escape_tail(lexer)) {
    return emit(lexer, valid, SIMPLE_ESCAPE);
  }
  return emit(lexer, valid, INVALID_TEMPLATE_ESCAPE);
}

static inline bool expects_class_set_token(const bool *valid) {
  return valid[CLASS_SET_RAW_CHARACTER] ||
    valid[CLASS_NEGATION] ||
    valid[CLASS_INTERSECTION] ||
    valid[CLASS_SUBTRACTION];
}

static inline bool expects_pattern(const bool *valid) {
  return valid[RX_SOURCE_CHARACTER] ||
    valid[RX_NAME_START] ||
    valid[RX_NAME_PART] ||
    valid[RX_CLOSE] ||
    valid[RX_CLOSE_WITH_FLAGS] ||
    valid[UNICODE_PAIR_SEPARATOR] ||
    valid[LITERAL_BACKSLASH] ||
    valid[CLASS_LITERAL_BACKSLASH] ||
    valid[QUANTIFIER_OPEN] ||
    valid[LITERAL_OPEN_BRACE] ||
    expects_class_set_token(valid) ||
    valid[UNICODE_NON_SURROGATE_START] ||
    valid[UNICODE_FIXED_START] ||
    valid[HEX_START] ||
    valid[IDENTITY_SOURCE];
}

static inline bool expects_javascript(const bool *valid) {
  static const enum Token shared[] = {
    CONTINUED,
    WHITESPACE,
    LINE_COMMENT_START,
    BLOCK_COMMENT_START,
    CALL,
    BRACKET,
    STAR,
    DIVIDE,
  };
  bool tokens[TOKEN_COUNT];
  memcpy(tokens, valid, sizeof tokens);
  for (unsigned i = 0; i < LENGTH(shared); ++i) tokens[shared[i]] = false;
  return memchr(tokens, true, sizeof tokens) != NULL;
}

static inline unsigned read_decimal_digit(TSLexer *lexer) {
  unsigned digit = (unsigned)(lexer->lookahead - '0');
  advance(lexer);
  return digit;
}

static inline bool scan_digit_escape(
  const RegexpState *regexp,
  TSLexer *lexer,
  const bool *valid
) {
  lexer->mark_end(lexer);
  unsigned first = read_decimal_digit(lexer);
  if (first == 0 && !is_ascii_digit(lexer->lookahead)) {
    lexer->mark_end(lexer);
    return emit(lexer, valid, NULL_ZERO);
  }
  if (regexp->mode != REGEXP_ORDINARY)
    return first != 0 && emit(lexer, valid, DECIMAL_START);
  if (first != 0 && valid[DECIMAL_START]) {
    uint64_t decimal = first;
    while (decimal <= regexp->capture_count && is_ascii_digit(lexer->lookahead))
      decimal = decimal * 10 + read_decimal_digit(lexer);
    if (decimal <= regexp->capture_count)
      return emit(lexer, valid, DECIMAL_START);
  }
  return first <= 7 && emit(lexer, valid, OCTAL_START);
}

static inline bool scan_interval_tail(TSLexer *lexer) {
  if (!is_ascii_digit(lexer->lookahead)) return false;
  skip_ascii_digits(lexer);
  if (lexer->lookahead == '}') return true;
  if (!take(lexer, ',')) return false;
  skip_ascii_digits(lexer);
  return lexer->lookahead == '}';
}

static inline bool scan_brace(TSLexer *lexer, const bool *valid) {
  advance(lexer);
  lexer->mark_end(lexer);
  bool complete = scan_interval_tail(lexer);
  return emit(lexer, valid, complete ? QUANTIFIER_OPEN : LITERAL_OPEN_BRACE);
}

static inline bool scan_trail_surrogate_escape(TSLexer *lexer) {
  uint32_t value;
  return take(lexer, '\\') &&
    take(lexer, 'u') &&
    read_hex_digits(lexer, 4, &value) &&
    is_trail_surrogate(value);
}

static inline bool scan_unicode_escape(TSLexer *lexer, const bool *valid) {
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

static inline bool scan_pair_separator(TSLexer *lexer, const bool *valid) {
  advance(lexer);
  if (!take(lexer, 'u')) return false;
  lexer->mark_end(lexer);
  return emit(lexer, valid, UNICODE_PAIR_SEPARATOR);
}

static inline bool scan_regexp_escape(
  const RegexpState *regexp,
  TSLexer *lexer,
  const bool *valid
) {
  advance(lexer);
  const int32_t c = lexer->lookahead;
  if (!source_character(lexer) || line_end(c)) return false;
  if (c == 'u') return scan_unicode_escape(lexer, valid);
  if (is_ascii_digit(c)) return scan_digit_escape(regexp, lexer, valid);
  if (c == 'c') {
    lexer->mark_end(lexer);
    advance(lexer);
    if (is_ascii_letter(lexer->lookahead)) {
      lexer->mark_end(lexer);
      return emit(lexer, valid, CONTROL_START);
    }
    if (
      valid[CLASS_CONTROL_START] && is_class_control_letter(lexer->lookahead)
    ) {
      lexer->mark_end(lexer);
      return emit(lexer, valid, CLASS_CONTROL_START);
    }
    return emit(
      lexer,
      valid,
      valid[CLASS_LITERAL_BACKSLASH] ? CLASS_LITERAL_BACKSLASH
                                     : LITERAL_BACKSLASH
    );
  }
  if (
    is_one_of("bdDsSwWfnrtv", c) ||
    (c == 'B' && !valid[CLASS_LITERAL_BACKSLASH])
  )
    return false;
  take_scalar(lexer);
  lexer->mark_end(lexer);
  if (c == 'x' && hex_value(lexer->lookahead) >= 0) {
    advance(lexer);
    if (hex_value(lexer->lookahead) >= 0) return emit(lexer, valid, HEX_START);
  }
  if (
    c == 'k' && (regexp->mode != REGEXP_ORDINARY || regexp->has_named_capture)
  )
    return lexer->lookahead == '<' && emit(lexer, valid, NAMED_REFERENCE_START);
  return emit(lexer, valid, IDENTITY_SOURCE);
}

static inline bool scan_class_set_character(TSLexer *lexer, const bool *valid) {
  const int32_t first = (int32_t)take_scalar(lexer);
  lexer->mark_end(lexer);
  if (first == '^' && valid[CLASS_NEGATION])
    return emit(lexer, valid, CLASS_NEGATION);
  if (first == '-' && take(lexer, '-')) {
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

static inline bool scan_source_character(TSLexer *lexer, const bool *valid) {
  take_scalar(lexer);
  return emit(lexer, valid, RX_SOURCE_CHARACTER);
}

static inline bool
close_regexp(RegexpState *regexp, TSLexer *lexer, const bool *valid) {
  advance(lexer);
  lexer->mark_end(lexer);
  enum Token close =
    identifier_kind(lookahead_scalar(lexer)) ? RX_CLOSE_WITH_FLAGS : RX_CLOSE;
  if (!emit(lexer, valid, close)) return false;
  *regexp = (RegexpState){0};
  return true;
}

static inline bool
scan_regexp(RegexpState *regexp, TSLexer *lexer, const bool *valid) {
  const int32_t c = lexer->lookahead;
  if (!source_character(lexer) || line_end(c)) return false;
  if (valid[RX_SOURCE_CHARACTER] && (c == 0 || surrogate_or_supplementary(c)))
    return scan_source_character(lexer, valid);
  bool any_pair = regexp->mode == REGEXP_ORDINARY;
  if (valid[RX_NAME_START] && read_name_text(lexer, 2, any_pair))
    return emit(lexer, valid, RX_NAME_START);
  if (valid[RX_NAME_PART] && read_name_text(lexer, 1, any_pair))
    return emit(lexer, valid, RX_NAME_PART);
  if (c == '/' && (valid[RX_CLOSE] || valid[RX_CLOSE_WITH_FLAGS]))
    return close_regexp(regexp, lexer, valid);
  if (regexp->mode == REGEXP_V && c != '\\' && expects_class_set_token(valid))
    return scan_class_set_character(lexer, valid);
  if (c == '\\') {
    if (valid[UNICODE_PAIR_SEPARATOR]) return scan_pair_separator(lexer, valid);
    return scan_regexp_escape(regexp, lexer, valid);
  }
  return c == '{' &&
    (valid[QUANTIFIER_OPEN] || valid[LITERAL_OPEN_BRACE]) &&
    scan_brace(lexer, valid);
}

// Match the context and scope order in grammar.js.
enum Context {
  FUNCTION,
  ASYNC_FUNCTION,
  GENERATOR,
  ASYNC_GENERATOR,
  MODULE,
#ifdef ECMASCRIPT_SCRIPT
  SCRIPT,
#endif
  CONTEXT_COUNT,
  TOP_LEVEL = CONTEXT_COUNT - 1,
  ARROW = MODULE + 1,
  ASYNC_ARROW,
  CONCISE,
  ASYNC_CONCISE,
  SCOPE_COUNT
};

typedef struct {
  RegexpState regexp;
  unsigned char context;
  bool strict;
  bool continued;
  bool after_line_break;
  bool covered;
  bool slash_unclosed;
  bool arrow_possible;
} ScannerState;

static inline bool read_flags(TSLexer *lexer, RegexpState *regexp) {
  for (;;) {
    int32_t c = lexer->lookahead;
    if (!identifier_kind(lookahead_scalar(lexer))) return true;
    if (!is_one_of("dgimsuvy", c)) return false;
    if (c == 'u' || c == 'v') {
      enum RegexpMode mode = c == 'u' ? REGEXP_U : REGEXP_V;
      if (regexp->mode != REGEXP_ORDINARY && regexp->mode != mode) return false;
      regexp->mode = mode;
    }
    advance(lexer);
  }
}

static inline bool
scan_slash(ScannerState *scanner, TSLexer *lexer, const bool *valid) {
  if (is_one_of("/*", lexer->lookahead)) return false;
  bool divides = valid[DIVIDE] && lexer->lookahead != '=';
  lexer->mark_end(lexer);
  RegexpState next = {.mode = REGEXP_ORDINARY};
  bool in_class = false, class_has_slash = false, classes_overlap = false;
  while (in_class || lexer->lookahead != '/') {
    int32_t c = lexer->lookahead;
    if (at_eof(lexer) || line_end(c)) break;
    if (scanner->slash_unclosed && is_one_of("[]", c)) break;
    advance(lexer);
    if (c == '\\') {
      if (at_eof(lexer) || line_end(lexer->lookahead)) break;
      next.has_inner_slash |= lexer->lookahead == '/';
      advance(lexer);
    } else if (in_class) {
      if (c == '/') next.has_inner_slash = class_has_slash = true;
      else if (c == '[') classes_overlap = class_has_slash;
      else if (c == ']') in_class = false;
    } else if (c == '[') {
      in_class = true;
      class_has_slash = false;
      classes_overlap = false;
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
  if (lexer->lookahead != '/') {
    if (scanner->slash_unclosed) return false;
    if (divides && classes_overlap) {
      scanner->slash_unclosed = true;
      return emit(lexer, valid, DIVIDE);
    }
    if (valid[ERROR_SENTINEL] || !in_class || !classes_overlap) return false;
    while (whitespace(lexer->lookahead)) advance(lexer);
    if (!at_eof(lexer) && !is_one_of("]/", lexer->lookahead)) return false;
    if (!emit(lexer, valid, RX_OPEN_ORDINARY)) return false;
    scanner->regexp = next;
    return true;
  }
  advance(lexer);
  if (!read_flags(lexer, &next)) return false;
  enum Token symbol = next.mode == REGEXP_V ? RX_OPEN_V
    : next.mode == REGEXP_U                 ? RX_OPEN_U
                                            : RX_OPEN_ORDINARY;
  if (valid[ERROR_SENTINEL] || !emit(lexer, valid, symbol)) return false;
  scanner->regexp = next;
  return true;
}

static inline bool string_token(TSLexer *lexer, const bool *valid) {
  enum Token token = valid[SINGLE_STRING] ? SINGLE_STRING : DOUBLE_STRING;
  if (!valid[token]) return false;
  int32_t quote = token == SINGLE_STRING ? '\'' : '"';
  bool content = false;
  while (
    source_character(lexer) &&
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

static inline bool template_token(TSLexer *lexer) {
  bool content = false;
  while (
    source_character(lexer) &&
    lexer->lookahead != '`' &&
    lexer->lookahead != '\\'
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

static inline unsigned serialize(void *payload, char *buffer) {
  const ScannerState *scanner = payload;
  if (!scanner) return 0;
  const RegexpState *regexp = &scanner->regexp;
  buffer[0] = (char)(regexp->mode |
    (regexp->has_named_capture << 2) |
    (regexp->has_inner_slash << 3) |
    ((TOP_LEVEL - scanner->context) << 4) |
    (scanner->strict << 7));
  buffer[1] = (char)(scanner->continued |
    (scanner->after_line_break << 1) |
    (scanner->covered << 2) |
    (scanner->slash_unclosed << 3) |
    (scanner->arrow_possible << 4));
  for (unsigned i = 0; i < 4; ++i)
    buffer[2 + i] = (char)(regexp->capture_count >> (8 * i));
  // Empty state allows reuse as if parsing had just started.
  return buffer[0] || buffer[1] ? 6 : 0;
}

static inline void
deserialize(void *payload, const char *buffer, unsigned length) {
  ScannerState *scanner = payload;
  if (!scanner) return;
  *scanner = (ScannerState){.context = TOP_LEVEL};
  if (length < 6) return;
  RegexpState *regexp = &scanner->regexp;
  regexp->mode = buffer[0] & 3;
  regexp->has_named_capture = (buffer[0] & 4) != 0;
  regexp->has_inner_slash = (buffer[0] & 8) != 0;
  scanner->context = (unsigned char)(TOP_LEVEL - ((buffer[0] >> 4) & 7));
  scanner->strict = (buffer[0] & 128) != 0;
  scanner->continued = (buffer[1] & 1) != 0;
  scanner->after_line_break = (buffer[1] & 2) != 0;
  scanner->covered = (buffer[1] & 4) != 0;
  scanner->slash_unclosed = (buffer[1] & 8) != 0;
  scanner->arrow_possible = (buffer[1] & 16) != 0;
  for (unsigned i = 0; i < 4; ++i)
    regexp->capture_count |= (uint32_t)(unsigned char)buffer[2 + i] << (8 * i);
}

static inline bool skip_whitespace(TSLexer *lexer, bool *newline) {
  if (!whitespace(lexer->lookahead)) return false;
  do {
    *newline |= line_end(lexer->lookahead);
    advance(lexer);
  } while (whitespace(lexer->lookahead));
  return true;
}

static inline bool skip_spaces(TSLexer *lexer, const bool *valid) {
  while (whitespace(lexer->lookahead) && !line_end(lexer->lookahead))
    advance(lexer);
  if (valid[END]) return is_one_of("+-*%&|^=.?[(`>", lexer->lookahead);
  return !at_eof(lexer) &&
    !line_end(lexer->lookahead) &&
    !is_one_of("}/<", lexer->lookahead);
}

static inline void skip_to_line_end(TSLexer *lexer) {
  while (source_character(lexer) && !line_end(lexer->lookahead)) advance(lexer);
}

static inline bool punctuation_prefix(const char *prefix, bool whole) {
  static const char *const special[] = {"++", "--", "=>", "?."};
  size_t n = strlen(prefix);
#ifdef ECMASCRIPT_SCRIPT
  if (whole && strncmp("-->", prefix, n) == 0) return true;
#else
  (void)whole;
#endif
  for (size_t i = 0; i < LENGTH(special); i++) {
    if (strncmp(special[i], prefix, n) == 0) return true;
  }
  for (size_t i = 0; i < LENGTH(punctuators); i++) {
    if (strncmp(punctuators[i], prefix, n) == 0) return true;
  }
  return false;
}

static inline void read_punctuation(TSLexer *lexer, Lexeme *lexeme) {
  int32_t first = lexeme->first;
  char *text = lexeme->text;
  bool whole = lexeme->after_line_break;
  text[0] = first > 0 && first < 128 ? (char)first : '\1';
  advance(lexer);
  if (first == '/') {
    lexeme->comment = is_one_of("/*", lexer->lookahead);
    return;
  }
#ifdef ECMASCRIPT_SCRIPT
  if (first == '<' && take(lexer, '!')) {
    lexeme->comment = take(lexer, '-') && take(lexer, '-');
    return;
  }
#endif
  if (!whole && !is_one_of("+-=?!", first)) return;
  for (
    size_t i = 1; i < 4 && lexer->lookahead > 0 && lexer->lookahead < 128; i++
  ) {
    text[i] = (char)lexer->lookahead;
    if (!punctuation_prefix(text, whole)) {
      text[i] = '\0';
      break;
    }
    advance(lexer);
  }
  if (strcmp(text, ".") == 0 && is_ascii_digit(lexer->lookahead)) text[1] = '0';
  if (strcmp(text, "?.") == 0 && is_ascii_digit(lexer->lookahead))
    text[1] = '\0';
  lexeme->comment = strcmp(text, "-->") == 0;
}

static inline Lexeme read_lexeme(TSLexer *lexer, bool after_line_break) {
  Lexeme lexeme = {
    .first = lexer->lookahead,
    .after_line_break = after_line_break,
    .eof = at_eof(lexer),
  };
  if (identifier_candidate(lexeme.first))
    lexeme.word = read_word(lexer, &lexeme);
  else if (!lexeme.eof) read_punctuation(lexer, &lexeme);
  return lexeme;
}

static inline enum Token comment_marker(TSLexer *lexer, const Lexeme *start) {
  if (start->first != '/' || take(lexer, '/')) return LINE_COMMENT_START;
  advance(lexer);
  return BLOCK_COMMENT_START;
}

static inline bool
skip_comment(TSLexer *lexer, enum Token marker, bool *newline) {
  if (marker == LINE_COMMENT_START) {
    skip_to_line_end(lexer);
    return true;
  }
  bool star = false;
  while (!at_eof(lexer)) {
    int32_t c = lexer->lookahead;
    advance(lexer);
    if (star && c == '/') return true;
    star = c == '*';
    *newline |= line_end(c);
  }
  return false;
}

static inline Lexeme
read_past_whitespace(TSLexer *lexer, bool after_line_break) {
  bool spaced = skip_whitespace(lexer, &after_line_break);
  Lexeme next = read_lexeme(lexer, after_line_break);
  next.spaced = spaced;
  return next;
}

static inline Lexeme read_past_comment(TSLexer *lexer, const Lexeme *start) {
  bool newline = start->after_line_break;
  return skip_comment(lexer, comment_marker(lexer, start), &newline)
    ? read_past_whitespace(lexer, newline)
    : (Lexeme){.eof = true};
}

static inline Lexeme next_lexeme(TSLexer *lexer, bool after_line_break) {
  Lexeme next = read_past_whitespace(lexer, after_line_break);
  while (next.comment) next = read_past_comment(lexer, &next);
  return next;
}

static inline bool next_is_one_of(TSLexer *lexer, const char *characters) {
  return is_one_of(characters, next_lexeme(lexer, false).first);
}

static inline bool is_keyword(const Lexeme *lexeme, const char *keyword) {
  return lexeme->word && !lexeme->external && !strcmp(lexeme->text, keyword);
}

static inline bool
next_is_keyword(TSLexer *lexer, const char *keyword, bool same_line) {
  const Lexeme next = next_lexeme(lexer, false);
  return is_keyword(&next, keyword) && !(same_line && next.after_line_break);
}

#ifdef ECMASCRIPT_SCRIPT
static inline bool strict_word(const char *text) {
  return listed(text, strict_words, LENGTH(strict_words));
}

static inline bool explicit_property_name(TSLexer *lexer, const bool *valid) {
  return valid[ESCAPED_RESERVED_IDENTIFIER_START] &&
    next_is_one_of(lexer, ":(");
}

static inline bool follows_let_declaration(TSLexer *lexer, bool item) {
  const Lexeme next = next_lexeme(lexer, false);
  if (next.first == '[') return true;
  if (!item) return false;
  return next.first == '{' ||
    (next.word &&
      (!reserved_word(next.text) ||
        strict_word(next.text) ||
        !strcmp(next.text, "await") ||
        !strcmp(next.text, "yield")));
}
#endif

static inline bool continues(const Lexeme *next, const bool *valid) {
  int32_t first = next->first;
  if (
    valid[PRIVATE_IDENTIFIER] &&
    (next->word ||
      is_ascii_digit(first) ||
      is_one_of("#'\"", first) ||
      !strcmp(next->text, ".0"))
  )
    return true;
  if (next->external) return false;
  static const struct {
    const char *text;
    enum Token symbol;
  } contextual[] = {
#ifndef ECMASCRIPT_SCRIPT
    {"with", WITH},
    {"from", FROM},
#endif
    {"in", IN},
    {"instanceof", INSTANCEOF},
    {"(", CALL},
    {"[", BRACKET},
    {"`", CALL},
    {"*", STAR},
    {"/", DIVIDE},
    {"+", DIVIDE},
    {"-", DIVIDE},
    {"?.", OPTIONAL_CHAIN_OPERATOR},
    {"++", POSTFIX_INCREMENT},
    {"--", POSTFIX_DECREMENT},
  };
  for (size_t i = 0; i < LENGTH(contextual); i++) {
    if (strcmp(next->text, contextual[i].text) == 0)
      return valid[contextual[i].symbol];
  }
  return !next->word && listed(next->text, punctuators, LENGTH(punctuators));
}

static inline bool continues_operand(const Lexeme *next) {
  static const bool operand[TOKEN_COUNT] = {
    [CALL] = true,
    [BRACKET] = true,
    [STAR] = true,
    [DIVIDE] = true,
    [OPTIONAL_CHAIN_OPERATOR] = true,
    [IN] = true,
    [INSTANCEOF] = true,
  };
  return continues(next, operand);
}

#ifdef ECMASCRIPT_SCRIPT
static inline bool strict_directive(TSLexer *lexer, Lexeme next) {
  while (next.first == '\'' || next.first == '"') {
    const char *expected = "use strict";
    bool matches = true;
    while (lexer->lookahead != next.first) {
      int32_t c = lexer->lookahead;
      if (at_eof(lexer) || c == '\n' || c == '\r') return false;
      advance(lexer);
      if (matches && *expected && c == *expected) expected++;
      else matches = false;
      if (c == '\\') {
        if (at_eof(lexer)) return false;
        if (take(lexer, '\r')) take(lexer, '\n');
        else advance(lexer);
      }
    }
    advance(lexer);
    next = next_lexeme(lexer, false);
    bool semicolon = next.first == ';';
    if (
      !semicolon &&
      next.first != '}' &&
      !next.eof &&
      (!next.after_line_break || continues_operand(&next))
    )
      return false;
    if (matches && !*expected) return true;
    if (semicolon) next = next_lexeme(lexer, false);
  }
  return false;
}
#endif

static inline bool scan_digit_run(TSLexer *lexer, enum Token token, int radix) {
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

static inline bool numeric_marker(TSLexer *lexer, enum Token token) {
  advance(lexer);
  lexer->mark_end(lexer);
  lexer->result_symbol = token;
  return true;
}

static inline bool may_start_layout(int32_t c) {
  return whitespace(c) ||
#ifdef ECMASCRIPT_SCRIPT
    c == '<' ||
    c == '-' ||
#endif
    c == '/';
}

static inline bool allows_layout(TSLexer *lexer, const bool *valid) {
  int32_t c = lexer->lookahead;
  return !valid[DECIMAL_RUN] || c == 't' || may_start_layout(c);
}

static inline bool awaits(const ScannerState *scanner) {
  return scanner->context == ASYNC_FUNCTION ||
    scanner->context == ASYNC_GENERATOR ||
    scanner->context == MODULE;
}

static inline bool yields(const ScannerState *scanner) {
  return scanner->context == GENERATOR || scanner->context == ASYNC_GENERATOR;
}

static inline enum Token scope_start(
  const ScannerState *scanner,
  const bool *valid,
  unsigned first,
  unsigned last
) {
  enum Token row = FUNCTION_TO_FUNCTION + scanner->context * SCOPE_COUNT;
  for (unsigned scope = first; scope <= last; scope++)
    if (valid[row + scope]) return row + scope;
  return TOKEN_COUNT;
}

static inline enum Token block_start(
  const ScannerState *scanner,
  const bool *valid,
  const Lexeme *next
) {
  if (next->first == '{') return scope_start(scanner, valid, MODULE, MODULE);
  bool named =
    next->word && !valid[ESCAPED_RESERVED_IDENTIFIER_START] && !valid[ASI];
  return named || next->first == '('
    ? scope_start(scanner, valid, FUNCTION, ASYNC_GENERATOR)
    : TOKEN_COUNT;
}

static inline bool enter_scope(
  ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  enum Token start
) {
  if (start == TOKEN_COUNT) return false;
  unsigned scope = (start - FUNCTION_TO_FUNCTION) % SCOPE_COUNT;
  scanner->context =
    (unsigned char)(scope < ARROW ? scope : (scope - ARROW) % 2);
  return emit(lexer, valid, start);
}

static inline bool
scan_arrow(ScannerState *scanner, TSLexer *lexer, const bool *valid) {
  bool block = next_is_one_of(lexer, "{");
  enum Token start = scope_start(
    scanner,
    valid,
    block ? ARROW : CONCISE,
    block ? ASYNC_ARROW : ASYNC_CONCISE
  );
  if (!enter_scope(scanner, lexer, valid, start)) return false;
  if (scanner->context != ASYNC_FUNCTION) return true;
  bool possible = scanner->arrow_possible;
  scanner->arrow_possible = false;
  return possible;
}

static inline bool
scan_scope_mark(ScannerState *scanner, TSLexer *lexer, const bool *valid) {
#ifdef ECMASCRIPT_SCRIPT
  if (emit(lexer, valid, STRICT_END)) {
    scanner->strict = false;
    return true;
  }
#endif
  for (unsigned context = 0; context < CONTEXT_COUNT; context++) {
    if (emit(lexer, valid, RESTORE_FUNCTION + context)) {
      scanner->context = (unsigned char)context;
      return true;
    }
  }
  if (emit(lexer, valid, ASYNC_LIST_END)) {
    scanner->arrow_possible = false;
    return true;
  }
  if (emit(lexer, valid, ARROW_RESTORED)) {
    scanner->arrow_possible = true;
    return true;
  }
  if (!scanner->arrow_possible || !emit(lexer, valid, ARROW_SAVED))
    return false;
  scanner->arrow_possible = false;
  return true;
}

static inline bool restricted_operand(const Lexeme *next, const bool *valid) {
  return valid[RESTRICTED_OPERAND] &&
    ((next->word &&
       strcmp(next->text, "in") &&
       strcmp(next->text, "instanceof")) ||
      is_ascii_digit(next->first) ||
      is_one_of("([{#!~*/+-'\"`.", next->first));
}

static inline bool restricted(const Lexeme *next, const bool *valid) {
  return next->after_line_break &&
    (restricted_operand(next, valid) ||
      !strcmp(next->text, "=>") ||
      (valid[POSTFIX_INCREMENT] && !strcmp(next->text, "++")) ||
      (valid[POSTFIX_DECREMENT] && !strcmp(next->text, "--")));
}

static inline bool
joins(const ScannerState *scanner, const Lexeme *next, const bool *valid) {
  if (restricted(next, valid)) return false;
  enum Token start = !strcmp(next->text, "=>")
    ? scope_start(scanner, valid, ARROW, ASYNC_CONCISE)
    : block_start(scanner, valid, next);
  return start != TOKEN_COUNT || continues(next, valid);
}

static inline bool
ends_arrow(const ScannerState *scanner, const Lexeme *next, const bool *valid) {
  if (is_one_of(",:", next->first)) return true;
  if (next->word && !next->after_line_break)
    return is_keyword(next, "in") && !valid[IN];
  return !joins(scanner, next, valid);
}

static inline bool end_statement(
  const ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  const Lexeme *next
) {
  if (valid[END])
    return ends_arrow(scanner, next, valid) && emit(lexer, valid, END);
  if (next->first == ';') return false;
  return emit(lexer, valid, DO_SEMICOLON) ||
    ((next->first == '}' ||
       next->eof ||
       (next->after_line_break && !joins(scanner, next, valid))) &&
      emit(lexer, valid, ASI));
}

static inline void
settle_layout(ScannerState *scanner, TSLexer *lexer, const bool *valid) {
  Lexeme next = read_past_whitespace(lexer, scanner->after_line_break);
  if (!next.comment) scanner->after_line_break &= restricted(&next, valid);
  bool more = next.comment || next.spaced;
  while (!scanner->covered && next.comment)
    next = read_past_comment(lexer, &next);
  scanner->continued &= more;
  scanner->covered = more;
}

static inline bool
may_end_statement(const ScannerState *scanner, const bool *valid) {
  return !scanner->continued &&
    (valid[ASI] || valid[DO_SEMICOLON] || valid[END]);
}

static inline bool scan_statement_end(
  ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  Lexeme next
) {
  while (next.comment) next = read_past_comment(lexer, &next);
  scanner->covered = true;
  if (end_statement(scanner, lexer, valid, &next)) return true;
  scanner->continued = true;
  return emit(lexer, valid, CONTINUED);
}

static inline bool scan_whitespace(
  ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  bool newline
) {
  lexer->mark_end(lexer);
  if (!allows_layout(lexer, valid)) return false;
  if (newline) {
    scanner->after_line_break = true;
    scanner->slash_unclosed = false;
  }
  if (
    scanner->after_line_break ||
    scanner->covered ||
    may_start_layout(lexer->lookahead)
  )
    settle_layout(scanner, lexer, valid);
  return emit(lexer, valid, WHITESPACE);
}

static inline bool scan_comment_marker(
  ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  const Lexeme *start
) {
  enum Token marker = comment_marker(lexer, start);
  lexer->mark_end(lexer);
  if (
    !skip_comment(lexer, marker, &scanner->after_line_break) ||
    !allows_layout(lexer, valid)
  )
    return false;
  settle_layout(scanner, lexer, valid);
  return emit(lexer, valid, marker);
}

#ifdef ECMASCRIPT_SCRIPT
static inline bool is_octal_digit(int32_t character) {
  return character >= '0' && character <= '7';
}

static inline bool
scan_numeric_string_escape(TSLexer *lexer, const bool *valid) {
  int32_t first = lexer->lookahead;
  lexer->mark_end(lexer);
  advance(lexer);
  if (
    is_octal_digit(first) && (first != '0' || is_ascii_digit(lexer->lookahead))
  )
    return emit(lexer, valid, STRING_OCTAL_START);
  lexer->mark_end(lexer);
  return emit(lexer, valid, SIMPLE_ESCAPE);
}

static inline bool scan_legacy_integer(TSLexer *lexer, const bool *valid) {
  advance(lexer);
  if (!is_ascii_digit(lexer->lookahead)) return false;
  bool octal = true;
  do {
    octal &= is_octal_digit(lexer->lookahead);
    advance(lexer);
  } while (is_ascii_digit(lexer->lookahead));
  lexer->mark_end(lexer);
  return emit(
    lexer,
    valid,
    octal ? LEGACY_OCTAL_INTEGER : LEGACY_DECIMAL_INTEGER
  );
}
#endif

static inline bool starts_expression(
  const ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  const Lexeme *next
) {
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
  };
  if (!next->word)
    return is_ascii_digit(next->first) ||
      is_one_of("([#!~+-'\"/`.", next->first);
#ifdef ECMASCRIPT_SCRIPT
  if (!scanner->strict && strict_word(next->text))
    return !is_keyword(next, "let") ||
      !follows_let_declaration(lexer, valid[LET]);
#else
  (void)scanner;
  (void)valid;
#endif
  if (!strcmp(next->text, "import")) return next_is_one_of(lexer, "(.");
  return listed(next->text, starters, LENGTH(starters)) ||
    !reserved_word(next->text);
}

static inline enum Token leading_mark(
  const ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  const Lexeme *next
) {
  bool async = is_keyword(next, "async");
  if (valid[FOR_OF_START] || valid[FOR_ASYNC_OF_START]) {
    if (async && next_is_keyword(lexer, "of", false)) return FOR_ASYNC_OF_START;
#ifdef ECMASCRIPT_SCRIPT
    if (is_keyword(next, "let") && !follows_let_declaration(lexer, true))
      return FOR_LET_START;
#endif
    return FOR_OF_START;
  }
  if (async && (valid[ASYNC_DECLARATION_START] || valid[EXPRESSION_START]))
    return next_is_keyword(lexer, "function", true) ? ASYNC_DECLARATION_START
                                                    : EXPRESSION_START;
#ifdef ECMASCRIPT_SCRIPT
  if (
    valid[ANNEX_FUNCTION_START] &&
    !scanner->strict &&
    is_keyword(next, "function")
  )
    return ANNEX_FUNCTION_START;
#else
  if (valid[DEFAULT_EXPRESSION_START] || valid[DEFAULT_DECLARATION_START])
    return is_keyword(next, "function") ||
        is_keyword(next, "class") ||
        (async && next_is_keyword(lexer, "function", true))
      ? DEFAULT_DECLARATION_START
      : DEFAULT_EXPRESSION_START;
#endif
  if (valid[EXPRESSION_START] && starts_expression(scanner, lexer, valid, next))
    return EXPRESSION_START;
  return TOKEN_COUNT;
}

static inline bool
scan_async(ScannerState *scanner, TSLexer *lexer, const bool *valid) {
  lexer->mark_end(lexer);
  const Lexeme next = next_lexeme(lexer, false);
  if (next.after_line_break) return false;
  enum Token list =
    scanner->arrow_possible ? ASYNC_INNER_LIST_WORD : ASYNC_LIST_WORD;
  if (
    valid[list] &&
    (next.first == '(' ||
      (next.word && !strcmp(next_lexeme(lexer, false).text, "=>")))
  ) {
    scanner->arrow_possible = true;
    return emit(lexer, valid, list);
  }
  return emit(lexer, valid, ASYNC_MODIFIER);
}

static inline bool scan_keyword(
  ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  const Lexeme *word
) {
  if (is_keyword(word, "await"))
    return awaits(scanner) && emit(lexer, valid, AWAIT);
  if (is_keyword(word, "return"))
    return scanner->context < MODULE && emit(lexer, valid, RETURN);
  if (!is_keyword(word, "yield") || !yields(scanner)) return false;
  if (!emit(lexer, valid, YIELD)) return false;
  scanner->arrow_possible = false;
  return true;
}

#ifdef ECMASCRIPT_SCRIPT
static inline bool scan_name(
  ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  const Lexeme *word
) {
  const char *text = word->text;
  bool escaped = word->has_escape;
  if (!strcmp(text, "await")) {
    enum Token name = escaped ? ESCAPED_AWAIT_START : AWAIT_WORD;
    if (awaits(scanner) || !valid[name] || explicit_property_name(lexer, valid))
      return false;
    scanner->arrow_possible = false;
    return emit(lexer, valid, name);
  }
  if (scanner->strict) return false;
  if (is_keyword(word, "with") && emit(lexer, valid, WITH_STATEMENT_KEYWORD))
    return true;
  enum Token name = escaped ? ESCAPED_SLOPPY_START : SLOPPY_WORD;
  bool sloppy = !strcmp(text, "yield") ? !yields(scanner) : strict_word(text);
  if (!sloppy || !valid[name]) return false;
  bool declares = valid[LET] &&
    is_keyword(word, "let") &&
    follows_let_declaration(lexer, true);
  return !declares && emit(lexer, valid, name);
}
#endif

static inline bool scan_word(
  ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  const Lexeme *word
) {
  if (!word->has_escape) lexer->mark_end(lexer);
  if (scan_keyword(scanner, lexer, valid, word)) return true;
  if (!word->has_escape && word->external) {
    lexer->result_symbol = UNICODE_IDENTIFIER;
    return true;
  }
#ifdef ECMASCRIPT_SCRIPT
  if (scan_name(scanner, lexer, valid, word)) return true;
#endif
  if (!word->has_escape) return false;
  return emit(
    lexer,
    valid,
    reserved_word(word->text) ? ESCAPED_RESERVED_IDENTIFIER_START
                              : ESCAPED_IDENTIFIER_START
  );
}

static inline bool scan_punctuator(
  ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  const Lexeme *punctuator
) {
  const char *text = punctuator->text;
  int32_t first = punctuator->first;
  lexer->mark_end(lexer);
#ifdef ECMASCRIPT_SCRIPT
  if (
    !strcmp(text, "=") &&
    !scanner->strict &&
    emit(lexer, valid, ANNEX_INITIALIZER)
  )
    return true;
#endif
  if (!strcmp(text, "?.")) return emit(lexer, valid, OPTIONAL_CHAIN_OPERATOR);
  if (!strcmp(text, "=>")) return scan_arrow(scanner, lexer, valid);
  if (!strcmp(text, "++")) return emit(lexer, valid, POSTFIX_INCREMENT);
  if (!strcmp(text, "--")) return emit(lexer, valid, POSTFIX_DECREMENT);
  if (!strcmp(text, "+")) return emit(lexer, valid, PLUS);
  if (!strcmp(text, "-")) return emit(lexer, valid, MINUS);
  if (is_one_of(")]}", first)) next_lexeme(lexer, false);
  return false;
}

static inline bool scan_token(
  ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  const Lexeme *next
) {
  int32_t first = next->first;
  if (end_statement(scanner, lexer, valid, next)) return true;
  if (restricted(next, valid)) return false;
  if (restricted_operand(next, valid))
    return emit(lexer, valid, RESTRICTED_OPERAND);
  if (enter_scope(scanner, lexer, valid, block_start(scanner, valid, next)))
    return true;
#ifdef ECMASCRIPT_SCRIPT
  bool strict_class = (next->word || first == '{') && valid[STRICT_CLASS];
  bool quote = is_one_of("'\"", first);
  if (
    !scanner->strict &&
    (strict_class ||
      (quote && valid[STRICT_BODY] && strict_directive(lexer, *next)))
  ) {
    scanner->strict = true;
    return emit(lexer, valid, strict_class ? STRICT_CLASS : STRICT_BODY);
  }
#endif
  enum Token mark = leading_mark(scanner, lexer, valid, next);
  if (mark != TOKEN_COUNT) return emit(lexer, valid, mark);
  if (valid[ASYNC_MODIFIER] && is_keyword(next, "async"))
    return scan_async(scanner, lexer, valid);
  if (first == '/') return scan_slash(scanner, lexer, valid);
  return next->word ? scan_word(scanner, lexer, valid, next)
                    : scan_punctuator(scanner, lexer, valid, next);
}

static inline bool
scan_boundary(ScannerState *scanner, TSLexer *lexer, const bool *valid) {
  int32_t first = lexer->lookahead;
  lexer->mark_end(lexer);
  if (valid[SOURCE_START]) {
    lexer->result_symbol = SOURCE_START;
    if (take(lexer, '#') && take(lexer, '!')) {
      lexer->mark_end(lexer);
      lexer->result_symbol = HASHBANG_START;
#ifdef ECMASCRIPT_SCRIPT
      skip_to_line_end(lexer);
#endif
    }
#ifdef ECMASCRIPT_SCRIPT
    scanner->after_line_break = may_start_layout(first);
    scanner->strict = strict_directive(lexer, next_lexeme(lexer, true));
#endif
    return true;
  }
#ifdef ECMASCRIPT_SCRIPT
  if (!scanner->strict && emit(lexer, valid, NON_STRICT)) return true;
#endif
  if (scan_scope_mark(scanner, lexer, valid)) return true;
  if (valid[HEX_RUN]) return scan_digit_run(lexer, HEX_RUN, 16);
  if (valid[OCTAL_RUN]) return scan_digit_run(lexer, OCTAL_RUN, 8);
  if (valid[BINARY_RUN]) return scan_digit_run(lexer, BINARY_RUN, 2);
  if (valid[DECIMAL_RUN] && is_ascii_digit(first))
    return scan_digit_run(lexer, DECIMAL_RUN, 10);
#ifdef ECMASCRIPT_SCRIPT
  if (
    !scanner->strict &&
    first == '0' &&
    (valid[LEGACY_OCTAL_INTEGER] || valid[LEGACY_DECIMAL_INTEGER])
  )
    return scan_legacy_integer(lexer, valid);
#endif
  if (valid[NUMERIC_SEPARATOR] && first == '_')
    return numeric_marker(lexer, NUMERIC_SEPARATOR);
  if (valid[EXPONENT_LOWER] && first == 'e')
    return numeric_marker(lexer, EXPONENT_LOWER);
  if (valid[EXPONENT_UPPER] && first == 'E')
    return numeric_marker(lexer, EXPONENT_UPPER);
  if (valid[WORD_BOUNDARY] || valid[DECIMAL_INTEGER_END]) {
    lexer->result_symbol =
      valid[DECIMAL_INTEGER_END] ? DECIMAL_INTEGER_END : WORD_BOUNDARY;
    return !(valid[DECIMAL_INTEGER_END] && first == '.') &&
      first != '\\' &&
      identifier_kind(lookahead_scalar(lexer)) != 2 &&
      !is_ascii_digit(first);
  }
  if (whitespace(first)) {
    bool newline = false;
    if (!may_end_statement(scanner, valid)) skip_whitespace(lexer, &newline);
    else if (valid[DO_SEMICOLON] || !skip_spaces(lexer, valid))
      return scan_statement_end(
        scanner,
        lexer,
        valid,
        read_past_whitespace(lexer, false)
      );
    return scan_whitespace(scanner, lexer, valid, newline);
  }
  if (first == '#' && valid[PRIVATE_IDENTIFIER])
    return scan_private_identifier(lexer);
  const Lexeme next = read_lexeme(lexer, scanner->after_line_break);
  if (identifier_candidate(first) && !next.word) return false;
  if (!next.comment) return scan_token(scanner, lexer, valid, &next);
  return may_end_statement(scanner, valid)
    ? scan_statement_end(scanner, lexer, valid, next)
    : scan_comment_marker(scanner, lexer, valid, &next);
}

static inline bool comment_piece(TSLexer *lexer, const bool *valid) {
  if (valid[LINE_COMMENT_END]) {
    if (lexer->lookahead < 0) return false;
    bool empty = at_eof(lexer) || line_end(lexer->lookahead);
    skip_to_line_end(lexer);
    lexer->mark_end(lexer);
    if (lexer->lookahead >= 0x80) advance(lexer);
    return emit(lexer, valid, empty ? LINE_COMMENT_END : COMMENT_TEXT);
  }
  bool text = false;
  while (source_character(lexer)) {
    if (lexer->lookahead == '*') {
      lexer->mark_end(lexer);
      advance(lexer);
      if (take(lexer, '/')) {
        if (text) return emit(lexer, valid, COMMENT_TEXT);
        lexer->mark_end(lexer);
        return emit(lexer, valid, BLOCK_COMMENT_END);
      }
    } else advance(lexer);
    text = true;
  }
  return false;
}

static inline bool identifier_part(TSLexer *lexer, const bool *valid) {
  bool private_name = valid[PRIVATE_NAME_TEXT];
  if (private_name) {
    if (!take(lexer, '#')) return false;
    lexer->mark_end(lexer);
  }
  if (!private_name && take(lexer, '\\')) {
    if (!take(lexer, 'u')) return false;
    lexer->mark_end(lexer);
    return emit(lexer, valid, IDENTIFIER_ESCAPE_START);
  }
  bool any = read_name_text(lexer, 1, false);
  if (!any && !private_name) return emit(lexer, valid, IDENTIFIER_END);
  return emit(lexer, valid, private_name ? PRIVATE_NAME_TEXT : IDENTIFIER_TEXT);
}

static inline bool
scan_recovery(ScannerState *scanner, TSLexer *lexer, const bool *valid) {
  int32_t first = lexer->lookahead;
  if (surrogate_or_supplementary(first))
    return scan_source_character(lexer, valid);
  if (scanner->regexp.mode != JAVASCRIPT)
    return first == '/' &&
      !scanner->regexp.has_inner_slash &&
      close_regexp(&scanner->regexp, lexer, valid);
  if (first == '#' && valid[PRIVATE_IDENTIFIER])
    return scan_private_identifier(lexer);
  if (is_one_of("ary", first)) {
    const Lexeme word = read_lexeme(lexer, false);
    lexer->mark_end(lexer);
    return scan_keyword(scanner, lexer, valid, &word);
  }
  return take(lexer, '/') && scan_slash(scanner, lexer, valid);
}

static inline bool
scan_javascript(ScannerState *scanner, TSLexer *lexer, const bool *valid) {
  if (valid[ERROR_SENTINEL]) return scan_recovery(scanner, lexer, valid);
  if (valid[IDENTIFIER_TEXT] || valid[PRIVATE_NAME_TEXT]) {
    lexer->mark_end(lexer);
    return identifier_part(lexer, valid);
  }
  if (valid[LINE_COMMENT_END] || valid[BLOCK_COMMENT_END])
    return comment_piece(lexer, valid);
  if (scanner->regexp.mode != JAVASCRIPT) {
    if (expects_pattern(valid))
      return scan_regexp(&scanner->regexp, lexer, valid);
    if (!expects_javascript(valid)) return false;
    scanner->regexp = (RegexpState){0};
  }
  if (valid[SIMPLE_ESCAPE] && take(lexer, '\\')) {
#ifdef ECMASCRIPT_SCRIPT
    if (
      !scanner->strict &&
      (valid[SINGLE_STRING] || valid[DOUBLE_STRING]) &&
      is_ascii_digit(lexer->lookahead)
    )
      return scan_numeric_string_escape(lexer, valid);
#endif
    return scan_escape(lexer, valid);
  }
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

static inline bool scan(void *payload, TSLexer *lexer, const bool *valid) {
  ScannerState *scanner = payload;
  if (!scanner) return false;
  ScannerState next = *scanner;
  if (!scan_javascript(&next, lexer, valid)) return false;
  bool layout = lexer->result_symbol >= CONTINUED &&
    lexer->result_symbol <= BLOCK_COMMENT_END;
  if (
    lexer->result_symbol != DIVIDE &&
    lexer->result_symbol != CONTINUED &&
    lexer->result_symbol != WHITESPACE
  )
    next.slash_unclosed = false;
  if (!layout) next.continued = false;
  if (!layout && lexer->result_symbol != SOURCE_START)
    next.after_line_break = false;
  *scanner = next;
  return true;
}

#endif
