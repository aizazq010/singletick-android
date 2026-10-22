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
        boolean jni = new File(nativeDir, "libsingletick_runtime.so").isFile();
        boolean cpp = new File(nativeDir, "libc++_shared.so").isFile();
        boolean bundle = false;
        try (java.io.InputStream stream = context.getAssets().open("runtime-smoke.mjs")) {
            bundle = stream.read() != -1;
        } catch (IOException ignored) { }
        boolean baieBundle = false;
        try (java.io.InputStream stream = context.getAssets().open("baileys-preflight.zip")) {
            baieBundle = stream.read() != -1;
        } catch (IOException ignored) { }
        return "Baileys offline dependency bundle: " + (baieBundle ? "PRESENT" : "MISSING")
                + "\nAndroid native Node library: " + (node ? "PRESENT" : "MISSING")
                + "\nJNI bridge: " + (jni ? "PRESENT" : "MISSING")
                + "\nC++ shared runtime: " + (cpp ? "PRESENT" : "MISSING")
                + "\nOffline Node test script: " + (bundle ? "PRESENT" : "MISSING")
                + "\nWhatsApp account linked: NOT TESTED"
                + "\nSelective HOLD receipts: NOT TESTED";
    }
}
