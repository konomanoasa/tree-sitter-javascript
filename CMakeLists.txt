cmake_minimum_required(VERSION 3.21)

option(TREE_SITTER_BUILD_C_TEST "Build the C binding test" OFF)
if(TREE_SITTER_BUILD_C_TEST)
  if(NOT DEFINED ENV{VCPKG_ROOT})
    message(FATAL_ERROR "Set VCPKG_ROOT to build the C binding test.")
  endif()
  set(CMAKE_TOOLCHAIN_FILE "$ENV{VCPKG_ROOT}/scripts/buildsystems/vcpkg.cmake")
  set(VCPKG_INSTALLED_DIR "${CMAKE_CURRENT_SOURCE_DIR}/vcpkg_installed" CACHE PATH "Local vcpkg packages")
  set(CMAKE_BUILD_TYPE Release CACHE STRING "Build type")
  set(CMAKE_EXPORT_COMPILE_COMMANDS ON)
  set(BUILD_SHARED_LIBS OFF)
endif()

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
  queries/highlights.scm queries/js_module/highlights.scm queries/js_script/highlights.scm
)
file(READ queries/highlights.scm common)
set(highlights "")
foreach(grammar js_module js_script)
  file(READ "queries/${grammar}/highlights.scm" specific)
  set(query "${CMAKE_CURRENT_BINARY_DIR}/${grammar}-highlights.scm")
  file(WRITE "${query}" "${common}${specific}")
  list(APPEND highlights "${query}")
  install(FILES "${query}" DESTINATION "${CMAKE_INSTALL_DATADIR}/tree-sitter/queries/${grammar}" RENAME highlights.scm)
endforeach()

add_custom_target(ts-test
  COMMAND node scripts/tree-sitter.js test-corpus --rebuild
  WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}"
)

if(TREE_SITTER_BUILD_C_TEST)
  set(runtime "${VCPKG_INSTALLED_DIR}/${VCPKG_TARGET_TRIPLET}")
  find_package(unofficial-tree-sitter CONFIG REQUIRED PATHS "${runtime}" NO_DEFAULT_PATH)
  add_executable(javascript-binding-test test/c/bindings.test.c)
  target_compile_options(javascript-binding-test PRIVATE -UNDEBUG)
  target_link_libraries(javascript-binding-test PRIVATE
    tree-sitter-javascript
    unofficial::tree-sitter::tree-sitter
  )
  set_target_properties(javascript-binding-test PROPERTIES
    C_STANDARD 17
    C_STANDARD_REQUIRED ON
    C_EXTENSIONS OFF
  )
  enable_testing()
  add_test(NAME javascript-binding COMMAND javascript-binding-test ${highlights})
  file(WRITE "${CMAKE_CURRENT_BINARY_DIR}/runtime-prefix.txt" "${runtime}\n")
endif()
