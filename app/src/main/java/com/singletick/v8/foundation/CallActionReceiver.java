package com.singletick.v8.foundation;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import java.io.File;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/** "Decline" on a ringing call: stops the ring at once and tells the engine to reject the call. */
public class CallActionReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        final String callId = intent.getStringExtra("id");
        final String from = intent.getStringExtra("from");
        if (callId == null || from == null) return;
        ((NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE))
            .cancel(MessageNotifier.callNotificationId(callId));
        final PendingResult pending = goAsync();
        final File dir = new File(context.getFilesDir(), "wa-pilot");
        new Thread(() -> {
            try {
                File f = new File(dir, "api.json");
                if (!f.isFile() || f.length() > 4096) return;
                JSONObject api = new JSONObject(new String(java.nio.file.Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8));
                HttpURLConnection c = (HttpURLConnection) new URL("http://127.0.0.1:" + api.getInt("port") + "/api/call-reject").openConnection();
                c.setRequestMethod("POST");
                c.setDoOutput(true);
                c.setConnectTimeout(3000); c.setReadTimeout(8000);
                c.setRequestProperty("x-token", api.getString("token"));
                c.setRequestProperty("content-type", "application/json");
                byte[] body = new JSONObject().put("id", callId).put("from", from).toString().getBytes(StandardCharsets.UTF_8);
                try (OutputStream out = c.getOutputStream()) { out.write(body); }
                c.getResponseCode();
            } catch (Exception ignored) {
            } finally {
                pending.finish();
            }
        }, "singletick-decline-call").start();
    }
}
