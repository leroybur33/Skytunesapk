package app.skytunes.nativeapp.player

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Bundle
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.analytics.AnalyticsListener
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.session.LibraryResult
import androidx.media3.session.MediaLibraryService
import androidx.media3.session.MediaSession
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionResult
import app.skytunes.nativeapp.MainActivity
import app.skytunes.nativeapp.data.db.PlayHistoryEntity
import app.skytunes.nativeapp.data.db.SkyTunesDatabase
import app.skytunes.nativeapp.data.db.StallEventEntity
import app.skytunes.nativeapp.data.db.TrackEntity
import app.skytunes.nativeapp.data.prefs.SettingsStore
import app.skytunes.nativeapp.widget.SkyTunesWidgetProvider
import com.google.common.collect.ImmutableList
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.guava.future
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.io.File

/**
 * Pure Media3 MediaLibraryService foreground service for SkyTunes Native.
 * Handles:
 * - ExoPlayer + SimpleCache single-connection playback (no duplicate Drive streams, no 0:00 fight)
 * - Notification + Lock screen + Bluetooth/headset controls + Android Auto browse tree
 * - Atomic artwork & MediaMetadata swaps on track change (NEVER leaves previous-song art)
 * - Real stall/rebuffer logging to Room stall_events table
 * - WakeMode WAKE_MODE_NETWORK (Power + WifiLock ONLY while playing/buffering)
 * - AudioFocus + AudioBecomingNoisy pause on headphone/Bluetooth unplug
 * - Playback speed (0.5x..2.0x without chipmunk pitch), sleep timer, A-B loop, optional crossfade
 */
@OptIn(UnstableApi::class)
class SkyTunesMediaService : MediaLibraryService() {

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private lateinit var player: ExoPlayer
    private lateinit var mediaLibrarySession: MediaLibrarySession
    private lateinit var db: SkyTunesDatabase
    private lateinit var settingsStore: SettingsStore
    private lateinit var audioFx: AudioFxController

    private var activeStallDbId: Long? = null
    private var activeStallStartMs: Long = 0L
    private var currentTrackId: String = ""
    private var lastPrefetchedTrackId: String = ""
    private var tickerJob: Job? = null
    private var artworkLoadJob: Job? = null

    // Runtime deck controls
    @Volatile private var abLoopStartMs: Long = -1L
    @Volatile private var abLoopEndMs: Long = -1L
    @Volatile private var sleepTimerEndMs: Long = 0L
    @Volatile private var sleepEndOfTrack: Boolean = false
    @Volatile private var crossfadeSec: Int = 0

    override fun onCreate() {
        super.onCreate()
        db = SkyTunesDatabase.getInstance(this)
        settingsStore = SettingsStore(this)
        audioFx = AudioFxController(this)
        activeAudioFx = audioFx

        // Tuned LoadControl: 25s min / 90s max / 2.5s start / 5s after rebuffer (stops mid-song stalls)
        val loadControl = DefaultLoadControl.Builder()
            .setBufferDurationsMs(
                25_000, // minBufferMs
                90_000, // maxBufferMs
                2_500,  // bufferForPlaybackMs
                5_000   // bufferForPlaybackAfterRebufferMs
            )
            .setPrioritizeTimeOverSizeThresholds(true)
            .build()

        val dataSourceFactory = ExoCacheManager.buildDataSourceFactory(this)
        val mediaSourceFactory = DefaultMediaSourceFactory(dataSourceFactory)

        val audioAttrs = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build()

        player = ExoPlayer.Builder(this)
            .setMediaSourceFactory(mediaSourceFactory)
            .setLoadControl(loadControl)
            .setAudioAttributes(audioAttrs, /* handleAudioFocus = */ true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK) // Holds Power+WifiLock ONLY during playback/buffering
            .build()

        player.addListener(playerListener)
        player.addAnalyticsListener(analyticsListener)

        val openAppIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        mediaLibrarySession = MediaLibrarySession.Builder(this, player, LibrarySessionCallback())
            .setSessionActivity(openAppIntent)
            .build()

        observeSettingsAndSync()
        startMonitoringTicker()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            CMD_TOGGLE_PLAY -> if (player.isPlaying) player.pause() else player.play()
            CMD_NEXT -> if (player.hasNextMediaItem()) player.seekToNextMediaItem()
            CMD_PREV -> if (player.hasPreviousMediaItem()) player.seekToPreviousMediaItem() else player.seekTo(0)
        }
        return super.onStartCommand(intent, flags, startId)
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaLibrarySession {
        return mediaLibrarySession
    }

