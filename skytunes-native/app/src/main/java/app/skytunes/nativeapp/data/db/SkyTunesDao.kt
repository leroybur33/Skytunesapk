package app.skytunes.nativeapp.data.db

import android.content.ContentValues
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.withContext

/**
 * Pure native Android SQLite DAO with reactive Kotlin Flows.
 * Preserves the exact same 10-table SQLite schema and API without KSP codegen overhead.
 */
class SkyTunesDao(private val dbHelper: SkyTunesDatabase) {
    private val changes = MutableSharedFlow<Unit>(extraBufferCapacity = 64)

    private fun notifyChanged() {
        changes.tryEmit(Unit)
    }

    private fun <T> observeQuery(loader: () -> T): Flow<T> =
        changes.onStart { emit(Unit) }.map {
            withContext(Dispatchers.IO) { loader() }
        }

    private val readable: SQLiteDatabase get() = dbHelper.readableDatabase
    private val writable: SQLiteDatabase get() = dbHelper.writableDatabase

    // --- Tracks ---
    fun observeAllTracks(): Flow<List<TrackEntity>> = observeQuery { queryTracks("SELECT * FROM tracks ORDER BY addedAtMs DESC") }
    suspend fun getAllTracksOnce(): List<TrackEntity> = withContext(Dispatchers.IO) { queryTracks("SELECT * FROM tracks ORDER BY addedAtMs DESC") }
    suspend fun getTrackById(id: String): TrackEntity? = withContext(Dispatchers.IO) { queryTracks("SELECT * FROM tracks WHERE id = ? LIMIT 1", arrayOf(id)).firstOrNull() }

    suspend fun getTracksByIds(ids: List<String>): List<TrackEntity> = withContext(Dispatchers.IO) {
        if (ids.isEmpty()) return@withContext emptyList()
        val placeholders = ids.joinToString(",") { "?" }
        queryTracks("SELECT * FROM tracks WHERE id IN ($placeholders)", ids.toTypedArray())
    }

    fun observeFavorites(): Flow<List<TrackEntity>> = observeQuery { queryTracks("SELECT * FROM tracks WHERE isFavorite = 1 ORDER BY lastPlayedAtMs DESC, title ASC") }
    fun observeOfflineDownloads(): Flow<List<TrackEntity>> = observeQuery { queryTracks("SELECT * FROM tracks WHERE offlinePath IS NOT NULL AND offlinePath != '' ORDER BY title ASC") }
    fun observeRecentlyPlayed(): Flow<List<TrackEntity>> = observeQuery { queryTracks("SELECT * FROM tracks WHERE lastPlayedAtMs > 0 ORDER BY lastPlayedAtMs DESC LIMIT 50") }
    fun observeMostPlayed(): Flow<List<TrackEntity>> = observeQuery { queryTracks("SELECT * FROM tracks WHERE playCount > 0 ORDER BY playCount DESC, totalListenMs DESC LIMIT 50") }
    fun observeRecentlyAdded(): Flow<List<TrackEntity>> = observeQuery { queryTracks("SELECT * FROM tracks WHERE addedAtMs > 0 ORDER BY addedAtMs DESC LIMIT 40") }
    fun observeMissingArtworkTracks(): Flow<List<TrackEntity>> = observeQuery { queryTracks("SELECT * FROM tracks WHERE artworkUrl = '' ORDER BY title ASC") }
    fun observeTracksByFolder(folderId: String): Flow<List<TrackEntity>> = observeQuery { queryTracks("SELECT * FROM tracks WHERE folderId = ? ORDER BY title ASC", arrayOf(folderId)) }

