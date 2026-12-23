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

static inline bool is_octal_digit(int32_t character) {
  return character >= '0' && character <= '7';
}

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

static inline bool
scan_escape(TSLexer *lexer, const bool *valid, bool sloppy_string) {
  advance(lexer);
  if (!source_character(lexer)) return false;
  if (sloppy_string && is_ascii_digit(lexer->lookahead)) {
    int32_t first = lexer->lookahead;
    lexer->mark_end(lexer);
    advance(lexer);
    if (
      is_octal_digit(first) &&
      (first != '0' || is_ascii_digit(lexer->lookahead))
    )
      return emit(lexer, valid, STRING_OCTAL_START);
    lexer->mark_end(lexer);
    return emit(lexer, valid, SIMPLE_ESCAPE);
  }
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
    valid[RX_SUPPLEMENTARY] ||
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
    WHITESPACE,
    LINE_COMMENT_START,
    BLOCK_COMMENT_START,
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
  if (valid[RX_SUPPLEMENTARY] && starts_supplementary(c))
    return take_scalar(lexer) > 0xffff && emit(lexer, valid, RX_SUPPLEMENTARY);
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

typedef struct {
  RegexpState regexp;
  bool after_line_break;
  bool comment_covered;
  bool slash_unclosed;
  bool arrow_possible;
  bool async_generator;
  bool ordinary_list;
#ifdef ECMASCRIPT_SCRIPT
  uint32_t strict_depth;
#endif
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

static inline void write_u32(char *buffer, uint32_t value) {
  for (unsigned i = 0; i < 4; ++i) buffer[i] = (char)(value >> (8 * i));
}

static inline uint32_t read_u32(const char *buffer) {
  uint32_t value = 0;
  for (unsigned i = 0; i < 4; ++i)
    value |= (uint32_t)(unsigned char)buffer[i] << (8 * i);
  return value;
}

static inline unsigned serialize(void *payload, char *buffer) {
  const ScannerState *scanner = payload;
  if (!scanner) return 0;
  const RegexpState *regexp = &scanner->regexp;
  buffer[0] = (char)regexp->mode;
  buffer[1] = (char)(regexp->has_named_capture |
    (scanner->after_line_break << 1) |
    (regexp->has_inner_slash << 2) |
    (scanner->arrow_possible << 3) |
    (scanner->slash_unclosed << 4) |
    (scanner->comment_covered << 5) |
    (scanner->async_generator << 6) |
    (scanner->ordinary_list << 7));
  write_u32(buffer + 2, regexp->capture_count);
#ifdef ECMASCRIPT_SCRIPT
  write_u32(buffer + 6, scanner->strict_depth);
  if (scanner->strict_depth) return 10;
#endif
  return buffer[0] || buffer[1] ? 6 : 0;
}

static inline void
deserialize(void *payload, const char *buffer, unsigned length) {
  ScannerState *scanner = payload;
  if (!scanner) return;
  *scanner = (ScannerState){0};
  if (length < 6) return;
  RegexpState *regexp = &scanner->regexp;
  regexp->mode = (unsigned char)buffer[0];
  regexp->has_named_capture = (buffer[1] & 1) != 0;
  regexp->has_inner_slash = (buffer[1] & 4) != 0;
  scanner->after_line_break = (buffer[1] & 2) != 0;
  scanner->arrow_possible = (buffer[1] & 8) != 0;
  scanner->slash_unclosed = (buffer[1] & 16) != 0;
  scanner->comment_covered = (buffer[1] & 32) != 0;
  scanner->async_generator = (buffer[1] & 64) != 0;
  scanner->ordinary_list = (buffer[1] & 128) != 0;
  regexp->capture_count = read_u32(buffer + 2);
#ifdef ECMASCRIPT_SCRIPT
  if (length == 10) scanner->strict_depth = read_u32(buffer + 6);
#endif
}

static inline bool skip_whitespace(TSLexer *lexer, bool *newline) {
  if (!whitespace(lexer->lookahead)) return false;
  do {
    *newline |= line_end(lexer->lookahead);
    advance(lexer);
  } while (whitespace(lexer->lookahead));
  return true;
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
  if (!whole && !is_one_of("+-=?", first)) return;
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
    {"with", WITH},
    {"from", FROM},
    {"in", INSTANCEOF},
    {"instanceof", INSTANCEOF},
    {"(", CALL},
    {"[", BRACKET},
    {"{", BRACE},
    {"`", CALL},
    {"*", STAR},
    {"/", DIVIDE},
    {"+", PLUS},
    {"-", MINUS},
    {"?.", OPTIONAL_CHAIN_OPERATOR},
    {",", COMMA},
    {"=", ASSIGN},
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
    [COMMA] = true,
    [STAR] = true,
    [DIVIDE] = true,
    [PLUS] = true,
    [MINUS] = true,
    [ASSIGN] = true,
    [OPTIONAL_CHAIN_OPERATOR] = true,
    [INSTANCEOF] = true,
  };
  return continues(next, operand);
}

#ifdef ECMASCRIPT_SCRIPT
static inline bool strict_directive(TSLexer *lexer, bool line_start) {
  Lexeme next = next_lexeme(lexer, line_start);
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

static inline bool
mark_async_list(ScannerState *scanner, TSLexer *lexer, const bool *valid) {
  bool opens = lexer->lookahead == '(';
  bool possible = false;
  enum Token mark;
  if (valid[ASYNC_LIST_END]) mark = ASYNC_LIST_END;
#ifdef ECMASCRIPT_SCRIPT
  else if (valid[ORDINARY_LIST_END]) {
    scanner->ordinary_list = false;
    mark = ORDINARY_LIST_END;
  }
#endif
  else if (valid[ARROW_RESTORED]) {
    possible = true;
    mark = ARROW_RESTORED;
  } else if (!scanner->arrow_possible) {
    if (!valid[ASYNC_LIST_START] || !opens) return false;
    possible = true;
    mark = ASYNC_LIST_START;
#ifdef ECMASCRIPT_SCRIPT
    if (valid[ORDINARY_LIST_START] && !scanner->ordinary_list) {
      scanner->ordinary_list = true;
      mark = ORDINARY_LIST_START;
    }
#endif
  } else if (valid[ARROW_SAVED] && opens) mark = ARROW_SAVED;
  else return false;
  lexer->mark_end(lexer);
  lexer->result_symbol = mark;
  if (scanner->arrow_possible && !possible && mark != ARROW_SAVED)
    next_lexeme(lexer, false);
  scanner->arrow_possible = possible;
  return true;
}

static inline bool
mark_generator(ScannerState *scanner, TSLexer *lexer, const bool *valid) {
  bool opens = lexer->lookahead == '(';
#ifdef ECMASCRIPT_SCRIPT
  if (
    valid[RESUME_LIST] || (opens && valid[PAUSE_LIST] && scanner->ordinary_list)
  ) {
    lexer->mark_end(lexer);
    scanner->ordinary_list = valid[RESUME_LIST];
    return emit(lexer, valid, valid[RESUME_LIST] ? RESUME_LIST : PAUSE_LIST);
  }
#endif
  enum Token mark =
    scanner->async_generator ? ENTER_GENERATOR : ENTER_ASYNC_GENERATOR;
#ifndef ECMASCRIPT_SCRIPT
  if (valid[RESTORE_GENERATOR]) mark = RESTORE_GENERATOR;
#endif
  if (!valid[mark] || (!opens && mark != RESTORE_GENERATOR)) return false;
  lexer->mark_end(lexer);
  scanner->async_generator = !scanner->async_generator;
  return emit(lexer, valid, mark);
}

static inline bool restricted_operand(const Lexeme *next, const bool *valid) {
  return valid[RESTRICTED_OPERAND] &&
    ((next->word &&
       strcmp(next->text, "in") &&
       strcmp(next->text, "instanceof")) ||
      is_ascii_digit(next->first) ||
      is_one_of("([{#!~*/+-'\"`.", next->first));
}

static inline bool separated(const Lexeme *next, const bool *valid) {
  return next->after_line_break &&
    ((valid[ASI] && next->first != ';' && !continues(next, valid)) ||
      restricted_operand(next, valid) ||
      !strcmp(next->text, "=>") ||
      (valid[POSTFIX_INCREMENT] && !strcmp(next->text, "++")) ||
      (valid[POSTFIX_DECREMENT] && !strcmp(next->text, "--")));
}

static inline void settle_line_break(
  ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  bool after_comment
) {
  bool covered = scanner->comment_covered;
  Lexeme next = read_past_whitespace(lexer, scanner->after_line_break);
  if (!next.comment) scanner->after_line_break &= separated(&next, valid);
  scanner->comment_covered = after_comment && next.comment && !next.spaced;
  if (covered || !scanner->comment_covered) return;
  while (next.comment && !next.spaced) next = read_past_comment(lexer, &next);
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
  if (scanner->after_line_break)
    settle_line_break(scanner, lexer, valid, false);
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
  settle_line_break(scanner, lexer, valid, true);
  return emit(lexer, valid, marker);
}

#ifdef ECMASCRIPT_SCRIPT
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
  if (!scanner->strict_depth && strict_word(next->text))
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
    !scanner->strict_depth &&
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
#ifdef ECMASCRIPT_SCRIPT
  if (
    (!scanner->async_generator || scanner->ordinary_list) &&
    valid[GENERATOR_AWAIT_NAME] &&
    next->word &&
    !strcmp(next->text, "await") &&
    !explicit_property_name(lexer, valid)
  )
    return GENERATOR_AWAIT_NAME;
#endif
  return ERROR_SENTINEL;
}

static inline bool scan_async(TSLexer *lexer, const bool *valid) {
  lexer->mark_end(lexer);
  const Lexeme next = next_lexeme(lexer, false);
  if (next.after_line_break) return false;
  return (next.first == '(' && emit(lexer, valid, ASYNC_LIST_WORD)) ||
    emit(lexer, valid, ASYNC_MODIFIER);
}

static inline bool scan_word(
  ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  const Lexeme *word
) {
  const char *text = word->text;
  bool escaped = word->has_escape;
  if (!escaped) lexer->mark_end(lexer);
  if (
    valid[GENERATOR_YIELD] &&
    !scanner->ordinary_list &&
    is_keyword(word, "yield")
  ) {
    scanner->arrow_possible = false;
    return emit(lexer, valid, GENERATOR_YIELD);
  }
  if (
    valid[GENERATOR_AWAIT] &&
    scanner->async_generator &&
    !scanner->ordinary_list &&
    is_keyword(word, "await")
  )
    return emit(lexer, valid, GENERATOR_AWAIT);

  if (!escaped && word->external) {
    lexer->result_symbol = UNICODE_IDENTIFIER;
    return true;
  }
#ifdef ECMASCRIPT_SCRIPT
  if (!scanner->strict_depth) {
    enum Token list_yield = escaped ? LIST_YIELD_START : LIST_YIELD_WORD;
    if (
      valid[list_yield] &&
      scanner->ordinary_list &&
      !strcmp(text, "yield") &&
      !explicit_property_name(lexer, valid)
    )
      return emit(lexer, valid, list_yield);
    if (is_keyword(word, "with") && emit(lexer, valid, WITH_STATEMENT_KEYWORD))
      return true;
    if (
      !strcmp(text, "yield") &&
      emit(lexer, valid, escaped ? SLOPPY_YIELD_START : SLOPPY_YIELD_WORD)
    )
      return true;
    enum Token binding = escaped ? SLOPPY_BINDING_START : SLOPPY_BINDING_WORD;
    if (valid[binding] && strict_word(text)) {
      if (
        valid[LET] &&
        is_keyword(word, "let") &&
        follows_let_declaration(lexer, true)
      )
        return false;
      return emit(lexer, valid, binding);
    }
  }
  if (
    escaped && !strcmp(text, "await") && emit(lexer, valid, ESCAPED_AWAIT_START)
  )
    return true;
#endif
  if (!escaped) return false;
  if (reserved_word(text))
    return emit(lexer, valid, ESCAPED_RESERVED_IDENTIFIER_START);
  return emit(lexer, valid, ESCAPED_IDENTIFIER_START);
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
    !scanner->strict_depth &&
    emit(lexer, valid, ANNEX_INITIALIZER)
  )
    return true;
  if (first == '}' && (valid[SCOPE_END] || valid[RESTORE_GENERATOR])) {
    if (scanner->strict_depth) scanner->strict_depth--;
    if (!valid[RESTORE_GENERATOR]) return emit(lexer, valid, SCOPE_END);
    scanner->async_generator = !scanner->async_generator;
    return emit(lexer, valid, RESTORE_GENERATOR);
  }
#endif
  if (!strcmp(text, "?.")) return emit(lexer, valid, OPTIONAL_CHAIN_OPERATOR);
  if (!strcmp(text, "=>"))
    return emit(lexer, valid, ARROW) ||
      (scanner->arrow_possible && emit(lexer, valid, ASYNC_ARROW));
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
  bool ends = separated(next, valid);
  if (
    ends &&
    continues_operand(next) &&
    !valid[CLOSED] &&
    !valid[RESTRICTED_OPERAND]
  )
    return false;
  if (first != ';' && emit(lexer, valid, DO_SEMICOLON)) return true;
  if ((ends || first == '}' || next->eof) && emit(lexer, valid, ASI))
    return true;
  if (ends) return false;
  if (restricted_operand(next, valid))
    return emit(lexer, valid, RESTRICTED_OPERAND);
  if (first != '{' && !next->eof && emit(lexer, valid, CONCISE_START))
    return true;
  enum Token mark = leading_mark(scanner, lexer, valid, next);
  if (mark != ERROR_SENTINEL) {
#ifdef ECMASCRIPT_SCRIPT
    if (mark == GENERATOR_AWAIT_NAME) scanner->arrow_possible = false;
#endif
    return emit(lexer, valid, mark);
  }
  if (valid[ASYNC_MODIFIER] && is_keyword(next, "async"))
    return scan_async(lexer, valid);
  if (first == '/') return scan_slash(scanner, lexer, valid);
  return next->word ? scan_word(scanner, lexer, valid, next)
                    : scan_punctuator(scanner, lexer, valid, next);
}

