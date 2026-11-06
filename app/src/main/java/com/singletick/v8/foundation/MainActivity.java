package com.singletick.v8.foundation;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.text.InputType;
import org.json.JSONObject;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

public final class MainActivity extends Activity {
    private static final int BG = Color.rgb(13, 17, 22);
    private static final int PANEL = Color.rgb(25, 31, 39);
    private static final int WHITE = Color.rgb(237, 241, 245);
    private static final int MUTE = Color.rgb(166, 179, 189);
    private static final int GREEN = Color.rgb(71, 211, 141);
    private static final int RED = Color.rgb(255, 107, 107);
    // The engine rewrites its report every 15 s in every state; older than this = not running.
    private static final long STALE_SECONDS = 90;
    private static final long AUTO_RESUME_MIN_GAP_MS = 60000;
    private TextView statusLine;
    private long lastAutoResumeAtMs = 0;
    private final android.os.Handler ui = new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable statusTick = new Runnable() {
        @Override public void run() {
            refreshStatusLine();
            maybeAutoResume();
            ui.postDelayed(this, 5000);
        }
    };

    private int dp(float amount) {
        return (int) (amount * getResources().getDisplayMetrics().density + 0.5f);
    }
    private TextView text(String message, int size, int color, boolean bold) {
        TextView value = new TextView(this);
        value.setText(message);
        value.setTextSize(size);
        value.setTextColor(color);
        if (bold) value.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        value.setPadding(0, dp(3), 0, dp(3));
        return value;
    }
    private View gap(int height) {
        View v = new View(this);
        v.setLayoutParams(new LinearLayout.LayoutParams(1, dp(height)));
        return v;
    }
    private LinearLayout card(String title, String description) {
        LinearLayout wrapper = new LinearLayout(this);
        wrapper.setOrientation(LinearLayout.VERTICAL);
        wrapper.setPadding(dp(16), dp(13), dp(16), dp(13));
        GradientDrawable background = new GradientDrawable();
        background.setColor(PANEL);
        background.setCornerRadius(dp(15));
        wrapper.setBackground(background);
        wrapper.addView(text(title, 16, WHITE, true));
        wrapper.addView(text(description, 13, MUTE, false));
        return wrapper;
    }
    private java.io.File dataDir() { return new java.io.File(getFilesDir(), "wa-pilot"); }
    /** Seconds since the engine last wrote its report, or -1 if there is no report. */
    private long reportAgeSeconds() {
        java.io.File report = new java.io.File(dataDir(), "connection-report.json");
        if (!report.isFile()) return -1;
        return Math.max(0, (System.currentTimeMillis() - report.lastModified()) / 1000);
    }
    private boolean autostartPending() { return new java.io.File(dataDir(), "autostart").isFile(); }
    private String phaseOrEmpty() {
        try {
            java.io.File report = new java.io.File(dataDir(), "connection-report.json");
            if (!report.isFile() || report.length() > 16384) return "";
            byte[] data = java.nio.file.Files.readAllBytes(report.toPath());
            return new JSONObject(new String(data, java.nio.charset.StandardCharsets.UTF_8)).optString("phase", "");
        } catch (Exception error) {
            return "";
        }
    }
    private static String formatAge(long seconds) {
        if (seconds >= 86400) return (seconds / 86400) + " d " + ((seconds % 86400) / 3600) + " h";
        if (seconds >= 3600) return (seconds / 3600) + " h " + ((seconds % 3600) / 60) + " min";
        if (seconds >= 60) return (seconds / 60) + " min";
        return seconds + " s";
    }
    /** Prefix for report dialogs: a stale report must never be read as current. */
    private String stalenessBanner() {
        long age = reportAgeSeconds();
        if (age <= STALE_SECONDS) return "";
        return "WARNING: ENGINE NOT RUNNING. This report is " + formatAge(age) +
            " old; the values below are the last ones written before it stopped, NOT current.\n\n";
    }
    private void refreshStatusLine() {
        if (statusLine == null) return;
        long age = reportAgeSeconds();
        if (age < 0) {
            statusLine.setTextColor(MUTE);
            statusLine.setText("Link: no report yet");
        } else if (age <= STALE_SECONDS) {
            statusLine.setTextColor(GREEN);
            statusLine.setText("Link: running · " + phaseOrEmpty() + " · report " + age + " s ago");
        } else if (autostartPending()) {
            statusLine.setTextColor(RED);
            statusLine.setText("Link: NOT RUNNING (last report " + formatAge(age) + " ago) · resuming");
        } else {
            statusLine.setTextColor(MUTE);
            statusLine.setText("Link: stopped (last report " + formatAge(age) + " ago)");
        }
    }
    /**
     * If the link was active (autostart flag present) but the engine is dead, for
     * example after the phone cleared recent apps, resume it now. This runs only
     * while the app is visible, which Android allows for starting a foreground service.
     */
    private void maybeAutoResume() {
        if (!autostartPending()) return;
        long age = reportAgeSeconds();
        if (age >= 0 && age <= STALE_SECONDS) return;
        long now = System.currentTimeMillis();
        if (now - lastAutoResumeAtMs < AUTO_RESUME_MIN_GAP_MS) return;
        lastAutoResumeAtMs = now;
        LifecycleLog.add(dataDir(), "activity_autoresume");
        try {
            startForegroundService(new Intent(this, WhatsAppLinkService.class).setAction(WhatsAppLinkService.RESUME));
        } catch (RuntimeException error) {
            LifecycleLog.add(dataDir(), "activity_autoresume_failed");
        }
    }
    @Override protected void onResume() {
        super.onResume();
        ui.removeCallbacks(statusTick);
        ui.post(statusTick);
    }
    @Override protected void onPause() {
        ui.removeCallbacks(statusTick);
        super.onPause();
    }
    private void dialog(String title, String message) {
        new AlertDialog.Builder(this).setTitle(title).setMessage(message)
            .setPositiveButton("OK", (d, i) -> d.dismiss()).show();
    }
    private String networkReport() {
        ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
        if (cm == null) return "Connectivity service unavailable";
        Network active = cm.getActiveNetwork();
        NetworkCapabilities capabilities = active == null ? null : cm.getNetworkCapabilities(active);
        boolean validated = capabilities != null &&
            capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
        return validated ? "Validated network available" : "No validated network";
    }
    private void startMonitor() {
        if (Build.VERSION.SDK_INT >= 33 &&
                checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] { "android.permission.POST_NOTIFICATIONS" }, 110);
        }
        Intent intent = new Intent(this, EngineMonitorService.class).setAction(EngineMonitorService.START);
        try {
            startForegroundService(intent);
            dialog("Monitor requested", "The Android service was asked to start. Check the notification shade for the true running status. This does not start WhatsApp.");
        } catch (RuntimeException e) {
            dialog("Could not start monitor", "Android refused the service launch: " + e.getClass().getSimpleName());
        }
    }
    private void stopMonitor() {
        // Explicitly stopping the service works even if no foreground notification is visible.
        stopService(new Intent(this, EngineMonitorService.class));
        dialog("Monitor stopped", "The Android service has been asked to stop. No WhatsApp connection was involved.");
    }

    private void startQrLink() {
        new AlertDialog.Builder(this)
            .setTitle("Temporary PC QR display")
            .setMessage("Use a disposable WhatsApp account and a trusted home Wi-Fi network. Your phone and PC must be on the same Wi-Fi. The PC will display a temporary QR from this phone; no session keys are sent to the PC. Stop the service when finished. Never share the temporary QR page publicly.")
            .setNegativeButton("Cancel", (d,i)->d.dismiss())
            .setPositiveButton("Start QR test", (d,i)->{
                Intent request=new Intent(this,WhatsAppLinkService.class)
                    .setAction(WhatsAppLinkService.START)
                    .putExtra(WhatsAppLinkService.MODE,"qr");
                try {
                    startForegroundService(request);
                    dialog("QR service requested","Wait a few seconds, then tap Check WhatsApp connection status / QR URL or Copy PC QR URL. Open the URL on your PC while both devices use the same trusted Wi-Fi. Scan the displayed QR with WhatsApp on your phone.");
                } catch(RuntimeException error) {
                    dialog("Unable to start QR test",error.getClass().getSimpleName());
                }
            }).show();
    }
    private void copyPcQrUrl() {
        java.io.File report=new java.io.File(getFilesDir(),"wa-pilot/connection-report.json");
        if(!report.isFile()) { dialog("No QR URL yet","Start the QR test and check again."); return; }
        try {
            byte[] data=java.nio.file.Files.readAllBytes(report.toPath());
            if(data.length>16384) throw new java.io.IOException("UnexpectedReportSize");
            JSONObject status=new JSONObject(new String(data,java.nio.charset.StandardCharsets.UTF_8));
            String url=status.optString("pcQrUrl","");
            if(!url.startsWith("http://")) {
                dialog("QR URL unavailable","Make sure the phone and PC are on the same trusted Wi-Fi, then check the connection status for any local display error.");
                return;
            }
            android.content.ClipboardManager clipboard=(android.content.ClipboardManager)getSystemService(CLIPBOARD_SERVICE);
            clipboard.setPrimaryClip(android.content.ClipData.newPlainText("Temporary SingleTick QR URL",url));
            dialog("PC URL copied","Paste the temporary private URL into your PC browser. It stays live only while the Android QR pairing service runs. Treat it like a password and don't post it publicly.");
        } catch(Exception error) {
            dialog("Cannot copy QR URL",error.getClass().getSimpleName());
        }
    }
    private void readWhatsAppStatus() {
        java.io.File report=new java.io.File(getFilesDir(),"wa-pilot/connection-report.json");
        if(!report.isFile()) {
            dialog("No connection report","Tap Start WhatsApp pairing and then check again.");
            return;
        }
        try {
            byte[] data=java.nio.file.Files.readAllBytes(report.toPath());
            if(data.length>16384)throw new java.io.IOException("UnexpectedReportSize");
            JSONObject status=new JSONObject(new String(data,java.nio.charset.StandardCharsets.UTF_8));
            String phase=status.optString("phase","unknown");
            String code=status.optString("pairingCode","");
            String explanation="State: "+phase;
            if(!code.isEmpty()) {
                explanation+="\n\nWhatsApp linking code: "+code+
                    "\n\nEnter this code in WhatsApp → Linked devices → Link with phone number."+
                    "\n\nKeep this code private. Do not share screenshots showing the code.";
            }
            if(status.has("closeCode")) explanation+="\nDisconnect status: "+status.optInt("closeCode",-1);
            if(status.has("reason")) explanation+="\nReason: "+status.optString("reason","unknown");
            if(status.has("engineVersion")) explanation+="\nEngine: Baileys "+status.optString("engineVersion","");
            if(status.has("pcQrUrl")) explanation+="\n\nPRIVATE PC QR PAGE: "+status.optString("pcQrUrl","")+"\nDo not share this URL publicly. It is a temporary pairing secret.";
            if(status.has("waWebVersion")) explanation+="\nWA Web version: "+status.optString("waWebVersion","");
            if(status.has("milestone")) explanation+="\nLast milestone: "+status.optString("milestone","");
            if(status.has("elapsedSeconds")) explanation+="\nElapsed: "+status.optLong("elapsedSeconds",0)+" seconds";
            if(status.has("sessionRegistered")) explanation+="\nSession registered: "+status.optBoolean("sessionRegistered",false);
            if(status.has("qrSeen")) explanation+="\nQR challenge received: "+status.optBoolean("qrSeen",false);
            if(status.has("pairingRequested")) explanation+="\nPairing requested: "+status.optBoolean("pairingRequested",false);
            if("reconnecting_after_515".equals(phase))
                explanation+="\nPairing succeeded; reconnecting with saved credentials. No new QR scan is needed.";
            if(phase.startsWith("recovering_after_"))
                explanation+="\nThe connection closed. SingleTick is reconnecting with saved credentials (capped backoff, no retry limit); do not scan a new QR.";
            if("waiting_for_network".equals(phase))
                explanation+="\nNo network or WhatsApp version lookup failed. It will keep retrying and reconnect when the network returns.";
            if("connected".equals(phase))
                explanation+="\nConnected to WhatsApp experimentally. Messaging, HOLD and background stability remain unverified.";
            dialog("SingleTick V8.22 — WhatsApp status",stalenessBanner()+explanation);
        } catch(Exception error) {
            dialog("Cannot read WhatsApp status",error.getClass().getSimpleName());
        }
    }
    private void showSafeConnectionReport() {
        java.io.File report = new java.io.File(getFilesDir(), "wa-pilot/connection-report.json");
        if (!report.isFile()) {
            dialog("No connection report", "Start a test connection and check its status first.");
            return;
        }
        try {
            byte[] data = java.nio.file.Files.readAllBytes(report.toPath());
            if (data.length > 16384) throw new java.io.IOException("UnexpectedReportSize");
            JSONObject status = new JSONObject(new String(data, java.nio.charset.StandardCharsets.UTF_8));
            String[] safeKeys = {"phase", "updatedAt", "closeCode", "reason", "elapsedSeconds", "pairingMode",
                "milestone", "qrSeen", "pairingRequested", "sessionRegistered", "sessionConnected",
                "everConnected", "connectionOpenCount", "lastConnectedSeconds",
                "automaticReconnectCount", "automaticRecoverySuccessCount", "consecutiveRecoveryFailures", "lastDisconnectStatus",
                "recentEvents", "suspendGapCount", "maxSuspendGapSeconds", "totalSuspendSeconds", "androidDeepSleepSeconds",
                "lastTimeoutSource", "lastInboundAgeAtDisconnectSeconds", "lastPingSentAgeAtDisconnectSeconds",
                "lastAndroidScreenAtDisconnect", "lastAndroidWakeLockAtDisconnect",
                "lastAndroidSampleAgeAtDisconnectSeconds",
                "newLoginSeen", "credentialUpdateCount", "credentialSaveFailed",
                "pairedCredentialsOnDisk", "post515ReconnectAttempted", "waWebVersion", "engineVersion",
                "nodeHeartbeatSamples", "eventLoopLastLagMs", "eventLoopMaxLagMs",
                "eventLoopStallsOver5s", "eventLoopStallsOver25s", "lastNodeHeartbeatAgeSeconds",
                "androidProbeFresh", "androidSampleAgeSeconds", "androidHealthSamples",
                "androidScreenInteractive", "androidDeviceIdle", "androidWakeLockHeld",
                "androidBatteryOptimizationExempt",
                "traceRecvFrames", "traceNotificationFrames", "traceKeepAlivePingSentCount",
                "traceReceivedIqResultCount", "traceLastInboundAgeSeconds", "traceLastPingSentAgeSeconds",
                "companionRegRefreshSeen", "pairSuccessSeen",
                "pairDeviceSeen", "traceErrorIqFrames", "qrPageViews", "qrRenderCount", "lastQrAgeSeconds"};
            StringBuilder output = new StringBuilder(stalenessBanner() + "V8.22 safe connection diagnostics\n");
            for (String key : safeKeys) {
                if (status.has(key)) output.append(key).append(": ")
                    .append(status.opt(key)).append('\n');
            }
            output.append("\nOnly safe timers, counters and booleans are shown. Raw packets, QR, phone number, messages and keys are omitted.");
            if (status.optBoolean("companionRegRefreshSeen",false) && !status.optBoolean("pairSuccessSeen",false))
                output.append("\nObserved companion_reg_refresh without pair-success: consistent with upstream pairing regression.");
            if (status.optInt("qrRenderCount",0)>0 && status.optInt("qrPageViews",0)==0)
                output.append("\nQR image rendered, but the local page was not viewed during this session.");
            if (status.optInt("traceRecvFrames",0)==0)
                output.append("\nNo recognized trace frames; absence of an event is inconclusive.");
            dialog("Safe connection diagnostics", output.toString());
        } catch (Exception error) {
            dialog("Cannot read diagnostics", error.getClass().getSimpleName());
        }
    }

    private void resumeSavedSession() {
        Intent request = new Intent(this,WhatsAppLinkService.class).setAction(WhatsAppLinkService.RESUME);
        try {
            startForegroundService(request);
            dialog("Resume requested", "This explicitly resumes an app-private registered session. Normal 515 recovery now happens automatically; no QR scan is required after a successful credential save.");
        } catch (RuntimeException error) {
            dialog("Unable to resume", error.getClass().getSimpleName());
        }
    }
    private void requestBatteryExemption() {
        android.os.PowerManager pm=(android.os.PowerManager)getSystemService(POWER_SERVICE);
        if(pm!=null && pm.isIgnoringBatteryOptimizations(getPackageName())) {
            dialog("Already allowed","SingleTick is exempt from Android battery optimization. If the link still drops, also allow auto-start / background activity for SingleTick in your phone's own battery or app-launch settings.");
            return;
        }
        try {
            startActivity(new Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                android.net.Uri.parse("package:"+getPackageName())));
        } catch(RuntimeException error) {
            try {
                startActivity(new Intent(android.provider.Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
            } catch(RuntimeException second) {
                dialog("Cannot open battery settings",second.getClass().getSimpleName());
            }
        }
    }
    private void showLifecycleLog() {
        dialog("Lifecycle log",
            LifecycleLog.report(dataDir(),30) +
            "\nContains only event names and times: no chats, numbers or keys.");
    }
    private void stopWhatsAppLink() {
        try {
            startService(new Intent(this,WhatsAppLinkService.class).setAction(WhatsAppLinkService.STOP));
            dialog("Stop requested","The dedicated messaging engine has been asked to close and save credentials. Check its status to confirm.");
        } catch(RuntimeException error){
            dialog("Stop request failed",error.getClass().getSimpleName());
        }
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(BG);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(dp(21), dp(25), dp(21), dp(25));
        scroll.addView(root);
        root.addView(text("SingleTick", 29, GREEN, true));
        root.addView(text("V8.23 · Chats + selective HOLD", 14, MUTE, false));
        statusLine = text("Link: checking…", 14, MUTE, true);
        root.addView(statusLine);
        Button chats = new Button(this);
        chats.setText("Open chats (HOLD controls)");
        chats.setAllCaps(false);
        chats.setOnClickListener(v -> startActivity(new android.content.Intent(this, ChatsActivity.class)));
        root.addView(chats);
        root.addView(gap(14));
        root.addView(card("ANDROID SERVICE INTEGRATED", "The foreground service runs in a separate Android process and monitors the device's validated network state. It can be stopped at any time."));
        root.addView(gap(12));
        root.addView(card("WhatsApp link pilot · EXPERIMENTAL", "Baileys pairing can be started only by you. Chats, replies and selective HOLD are under "Open chats"."));
        root.addView(gap(12));
        root.addView(card("Account security", "Use a disposable test WhatsApp account and trusted local Wi-Fi only. Private credentials stay on the phone. The temporary PC QR URL is sensitive; do not share it publicly. Uninstalling removes saved sessions."));

        root.addView(gap(15));
        Button start = new Button(this);
        start.setText("Start Android service test");
        start.setAllCaps(false);
        start.setOnClickListener(v -> startMonitor());
        root.addView(start);

        Button stop = new Button(this);
        stop.setText("Stop service test");
        stop.setAllCaps(false);
        stop.setOnClickListener(v -> stopMonitor());
        root.addView(stop);

        Button inspect = new Button(this);
        inspect.setText("Inspect network and engine prerequisites");
        inspect.setAllCaps(false);
        inspect.setOnClickListener(v -> dialog("Offline diagnostics",
            "Android: " + Build.VERSION.RELEASE +
            "\nABI: " + Build.SUPPORTED_ABIS[0] +
            "\n" + networkReport() +
            "\n\n" + RuntimeProbe.report(this)));
        root.addView(inspect);
        root.addView(gap(12));
        root.addView(card("NATIVE NODE RUNTIME · OFFLINE TEST",
            "This separate Android process runs a real embedded Node.js instance and tests cryptography, a timer, and a loopback socket. No WhatsApp account or messages are accessed."));
        Button runNode = new Button(this);
        runNode.setAllCaps(false);
        runNode.setText("Run offline Node runtime test");
        runNode.setOnClickListener(v -> {
            Intent test = new Intent(this, RuntimeSmokeService.class).setAction(RuntimeSmokeService.RUN);
            try {
                startForegroundService(test);
                dialog("Test requested", "Wait around 10 seconds, then tap Read offline Node report. This does not connect to WhatsApp.");
            } catch (RuntimeException e) {
                dialog("Unable to start offline runtime", e.getClass().getSimpleName());
            }
        });
        root.addView(runNode);
        Button readNode = new Button(this);
        readNode.setAllCaps(false);
        readNode.setText("Read offline Node report");
        readNode.setOnClickListener(v -> {
            java.io.File report = new java.io.File(getFilesDir(), "node-smoke-data/runtime-smoke.json");
            if (!report.isFile()) {
                dialog("No report yet", "The runtime test has not completed or did not reach JavaScript.");
                return;
            }
            try {
                byte[] result = java.nio.file.Files.readAllBytes(report.toPath());
                if (result.length > 8192) throw new java.io.IOException("Unexpected report length");
                dialog("Offline Node report", new String(result, java.nio.charset.StandardCharsets.UTF_8));
            } catch (Exception e) {
                dialog("Cannot read report", e.getClass().getSimpleName());
            }
        });
        root.addView(readNode);
        root.addView(gap(12));
        root.addView(card("BAILEYS · OFFLINE TRANSPORT AND STORAGE",
            "Checks embedded Baileys imports, a local WebSocket echo/ping, timers and private storage. No WhatsApp accounts or external messages."));
        Button runBaileys = new Button(this);
        runBaileys.setAllCaps(false);
        runBaileys.setText("Run offline transport and storage test");
        runBaileys.setOnClickListener(v -> {
            Intent test = new Intent(this, BaileysProbeService.class).setAction(BaileysProbeService.RUN);
            try {
                startForegroundService(test);
                dialog("Transport check requested", "The local-only WebSocket and private storage checks run in a separate process. Read the report after the notification disappears. No WhatsApp login.");
            } catch (RuntimeException e) {
                dialog("Cannot start Baileys check", e.getClass().getSimpleName());
            }
        });
        root.addView(runBaileys);
        Button readBaileys = new Button(this);
        readBaileys.setAllCaps(false);
        readBaileys.setText("Read offline transport report");
        readBaileys.setOnClickListener(v -> {
            java.io.File report = new java.io.File(getFilesDir(), "baileys-preflight/baileys-import-report.json");
            if (!report.isFile()) {
                dialog("No report yet", "Run the offline transport test, then open this report.");
                return;
            }
            try {
                byte[] result = java.nio.file.Files.readAllBytes(report.toPath());
                if (result.length > 8192) throw new java.io.IOException("Unexpected report length");
                dialog("Offline transport report", new String(result, java.nio.charset.StandardCharsets.UTF_8));
            } catch (Exception e) {
                dialog("Cannot read Baileys report", e.getClass().getSimpleName());
            }
        });
        root.addView(readBaileys);

        root.addView(gap(12));
        root.addView(card("WHATSAPP LINKING · SAFE EVENT DIAGNOSTIC",
            "Keeps a paired session connected: transient 408/428/503 closes retry forever with capped backoff, using saved credentials. No chats or HOLD yet."));
        Button startPair = new Button(this);
        startPair.setAllCaps(false);
        startPair.setText("Start QR pairing (PC display)");
        startPair.setOnClickListener(v -> startQrLink());
        root.addView(startPair);
        Button copyQr = new Button(this);
        copyQr.setAllCaps(false);
        copyQr.setText("Copy PC QR URL");
        copyQr.setOnClickListener(v -> copyPcQrUrl());
        root.addView(copyQr);
        Button readPair = new Button(this);
        readPair.setAllCaps(false);
        readPair.setText("Check WhatsApp connection status / QR URL");
        readPair.setOnClickListener(v -> readWhatsAppStatus());
        root.addView(readPair);
        Button safeReport = new Button(this);
        safeReport.setAllCaps(false);
        safeReport.setText("Show safe connection diagnostics");
        safeReport.setOnClickListener(v -> showSafeConnectionReport());
        root.addView(safeReport);
        Button resumePair = new Button(this);
        resumePair.setAllCaps(false);
        resumePair.setText("Resume saved session");
        resumePair.setOnClickListener(v -> resumeSavedSession());
        root.addView(resumePair);
        Button battery = new Button(this);
        battery.setAllCaps(false);
        battery.setText("Allow background running (battery)");
        battery.setOnClickListener(v -> requestBatteryExemption());
        root.addView(battery);
        Button lifecycle = new Button(this);
        lifecycle.setAllCaps(false);
        lifecycle.setText("Show lifecycle log");
        lifecycle.setOnClickListener(v -> showLifecycleLog());
        root.addView(lifecycle);
        Button stopPair = new Button(this);
        stopPair.setAllCaps(false);
        stopPair.setText("Stop WhatsApp pairing service");
        stopPair.setOnClickListener(v -> stopWhatsAppLink());
        root.addView(stopPair);
        root.addView(gap(18));
        root.addView(text("Connection starts only when you request pairing. Receipt withholding and message handling are not active in this version.", 12, MUTE, false));
        setContentView(scroll);
    }
}

