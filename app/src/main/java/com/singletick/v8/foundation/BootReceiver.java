package com.singletick.v8.foundation;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import java.io.File;

/**
 * Resumes the link after a phone reboot or an app update (both kill the engine),
 * but only if it was active before: the "autostart" flag is written on connect and
 * removed on a deliberate stop or a revoked session (401).
 */
public class BootReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        String action = intent == null ? null : intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(action) && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) return;
        File dir = new File(context.getFilesDir(), "wa-pilot");
        if (!new File(dir, "autostart").isFile()) return;
        LifecycleLog.add(dir, Intent.ACTION_BOOT_COMPLETED.equals(action) ? "boot_resume" : "update_resume");
        try {
            context.startForegroundService(new Intent(context, WhatsAppLinkService.class).setAction(WhatsAppLinkService.RESUME));
        } catch (RuntimeException error) {
            LifecycleLog.add(dir, "boot_resume_failed");
        }
    }
}
