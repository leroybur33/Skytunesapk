package app.skytunes.nativeapp.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.PlayArrow
import app.skytunes.nativeapp.ui.components.SkyIcons
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.skytunes.nativeapp.data.db.TrackEntity
import app.skytunes.nativeapp.ui.SkyTunesViewModel
import app.skytunes.nativeapp.ui.components.TrackArtwork
import java.util.Calendar

@Composable
fun HomeScreen(
    viewModel: SkyTunesViewModel,
    onOpenLibrary: () -> Unit,
    onOpenDiagnostics: () -> Unit,
    onPickLocalFolder: () -> Unit
) {
    val allTracks by viewModel.allTracks.collectAsState()
    val recentlyAdded by viewModel.recentlyAdded.collectAsState()
    val recentlyPlayed by viewModel.recentlyPlayed.collectAsState()
    val mostPlayed by viewModel.mostPlayed.collectAsState()
    val folders by viewModel.folders.collectAsState()
    val offlineTracks by viewModel.offlineDownloads.collectAsState()
    val playbackState by viewModel.playbackState.collectAsState()
    val stallEvents by viewModel.stallEvents.collectAsState()
    val isBusy by viewModel.isBusy.collectAsState()

    var showDriveDialog by remember { mutableStateOf(false) }

    val greeting = remember {
        when (Calendar.getInstance().get(Calendar.HOUR_OF_DAY)) {
            in 5..11 -> "Good morning"
            in 12..17 -> "Good afternoon"
            else -> "Good evening"
        }
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp)
    ) {
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column {
                    Text(
                        text = greeting,
                        style = MaterialTheme.typography.headlineLarge,
                        color = MaterialTheme.colorScheme.onBackground
                    )
                    Text(
                        text = "${allTracks.size} tracks · ${offlineTracks.size} offline · ${folders.size} source(s)",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                IconButton(onClick = onOpenDiagnostics) {
                    Icon(
                        imageVector = SkyIcons.MonitorHeart,
                        contentDescription = "Stall Diagnostics",
                        tint = if (stallEvents.isEmpty()) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.error
                    )
                }
            }
            if (isBusy) {
                Spacer(Modifier.height(8.dp))
                LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
            }
        }

        // Quick Actions Row
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Button(
                    onClick = {
                        if (allTracks.isNotEmpty()) {
                            viewModel.playback.playTracks(allTracks.shuffled(), 0)
                        } else {
                            onPickLocalFolder()
                        }
                    },
                    modifier = Modifier.weight(1f)
                ) {
                    Icon(SkyIcons.Shuffle, contentDescription = null, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(6.dp))
                    Text(if (allTracks.isNotEmpty()) "Shuffle All" else "Add Music")
                }
                FilledTonalButton(
                    onClick = onPickLocalFolder,
                    modifier = Modifier.weight(1f)
                ) {
                    Icon(SkyIcons.FolderOpen, contentDescription = null, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Local Folder")
                }
                FilledTonalButton(
                    onClick = { showDriveDialog = true },
                    modifier = Modifier.weight(1f)
                ) {
                    Icon(SkyIcons.CloudQueue, contentDescription = null, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Drive")
                }
            }
        }

        // Continue Listening Hero
        playbackState.currentTrack?.let { active ->
            item {
                Card(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { viewModel.playback.togglePlayPause() },
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
                    shape = RoundedCornerShape(16.dp)
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(
                                Brush.horizontalGradient(
                                    listOf(
                                        MaterialTheme.colorScheme.primary.copy(alpha = 0.22f),
                                        MaterialTheme.colorScheme.surfaceVariant
                                    )
                                )
                            )
                            .padding(14.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        TrackArtwork(
                            artworkUrl = active.artworkUrl,
                            title = active.title,
                            artist = active.artist,
                            sizeDp = 64.dp,
                            decodeSizePx = 256,
                            cornerRadiusDp = 12.dp
                        )
                        Spacer(Modifier.width(14.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "CONTINUE LISTENING",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.primary,
                                fontWeight = FontWeight.Bold
                            )
                            Text(
                                text = active.title,
                                style = MaterialTheme.typography.titleMedium,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Text(
                                text = active.artist,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        Icon(
                            imageVector = Icons.Filled.PlayArrow,
                            contentDescription = "Resume",
                            tint = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.size(30.dp)
                        )
                    }
                }
            }
        }

        if (allTracks.isEmpty()) {
            item {
                Card(
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                    shape = RoundedCornerShape(16.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(
                        modifier = Modifier.padding(20.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Text(
                            text = "Welcome to SkyTunes Native",
                            style = MaterialTheme.typography.headlineSmall
                        )
                        Text(
                            text = "Index a local/SD music folder via Storage Access Framework, connect a Google Drive folder, or convert audio directly in the Convert tab. Everything indexes locally in Room SQLite for instant browsing.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Button(onClick = onPickLocalFolder) { Text("Pick Local Folder") }
                            FilledTonalButton(onClick = { showDriveDialog = true }) { Text("Link Google Drive") }
                        }
                    }
                }
            }
        }

        if (recentlyPlayed.isNotEmpty()) {
            item {
                HorizontalTrackSection(
                    title = "Recently Played",
                    tracks = recentlyPlayed,
                    onPlayTrack = { idx -> viewModel.playback.playTracks(recentlyPlayed, idx) },
                    onSeeAll = onOpenLibrary
                )
            }
        }

        if (recentlyAdded.isNotEmpty()) {
            item {
                HorizontalTrackSection(
                    title = "Recently Added",
                    tracks = recentlyAdded,
                    onPlayTrack = { idx -> viewModel.playback.playTracks(recentlyAdded, idx) },
                    onSeeAll = onOpenLibrary
                )
            }
        }

        if (mostPlayed.isNotEmpty()) {
            item {
                HorizontalTrackSection(
                    title = "Most Played",
                    tracks = mostPlayed,
                    onPlayTrack = { idx -> viewModel.playback.playTracks(mostPlayed, idx) },
                    onSeeAll = onOpenLibrary
                )
            }
        }
    }

    if (showDriveDialog) {
        DriveFolderLinkDialog(
            onDismiss = { showDriveDialog = false },
            onSync = { url, label, apiKey ->
                showDriveDialog = false
                viewModel.syncDriveFolder(url, label, apiKey)
            }
        )
    }
}

@Composable
private fun HorizontalTrackSection(
    title: String,
    tracks: List<TrackEntity>,
    onPlayTrack: (Int) -> Unit,
    onSeeAll: () -> Unit
) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(text = title, style = MaterialTheme.typography.headlineSmall)
            TextButton(onClick = onSeeAll) { Text("See all") }
        }
        LazyRow(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            items(tracks.size, key = { tracks[it].id }) { idx ->
                val track = tracks[idx]
                Column(
                    modifier = Modifier
                        .width(136.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .clickable { onPlayTrack(idx) }
                ) {
                    TrackArtwork(
                        artworkUrl = track.artworkUrl,
                        title = track.title,
                        artist = track.artist,
                        sizeDp = 136.dp,
                        decodeSizePx = 256,
                        cornerRadiusDp = 12.dp
                    )
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = track.title,
                        style = MaterialTheme.typography.titleSmall,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        text = track.artist,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
        }
    }
}

@Composable
fun DriveFolderLinkDialog(
    onDismiss: () -> Unit,
    onSync: (urlOrId: String, label: String, apiKey: String) -> Unit
) {
    var folderUrl by remember { mutableStateOf("") }
    var label by remember { mutableStateOf("") }
    var apiKey by remember { mutableStateOf("") }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Link Google Drive Folder") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    text = "Paste a shared Google Drive folder URL or folder ID. Signed-in Drive OAuth tokens from Settings are used automatically.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                OutlinedTextField(
                    value = folderUrl,
                    onValueChange = { folderUrl = it },
                    label = { Text("Drive Folder URL or ID") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = label,
                    onValueChange = { label = it },
                    label = { Text("Folder Name (optional)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = apiKey,
                    onValueChange = { apiKey = it },
                    label = { Text("Drive API Key (optional for public folders)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
            }
        },
        confirmButton = {
            Button(
                onClick = { onSync(folderUrl, label, apiKey) },
                enabled = folderUrl.isNotBlank()
            ) {
                Text("Index Folder")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel") }
        }
    )
}
