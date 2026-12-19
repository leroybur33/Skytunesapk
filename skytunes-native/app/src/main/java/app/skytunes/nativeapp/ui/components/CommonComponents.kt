package app.skytunes.nativeapp.ui.components

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.outlined.FavoriteBorder
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.skytunes.nativeapp.data.db.TrackEntity
import app.skytunes.nativeapp.data.prefs.VisualizerStyle
import app.skytunes.nativeapp.player.ArtworkBitmapHelper
import app.skytunes.nativeapp.player.PlaybackUiState
import app.skytunes.nativeapp.ui.formatTimeMs
import coil.compose.AsyncImage
import coil.request.ImageRequest
import coil.size.Precision
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.sin

/**
 * Pure native Coil artwork composable with:
 * - Instant deterministic gradient placeholder (ZERO layout shift, ZERO blank stuck boxes)
 * - Strictly bounded decode resolution (128px for list rows, 256px for cards, 600px for Now Playing)
 * - Automatic Coil cancellation when a LazyColumn row scrolls off-screen
 */
@Composable
fun TrackArtwork(
    artworkUrl: String,
    title: String,
    artist: String,
    sizeDp: Dp,
    decodeSizePx: Int = 128,
    cornerRadiusDp: Dp = 10.dp,
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    val palette = remember(title, artist) { ArtworkBitmapHelper.pickPalette(title, artist) }
    val initials = remember(title, artist) {
        buildString {
            val t = title.trim().firstOrNull { it.isLetterOrDigit() }?.uppercaseChar()
            val a = artist.trim().firstOrNull { it.isLetterOrDigit() }?.uppercaseChar()
            if (t != null) append(t)
            if (a != null) append(a)
            if (isEmpty()) append("ST")
        }
    }

    Box(
        modifier = modifier
            .size(sizeDp)
            .clip(RoundedCornerShape(cornerRadiusDp))
            .background(
                Brush.linearGradient(
                    colors = listOf(Color(palette[0]), Color(palette[1]))
                )
            ),
        contentAlignment = Alignment.Center
    ) {
        Text(
            text = initials,
            color = Color.White.copy(alpha = 0.85f),
            fontWeight = FontWeight.Bold,
            fontSize = (sizeDp.value * 0.28f).coerceIn(11f, 44f).sp
        )
        if (artworkUrl.isNotBlank()) {
            val req = remember(artworkUrl, decodeSizePx) {
                ImageRequest.Builder(context)
                    .data(artworkUrl)
                    .size(decodeSizePx, decodeSizePx)
                    .precision(Precision.INEXACT)
                    .crossfade(140)
                    .build()
            }
            AsyncImage(
                model = req,
                contentDescription = title,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize()
            )
        }
    }
}

/**
 * Lightweight virtualized track row designed for smooth 60fps scrolling on mid-range Android devices.
 */
