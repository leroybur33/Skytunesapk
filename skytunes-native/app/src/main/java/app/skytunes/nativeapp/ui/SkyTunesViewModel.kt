package app.skytunes.nativeapp.ui

import android.app.Application
import android.net.Uri
import androidx.compose.ui.graphics.Color
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import androidx.palette.graphics.Palette
import app.skytunes.nativeapp.SkyTunesApplication
import app.skytunes.nativeapp.data.db.ConversionJobEntity
import app.skytunes.nativeapp.data.db.FolderSourceEntity
import app.skytunes.nativeapp.data.db.PlayHistoryEntity
import app.skytunes.nativeapp.data.db.PlaylistEntity
import app.skytunes.nativeapp.data.db.PlaylistTrackCrossRef
import app.skytunes.nativeapp.data.db.SmartPlaylistEntity
import app.skytunes.nativeapp.data.db.StallEventEntity
import app.skytunes.nativeapp.data.db.TrackBookmarkEntity
import app.skytunes.nativeapp.data.db.TrackEntity
import app.skytunes.nativeapp.data.prefs.AccentPreset
import app.skytunes.nativeapp.data.prefs.EqPresets
import app.skytunes.nativeapp.data.prefs.SkyTunesSettings
import app.skytunes.nativeapp.data.prefs.VisualizerStyle
import app.skytunes.nativeapp.domain.ApkUpdateInfo
import app.skytunes.nativeapp.domain.AppUpdater
import app.skytunes.nativeapp.domain.DriveRepository
import app.skytunes.nativeapp.domain.LibraryIntelligence
import app.skytunes.nativeapp.domain.LocalLibraryScanner
import app.skytunes.nativeapp.domain.SmartRule
import app.skytunes.nativeapp.player.ArtworkBitmapHelper
import app.skytunes.nativeapp.player.AudioHardwareCapabilities
import app.skytunes.nativeapp.player.ExoCacheManager
import app.skytunes.nativeapp.player.PlaybackController
import app.skytunes.nativeapp.player.PlaybackUiState
import app.skytunes.nativeapp.player.SkyTunesMediaService
import app.skytunes.nativeapp.worker.ConversionWorker
import app.skytunes.nativeapp.worker.OfflineDownloadWorker
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.util.UUID

class SkyTunesViewModel(application: Application) : AndroidViewModel(application) {
    private val app = application as SkyTunesApplication
    val dao = app.database.dao()
    val settingsStore = app.settingsStore
    val playback = PlaybackController(application, dao, settingsStore)

    private val driveRepo = DriveRepository(dao, settingsStore)
    private val localScanner = LocalLibraryScanner(application, dao)

