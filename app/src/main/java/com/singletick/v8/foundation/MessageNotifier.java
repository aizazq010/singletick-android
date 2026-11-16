package com.singletick.v8.foundation;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import java.io.File;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/**
 * Posts an Android notification for each incoming message the engine appends to
 * notifications.jsonl (app-private). Because the official WhatsApp app is kept
 * offline for the single-tick trick, this is the only notification source.
 */
final class MessageNotifier {
    private static final String CHANNEL = "singletick_messages";
    static final String CALL_CHANNEL = "singletick_calls";
    private static final long RING_MS = 45_000;
    private final Context context;
    private final File file;
    private Thread thread;
    private volatile boolean running;
    private long offset = -1;

    MessageNotifier(Context context, File dataDir) {
        this.context = context.getApplicationContext();
        this.file = new File(dataDir, "notifications.jsonl");
    }

    synchronized void start() {
        if (running) return;
        running = true;
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        NotificationChannel channel = new NotificationChannel(CHANNEL, "Messages", NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("Incoming WhatsApp messages received by SingleTick");
        nm.createNotificationChannel(channel);
        // Incoming calls: ringtone + vibration, repeating until the call ends (see ring()).
        NotificationChannel calls = new NotificationChannel(CALL_CHANNEL, "Incoming calls", NotificationManager.IMPORTANCE_HIGH);
        calls.setDescription("Rings when someone calls your WhatsApp number");
        calls.setSound(android.provider.Settings.System.DEFAULT_RINGTONE_URI, new android.media.AudioAttributes.Builder()
            .setUsage(android.media.AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
            .setContentType(android.media.AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
        calls.enableVibration(true);
        calls.setVibrationPattern(new long[] {0, 900, 700, 900, 700, 900});
        calls.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(calls);
        thread = new Thread(this::loop, "singletick-notifier");
        thread.setDaemon(true);
        thread.start();
    }

    synchronized void stop() {
        running = false;
        if (thread != null) thread.interrupt();
    }

    private void loop() {
        while (running) {
            try {
                poll();
                Thread.sleep(1500);
            } catch (InterruptedException stopped) {
                return;
            } catch (Exception ignored) {
                try { Thread.sleep(3000); } catch (InterruptedException stopped) { return; }
            }
        }
    }

    private void poll() throws Exception {
        if (!file.isFile()) { offset = 0; return; }
        long length = file.length();
        // First run after (re)start: skip anything already there so old lines never re-notify.
        if (offset < 0) { offset = length; return; }
        if (length < offset) offset = 0; // engine truncated the file
        if (length == offset) return;
        int toRead = (int) Math.min(length - offset, 256 * 1024);
        byte[] data = new byte[toRead];
        try (RandomAccessFile raf = new RandomAccessFile(file, "r")) {
            raf.seek(offset);
            raf.readFully(data);
        }
        // Only consume complete lines.
        int end = toRead;
        while (end > 0 && data[end - 1] != '\n') end--;
        if (end == 0) return;
        offset += end;
        for (String line : new String(data, 0, end, StandardCharsets.UTF_8).split("\n")) {
            if (line.isEmpty()) continue;
            try { post(new JSONObject(line)); } catch (Exception ignored) { }
        }
    }

    static int callNotificationId(String callId) { return 20000 + (callId.hashCode() & 0x7fffff); }

    private void post(JSONObject json) {
        String kind = json.optString("k");
        if ("callend".equals(kind)) {
            String callId = json.optString("ci");
            if (!callId.isEmpty()) ((NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE)).cancel(callNotificationId(callId));
            return;
        }
        if ("call".equals(kind)) { ring(json); return; }
        String jid = json.optString("j");
        String name = json.optString("n", "Message");
        String sender = json.optString("s");
        String text = json.optString("x");
        if (jid.isEmpty()) return;
        int id = 10000 + (jid.hashCode() & 0x7fffff);
        Intent open = new Intent(context, ChatsActivity.class)
            .putExtra("jid", jid).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent tap = PendingIntent.getActivity(context, id, open,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        String body = sender.isEmpty() ? text : sender + ": " + text;
        Notification note = new Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_tick)
            .setContentTitle(name)
            .setContentText(body)
            .setStyle(new Notification.BigTextStyle().bigText(body))
            .setCategory(Notification.CATEGORY_MESSAGE)
            .setAutoCancel(true)
            .setContentIntent(tap)
            .build();
        ((NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE)).notify(id, note);
    }


    /** A ringing notification: loud, repeating (FLAG_INSISTENT) and self-dismissing after RING_MS. */
    private void ring(JSONObject json) {
        String callId = json.optString("ci");
        String from = json.optString("cf");
        String jid = json.optString("j");
        if (callId.isEmpty() || jid.isEmpty()) return;
        boolean video = json.optInt("v", 0) == 1;
        int id = callNotificationId(callId);
        Intent open = new Intent(context, ChatsActivity.class)
            .putExtra("jid", jid).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent tap = PendingIntent.getActivity(context, id, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        PendingIntent decline = PendingIntent.getBroadcast(context, id,
            new Intent(context, CallActionReceiver.class).putExtra("id", callId).putExtra("from", from),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification note = new Notification.Builder(context, CALL_CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_tick)
            .setContentTitle(json.optString("n", "Incoming call"))
            .setContentText("Incoming WhatsApp " + (video ? "video" : "voice") + " call")
            .setCategory(Notification.CATEGORY_CALL)
            .setOngoing(true)
            .setTimeoutAfter(RING_MS)
            .setContentIntent(tap)
            .addAction(new Notification.Action.Builder(android.graphics.drawable.Icon.createWithResource(context, R.drawable.ic_stat_tick), "Decline", decline).build())
            .build();
        note.flags |= Notification.FLAG_INSISTENT; // keep ringing until cancelled or timed out
        ((NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE)).notify(id, note);
    }
}
