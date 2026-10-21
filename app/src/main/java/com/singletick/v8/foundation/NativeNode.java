package com.singletick.v8.foundation;

import java.io.File;

final class NativeNode {
    private NativeNode() { }

    static boolean available() {
        try {
            System.loadLibrary("node");
            System.loadLibrary("singletick_runtime");
            return true;
        } catch (UnsatisfiedLinkError | SecurityException failure) {
            android.util.Log.e("SingleTick", "Node runtime load failed: " + failure.getClass().getSimpleName());
            return false;
        }
    }

    static int run(File entry, File working, File cache) {
        return nativeStart(entry.getAbsolutePath(), working.getAbsolutePath(), cache.getAbsolutePath());
    }

    private static native int nativeStart(String entry, String working, String cache);
}
