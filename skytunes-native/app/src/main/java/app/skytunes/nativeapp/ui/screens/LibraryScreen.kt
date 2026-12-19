package app.skytunes.nativeapp.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.PlayArrow
import app.skytunes.nativeapp.ui.components.SkyIcons
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.skytunes.nativeapp.data.db.PlaylistEntity
import app.skytunes.nativeapp.data.db.TrackEntity
import app.skytunes.nativeapp.domain.LibraryIntelligence
import app.skytunes.nativeapp.domain.SmartRule
import app.skytunes.nativeapp.ui.SkyTunesViewModel
import app.skytunes.nativeapp.ui.components.TrackArtwork
import app.skytunes.nativeapp.ui.components.TrackRow
import app.skytunes.nativeapp.ui.formatBytes

enum class LibrarySection(val label: String) {
    SONGS("Songs"),
    ALBUMS("Albums"),
    ARTISTS("Artists"),
    PLAYLISTS("Playlists"),
    SMART("Smart"),
    FOLDERS("Folders"),
    FAVORITES("Favorites"),
    DOWNLOADS("Downloads"),
    STATS("Stats"),
    TOOLS("Tools")
}

@Composable
fun LibraryScreen(
    viewModel: SkyTunesViewModel,
    onPickLocalFolder: () -> Unit
) {
    val allTracks by viewModel.allTracks.collectAsState()
    val folders by viewModel.folders.collectAsState()
    val playlists by viewModel.playlists.collectAsState()
    val playlistRefs by viewModel.allPlaylistRefs.collectAsState()
    val smartPlaylists by viewModel.smartPlaylists.collectAsState()
    val favorites by viewModel.favorites.collectAsState()
    val offlineDownloads by viewModel.offlineDownloads.collectAsState()
    val history by viewModel.history.collectAsState()
    val missingArtwork by viewModel.missingArtworkTracks.collectAsState()
    val settings by viewModel.settings.collectAsState()
    val playbackState by viewModel.playbackState.collectAsState()

    var activeSection by rememberSaveable { mutableStateOf(LibrarySection.SONGS) }
    var editingTrack by remember { mutableStateOf<TrackEntity?>(null) }
    var playlistTargetTrack by remember { mutableStateOf<TrackEntity?>(null) }
    var showCreatePlaylist by remember { mutableStateOf(false) }
    var showCreateSmart by remember { mutableStateOf(false) }
    var showDriveDialog by remember { mutableStateOf(false) }

    val filteredSortedTracks = remember(allTracks, settings.librarySortMode, settings.libraryStorageScope) {
        val scoped = when (settings.libraryStorageScope) {
            "device" -> allTracks.filter { !it.offlinePath.isNullOrBlank() || it.sourceType == "local" || it.sourceType == "converted" }
            "cloud" -> allTracks.filter { it.sourceType.startsWith("drive") }
            else -> allTracks
        }
        when (settings.librarySortMode) {
            "artist-asc" -> scoped.sortedBy { it.artist.lowercase() }
            "recent" -> scoped.sortedByDescending { it.addedAtMs }
            "plays" -> scoped.sortedByDescending { it.playCount }
            else -> scoped.sortedBy { it.title.lowercase() }
        }
    }

    Column(modifier = Modifier.fillMaxSize()) {
        // Header + Storage Scope + Sort controls
        Column(modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(text = "Library", style = MaterialTheme.typography.headlineLarge)
                Row {
                    IconButton(onClick = onPickLocalFolder) {
                        Icon(SkyIcons.FolderOpen, contentDescription = "Add Local Folder")
                    }
                    IconButton(onClick = { showDriveDialog = true }) {
                        Icon(SkyIcons.CloudQueue, contentDescription = "Add Google Drive Folder")
                    }
                }
            }

            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(LibrarySection.entries) { sec ->
                    FilterChip(
                        selected = activeSection == sec,
                        onClick = { activeSection = sec },
                        label = { Text(sec.label) }
                    )
                }
            }

            if (activeSection == LibrarySection.SONGS) {
                Spacer(Modifier.height(6.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf("all" to "All", "device" to "Device", "cloud" to "Cloud").forEach { (id, lbl) ->
                        FilterChip(
                            selected = settings.libraryStorageScope == id,
                            onClick = { viewModel.updateSettings { it.copy(libraryStorageScope = id) } },
                            label = { Text(lbl) }
                        )
                    }
                    Spacer(Modifier.weight(1f))
                    val nextSort = when (settings.librarySortMode) {
                        "title-asc" -> "artist-asc"
                        "artist-asc" -> "recent"
                        "recent" -> "plays"
                        else -> "title-asc"
                    }
                    val sortLabel = when (settings.librarySortMode) {
                        "artist-asc" -> "Sort: Artist"
                        "recent" -> "Sort: Recent"
                        "plays" -> "Sort: Most Played"
                        else -> "Sort: Title"
                    }
                    TextButton(onClick = { viewModel.updateSettings { it.copy(librarySortMode = nextSort) } }) {
                        Text(sortLabel)
                    }
                }
            }
        }

        when (activeSection) {
            LibrarySection.SONGS -> {
                TrackListLazyColumn(
                    tracks = filteredSortedTracks,
                    currentTrackId = playbackState.currentTrack?.id,
                    emptyText = "No songs match this filter. Tap the folder or cloud icons above to index your music.",
                    onPlay = { idx -> viewModel.playback.playTracks(filteredSortedTracks, idx) },
                    onToggleFavorite = { viewModel.toggleFavorite(it) },
                    onPlayNext = { viewModel.playback.playNext(it) },
                    onAddToQueue = { viewModel.playback.addToQueue(it) },
                    onDownloadOffline = { viewModel.enqueueOfflineDownload(listOf(it.id)) },
                    onAddToPlaylist = { playlistTargetTrack = it },
                    onEditMetadata = { editingTrack = it },
                    onDelete = { viewModel.deleteTrack(it) }
                )
            }

            LibrarySection.FAVORITES -> {
                TrackListLazyColumn(
                    tracks = favorites,
                    currentTrackId = playbackState.currentTrack?.id,
                    emptyText = "No favorite tracks yet. Tap the heart on any song.",
                    onPlay = { idx -> viewModel.playback.playTracks(favorites, idx) },
                    onToggleFavorite = { viewModel.toggleFavorite(it) },
                    onPlayNext = { viewModel.playback.playNext(it) },
                    onAddToQueue = { viewModel.playback.addToQueue(it) },
                    onDownloadOffline = { viewModel.enqueueOfflineDownload(listOf(it.id)) },
                    onAddToPlaylist = { playlistTargetTrack = it },
                    onEditMetadata = { editingTrack = it },
                    onDelete = { viewModel.deleteTrack(it) }
                )
            }

            LibrarySection.DOWNLOADS -> {
                val totalOfflineBytes = remember(offlineDownloads) { offlineDownloads.sumOf { it.offlineSizeBytes } }
                Column(modifier = Modifier.fillMaxSize()) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp, vertical = 4.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = "${offlineDownloads.size} offline track(s) · ${formatBytes(totalOfflineBytes)}",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        if (offlineDownloads.isNotEmpty()) {
                            TextButton(onClick = { viewModel.clearAllOfflineDownloads() }) {
                                Text("Clear Offline")
                            }
                        }
                    }
                    TrackListLazyColumn(
                        tracks = offlineDownloads,
                        currentTrackId = playbackState.currentTrack?.id,
                        emptyText = "No tracks downloaded for offline playback yet. Use the menu on any cloud track or playlist to download for airplane mode.",
                        onPlay = { idx -> viewModel.playback.playTracks(offlineDownloads, idx) },
                        onToggleFavorite = { viewModel.toggleFavorite(it) },
                        onPlayNext = { viewModel.playback.playNext(it) },
                        onAddToQueue = { viewModel.playback.addToQueue(it) },
                        onDownloadOffline = {},
                        onAddToPlaylist = { playlistTargetTrack = it },
                        onEditMetadata = { editingTrack = it },
                        onDelete = { viewModel.deleteOfflineCopy(it) }
                    )
                }
            }

            LibrarySection.ALBUMS -> {
                val albums = remember(allTracks) {
                    allTracks.groupBy { it.album.ifBlank { "Single / Unknown Album" } }
                        .entries.sortedBy { it.key.lowercase() }
                }
                LazyColumn(
                    contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    items(albums, key = { it.key }) { (albumName, list) ->
                        val first = list.first()
                        Card(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { viewModel.playback.playTracks(list, 0) },
                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)
                        ) {
                            Row(
                                modifier = Modifier.padding(12.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                TrackArtwork(first.artworkUrl, albumName, first.artist, 54.dp, 128, 10.dp)
                                Spacer(Modifier.width(12.dp))
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(albumName, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    Text("${first.artist} · ${list.size} track(s)", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                                IconButton(onClick = { viewModel.enqueueOfflineDownload(list.map { it.id }) }) {
                                    Icon(SkyIcons.Download, contentDescription = "Download Album")
                                }
                            }
                        }
                    }
                }
            }

            LibrarySection.ARTISTS -> {
                val artists = remember(allTracks) {
                    allTracks.groupBy { it.artist.ifBlank { "Unknown Artist" } }
                        .entries.sortedBy { it.key.lowercase() }
                }
                LazyColumn(
                    contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    items(artists, key = { it.key }) { (artistName, list) ->
                        Card(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { viewModel.playback.playTracks(list, 0) },
                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)
                        ) {
                            Row(
                                modifier = Modifier.padding(14.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(artistName, style = MaterialTheme.typography.titleMedium)
                                    Text("${list.size} song(s)", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                                Icon(Icons.Filled.PlayArrow, contentDescription = "Play Artist", tint = MaterialTheme.colorScheme.primary)
                            }
                        }
                    }
                }
            }

            LibrarySection.PLAYLISTS -> {
                val trackMap = remember(allTracks) { allTracks.associateBy { it.id } }
                val refsByPl = remember(playlistRefs) { playlistRefs.groupBy { it.playlistId } }
                LazyColumn(
                    contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    item {
                        Button(onClick = { showCreatePlaylist = true }, modifier = Modifier.fillMaxWidth()) {
                            Icon(Icons.Filled.Add, contentDescription = null)
                            Spacer(Modifier.width(6.dp))
                            Text("New Playlist")
                        }
                    }
                    items(playlists, key = { it.id }) { pl ->
                        val plTracks = refsByPl[pl.id].orEmpty().mapNotNull { trackMap[it.trackId] }
                        val offlineSize = plTracks.sumOf { it.offlineSizeBytes }
                        Card(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { if (plTracks.isNotEmpty()) viewModel.playback.playTracks(plTracks, 0) },
                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)
                        ) {
                            Row(
                                modifier = Modifier.padding(14.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(pl.name, style = MaterialTheme.typography.titleMedium)
                                    Text(
                                        text = "${plTracks.size} track(s)" + if (offlineSize > 0) " · ${formatBytes(offlineSize)} offline" else "",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                }
                                IconButton(onClick = { viewModel.enqueueOfflineDownload(plTracks.map { it.id }) }) {
                                    Icon(SkyIcons.Download, contentDescription = "Download Playlist")
                                }
                                IconButton(onClick = { viewModel.deletePlaylist(pl.id) }) {
                                    Icon(Icons.Filled.Delete, contentDescription = "Delete Playlist")
                                }
                            }
                        }
                    }
                }
            }

            LibrarySection.SMART -> {
                LazyColumn(
                    contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    item {
                        Button(onClick = { showCreateSmart = true }, modifier = Modifier.fillMaxWidth()) {
                            Icon(Icons.Filled.Add, contentDescription = null)
                            Spacer(Modifier.width(6.dp))
                            Text("Create Smart Playlist")
                        }
                    }
                    items(smartPlaylists, key = { it.id }) { sp ->
                        val matched = remember(sp, allTracks) { LibraryIntelligence.evaluateSmartPlaylist(sp, allTracks) }
                        Card(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { if (matched.isNotEmpty()) viewModel.playback.playTracks(matched, 0) },
                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)
                        ) {
                            Row(
                                modifier = Modifier.padding(14.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(sp.name, style = MaterialTheme.typography.titleMedium)
                                    Text("${matched.size} matching track(s)", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.primary)
                                }
                                IconButton(onClick = { viewModel.deleteSmartPlaylist(sp.id) }) {
                                    Icon(Icons.Filled.Delete, contentDescription = "Delete")
                                }
                            }
                        }
                    }
                }
            }

            LibrarySection.FOLDERS -> {
                LazyColumn(
                    contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    item {
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Button(onClick = onPickLocalFolder, modifier = Modifier.weight(1f)) { Text("Add Local Folder") }
                            FilledTonalButton(onClick = { showDriveDialog = true }, modifier = Modifier.weight(1f)) { Text("Add Drive Folder") }
                        }
                    }
                    items(folders, key = { it.id }) { folder ->
                        val folderTracks = remember(allTracks, folder.id) { allTracks.filter { it.folderId == folder.id } }
                        Card(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { if (folderTracks.isNotEmpty()) viewModel.playback.playTracks(folderTracks, 0) },
                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)
                        ) {
                            Row(
                                modifier = Modifier.padding(14.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(folder.name, style = MaterialTheme.typography.titleMedium)
                                    Text(
                                        text = "${folder.sourceType} · ${folderTracks.size} tracks",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                    if (!folder.lastError.isNullOrBlank()) {
                                        Text(
                                            text = folder.lastError,
                                            style = MaterialTheme.typography.bodySmall,
                                            color = MaterialTheme.colorScheme.error
                                        )
                                    }
                                }
                                IconButton(onClick = { viewModel.removeFolder(folder.id) }) {
                                    Icon(Icons.Filled.Delete, contentDescription = "Remove Folder")
                                }
                            }
                        }
                    }
                }
            }

            LibrarySection.STATS -> {
                val stats = remember(allTracks, history) { LibraryIntelligence.computeListeningStats(allTracks, history) }
                LazyColumn(
                    contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    item {
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            StatBox("Total Plays", "${stats.totalPlays}", Modifier.weight(1f))
                            StatBox("Minutes", "${stats.totalMinutes}", Modifier.weight(1f))
                            StatBox("Day Streak", "${stats.currentDayStreak}d", Modifier.weight(1f))
                        }
                    }
                    if (stats.topArtists.isNotEmpty()) {
                        item { Text("Top Artists", style = MaterialTheme.typography.headlineSmall) }
                        items(stats.topArtists) { (artist, plays) ->
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Text(artist, style = MaterialTheme.typography.bodyMedium)
                                Text("$plays plays", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.primary)
                            }
                        }
                    }
                    item {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text("Recent Play History", style = MaterialTheme.typography.headlineSmall)
                            if (history.isNotEmpty()) {
                                TextButton(onClick = { viewModel.clearHistory() }) { Text("Clear") }
                            }
                        }
                    }
                    items(history.take(40), key = { it.id }) { entry ->
                        Text(
                            text = "${entry.title} — ${entry.artist}",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
            }

            LibrarySection.TOOLS -> {
                val duplicates = remember(allTracks) { LibraryIntelligence.findDuplicateGroups(allTracks) }
                LazyColumn(
                    contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(14.dp)
                ) {
                    // Missing Artwork Finder
                    item {
                        Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)) {
                            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Text("Missing Artwork Finder", style = MaterialTheme.typography.titleMedium)
                                Text(
                                    text = "${missingArtwork.size} track(s) currently have no cover art URL.",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                                Button(
                                    onClick = { viewModel.fetchMissingArtworkBatch(25) },
                                    enabled = missingArtwork.isNotEmpty()
                                ) {
                                    Icon(SkyIcons.ImageSearch, contentDescription = null, modifier = Modifier.size(18.dp))
                                    Spacer(Modifier.width(6.dp))
                                    Text("Fetch Missing Artwork (up to 25)")
                                }
                            }
                        }
                    }
                    // Duplicate Finder with review-before-delete
                    item {
                        Text("Duplicate Finder (${duplicates.size} group(s))", style = MaterialTheme.typography.headlineSmall)
                    }
                    if (duplicates.isEmpty()) {
                        item {
                            Text(
                                text = "No duplicate tracks detected by title/artist/duration or content hash.",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                    items(duplicates, key = { it.key }) { group ->
                        Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)) {
                            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text(group.label, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                                group.tracks.forEachIndexed { idx, dup ->
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.SpaceBetween
                                    ) {
                                        Column(modifier = Modifier.weight(1f)) {
                                            Text("${dup.sourceType} · ${dup.folderName}", style = MaterialTheme.typography.bodySmall)
                                            Text(dup.fileName, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                        }
                                        if (idx > 0) {
                                            OutlinedButton(onClick = { viewModel.deleteTrack(dup) }) {
                                                Text("Remove")
                                            }
                                        } else {
                                            Text("Keep", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    editingTrack?.let { trk ->
        MetadataEditDialog(
            track = trk,
            onDismiss = { editingTrack = null },
            onSave = { title, artist, album, num, year, genre ->
                viewModel.updateTrackMetadata(trk.id, title, artist, album, num, year, genre)
                editingTrack = null
            }
        )
    }

    playlistTargetTrack?.let { trk ->
        AddToPlaylistPickerDialog(
            playlists = playlists,
            onDismiss = { playlistTargetTrack = null },
            onSelectPlaylist = { pid ->
                viewModel.addTrackToPlaylist(pid, trk.id)
                playlistTargetTrack = null
            },
            onCreateNew = { name ->
                viewModel.createPlaylist(name, listOf(trk.id))
                playlistTargetTrack = null
            }
        )
    }

    if (showCreatePlaylist) {
        CreateNameDialog(
            title = "Create Playlist",
            placeholder = "Playlist name",
            onDismiss = { showCreatePlaylist = false },
            onConfirm = { name ->
                viewModel.createPlaylist(name)
                showCreatePlaylist = false
            }
        )
    }

    if (showCreateSmart) {
        CreateSmartPlaylistDialog(
            onDismiss = { showCreateSmart = false },
            onCreate = { name, rule ->
                viewModel.createSmartPlaylist(name, listOf(rule))
                showCreateSmart = false
            }
        )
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
private fun TrackListLazyColumn(
    tracks: List<TrackEntity>,
    currentTrackId: String?,
    emptyText: String,
    onPlay: (Int) -> Unit,
    onToggleFavorite: (TrackEntity) -> Unit,
    onPlayNext: (TrackEntity) -> Unit,
    onAddToQueue: (TrackEntity) -> Unit,
    onDownloadOffline: (TrackEntity) -> Unit,
    onAddToPlaylist: (TrackEntity) -> Unit,
    onEditMetadata: (TrackEntity) -> Unit,
    onDelete: (TrackEntity) -> Unit
) {
    if (tracks.isEmpty()) {
        Column(modifier = Modifier.fillMaxSize().padding(24.dp)) {
            Text(emptyText, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        return
    }
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp)
    ) {
        itemsIndexed(
            items = tracks,
            key = { _, item -> item.id },
            contentType = { _, _ -> "track" }
        ) { idx, track ->
            TrackRow(
                track = track,
                isPlayingThis = currentTrackId == track.id,
                onClick = { onPlay(idx) },
                onToggleFavorite = { onToggleFavorite(track) },
                onPlayNext = { onPlayNext(track) },
                onAddToQueue = { onAddToQueue(track) },
                onDownloadOffline = { onDownloadOffline(track) },
                onAddToPlaylist = { onAddToPlaylist(track) },
                onEditMetadata = { onEditMetadata(track) },
                onDelete = { onDelete(track) }
            )
        }
    }
}

@Composable
private fun StatBox(label: String, value: String, modifier: Modifier = Modifier) {
    Card(
        modifier = modifier,
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        shape = RoundedCornerShape(14.dp)
    ) {
        Column(modifier = Modifier.padding(14.dp)) {
            Text(value, style = MaterialTheme.typography.headlineSmall, color = MaterialTheme.colorScheme.primary)
            Text(label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
fun AddToPlaylistPickerDialog(
    playlists: List<PlaylistEntity>,
    onDismiss: () -> Unit,
    onSelectPlaylist: (String) -> Unit,
    onCreateNew: (String) -> Unit
) {
    var newName by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Add to Playlist") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                playlists.forEach { pl ->
                    OutlinedButton(
                        onClick = { onSelectPlaylist(pl.id) },
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(pl.name)
                    }
                }
                OutlinedTextField(
                    value = newName,
                    onValueChange = { newName = it },
                    label = { Text("Or create new playlist") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
            }
        },
        confirmButton = {
            Button(onClick = { onCreateNew(newName) }, enabled = newName.isNotBlank()) {
                Text("Create & Add")
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Close") } }
    )
}

@Composable
fun CreateNameDialog(
    title: String,
    placeholder: String,
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit
) {
    var value by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            OutlinedTextField(
                value = value,
                onValueChange = { value = it },
                placeholder = { Text(placeholder) },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
        },
        confirmButton = {
            Button(onClick = { onConfirm(value) }, enabled = value.isNotBlank()) { Text("Save") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}

@Composable
private fun CreateSmartPlaylistDialog(
    onDismiss: () -> Unit,
    onCreate: (String, SmartRule) -> Unit
) {
    var name by remember { mutableStateOf("Top Favorites") }
    var field by remember { mutableStateOf("playCount") }
    var value by remember { mutableStateOf("2") }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("New Smart Playlist") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(value = name, onValueChange = { name = it }, label = { Text("Name") }, singleLine = true)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf("playCount" to "Plays >=", "rating" to "Stars >=", "artist" to "Artist", "genre" to "Genre").forEach { (f, l) ->
                        FilterChip(selected = field == f, onClick = { field = f }, label = { Text(l) })
                    }
                }
                OutlinedTextField(value = value, onValueChange = { value = it }, label = { Text("Match value") }, singleLine = true)
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    val op = if (field == "playCount" || field == "rating") "gte" else "contains"
                    onCreate(name, SmartRule(field, op, value))
                },
                enabled = name.isNotBlank() && value.isNotBlank()
            ) { Text("Create") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}

@Composable
private fun MetadataEditDialog(
    track: TrackEntity,
    onDismiss: () -> Unit,
    onSave: (String, String, String, Int, Int, String) -> Unit
) {
    var title by remember { mutableStateOf(track.title) }
    var artist by remember { mutableStateOf(track.artist) }
    var album by remember { mutableStateOf(track.album) }
    var trackNum by remember { mutableStateOf(track.trackNumber.toString()) }
    var year by remember { mutableStateOf(if (track.year > 0) track.year.toString() else "") }
    var genre by remember { mutableStateOf(track.genre) }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Edit Track Metadata") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(value = title, onValueChange = { title = it }, label = { Text("Title") }, singleLine = true)
                OutlinedTextField(value = artist, onValueChange = { artist = it }, label = { Text("Artist") }, singleLine = true)
                OutlinedTextField(value = album, onValueChange = { album = it }, label = { Text("Album") }, singleLine = true)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(value = trackNum, onValueChange = { trackNum = it }, label = { Text("Track #") }, singleLine = true, modifier = Modifier.weight(1f))
                    OutlinedTextField(value = year, onValueChange = { year = it }, label = { Text("Year") }, singleLine = true, modifier = Modifier.weight(1f))
                }
                OutlinedTextField(value = genre, onValueChange = { genre = it }, label = { Text("Genre") }, singleLine = true)
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    onSave(title, artist, album, trackNum.toIntOrNull() ?: 0, year.toIntOrNull() ?: 0, genre)
                },
                enabled = title.isNotBlank()
            ) { Text("Save") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}
