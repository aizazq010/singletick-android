package com.singletick.v8.foundation;

import android.content.Context;
import java.io.File;
import java.io.IOException;

/** Read-only package inspection. Never downloads or executes external binaries. */
final class RuntimeProbe {
    private RuntimeProbe() { }

    static String report(Context context) {
        File nativeDir = new File(context.getApplicationInfo().nativeLibraryDir);
        boolean node = new File(nativeDir, "libnode.so").isFile();
        boolean jni = new File(nativeDir, "libsingletick_jni.so").isFile();
        boolean bundle = false;
        try (java.io.InputStream stream = context.getAssets().open("node-bundle.zip")) {
            bundle = stream.read() != -1;
        } catch (IOException ignored) { }
        return "Android native Node library: " + (node ? "PRESENT" : "MISSING")
                + "\nJNI bridge: " + (jni ? "PRESENT" : "MISSING")
                + "\nOffline messaging assets: " + (bundle ? "PRESENT" : "MISSING")
                + "\nWhatsApp account linked: NOT TESTED"
                + "\nSelective HOLD receipts: NOT TESTED";
    }
}
