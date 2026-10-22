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
import android.util.Log;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/** An offline, user-triggered Baileys module-import test. No WhatsApp connection is made. */
public final class BaileysProbeService extends Service {
    static final String RUN = "com.singletick.v8.RUN_BAILEYS_IMPORT";
    private static final String CHANNEL = "singletick_baileys_probe";
    private static final int NOTIFICATION = 317;
    private boolean attempted;

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || !RUN.equals(intent.getAction()) || attempted) {
            stopSelf(); return START_NOT_STICKY;
        }
        attempted = true;
        ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).createNotificationChannel(
            new NotificationChannel(CHANNEL, "SingleTick offline dependency test", NotificationManager.IMPORTANCE_LOW));
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification notification = new Notification.Builder(this, CHANNEL)
            .setContentTitle("SingleTick V8.8 · offline transport test")
            .setContentText("Checking local WebSocket and private storage; no WhatsApp login")
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentIntent(open)
            .setOngoing(true)
            .build();
        try {
            if (Build.VERSION.SDK_INT >= 34)
                startForeground(NOTIFICATION, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE);
            else startForeground(NOTIFICATION, notification);
        } catch (RuntimeException e) {
            Log.e("SingleTick", "Offline preflight service denied: " + e.getClass().getSimpleName());
            stopSelf(); return START_NOT_STICKY;
        }
        new Thread(this::runPreflight, "singletick-baileys-preflight").start();
        return START_NOT_STICKY;
    }

    private static void failure(File dir, String problem) {
        try {
            if (!dir.exists() && !dir.mkdirs()) return;
            String safe = problem.replaceAll("[^A-Za-z0-9_.-]", "_");
            String json = "{\"schema\":1,\"goal\":\"offline-engine-transport\",\"ok\":false,\"startupError\":\""
                + safe + "\"}\n";
            try (FileOutputStream out = new FileOutputStream(new File(dir, "baileys-import-report.json"))) {
                out.write(json.getBytes(StandardCharsets.UTF_8));
            }
        } catch (Exception ignored) { }
    }

    private void unpack(File root) throws Exception {
        final String prefix = root.getCanonicalPath() + File.separator;
        int entries = 0;
        long total = 0;
        byte[] buffer = new byte[16384];
        try (InputStream input = getAssets().open("baileys-preflight.zip");
             ZipInputStream zip = new ZipInputStream(input)) {
            ZipEntry entry;
            while ((entry = zip.getNextEntry()) != null) {
                if (++entries > 25000) throw new java.io.IOException("TooManyEntries");
                String name = entry.getName();
                if (name.startsWith("/") || name.indexOf('\\') >= 0 || name.indexOf(0) >= 0)
                    throw new java.io.IOException("UnsafeEntry");
                File destination = new File(root, name);
                String canonical = destination.getCanonicalPath();
                if (!canonical.startsWith(prefix)) throw new java.io.IOException("UnsafeZipPath");
                if (entry.isDirectory()) {
                    if (!destination.isDirectory() && !destination.mkdirs())
                        throw new java.io.IOException("CannotCreateDirectory");
                } else {
                    File parent = destination.getParentFile();
                    if (!parent.isDirectory() && !parent.mkdirs())
                        throw new java.io.IOException("CannotCreateParent");
                    long fileBytes = 0;
                    try (FileOutputStream output = new FileOutputStream(destination, false)) {
                        int read;
                        while ((read = zip.read(buffer)) != -1) {
                            fileBytes += read;
                            total += read;
                            if (fileBytes > 32L * 1024 * 1024 || total > 160L * 1024 * 1024)
                                throw new java.io.IOException("BundleTooLarge");
                            output.write(buffer, 0, read);
                        }
                    }
                }
                zip.closeEntry();
            }
        }
        if (entries < 10 || !new File(root, "baileys-import-preflight.mjs").isFile()
                || !new File(root, "node_modules/@whiskeysockets/baileys/package.json").isFile()) {
            throw new java.io.IOException("BundleIncomplete");
        }
    }

    private void runPreflight() {
        File dir = new File(getFilesDir(), "baileys-preflight");
        try {
            if (!dir.isDirectory() && !dir.mkdirs()) throw new java.io.IOException("CannotCreatePrivateDir");
            File report = new File(dir, "baileys-import-report.json");
            if (report.exists() && !report.delete()) throw new java.io.IOException("CannotResetReport");
            unpack(dir);
            String loadError = NativeNode.loadError();
            if (loadError != null) {
                failure(dir, loadError);
                return;
            }
            int code = NativeNode.run(new File(dir, "baileys-import-preflight.mjs"), dir, getCacheDir());
            if (code != 0 && !report.isFile()) failure(dir, "NodeExit" + code);
        } catch (Exception | UnsatisfiedLinkError e) {
            failure(dir, e.getClass().getSimpleName());
        } finally {
            stopSelf();
        }
    }

    @Override public void onDestroy() {
        super.onDestroy();
        if (attempted) android.os.Process.killProcess(android.os.Process.myPid());
    }
}