    suspend fun upsertTracks(tracks: List<TrackEntity>) = withContext(Dispatchers.IO) {
        if (tracks.isEmpty()) return@withContext
        val db = writable
        db.beginTransaction()
        try {
            for (t in tracks) {
                db.insertWithOnConflict("tracks", null, t.toContentValues(), SQLiteDatabase.CONFLICT_REPLACE)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        notifyChanged()
    }

    suspend fun upsertTrack(track: TrackEntity) = upsertTracks(listOf(track))
    suspend fun updateTrack(track: TrackEntity) = upsertTrack(track)

    suspend fun deleteTrackById(trackId: String) = withContext(Dispatchers.IO) {
        writable.delete("tracks", "id = ?", arrayOf(trackId))
        notifyChanged()
    }

    suspend fun deleteTracksByFolder(folderId: String) = withContext(Dispatchers.IO) {
        writable.delete("tracks", "folderId = ?", arrayOf(folderId))
        notifyChanged()
    }

    suspend fun setFavorite(trackId: String, fav: Boolean) = withContext(Dispatchers.IO) {
        writable.execSQL("UPDATE tracks SET isFavorite = ? WHERE id = ?", arrayOf(if (fav) 1 else 0, trackId))
        notifyChanged()
    }

    suspend fun setRating(trackId: String, rating: Int) = withContext(Dispatchers.IO) {
        writable.execSQL("UPDATE tracks SET rating = ? WHERE id = ?", arrayOf(rating, trackId))
        notifyChanged()
    }

    suspend fun recordTrackPlay(trackId: String, listenMs: Long, nowMs: Long) = withContext(Dispatchers.IO) {
        writable.execSQL(
            "UPDATE tracks SET playCount = playCount + 1, totalListenMs = totalListenMs + ?, lastPlayedAtMs = ? WHERE id = ?",
            arrayOf(listenMs, nowMs, trackId)
        )
        notifyChanged()
    }

    suspend fun addListenTime(trackId: String, listenMs: Long) = withContext(Dispatchers.IO) {
        writable.execSQL("UPDATE tracks SET totalListenMs = totalListenMs + ? WHERE id = ?", arrayOf(listenMs, trackId))
        notifyChanged()
    }

    suspend fun setOfflineFile(trackId: String, path: String?, sizeBytes: Long) = withContext(Dispatchers.IO) {
        val cv = ContentValues().apply {
            if (path == null) putNull("offlinePath") else put("offlinePath", path)
            put("offlineSizeBytes", sizeBytes)
        }
        writable.update("tracks", cv, "id = ?", arrayOf(trackId))
        notifyChanged()
    }

    suspend fun setArtworkUrl(trackId: String, artUrl: String) = withContext(Dispatchers.IO) {
        writable.execSQL("UPDATE tracks SET artworkUrl = ? WHERE id = ?", arrayOf(artUrl, trackId))
        notifyChanged()
    }

    suspend fun setLyrics(trackId: String, lyrics: String) = withContext(Dispatchers.IO) {
        writable.execSQL("UPDATE tracks SET lyricsText = ? WHERE id = ?", arrayOf(lyrics, trackId))
        notifyChanged()
    }

    suspend fun updateTrackMetadata(
        trackId: String,
        title: String,
        artist: String,
        album: String,
        trackNum: Int,
        year: Int,
        genre: String
    ) = withContext(Dispatchers.IO) {
        val cv = ContentValues().apply {
            put("title", title); put("artist", artist); put("album", album)
            put("trackNumber", trackNum); put("year", year); put("genre", genre)
        }
        writable.update("tracks", cv, "id = ?", arrayOf(trackId))
        notifyChanged()
    }

    suspend fun updateTrackAudioSpecs(trackId: String, codec: String, bitrate: Int, sampleRate: Int, channels: Int) = withContext(Dispatchers.IO) {
        val cv = ContentValues().apply {
            put("codec", codec); put("bitrateKbps", bitrate); put("sampleRateHz", sampleRate); put("channels", channels)
        }
        writable.update("tracks", cv, "id = ?", arrayOf(trackId))
        notifyChanged()
    }

    // --- Folders ---
    fun observeFolders(): Flow<List<FolderSourceEntity>> = observeQuery { queryFolders() }
    suspend fun getFoldersOnce(): List<FolderSourceEntity> = withContext(Dispatchers.IO) { queryFolders() }

    suspend fun upsertFolder(folder: FolderSourceEntity) = withContext(Dispatchers.IO) {
        val cv = ContentValues().apply {
            put("id", folder.id); put("name", folder.name); put("sourceType", folder.sourceType)
            put("uriOrUrl", folder.uriOrUrl); put("trackCount", folder.trackCount)
            put("lastSyncedAtMs", folder.lastSyncedAtMs)
            if (folder.lastError == null) putNull("lastError") else put("lastError", folder.lastError)
            put("addedAtMs", folder.addedAtMs)
        }
        writable.insertWithOnConflict("folders", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
        notifyChanged()
    }

    suspend fun deleteFolder(folderId: String) = withContext(Dispatchers.IO) {
        writable.delete("folders", "id = ?", arrayOf(folderId))
        notifyChanged()
    }

    // --- Playlists & Smart Playlists ---
    fun observePlaylists(): Flow<List<PlaylistEntity>> = observeQuery { queryPlaylists() }
    suspend fun getPlaylistsOnce(): List<PlaylistEntity> = withContext(Dispatchers.IO) { queryPlaylists() }

    suspend fun upsertPlaylist(playlist: PlaylistEntity) = withContext(Dispatchers.IO) {
        val cv = ContentValues().apply {
            put("id", playlist.id); put("name", playlist.name); put("description", playlist.description)
            put("coverArtworkUrl", playlist.coverArtworkUrl); put("createdAtMs", playlist.createdAtMs)
            put("updatedAtMs", playlist.updatedAtMs)
        }
        writable.insertWithOnConflict("playlists", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
        notifyChanged()
    }

    suspend fun deletePlaylist(playlistId: String) = withContext(Dispatchers.IO) {
        writable.delete("playlists", "id = ?", arrayOf(playlistId))
        notifyChanged()
    }

    fun observePlaylistRefs(playlistId: String): Flow<List<PlaylistTrackCrossRef>> = observeQuery { queryPlaylistRefs(playlistId) }
    fun observeAllPlaylistRefs(): Flow<List<PlaylistTrackCrossRef>> = observeQuery { queryPlaylistRefs(null) }
    suspend fun getPlaylistRefsOnce(playlistId: String): List<PlaylistTrackCrossRef> = withContext(Dispatchers.IO) { queryPlaylistRefs(playlistId) }

    suspend fun clearPlaylistTracks(playlistId: String) = withContext(Dispatchers.IO) {
        writable.delete("playlist_tracks", "playlistId = ?", arrayOf(playlistId))
        notifyChanged()
    }

    suspend fun replacePlaylistTracks(playlistId: String, trackIds: List<String>) = withContext(Dispatchers.IO) {
        val db = writable
        val now = System.currentTimeMillis()
        db.beginTransaction()
        try {
            db.delete("playlist_tracks", "playlistId = ?", arrayOf(playlistId))
            trackIds.forEachIndexed { idx, tid ->
                val cv = ContentValues().apply {
                    put("playlistId", playlistId); put("trackId", tid); put("position", idx); put("addedAtMs", now)
                }
                db.insertWithOnConflict("playlist_tracks", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        notifyChanged()
    }

    fun observeSmartPlaylists(): Flow<List<SmartPlaylistEntity>> = observeQuery { querySmartPlaylists() }
    suspend fun getSmartPlaylistsOnce(): List<SmartPlaylistEntity> = withContext(Dispatchers.IO) { querySmartPlaylists() }

    suspend fun upsertSmartPlaylist(smart: SmartPlaylistEntity) = withContext(Dispatchers.IO) {
        val cv = ContentValues().apply {
            put("id", smart.id); put("name", smart.name); put("rulesJson", smart.rulesJson)
            put("matchAll", if (smart.matchAll) 1 else 0); put("maxTracks", smart.maxTracks)
            put("createdAtMs", smart.createdAtMs)
        }
        writable.insertWithOnConflict("smart_playlists", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
        notifyChanged()
    }

    suspend fun deleteSmartPlaylist(id: String) = withContext(Dispatchers.IO) {
        writable.delete("smart_playlists", "id = ?", arrayOf(id))
        notifyChanged()
    }

    // --- Persisted Queue ---
    fun observeQueueItems(): Flow<List<QueueItemEntity>> = observeQuery { queryQueueItems() }
    suspend fun getQueueItemsOnce(): List<QueueItemEntity> = withContext(Dispatchers.IO) { queryQueueItems() }

    suspend fun replaceQueue(trackIds: List<String>) = withContext(Dispatchers.IO) {
        val db = writable
        db.beginTransaction()
        try {
            db.delete("queue_items", null, null)
            trackIds.forEachIndexed { idx, tid ->
                val cv = ContentValues().apply { put("position", idx); put("trackId", tid) }
                db.insertWithOnConflict("queue_items", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        notifyChanged()
    }

    // --- Play History ---
    fun observeHistory(): Flow<List<PlayHistoryEntity>> = observeQuery { queryHistory() }

    suspend fun insertHistory(entry: PlayHistoryEntity) = withContext(Dispatchers.IO) {
        val cv = ContentValues().apply {
            put("trackId", entry.trackId); put("title", entry.title); put("artist", entry.artist)
            put("album", entry.album); put("artworkUrl", entry.artworkUrl)
            put("durationListenedMs", entry.durationListenedMs); put("playedAtMs", entry.playedAtMs)
        }
        writable.insert("play_history", null, cv)
        notifyChanged()
    }

    suspend fun clearHistory() = withContext(Dispatchers.IO) {
        writable.delete("play_history", null, null)
        notifyChanged()
    }

    // --- Track Bookmarks ---
    fun observeBookmarksForTrack(trackId: String): Flow<List<TrackBookmarkEntity>> = observeQuery { queryBookmarks(trackId) }
    suspend fun getAllBookmarksOnce(): List<TrackBookmarkEntity> = withContext(Dispatchers.IO) { queryBookmarks(null) }

    suspend fun insertBookmark(bookmark: TrackBookmarkEntity) = withContext(Dispatchers.IO) {
        val cv = ContentValues().apply {
            put("trackId", bookmark.trackId); put("positionMs", bookmark.positionMs)
            put("label", bookmark.label); put("createdAtMs", bookmark.createdAtMs)
        }
        writable.insert("track_bookmarks", null, cv)
        notifyChanged()
    }

    suspend fun deleteBookmark(bookmarkId: Long) = withContext(Dispatchers.IO) {
        writable.delete("track_bookmarks", "id = ?", arrayOf(bookmarkId.toString()))
        notifyChanged()
    }

    // --- Stall Diagnostics ---
    fun observeStallEvents(): Flow<List<StallEventEntity>> = observeQuery { queryStalls() }

    suspend fun insertStallEvent(event: StallEventEntity): Long = withContext(Dispatchers.IO) {
        val cv = ContentValues().apply {
            put("timestampMs", event.timestampMs); put("trackId", event.trackId); put("trackTitle", event.trackTitle)
            put("positionMs", event.positionMs); put("networkType", event.networkType)
            put("bufferedAheadMs", event.bufferedAheadMs); put("recoveryDurationMs", event.recoveryDurationMs)
            put("detail", event.detail)
        }
        val rowId = writable.insert("stall_events", null, cv)
        notifyChanged()
        rowId
    }

    suspend fun updateStallRecovery(id: Long, recoveryMs: Long, detail: String) = withContext(Dispatchers.IO) {
        val cv = ContentValues().apply { put("recoveryDurationMs", recoveryMs); put("detail", detail) }
        writable.update("stall_events", cv, "id = ?", arrayOf(id.toString()))
        notifyChanged()
    }

    suspend fun clearStallEvents() = withContext(Dispatchers.IO) {
        writable.delete("stall_events", null, null)
        notifyChanged()
    }

    // --- Conversion Jobs ---
    fun observeConversionJobs(): Flow<List<ConversionJobEntity>> = observeQuery { queryConversionJobs(false) }
    suspend fun getPendingConversionJobsOnce(): List<ConversionJobEntity> = withContext(Dispatchers.IO) { queryConversionJobs(true) }

    suspend fun upsertConversionJob(job: ConversionJobEntity) = withContext(Dispatchers.IO) {
        val cv = ContentValues().apply {
            put("id", job.id); put("sourceUrl", job.sourceUrl); put("title", job.title); put("artist", job.artist)
            put("format", job.format); put("bitrateKbps", job.bitrateKbps)
            if (job.targetPlaylistId == null) putNull("targetPlaylistId") else put("targetPlaylistId", job.targetPlaylistId)
            put("status", job.status); put("progressPct", job.progressPct); put("engineUsed", job.engineUsed)
            if (job.outputTrackId == null) putNull("outputTrackId") else put("outputTrackId", job.outputTrackId)
            if (job.errorMessage == null) putNull("errorMessage") else put("errorMessage", job.errorMessage)
            put("createdAtMs", job.createdAtMs); put("updatedAtMs", job.updatedAtMs)
        }
        writable.insertWithOnConflict("conversion_jobs", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
        notifyChanged()
    }

    suspend fun updateConversionJobStatus(
        id: String,
        status: String,
        progress: Int,
        engine: String,
        err: String?,
        outId: String?,
        now: Long = System.currentTimeMillis()
    ) = withContext(Dispatchers.IO) {
        val cv = ContentValues().apply {
            put("status", status); put("progressPct", progress); put("engineUsed", engine)
            if (err == null) putNull("errorMessage") else put("errorMessage", err)
            if (outId == null) putNull("outputTrackId") else put("outputTrackId", outId)
            put("updatedAtMs", now)
        }
        writable.update("conversion_jobs", cv, "id = ?", arrayOf(id))
        notifyChanged()
    }

    suspend fun clearFinishedConversionJobs() = withContext(Dispatchers.IO) {
        writable.delete("conversion_jobs", "status IN ('completed', 'failed', 'cancelled')", null)
        notifyChanged()
    }

    // --- Internal Cursor Readers ---
    private fun queryTracks(sql: String, args: Array<String>? = null): List<TrackEntity> {
        val out = ArrayList<TrackEntity>()
        readable.rawQuery(sql, args).use { c ->
            while (c.moveToNext()) out.add(c.toTrackEntity())
        }
        return out
    }

    private fun queryFolders(): List<FolderSourceEntity> {
        val out = ArrayList<FolderSourceEntity>()
        readable.rawQuery("SELECT * FROM folders ORDER BY addedAtMs DESC", null).use { c ->
            while (c.moveToNext()) {
                out.add(
                    FolderSourceEntity(
                        id = c.str("id"),
                        name = c.str("name"),
                        sourceType = c.str("sourceType"),
                        uriOrUrl = c.str("uriOrUrl"),
                        trackCount = c.i("trackCount"),
                        lastSyncedAtMs = c.l("lastSyncedAtMs"),
                        lastError = c.strOrNull("lastError"),
                        addedAtMs = c.l("addedAtMs")
                    )
                )
            }
        }
        return out
    }

    private fun queryPlaylists(): List<PlaylistEntity> {
        val out = ArrayList<PlaylistEntity>()
        readable.rawQuery("SELECT * FROM playlists ORDER BY updatedAtMs DESC", null).use { c ->
            while (c.moveToNext()) {
                out.add(
                    PlaylistEntity(
                        id = c.str("id"), name = c.str("name"), description = c.str("description"),
                        coverArtworkUrl = c.str("coverArtworkUrl"), createdAtMs = c.l("createdAtMs"),
                        updatedAtMs = c.l("updatedAtMs")
                    )
                )
            }
        }
        return out
    }

    private fun queryPlaylistRefs(playlistId: String?): List<PlaylistTrackCrossRef> {
        val out = ArrayList<PlaylistTrackCrossRef>()
        val sql = if (playlistId != null) {
            "SELECT * FROM playlist_tracks WHERE playlistId = ? ORDER BY position ASC"
        } else {
            "SELECT * FROM playlist_tracks ORDER BY playlistId, position ASC"
        }
        val args = if (playlistId != null) arrayOf(playlistId) else null
        readable.rawQuery(sql, args).use { c ->
            while (c.moveToNext()) {
                out.add(PlaylistTrackCrossRef(c.str("playlistId"), c.str("trackId"), c.i("position"), c.l("addedAtMs")))
            }
        }
        return out
    }

    private fun querySmartPlaylists(): List<SmartPlaylistEntity> {
        val out = ArrayList<SmartPlaylistEntity>()
        readable.rawQuery("SELECT * FROM smart_playlists ORDER BY createdAtMs DESC", null).use { c ->
            while (c.moveToNext()) {
                out.add(
                    SmartPlaylistEntity(
                        id = c.str("id"), name = c.str("name"), rulesJson = c.str("rulesJson"),
                        matchAll = c.i("matchAll") != 0, maxTracks = c.i("maxTracks"), createdAtMs = c.l("createdAtMs")
                    )
                )
            }
        }
        return out
    }

    private fun queryQueueItems(): List<QueueItemEntity> {
        val out = ArrayList<QueueItemEntity>()
        readable.rawQuery("SELECT * FROM queue_items ORDER BY position ASC", null).use { c ->
            while (c.moveToNext()) out.add(QueueItemEntity(c.i("position"), c.str("trackId")))
        }
        return out
    }

    private fun queryHistory(): List<PlayHistoryEntity> {
        val out = ArrayList<PlayHistoryEntity>()
        readable.rawQuery("SELECT * FROM play_history ORDER BY playedAtMs DESC LIMIT 200", null).use { c ->
            while (c.moveToNext()) {
                out.add(
                    PlayHistoryEntity(
                        id = c.l("id"), trackId = c.str("trackId"), title = c.str("title"),
                        artist = c.str("artist"), album = c.str("album"), artworkUrl = c.str("artworkUrl"),
                        durationListenedMs = c.l("durationListenedMs"), playedAtMs = c.l("playedAtMs")
                    )
                )
            }
        }
        return out
    }

    private fun queryBookmarks(trackId: String?): List<TrackBookmarkEntity> {
        val out = ArrayList<TrackBookmarkEntity>()
        val sql = if (trackId != null) "SELECT * FROM track_bookmarks WHERE trackId = ? ORDER BY positionMs ASC"
        else "SELECT * FROM track_bookmarks ORDER BY createdAtMs DESC"
        val args = if (trackId != null) arrayOf(trackId) else null
        readable.rawQuery(sql, args).use { c ->
            while (c.moveToNext()) {
                out.add(TrackBookmarkEntity(c.l("id"), c.str("trackId"), c.l("positionMs"), c.str("label"), c.l("createdAtMs")))
            }
        }
        return out
    }

    private fun queryStalls(): List<StallEventEntity> {
        val out = ArrayList<StallEventEntity>()
        readable.rawQuery("SELECT * FROM stall_events ORDER BY timestampMs DESC LIMIT 200", null).use { c ->
            while (c.moveToNext()) {
                out.add(
                    StallEventEntity(
                        id = c.l("id"), timestampMs = c.l("timestampMs"), trackId = c.str("trackId"),
                        trackTitle = c.str("trackTitle"), positionMs = c.l("positionMs"),
                        networkType = c.str("networkType"), bufferedAheadMs = c.l("bufferedAheadMs"),
                        recoveryDurationMs = c.l("recoveryDurationMs"), detail = c.str("detail")
                    )
                )
            }
        }
        return out
    }

    private fun queryConversionJobs(pendingOnly: Boolean): List<ConversionJobEntity> {
        val out = ArrayList<ConversionJobEntity>()
        val sql = if (pendingOnly) "SELECT * FROM conversion_jobs WHERE status IN ('queued', 'running') ORDER BY createdAtMs ASC"
        else "SELECT * FROM conversion_jobs ORDER BY createdAtMs ASC"
        readable.rawQuery(sql, null).use { c ->
            while (c.moveToNext()) {
                out.add(
                    ConversionJobEntity(
                        id = c.str("id"), sourceUrl = c.str("sourceUrl"), title = c.str("title"),
                        artist = c.str("artist"), format = c.str("format"), bitrateKbps = c.i("bitrateKbps"),
                        targetPlaylistId = c.strOrNull("targetPlaylistId"), status = c.str("status"),
                        progressPct = c.i("progressPct"), engineUsed = c.str("engineUsed"),
                        outputTrackId = c.strOrNull("outputTrackId"), errorMessage = c.strOrNull("errorMessage"),
                        createdAtMs = c.l("createdAtMs"), updatedAtMs = c.l("updatedAtMs")
                    )
                )
            }
        }
        return out
    }

    private fun TrackEntity.toContentValues(): ContentValues = ContentValues().apply {
        put("id", id); put("title", title); put("artist", artist); put("album", album)
        put("trackNumber", trackNumber); put("year", year); put("genre", genre)
        put("durationMs", durationMs); put("fileName", fileName); put("sizeBytes", sizeBytes)
        put("mimeType", mimeType); put("folderId", folderId); put("folderName", folderName)
        put("streamUrl", streamUrl); put("localUri", localUri)
        if (offlinePath == null) putNull("offlinePath") else put("offlinePath", offlinePath)
        put("offlineSizeBytes", offlineSizeBytes); put("artworkUrl", artworkUrl); put("sourceType", sourceType)
        if (driveFileId == null) putNull("driveFileId") else put("driveFileId", driveFileId)
        put("codec", codec); put("bitrateKbps", bitrateKbps); put("sampleRateHz", sampleRateHz)
        put("channels", channels); put("lyricsText", lyricsText); put("isFavorite", if (isFavorite) 1 else 0)
        put("rating", rating); put("playCount", playCount); put("totalListenMs", totalListenMs)
        put("lastPlayedAtMs", lastPlayedAtMs); put("addedAtMs", addedAtMs); put("contentHash", contentHash)
    }

    private fun Cursor.toTrackEntity(): TrackEntity = TrackEntity(
        id = str("id"), title = str("title"), artist = str("artist"), album = str("album"),
        trackNumber = i("trackNumber"), year = i("year"), genre = str("genre"),
        durationMs = l("durationMs"), fileName = str("fileName"), sizeBytes = l("sizeBytes"),
        mimeType = str("mimeType"), folderId = str("folderId"), folderName = str("folderName"),
        streamUrl = str("streamUrl"), localUri = str("localUri"), offlinePath = strOrNull("offlinePath"),
        offlineSizeBytes = l("offlineSizeBytes"), artworkUrl = str("artworkUrl"), sourceType = str("sourceType"),
        driveFileId = strOrNull("driveFileId"), codec = str("codec"), bitrateKbps = i("bitrateKbps"),
        sampleRateHz = i("sampleRateHz"), channels = i("channels"), lyricsText = str("lyricsText"),
        isFavorite = i("isFavorite") != 0, rating = i("rating"), playCount = i("playCount"),
        totalListenMs = l("totalListenMs"), lastPlayedAtMs = l("lastPlayedAtMs"),
        addedAtMs = l("addedAtMs"), contentHash = str("contentHash")
    )

    private fun Cursor.str(col: String): String = getString(getColumnIndexOrThrow(col)) ?: ""
    private fun Cursor.strOrNull(col: String): String? {
        val idx = getColumnIndexOrThrow(col)
        return if (isNull(idx)) null else getString(idx)
    }
    private fun Cursor.i(col: String): Int = getInt(getColumnIndexOrThrow(col))
    private fun Cursor.l(col: String): Long = getLong(getColumnIndexOrThrow(col))
}
