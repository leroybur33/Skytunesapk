package app.skytunes.nativeapp.data.db

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper

/**
 * Native Android SQLiteOpenHelper database (WAL mode + indexed columns) for SkyTunes Native.
 * Opens instantaneously on cold start with zero annotation-processing overhead.
 */
class SkyTunesDatabase private constructor(context: Context) :
    SQLiteOpenHelper(context.applicationContext, "skytunes_native.db", null, 1) {

    private val daoInstance by lazy { SkyTunesDao(this) }

    fun dao(): SkyTunesDao = daoInstance

    override fun onConfigure(db: SQLiteDatabase) {
        super.onConfigure(db)
        db.enableWriteAheadLogging()
    }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS tracks (
                id TEXT PRIMARY KEY NOT NULL,
                title TEXT NOT NULL,
                artist TEXT NOT NULL,
                album TEXT NOT NULL,
                trackNumber INTEGER NOT NULL DEFAULT 0,
                year INTEGER NOT NULL DEFAULT 0,
                genre TEXT NOT NULL DEFAULT '',
                durationMs INTEGER NOT NULL DEFAULT 0,
                fileName TEXT NOT NULL DEFAULT '',
                sizeBytes INTEGER NOT NULL DEFAULT 0,
                mimeType TEXT NOT NULL DEFAULT 'audio/mpeg',
                folderId TEXT NOT NULL DEFAULT '',
                folderName TEXT NOT NULL DEFAULT '',
                streamUrl TEXT NOT NULL DEFAULT '',
                localUri TEXT NOT NULL DEFAULT '',
                offlinePath TEXT,
                offlineSizeBytes INTEGER NOT NULL DEFAULT 0,
                artworkUrl TEXT NOT NULL DEFAULT '',
                sourceType TEXT NOT NULL DEFAULT 'local',
                driveFileId TEXT,
                codec TEXT NOT NULL DEFAULT '',
                bitrateKbps INTEGER NOT NULL DEFAULT 0,
                sampleRateHz INTEGER NOT NULL DEFAULT 0,
                channels INTEGER NOT NULL DEFAULT 0,
                lyricsText TEXT NOT NULL DEFAULT '',
                isFavorite INTEGER NOT NULL DEFAULT 0,
                rating INTEGER NOT NULL DEFAULT 0,
                playCount INTEGER NOT NULL DEFAULT 0,
                totalListenMs INTEGER NOT NULL DEFAULT 0,
                lastPlayedAtMs INTEGER NOT NULL DEFAULT 0,
                addedAtMs INTEGER NOT NULL DEFAULT 0,
                contentHash TEXT NOT NULL DEFAULT ''
            )
            """.trimIndent()
        )
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_tracks_folder ON tracks(folderId)")
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_tracks_artist ON tracks(artist)")
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_tracks_album ON tracks(album)")
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_tracks_fav ON tracks(isFavorite)")
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_tracks_plays ON tracks(playCount)")
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_tracks_last_played ON tracks(lastPlayedAtMs)")
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_tracks_offline ON tracks(offlinePath)")

        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS folders (
                id TEXT PRIMARY KEY NOT NULL,
                name TEXT NOT NULL,
                sourceType TEXT NOT NULL,
                uriOrUrl TEXT NOT NULL,
                trackCount INTEGER NOT NULL DEFAULT 0,
                lastSyncedAtMs INTEGER NOT NULL DEFAULT 0,
                lastError TEXT,
                addedAtMs INTEGER NOT NULL DEFAULT 0
            )
            """.trimIndent()
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS playlists (
                id TEXT PRIMARY KEY NOT NULL,
                name TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                coverArtworkUrl TEXT NOT NULL DEFAULT '',
                createdAtMs INTEGER NOT NULL DEFAULT 0,
                updatedAtMs INTEGER NOT NULL DEFAULT 0
            )
            """.trimIndent()
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS playlist_tracks (
                playlistId TEXT NOT NULL,
                trackId TEXT NOT NULL,
                position INTEGER NOT NULL,
                addedAtMs INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (playlistId, position)
            )
            """.trimIndent()
        )
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_pt_pl ON playlist_tracks(playlistId)")
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_pt_trk ON playlist_tracks(trackId)")

        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS smart_playlists (
                id TEXT PRIMARY KEY NOT NULL,
                name TEXT NOT NULL,
                rulesJson TEXT NOT NULL,
                matchAll INTEGER NOT NULL DEFAULT 1,
                maxTracks INTEGER NOT NULL DEFAULT 100,
                createdAtMs INTEGER NOT NULL DEFAULT 0
            )
            """.trimIndent()
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS queue_items (
                position INTEGER PRIMARY KEY NOT NULL,
                trackId TEXT NOT NULL
            )
            """.trimIndent()
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS play_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                trackId TEXT NOT NULL,
                title TEXT NOT NULL,
                artist TEXT NOT NULL,
                album TEXT NOT NULL,
                artworkUrl TEXT NOT NULL,
                durationListenedMs INTEGER NOT NULL,
                playedAtMs INTEGER NOT NULL
            )
            """.trimIndent()
        )
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_hist_played ON play_history(playedAtMs)")

        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS track_bookmarks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                trackId TEXT NOT NULL,
                positionMs INTEGER NOT NULL,
                label TEXT NOT NULL,
                createdAtMs INTEGER NOT NULL
            )
            """.trimIndent()
        )
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_bm_track ON track_bookmarks(trackId)")

        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS stall_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestampMs INTEGER NOT NULL,
                trackId TEXT NOT NULL,
                trackTitle TEXT NOT NULL,
                positionMs INTEGER NOT NULL,
                networkType TEXT NOT NULL,
                bufferedAheadMs INTEGER NOT NULL,
                recoveryDurationMs INTEGER NOT NULL DEFAULT 0,
                detail TEXT NOT NULL DEFAULT ''
            )
            """.trimIndent()
        )
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_stalls_ts ON stall_events(timestampMs)")

        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS conversion_jobs (
                id TEXT PRIMARY KEY NOT NULL,
                sourceUrl TEXT NOT NULL,
                title TEXT NOT NULL,
                artist TEXT NOT NULL DEFAULT '',
                format TEXT NOT NULL DEFAULT 'mp3',
                bitrateKbps INTEGER NOT NULL DEFAULT 320,
                targetPlaylistId TEXT,
                status TEXT NOT NULL DEFAULT 'queued',
                progressPct INTEGER NOT NULL DEFAULT 0,
                engineUsed TEXT NOT NULL DEFAULT 'yt-dlp',
                outputTrackId TEXT,
                errorMessage TEXT,
                createdAtMs INTEGER NOT NULL DEFAULT 0,
                updatedAtMs INTEGER NOT NULL DEFAULT 0
            )
            """.trimIndent()
        )
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_conv_created ON conversion_jobs(createdAtMs)")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit

    companion object {
        @Volatile
        private var INSTANCE: SkyTunesDatabase? = null

        fun getInstance(context: Context): SkyTunesDatabase =
            INSTANCE ?: synchronized(this) {
                INSTANCE ?: SkyTunesDatabase(context.applicationContext).also { INSTANCE = it }
            }
    }
}
