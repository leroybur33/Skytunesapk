package app.skytunes.nativeapp.data.db

/**
 * Pure Kotlin SQLite entity models for SkyTunes Native.
 * Backed by native Android SQLiteOpenHelper (WAL mode, indexed tables) with zero KSP overhead.
 */
data class TrackEntity(
    val id: String,
    val title: String,
    val artist: String,
    val album: String,
    val trackNumber: Int = 0,
    val year: Int = 0,
    val genre: String = "",
    val durationMs: Long = 0L,
    val fileName: String = "",
    val sizeBytes: Long = 0L,
    val mimeType: String = "audio/mpeg",
    val folderId: String = "",
    val folderName: String = "",
    val streamUrl: String = "",
    val localUri: String = "",
    val offlinePath: String? = null,
    val offlineSizeBytes: Long = 0L,
    val artworkUrl: String = "",
    val sourceType: String = "local", // "local" | "drive-public" | "drive-oauth" | "converted"
    val driveFileId: String? = null,
    val codec: String = "",
    val bitrateKbps: Int = 0,
    val sampleRateHz: Int = 0,
    val channels: Int = 0,
    val lyricsText: String = "",
    val isFavorite: Boolean = false,
    val rating: Int = 0, // 0..5 stars
    val playCount: Int = 0,
    val totalListenMs: Long = 0L,
    val lastPlayedAtMs: Long = 0L,
    val addedAtMs: Long = System.currentTimeMillis(),
    val contentHash: String = ""
)

data class FolderSourceEntity(
    val id: String,
    val name: String,
    val sourceType: String, // "local-saf" | "drive-public" | "drive-oauth" | "converted"
    val uriOrUrl: String,
    val trackCount: Int = 0,
    val lastSyncedAtMs: Long = 0L,
    val lastError: String? = null,
    val addedAtMs: Long = System.currentTimeMillis()
)

data class PlaylistEntity(
    val id: String,
    val name: String,
    val description: String = "",
    val coverArtworkUrl: String = "",
    val createdAtMs: Long = System.currentTimeMillis(),
    val updatedAtMs: Long = System.currentTimeMillis()
)

data class PlaylistTrackCrossRef(
    val playlistId: String,
    val trackId: String,
    val position: Int,
    val addedAtMs: Long = System.currentTimeMillis()
)

data class SmartPlaylistEntity(
    val id: String,
    val name: String,
    val rulesJson: String, // JSON array of {field, op, value}
    val matchAll: Boolean = true,
    val maxTracks: Int = 100,
    val createdAtMs: Long = System.currentTimeMillis()
)

data class QueueItemEntity(
    val position: Int,
    val trackId: String
)

data class PlayHistoryEntity(
    val id: Long = 0,
    val trackId: String,
    val title: String,
    val artist: String,
    val album: String,
    val artworkUrl: String,
    val durationListenedMs: Long,
    val playedAtMs: Long = System.currentTimeMillis()
)

data class TrackBookmarkEntity(
    val id: Long = 0,
    val trackId: String,
    val positionMs: Long,
    val label: String,
    val createdAtMs: Long = System.currentTimeMillis()
)

data class StallEventEntity(
    val id: Long = 0,
    val timestampMs: Long = System.currentTimeMillis(),
    val trackId: String,
    val trackTitle: String,
    val positionMs: Long,
    val networkType: String,
    val bufferedAheadMs: Long,
    val recoveryDurationMs: Long = 0L,
    val detail: String = ""
)

data class ConversionJobEntity(
    val id: String,
    val sourceUrl: String,
    val title: String,
    val artist: String = "",
    val format: String = "mp3",
    val bitrateKbps: Int = 320,
    val targetPlaylistId: String? = null,
    val status: String = "queued", // "queued" | "running" | "completed" | "failed" | "cancelled"
    val progressPct: Int = 0,
    val engineUsed: String = "yt-dlp", // "server" | "yt-dlp"
    val outputTrackId: String? = null,
    val errorMessage: String? = null,
    val createdAtMs: Long = System.currentTimeMillis(),
    val updatedAtMs: Long = System.currentTimeMillis()
)
