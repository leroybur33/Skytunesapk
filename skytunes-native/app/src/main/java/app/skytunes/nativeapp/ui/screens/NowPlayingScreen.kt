package app.skytunes.nativeapp.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.FavoriteBorder
import app.skytunes.nativeapp.ui.components.SkyIcons
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.skytunes.nativeapp.data.prefs.EqPresets
import app.skytunes.nativeapp.data.prefs.VisualizerStyle
import app.skytunes.nativeapp.ui.SkyTunesViewModel
import app.skytunes.nativeapp.ui.components.TrackArtwork
import app.skytunes.nativeapp.ui.components.VisualizerCanvas
import app.skytunes.nativeapp.ui.formatTimeMs

private enum class DeckPanel { NONE, QUEUE, LYRICS, AUDIOFX, VISUALIZER, TOOLS }

@Composable
fun NowPlayingScreen(
    viewModel: SkyTunesViewModel,
    onMinimize: () -> Unit,
    onRequestMicPermission: () -> Unit
) {
    val playbackState by viewModel.playbackState.collectAsState()
    val settings by viewModel.settings.collectAsState()
    val caps by viewModel.audioCapabilities.collectAsState()
    val fftBars by viewModel.fftBars.collectAsState()
    val track = playbackState.currentTrack ?: return
    val bookmarks by viewModel.observeBookmarks(track.id).collectAsState(initial = emptyList())

    var activePanel by remember { mutableStateOf(DeckPanel.NONE) }
    var showSaveQueueDialog by remember { mutableStateOf(false) }
    var isScrubbing by remember { mutableStateOf(false) }
    var scrubMs by remember { mutableFloatStateOf(0f) }

    val duration = playbackState.durationMs.coerceAtLeast(1L)
    val displayPos = if (isScrubbing) scrubMs.toLong() else playbackState.positionMs

    Surface(
        modifier = Modifier
            .fillMaxSize()
            .pointerInput(Unit) {
                var totalY = 0f
                detectVerticalDragGestures(
                    onDragEnd = {
                        if (totalY > 140f) onMinimize()
                        totalY = 0f
                    },
                    onVerticalDrag = { _, dragAmount -> totalY += dragAmount }
                )
            },
        color = MaterialTheme.colorScheme.background
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .padding(horizontal = 20.dp, vertical = 10.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            // Top bar
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                IconButton(onClick = onMinimize) {
                    Icon(Icons.Filled.KeyboardArrowDown, contentDescription = "Minimize", modifier = Modifier.size(30.dp))
                }
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("NOW PLAYING", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
                    val realSpecs = remember(track) {
                        buildList {
                            if (track.codec.isNotBlank()) add(track.codec)
                            if (track.bitrateKbps > 0) add("${track.bitrateKbps} kbps")
                            if (track.sampleRateHz > 0) add("${"%.1f".format(track.sampleRateHz / 1000.0)} kHz")
                            if (!track.offlinePath.isNullOrBlank()) add("Offline")
                            else if (track.sourceType.startsWith("drive")) add("Drive")
                        }.joinToString(" · ")
                    }
                    if (realSpecs.isNotBlank()) {
                        Text(realSpecs, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                IconButton(onClick = { viewModel.toggleFavorite(track) }) {
                    Icon(
                        imageVector = if (track.isFavorite) Icons.Filled.Favorite else Icons.Outlined.FavoriteBorder,
                        contentDescription = "Favorite",
                        tint = if (track.isFavorite) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }

            if (activePanel == DeckPanel.NONE) {
                Spacer(Modifier.height(10.dp))
                // Artwork with horizontal swipe for next/prev
                Box(
                    modifier = Modifier.pointerInput(track.id) {
                        var dragX = 0f
                        detectHorizontalDragGestures(
                            onDragEnd = {
                                if (dragX < -100f) viewModel.playback.next()
                                else if (dragX > 100f) viewModel.playback.previous()
                                dragX = 0f
                            },
                            onHorizontalDrag = { _, amt -> dragX += amt }
                        )
                    }
                ) {
                    TrackArtwork(
                        artworkUrl = track.artworkUrl,
                        title = track.title,
                        artist = track.artist,
                        sizeDp = 250.dp,
                        decodeSizePx = 600,
                        cornerRadiusDp = 20.dp
                    )
                }

                Spacer(Modifier.height(16.dp))
                Text(
                    text = track.title,
                    style = MaterialTheme.typography.headlineSmall,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    textAlign = TextAlign.Center
                )
                Text(
                    text = "${track.artist} · ${track.album}",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    textAlign = TextAlign.Center
                )

                // 5-Star Rating bar
                Row(horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                    for (star in 1..5) {
                        IconButton(onClick = { viewModel.setRating(track.id, star) }, modifier = Modifier.size(30.dp)) {
                            Icon(
                                imageVector = if (star <= track.rating) Icons.Filled.Star else SkyIcons.StarOutline,
                                contentDescription = "$star stars",
                                tint = if (star <= track.rating) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.size(18.dp)
                            )
                        }
                    }
                }

                Spacer(Modifier.weight(1f))

                // Scrubber + accurate timestamps
                Slider(
                    value = displayPos.toFloat().coerceIn(0f, duration.toFloat()),
                    onValueChange = {
                        isScrubbing = true
                        scrubMs = it
                    },
                    onValueChangeFinished = {
                        isScrubbing = false
                        viewModel.playback.seekTo(scrubMs.toLong())
                    },
                    valueRange = 0f..duration.toFloat(),
                    modifier = Modifier.fillMaxWidth()
                )
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(formatTimeMs(displayPos), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Text(
                        text = if (playbackState.isBuffering) "Buffering…" else "${"%.2f".format(settings.playbackRate)}x",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.primary
                    )
                    Text(formatTimeMs(duration), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }

                Spacer(Modifier.height(10.dp))

                // Transport controls
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceEvenly,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    IconButton(onClick = { viewModel.playback.toggleShuffle() }) {
                        Icon(
                            SkyIcons.Shuffle,
                            contentDescription = "Shuffle",
                            tint = if (playbackState.shuffleEnabled) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    IconButton(onClick = { viewModel.playback.previous() }) {
                        Icon(SkyIcons.SkipPrevious, contentDescription = "Previous", modifier = Modifier.size(34.dp))
                    }
                    IconButton(
                        onClick = { viewModel.playback.togglePlayPause() },
                        modifier = Modifier
                            .size(64.dp)
                            .clip(CircleShape)
                            .background(MaterialTheme.colorScheme.primary)
                    ) {
                        Icon(
                            imageVector = if (playbackState.isPlaying) SkyIcons.Pause else Icons.Filled.PlayArrow,
                            contentDescription = "Play/Pause",
                            tint = MaterialTheme.colorScheme.onPrimary,
                            modifier = Modifier.size(34.dp)
                        )
                    }
                    IconButton(onClick = { viewModel.playback.next() }) {
                        Icon(SkyIcons.SkipNext, contentDescription = "Next", modifier = Modifier.size(34.dp))
                    }
                    IconButton(onClick = { viewModel.playback.cycleRepeat() }) {
                        Icon(
                            imageVector = if (playbackState.repeatMode == "one") SkyIcons.RepeatOne else SkyIcons.Repeat,
                            contentDescription = "Repeat",
                            tint = if (playbackState.repeatMode != "off") MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            } else {
                // Sub-panel container
                Box(modifier = Modifier.weight(1f).fillMaxWidth().padding(vertical = 8.dp)) {
                    when (activePanel) {
                        DeckPanel.QUEUE -> QueuePanel(
                            viewModel = viewModel,
                            onSaveAsPlaylist = { showSaveQueueDialog = true }
                        )
                        DeckPanel.LYRICS -> LyricsPanel(
                            trackId = track.id,
                            initialLyrics = track.lyricsText,
                            onSave = { viewModel.saveLyrics(track.id, it) }
                        )
                        DeckPanel.AUDIOFX -> AudioFxPanel(viewModel = viewModel)
                        DeckPanel.VISUALIZER -> VisualizerPanel(
                            style = settings.visualizerStyle,
                            fftBars = fftBars,
                            isPlaying = playbackState.isPlaying,
                            isRealFft = caps.isRealFftActive,
                            statusLabel = caps.visualizerStatusLabel,
                            onSelectStyle = { viewModel.setVisualizerStyle(it) },
                            onRequestMic = onRequestMicPermission
                        )
                        DeckPanel.TOOLS -> DeckToolsPanel(
                            viewModel = viewModel,
                            trackId = track.id,
                            positionMs = playbackState.positionMs,
                            abStart = playbackState.abLoopStartMs,
                            abEnd = playbackState.abLoopEndMs,
                            sleepLabel = playbackState.sleepTimerLabel,
                            speed = settings.playbackRate,
                            bookmarks = bookmarks
                        )
                        DeckPanel.NONE -> Unit
                    }
                }
            }

            Spacer(Modifier.height(10.dp))

            // Bottom Deck Action Strip
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceEvenly
            ) {
                DeckTabIcon(SkyIcons.QueueMusic, "Queue", activePanel == DeckPanel.QUEUE) {
                    activePanel = if (activePanel == DeckPanel.QUEUE) DeckPanel.NONE else DeckPanel.QUEUE
                }
                DeckTabIcon(SkyIcons.Lyrics, "Lyrics", activePanel == DeckPanel.LYRICS) {
                    activePanel = if (activePanel == DeckPanel.LYRICS) DeckPanel.NONE else DeckPanel.LYRICS
                }
                DeckTabIcon(SkyIcons.Equalizer, "EQ/FX", activePanel == DeckPanel.AUDIOFX) {
                    activePanel = if (activePanel == DeckPanel.AUDIOFX) DeckPanel.NONE else DeckPanel.AUDIOFX
                }
                DeckTabIcon(SkyIcons.GraphicEq, "Visual", activePanel == DeckPanel.VISUALIZER) {
                    activePanel = if (activePanel == DeckPanel.VISUALIZER) DeckPanel.NONE else DeckPanel.VISUALIZER
                }
                DeckTabIcon(SkyIcons.Timer, "Tools", activePanel == DeckPanel.TOOLS) {
                    activePanel = if (activePanel == DeckPanel.TOOLS) DeckPanel.NONE else DeckPanel.TOOLS
                }
            }
        }
    }

    if (showSaveQueueDialog) {
        CreateNameDialog(
            title = "Save Queue as Playlist",
            placeholder = "Playlist name",
            onDismiss = { showSaveQueueDialog = false },
            onConfirm = { name ->
                viewModel.saveQueueAsPlaylist(name)
                showSaveQueueDialog = false
            }
        )
    }
}

@Composable
private fun DeckTabIcon(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    label: String,
    selected: Boolean,
    onClick: () -> Unit
) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        IconButton(onClick = onClick) {
            Icon(
                imageVector = icon,
                contentDescription = label,
                tint = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            color = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
}

@Composable
private fun QueuePanel(viewModel: SkyTunesViewModel, onSaveAsPlaylist: () -> Unit) {
    val state by viewModel.playbackState.collectAsState()
    Column(modifier = Modifier.fillMaxSize()) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text("Up Next (${state.queue.size})", style = MaterialTheme.typography.titleMedium)
            TextButton(onClick = onSaveAsPlaylist) { Text("Save as Playlist") }
        }
        LazyColumn(modifier = Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            itemsIndexed(state.queue, key = { idx, item -> "${item.id}_$idx" }) { idx, item ->
                Card(
                    colors = CardDefaults.cardColors(
                        containerColor = if (idx == state.queueIndex) MaterialTheme.colorScheme.primaryContainer
                        else MaterialTheme.colorScheme.surface
                    )
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 10.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(item.title, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(item.artist, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
                        }
                        IconButton(onClick = { viewModel.playback.jumpToQueueIndex(idx) }, modifier = Modifier.size(30.dp)) {
                            Icon(Icons.Filled.PlayArrow, contentDescription = "Play")
                        }
                        IconButton(onClick = { if (idx > 0) viewModel.playback.moveQueueItem(idx, idx - 1) }, modifier = Modifier.size(30.dp)) {
                            Icon(SkyIcons.ArrowUp, contentDescription = "Move up", modifier = Modifier.size(16.dp))
                        }
                        IconButton(onClick = { if (idx < state.queue.lastIndex) viewModel.playback.moveQueueItem(idx, idx + 1) }, modifier = Modifier.size(30.dp)) {
                            Icon(SkyIcons.ArrowDown, contentDescription = "Move down", modifier = Modifier.size(16.dp))
                        }
                        IconButton(onClick = { viewModel.playback.removeQueueItem(idx) }, modifier = Modifier.size(30.dp)) {
                            Icon(Icons.Filled.Close, contentDescription = "Remove", modifier = Modifier.size(16.dp))
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun LyricsPanel(trackId: String, initialLyrics: String, onSave: (String) -> Unit) {
    var lyrics by remember(trackId) { mutableStateOf(initialLyrics) }
    Column(modifier = Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Text("Lyrics", style = MaterialTheme.typography.titleMedium)
            Button(onClick = { onSave(lyrics) }) { Text("Save Lyrics") }
        }
        OutlinedTextField(
            value = lyrics,
            onValueChange = { lyrics = it },
            placeholder = { Text("Paste or edit lyrics here (indexed for instant offline search)…") },
            modifier = Modifier.fillMaxWidth().weight(1f)
        )
    }
}

@Composable
private fun AudioFxPanel(viewModel: SkyTunesViewModel) {
    val settings by viewModel.settings.collectAsState()
    val caps by viewModel.audioCapabilities.collectAsState()

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        Text("Android AudioFX (${caps.outputRouteLabel})", style = MaterialTheme.typography.titleMedium)
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Text("Hardware Equalizer (${caps.eqBandCount} device bands)")
            Switch(checked = settings.eqEnabled, onCheckedChange = { on -> viewModel.updateSettings { it.copy(eqEnabled = on) } })
        }
        LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            items(EqPresets.DEFAULTS) { preset ->
                FilterChip(
                    selected = settings.activeEqPresetId == preset.id,
                    onClick = { viewModel.selectEqPreset(preset.id) },
                    label = { Text(preset.name) }
                )
            }
        }
        EqPresets.BAND_LABELS.forEachIndexed { idx, hz ->
            val gain = settings.eqGainsDb.getOrElse(idx) { 0f }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(hz, style = MaterialTheme.typography.labelSmall, modifier = Modifier.width(34.dp))
                Slider(
                    value = gain,
                    onValueChange = { viewModel.updateEqBand(idx, it) },
                    valueRange = -12f..12f,
                    modifier = Modifier.weight(1f)
                )
                Text("${"%+.0f".format(gain)}dB", style = MaterialTheme.typography.labelSmall, modifier = Modifier.width(42.dp))
            }
        }
        Text("Bass Boost: ${settings.bassBoostStrength / 10}%", style = MaterialTheme.typography.labelMedium)
        Slider(
            value = settings.bassBoostStrength.toFloat(),
            onValueChange = { v -> viewModel.updateSettings { it.copy(bassBoostStrength = v.toInt()) } },
            valueRange = 0f..1000f
        )
        Text("Virtualizer / Stereo Widening: ${settings.virtualizerStrength / 10}%", style = MaterialTheme.typography.labelMedium)
        Slider(
            value = settings.virtualizerStrength.toFloat(),
            onValueChange = { v -> viewModel.updateSettings { it.copy(virtualizerStrength = v.toInt()) } },
            valueRange = 0f..1000f
        )
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Column(modifier = Modifier.weight(1f)) {
                Text("Volume Normalization (OFF by default)", style = MaterialTheme.typography.titleSmall)
                Text(
                    "Uses Android LoudnessEnhancer (+${"%.1f".format(settings.loudnessGainMb / 100f)} dB). Leave OFF if you hear crackling.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            Switch(
                checked = settings.normalizationEnabled,
                onCheckedChange = { on -> viewModel.updateSettings { it.copy(normalizationEnabled = on) } }
            )
        }
    }
}

@Composable
private fun VisualizerPanel(
    style: VisualizerStyle,
    fftBars: List<Float>,
    isPlaying: Boolean,
    isRealFft: Boolean,
    statusLabel: String,
    onSelectStyle: (VisualizerStyle) -> Unit,
    onRequestMic: () -> Unit
) {
    Column(
        modifier = Modifier.fillMaxSize(),
        verticalArrangement = Arrangement.spacedBy(12.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            VisualizerStyle.entries.forEach { st ->
                FilterChip(selected = style == st, onClick = { onSelectStyle(st) }, label = { Text(st.label) })
            }
        }
        Card(
            modifier = Modifier.fillMaxWidth().height(180.dp),
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)
        ) {
            VisualizerCanvas(
                style = style,
                fftBars = fftBars,
                isPlaying = isPlaying,
                isRealFft = isRealFft,
                accentColor = MaterialTheme.colorScheme.primary,
                modifier = Modifier.fillMaxSize().padding(16.dp)
            )
        }
        Text(
            text = statusLabel,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center
        )
        if (!isRealFft) {
            OutlinedButton(onClick = onRequestMic) { Text("Grant Permission for Live Audio FFT") }
        }
    }
}

@Composable
private fun DeckToolsPanel(
    viewModel: SkyTunesViewModel,
    trackId: String,
    positionMs: Long,
    abStart: Long,
    abEnd: Long,
    sleepLabel: String,
    speed: Float,
    bookmarks: List<app.skytunes.nativeapp.data.db.TrackBookmarkEntity>
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text("Playback Speed (${"%.2f".format(speed)}x, pitch-preserved)", style = MaterialTheme.typography.titleSmall)
        Slider(
            value = speed,
            onValueChange = { v -> viewModel.updateSettings { it.copy(playbackRate = v) } },
            valueRange = 0.5f..2.0f
        )

        Text("Sleep Timer: $sleepLabel", style = MaterialTheme.typography.titleSmall)
        LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            item { OutlinedButton(onClick = { viewModel.playback.setSleepTimer(0, false) }) { Text("Off") } }
            item { OutlinedButton(onClick = { viewModel.playback.setSleepTimer(0, true) }) { Text("End of Track") } }
            items(listOf(10, 15, 30, 45, 60)) { min ->
                OutlinedButton(onClick = { viewModel.playback.setSleepTimer(min, false) }) { Text("${min}m") }
            }
        }

        Text("A-B Loop", style = MaterialTheme.typography.titleSmall)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(onClick = { viewModel.playback.setAbLoop(positionMs, abEnd) }) {
                Text(if (abStart >= 0) "A: ${formatTimeMs(abStart)}" else "Set A")
            }
            OutlinedButton(onClick = { viewModel.playback.setAbLoop(abStart.coerceAtLeast(0L), positionMs) }) {
                Text(if (abEnd > 0) "B: ${formatTimeMs(abEnd)}" else "Set B")
            }
            TextButton(onClick = { viewModel.playback.setAbLoop(-1L, -1L) }) { Text("Clear") }
        }

        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Text("Track Bookmarks (${bookmarks.size})", style = MaterialTheme.typography.titleSmall)
            OutlinedButton(onClick = { viewModel.addBookmark(trackId, positionMs, "") }) {
                Icon(SkyIcons.BookmarkAdd, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(4.dp))
                Text("Add @ ${formatTimeMs(positionMs)}")
            }
        }
        bookmarks.forEach { bm ->
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = { viewModel.playback.seekTo(bm.positionMs) }, modifier = Modifier.weight(1f)) {
                    Text("${bm.label} (${formatTimeMs(bm.positionMs)})", fontWeight = FontWeight.Medium)
                }
                IconButton(onClick = { viewModel.deleteBookmark(bm.id) }) {
                    Icon(Icons.Filled.Delete, contentDescription = "Delete Bookmark", modifier = Modifier.size(18.dp))
                }
            }
        }
    }
}
