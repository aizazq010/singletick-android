package com.singletick.v8.foundation;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;

/**
 * First Android-managed engine service milestone, extracted from V8 service design.
 *
 * IMPORTANT: No WhatsApp connection, receipts or Node runtime is started by this class.
 * Only the user can start it from the main activity. No BOOT receiver, no sticky restart.
 * The persistent low-priority notification provides explicit stop control.
 */
public final class EngineMonitorService extends Service {
    public static final String START = "com.singletick.v8.foundation.START_MONITOR";
    public static final String STOP = "com.singletick.v8.foundation.STOP_MONITOR";
    private static final String CHANNEL = "singletick_service_diagnostics_v1";
    private static final int NOTIFICATION_ID = 208;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private ConnectivityManager connectivity;
    private ConnectivityManager.NetworkCallback callback;
    private boolean foreground;

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || STOP.equals(intent.getAction())) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!START.equals(intent.getAction())) {
            stopSelf();
            return START_NOT_STICKY;
        }
        try {
            createChannel();
            Notification initial = makeNotification("Network state: checking");
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(NOTIFICATION_ID, initial, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING);
            } else {
                startForeground(NOTIFICATION_ID, initial);
            }
            foreground = true;
            registerNetworkMonitor();
        } catch (RuntimeException e) {
            android.util.Log.e("SingleTick", "Service startup failed: " + e.getClass().getSimpleName());
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    private void createChannel() {
        NotificationChannel channel = new NotificationChannel(CHANNEL,
                "SingleTick engine diagnostics", NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("User-started experimental Android service; no WhatsApp engine yet");
        ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).createNotificationChannel(channel);
    }

    private Notification makeNotification(String status) {
        PendingIntent open = PendingIntent.getActivity(this, 0,
                new Intent(this, MainActivity.class),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        PendingIntent stop = PendingIntent.getService(this, 1,
                new Intent(this, EngineMonitorService.class).setAction(STOP),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new Notification.Builder(this, CHANNEL)
                .setSmallIcon(android.R.drawable.stat_notify_sync)
                .setContentTitle("SingleTick V8 · Android service test")
                .setContentText(status + " · WhatsApp NOT connected")
                .setContentIntent(open)
                .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop", stop)
                .setOngoing(true)
                .build();
    }

    private void registerNetworkMonitor() {
        if (callback != null) { return; }
        connectivity = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        if (connectivity == null) { updateNotification("Connectivity service unavailable"); return; }
        callback = new ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(Network network) { scheduleRefresh(); }
            @Override public void onLost(Network network) { scheduleRefresh(); }
            @Override public void onCapabilitiesChanged(Network network, NetworkCapabilities capabilities) {
                scheduleRefresh();
            }
        };
        connectivity.registerDefaultNetworkCallback(callback);
        scheduleRefresh();
    }

    private void scheduleRefresh() {
        mainHandler.post(this::refreshState);
    }

    private void refreshState() {
        if (connectivity == null || !foreground) { return; }
        Network active = connectivity.getActiveNetwork();
        NetworkCapabilities caps = active == null ? null : connectivity.getNetworkCapabilities(active);
        boolean online = caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
        updateNotification(online ? "Validated network available" : "No validated network");
    }

    private void updateNotification(String status) {
        if (foreground) {
            ((NotificationManager) getSystemService(NOTIFICATION_SERVICE))
                    .notify(NOTIFICATION_ID, makeNotification(status));
        }
    }

    @Override public void onDestroy() {
        foreground = false;
        if (connectivity != null && callback != null) {
            try { connectivity.unregisterNetworkCallback(callback); }
            catch (RuntimeException ignored) { }
            callback = null;
        }
        mainHandler.removeCallbacksAndMessages(null);
        if (Build.VERSION.SDK_INT >= 24) { stopForeground(STOP_FOREGROUND_REMOVE); }
        super.onDestroy();
    }
}
