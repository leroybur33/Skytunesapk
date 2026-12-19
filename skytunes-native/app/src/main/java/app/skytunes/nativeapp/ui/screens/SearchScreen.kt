package app.skytunes.nativeapp.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Clear
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import app.skytunes.nativeapp.data.db.TrackEntity
import app.skytunes.nativeapp.domain.LibraryIntelligence
import app.skytunes.nativeapp.ui.SkyTunesViewModel
import app.skytunes.nativeapp.ui.components.TrackRow

@Composable
fun SearchScreen(viewModel: SkyTunesViewModel) {
    val allTracks by viewModel.allTracks.collectAsState()
    val playlists by viewModel.playlists.collectAsState()
    val playbackState by viewModel.playbackState.collectAsState()

    var query by rememberSaveable { mutableStateOf("") }
    var playlistTargetTrack by remember { mutableStateOf<TrackEntity?>(null) }

    val matchingTracks = remember(allTracks, query) {
        if (query.isBlank()) emptyList()
        else LibraryIntelligence.fuzzySearchTracks(allTracks, query)
    }

    val matchingPlaylists = remember(playlists, query) {
        if (query.isBlank()) emptyList()
        else playlists.filter { it.name.contains(query.trim(), ignoreCase = true) }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 16.dp, vertical = 12.dp)
    ) {
        Text(text = "Search", style = MaterialTheme.typography.headlineLarge)
        Spacer(Modifier.height(10.dp))
        OutlinedTextField(
            value = query,
            onValueChange = { query = it },
            placeholder = { Text("Songs, artists, albums, playlists, or lyrics…") },
            leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null) },
            trailingIcon = {
                if (query.isNotEmpty()) {
                    IconButton(onClick = { query = "" }) {
                        Icon(Icons.Filled.Clear, contentDescription = "Clear")
                    }
                }
            },
            singleLine = true,
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier.fillMaxWidth()
        )
        Spacer(Modifier.height(12.dp))

        if (query.isBlank()) {
            Text(
                text = "Instant fuzzy search runs locally across ${allTracks.size} indexed tracks (title, artist, album, genre, and lyrics) with zero network delay.",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        } else {
            val header = buildAnnotatedString {
                append("Found ")
                withStyle(SpanStyle(color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.Bold)) {
                    append("${matchingTracks.size}")
                }
                append(" track(s)")
                if (matchingPlaylists.isNotEmpty()) {
                    append(" · ${matchingPlaylists.size} playlist(s)")
                }
                append(" for \"$query\"")
            }
            Text(text = header, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Spacer(Modifier.height(8.dp))

            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                itemsIndexed(
                    items = matchingTracks,
                    key = { _, item -> item.id },
                    contentType = { _, _ -> "track" }
                ) { idx, track ->
                    TrackRow(
                        track = track,
                        isPlayingThis = playbackState.currentTrack?.id == track.id,
                        onClick = { viewModel.playback.playTracks(matchingTracks, idx) },
                        onToggleFavorite = { viewModel.toggleFavorite(track) },
                        onPlayNext = { viewModel.playback.playNext(track) },
                        onAddToQueue = { viewModel.playback.addToQueue(track) },
                        onDownloadOffline = { viewModel.enqueueOfflineDownload(listOf(track.id)) },
                        onAddToPlaylist = { playlistTargetTrack = track }
                    )
                }
            }
        }
    }

    playlistTargetTrack?.let { track ->
        AddToPlaylistPickerDialog(
            playlists = playlists,
            onDismiss = { playlistTargetTrack = null },
            onSelectPlaylist = { pid ->
                viewModel.addTrackToPlaylist(pid, track.id)
                playlistTargetTrack = null
            },
            onCreateNew = { name ->
                viewModel.createPlaylist(name, listOf(track.id))
                playlistTargetTrack = null
            }
        )
    }
}
