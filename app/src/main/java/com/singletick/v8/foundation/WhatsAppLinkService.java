package com.singletick.v8.foundation;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;
import org.json.JSONObject;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Experimental Android-managed Baileys link (V8.22 self-healing; V8.21 persistent link).
 *
 * Lifetime model:
 *  - Runs as a foreground service in its own process, START_STICKY.
 *  - Holds a CPU wake lock and a Wi-Fi lock for as long as the engine runs
 *    (released on Stop). The V8.20 20-minute lock expiry let the CPU sleep, which
 *    silenced the WebSocket keepalive and made the server/NAT drop the socket.
 *  - Node retries transient closes forever with capped backoff; this service
 *    only restarts the whole process if Node dies unexpectedly, and never after a
 *    user Stop, a 401, or a restart storm (max 5 restarts per 10 minutes).
 * Wake locks do NOT override Doze: the user must also exempt the app from
 * battery optimization (MainActivity offers the system dialog).
 * This is not yet a HOLD receipt engine or messaging client.
 */
public final class WhatsAppLinkService extends Service {
    static final String START = "com.singletick.v8.WHATSAPP_PILOT_START";
    static final String RESUME = "com.singletick.v8.WHATSAPP_PILOT_RESUME";
    static final String STOP = "com.singletick.v8.WHATSAPP_PILOT_STOP";
    static final String PHONE = "phone_digits";
    static final String MODE = "pairing_mode";
    private static final int ID = 409;
    private static final String CHANNEL = "singletick_whatsapp_pilot";
    private static final int MAX_STICKY_RESTARTS = 5;
    private static final long STICKY_WINDOW_MS = 10L * 60L * 1000L;
    private boolean attempted = false;
    private volatile boolean powerMonitorRunning = false;
    private Thread powerMonitorThread;
    private PowerManager.WakeLock cpuLock;
    private WifiManager.WifiLock wifiLock;
    private ConnectivityManager.NetworkCallback networkCallback;
    private BroadcastReceiver stateReceiver;
    private long deepSleepBaselineMs;
    @Override public IBinder onBind(Intent intent) { return null; }

