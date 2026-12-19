package app.skytunes.nativeapp.player

import android.content.ComponentName
import android.content.Context
import android.os.Bundle
import androidx.core.content.ContextCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionToken
import app.skytunes.nativeapp.data.db.SkyTunesDao
import app.skytunes.nativeapp.data.db.TrackEntity
import app.skytunes.nativeapp.data.prefs.SettingsStore
import app.skytunes.nativeapp.player.SkyTunesMediaService.Companion.toMediaItem
import com.google.common.util.concurrent.ListenableFuture
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

data class PlaybackUiState(
    val currentTrack: TrackEntity? = null,
    val queue: List<TrackEntity> = emptyList(),
    val queueIndex: Int = -1,
    val isPlaying: Boolean = false,
    val isBuffering: Boolean = false,
    val positionMs: Long = 0L,
    val bufferedPositionMs: Long = 0L,
    val durationMs: Long = 0L,
    val shuffleEnabled: Boolean = false,
    val repeatMode: String = "all",
    val abLoopStartMs: Long = -1L,
    val abLoopEndMs: Long = -1L,
    val sleepTimerLabel: String = "Off"
)

/**
 * UI-facing playback controller wrapping Media3 MediaController so all screens share a single source of truth.
 */
class PlaybackController(
    private val context: Context,
    private val dao: SkyTunesDao,
    private val settingsStore: SettingsStore
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var controllerFuture: ListenableFuture<MediaController>? = null
    private var controller: MediaController? = null
    private var queueTracks: MutableList<TrackEntity> = mutableListOf()

    private val _state = MutableStateFlow(PlaybackUiState())
    val state: StateFlow<PlaybackUiState> = _state.asStateFlow()

    fun connect() {
        if (controllerFuture != null) return
        val token = SessionToken(context, ComponentName(context, SkyTunesMediaService::class.java))
        val future = MediaController.Builder(context, token).buildAsync()
        controllerFuture = future
        future.addListener({
            runCatching {
                val ctrl = future.get()
                controller = ctrl
                ctrl.addListener(controllerListener)
                restorePersistedQueueIfEmpty(ctrl)
                startUiPoller()
                syncSnapshot(ctrl)
            }
        }, ContextCompat.getMainExecutor(context))
    }

    private fun restorePersistedQueueIfEmpty(ctrl: MediaController) {
        if (ctrl.mediaItemCount > 0) return
        scope.launch(Dispatchers.IO) {
            val savedItems = dao.getQueueItemsOnce()
            if (savedItems.isEmpty()) return@launch
            val trackMap = dao.getTracksByIds(savedItems.map { it.trackId }).associateBy { it.id }
            val ordered = savedItems.mapNotNull { trackMap[it.trackId] }
            if (ordered.isEmpty()) return@launch
            val settings = settingsStore.current()
            val idx = settings.lastQueueIndex.coerceIn(0, ordered.lastIndex)
            val pos = settings.lastPositionMs.coerceAtLeast(0L)
            scope.launch(Dispatchers.Main.immediate) {
                queueTracks = ordered.toMutableList()
                ctrl.setMediaItems(ordered.map { it.toMediaItem() }, idx, pos)
                ctrl.shuffleModeEnabled = settings.shuffleEnabled
                ctrl.repeatMode = when (settings.repeatMode) {
                    "one" -> Player.REPEAT_MODE_ONE
                    "all" -> Player.REPEAT_MODE_ALL
                    else -> Player.REPEAT_MODE_OFF
                }
                ctrl.prepare()
                syncSnapshot(ctrl)
            }
        }
    }

    private fun startUiPoller() {
        scope.launch {
            while (isActive) {
                controller?.let { syncSnapshot(it) }
                delay(350L)
            }
        }
    }

    private val controllerListener = object : Player.Listener {
        override fun onEvents(player: Player, events: Player.Events) {
            controller?.let { syncSnapshot(it) }
        }
    }

    private fun syncSnapshot(ctrl: MediaController) {
        val idx = ctrl.currentMediaItemIndex
        val currentId = ctrl.currentMediaItem?.mediaId
        val matched = queueTracks.firstOrNull { it.id == currentId }
            ?: queueTracks.getOrNull(idx)
        _state.update { prev ->
            prev.copy(
                currentTrack = matched,
                queue = queueTracks.toList(),
                queueIndex = idx,
                isPlaying = ctrl.isPlaying,
                isBuffering = ctrl.playbackState == Player.STATE_BUFFERING,
                positionMs = ctrl.currentPosition.coerceAtLeast(0L),
                bufferedPositionMs = ctrl.bufferedPosition.coerceAtLeast(0L),
                durationMs = ctrl.duration.coerceAtLeast(matched?.durationMs ?: 0L),
                shuffleEnabled = ctrl.shuffleModeEnabled,
                repeatMode = when (ctrl.repeatMode) {
                    Player.REPEAT_MODE_ONE -> "one"
                    Player.REPEAT_MODE_ALL -> "all"
                    else -> "off"
                }
            )
        }
    }

    fun playTracks(tracks: List<TrackEntity>, startIndex: Int = 0) {
        if (tracks.isEmpty()) return
        val ctrl = controller ?: return
        val safeIdx = startIndex.coerceIn(0, tracks.lastIndex)
        queueTracks = tracks.toMutableList()
        ctrl.setMediaItems(tracks.map { it.toMediaItem() }, safeIdx, 0L)
        ctrl.prepare()
        ctrl.play()
        syncSnapshot(ctrl)
        scope.launch(Dispatchers.IO) {
            dao.replaceQueue(tracks.map { it.id })
        }
    }

    fun playNext(track: TrackEntity) {
        val ctrl = controller ?: return
        if (queueTracks.isEmpty()) {
            playTracks(listOf(track), 0)
            return
        }
        val insertIdx = (ctrl.currentMediaItemIndex + 1).coerceIn(0, queueTracks.size)
        queueTracks.add(insertIdx, track)
        ctrl.addMediaItem(insertIdx, track.toMediaItem())
        syncSnapshot(ctrl)
        scope.launch(Dispatchers.IO) { dao.replaceQueue(queueTracks.map { it.id }) }
    }

    fun addToQueue(track: TrackEntity) {
        val ctrl = controller ?: return
        if (queueTracks.isEmpty()) {
            playTracks(listOf(track), 0)
            return
        }
        queueTracks.add(track)
        ctrl.addMediaItem(track.toMediaItem())
        syncSnapshot(ctrl)
        scope.launch(Dispatchers.IO) { dao.replaceQueue(queueTracks.map { it.id }) }
    }

    fun moveQueueItem(fromIndex: Int, toIndex: Int) {
        val ctrl = controller ?: return
        if (fromIndex !in queueTracks.indices || toIndex !in queueTracks.indices || fromIndex == toIndex) return
        val moved = queueTracks.removeAt(fromIndex)
        queueTracks.add(toIndex, moved)
        ctrl.moveMediaItem(fromIndex, toIndex)
        syncSnapshot(ctrl)
        scope.launch(Dispatchers.IO) { dao.replaceQueue(queueTracks.map { it.id }) }
    }

    fun removeQueueItem(index: Int) {
        val ctrl = controller ?: return
        if (index !in queueTracks.indices) return
        queueTracks.removeAt(index)
        ctrl.removeMediaItem(index)
        syncSnapshot(ctrl)
        scope.launch(Dispatchers.IO) { dao.replaceQueue(queueTracks.map { it.id }) }
    }

    fun jumpToQueueIndex(index: Int) {
        val ctrl = controller ?: return
        if (index !in 0 until ctrl.mediaItemCount) return
        ctrl.seekToDefaultPosition(index)
        ctrl.play()
    }

    fun togglePlayPause() {
        val ctrl = controller ?: return
        if (ctrl.isPlaying) ctrl.pause() else ctrl.play()
    }

    fun next() {
        val ctrl = controller ?: return
        if (ctrl.hasNextMediaItem()) ctrl.seekToNextMediaItem()
    }

    fun previous() {
        val ctrl = controller ?: return
        if (ctrl.currentPosition > 3500L) ctrl.seekTo(0L)
        else if (ctrl.hasPreviousMediaItem()) ctrl.seekToPreviousMediaItem()
        else ctrl.seekTo(0L)
    }

    fun seekTo(positionMs: Long) {
        controller?.seekTo(positionMs.coerceAtLeast(0L))
    }

    fun toggleShuffle() {
        val ctrl = controller ?: return
        ctrl.shuffleModeEnabled = !ctrl.shuffleModeEnabled
        syncSnapshot(ctrl)
    }

    fun cycleRepeat() {
        val ctrl = controller ?: return
        ctrl.repeatMode = when (ctrl.repeatMode) {
            Player.REPEAT_MODE_OFF -> Player.REPEAT_MODE_ALL
            Player.REPEAT_MODE_ALL -> Player.REPEAT_MODE_ONE
            else -> Player.REPEAT_MODE_OFF
        }
        syncSnapshot(ctrl)
    }

    fun setAbLoop(startMs: Long, endMs: Long) {
        val ctrl = controller ?: return
        val bundle = Bundle().apply {
            putLong("startMs", startMs)
            putLong("endMs", endMs)
        }
        ctrl.sendCustomCommand(SessionCommand(SkyTunesMediaService.CUSTOM_SET_AB_LOOP, Bundle.EMPTY), bundle)
        _state.update { it.copy(abLoopStartMs = startMs, abLoopEndMs = endMs) }
    }

    fun setSleepTimer(minutes: Int, endOfTrack: Boolean) {
        val ctrl = controller ?: return
        val bundle = Bundle().apply {
            putInt("minutes", minutes)
            putBoolean("endOfTrack", endOfTrack)
        }
        ctrl.sendCustomCommand(SessionCommand(SkyTunesMediaService.CUSTOM_SET_SLEEP_TIMER, Bundle.EMPTY), bundle)
        val label = when {
            endOfTrack -> "End of track"
            minutes > 0 -> "${minutes} min"
            else -> "Off"
        }
        _state.update { it.copy(sleepTimerLabel = label) }
    }

    fun release() {
        controllerFuture?.let { MediaController.releaseFuture(it) }
        controllerFuture = null
        controller = null
    }
}
