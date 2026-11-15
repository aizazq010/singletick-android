package com.singletick.v8.foundation;

import android.os.Process;
import android.os.SystemClock;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashSet;
import java.util.Locale;
import org.json.JSONObject;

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

    private static final class Ev {
        long wall, up, rt;
        int pid;
        String name;
    }

    private static ArrayList<Ev> load(File dir) {
        ArrayList<Ev> events = new ArrayList<>();
        for (String name : new String[] {"lifecycle-log.1.jsonl", "lifecycle-log.jsonl"}) {
            File file = new File(dir, name);
            if (!file.isFile() || file.length() > 2 * MAX_BYTES) continue;
            try {
                byte[] data = java.nio.file.Files.readAllBytes(file.toPath());
                for (String line : new String(data, StandardCharsets.UTF_8).split("\n")) {
                    if (line.isEmpty()) continue;
                    try {
                        JSONObject json = new JSONObject(line);
                        Ev e = new Ev();
                        e.wall = json.getLong("wall");
                        e.up = json.getLong("up");
                        e.rt = json.getLong("rt");
                        e.pid = json.optInt("pid", -1);
                        e.name = json.optString("e", "?");
                        events.add(e);
                    } catch (Exception ignored) { }
                }
            } catch (Exception ignored) { }
        }
        return events;
    }

    private static String span(long ms) {
        long s = Math.max(0, ms / 1000);
        if (s >= 3600) return (s / 3600) + " h " + ((s % 3600) / 60) + " min";
        if (s >= 60) return (s / 60) + " min " + (s % 60) + " s";
        return s + " s";
    }

    /**
     * Readable summary (restarts, offline periods, Doze/screen counts, CPU sleep)
     * followed by the last {@code recent} events as "time name". No private data.
     */
    static synchronized String report(File dir, int recent) {
        ArrayList<Ev> events = load(dir);
        if (events.isEmpty()) return "No lifecycle events recorded yet.";
        SimpleDateFormat full = new SimpleDateFormat("MMM d HH:mm:ss", Locale.US);
        SimpleDateFormat clock = new SimpleDateFormat("MMM d HH:mm:ss", Locale.US);
        Ev first = events.get(0);
        Ev last = events.get(events.size() - 1);
        HashSet<Integer> pids = new HashSet<>();
        int screenOn = 0, screenOff = 0, dozeIn = 0, dozeOut = 0, lost = 0, available = 0;
        int outages = 0;
        long outageTotal = 0, outageLongest = 0, offlineSince = -1;
        for (Ev e : events) {
            pids.add(e.pid);
            switch (e.name) {
                case "screen_on": screenOn++; break;
                case "screen_off": screenOff++; break;
                case "doze_enter": dozeIn++; break;
                case "doze_exit": dozeOut++; break;
                case "network_lost": lost++; if (offlineSince < 0) offlineSince = e.wall; break;
                case "network_available":
                    available++;
                    if (offlineSince >= 0) {
                        long duration = e.wall - offlineSince;
                        // Sub-30 s flaps are not counted as outages.
                        if (duration >= 30000) {
                            outages++;
                            outageTotal += duration;
                            outageLongest = Math.max(outageLongest, duration);
                        }
                        offlineSince = -1;
                    }
                    break;
                default: break;
            }
        }
        long cpuSleepMs = Math.max(0, (last.rt - last.up) - (first.rt - first.up));
        StringBuilder out = new StringBuilder();
        out.append("SUMMARY\n");
        out.append("From ").append(full.format(new Date(first.wall))).append(" to ")
            .append(full.format(new Date(last.wall))).append(" (").append(span(last.wall - first.wall)).append(")\n");
        out.append("Service processes seen: ").append(pids.size())
            .append(pids.size() > 1 ? "  (more than 1 = it was killed and restarted)" : "").append('\n');
        out.append("CPU deep sleep in this window: ").append(span(cpuSleepMs)).append('\n');
        out.append("Offline periods of 30 s or more: ").append(outages);
        if (outages > 0) out.append("  total ").append(span(outageTotal)).append(", longest ").append(span(outageLongest));
        out.append('\n');
        if (offlineSince >= 0)
            out.append("Network was LOST at ").append(clock.format(new Date(offlineSince))).append(" and not yet restored in this log\n");
        out.append("Doze enter/exit: ").append(dozeIn).append('/').append(dozeOut)
            .append("   Screen on/off: ").append(screenOn).append('/').append(screenOff)
            .append("   Network lost/available: ").append(lost).append('/').append(available).append('\n');
        out.append("\nLAST ").append(recent).append(" EVENTS\n");
        int start = Math.max(0, events.size() - recent);
        for (int i = start; i < events.size(); i++) {
            Ev e = events.get(i);
            out.append(clock.format(new Date(e.wall))).append("  ").append(e.name).append('\n');
        }
        out.append(tailFile(new File(dir, "crash-log.txt"), "\nANDROID CRASHES (newest last)\n", 1500));
        out.append(tailFile(new File(dir, "engine-errors.jsonl"), "\nENGINE ERRORS (newest last)\n", 1200));
        return out.toString();
    }

    private static String tailFile(File file, String title, int maxChars) {
        try {
            if (!file.isFile() || file.length() == 0) return "";
            String text = new String(java.nio.file.Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
            if (text.length() > maxChars) text = "..." + text.substring(text.length() - maxChars);
            return title + text;
        } catch (Exception ignored) { return ""; }
    }
}