static inline bool
scan_boundary(ScannerState *scanner, TSLexer *lexer, const bool *valid) {
  int32_t first = lexer->lookahead;
  if (valid[SOURCE_START]) {
    lexer->mark_end(lexer);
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
    scanner->strict_depth = strict_directive(lexer, true) ? 1 : 0;
#endif
    return true;
  }
#ifdef ECMASCRIPT_SCRIPT
  if (valid[NON_STRICT] && !scanner->strict_depth) {
    lexer->mark_end(lexer);
    return emit(lexer, valid, NON_STRICT);
  }
  if (valid[CLASS_SCOPE]) {
    lexer->mark_end(lexer);
    scanner->strict_depth++;
    return emit(lexer, valid, CLASS_SCOPE);
  }
  if (valid[FUNCTION_SCOPE]) {
    lexer->mark_end(lexer);
    if (scanner->strict_depth || strict_directive(lexer, false))
      scanner->strict_depth++;
    return emit(lexer, valid, FUNCTION_SCOPE);
  }
#endif
  if (mark_generator(scanner, lexer, valid)) return true;
  if (mark_async_list(scanner, lexer, valid)) return true;
  if (valid[HEX_RUN]) return scan_digit_run(lexer, HEX_RUN, 16);
  if (valid[OCTAL_RUN]) return scan_digit_run(lexer, OCTAL_RUN, 8);
  if (valid[BINARY_RUN]) return scan_digit_run(lexer, BINARY_RUN, 2);
  if (valid[DECIMAL_RUN] && is_ascii_digit(first))
    return scan_digit_run(lexer, DECIMAL_RUN, 10);
#ifdef ECMASCRIPT_SCRIPT
  if (
    !scanner->strict_depth &&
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
    lexer->mark_end(lexer);
    return !(valid[DECIMAL_INTEGER_END] && first == '.') &&
      first != '\\' &&
      identifier_kind(lookahead_scalar(lexer)) != 2 &&
      !is_ascii_digit(first);
  }
  bool newline = false;
  if (skip_whitespace(lexer, &newline))
    return scan_whitespace(scanner, lexer, valid, newline);
  lexer->mark_end(lexer);
  if (first == '#' && valid[PRIVATE_IDENTIFIER])
    return scan_private_identifier(lexer);
  const Lexeme next = read_lexeme(lexer, scanner->after_line_break);
  if (identifier_candidate(first) && !next.word) return false;
  if (next.comment) return scan_comment_marker(scanner, lexer, valid, &next);
  return scan_token(scanner, lexer, valid, &next);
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
  bool any = private_name;
  while (!at_eof(lexer)) {
    uint32_t c = (uint32_t)lexer->lookahead;
    if (!is_lead_surrogate(c) && !identifier_kind(c)) break;
    if (!identifier_kind(take_scalar(lexer))) break;
    any = true;
    lexer->mark_end(lexer);
  }
  if (!any) return emit(lexer, valid, IDENTIFIER_END);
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
  if (valid[SIMPLE_ESCAPE] && lexer->lookahead == '\\')
    return scan_escape(
      lexer,
      valid,
#ifdef ECMASCRIPT_SCRIPT
      !scanner->strict_depth && (valid[SINGLE_STRING] || valid[DOUBLE_STRING])
#else
      false
#endif
    );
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
  if (lexer->result_symbol != DIVIDE && lexer->result_symbol != WHITESPACE)
    next.slash_unclosed = false;
  if (
    lexer->result_symbol != SOURCE_START &&
    (lexer->result_symbol < WHITESPACE ||
      lexer->result_symbol > BLOCK_COMMENT_END)
  )
    next.after_line_break = false;
  *scanner = next;
  return true;
}

#endif
