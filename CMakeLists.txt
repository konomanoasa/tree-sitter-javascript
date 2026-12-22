cmake_minimum_required(VERSION 3.21)

file(READ tree-sitter.json manifest)
string(JSON VERSION GET "${manifest}" metadata version)
string(JSON DESCRIPTION GET "${manifest}" metadata description)
string(JSON HOMEPAGE_URL GET "${manifest}" metadata links repository)
project(tree-sitter-javascript
  VERSION "${VERSION}"
  DESCRIPTION "${DESCRIPTION}"
  HOMEPAGE_URL "${HOMEPAGE_URL}"
  LANGUAGES C
)

include(GNUInstallDirs)
option(BUILD_SHARED_LIBS "Build shared libraries" ON)
option(TREE_SITTER_REUSE_ALLOCATOR "Reuse the Tree-sitter allocator" OFF)

set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS tree-sitter.json src/parser.c)
file(STRINGS src/parser.c abi REGEX "^#define LANGUAGE_VERSION [0-9]+$")
string(REGEX MATCH "[0-9]+" abi "${abi}")

add_library(tree-sitter-javascript
  src/parser.c src/scanner.c
  js_script/src/parser.c js_script/src/scanner.c
)
target_include_directories(tree-sitter-javascript
  PRIVATE src
  INTERFACE
    "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/bindings/c>"
    "$<INSTALL_INTERFACE:${CMAKE_INSTALL_INCLUDEDIR}>"
)
target_compile_definitions(tree-sitter-javascript PRIVATE
  $<$<BOOL:${TREE_SITTER_REUSE_ALLOCATOR}>:TREE_SITTER_REUSE_ALLOCATOR>
  $<$<CONFIG:Debug>:TREE_SITTER_DEBUG>
)
set_target_properties(tree-sitter-javascript PROPERTIES
  C_STANDARD 17
  C_STANDARD_REQUIRED ON
  C_EXTENSIONS OFF
  C_VISIBILITY_PRESET hidden
  POSITION_INDEPENDENT_CODE ON
  SOVERSION "${abi}.${PROJECT_VERSION_MAJOR}"
)

file(RELATIVE_PATH to_prefix "${CMAKE_INSTALL_FULL_LIBDIR}/pkgconfig" "${CMAKE_INSTALL_PREFIX}")
set(PREFIX "\${pcfiledir}/${to_prefix}")
foreach(dir LIBDIR INCLUDEDIR)
  file(RELATIVE_PATH relative "${CMAKE_INSTALL_PREFIX}" "${CMAKE_INSTALL_FULL_${dir}}")
  set(${dir} "\${prefix}/${relative}")
endforeach()
configure_file(bindings/c/tree-sitter-javascript.pc.in tree-sitter-javascript.pc @ONLY)

install(TARGETS tree-sitter-javascript)
install(FILES bindings/c/tree_sitter/tree-sitter-javascript.h DESTINATION "${CMAKE_INSTALL_INCLUDEDIR}/tree_sitter")
install(FILES "${CMAKE_CURRENT_BINARY_DIR}/tree-sitter-javascript.pc" DESTINATION "${CMAKE_INSTALL_LIBDIR}/pkgconfig")
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS
  common/queries/highlights.scm queries/highlights.scm js_script/queries/highlights.scm
)
file(READ common/queries/highlights.scm common)
function(install_highlights grammar path)
  file(READ "${path}" specific)
  set(query "${CMAKE_CURRENT_BINARY_DIR}/${grammar}-highlights.scm")
  file(WRITE "${query}" "${common}${specific}")
  install(FILES "${query}" DESTINATION "${CMAKE_INSTALL_DATADIR}/tree-sitter/queries/${grammar}" RENAME highlights.scm)
endfunction()
install_highlights(js_module queries/highlights.scm)
install_highlights(js_script js_script/queries/highlights.scm)

add_custom_target(ts-test COMMAND tree-sitter test WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}")