    override fun onDestroy() {
        tickerJob?.cancel()
        artworkLoadJob?.cancel()
        persistPlaybackPositionAsync()
        audioFx.release()
        activeAudioFx = null
        mediaLibrarySession.release()
        player.release()
        serviceScope.cancel()
        super.onDestroy()
    }

    private fun observeSettingsAndSync() {
        serviceScope.launch {
            settingsStore.settingsFlow.collectLatest { settings ->
                crossfadeSec = settings.crossfadeSeconds
                val token = settingsStore.getDecryptedDriveToken()
                ExoCacheManager.updateDriveBearerToken(token)
                // Pitch ALWAYS 1.0f so speed changes (0.5x..2.0x) never sound like chipmunks!
                val targetSpeed = settings.playbackRate.coerceIn(0.5f, 2.0f)
                if (player.playbackParameters.speed != targetSpeed) {
                    player.playbackParameters = PlaybackParameters(targetSpeed, 1.0f)
                }
                if (player.audioSessionId > 0) {
                    audioFx.attachToSession(player.audioSessionId, settings)
                }
            }
        }
    }

    private val playerListener = object : Player.Listener {
        override fun onPlaybackStateChanged(playbackState: Int) {
            val isBuffering = playbackState == Player.STATE_BUFFERING
            ExoCacheManager.setPrefetchPaused(isBuffering)

            if (isBuffering && player.playWhenReady && currentTrackId.isNotBlank()) {
                recordStallStarted()
            } else if (playbackState == Player.STATE_READY) {
                recordStallRecovered()
            }

            if (playbackState == Player.STATE_READY && player.audioSessionId > 0) {
                serviceScope.launch {
                    audioFx.attachToSession(player.audioSessionId, settingsStore.current())
                }
            }
            pushWidgetUpdate()
        }

        override fun onIsPlayingChanged(isPlaying: Boolean) {
            audioFx.setVisualizerEnabled(isPlaying)
            pushWidgetUpdate()
            if (!isPlaying) {
                persistPlaybackPositionAsync()
            }
        }

        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
            if (sleepEndOfTrack && reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO) {
                sleepEndOfTrack = false
                player.pause()
            }
            abLoopStartMs = -1L
            abLoopEndMs = -1L
            lastPrefetchedTrackId = ""
            if (mediaItem != null) {
                handleAtomicTrackChange(mediaItem)
            }
        }

