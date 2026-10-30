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
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;
import org.json.JSONObject;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Experimental Android-managed Baileys pairing process.
 * STOP is voluntary and monitored by Node, preserving app-private auth state.
 * This is not a production client or a HOLD receipt engine.
 */
public final class WhatsAppLinkService extends Service {
    static final String START = "com.singletick.v8.WHATSAPP_PILOT_START";
    static final String RESUME = "com.singletick.v8.WHATSAPP_PILOT_RESUME";
    static final String STOP = "com.singletick.v8.WHATSAPP_PILOT_STOP";
    static final String PHONE = "phone_digits";
    static final String MODE = "pairing_mode";
    private static final int ID = 409;
    private static final String CHANNEL = "singletick_whatsapp_pilot";
    private boolean attempted = false;
    private volatile boolean powerMonitorRunning = false;
    private Thread powerMonitorThread;
    private PowerManager.WakeLock diagnosticCpuLock;
    @Override public IBinder onBind(Intent intent) { return null; }

    private File dataDir() { return new File(getFilesDir(), "wa-pilot"); }
    private void writeStatus(String phase, String reason) {
        try {
            File dir = dataDir();
            if (!dir.isDirectory() && !dir.mkdirs()) return;
            String p = phase.replaceAll("[^A-Za-z0-9_]", "_");
            String s = reason.replaceAll("[^A-Za-z0-9_]", "_");
            String json = "{\"schema\":1,\"version\":\"8.19\",\"phase\":\""+p+"\",\"reason\":\""+s+"\"}\n";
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
    private void startPowerMonitor() {
        PowerManager power = (PowerManager) getSystemService(POWER_SERVICE);
        if (power == null) return;
        // A user-initiated, at-most-20-minute diagnostic window. The partial
        // wake lock prevents CPU sleep when the display turns off; it does not
        // bypass OS process kills or guarantee network delivery.
        try {
            diagnosticCpuLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,
                "SingleTick:V819Diagnostic");
            diagnosticCpuLock.setReferenceCounted(false);
            diagnosticCpuLock.acquire(20L * 60L * 1000L);
        } catch (RuntimeException error) {
            diagnosticCpuLock = null;
        }
        powerMonitorRunning = true;
        powerMonitorThread = new Thread(() -> {
            int samples = 0;
            while (powerMonitorRunning) {
                try {
                    samples = Math.min(999999, samples + 1);
                    JSONObject status = new JSONObject();
                    status.put("sampledAt", System.currentTimeMillis());
                    status.put("androidElapsedRealtimeMs", SystemClock.elapsedRealtime());
                    status.put("samples", samples);
                    status.put("screenInteractive", power.isInteractive());
                    status.put("deviceIdleMode", power.isDeviceIdleMode());
                    status.put("wakeLockHeld",
                        diagnosticCpuLock != null && diagnosticCpuLock.isHeld());
                    status.put("batteryOptimizationExempt",
                        power.isIgnoringBatteryOptimizations(getPackageName()));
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
    private void stopPowerMonitor() {
        powerMonitorRunning = false;
        if (powerMonitorThread != null) powerMonitorThread.interrupt();
        if (diagnosticCpuLock != null) {
            try { if (diagnosticCpuLock.isHeld()) diagnosticCpuLock.release(); }
            catch (RuntimeException ignored) {}
            diagnosticCpuLock = null;
        }
    }
    @Override public int onStartCommand(Intent intent, int flags, int id) {
        if (intent == null) return START_NOT_STICKY;
        if (STOP.equals(intent.getAction())) {
            if (attempted) requestStop(); else stopSelf();
            return START_NOT_STICKY;
        }
        boolean resume = RESUME.equals(intent.getAction());
        if ((!START.equals(intent.getAction()) && !resume) || attempted) return START_NOT_STICKY;
        boolean qrMode = !resume && "qr".equals(intent.getStringExtra(MODE));
        String phone = (resume || qrMode) ? null : intent.getStringExtra(PHONE);
        if (!resume && !qrMode && (phone == null || !phone.matches("[1-9][0-9]{7,14}"))) {
            writeStatus("failed","invalid_phone");
            stopSelf(); return START_NOT_STICKY;
        }
        attempted = true;
        ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).createNotificationChannel(
            new NotificationChannel(CHANNEL,"SingleTick experimental linked device",NotificationManager.IMPORTANCE_LOW));
        PendingIntent open = PendingIntent.getActivity(this,0,
            new Intent(this, MainActivity.class),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        PendingIntent stop = PendingIntent.getService(this,1,
            new Intent(this,WhatsAppLinkService.class).setAction(STOP),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification note = new Notification.Builder(this,CHANNEL)
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentTitle("SingleTick V8.19 · CPU health test")
            .setContentText("Time-limited CPU wake lock; tap Stop to release")
            .setOngoing(true)
            .setContentIntent(open)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel,"Stop",stop)
            .build();
        try {
            if(Build.VERSION.SDK_INT>=34)
                startForeground(ID,note,ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING);
            else startForeground(ID,note);
        } catch (RuntimeException error) {
            writeStatus("failed","foreground_denied");
            stopSelf();return START_NOT_STICKY;
        }
        startPowerMonitor();
        final String validatedPhone=phone;
        new Thread(()->runEngine(validatedPhone,resume,qrMode),"singletick-whatsapp-pilot").start();
        return START_NOT_STICKY;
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
            int result=NativeNode.run(new File(root,"whatsapp-link-pilot.mjs"),root,getCacheDir());
            File report=new File(root,"connection-report.json");
            if(result!=0 && (!report.isFile() || report.length()==0))
                writeStatus("failed","NodeExit");
        } catch(Exception|UnsatisfiedLinkError error){
            writeStatus("failed",error.getClass().getSimpleName());
        } finally {
            stopPowerMonitor();
            stopSelf();
        }
    }
    @Override public void onDestroy(){
        stopPowerMonitor();
        super.onDestroy();
        if(attempted) android.os.Process.killProcess(android.os.Process.myPid());
    }
}

