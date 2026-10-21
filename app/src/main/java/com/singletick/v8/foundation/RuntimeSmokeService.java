package com.singletick.v8.foundation;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

/** A user-triggered offline Node process. This service NEVER links WhatsApp. */
public final class RuntimeSmokeService extends Service {
    static final String RUN = "com.singletick.v8.RUN_OFFLINE_NODE_TEST";
    static final String STOP = "com.singletick.v8.STOP_OFFLINE_NODE_TEST";
    private static final String CHANNEL = "singletick_node_smoke";
    private static final int NOTIFICATION = 309;
    private boolean nodeAttempted = false;

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int id) {
        if (intent == null || STOP.equals(intent.getAction())) {
            stopSelf(); return START_NOT_STICKY;
        }
        if (!RUN.equals(intent.getAction()) || nodeAttempted) return START_NOT_STICKY;
        nodeAttempted = true;
        NotificationChannel channel = new NotificationChannel(
            CHANNEL, "SingleTick Node offline diagnostics", NotificationManager.IMPORTANCE_LOW);
        ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).createNotificationChannel(channel);
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        PendingIntent stop = PendingIntent.getService(this, 1,
            new Intent(this, RuntimeSmokeService.class).setAction(STOP),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification n = new Notification.Builder(this, CHANNEL)
            .setContentTitle("SingleTick V8.5 · offline Node test")
            .setContentText("Checking native Node runtime, no WhatsApp connection")
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setOngoing(true)
            .setContentIntent(open)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop", stop)
            .build();
        try {
            if (Build.VERSION.SDK_INT >= 34)
                startForeground(NOTIFICATION, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE);
            else startForeground(NOTIFICATION, n);
        } catch (RuntimeException e) {
            android.util.Log.e("SingleTick", "Cannot begin smoke service: " + e.getClass().getSimpleName());
            stopSelf(); return START_NOT_STICKY;
        }
        new Thread(this::runProbe, "singletick-offline-node").start();
        return START_NOT_STICKY;
    }

    private void writeFailure(File dataDir, String reason) {
        try {
            if (!dataDir.exists() && !dataDir.mkdirs()) return;
            String safe = reason.replaceAll("[^a-zA-Z0-9_.]", "_");
            String json = "{\"schema\":1,\"ok\":false,\"startupError\":\"" + safe + "\"}\n";
            try (FileOutputStream out = new FileOutputStream(new File(dataDir, "runtime-smoke.json"))) {
                out.write(json.getBytes(StandardCharsets.UTF_8));
            }
        } catch (Exception ignored) { }
    }

    private void runProbe() {
        File data = new File(getFilesDir(), "node-smoke-data");
        try {
            if (!data.exists() && !data.mkdirs()) throw new java.io.IOException("CannotCreatePrivateDir");
            File report = new File(data, "runtime-smoke.json");
            if (report.exists() && !report.delete()) throw new java.io.IOException("CannotResetReport");
            File script = new File(getFilesDir(), "runtime-smoke.mjs");
            try (InputStream in = getAssets().open("runtime-smoke.mjs");
                 FileOutputStream out = new FileOutputStream(script, false)) {
                byte[] buffer = new byte[8192];
                int read;
                while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
            }
            String loadError = NativeNode.loadError();
            if (loadError != null) {
                writeFailure(data, loadError);
                return;
            }
            int result = NativeNode.run(script, data, getCacheDir());
            if (result != 0 && !report.isFile())
                writeFailure(data, "NodeExit" + result);
        } catch (Exception | UnsatisfiedLinkError e) {
            writeFailure(data, e.getClass().getSimpleName());
        } finally {
            stopSelf();
        }
    }

    @Override public void onDestroy() {
        super.onDestroy();
        // The offline JNI probe gets its own :smoke process. Never stop the main UI.
        if (nodeAttempted) android.os.Process.killProcess(android.os.Process.myPid());
    }
}
