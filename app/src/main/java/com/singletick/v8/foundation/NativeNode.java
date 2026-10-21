package com.singletick.v8.foundation;

import java.io.File;

/** Load each native dependency separately to report the first failing stage. */
final class NativeNode {
    private NativeNode() { }

    static String loadError() {
        String[] orderedLibraries = {"c++_shared", "node", "singletick_runtime"};
        for (String library : orderedLibraries) {
            try {
                System.loadLibrary(library);
            } catch (UnsatisfiedLinkError | SecurityException failure) {
                // No raw linker paths, session data, or phone identifiers in reports.
                android.util.Log.e("SingleTick", "Cannot load " + library, failure);
                return "load_" + library.replaceAll("[^A-Za-z0-9_]", "_")
                        + "_" + failure.getClass().getSimpleName();
            }
        }
        return null;
    }

    static int run(File entry, File working, File cache) {
        return nativeStart(entry.getAbsolutePath(), working.getAbsolutePath(), cache.getAbsolutePath());
    }

    private static native int nativeStart(String entry, String working, String cache);
}
