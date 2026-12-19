package app.skytunes.nativeapp.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.widget.RemoteViews
import app.skytunes.android.R
import app.skytunes.nativeapp.MainActivity
import app.skytunes.nativeapp.player.SkyTunesMediaService

/**
 * Native Home-Screen Playback Widget (Artwork + Title + Artist + Progress + Play/Pause/Prev/Next).
 */
class SkyTunesWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        updateAll(
            context = context,
            title = lastTitle,
            artist = lastArtist,
            isPlaying = lastPlaying,
            progressPermille = lastProgressPermille,
            artwork = lastArtwork
        )
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        when (intent.action) {
            ACTION_PLAY_PAUSE -> SkyTunesMediaService.sendWidgetCommand(context, SkyTunesMediaService.CMD_TOGGLE_PLAY)
            ACTION_NEXT -> SkyTunesMediaService.sendWidgetCommand(context, SkyTunesMediaService.CMD_NEXT)
            ACTION_PREV -> SkyTunesMediaService.sendWidgetCommand(context, SkyTunesMediaService.CMD_PREV)
        }
    }

    companion object {
        const val ACTION_PLAY_PAUSE = "app.skytunes.android.WIDGET_PLAY_PAUSE"
        const val ACTION_NEXT = "app.skytunes.android.WIDGET_NEXT"
        const val ACTION_PREV = "app.skytunes.android.WIDGET_PREV"

        @Volatile private var lastTitle: String = "SkyTunes"
        @Volatile private var lastArtist: String = "Ready to play"
        @Volatile private var lastPlaying: Boolean = false
        @Volatile private var lastProgressPermille: Int = 0
        @Volatile private var lastArtwork: Bitmap? = null

        fun updateAll(
            context: Context,
            title: String,
            artist: String,
            isPlaying: Boolean,
            progressPermille: Int,
            artwork: Bitmap?
        ) {
            lastTitle = title
            lastArtist = artist
            lastPlaying = isPlaying
            lastProgressPermille = progressPermille.coerceIn(0, 1000)
            if (artwork != null && !artwork.isRecycled) {
                lastArtwork = artwork
            }

            val mgr = AppWidgetManager.getInstance(context)
            val ids = mgr.getAppWidgetIds(ComponentName(context, SkyTunesWidgetProvider::class.java))
            if (ids.isEmpty()) return

            val views = RemoteViews(context.packageName, R.layout.widget_skytunes).apply {
                setTextViewText(R.id.widget_title, lastTitle)
                setTextViewText(R.id.widget_artist, lastArtist)
                setProgressBar(R.id.widget_progress, 1000, lastProgressPermille, false)
                setImageViewResource(
                    R.id.widget_play_pause,
                    if (lastPlaying) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play
                )
                val bmp = lastArtwork
                if (bmp != null && !bmp.isRecycled) {
                    setImageViewBitmap(R.id.widget_art, bmp)
                }

                val openIntent = Intent(context, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                }
                setOnClickPendingIntent(
                    R.id.widget_root,
                    PendingIntent.getActivity(context, 100, openIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
                )
                setOnClickPendingIntent(R.id.widget_prev, broadcastAction(context, ACTION_PREV, 101))
                setOnClickPendingIntent(R.id.widget_play_pause, broadcastAction(context, ACTION_PLAY_PAUSE, 102))
                setOnClickPendingIntent(R.id.widget_next, broadcastAction(context, ACTION_NEXT, 103))
            }

            for (id in ids) {
                mgr.updateAppWidget(id, views)
            }
        }

        private fun broadcastAction(context: Context, action: String, reqCode: Int): PendingIntent {
            val intent = Intent(context, SkyTunesWidgetProvider::class.java).apply { this.action = action }
            return PendingIntent.getBroadcast(
                context,
                reqCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }
    }
}
