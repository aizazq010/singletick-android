#include <jni.h>
#include <node.h>
#include <string>
#include <cstdlib>
#include <unistd.h>

// One Node instance per engine process. No WhatsApp client is started here.
extern "C" JNIEXPORT jint JNICALL
Java_com_singletick_v8_foundation_NativeNode_nativeStart(
    JNIEnv* env, jclass, jstring jEntry, jstring jWorking, jstring jCache) {
  if (!jEntry || !jWorking || !jCache) return -1;
  const char* entry = env->GetStringUTFChars(jEntry, nullptr);
  const char* working = env->GetStringUTFChars(jWorking, nullptr);
  const char* cache = env->GetStringUTFChars(jCache, nullptr);
  if (!entry || !working || !cache) {
    if (entry) env->ReleaseStringUTFChars(jEntry, entry);
    if (working) env->ReleaseStringUTFChars(jWorking, working);
    if (cache) env->ReleaseStringUTFChars(jCache, cache);
    return -2;
  }
  std::string script(entry), home(working), tmp(cache);
  env->ReleaseStringUTFChars(jEntry, entry);
  env->ReleaseStringUTFChars(jWorking, working);
  env->ReleaseStringUTFChars(jCache, cache);
  if (script.empty() || home.empty() || tmp.empty()) return -3;
  if (chdir(home.c_str()) != 0) return -4;
  setenv("HOME", home.c_str(), 1);
  setenv("TMPDIR", tmp.c_str(), 1);
  setenv("ST_OFFLINE_RUNTIME_SMOKE", "1", 1);
  char binary[] = "node";
  char* argv[] = {binary, script.data(), nullptr};
  return node::Start(2, argv);
}