    val settings: StateFlow<SkyTunesSettings> = settingsStore.settingsFlow
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), SkyTunesSettings())

    val playbackState: StateFlow<PlaybackUiState> = playback.state

    val allTracks: StateFlow<List<TrackEntity>> = dao.observeAllTracks()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val folders: StateFlow<List<FolderSourceEntity>> = dao.observeFolders()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val playlists: StateFlow<List<PlaylistEntity>> = dao.observePlaylists()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val allPlaylistRefs: StateFlow<List<PlaylistTrackCrossRef>> = dao.observeAllPlaylistRefs()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val smartPlaylists: StateFlow<List<SmartPlaylistEntity>> = dao.observeSmartPlaylists()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val favorites: StateFlow<List<TrackEntity>> = dao.observeFavorites()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val offlineDownloads: StateFlow<List<TrackEntity>> = dao.observeOfflineDownloads()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val recentlyAdded: StateFlow<List<TrackEntity>> = dao.observeRecentlyAdded()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val recentlyPlayed: StateFlow<List<TrackEntity>> = dao.observeRecentlyPlayed()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val mostPlayed: StateFlow<List<TrackEntity>> = dao.observeMostPlayed()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val history: StateFlow<List<PlayHistoryEntity>> = dao.observeHistory()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val stallEvents: StateFlow<List<StallEventEntity>> = dao.observeStallEvents()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val conversionJobs: StateFlow<List<ConversionJobEntity>> = dao.observeConversionJobs()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val missingArtworkTracks: StateFlow<List<TrackEntity>> = dao.observeMissingArtworkTracks()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())

    private val _statusMessage = MutableStateFlow<String?>(null)
    val statusMessage: StateFlow<String?> = _statusMessage.asStateFlow()

    private val _isBusy = MutableStateFlow(false)
    val isBusy: StateFlow<Boolean> = _isBusy.asStateFlow()

    private val _cacheUsageBytes = MutableStateFlow(0L to 500L * 1024L * 1024L)
    val cacheUsageBytes: StateFlow<Pair<Long, Long>> = _cacheUsageBytes.asStateFlow()

    private val _dynamicAccent = MutableStateFlow<Color?>(null)
    val dynamicAccent: StateFlow<Color?> = _dynamicAccent.asStateFlow()

    private val _audioCapabilities = MutableStateFlow(AudioHardwareCapabilities())
    val audioCapabilities: StateFlow<AudioHardwareCapabilities> = _audioCapabilities.asStateFlow()

    private val _fftBars = MutableStateFlow(List(24) { 0.08f })
    val fftBars: StateFlow<List<Float>> = _fftBars.asStateFlow()

    private val _apkUpdateInfo = MutableStateFlow<ApkUpdateInfo?>(null)
    val apkUpdateInfo: StateFlow<ApkUpdateInfo?> = _apkUpdateInfo.asStateFlow()

    private val _apkDownloadPct = MutableStateFlow(-1)
    val apkDownloadPct: StateFlow<Int> = _apkDownloadPct.asStateFlow()

    init {
        playback.connect()
        refreshCacheStats()
        startServiceBridgePoll()
        observeDynamicArtworkColor()
    }

    private fun startServiceBridgePoll() {
        viewModelScope.launch {
            while (isActive) {
                val fx = SkyTunesMediaService.activeAudioFx
                if (fx != null) {
                    _audioCapabilities.value = fx.capabilities.value
                    _fftBars.value = fx.fftBars.value
                }
                delay(120L)
            }
        }
    }

    private fun observeDynamicArtworkColor() {
        viewModelScope.launch(Dispatchers.IO) {
            var lastTrackId = ""
            playbackState.collect { st ->
                val track = st.currentTrack ?: return@collect
                if (track.id == lastTrackId) return@collect
                lastTrackId = track.id
                val (bmp, _) = ArtworkBitmapHelper.loadNotificationArtworkBytes(
                    context = app,
                    artworkUrl = track.artworkUrl,
                    title = track.title,
                    artist = track.artist,
                    sizePx = 128
                )
                val palette = Palette.from(bmp).generate()
                val swatch = palette.vibrantSwatch ?: palette.lightVibrantSwatch ?: palette.dominantSwatch
                _dynamicAccent.value = swatch?.rgb?.let { Color(it) }
            }
        }
    }

    fun clearStatusMessage() {
        _statusMessage.value = null
    }

    fun postMessage(msg: String) {
        _statusMessage.value = msg
    }

    fun refreshCacheStats() {
        viewModelScope.launch(Dispatchers.IO) {
            val s = settingsStore.current()
            val stats = ExoCacheManager.getCacheStats(app)
            _cacheUsageBytes.value = stats.first to (s.streamCacheLimitMb.toLong() * 1024L * 1024L)
        }
    }

    // --- Settings updates ---
    fun updateSettings(transform: (SkyTunesSettings) -> SkyTunesSettings) {
        viewModelScope.launch {
            settingsStore.update(transform)
            refreshCacheStats()
        }
    }

    fun selectAccentPreset(preset: AccentPreset) {
        updateSettings { it.copy(accentPresetId = preset.id) }
    }

    fun setCustomAccentHex(hex: String) {
        val cleaned = if (hex.startsWith("#")) hex else "#$hex"
        updateSettings { it.copy(accentPresetId = AccentPreset.CUSTOM.id, customAccentHex = cleaned) }
    }

    fun selectEqPreset(presetId: String) {
        val spec = EqPresets.DEFAULTS.firstOrNull { it.id == presetId } ?: return
        updateSettings {
            it.copy(
                eqEnabled = true,
                activeEqPresetId = spec.id,
                eqGainsDb = spec.gainsDb
            )
        }
    }

    fun updateEqBand(index: Int, gainDb: Float) {
        updateSettings { cur ->
            val updated = cur.eqGainsDb.toMutableList()
            if (index in updated.indices) updated[index] = gainDb.coerceIn(-12f, 12f)
            cur.copy(eqEnabled = true, activeEqPresetId = "custom", eqGainsDb = updated)
        }
    }

    fun setVisualizerStyle(style: VisualizerStyle) {
        updateSettings { it.copy(visualizerStyle = style) }
    }

    // --- Library Sources: Local SAF & Google Drive ---
    fun scanSafFolder(treeUri: Uri) {
        viewModelScope.launch {
            _isBusy.value = true
            val res = localScanner.scanSafTree(treeUri)
            _isBusy.value = false
            res.onSuccess { count -> postMessage("Indexed $count audio files from local folder.") }
                .onFailure { err -> postMessage("Local scan failed: ${err.message}") }
        }
    }

    fun importIncomingAudioUri(uri: Uri) {
        viewModelScope.launch(Dispatchers.IO) {
            val name = uri.lastPathSegment?.substringAfterLast('/') ?: "Audio Track"
            val track = TrackEntity(
                id = "intent_${LocalLibraryScanner.sha1Short(uri.toString())}",
                title = name.substringBeforeLast('.'),
                artist = "Opened File",
                album = "External Audio",
                fileName = name,
                streamUrl = uri.toString(),
                localUri = uri.toString(),
                sourceType = "local"
            )
            dao.upsertTrack(track)
            withContext(Dispatchers.Main) {
                playback.playTracks(listOf(track), 0)
            }
        }
    }

    fun saveDriveCredentials(email: String, accessToken: String) {
        viewModelScope.launch {
            settingsStore.saveDriveSession(email, accessToken)
            ExoCacheManager.updateDriveBearerToken(accessToken)
            postMessage(if (accessToken.isBlank()) "Signed out of Google Drive." else "Google Drive session saved securely (encrypted).")
        }
    }

    fun syncDriveFolder(urlOrId: String, label: String, apiKey: String = "") {
        viewModelScope.launch {
            _isBusy.value = true
            val res = driveRepo.syncDriveFolder(urlOrId, label, apiKey)
            _isBusy.value = false
            res.onSuccess { count -> postMessage("Synced $count tracks from Google Drive into local Room DB.") }
                .onFailure { err -> postMessage(err.message ?: "Google Drive sync failed.") }
        }
    }

    fun removeFolder(folderId: String) {
        viewModelScope.launch(Dispatchers.IO) {
            dao.deleteTracksByFolder(folderId)
            dao.deleteFolder(folderId)
            postMessage("Removed folder and indexed entries.")
        }
    }

    // --- Track Actions, Metadata, Duplicates, Missing Artwork ---
    fun toggleFavorite(track: TrackEntity) {
        viewModelScope.launch(Dispatchers.IO) {
            dao.setFavorite(track.id, !track.isFavorite)
        }
    }

    fun setRating(trackId: String, rating: Int) {
        viewModelScope.launch(Dispatchers.IO) {
            dao.setRating(trackId, rating.coerceIn(0, 5))
        }
    }

    fun saveLyrics(trackId: String, lyrics: String) {
        viewModelScope.launch(Dispatchers.IO) {
            dao.setLyrics(trackId, lyrics)
            postMessage("Lyrics saved locally.")
        }
    }

    fun updateTrackMetadata(
        trackId: String,
        title: String,
        artist: String,
        album: String,
        trackNum: Int,
        year: Int,
        genre: String
    ) {
        viewModelScope.launch(Dispatchers.IO) {
            dao.updateTrackMetadata(trackId, title.trim(), artist.trim(), album.trim(), trackNum, year, genre.trim())
            postMessage("Metadata updated.")
        }
    }

    fun deleteTrack(track: TrackEntity) {
        viewModelScope.launch(Dispatchers.IO) {
            track.offlinePath?.let { path -> runCatching { File(path).delete() } }
            dao.deleteTrackById(track.id)
            postMessage("Removed '${track.title}' from library.")
        }
    }

    fun fetchMissingArtworkBatch(maxItems: Int = 20) {
        viewModelScope.launch {
            val missing = missingArtworkTracks.value.take(maxItems)
            if (missing.isEmpty()) {
                postMessage("All tracks already have artwork.")
                return@launch
            }
            _isBusy.value = true
            var fetched = 0
            for (t in missing) {
                val url = localScanner.fetchMissingArtworkForTrack(t)
                if (!url.isNullOrBlank()) fetched++
            }
            _isBusy.value = false
            postMessage("Fetched artwork for $fetched of ${missing.size} tracks.")
        }
    }

    // --- Playlists & Smart Playlists ---
    fun createPlaylist(name: String, initialTrackIds: List<String> = emptyList()) {
        val clean = name.trim()
        if (clean.isEmpty()) return
        viewModelScope.launch(Dispatchers.IO) {
            val id = "pl_${UUID.randomUUID().toString().take(8)}"
            dao.upsertPlaylist(PlaylistEntity(id = id, name = clean))
            if (initialTrackIds.isNotEmpty()) {
                dao.replacePlaylistTracks(id, initialTrackIds)
            }
            postMessage("Created playlist '$clean'.")
        }
    }

    fun addTrackToPlaylist(playlistId: String, trackId: String) {
        viewModelScope.launch(Dispatchers.IO) {
            val existing = dao.getPlaylistRefsOnce(playlistId).map { it.trackId }
            if (trackId !in existing) {
                dao.replacePlaylistTracks(playlistId, existing + trackId)
                postMessage("Added track to playlist.")
            } else {
                postMessage("Track is already in that playlist.")
            }
        }
    }

    fun deletePlaylist(playlistId: String) {
        viewModelScope.launch(Dispatchers.IO) {
            dao.clearPlaylistTracks(playlistId)
            dao.deletePlaylist(playlistId)
            postMessage("Deleted playlist.")
        }
    }

    fun saveQueueAsPlaylist(name: String) {
        val ids = playbackState.value.queue.map { it.id }
        if (ids.isEmpty()) {
            postMessage("Queue is empty.")
            return
        }
        createPlaylist(name, ids)
    }

    fun createSmartPlaylist(name: String, rules: List<SmartRule>, matchAll: Boolean = true) {
        val clean = name.trim()
        if (clean.isEmpty() || rules.isEmpty()) return
        viewModelScope.launch(Dispatchers.IO) {
            dao.upsertSmartPlaylist(
                SmartPlaylistEntity(
                    id = "sp_${UUID.randomUUID().toString().take(8)}",
                    name = clean,
                    rulesJson = LibraryIntelligence.serializeSmartRules(rules),
                    matchAll = matchAll
                )
            )
            postMessage("Created Smart Playlist '$clean'.")
        }
    }

    fun deleteSmartPlaylist(id: String) {
        viewModelScope.launch(Dispatchers.IO) {
            dao.deleteSmartPlaylist(id)
        }
    }

    // --- Bookmarks ---
    fun observeBookmarks(trackId: String): Flow<List<TrackBookmarkEntity>> = dao.observeBookmarksForTrack(trackId)

    fun addBookmark(trackId: String, positionMs: Long, label: String) {
        viewModelScope.launch(Dispatchers.IO) {
            dao.insertBookmark(
                TrackBookmarkEntity(
                    trackId = trackId,
                    positionMs = positionMs.coerceAtLeast(0L),
                    label = label.ifBlank { "Bookmark ${formatTimeMs(positionMs)}" }
                )
            )
            postMessage("Bookmark saved at ${formatTimeMs(positionMs)}.")
        }
    }

    fun deleteBookmark(id: Long) {
        viewModelScope.launch(Dispatchers.IO) { dao.deleteBookmark(id) }
    }

    // --- Offline Downloads & Cache ---
    fun enqueueOfflineDownload(trackIds: List<String>) {
        if (trackIds.isEmpty()) return
        OfflineDownloadWorker.enqueueTracks(app, trackIds, settings.value.wifiOnlyDownloads)
        postMessage("Queued ${trackIds.size} track(s) for offline download.")
    }

    fun deleteOfflineCopy(track: TrackEntity) {
        viewModelScope.launch(Dispatchers.IO) {
            track.offlinePath?.let { runCatching { File(it).delete() } }
            dao.setOfflineFile(track.id, null, 0L)
            postMessage("Deleted offline file for '${track.title}'.")
        }
    }

    fun clearAllOfflineDownloads() {
        viewModelScope.launch(Dispatchers.IO) {
            val list = dao.getAllTracksOnce().filter { !it.offlinePath.isNullOrBlank() && it.sourceType != "converted" }
            for (t in list) {
                t.offlinePath?.let { runCatching { File(it).delete() } }
                dao.setOfflineFile(t.id, null, 0L)
            }
            postMessage("Cleared ${list.size} offline download(s).")
        }
    }

    fun clearStreamCache() {
        viewModelScope.launch(Dispatchers.IO) {
            ExoCacheManager.clearStreamCache(app)
            refreshCacheStats()
            postMessage("Stream cache cleared.")
        }
    }

    fun clearStallEvents() {
        viewModelScope.launch(Dispatchers.IO) {
            dao.clearStallEvents()
            postMessage("Stall diagnostics cleared.")
        }
    }

    fun clearHistory() {
        viewModelScope.launch(Dispatchers.IO) {
            dao.clearHistory()
            postMessage("Play history cleared.")
        }
    }

    // --- Converter (strictly 1-by-1 serial queue) ---
    fun saveConverterServer(url: String, token: String) {
        viewModelScope.launch {
            settingsStore.saveConverterServerConfig(url, token)
            postMessage(if (url.isBlank()) "Switched to on-phone yt-dlp only." else "Saved Server-First converter config (token encrypted).")
        }
    }

    fun enqueueConversions(rawInput: String, format: String, bitrateKbps: Int, targetPlaylistId: String?) {
        val urls = rawInput.lines().map { it.trim() }.filter { it.startsWith("http://") || it.startsWith("https://") }
        if (urls.isEmpty()) {
            postMessage("Enter at least one valid http(s) media URL.")
            return
        }
        viewModelScope.launch(Dispatchers.IO) {
            for ((idx, url) in urls.withIndex()) {
                val job = ConversionJobEntity(
                    id = "job_${UUID.randomUUID().toString().take(10)}",
                    sourceUrl = url,
                    title = "Queued Track ${idx + 1}",
                    format = format.lowercase(),
                    bitrateKbps = bitrateKbps,
                    targetPlaylistId = targetPlaylistId,
                    status = "queued",
                    createdAtMs = System.currentTimeMillis() + idx
                )
                dao.upsertConversionJob(job)
            }
            ConversionWorker.enqueueQueueProcessing(app)
            postMessage("Queued ${urls.size} track(s) for sequential 1-by-1 conversion.")
        }
    }

    fun cancelConversionJob(job: ConversionJobEntity) {
        viewModelScope.launch(Dispatchers.IO) {
            ConversionWorker.cancelActiveConversion(app, job.id)
            dao.updateConversionJobStatus(job.id, "cancelled", job.progressPct, job.engineUsed, "Cancelled by user.", null)
            postMessage("Cancelled conversion job.")
        }
    }

    fun clearFinishedConversions() {
        viewModelScope.launch(Dispatchers.IO) { dao.clearFinishedConversionJobs() }
    }

    fun updateYtDlpNow() {
        viewModelScope.launch {
            _isBusy.value = true
            val res = ConversionWorker.updateYtDlpEngine(app, settingsStore)
            _isBusy.value = false
            res.onSuccess { postMessage(it) }
                .onFailure { postMessage("yt-dlp update failed: ${it.message}") }
        }
    }

    // --- Backup / Restore JSON & M3U ---
    suspend fun buildBackupJson(): String = withContext(Dispatchers.IO) {
        LibraryIntelligence.exportBackupJson(
            playlists = dao.getPlaylistsOnce(),
            refs = allPlaylistRefs.value,
            smartPlaylists = dao.getSmartPlaylistsOnce(),
            bookmarks = dao.getAllBookmarksOnce(),
            tracks = dao.getAllTracksOnce()
        )
    }

    fun restoreBackupJson(rawJson: String) {
        viewModelScope.launch(Dispatchers.IO) {
            try {
                val root = JSONObject(rawJson)
                val pls = root.optJSONArray("playlists")
                var plCount = 0
                if (pls != null) {
                    for (i in 0 until pls.length()) {
                        val o = pls.optJSONObject(i) ?: continue
                        val id = o.optString("id", "pl_${UUID.randomUUID().toString().take(8)}")
                        val name = o.optString("name", "Restored Playlist")
                        dao.upsertPlaylist(PlaylistEntity(id = id, name = name, description = o.optString("description", "")))
                        val idsArr = o.optJSONArray("trackIds")
                        val ids = mutableListOf<String>()
                        if (idsArr != null) {
                            for (j in 0 until idsArr.length()) ids += idsArr.optString(j)
                        }
                        if (ids.isNotEmpty()) dao.replacePlaylistTracks(id, ids)
                        plCount++
                    }
                }
                val stats = root.optJSONArray("trackStats")
                if (stats != null) {
                    for (i in 0 until stats.length()) {
                        val o = stats.optJSONObject(i) ?: continue
                        val tid = o.optString("trackId", "")
                        if (tid.isNotBlank()) {
                            dao.setFavorite(tid, o.optBoolean("isFavorite", false))
                            dao.setRating(tid, o.optInt("rating", 0))
                        }
                    }
                }
                postMessage("Restored $plCount playlist(s) and track ratings/favorites.")
            } catch (t: Throwable) {
                postMessage("Restore failed: ${t.message}")
            }
        }
    }

    fun importM3uPlaylist(name: String, content: String) {
        viewModelScope.launch(Dispatchers.IO) {
            val matched = LibraryIntelligence.importM3uLines(content, dao.getAllTracksOnce())
            if (matched.isEmpty()) {
                postMessage("No tracks in M3U matched your current library.")
                return@launch
            }
            val id = "pl_${UUID.randomUUID().toString().take(8)}"
            dao.upsertPlaylist(PlaylistEntity(id = id, name = name.ifBlank { "Imported M3U" }))
            dao.replacePlaylistTracks(id, matched.map { it.id })
            postMessage("Imported ${matched.size} tracks into '$name'.")
        }
    }

    // --- Direct In-App APK Updater/Sideloader ---
    fun checkForApkUpdate() {
        viewModelScope.launch {
            _isBusy.value = true
            val res = AppUpdater.checkForUpdate(settings.value.updateServerBaseUrl)
            _isBusy.value = false
            res.onSuccess { info ->
                _apkUpdateInfo.value = info
                postMessage(
                    if (info.isNewerThanInstalled) "Update available: v${info.versionName} (Build ${info.versionCode})"
                    else if (info.available) "Current APK v${info.versionName} (Build ${info.versionCode}) ready to sideload/reinstall."
                    else "No native APK available on update server yet."
                )
            }.onFailure { err ->
                postMessage("Update check error: ${err.message}")
            }
        }
    }

    fun downloadAndInstallApk(urlOverride: String? = null) {
        val url = urlOverride
            ?: _apkUpdateInfo.value?.downloadUrl
            ?: "${settings.value.updateServerBaseUrl.trimEnd('/')}/api/mobile/skytunes-native.apk"
        viewModelScope.launch {
            _apkDownloadPct.value = 1
            val res = AppUpdater.downloadAndLaunchInstaller(app, url) { pct ->
                _apkDownloadPct.value = pct
            }
            _apkDownloadPct.value = -1
            res.onSuccess { postMessage("APK downloaded — Android package installer opened.") }
                .onFailure { postMessage("APK download failed: ${it.message}") }
        }
    }

    override fun onCleared() {
        playback.release()
        super.onCleared()
    }
}

fun formatTimeMs(ms: Long): String {
    val totalSec = (ms / 1000L).coerceAtLeast(0L)
    val h = totalSec / 3600L
    val m = (totalSec % 3600L) / 60L
    val s = totalSec % 60L
    return if (h > 0) "%d:%02d:%02d".format(h, m, s) else "%d:%02d".format(m, s)
}

fun formatBytes(bytes: Long): String {
    val b = bytes.coerceAtLeast(0L)
    return when {
        b >= 1024L * 1024L * 1024L -> "%.2f GB".format(b / (1024.0 * 1024.0 * 1024.0))
        b >= 1024L * 1024L -> "%.1f MB".format(b / (1024.0 * 1024.0))
        b >= 1024L -> "%.0f KB".format(b / 1024.0)
        else -> "$b B"
    }
}
