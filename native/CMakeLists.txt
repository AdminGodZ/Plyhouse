# The program that runs checkers engines made for CheckerBoard. Built by scripts/build-regicide.ts.
cmake_minimum_required(VERSION 3.20)
project(CheckerBoardHost LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

find_package(Threads REQUIRED)
add_executable(checkerboard-host checkerboard-host.cpp)
target_link_libraries(checkerboard-host PRIVATE Threads::Threads ${CMAKE_DL_LIBS})
if(NOT MSVC)
  target_compile_options(checkerboard-host PRIVATE -Wall -Wextra)
endif()

# An engine for the tests of the program. It is not part of Plyhouse.
add_library(test-engine MODULE test-engine.cpp)
target_link_libraries(test-engine PRIVATE Threads::Threads)
set_target_properties(test-engine PROPERTIES PREFIX "")
