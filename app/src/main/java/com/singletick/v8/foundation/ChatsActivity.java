package com.singletick.v8.foundation;

import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.Manifest;
import android.content.pm.PackageManager;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.provider.MediaStore;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceError;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.view.View;
import android.view.WindowInsets;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.File;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/**
 * Hosts the engine's loopback chat UI (127.0.0.1, token-gated) in a locked-down WebView.
 * The UI itself lives in scripts/ui/index.html and is served by the Node engine.
 */
public class ChatsActivity extends Activity {
    private WebView web;
    private FrameLayout rootView;
    private String base = "";
    private String token = "";
    private String openJid = "";
    private ValueCallback<Uri[]> chooser;
    private static final int PICK = 41;
    private static final int MIC = 42;
    private static final int RATE = 48000;
    private AudioRecord audio;
    private Thread recThread;
    private volatile boolean recActive;
    private File voiceFile;
    private long voiceStartedAt;

    private File dataDir() { return new File(getFilesDir(), "wa-pilot"); }

    private boolean readApi() {
        try {
            File f = new File(dataDir(), "api.json");
            if (!f.isFile() || f.length() > 4096) return false;
            JSONObject json = new JSONObject(new String(java.nio.file.Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8));
            int port = json.getInt("port");
            token = json.getString("token");
            base = "http://127.0.0.1:" + port;
            return port > 0 && token.length() >= 32;
        } catch (Exception e) { return false; }
    }

    private void showOffline() {
        web.loadDataWithBaseURL(null,
            "<body style='background:#000;color:#aaa;font:16px sans-serif;padding:28px'>"
            + "<h3 style='color:#47d38d'>Engine not running</h3>"
            + "<p>Chats are served by the WhatsApp engine. It is being started; if this stays, open the <a style='color:#47d38d' href='singletick://engine'>Engine screen</a> and start it.</p>"
            + "<p>Held receipts and stored messages are kept on the phone and are not lost.</p></body>",
            "text/html", "utf-8", null);
    }

    private void load() {
        if (!readApi()) { showOffline(); return; }
        String hash = openJid.isEmpty() ? "" : "#chat=" + Uri.encode(openJid);
        openJid = "";
        web.loadUrl(base + "/?t=" + token + hash);
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        rootView = new FrameLayout(this);
        rootView.setBackgroundColor(Color.BLACK);
        setContentView(rootView);
        // targetSdk 35 draws edge-to-edge: keep the page clear of the status/nav bars and the keyboard.
        rootView.setOnApplyWindowInsetsListener((v, insets) -> {
            v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets.consumeSystemWindowInsets();
        });
        rootView.requestApplyInsets();
        makeWeb();
        openJid = getIntent().getStringExtra("jid") == null ? "" : getIntent().getStringExtra("jid");
        load();
    }

