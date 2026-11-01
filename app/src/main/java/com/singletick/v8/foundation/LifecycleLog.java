package com.singletick.v8.foundation;

import android.os.Process;
import android.os.SystemClock;
import java.io.File;
import java.io.FileOutputStream;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;

/**
 * Tiny persistent ring log of service lifecycle and power events. It survives
 * process death, so after a kill/suspend the next launch can show what happened.
 * Stores ONLY event names, clocks and the pid: never JIDs, numbers, QR, keys or
 * message content. Two files of at most MAX_BYTES each (current + previous).
 */
final class LifecycleLog {
    private static final long MAX_BYTES = 32L * 1024;
    private LifecycleLog() { }

    static synchronized void add(File dir, String event) {
        try {
            if (!dir.isDirectory() && !dir.mkdirs()) return;
            String name = event.replaceAll("[^A-Za-z0-9_:.\\-]", "_");
            if (name.length() > 64) name = name.substring(0, 64);
            File current = new File(dir, "lifecycle-log.jsonl");
            if (current.length() > MAX_BYTES) {
                File previous = new File(dir, "lifecycle-log.1.jsonl");
                // renameTo replaces the old copy on Android's filesystems; ignore failure.
                //noinspection ResultOfMethodCallIgnored
                current.renameTo(previous);
            }
            // up = awake time, rt = incl. deep sleep: rt-up growing means the CPU slept.
            String line = "{\"wall\":" + System.currentTimeMillis()
                + ",\"up\":" + SystemClock.uptimeMillis()
                + ",\"rt\":" + SystemClock.elapsedRealtime()
                + ",\"pid\":" + Process.myPid()
                + ",\"e\":\"" + name + "\"}\n";
            try (FileOutputStream out = new FileOutputStream(current, true)) {
                out.write(line.getBytes(StandardCharsets.UTF_8));
            }
        } catch (Exception ignored) {
            // Diagnostics must never affect the connection.
        }
    }

    /** Last {@code maxLines} lines across both files, oldest first. */
    static synchronized String tail(File dir, int maxLines) {
        StringBuilder all = new StringBuilder();
        for (String name : new String[] {"lifecycle-log.1.jsonl", "lifecycle-log.jsonl"}) {
            File file = new File(dir, name);
            if (!file.isFile() || file.length() > 2 * MAX_BYTES) continue;
            try (RandomAccessFile in = new RandomAccessFile(file, "r")) {
                byte[] data = new byte[(int) in.length()];
                in.readFully(data);
                all.append(new String(data, StandardCharsets.UTF_8));
            } catch (Exception ignored) { }
        }
        String[] lines = all.toString().split("\n");
        int start = Math.max(0, lines.length - maxLines);
        StringBuilder out = new StringBuilder();
        for (int i = start; i < lines.length; i++) if (!lines[i].isEmpty()) out.append(lines[i]).append('\n');
        return out.length() == 0 ? "No lifecycle events recorded yet." : out.toString();
    }
}
