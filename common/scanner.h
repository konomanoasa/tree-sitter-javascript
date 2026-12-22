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

static inline bool source_character(TSLexer *lexer) {
  return lexer->lookahead >= 0 && !lexer->eof(lexer);
}

static inline bool line_end(int32_t c) {
  return c == '\r' || c == '\n' || c == 0x2028 || c == 0x2029;
}

static inline bool whitespace(int32_t c) {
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

// Reads past a surrogate pair, so callers mark the token end first.
static inline uint32_t lookahead_scalar(TSLexer *lexer) {
  uint32_t c = (uint32_t)lexer->lookahead;
  return is_lead_surrogate(c) ? take_scalar(lexer) : c;
}

static inline bool starts_supplementary(int32_t c) {
  return c > 0xffff || is_lead_surrogate((uint32_t)c);
}

static inline bool identifier_candidate(int32_t c) {
  return c == '\\' ||
    starts_supplementary(c) ||
    identifier_kind((uint32_t)c) == 2;
}

static inline bool read_identifier(
  TSLexer *lexer,
  char word[16],
  bool *external,
  bool *has_escape
) {
  size_t length = 0;
  unsigned minimum = 2;
  *external = false;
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
      *external = true;
      if (has_escape) *has_escape = true;
    } else if (starts_supplementary((int32_t)c)) {
      c = take_scalar(lexer);
      if (identifier_kind(c) < minimum) return false;
      *external = true;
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

static inline bool
listed(const char *word, const char *const *words, size_t count) {
  for (size_t i = 0; i < count; i++)
    if (strcmp(word, words[i]) == 0) return true;
  return false;
}

static inline bool scan_private_identifier(TSLexer *lexer) {
  char text[16] = {0};
  bool escaped = false;
  bool has_escape = false;
  lexer->mark_end(lexer);
  advance(lexer);
  if (!read_identifier(lexer, text, &escaped, &has_escape)) return false;
  if (!has_escape) lexer->mark_end(lexer);
  lexer->result_symbol =
    has_escape ? ESCAPED_PRIVATE_START : PRIVATE_IDENTIFIER;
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
  return valid[RX_NUL] ||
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

static inline bool scan_supplementary(TSLexer *lexer, const bool *valid) {
  return take_scalar(lexer) > 0xffff && emit(lexer, valid, RX_SUPPLEMENTARY);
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
  if (valid[RX_SUPPLEMENTARY] && starts_supplementary(c))
    return scan_supplementary(lexer, valid);
  if (c == 0 && valid[RX_NUL]) {
    advance(lexer);
    lexer->result_symbol = RX_NUL;
    return true;
  }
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
  uint32_t pending_slashes;
  bool after_line_break;
#ifdef ECMASCRIPT_SCRIPT
  uint32_t strict_depth;
#endif
} ScannerState;

static inline bool
scan_slash(ScannerState *scanner, TSLexer *lexer, const bool *valid) {
  bool recovering = valid[ERROR_SENTINEL];
  if (recovering && (!valid[DIVIDE] || is_one_of("/*=", lexer->lookahead)))
    return false;
  if (scanner->pending_slashes && valid[DIVIDE] && lexer->lookahead != '=') {
    scanner->pending_slashes--;
    lexer->mark_end(lexer);
    return emit(lexer, valid, DIVIDE);
  }
  if (
    !recovering &&
    !valid[RX_OPEN_ORDINARY] &&
    !valid[RX_OPEN_U] &&
    !valid[RX_OPEN_V]
  )
    return false;
  lexer->mark_end(lexer);
  uint32_t inner_slashes = 0, overlapping_slashes = 0;
  RegexpState next = {.mode = REGEXP_ORDINARY};
  bool in_class = false;
  while (in_class || lexer->lookahead != '/') {
    int32_t c = lexer->lookahead;
    if (lexer->eof(lexer) || line_end(c)) break;
    advance(lexer);
    if (c == '\\') {
      if (lexer->eof(lexer) || line_end(lexer->lookahead)) break;
      next.has_inner_slash |= lexer->lookahead == '/';
      advance(lexer);
    } else if (in_class) {
      if (c == '/') {
        next.has_inner_slash = true;
        if (recovering && is_one_of("/*=", lexer->lookahead)) return false;
        inner_slashes++;
      } else if (c == '[') overlapping_slashes = inner_slashes;
      else if (c == ']') in_class = false;
    } else if (c == '[') {
      if (scanner->pending_slashes || (recovering && next.has_inner_slash))
        return false;
      in_class = true;
      inner_slashes = 0;
      overlapping_slashes = 0;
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
    if (!overlapping_slashes) return false;
    if (recovering) {
      // Slashes before the last '[' would rescan the same unterminated pattern.
      scanner->pending_slashes = overlapping_slashes;
      return emit(lexer, valid, DIVIDE);
    }
    if (!in_class) return false;
    while (whitespace(lexer->lookahead)) advance(lexer);
    if (!lexer->eof(lexer) && !is_one_of("]/", lexer->lookahead)) return false;
    if (!emit(lexer, valid, RX_OPEN_ORDINARY)) return false;
    scanner->regexp = next;
    return true;
  }
  if (recovering) return false;
  advance(lexer);
  unsigned flags = 0;
  for (;;) {
    int32_t c = lexer->lookahead;
    if (!identifier_kind(lookahead_scalar(lexer))) break;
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
  if (
    regexp->mode == JAVASCRIPT &&
    !scanner->pending_slashes &&
    !scanner->after_line_break
#ifdef ECMASCRIPT_SCRIPT
    && !scanner->strict_depth
#endif
  )
    return 0;
  buffer[0] = (char)regexp->mode;
  buffer[1] = (char)(regexp->has_named_capture |
    (scanner->after_line_break << 1) |
    (regexp->has_inner_slash << 2));
  write_u32(
    buffer + 2,
    regexp->mode == JAVASCRIPT ? scanner->pending_slashes
                               : regexp->capture_count
  );
#ifdef ECMASCRIPT_SCRIPT
  if (scanner->strict_depth) {
    write_u32(buffer + 6, scanner->strict_depth);
    return 10;
  }
#endif
  return 6;
}

static inline void
deserialize(void *payload, const char *buffer, unsigned length) {
  ScannerState *scanner = payload;
  if (!scanner) return;
  *scanner = (ScannerState){0};
  RegexpState *regexp = &scanner->regexp;
  if (
    (
      length != 6
#ifdef ECMASCRIPT_SCRIPT
      && length != 10
#endif
    ) ||
    (unsigned char)buffer[0] > REGEXP_V
  )
    return;
#ifdef ECMASCRIPT_SCRIPT
  if (length == 10) scanner->strict_depth = read_u32(buffer + 6);
#endif
  regexp->mode = (unsigned char)buffer[0];
  regexp->has_named_capture = (buffer[1] & 1) != 0;
  regexp->has_inner_slash = (buffer[1] & 4) != 0;
  scanner->after_line_break = (buffer[1] & 2) != 0;
  if (regexp->mode == JAVASCRIPT)
    scanner->pending_slashes = read_u32(buffer + 2);
  else regexp->capture_count = read_u32(buffer + 2);
}

static inline void skip_to_line_end(TSLexer *lexer) {
  while (source_character(lexer) && !line_end(lexer->lookahead)) advance(lexer);
}

static inline bool
comment_tail(TSLexer *lexer, bool *newline, bool mark_start) {
  bool line = lexer->lookahead == '/';
  advance(lexer);
  if (mark_start) lexer->mark_end(lexer);
  if (line) {
    skip_to_line_end(lexer);
    return true;
  }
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

enum { NEXT_EOF = -1, NEXT_OPERATOR = -2, NEXT_UPDATE = -3 };

static inline int32_t next_significant(TSLexer *lexer, bool *newline) {
  for (;;) {
    while (whitespace(lexer->lookahead)) {
      *newline |= line_end(lexer->lookahead);
      advance(lexer);
    }
    if (lexer->eof(lexer)) return NEXT_EOF;
    int32_t c = lexer->lookahead;
    if (take(lexer, '/')) {
      if (lexer->lookahead != '/' && lexer->lookahead != '*')
        return NEXT_OPERATOR;
      if (!comment_tail(lexer, newline, false)) return NEXT_EOF;
#ifdef ECMASCRIPT_SCRIPT
    } else if (take(lexer, '<')) {
      if (!take(lexer, '!') || !take(lexer, '-') || !take(lexer, '-'))
        return NEXT_OPERATOR;
      skip_to_line_end(lexer);
    } else if (take(lexer, '-')) {
      if (!take(lexer, '-')) return NEXT_OPERATOR;
      if (!*newline || !take(lexer, '>')) return NEXT_UPDATE;
      skip_to_line_end(lexer);
#endif
    } else return c;
  }
}

static inline bool skip_layout(TSLexer *lexer, bool same_line) {
  bool newline = false;
  int32_t next = next_significant(lexer, &newline);
  return (!same_line || !newline) &&
    (next == NEXT_EOF || next == lexer->lookahead);
}

#ifdef ECMASCRIPT_SCRIPT
static inline bool strict_word(const char *text) {
  return listed(text, strict_words, LENGTH(strict_words));
}

static inline bool follows_let_declaration(TSLexer *lexer, bool item) {
  bool newline = false;
  int32_t next = next_significant(lexer, &newline);
  if (next == '[') return true;
  if (!item) return false;
  if (next == '{') return true;
  if (!identifier_candidate(next)) return false;
  char word[16];
  bool escaped;
  return read_identifier(lexer, word, &escaped, NULL) &&
    (!reserved_word(word) ||
      strict_word(word) ||
      !strcmp(word, "await") ||
      !strcmp(word, "yield"));
}
#endif

static inline bool expression_word(const char *word) {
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
  return listed(word, starters, LENGTH(starters)) || !reserved_word(word);
}

static inline bool
next_word(TSLexer *lexer, const char *expected, bool same_line) {
  if (!skip_layout(lexer, same_line)) return false;
  for (; *expected; expected++) {
    if (lexer->lookahead != *expected) return false;
    advance(lexer);
  }
  return lexer->lookahead != '\\' && !identifier_kind(lookahead_scalar(lexer));
}

static inline bool continuation(
  const bool *valid,
  const char *token,
  int32_t first,
  bool word,
  bool escaped
) {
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
    if (strcmp(token, contextual[i].text) == 0)
      return valid[contextual[i].symbol];
  }
  return listed(token, punctuators, LENGTH(punctuators));
}

static inline bool punctuation_prefix(const char *prefix, bool line_start) {
  static const char *const special[] = {"++", "--", "=>", "?."};
  size_t n = strlen(prefix);
#ifdef ECMASCRIPT_SCRIPT
  if (line_start && strncmp("-->", prefix, n) == 0) return true;
#else
  (void)line_start;
#endif
  for (size_t i = 0; i < LENGTH(special); i++) {
    if (strncmp(special[i], prefix, n) == 0) return true;
  }
  for (size_t i = 0; i < LENGTH(punctuators); i++) {
    if (strncmp(punctuators[i], prefix, n) == 0) return true;
  }
  return false;
}

static inline void read_punctuation(
  TSLexer *lexer,
  char text[16],
  bool check_continuation,
  bool line_start
) {
  int32_t first = lexer->lookahead;
  text[0] = first > 0 && first < 128 ? (char)first : '\1';
  advance(lexer);
#ifdef ECMASCRIPT_SCRIPT
  if (first == '<' && take(lexer, '!')) {
    if (take(lexer, '-') && take(lexer, '-'))
      memcpy(text, "<!--", sizeof "<!--");
    return;
  }
#endif
  if (!check_continuation && !is_one_of("+-=?", first)) return;
  for (
    size_t i = 1; i < 4 && lexer->lookahead > 0 && lexer->lookahead < 128; i++
  ) {
    text[i] = (char)lexer->lookahead;
    if (!punctuation_prefix(text, line_start)) {
      text[i] = '\0';
      break;
    }
    advance(lexer);
  }
  if (strcmp(text, ".") == 0 && is_ascii_digit(lexer->lookahead)) text[1] = '0';
  if (strcmp(text, "?.") == 0 && is_ascii_digit(lexer->lookahead))
    text[1] = '\0';
}

static inline bool continues_string(TSLexer *lexer, int32_t next) {
  if (next == NEXT_OPERATOR) return true;
  if (next < 0 || next == '\'' || next == '"') return false;
  static const bool valid[TOKEN_COUNT] = {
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
  char text[16] = {0};
  bool escaped = false;
  bool word = identifier_candidate(next);
  if (word) {
    if (!read_identifier(lexer, text, &escaped, NULL)) return false;
  } else {
    read_punctuation(lexer, text, true, false);
  }
  return continuation(valid, text, next, word, escaped);
}

static inline bool strict_directive(TSLexer *lexer, bool line_start) {
  bool newline = line_start;
  int32_t next = next_significant(lexer, &newline);
  while (next == '\'' || next == '"') {
    const int32_t quote = next;
    const char *expected = "use strict";
    bool matches = true;
    advance(lexer);
    while (lexer->lookahead != quote) {
      int32_t c = lexer->lookahead;
      if (lexer->eof(lexer) || c == '\n' || c == '\r') return false;
      advance(lexer);
      if (matches && *expected && c == *expected) expected++;
      else matches = false;
      if (c == '\\') {
        if (lexer->eof(lexer)) return false;
        if (take(lexer, '\r')) take(lexer, '\n');
        else advance(lexer);
      }
    }
    advance(lexer);
    newline = false;
    next = next_significant(lexer, &newline);
    if (next == ';') {
      if (matches && !*expected) return true;
      advance(lexer);
      newline = false;
      next = next_significant(lexer, &newline);
    } else {
      if (
        next != '}' &&
        next != NEXT_EOF &&
        (!newline || continues_string(lexer, next))
      )
        return false;
      if (matches && !*expected) return true;
    }
  }
  return false;
}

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

// Check `new .target` vs `new .5` one character at a time to stay linear.
static inline bool allows_layout(TSLexer *lexer, const bool *valid) {
  int32_t c = lexer->lookahead;
  return !valid[DECIMAL_RUN] || c == 't' || c == '/' || whitespace(c);
}

static inline bool
scan_boundary(ScannerState *scanner, TSLexer *lexer, const bool *valid) {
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
#endif
  if (valid[FUNCTION_SCOPE] || valid[DIRECTIVE_SCOPE]) {
    lexer->mark_end(lexer);
    bool directive = strict_directive(lexer, false);
    if (!emit(lexer, valid, directive ? DIRECTIVE_SCOPE : FUNCTION_SCOPE))
      return false;
#ifdef ECMASCRIPT_SCRIPT
    if (directive || scanner->strict_depth) scanner->strict_depth++;
#endif
    return true;
  }
  if (valid[HEX_RUN]) return scan_digit_run(lexer, HEX_RUN, 16);
  if (valid[OCTAL_RUN]) return scan_digit_run(lexer, OCTAL_RUN, 8);
  if (valid[BINARY_RUN]) return scan_digit_run(lexer, BINARY_RUN, 2);
  int32_t first = lexer->lookahead;
  if (valid[DECIMAL_RUN] && is_ascii_digit(first))
    return scan_digit_run(lexer, DECIMAL_RUN, 10);
#ifdef ECMASCRIPT_SCRIPT
  if (
    !scanner->strict_depth &&
    first == '0' &&
    (valid[LEGACY_OCTAL_INTEGER] || valid[LEGACY_DECIMAL_INTEGER])
  ) {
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
  bool eof = lexer->eof(lexer);
  if (whitespace(first)) {
    do {
      scanner->after_line_break |= line_end(lexer->lookahead);
      advance(lexer);
    } while (whitespace(lexer->lookahead));
    lexer->mark_end(lexer);
    return allows_layout(lexer, valid) && emit(lexer, valid, WHITESPACE);
  }
  lexer->mark_end(lexer);
  char text[16] = {0};
  bool escaped = false;
  bool has_escape = false;
  bool word = identifier_candidate(first);
  if (first == '/') {
    advance(lexer);
    if (lexer->lookahead == '/' || lexer->lookahead == '*') {
      enum Token start =
        lexer->lookahead == '/' ? LINE_COMMENT_START : BLOCK_COMMENT_START;
      if (
        !valid[start] || !comment_tail(lexer, &scanner->after_line_break, true)
      )
        return false;
      return allows_layout(lexer, valid) && emit(lexer, valid, start);
    }
    text[0] = '/';
  } else if (word) {
    if (!read_identifier(lexer, text, &escaped, &has_escape)) return false;
  } else if (!eof) {
    if (first == '#' && valid[PRIVATE_IDENTIFIER])
      return scan_private_identifier(lexer);
    read_punctuation(
      lexer,
      text,
      scanner->after_line_break && valid[ASI],
      scanner->after_line_break
    );
#ifdef ECMASCRIPT_SCRIPT
    if (!strcmp(text, "<!--") || !strcmp(text, "-->")) {
      lexer->mark_end(lexer);
      return emit(lexer, valid, LINE_COMMENT_START);
    }
#endif
  }

  bool newline = scanner->after_line_break;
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
    ((word && strcmp(text, "in") && strcmp(text, "instanceof")) ||
      is_ascii_digit(first) ||
      is_one_of("([{#!~*/+-'\"`.", first));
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
#ifdef ECMASCRIPT_SCRIPT
  bool let = word && !escaped && strcmp(text, "let") == 0;
#endif
  if (valid[FOR_OF_START] || valid[FOR_ASYNC_OF_START]) {
    enum Token start = FOR_OF_START;
    if (async && next_word(lexer, "of", false)) start = FOR_ASYNC_OF_START;
#ifdef ECMASCRIPT_SCRIPT
    else if (let && !follows_let_declaration(lexer, true))
      start = FOR_LET_START;
#endif
    return emit(lexer, valid, start);
  }
  if (async && (valid[ASYNC_DECLARATION_START] || valid[EXPRESSION_START])) {
    return emit(
      lexer,
      valid,
      next_word(lexer, "function", true) ? ASYNC_DECLARATION_START
                                         : EXPRESSION_START
    );
  }
#ifdef ECMASCRIPT_SCRIPT
  if (
    valid[ANNEX_FUNCTION_START] &&
    !scanner->strict_depth &&
    !escaped &&
    !strcmp(text, "function")
  )
    return emit(lexer, valid, ANNEX_FUNCTION_START);
#else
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
#endif
  if (valid[EXPRESSION_START]) {
    bool starts = word
      ? expression_word(text)
      : is_ascii_digit(first) || is_one_of("([#!~+-'\"/`.", first);
#ifdef ECMASCRIPT_SCRIPT
    if (word && !scanner->strict_depth && strict_word(text)) {
      starts = true;
      if (let) starts = !follows_let_declaration(lexer, valid[LET]);
    }
#endif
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
  if (first == '/') return scan_slash(scanner, lexer, valid);
  if (!has_escape) lexer->mark_end(lexer);
  if (escaped && !has_escape) {
    // Owns every word with a supplementary character, because the generated
    // lexer may see only half of a UTF-16 surrogate pair.
    lexer->result_symbol = UNICODE_IDENTIFIER;
    return true;
  }
#ifdef ECMASCRIPT_SCRIPT
  if (
    first == '=' &&
    !strcmp(text, "=") &&
    !scanner->strict_depth &&
    emit(lexer, valid, ANNEX_INITIALIZER)
  )
    return true;
  if (first == '}' && valid[SCOPE_END]) {
    if (scanner->strict_depth) scanner->strict_depth--;
    return emit(lexer, valid, SCOPE_END);
  }
  if (word && !scanner->strict_depth) {
    if (
      !escaped &&
      !strcmp(text, "with") &&
      emit(lexer, valid, WITH_STATEMENT_KEYWORD)
    )
      return true;
    if (
      !strcmp(text, "yield") &&
      emit(lexer, valid, escaped ? SLOPPY_YIELD_START : SLOPPY_YIELD_WORD)
    )
      return true;
    if (
      (
        strict_word(text) || !strcmp(text, "eval") || !strcmp(text, "arguments")
      ) &&
      valid[escaped ? SLOPPY_BINDING_START : SLOPPY_BINDING_WORD]
    ) {
      if (valid[LET] && let && follows_let_declaration(lexer, true))
        return false;
      return emit(
        lexer,
        valid,
        escaped ? SLOPPY_BINDING_START : SLOPPY_BINDING_WORD
      );
    }
  }
#endif
  if (escaped) {
#ifdef ECMASCRIPT_SCRIPT
    if (!strcmp(text, "await") && emit(lexer, valid, ESCAPED_AWAIT_START))
      return true;
#endif
    if (reserved_word(text))
      return emit(lexer, valid, ESCAPED_RESERVED_IDENTIFIER_START);
    if (!strcmp(text, "eval") || !strcmp(text, "arguments"))
      return emit(lexer, valid, ESCAPED_STRICT_NAME_START);
    return emit(lexer, valid, ESCAPED_IDENTIFIER_START);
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

static inline bool comment_piece(TSLexer *lexer, const bool *valid) {
  if (valid[LINE_COMMENT_END]) {
    if (lexer->lookahead < 0) return false;
    bool empty = lexer->eof(lexer) || line_end(lexer->lookahead);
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
  while (!lexer->eof(lexer)) {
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
scan_javascript(ScannerState *scanner, TSLexer *lexer, const bool *valid) {
  if (valid[ERROR_SENTINEL]) {
    if (starts_supplementary(lexer->lookahead))
      return scan_supplementary(lexer, valid);
    if (scanner->regexp.mode == JAVASCRIPT && take(lexer, '/'))
      return scan_slash(scanner, lexer, valid);
    if (
      scanner->regexp.mode == JAVASCRIPT &&
      valid[PRIVATE_IDENTIFIER] &&
      lexer->lookahead == '#'
    )
      return scan_private_identifier(lexer);
    return scanner->regexp.mode != JAVASCRIPT &&
      !scanner->regexp.has_inner_slash &&
      lexer->lookahead == '/' &&
      close_regexp(&scanner->regexp, lexer, valid);
  }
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
  if (
    lexer->result_symbol != DIVIDE &&
    (lexer->result_symbol != WHITESPACE || next.after_line_break)
  )
    next.pending_slashes = 0;
  if (
    lexer->result_symbol != WHITESPACE &&
    !(lexer->result_symbol >= LINE_COMMENT_START &&
      lexer->result_symbol <= BLOCK_COMMENT_END)
  )
    next.after_line_break = false;
#ifdef ECMASCRIPT_SCRIPT
  if (lexer->result_symbol == SOURCE_START) next.after_line_break = true;
#endif
  *scanner = next;
  return true;
}

#endif