    /** Builds the chat WebView. Also used to rebuild it if Android kills the renderer (memory pressure). */
    private void makeWeb() {
        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        rootView.addView(web, new FrameLayout.LayoutParams(-1, -1));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setDomStorageEnabled(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        CookieManager.getInstance().setAcceptCookie(true);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String scheme = uri.getScheme();
                if ("tel".equals(scheme)) { // plain phone call (not a WhatsApp call) via the dialer
                    try { startActivity(new Intent(Intent.ACTION_DIAL, uri)); } catch (Exception ignored) { }
                    return true;
                }
                if ("singletick".equals(scheme)) { // in-page links to the engine/diagnostics screen
                    startActivity(new Intent(ChatsActivity.this, MainActivity.class));
                    return true;
                }
                if (("http".equals(scheme) || "https".equals(scheme)) && !"127.0.0.1".equals(uri.getHost())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); } catch (Exception ignored) { }
                    return true; // links open in the user's browser, never inside the chat WebView
                }
                return !"127.0.0.1".equals(uri.getHost());
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) showOffline();
            }
            // Without this, a renderer crash/kill takes the whole app down ("SingleTick keeps stopping").
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                LifecycleLog.add(dataDir(), detail.didCrash() ? "webview_renderer_crashed" : "webview_renderer_killed");
                if (web != view || rootView == null || isFinishing()) return true;
                rootView.removeView(view);
                web = null;
                try { view.destroy(); } catch (RuntimeException ignored) { }
                makeWeb();
                load();
                return true;
            }
        });
        web.addJavascriptInterface(new VoiceBridge(), "STAndroid"); // only our own 127.0.0.1 page is ever loaded here
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (chooser != null) chooser.onReceiveValue(null);
                chooser = callback;
                try {
                    Intent pick = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
                    startActivityForResult(Intent.createChooser(pick, "Send file"), PICK);
                } catch (Exception e) { chooser = null; callback.onReceiveValue(null); return false; }
                return true;
            }
        });
        web.setDownloadListener((url, ua, disposition, mime, length) -> saveDocument(url, mime));
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        String jid = intent.getStringExtra("jid");
        if (jid != null && !jid.isEmpty()) { openJid = jid; load(); }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        if (request != PICK) { super.onActivityResult(request, result, data); return; }
        if (chooser != null) {
            chooser.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
            chooser = null;
        }
    }

    private void autoResume() {
        File dir = dataDir();
        if (!new File(dir, "autostart").isFile()) return;
        File report = new File(dir, "connection-report.json");
        long age = report.isFile() ? (System.currentTimeMillis() - report.lastModified()) / 1000 : -1;
        if (age >= 0 && age <= 90) return; // engine is alive
        try {
            LifecycleLog.add(dir, "chats_autoresume");
            startForegroundService(new Intent(this, WhatsAppLinkService.class).setAction(WhatsAppLinkService.RESUME));
        } catch (RuntimeException e) { LifecycleLog.add(dir, "chats_autoresume_failed"); }
    }

    @Override protected void onResume() {
        super.onResume();
        autoResume();
        if (web != null && (web.getUrl() == null || !web.getUrl().startsWith("http://127.0.0.1"))) {
            web.postDelayed(() -> { if (web != null && !isFinishing()) load(); }, 3000); // let a just-resumed engine publish api.json
        }
    }

    private void saveDocument(String url, String mime) {
        if (!url.startsWith(base + "/media/")) return;
        final String type = (mime == null || mime.isEmpty()) ? "application/octet-stream" : mime;
        new Thread(() -> {
            try {
                HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                c.setRequestProperty("x-token", token);
                c.setConnectTimeout(5000); c.setReadTimeout(15000);
                if (c.getResponseCode() != 200) throw new java.io.IOException("http");
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) throw new UnsupportedOperationException();
                String name = Uri.parse(url).getLastPathSegment();
                ContentValues v = new ContentValues();
                v.put(MediaStore.Downloads.DISPLAY_NAME, "SingleTick-" + name);
                v.put(MediaStore.Downloads.MIME_TYPE, type);
                Uri out = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                if (out == null) throw new java.io.IOException("insert");
                try (InputStream in = c.getInputStream(); OutputStream os = getContentResolver().openOutputStream(out)) {
                    byte[] buf = new byte[16384]; int n;
                    while ((n = in.read(buf)) != -1) os.write(buf, 0, n);
                }
                runOnUiThread(() -> {
                    try {
                        Intent view = new Intent(Intent.ACTION_VIEW).setDataAndType(out, type)
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        startActivity(view);
                    } catch (Exception e) { Toast.makeText(this, "Saved to Downloads", Toast.LENGTH_LONG).show(); }
                });
            } catch (Exception e) {
                runOnUiThread(() -> Toast.makeText(this, "Could not save document", Toast.LENGTH_LONG).show());
            }
        }, "singletick-save-doc").start();
    }

    /**
     * Voice notes: records raw 48 kHz mono PCM and lets the engine encode it to Ogg/Opus with libopus.
     * (Android's built-in Opus recorder produced files WhatsApp could not play.)
     */
    private final class VoiceBridge {
        @JavascriptInterface public synchronized String start() {
            if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                runOnUiThread(() -> requestPermissions(new String[] {Manifest.permission.RECORD_AUDIO}, MIC));
                return "perm";
            }
            if (audio != null) return "busy";
            try {
                int min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
                if (min <= 0) return "error";
                int size = Math.max(min * 2, RATE / 5 * 2);
                AudioRecord r = new AudioRecord(MediaRecorder.AudioSource.MIC, RATE,
                    AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, size);
                if (r.getState() != AudioRecord.STATE_INITIALIZED) { r.release(); return "error"; }
                final File file = new File(getCacheDir(), "voice-" + System.currentTimeMillis() + ".pcm");
                voiceFile = file;
                audio = r;
                recActive = true;
                voiceStartedAt = System.currentTimeMillis();
                r.startRecording();
                recThread = new Thread(() -> {
                    byte[] buf = new byte[size];
                    long limit = 5L * 60 * RATE * 2;
                    long written = 0;
                    try (java.io.FileOutputStream out = new java.io.FileOutputStream(file)) {
                        while (recActive && written < limit) {
                            int n = r.read(buf, 0, buf.length);
                            if (n <= 0) break;
                            out.write(buf, 0, n);
                            written += n;
                        }
                    } catch (Exception ignored) { }
                }, "singletick-voice-rec");
                recThread.start();
                return "ok";
            } catch (Exception e) {
                discardRecording();
                return "error";
            }
        }
        @JavascriptInterface public synchronized String stop(String jid, boolean send) {
            if (audio == null) return "idle";
            File file = voiceFile;
            long ms = System.currentTimeMillis() - voiceStartedAt;
            finishRecording();
            if (!send || ms < 800 || file == null || file.length() < RATE * 2 / 2) {
                if (file != null) //noinspection ResultOfMethodCallIgnored
                    file.delete();
                return send ? "short" : "cancelled";
            }
            uploadVoice(jid, file);
            return "sending";
        }
    }

    private void finishRecording() {
        recActive = false;
        try { if (recThread != null) recThread.join(1500); } catch (InterruptedException ignored) { }
        recThread = null;
        try { if (audio != null) audio.stop(); } catch (RuntimeException ignored) { }
        try { if (audio != null) audio.release(); } catch (RuntimeException ignored) { }
        audio = null;
        voiceFile = null;
    }

    private synchronized void discardRecording() {
        File file = voiceFile;
        finishRecording();
        if (file != null) //noinspection ResultOfMethodCallIgnored
            file.delete();
    }

    private void uploadVoice(String jid, File file) {
        new Thread(() -> {
            boolean ok = false;
            try {
                HttpURLConnection c = (HttpURLConnection) new URL(base + "/api/send-file").openConnection();
                c.setRequestMethod("POST");
                c.setDoOutput(true);
                c.setConnectTimeout(5000); c.setReadTimeout(60000);
                c.setRequestProperty("x-token", token);
                c.setRequestProperty("x-jid", jid);
                c.setRequestProperty("x-filename", "voice.pcm");
                c.setRequestProperty("x-voice", "1");
                c.setRequestProperty("content-type", "audio/pcm");
                c.setFixedLengthStreamingMode(file.length());
                try (java.io.FileInputStream in = new java.io.FileInputStream(file); OutputStream out = c.getOutputStream()) {
                    byte[] buf = new byte[16384]; int n;
                    while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
                }
                ok = c.getResponseCode() == 200;
            } catch (Exception ignored) {
            } finally {
                //noinspection ResultOfMethodCallIgnored
                file.delete();
            }
            final boolean sent = ok;
            runOnUiThread(() -> { if (web != null) web.evaluateJavascript("window.__voiceDone&&window.__voiceDone(" + sent + ")", null); });
        }, "singletick-send-voice").start();
    }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        if (request == MIC && web != null) {
            boolean granted = results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED;
            web.evaluateJavascript("window.__voicePerm&&window.__voicePerm(" + granted + ")", null);
        }
    }

    @Override protected void onPause() { super.onPause(); discardRecording(); }

    @Override public void onBackPressed() {
        web.evaluateJavascript("(function(){var h=document.getElementById('hc');if(h&&!h.classList.contains('hidden')){document.getElementById('back').click();return 1}return 0})()",
            r -> { if (!"1".equals(r)) finish(); });
    }

    @Override protected void onDestroy() { if (web != null) { web.destroy(); web = null; } super.onDestroy(); }
}