        override fun onAudioSessionIdChanged(audioSessionId: Int) {
            if (audioSessionId > 0) {
                serviceScope.launch {
                    audioFx.attachToSession(audioSessionId, settingsStore.current())
                }
            }
        }
    }

    private val analyticsListener = object : AnalyticsListener {
        override fun onAudioUnderrun(
            eventTime: AnalyticsListener.EventTime,
            bufferSize: Int,
            bufferSizeMs: Long,
            elapsedSinceLastFeedMs: Long
        ) {
            serviceScope.launch(Dispatchers.IO) {
                db.dao().insertStallEvent(
                    StallEventEntity(
                        trackId = currentTrackId,
                        trackTitle = player.currentMediaItem?.mediaMetadata?.title?.toString() ?: "Track",
                        positionMs = player.currentPosition.coerceAtLeast(0L),
                        networkType = detectNetworkType(),
                        bufferedAheadMs = (player.bufferedPosition - player.currentPosition).coerceAtLeast(0L),
                        recoveryDurationMs = elapsedSinceLastFeedMs,
                        detail = "AudioTrack underrun (bufferSizeMs=$bufferSizeMs)"
                    )
                )
            }
        }
    }

    /**
     * ATOMIC Track Change:
     * 1. Immediately swaps MediaMetadata & widget artwork to deterministic placeholder so previous song's art NEVER lingers.
     * 2. Asynchronously loads 256x256 Coil thumbnail bytes and replaces metadata + widget ONLY if still on same trackId.
     * 3. Records play count & play history in Room.
     */
    private fun handleAtomicTrackChange(item: MediaItem) {
        val trackId = item.mediaId
        currentTrackId = trackId
        val title = item.mediaMetadata.title?.toString() ?: "SkyTunes"
        val artist = item.mediaMetadata.artist?.toString() ?: "Unknown Artist"
        val album = item.mediaMetadata.albumTitle?.toString() ?: "SkyTunes"
        val artUrl = item.mediaMetadata.extras?.getString("artwork_url").orEmpty()

        // Step 1: Immediate atomic placeholder bitmap so stale previous-song artwork is impossible!
        val instantBmp = ArtworkBitmapHelper.createGradientBitmap(title, artist, 256)
        val instantBytes = ArtworkBitmapHelper.bitmapToJpegBytes(instantBmp, 80)
        val idx = player.currentMediaItemIndex
        if (idx in 0 until player.mediaItemCount) {
            val atomicMeta = item.mediaMetadata.buildUpon()
                .setArtworkData(instantBytes, MediaMetadata.PICTURE_TYPE_FRONT_COVER)
                .build()
            player.replaceMediaItem(idx, item.buildUpon().setMediaMetadata(atomicMeta).build())
        }
        SkyTunesWidgetProvider.updateAll(this, title, artist, player.isPlaying, 0, instantBmp)

        // Step 2: Load real 256x256 artwork via Coil cache and atomically swap if still same track
        artworkLoadJob?.cancel()
        artworkLoadJob = serviceScope.launch {
            val (bmp, jpegBytes) = ArtworkBitmapHelper.loadNotificationArtworkBytes(
                context = this@SkyTunesMediaService,
                artworkUrl = artUrl,
                title = title,
                artist = artist,
                sizePx = 256
            )
            if (currentTrackId != trackId) return@launch
            val curIdx = player.currentMediaItemIndex
            val curItem = player.currentMediaItem
            if (curItem != null && curItem.mediaId == trackId && curIdx in 0 until player.mediaItemCount) {
                val updatedMeta = curItem.mediaMetadata.buildUpon()
                    .setArtworkData(jpegBytes, MediaMetadata.PICTURE_TYPE_FRONT_COVER)
                    .build()
                player.replaceMediaItem(curIdx, curItem.buildUpon().setMediaMetadata(updatedMeta).build())
            }
            val dur = player.duration.coerceAtLeast(1L)
            val permille = ((player.currentPosition * 1000L) / dur).toInt().coerceIn(0, 1000)
            SkyTunesWidgetProvider.updateAll(this@SkyTunesMediaService, title, artist, player.isPlaying, permille, bmp)
        }

        // Step 3: Record play stats & history off UI thread
        serviceScope.launch(Dispatchers.IO) {
            val now = System.currentTimeMillis()
            db.dao().recordTrackPlay(trackId, 0L, now)
            db.dao().insertHistory(
                PlayHistoryEntity(
                    trackId = trackId,
                    title = title,
                    artist = artist,
                    album = album,
                    artworkUrl = artUrl,
                    durationListenedMs = 0L,
                    playedAtMs = now
                )
            )
        }
        persistPlaybackPositionAsync()
    }

    private fun startMonitoringTicker() {
        tickerJob?.cancel()
        tickerJob = serviceScope.launch {
            var tickCounter = 0
            while (isActive) {
                delay(500L)
                tickCounter++
                val pos = player.currentPosition.coerceAtLeast(0L)
                val dur = player.duration.coerceAtLeast(0L)

                // A-B Loop enforcement
                if (abLoopStartMs >= 0L && abLoopEndMs > abLoopStartMs + 500L && pos >= abLoopEndMs) {
                    player.seekTo(abLoopStartMs)
                }

                // Sleep timer enforcement
                if (sleepTimerEndMs > 0L && System.currentTimeMillis() >= sleepTimerEndMs) {
                    sleepTimerEndMs = 0L
                    player.pause()
                }

                // Optional smooth crossfade volume ramp (0 = pure gapless ExoPlayer transition)
                if (crossfadeSec > 0 && dur > (crossfadeSec * 1000L + 2000L) && player.isPlaying) {
                    val rem = dur - pos
                    val cfMs = crossfadeSec * 1000L
                    val fadeOutVol = if (rem in 1..cfMs) (rem.toFloat() / cfMs).coerceIn(0.15f, 1.0f) else 1.0f
                    player.volume = fadeOutVol
                } else if (player.volume != 1.0f) {
                    player.volume = 1.0f
                }

                // Strictly bounded single next-track prefetch ONLY once current track is safely buffered
                if (player.isPlaying && player.playbackState == Player.STATE_READY) {
                    val bufferedAhead = (player.bufferedPosition - pos).coerceAtLeast(0L)
                    val progressRatio = if (dur > 0) pos.toFloat() / dur else 0f
                    val safelyBuffered = bufferedAhead >= 25_000L || progressRatio >= 0.72f
                    if (safelyBuffered && player.hasNextMediaItem()) {
                        val nextIdx = player.nextMediaItemIndex
                        if (nextIdx in 0 until player.mediaItemCount) {
                            val nextItem = player.getMediaItemAt(nextIdx)
                            if (nextItem.mediaId != lastPrefetchedTrackId) {
                                lastPrefetchedTrackId = nextItem.mediaId
                                val uriStr = nextItem.localConfiguration?.uri?.toString().orEmpty()
                                ExoCacheManager.prefetchSingleNextTrack(this@SkyTunesMediaService, uriStr)
                            }
                        }
                    }
                }

                // Every 2 seconds while playing: update widget progress & persist position + listen time
                if (tickCounter % 4 == 0 && player.isPlaying) {
                    pushWidgetUpdate()
                    persistPlaybackPositionAsync()
                    if (currentTrackId.isNotBlank()) {
                        val tid = currentTrackId
                        serviceScope.launch(Dispatchers.IO) {
                            db.dao().addListenTime(tid, 2000L)
                        }
                    }
                }
            }
        }
    }

    private fun recordStallStarted() {
        if (activeStallDbId != null) return
        activeStallStartMs = System.currentTimeMillis()
        val tid = currentTrackId
        val title = player.currentMediaItem?.mediaMetadata?.title?.toString() ?: "Track"
        val pos = player.currentPosition.coerceAtLeast(0L)
        val bufAhead = (player.bufferedPosition - pos).coerceAtLeast(0L)
        val net = detectNetworkType()
        serviceScope.launch(Dispatchers.IO) {
            activeStallDbId = db.dao().insertStallEvent(
                StallEventEntity(
                    timestampMs = activeStallStartMs,
                    trackId = tid,
                    trackTitle = title,
                    positionMs = pos,
                    networkType = net,
                    bufferedAheadMs = bufAhead,
                    detail = "ExoPlayer STATE_BUFFERING mid-playback"
                )
            )
        }
    }

    private fun recordStallRecovered() {
        val stallId = activeStallDbId ?: return
        val recoveryMs = (System.currentTimeMillis() - activeStallStartMs).coerceAtLeast(0L)
        activeStallDbId = null
        serviceScope.launch(Dispatchers.IO) {
            db.dao().updateStallRecovery(stallId, recoveryMs, "Recovered in ${recoveryMs}ms (${detectNetworkType()})")
        }
    }

    private fun detectNetworkType(): String {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return "unknown"
        val caps = cm.getNetworkCapabilities(cm.activeNetwork) ?: return "offline"
        return when {
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "Wi-Fi"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "Mobile Data"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "Ethernet"
            else -> "Other"
        }
    }

    private fun pushWidgetUpdate() {
        val item = player.currentMediaItem
        val title = item?.mediaMetadata?.title?.toString() ?: "SkyTunes"
        val artist = item?.mediaMetadata?.artist?.toString() ?: "Ready to play"
        val dur = player.duration.coerceAtLeast(1L)
        val permille = ((player.currentPosition * 1000L) / dur).toInt().coerceIn(0, 1000)
        SkyTunesWidgetProvider.updateAll(this, title, artist, player.isPlaying, permille, null)
    }

    private fun persistPlaybackPositionAsync() {
        val idx = player.currentMediaItemIndex.coerceAtLeast(0)
        val pos = player.currentPosition.coerceAtLeast(0L)
        val shuf = player.shuffleModeEnabled
        val rep = when (player.repeatMode) {
            Player.REPEAT_MODE_ONE -> "one"
            Player.REPEAT_MODE_ALL -> "all"
            else -> "off"
        }
        serviceScope.launch(Dispatchers.IO) {
            settingsStore.update { s ->
                s.copy(
                    lastQueueIndex = idx,
                    lastPositionMs = pos,
                    shuffleEnabled = shuf,
                    repeatMode = rep
                )
            }
        }
    }

    private inner class LibrarySessionCallback : MediaLibrarySession.Callback {
        override fun onConnect(
            session: MediaSession,
            controller: MediaSession.ControllerInfo
        ): MediaSession.ConnectionResult {
            val sessionCommands = MediaSession.ConnectionResult.DEFAULT_SESSION_AND_LIBRARY_COMMANDS.buildUpon()
                .add(SessionCommand(CUSTOM_SET_AB_LOOP, Bundle.EMPTY))
                .add(SessionCommand(CUSTOM_SET_SLEEP_TIMER, Bundle.EMPTY))
                .build()
            return MediaSession.ConnectionResult.AcceptedResultBuilder(session)
                .setAvailableSessionCommands(sessionCommands)
                .build()
        }

        override fun onCustomCommand(
            session: MediaSession,
            controller: MediaSession.ControllerInfo,
            customCommand: SessionCommand,
            args: Bundle
        ): ListenableFuture<SessionResult> {
            when (customCommand.customAction) {
                CUSTOM_SET_AB_LOOP -> {
                    abLoopStartMs = args.getLong("startMs", -1L)
                    abLoopEndMs = args.getLong("endMs", -1L)
                }
                CUSTOM_SET_SLEEP_TIMER -> {
                    sleepEndOfTrack = args.getBoolean("endOfTrack", false)
                    val minutes = args.getInt("minutes", 0)
                    sleepTimerEndMs = if (!sleepEndOfTrack && minutes > 0) {
                        System.currentTimeMillis() + minutes * 60_000L
                    } else 0L
                }
            }
            return Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
        }

        // --- Android Auto & MediaBrowser Browse Tree ---
        override fun onGetLibraryRoot(
            session: MediaLibrarySession,
            browser: MediaSession.ControllerInfo,
            params: LibraryParams?
        ): ListenableFuture<LibraryResult<MediaItem>> {
            val root = MediaItem.Builder()
                .setMediaId(ROOT_ID)
                .setMediaMetadata(
                    MediaMetadata.Builder()
                        .setTitle("SkyTunes")
                        .setIsBrowsable(true)
                        .setIsPlayable(false)
                        .build()
                ).build()
            return Futures.immediateFuture(LibraryResult.ofItem(root, params))
        }

        override fun onGetChildren(
            session: MediaLibrarySession,
            browser: MediaSession.ControllerInfo,
            parentId: String,
            page: Int,
            pageSize: Int,
            params: LibraryParams?
        ): ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> {
            return serviceScope.future(Dispatchers.IO) {
                val items: List<MediaItem> = when (parentId) {
                    ROOT_ID -> listOf(
                        browsableNode(NODE_SONGS, "All Songs"),
                        browsableNode(NODE_FAVORITES, "Favorites"),
                        browsableNode(NODE_DOWNLOADS, "Offline Downloads"),
                        browsableNode(NODE_PLAYLISTS, "Playlists")
                    )
                    NODE_SONGS -> db.dao().getAllTracksOnce().take(100).map { it.toMediaItem() }
                    NODE_FAVORITES -> db.dao().getAllTracksOnce().filter { it.isFavorite }.map { it.toMediaItem() }
                    NODE_DOWNLOADS -> db.dao().getAllTracksOnce().filter { !it.offlinePath.isNullOrBlank() }.map { it.toMediaItem() }
                    NODE_PLAYLISTS -> db.dao().getPlaylistsOnce().map { browsableNode("pl:${it.id}", it.name) }
                    else -> if (parentId.startsWith("pl:")) {
                        val pid = parentId.removePrefix("pl:")
                        val refs = db.dao().getPlaylistRefsOnce(pid)
                        val trackMap = db.dao().getTracksByIds(refs.map { it.trackId }).associateBy { it.id }
                        refs.mapNotNull { trackMap[it.trackId]?.toMediaItem() }
                    } else emptyList()
                }
                LibraryResult.ofItemList(ImmutableList.copyOf(items), params)
            }
        }
    }

    private fun browsableNode(id: String, title: String): MediaItem =
        MediaItem.Builder()
            .setMediaId(id)
            .setMediaMetadata(
                MediaMetadata.Builder()
                    .setTitle(title)
                    .setIsBrowsable(true)
                    .setIsPlayable(false)
                    .build()
            ).build()

    companion object {
        const val ROOT_ID = "skytunes_root"
        const val NODE_SONGS = "skytunes_songs"
        const val NODE_FAVORITES = "skytunes_favorites"
        const val NODE_DOWNLOADS = "skytunes_downloads"
        const val NODE_PLAYLISTS = "skytunes_playlists"

        const val CMD_TOGGLE_PLAY = "app.skytunes.android.SERVICE_TOGGLE_PLAY"
        const val CMD_NEXT = "app.skytunes.android.SERVICE_NEXT"
        const val CMD_PREV = "app.skytunes.android.SERVICE_PREV"

        const val CUSTOM_SET_AB_LOOP = "app.skytunes.android.SET_AB_LOOP"
        const val CUSTOM_SET_SLEEP_TIMER = "app.skytunes.android.SET_SLEEP_TIMER"

        @Volatile
        var activeAudioFx: AudioFxController? = null

        fun sendWidgetCommand(context: Context, action: String) {
            val intent = Intent(context, SkyTunesMediaService::class.java).apply { this.action = action }
            runCatching { context.startService(intent) }
        }

        fun TrackEntity.toMediaItem(): MediaItem {
            // Prefer true offline file when present (works 100% in airplane mode!)
            val offlineExists = !offlinePath.isNullOrBlank() && File(offlinePath).exists()
            val playableUri = when {
                offlineExists -> Uri.fromFile(File(offlinePath!!))
                localUri.isNotBlank() -> Uri.parse(localUri)
                else -> Uri.parse(streamUrl)
            }
            val extras = Bundle().apply {
                putString("artwork_url", artworkUrl)
                putString("source_type", sourceType)
                putBoolean("is_offline", offlineExists)
            }
            return MediaItem.Builder()
                .setMediaId(id)
                .setUri(playableUri)
                .setMediaMetadata(
                    MediaMetadata.Builder()
                        .setTitle(title)
                        .setArtist(artist)
                        .setAlbumTitle(album)
                        .setExtras(extras)
                        .setIsBrowsable(false)
                        .setIsPlayable(true)
                        .build()
                )
                .build()
        }
    }
}
