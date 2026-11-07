package com.singletick.v8.foundation;

import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceError;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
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
    private String base = "";
    private String token = "";
    private String openJid = "";
    private ValueCallback<Uri[]> chooser;
    private static final int PICK = 41;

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
            + "<p>Chats are served by the WhatsApp engine. Go back, start the service (or wait for auto-resume), then open Chats again.</p>"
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
        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        setContentView(web);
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
                if (("http".equals(scheme) || "https".equals(scheme)) && !"127.0.0.1".equals(uri.getHost())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); } catch (Exception ignored) { }
                    return true; // links open in the user's browser, never inside the chat WebView
                }
                return !"127.0.0.1".equals(uri.getHost());
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) showOffline();
            }
        });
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
        openJid = getIntent().getStringExtra("jid") == null ? "" : getIntent().getStringExtra("jid");
        load();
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

    @Override protected void onResume() { super.onResume(); if (web != null && web.getUrl() == null) load(); }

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

    @Override public void onBackPressed() {
        web.evaluateJavascript("(function(){var h=document.getElementById('hc');if(h&&!h.classList.contains('hidden')){document.getElementById('back').click();return 1}return 0})()",
            r -> { if (!"1".equals(r)) finish(); });
    }

    @Override protected void onDestroy() { if (web != null) { web.destroy(); web = null; } super.onDestroy(); }
}
