package app.skytunes.android;

import android.app.AlarmManager;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;

public class PlaybackDismissReceiver extends BroadcastReceiver {
    public static final String ACTION_DISMISS_STOP = "app.skytunes.android.ACTION_DISMISS_STOP";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null) return;
        cancelWatchdogAlarm(context);
        clearNotification(context);
        clearPersistedWasPlaying(context);
        PlaybackService.dismissFromReceiver();
    }

    static void cancelWatchdogAlarm(Context context) {
        try {
            Intent restartIntent = new Intent(context.getApplicationContext(), WatchdogReceiver.class);
            restartIntent.setAction(WatchdogReceiver.ACTION_RESURRECT);
            restartIntent.setPackage(context.getPackageName());
            int flags = PendingIntent.FLAG_ONE_SHOT | PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= 23) {
                flags |= PendingIntent.FLAG_IMMUTABLE;
            }
            PendingIntent pi = PendingIntent.getBroadcast(context.getApplicationContext(), 77, restartIntent, flags);
            AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            if (am != null && pi != null) {
                am.cancel(pi);
                pi.cancel();
            }
        } catch (Throwable ignored) {
        }
    }

    private static void clearNotification(Context context) {
        try {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.cancel(1001);
            }
        } catch (Throwable ignored) {
        }
    }

    private static void clearPersistedWasPlaying(Context context) {
        File f = new File(context.getFilesDir(), "skytunes_native_audio_state.json");
        if (!f.exists()) return;
        FileInputStream fis = null;
        FileOutputStream fos = null;
        try {
            fis = new FileInputStream(f);
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = fis.read(buf)) != -1) {
                baos.write(buf, 0, n);
            }
            fis.close();
            fis = null;
            JSONObject obj = new JSONObject(new String(baos.toByteArray(), StandardCharsets.UTF_8));
            obj.put("wasPlaying", false);
            fos = new FileOutputStream(f, false);
            fos.write(obj.toString().getBytes(StandardCharsets.UTF_8));
            fos.flush();
        } catch (Throwable ignored) {
        } finally {
            if (fis != null) {
                try {
                    fis.close();
                } catch (Throwable ignored) {
                }
            }
            if (fos != null) {
                try {
                    fos.close();
                } catch (Throwable ignored) {
                }
            }
        }
    }
}
