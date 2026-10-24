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

    private void startWhatsAppLink() {
        EditText phone = new EditText(this);
        phone.setInputType(InputType.TYPE_CLASS_PHONE);
        phone.setSingleLine(true);
        phone.setHint("Country code + number, digits only");
        LinearLayout frame = new LinearLayout(this);
        frame.setPadding(dp(20),dp(8),dp(20),dp(5));
        frame.addView(phone,new LinearLayout.LayoutParams(-1,-2));
        new AlertDialog.Builder(this)
            .setTitle("Experimental WhatsApp pairing")
            .setMessage("Use a disposable test account only. Keep official WhatsApp online while linking. Unofficial Baileys clients may be disconnected or restricted.")
            .setView(frame)
            .setNegativeButton("Cancel", (d,i)->d.dismiss())
            .setPositiveButton("Start", (d,i)->{
                String digits=phone.getText().toString().trim();
                if(!digits.matches("[1-9][0-9]{7,14}")) {
                    dialog("Invalid format","Enter your international phone number using only digits (8–15 digits, no + or spaces).");
                    return;
                }
                Intent request=new Intent(this,WhatsAppLinkService.class)
                    .setAction(WhatsAppLinkService.START)
                    .putExtra(WhatsAppLinkService.PHONE,digits);
                try {
                    startForegroundService(request);
                    dialog("Pairing requested","Tap Check WhatsApp connection status. A private linking code appears when available. In WhatsApp, open Linked devices → Link with phone number.");
                } catch(RuntimeException error){
                    dialog("Unable to start pairing",error.getClass().getSimpleName());
                }
            }).show();
    }
    private void readWhatsAppStatus() {
        java.io.File report=new java.io.File(getFilesDir(),"wa-pilot/connection-report.json");
        if(!report.isFile()) {
            dialog("No connection report","Tap Start WhatsApp pairing and then check again.");
            return;
        }
        try {
            byte[] data=java.nio.file.Files.readAllBytes(report.toPath());
            if(data.length>4096)throw new java.io.IOException("UnexpectedReportSize");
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
            if(status.has("waWebVersion")) explanation+="\nWA Web version: "+status.optString("waWebVersion","");
            if(status.has("milestone")) explanation+="\nLast milestone: "+status.optString("milestone","");
            if(status.has("elapsedSeconds")) explanation+="\nElapsed: "+status.optLong("elapsedSeconds",0)+" seconds";
            if(status.has("sessionRegistered")) explanation+="\nSession registered: "+status.optBoolean("sessionRegistered",false);
            if(status.has("qrSeen")) explanation+="\nQR challenge received: "+status.optBoolean("qrSeen",false);
            if(status.has("pairingRequested")) explanation+="\nPairing requested: "+status.optBoolean("pairingRequested",false);
            if("restart_required".equals(phase))
                explanation+="\nRegistration restart required. Tap Resume saved session to try with retained credentials. Do not enter another linking code unless prompted.";
            if("connected".equals(phase))
                explanation+="\nConnected to WhatsApp experimentally. Messaging, HOLD and background stability remain unverified.";
            dialog("SingleTick V8.11 — WhatsApp status",explanation);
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
            if (data.length > 4096) throw new java.io.IOException("UnexpectedReportSize");
            JSONObject status = new JSONObject(new String(data, java.nio.charset.StandardCharsets.UTF_8));
            String[] safeKeys = {"phase", "closeCode", "reason", "elapsedSeconds",
                "milestone", "qrSeen", "pairingRequested", "sessionRegistered", "waWebVersion", "engineVersion"};
            StringBuilder output = new StringBuilder("V8.11 safe pairing diagnostics\n");
            for (String key : safeKeys) {
                if (status.has(key)) output.append(key).append(": ")
                    .append(status.opt(key)).append('\n');
            }
            output.append("\nPairing code, phone number and session keys are intentionally omitted.");
            dialog("Safe connection diagnostics", output.toString());
        } catch (Exception error) {
            dialog("Cannot read diagnostics", error.getClass().getSimpleName());
        }
    }

    private void resumeSavedSession() {
        Intent request = new Intent(this,WhatsAppLinkService.class).setAction(WhatsAppLinkService.RESUME);
        try {
            startForegroundService(request);
            dialog("Resume requested", "The service will attempt the app-private saved session. No phone number or new pairing code is requested. If credentials are not yet registered, the report will say resume_unavailable.");
        } catch (RuntimeException error) {
            dialog("Unable to resume", error.getClass().getSimpleName());
        }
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
        root.addView(text("V8.11 · Legacy Baileys pairing comparison", 14, MUTE, false));
        root.addView(gap(20));
        root.addView(card("ANDROID SERVICE INTEGRATED", "The foreground service runs in a separate Android process and monitors the device's validated network state. It can be stopped at any time."));
        root.addView(gap(12));
        root.addView(card("WhatsApp link pilot · EXPERIMENTAL", "Baileys pairing can be started only by you. This build does not yet show chats, send messages or implement selective HOLD."));
        root.addView(gap(12));
        root.addView(card("Account security", "Use only a disposable test WhatsApp account. Sessions remain in app-private storage. Uninstalling the app deletes that storage. Do not share pairing codes or status screenshots containing them."));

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
        root.addView(card("WHATSAPP LINKING · RESEARCH PILOT",
            "Start a Baileys linked-device socket, request a pairing code or resume an existing registered session. HOLD and chat features are not enabled."));
        Button startPair = new Button(this);
        startPair.setAllCaps(false);
        startPair.setText("Start WhatsApp pairing");
        startPair.setOnClickListener(v -> startWhatsAppLink());
        root.addView(startPair);
        Button readPair = new Button(this);
        readPair.setAllCaps(false);
        readPair.setText("Check WhatsApp connection status / code");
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
