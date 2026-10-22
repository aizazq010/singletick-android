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
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

public final class MainActivity extends Activity {
    private static final int BG = Color.rgb(13, 17, 22);
    private static final int PANEL = Color.rgb(25, 31, 39);
    private static final int WHITE = Color.rgb(237, 241, 245);
    private static final int MUTE = Color.rgb(166, 179, 189);
    private static final int GREEN = Color.rgb(71, 211, 141);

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
        root.addView(text("V8.8 · Offline transport and storage diagnostics", 14, MUTE, false));
        root.addView(gap(20));
        root.addView(card("ANDROID SERVICE INTEGRATED", "The foreground service runs in a separate Android process and monitors the device's validated network state. It can be stopped at any time."));
        root.addView(gap(12));
        root.addView(card("WhatsApp transport · DISABLED", "Baileys is packaged only for an offline module-import test. Chats, media, pairing and HOLD are unavailable."));
        root.addView(gap(12));
        root.addView(card("Privacy", "No contacts, WhatsApp sessions, messages or account data are accessed. This APK only reads the Android connectivity status."));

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
        root.addView(gap(18));
        root.addView(text("Test only: opening this screen does not start a messaging engine or delay WhatsApp delivery receipts.", 12, MUTE, false));
        setContentView(scroll);
    }
}
