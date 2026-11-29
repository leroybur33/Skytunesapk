package app.skytunes.android;

import android.app.Application;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.FileReader;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;

public class SkytunesApp extends Application {
    private static final String PORT_FILE_NAME = "skytunes_server_port.txt";
    private static volatile SkytunesApp instance;

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
    }

    public static SkytunesApp getInstance() {
        return instance;
    }

    public static void startForegroundCompat(Context context, Intent intent) {
        if (context == null || intent == null) return;
        if (Build.VERSION.SDK_INT >= 26) {
            try {
                Method m = Context.class.getMethod("startForegroundService", Intent.class);
                m.invoke(context, intent);
                return;
            } catch (Throwable ignored) {
            }
        }
        try {
            context.startService(intent);
        } catch (Throwable ignored) {
        }
    }

    public static void saveServerPort(Context context, int port) {
        if (context == null || port <= 0) return;
        File f = new File(context.getFilesDir(), PORT_FILE_NAME);
        FileOutputStream fos = null;
        try {
            fos = new FileOutputStream(f, false);
            fos.write(String.valueOf(port).getBytes(StandardCharsets.UTF_8));
            fos.flush();
        } catch (Throwable ignored) {
        } finally {
            if (fos != null) {
                try {
                    fos.close();
                } catch (Throwable ignored) {
                }
            }
        }
    }

    public static int readSavedServerPort(Context context) {
        if (context == null) return SkytunesLocalServer.DEFAULT_PORT;
        File f = new File(context.getFilesDir(), PORT_FILE_NAME);
        if (!f.exists()) return SkytunesLocalServer.DEFAULT_PORT;
        BufferedReader br = null;
        try {
            br = new BufferedReader(new FileReader(f));
            String line = br.readLine();
            if (line != null) {
                int p = Integer.parseInt(line.trim());
                if (p > 0) return p;
            }
        } catch (Throwable ignored) {
        } finally {
            if (br != null) {
                try {
                    br.close();
                } catch (Throwable ignored) {
                }
            }
        }
        return SkytunesLocalServer.DEFAULT_PORT;
    }
}
