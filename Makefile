NAME := tree-sitter-javascript
VERSION := 0.5.0
DESCRIPTION := Tree-sitter grammars for JavaScript.
HOMEPAGE_URL := https://github.com/konomanoasa/tree-sitter-javascript

PREFIX ?= /usr/local
BINDIR ?= $(PREFIX)/bin
DATADIR ?= $(PREFIX)/share
INCLUDEDIR ?= $(PREFIX)/include
LIBDIR ?= $(PREFIX)/lib
PCLIBDIR ?= $(LIBDIR)/pkgconfig
TS ?= tree-sitter

BUILD := bindings/c/build
OBJECTS := $(BUILD)/js_module_parser.o $(BUILD)/js_module_scanner.o \
           $(BUILD)/js_script_parser.o $(BUILD)/js_script_scanner.o
STATIC := $(BUILD)/lib$(NAME).a
PC := $(BUILD)/$(NAME).pc
HEADER := tree_sitter/$(NAME).h
QUERYDIR := $(DATADIR)/tree-sitter/queries
QUERIES := $(BUILD)/js_module-highlights.scm $(BUILD)/js_script-highlights.scm
ABI := $(shell sed -n 's/^\#define LANGUAGE_VERSION //p' src/parser.c)
MAJOR := $(firstword $(subst ., ,$(VERSION)))
MACHINE := $(shell $(CC) -dumpmachine)
override CFLAGS += -std=c17 -fPIC -fvisibility=hidden

ifneq ($(findstring darwin,$(MACHINE)),)
  SHARED := lib$(NAME).dylib
  SONAME := lib$(NAME).$(ABI).dylib
  VERSIONED := lib$(NAME).$(ABI).$(MAJOR).dylib
  SHARED_FLAGS := -dynamiclib -Wl,-install_name,@rpath/$(VERSIONED)
else ifneq ($(findstring mingw,$(MACHINE)),)
  SHARED := lib$(NAME).dll
  SHARED_FLAGS := -shared -Wl,--out-implib,$(BUILD)/$(SHARED).a
else
  SHARED := lib$(NAME).so
  SONAME := $(SHARED).$(ABI)
  VERSIONED := $(SONAME).$(MAJOR)
  SHARED_FLAGS := -shared -Wl,-soname,$(VERSIONED)
endif

.PHONY: all install uninstall clean test $(PC)
all: $(STATIC) $(BUILD)/$(SHARED) $(PC) $(QUERIES)

$(BUILD):
	mkdir -p $@

$(BUILD)/js_module_parser.o: src/parser.c src/tree_sitter/parser.h
$(BUILD)/js_script_parser.o: js_script/src/parser.c js_script/src/tree_sitter/parser.h
$(BUILD)/js_module_scanner.o: src/scanner.c common/scanner.h src/tokens.h \
    src/tree_sitter/alloc.h src/tree_sitter/parser.h
$(BUILD)/js_script_scanner.o: js_script/src/scanner.c common/scanner.h js_script/src/tokens.h \
    js_script/src/tree_sitter/alloc.h js_script/src/tree_sitter/parser.h

$(OBJECTS): | $(BUILD)
	$(CC) $(CPPFLAGS) $(CFLAGS) -I$(dir $<) -c $< -o $@

$(STATIC): $(OBJECTS)
	$(AR) rcs $@ $^

$(BUILD)/$(SHARED): $(OBJECTS)
	$(CC) $(LDFLAGS) $(SHARED_FLAGS) $^ $(LDLIBS) -o $@

$(BUILD)/js_module-highlights.scm: common/queries/highlights.scm queries/highlights.scm
$(BUILD)/js_script-highlights.scm: common/queries/highlights.scm js_script/queries/highlights.scm

$(QUERIES): | $(BUILD)
	cat $^ > $@

$(PC): bindings/c/$(NAME).pc.in | $(BUILD)
	sed -e 's|@PREFIX@|$(PREFIX)|g' \
	    -e 's|@LIBDIR@|$(LIBDIR)|g' \
	    -e 's|@INCLUDEDIR@|$(INCLUDEDIR)|g' \
	    -e 's|@DESCRIPTION@|$(DESCRIPTION)|g' \
	    -e 's|@HOMEPAGE_URL@|$(HOMEPAGE_URL)|g' \
	    -e 's|@VERSION@|$(VERSION)|g' $< > $@

install: all
	install -d "$(DESTDIR)$(INCLUDEDIR)/tree_sitter" "$(DESTDIR)$(PCLIBDIR)" "$(DESTDIR)$(LIBDIR)"
	install -m644 bindings/c/$(HEADER) "$(DESTDIR)$(INCLUDEDIR)/$(HEADER)"
	install -m644 $(PC) "$(DESTDIR)$(PCLIBDIR)/$(NAME).pc"
	install -m644 $(STATIC) "$(DESTDIR)$(LIBDIR)/lib$(NAME).a"
	install -d "$(DESTDIR)$(QUERYDIR)/js_module" "$(DESTDIR)$(QUERYDIR)/js_script"
	install -m644 $(BUILD)/js_module-highlights.scm "$(DESTDIR)$(QUERYDIR)/js_module/highlights.scm"
	install -m644 $(BUILD)/js_script-highlights.scm "$(DESTDIR)$(QUERYDIR)/js_script/highlights.scm"
ifdef SONAME
	install -m755 $(BUILD)/$(SHARED) "$(DESTDIR)$(LIBDIR)/$(VERSIONED)"
	ln -sf $(VERSIONED) "$(DESTDIR)$(LIBDIR)/$(SONAME)"
	ln -sf $(SONAME) "$(DESTDIR)$(LIBDIR)/$(SHARED)"
else
	install -d "$(DESTDIR)$(BINDIR)"
	install -m755 $(BUILD)/$(SHARED) "$(DESTDIR)$(BINDIR)/$(SHARED)"
	install -m644 $(BUILD)/$(SHARED).a "$(DESTDIR)$(LIBDIR)/$(SHARED).a"
endif

uninstall:
	$(RM) "$(DESTDIR)$(INCLUDEDIR)/$(HEADER)" "$(DESTDIR)$(PCLIBDIR)/$(NAME).pc" \
	      "$(DESTDIR)$(LIBDIR)/lib$(NAME).a" \
	      "$(DESTDIR)$(QUERYDIR)/js_module/highlights.scm" "$(DESTDIR)$(QUERYDIR)/js_script/highlights.scm"
ifdef SONAME
	$(RM) "$(DESTDIR)$(LIBDIR)/$(VERSIONED)" "$(DESTDIR)$(LIBDIR)/$(SONAME)" "$(DESTDIR)$(LIBDIR)/$(SHARED)"
else
	$(RM) "$(DESTDIR)$(BINDIR)/$(SHARED)" "$(DESTDIR)$(LIBDIR)/$(SHARED).a"
endif

clean:
	$(RM) $(OBJECTS) $(STATIC) $(BUILD)/$(SHARED) $(BUILD)/$(SHARED).a $(PC) $(QUERIES)

test:
	$(TS) test