@Composable
fun TrackRow(
    track: TrackEntity,
    isPlayingThis: Boolean,
    onClick: () -> Unit,
    onToggleFavorite: () -> Unit,
    onPlayNext: () -> Unit,
    onAddToQueue: () -> Unit,
    onDownloadOffline: () -> Unit,
    onAddToPlaylist: () -> Unit,
    onEditMetadata: (() -> Unit)? = null,
    onDelete: (() -> Unit)? = null,
    modifier: Modifier = Modifier
) {
    var menuExpanded by remember { mutableStateOf(false) }
    val activeBg = if (isPlayingThis) MaterialTheme.colorScheme.primary.copy(alpha = 0.12f) else Color.Transparent

    Row(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(activeBg)
            .clickable(onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        TrackArtwork(
            artworkUrl = track.artworkUrl,
            title = track.title,
            artist = track.artist,
            sizeDp = 48.dp,
            decodeSizePx = 128,
            cornerRadiusDp = 9.dp
        )
        Spacer(Modifier.width(12.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = track.title,
                style = MaterialTheme.typography.titleSmall,
                color = if (isPlayingThis) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            Spacer(Modifier.height(2.dp))
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                if (!track.offlinePath.isNullOrBlank()) {
                    Icon(
                        imageVector = SkyIcons.DownloadDone,
                        contentDescription = "Offline",
                        tint = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.size(13.dp)
                    )
                } else if (track.sourceType.startsWith("drive")) {
                    Icon(
                        imageVector = SkyIcons.CloudQueue,
                        contentDescription = "Cloud",
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.size(13.dp)
                    )
                }
                Text(
                    text = buildString {
                        append(track.artist.ifBlank { "Unknown Artist" })
                        if (track.album.isNotBlank()) append(" · ${track.album}")
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }
        if (track.durationMs > 0L) {
            Text(
                text = formatTimeMs(track.durationMs),
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 4.dp)
            )
        }
        IconButton(onClick = onToggleFavorite, modifier = Modifier.size(34.dp)) {
            Icon(
                imageVector = if (track.isFavorite) Icons.Filled.Favorite else Icons.Outlined.FavoriteBorder,
                contentDescription = "Favorite",
                tint = if (track.isFavorite) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.size(18.dp)
            )
        }
        Box {
            IconButton(onClick = { menuExpanded = true }, modifier = Modifier.size(34.dp)) {
                Icon(
                    imageVector = Icons.Filled.MoreVert,
                    contentDescription = "Options",
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.size(18.dp)
                )
            }
            DropdownMenu(expanded = menuExpanded, onDismissRequest = { menuExpanded = false }) {
                DropdownMenuItem(text = { Text("Play Next") }, onClick = { menuExpanded = false; onPlayNext() })
                DropdownMenuItem(text = { Text("Add to Queue") }, onClick = { menuExpanded = false; onAddToQueue() })
                DropdownMenuItem(text = { Text("Add to Playlist") }, onClick = { menuExpanded = false; onAddToPlaylist() })
                if (track.offlinePath.isNullOrBlank() && track.streamUrl.startsWith("http")) {
                    DropdownMenuItem(text = { Text("Download Offline") }, onClick = { menuExpanded = false; onDownloadOffline() })
                }
                if (onEditMetadata != null) {
                    DropdownMenuItem(text = { Text("Edit Metadata") }, onClick = { menuExpanded = false; onEditMetadata() })
                }
                if (onDelete != null) {
                    DropdownMenuItem(text = { Text("Remove from Library") }, onClick = { menuExpanded = false; onDelete() })
                }
            }
        }
    }
}

@Composable
fun MiniPlayerBar(
    playbackState: PlaybackUiState,
    onOpenNowPlaying: () -> Unit,
    onTogglePlay: () -> Unit,
    onNext: () -> Unit,
    modifier: Modifier = Modifier
) {
    val track = playbackState.currentTrack ?: return
    val progress = if (playbackState.durationMs > 0L) {
        (playbackState.positionMs.toFloat() / playbackState.durationMs.toFloat()).coerceIn(0f, 1f)
    } else 0f

    Surface(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = 10.dp, vertical = 6.dp)
            .clip(RoundedCornerShape(14.dp))
            .clickable(onClick = onOpenNowPlaying),
        color = MaterialTheme.colorScheme.surfaceVariant,
        tonalElevation = 4.dp
    ) {
        Column {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 10.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                TrackArtwork(
                    artworkUrl = track.artworkUrl,
                    title = track.title,
                    artist = track.artist,
                    sizeDp = 42.dp,
                    decodeSizePx = 128,
                    cornerRadiusDp = 8.dp
                )
                Spacer(Modifier.width(10.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = track.title,
                        style = MaterialTheme.typography.titleSmall,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        text = if (playbackState.isBuffering) "Buffering…" else track.artist,
                        style = MaterialTheme.typography.bodySmall,
                        color = if (playbackState.isBuffering) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                if (playbackState.isBuffering) {
                    CircularProgressIndicator(
                        modifier = Modifier
                            .padding(end = 6.dp)
                            .size(20.dp),
                        strokeWidth = 2.dp
                    )
                }
                IconButton(
                    onClick = onTogglePlay,
                    modifier = Modifier
                        .size(38.dp)
                        .clip(CircleShape)
                        .background(MaterialTheme.colorScheme.primary)
                ) {
                    Icon(
                        imageVector = if (playbackState.isPlaying) SkyIcons.Pause else Icons.Filled.PlayArrow,
                        contentDescription = if (playbackState.isPlaying) "Pause" else "Play",
                        tint = MaterialTheme.colorScheme.onPrimary
                    )
                }
                IconButton(onClick = onNext, modifier = Modifier.size(38.dp)) {
                    Icon(
                        imageVector = SkyIcons.SkipNext,
                        contentDescription = "Next",
                        tint = MaterialTheme.colorScheme.onSurface
                    )
                }
            }
            LinearProgressIndicator(
                progress = { progress },
                modifier = Modifier
                    .fillMaxWidth()
                    .height(2.5.dp),
                color = MaterialTheme.colorScheme.primary,
                trackColor = MaterialTheme.colorScheme.outline.copy(alpha = 0.4f)
            )
        }
    }
}

/**
 * Native Jetpack Compose Canvas visualizer supporting all 3 v1.6.11 styles: Bars, Wave, Mirror.
 * Driven by real AudioSession FFT when active; otherwise clearly labeled decorative fallback motion.
 */
@Composable
fun VisualizerCanvas(
    style: VisualizerStyle,
    fftBars: List<Float>,
    isPlaying: Boolean,
    isRealFft: Boolean,
    accentColor: Color,
    modifier: Modifier = Modifier
) {
    val transition = rememberInfiniteTransition(label = "vis_phase")
    val phase by transition.animateFloat(
        initialValue = 0f,
        targetValue = (2f * PI).toFloat(),
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 1600, easing = LinearEasing),
            repeatMode = RepeatMode.Restart
        ),
        label = "phase"
    )

    val bars = remember(fftBars, phase, isPlaying, isRealFft) {
        if (isRealFft) {
            fftBars
        } else {
            List(24) { idx ->
                if (!isPlaying) 0.08f
                else {
                    val v = 0.28f + 0.55f * abs(sin(phase + idx * 0.42f)) * (0.65f + 0.35f * sin(phase * 1.5f + idx * 0.2f))
                    v.coerceIn(0.08f, 0.96f)
                }
            }
        }
    }

    Canvas(modifier = modifier) {
        val count = bars.size.coerceAtLeast(1)
        val w = size.width
        val h = size.height

        when (style) {
            VisualizerStyle.BARS -> {
                val gap = 4.dp.toPx()
                val barW = ((w - gap * (count - 1)) / count).coerceAtLeast(2f)
                bars.forEachIndexed { idx, mag ->
                    val barH = (h * mag).coerceAtLeast(4f)
                    val x = idx * (barW + gap)
                    drawRoundRect(
                        color = accentColor.copy(alpha = 0.35f + 0.65f * mag),
                        topLeft = Offset(x, h - barH),
                        size = Size(barW, barH),
                        cornerRadius = CornerRadius(barW / 2f, barW / 2f)
                    )
                }
            }
            VisualizerStyle.MIRROR -> {
                val gap = 4.dp.toPx()
                val barW = ((w - gap * (count - 1)) / count).coerceAtLeast(2f)
                val midY = h / 2f
                bars.forEachIndexed { idx, mag ->
                    val halfH = (midY * mag * 0.92f).coerceAtLeast(3f)
                    val x = idx * (barW + gap)
                    drawRoundRect(
                        color = accentColor.copy(alpha = 0.4f + 0.6f * mag),
                        topLeft = Offset(x, midY - halfH),
                        size = Size(barW, halfH * 2f),
                        cornerRadius = CornerRadius(barW / 2f, barW / 2f)
                    )
                }
            }
            VisualizerStyle.WAVE -> {
                val path = Path()
                val stepX = w / (count - 1).coerceAtLeast(1)
                val midY = h / 2f
                bars.forEachIndexed { idx, mag ->
                    val x = idx * stepX
                    val sign = if (idx % 2 == 0) 1f else -1f
                    val y = midY + sign * mag * (h * 0.42f)
                    if (idx == 0) path.moveTo(x, y) else path.lineTo(x, y)
                }
                drawPath(
                    path = path,
                    color = accentColor,
                    style = Stroke(width = 3.dp.toPx(), cap = StrokeCap.Round)
                )
            }
        }
    }
}
