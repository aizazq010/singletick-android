package com.singletick.v8.foundation;

import android.app.Application;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;

/**
 * Records WHY a process died, so a "keeps stopping" dialog leaves evidence. Stores only the
 * process, thread, exception class and the top stack frames (class.method:line); never the
 * exception message, which could contain user data.
 */
public class SingleTickApp extends Application {
    @Override public void onCreate() {
        super.onCreate();
        final Thread.UncaughtExceptionHandler previous = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, error) -> {
            try {
                File dir = new File(getFilesDir(), "wa-pilot");
                if (dir.isDirectory() || dir.mkdirs()) {
                    File file = new File(dir, "crash-log.txt");
                    if (file.length() > 16 * 1024) //noinspection ResultOfMethodCallIgnored
                        file.delete();
                    StringBuilder out = new StringBuilder();
                    out.append(System.currentTimeMillis()).append(" thread=").append(thread.getName())
                        .append(" ").append(error.getClass().getName()).append('\n');
                    StackTraceElement[] frames = error.getStackTrace();
                    for (int i = 0; i < Math.min(8, frames.length); i++)
                        out.append("  at ").append(frames[i].getClassName()).append('.').append(frames[i].getMethodName())
                            .append(':').append(frames[i].getLineNumber()).append('\n');
                    Throwable cause = error.getCause();
                    if (cause != null) out.append("  cause ").append(cause.getClass().getName()).append('\n');
                    try (FileOutputStream stream = new FileOutputStream(file, true)) {
                        stream.write(out.toString().getBytes(StandardCharsets.UTF_8));
                    }
                }
            } catch (Throwable ignored) { }
            if (previous != null) previous.uncaughtException(thread, error);
        });
    }
}
