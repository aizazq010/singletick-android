cmake_minimum_required(VERSION 3.22.1)
project(singletick_runtime LANGUAGES CXX)
add_library(libnode SHARED IMPORTED)
set_target_properties(libnode PROPERTIES
    IMPORTED_LOCATION "${CMAKE_CURRENT_SOURCE_DIR}/src/main/jniLibs/${ANDROID_ABI}/libnode.so")
add_library(singletick_runtime SHARED src/main/cpp/singletick_runtime_jni.cpp)
target_compile_features(singletick_runtime PRIVATE cxx_std_20)
target_include_directories(singletick_runtime PRIVATE
    "${CMAKE_CURRENT_SOURCE_DIR}/libnode/include/node")
target_link_libraries(singletick_runtime PRIVATE libnode)
target_link_options(singletick_runtime PRIVATE "-Wl,-z,max-page-size=16384")
