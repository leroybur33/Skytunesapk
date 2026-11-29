package app.skytunes.android;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.nio.charset.StandardCharsets;

public class WatchdogReceiver extends BroadcastReceiver {
    public static final String ACTION_RESURRECT = "app.skytunes.android.ACTION_WATCHDOG_RESURRECT";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null) return;
        if (!shouldResurrectPlayback(context)) {
            return;
        }
        Intent svc = new Intent(context, PlaybackService.class);
        svc.setAction(PlaybackService.ACTION_WATCHDOG_PING);
        SkytunesApp.startForegroundCompat(context, svc);
    }

    private static boolean shouldResurrectPlayback(Context context) {
        File stateFile = new File(context.getFilesDir(), "skytunes_native_audio_state.json");
        if (!stateFile.exists()) return false;
        FileInputStream fis = null;
        try {
            fis = new FileInputStream(stateFile);
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = fis.read(buf)) != -1) {
                baos.write(buf, 0, n);
            }
            JSONObject obj = new JSONObject(new String(baos.toByteArray(), StandardCharsets.UTF_8));
            return obj.optBoolean("wasPlaying", false);
        } catch (Throwable ignored) {
            return false;
        } finally {
            if (fis != null) {
                try {
                    fis.close();
                } catch (Throwable ignored) {
                }
            }
        }
    }
}