    private File dataDir() { return new File(getFilesDir(), "wa-pilot"); }
    private File autostartFile() { return new File(dataDir(), "autostart"); }
    private void log(String event) { LifecycleLog.add(dataDir(), event); }
    private void touch(File file) {
        try (FileOutputStream out = new FileOutputStream(file, false)) { out.write('1'); }
        catch (Exception ignored) { }
    }
    private void writeStatus(String phase, String reason) {
        try {
            File dir = dataDir();
            if (!dir.isDirectory() && !dir.mkdirs()) return;
            String p = phase.replaceAll("[^A-Za-z0-9_]", "_");
            String s = reason.replaceAll("[^A-Za-z0-9_]", "_");
            String json = "{\"schema\":1,\"version\":\"8.22\",\"phase\":\""+p+"\",\"reason\":\""+s+"\"}\n";
            try (FileOutputStream out = new FileOutputStream(new File(dir, "connection-report.json"),false)) {
                out.write(json.getBytes(StandardCharsets.UTF_8));
            }
        } catch (Exception ignored) {}
    }
    private void requestStop() {
        try {
            File dir=dataDir();
            if (!dir.isDirectory() && !dir.mkdirs()) return;
            try (FileOutputStream out = new FileOutputStream(new File(dir, "stop-request"),false)) {
                out.write('1');
            }
        } catch (Exception error) {
            Log.e("SingleTick", "Cannot request pilot stop: "+error.getClass().getSimpleName());
        }
    }
    /** Phase last written by Node, or "" if unreadable. */
    private String reportPhase() {
        try {
            File report = new File(dataDir(), "connection-report.json");
            if (!report.isFile() || report.length() > 16384) return "";
            byte[] data = java.nio.file.Files.readAllBytes(report.toPath());
            return new JSONObject(new String(data, StandardCharsets.UTF_8)).optString("phase", "");
        } catch (Exception error) {
            return "";
        }
    }
    /** At most MAX_STICKY_RESTARTS system restarts per STICKY_WINDOW_MS; prevents crash loops. */
    private boolean stickyRestartAllowed() {
        File file = new File(dataDir(), "restart-times");
        long now = System.currentTimeMillis();
        ArrayList<Long> times = new ArrayList<>();
        try {
            if (file.isFile() && file.length() < 4096) {
                String text = new String(java.nio.file.Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
                for (String line : text.split("\n")) {
                    if (line.trim().isEmpty()) continue;
                    long t = Long.parseLong(line.trim());
                    if (now - t >= 0 && now - t < STICKY_WINDOW_MS) times.add(t);
                }
            }
        } catch (Exception ignored) { times.clear(); }
        if (times.size() >= MAX_STICKY_RESTARTS) return false;
        times.add(now);
        StringBuilder out = new StringBuilder();
        for (long t : times) out.append(t).append('\n');
        try (FileOutputStream stream = new FileOutputStream(file, false)) {
            stream.write(out.toString().getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) { }
        return true;
    }

    private Notification buildNote() {
        ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).createNotificationChannel(
            new NotificationChannel(CHANNEL,"SingleTick experimental linked device",NotificationManager.IMPORTANCE_LOW));
        PendingIntent open = PendingIntent.getActivity(this,0,
            new Intent(this, MainActivity.class),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        PendingIntent stop = PendingIntent.getService(this,1,
            new Intent(this,WhatsAppLinkService.class).setAction(STOP),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new Notification.Builder(this,CHANNEL)
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentTitle("SingleTick V8.23 · linked")
            .setContentText("Keeping the link alive. Tap Stop to end it.")
            .setOngoing(true)
            .setContentIntent(open)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel,"Stop",stop)
            .build();
    }

    private MessageNotifier notifier;
    private void startKeepAlive() {
        try { if (notifier == null) notifier = new MessageNotifier(this, dataDir()); notifier.start(); } catch (RuntimeException e) { log("notifier_failed"); }
        PowerManager power = (PowerManager) getSystemService(POWER_SERVICE);
        if (power == null) return;
        deepSleepBaselineMs = SystemClock.elapsedRealtime() - SystemClock.uptimeMillis();
        // Held for as long as the engine runs; released in stopKeepAlive().
        try {
            cpuLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "SingleTick:LinkEngine");
            cpuLock.setReferenceCounted(false);
            cpuLock.acquire();
            log("cpu_wakelock_acquired");
        } catch (RuntimeException error) {
            cpuLock = null;
            log("cpu_wakelock_failed");
        }
        try {
            WifiManager wifi = (WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
            if (wifi != null) {
                wifiLock = wifi.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "SingleTick:LinkWifi");
                wifiLock.setReferenceCounted(false);
                wifiLock.acquire();
                log("wifi_lock_acquired");
            }
        } catch (RuntimeException error) {
            wifiLock = null;
            log("wifi_lock_failed");
        }
        try {
            ConnectivityManager connectivity = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
            if (connectivity != null) {
                networkCallback = new ConnectivityManager.NetworkCallback() {
                    @Override public void onAvailable(Network network) {
                        log("network_available");
                        // Node polls for this file and ends its reconnect backoff early.
                        touch(new File(dataDir(), "network-hint"));
                    }
                    @Override public void onLost(Network network) { log("network_lost"); }
                };
                connectivity.registerDefaultNetworkCallback(networkCallback);
            }
        } catch (RuntimeException error) {
            networkCallback = null;
            log("network_callback_failed");
        }
        try {
            stateReceiver = new BroadcastReceiver() {
                @Override public void onReceive(Context context, Intent intent) {
                    String action = intent == null ? null : intent.getAction();
                    if (Intent.ACTION_SCREEN_OFF.equals(action)) log("screen_off");
                    else if (Intent.ACTION_SCREEN_ON.equals(action)) log("screen_on");
                    else if (PowerManager.ACTION_DEVICE_IDLE_MODE_CHANGED.equals(action)) {
                        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
                        log(pm != null && pm.isDeviceIdleMode() ? "doze_enter" : "doze_exit");
                    }
                }
            };
            IntentFilter filter = new IntentFilter();
            filter.addAction(Intent.ACTION_SCREEN_OFF);
            filter.addAction(Intent.ACTION_SCREEN_ON);
            filter.addAction(PowerManager.ACTION_DEVICE_IDLE_MODE_CHANGED);
            if (Build.VERSION.SDK_INT >= 33)
                registerReceiver(stateReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
            else registerReceiver(stateReceiver, filter);
        } catch (RuntimeException error) {
            stateReceiver = null;
            log("state_receiver_failed");
        }
        powerMonitorRunning = true;
        final PowerManager monitoredPower = power;
        powerMonitorThread = new Thread(() -> {
            int samples = 0;
            while (powerMonitorRunning) {
                try {
                    samples = Math.min(999999, samples + 1);
                    long up = SystemClock.uptimeMillis();
                    long rt = SystemClock.elapsedRealtime();
                    JSONObject status = new JSONObject();
                    status.put("sampledAt", System.currentTimeMillis());
                    status.put("androidElapsedRealtimeMs", rt);
                    status.put("androidUptimeMs", up);
                    // Cumulative time the CPU was suspended since this service started.
                    status.put("deepSleepMs", Math.max(0L, (rt - up) - deepSleepBaselineMs));
                    status.put("samples", samples);
                    status.put("screenInteractive", monitoredPower.isInteractive());
                    status.put("deviceIdleMode", monitoredPower.isDeviceIdleMode());
                    status.put("wakeLockHeld", cpuLock != null && cpuLock.isHeld());
                    status.put("batteryOptimizationExempt",
                        monitoredPower.isIgnoringBatteryOptimizations(getPackageName()));
                    File dir = dataDir();
                    if (dir.isDirectory() || dir.mkdirs()) {
                        File temp = new File(dir,"android-health.json.tmp");
                        File target = new File(dir,"android-health.json");
                        try (FileOutputStream out = new FileOutputStream(temp,false)) {
                            out.write(status.toString().getBytes(StandardCharsets.UTF_8));
                        }
                        temp.renameTo(target);
                    }
                    Thread.sleep(5000);
                } catch (InterruptedException stopped) {
                    return;
                } catch (Exception ignored) {
                    try { Thread.sleep(5000); } catch (InterruptedException stopped) {return;}
                }
            }
        },"singletick-android-power-monitor");
        powerMonitorThread.setDaemon(true);
        powerMonitorThread.start();
    }
    private void stopKeepAlive() {
        if (notifier != null) { notifier.stop(); notifier = null; }
        powerMonitorRunning = false;
        if (powerMonitorThread != null) powerMonitorThread.interrupt();
        if (networkCallback != null) {
            try {
                ConnectivityManager connectivity = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
                if (connectivity != null) connectivity.unregisterNetworkCallback(networkCallback);
            } catch (RuntimeException ignored) { }
            networkCallback = null;
        }
        if (stateReceiver != null) {
            try { unregisterReceiver(stateReceiver); } catch (RuntimeException ignored) { }
            stateReceiver = null;
        }
        if (wifiLock != null) {
            try { if (wifiLock.isHeld()) wifiLock.release(); } catch (RuntimeException ignored) { }
            wifiLock = null;
        }
        if (cpuLock != null) {
            try { if (cpuLock.isHeld()) cpuLock.release(); } catch (RuntimeException ignored) { }
            cpuLock = null;
        }
    }
    @Override public void onCreate() {
        super.onCreate();
        log("service_onCreate");
    }
    @Override public void onTaskRemoved(Intent rootIntent) {
        log("service_onTaskRemoved");
        super.onTaskRemoved(rootIntent);
    }
    @Override public int onStartCommand(Intent intent, int flags, int id) {
        String action = intent == null ? null : intent.getAction();
        if (intent == null) {
            // Android restarted the sticky service after its process was killed.
            if (attempted || !autostartFile().isFile()) {
                log("sticky_restart_declined_no_autostart");
                stopSelf();
                return START_NOT_STICKY;
            }
            if (!stickyRestartAllowed()) {
                log("sticky_restart_declined_storm");
                autostartFile().delete();
                stopSelf();
                return START_NOT_STICKY;
            }
            log("sticky_restart");
            action = RESUME;
        }
        if (STOP.equals(action)) {
            log("user_stop");
            // A deliberate Stop must never be undone by a sticky restart.
            autostartFile().delete();
            if (attempted) requestStop(); else stopSelf();
            return START_NOT_STICKY;
        }
        boolean resume = RESUME.equals(action);
        boolean start = START.equals(action);
        if (attempted && (start || resume)) {
            // Already running. startForegroundService() obliges a startForeground() call
            // for EVERY such request, so re-assert the foreground state instead of returning.
            try {
                if (Build.VERSION.SDK_INT >= 34)
                    startForeground(ID, buildNote(), ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING);
                else startForeground(ID, buildNote());
            } catch (RuntimeException ignored) { }
            log("duplicate_start_ignored");
            return START_STICKY;
        }
        if (!start && !resume) return attempted ? START_STICKY : START_NOT_STICKY;
        boolean qrMode = start && intent != null && "qr".equals(intent.getStringExtra(MODE));
        String phone = (resume || qrMode || intent == null) ? null : intent.getStringExtra(PHONE);
        if (!resume && !qrMode && (phone == null || !phone.matches("[1-9][0-9]{7,14}"))) {
            writeStatus("failed","invalid_phone");
            stopSelf(); return START_NOT_STICKY;
        }
        attempted = true;
        log(resume ? "start_resume" : (qrMode ? "start_qr" : "start_link"));
        if (resume) touch(autostartFile());
        Notification note = buildNote();
        try {
            if(Build.VERSION.SDK_INT>=34)
                startForeground(ID,note,ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING);
            else startForeground(ID,note);
        } catch (RuntimeException error) {
            log("foreground_denied");
            writeStatus("failed","foreground_denied");
            stopSelf();return START_NOT_STICKY;
        }
        startKeepAlive();
        final String validatedPhone=phone;
        final boolean runResume=resume;
        final boolean runQr=qrMode;
        new Thread(()->runEngine(validatedPhone,runResume,runQr),"singletick-whatsapp-pilot").start();
        return START_STICKY;
    }
    private void unpack(File root) throws Exception {
        String prefix=root.getCanonicalPath()+File.separator;
        int entries=0;
        long total=0;
        byte[] buffer=new byte[16384];
        try(InputStream input=getAssets().open("baileys-preflight.zip");
            ZipInputStream zip=new ZipInputStream(input)) {
            ZipEntry e;
            while ((e=zip.getNextEntry())!=null) {
                if(++entries>25000)throw new java.io.IOException("TooManyBundleEntries");
                String name=e.getName();
                if(name.startsWith("/")||name.indexOf('\\')>=0||name.indexOf(0)>=0)
                    throw new java.io.IOException("UnsafeBundlePath");
                File file=new File(root,name);
                if(!file.getCanonicalPath().startsWith(prefix))
                    throw new java.io.IOException("UnsafeBundlePath");
                if(e.isDirectory()) {
                    if(!file.isDirectory()&&!file.mkdirs())
                        throw new java.io.IOException("CannotCreateBundleDirectory");
                } else {
                    File parent=file.getParentFile();
                    if(!parent.isDirectory()&&!parent.mkdirs())
                        throw new java.io.IOException("CannotCreateBundleParent");
                    long size=0;
                    try(FileOutputStream out=new FileOutputStream(file,false)) {
                        int n;
                        while((n=zip.read(buffer))!=-1){
                            size+=n;total+=n;
                            if(size>32L*1024*1024||total>160L*1024*1024)
                                throw new java.io.IOException("BundleTooLarge");
                            out.write(buffer,0,n);
                        }
                    }
                }
                zip.closeEntry();
            }
        }
        if(entries<10||!new File(root,"whatsapp-link-pilot.mjs").isFile()
                ||!new File(root,"node_modules/@whiskeysockets/baileys/package.json").isFile())
            throw new java.io.IOException("BundleIncomplete");
    }
    private void runEngine(String phone, boolean resume, boolean qrMode) {
        File root=dataDir();
        try {
            if(!root.isDirectory()&&!root.mkdirs())throw new java.io.IOException("CannotCreateAppData");
            File stop=new File(root,"stop-request");
            if(stop.exists()&&!stop.delete())throw new java.io.IOException("CannotResetStop");
            File hint=new File(root,"network-hint");
            if(hint.exists()) hint.delete();
            writeStatus("preparing","none");
            unpack(root);
            String loadError=NativeNode.loadError();
            if(loadError!=null) {writeStatus("failed",loadError);return;}
            // Config is app-private, short lived and deleted by the Node entrypoint.
            String config=resume ? "{\"mode\":\"resume\"}\n" :
                qrMode ? "{\"mode\":\"qr\"}\n" :
                "{\"mode\":\"link\",\"phone\":\""+phone+"\"}\n";
            try(FileOutputStream out=new FileOutputStream(new File(root,"connection-config.json"),false)){
                out.write(config.getBytes(StandardCharsets.UTF_8));
            }
            log("node_start");
            int result=NativeNode.run(new File(root,"whatsapp-link-pilot.mjs"),root,getCacheDir());
            log("node_exit_"+result);
            File report=new File(root,"connection-report.json");
            if(result!=0 && (!report.isFile() || report.length()==0))
                writeStatus("failed","NodeExit");
        } catch(Exception|UnsatisfiedLinkError error){
            writeStatus("failed",error.getClass().getSimpleName());
        } finally {
            stopKeepAlive();
            String phase = reportPhase();
            boolean terminal = phase.equals("stopped") || phase.equals("disconnected")
                || phase.equals("resume_required") || phase.equals("resume_unavailable")
                || phase.equals("recovery_unavailable") || phase.equals("registration_state_unavailable");
            if (terminal) autostartFile().delete();
            if (autostartFile().isFile() && !new File(root,"stop-request").exists()) {
                // Node ended without a terminal outcome (crash). Dying with the
                // service still "started" makes Android restart it (START_STICKY);
                // stickyRestartAllowed() bounds this.
                log("engine_died_requesting_restart");
                android.os.Process.killProcess(android.os.Process.myPid());
            } else {
                stopSelf();
            }
        }
    }
    @Override public void onDestroy(){
        log("service_onDestroy");
        stopKeepAlive();
        super.onDestroy();
        if(attempted) android.os.Process.killProcess(android.os.Process.myPid());
    }
}
