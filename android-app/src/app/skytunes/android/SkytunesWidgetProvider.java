package app.skytunes.android;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.widget.RemoteViews;

import java.lang.reflect.Method;

public class SkytunesWidgetProvider extends AppWidgetProvider {
    private static final String WIDGET_PREFS = "skytunes_widget_cache";

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        SharedPreferences prefs = context.getSharedPreferences(WIDGET_PREFS, Context.MODE_PRIVATE);
        String title = prefs.getString("title", "Skytunes Audio Deck");
        String artist = prefs.getString("artist", "Tap play to resume");
        boolean isPlaying = prefs.getBoolean("isPlaying", false);

        for (int appWidgetId : appWidgetIds) {
            RemoteViews views = buildRemoteViews(context, title, artist, isPlaying);
            appWidgetManager.updateAppWidget(appWidgetId, views);
        }
    }

    public static void updateAllWidgets(Context context, String title, String artist, boolean isPlaying) {
        if (context == null) return;
        try {
            String safeTitle = (title != null && !title.trim().isEmpty()) ? title : "Skytunes Audio Deck";
            String safeArtist = (artist != null && !artist.trim().isEmpty()) ? artist : "Skytunes";
            context.getSharedPreferences(WIDGET_PREFS, Context.MODE_PRIVATE)
                    .edit()
                    .putString("title", safeTitle)
                    .putString("artist", safeArtist)
                    .putBoolean("isPlaying", isPlaying)
                    .apply();

            AppWidgetManager mgr = AppWidgetManager.getInstance(context);
            if (mgr == null) return;
            ComponentName cn = new ComponentName(context, SkytunesWidgetProvider.class);
            int[] ids = mgr.getAppWidgetIds(cn);
            if (ids == null || ids.length == 0) return;

            RemoteViews views = buildRemoteViews(context, safeTitle, safeArtist, isPlaying);
            for (int id : ids) {
                mgr.updateAppWidget(id, views);
            }
        } catch (Throwable ignored) {
        }
    }

    private static RemoteViews buildRemoteViews(Context context, String title, String artist, boolean isPlaying) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.skytunes_widget);
        views.setTextViewText(R.id.widget_title, title);
        views.setTextViewText(R.id.widget_artist, artist);
        views.setImageViewResource(
                R.id.widget_play_pause,
                isPlaying ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play);

        Intent openIntent = new Intent(context, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent openPi = PendingIntent.getActivity(context, 40, openIntent, piFlags);
        views.setOnClickPendingIntent(R.id.widget_root, openPi);

        views.setOnClickPendingIntent(R.id.widget_prev, buildServicePendingIntent(context, PlaybackService.ACTION_PREV, 41));
        views.setOnClickPendingIntent(R.id.widget_play_pause, buildServicePendingIntent(context, PlaybackService.ACTION_TOGGLE_PLAY, 42));
        views.setOnClickPendingIntent(R.id.widget_next, buildServicePendingIntent(context, PlaybackService.ACTION_NEXT, 43));

        return views;
    }

    private static PendingIntent buildServicePendingIntent(Context context, String action, int reqCode) {
        Intent intent = new Intent(context, PlaybackService.class);
        intent.setAction(action);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        if (Build.VERSION.SDK_INT >= 26) {
            try {
                Method m = PendingIntent.class.getMethod(
                        "getForegroundService", Context.class, int.class, Intent.class, int.class);
                return (PendingIntent) m.invoke(null, context, reqCode, intent, flags);
            } catch (Throwable ignored) {
            }
        }
        return PendingIntent.getService(context, reqCode, intent, flags);
    }
}
