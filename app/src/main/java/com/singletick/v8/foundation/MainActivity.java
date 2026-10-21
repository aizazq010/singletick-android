package com.singletick.v8.foundation;

import android.app.Activity;
import android.os.Build;
import android.os.Bundle;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

public final class MainActivity extends Activity {
    private final int BG = Color.rgb(13, 17, 22);
    private final int PANEL = Color.rgb(25, 31, 39);
    private final int WHITE = Color.rgb(237, 241, 245);
    private final int MUTE = Color.rgb(166, 179, 189);
    private final int GREEN = Color.rgb(71, 211, 141);

    private int dp(float amount) { return (int) (amount * getResources().getDisplayMetrics().density + 0.5f); }

    private TextView text(String value, int sp, int color, boolean bold) {
        TextView v = new TextView(this);
        v.setText(value);
        v.setTextSize(sp);
        v.setTextColor(color);
        if (bold) v.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        v.setPadding(0, dp(3), 0, dp(3));
        return v;
    }

    private LinearLayout panel(String label, String description) {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(17), dp(14), dp(17), dp(14));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(PANEL);
        bg.setCornerRadius(dp(15));
        box.setBackground(bg);
        box.addView(text(label, 16, WHITE, true));
        box.addView(text(description, 13, MUTE, false));
        return box;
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

        TextView brand = text("SingleTick", 29, GREEN, true);
        root.addView(brand);
        root.addView(text("V8 · Android cloud-build checkpoint", 14, MUTE, false));
        root.addView(spacing(20));
        root.addView(panel("ANDROID PACKAGE READY FOR TEST", "If this screen opens, GitHub successfully compiled and packaged the Android user-interface checkpoint."));
        root.addView(spacing(12));
        root.addView(panel("WhatsApp transport: NOT INSTALLED", "This build does not connect to WhatsApp, receive messages, or change delivery receipts."));
        root.addView(spacing(12));
        root.addView(panel("Embedded Node runtime: NOT INSTALLED", "Native runtime packaging and end-to-end WhatsApp tests are the next engineering milestone."));
        root.addView(spacing(12));

        Button info = new Button(this);
        info.setText("Run offline device check");
        info.setAllCaps(false);
        info.setOnClickListener(v -> new android.app.AlertDialog.Builder(this)
          .setTitle("Offline diagnostic")
          .setMessage("Android version: " + Build.VERSION.RELEASE + "\nABI: " + Build.SUPPORTED_ABIS[0] +
                  "\nApp launch: PASSED\nWhatsApp engine: NOT PRESENT\nReal-message delivery: NOT TESTED")
          .setPositiveButton("OK", (dialog, which) -> dialog.dismiss())
          .show());
        root.addView(info);
        root.addView(spacing(18));
        root.addView(text("No chat data, contacts, account credentials or messages are accessed by this diagnostic APK.", 12, MUTE, false));
        setContentView(scroll);
    }

    private View spacing(int size) {
        View v = new View(this);
        v.setLayoutParams(new LinearLayout.LayoutParams(1, dp(size)));
        return v;
    }
}
