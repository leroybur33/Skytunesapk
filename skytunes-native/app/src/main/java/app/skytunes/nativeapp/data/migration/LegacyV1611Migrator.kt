package app.skytunes.nativeapp.data.migration

import android.content.Context
import app.skytunes.nativeapp.data.db.SkyTunesDao
import app.skytunes.nativeapp.data.db.TrackEntity
import app.skytunes.nativeapp.data.prefs.SettingsStore
import org.json.JSONObject
import java.io.File

data class LegacyMigrationReport(
    val migratedQueueTracks: Int,
    val migratedPlaybackPrefs: Boolean,
    val migratedEqSettings: Boolean,
    val migratedYtDlpMeta: Boolean,
    val requiresDriveReSignIn: Boolean,
    val summary: String
)

/**
 * Pure parser for v1.6.11 skytunes_audio_state.json so migration logic is 100% unit-testable on JVM.
 */
object LegacyStateParser {
    data class ParsedAudioState(
        val queueIndex: Int,
        val positionMs: Long,
        val crossfadeSeconds: Int,
        val shuffleEnabled: Boolean,
        val repeatMode: String,
        val eqEnabled: Boolean,
        val eqGains: List<Float>,
        val normalizationEnabled: Boolean,
        val tracks: List<TrackEntity>
    )

    fun parseAudioStateJson(raw: String): ParsedAudioState? {
        if (raw.isBlank()) return null
        return try {
            val obj = JSONObject(raw)
            val qArr = obj.optJSONArray("queue")
            val tracks = mutableListOf<TrackEntity>()
            if (qArr != null) {
                for (i in 0 until qArr.length()) {
                    val item = qArr.optJSONObject(i) ?: continue
                    val rawStreamUrl = item.optString("streamUrl", "").trim()
                    val explicitFileId = item.optString("fileId", "").trim().takeIf { it.isNotEmpty() }
                    val driveId = explicitFileId
                        ?: Regex("[?&]fileId=([^&]+)").find(rawStreamUrl)?.groupValues?.getOrNull(1)
                        ?: Regex("/api/drive/(?:auth-)?stream/([^/?]+)").find(rawStreamUrl)?.groupValues?.getOrNull(1)
                    val resolvedStreamUrl = when {
                        driveId != null -> "https://www.googleapis.com/drive/v3/files/$driveId?alt=media"
                        rawStreamUrl.isNotEmpty() -> rawStreamUrl
                        else -> continue
                    }
                    val id = item.optString("id", "migrated_$i")
                    val durSec = if (item.has("durationSec")) item.optDouble("durationSec", 0.0) else item.optDouble("duration", 0.0)
                    val artUrl = item.optString("artworkUrl", "").ifBlank { item.optString("coverUrl", "") }
                    tracks += TrackEntity(
                        id = id,
                        title = item.optString("title", "Untitled Track"),
                        artist = item.optString("artist", "Unknown Artist"),
                        album = item.optString("album", "SkyTunes"),
                        durationMs = Math.round(durSec * 1000.0),
                        streamUrl = resolvedStreamUrl,
                        artworkUrl = artUrl,
                        sourceType = if (driveId != null) "drive-public" else item.optString("sourceType", "local"),
                        driveFileId = driveId
                    )
                }
            }
            val gains = mutableListOf<Float>()
            val eqArr = obj.optJSONArray("eqGains")
            if (eqArr != null && eqArr.length() == 10) {
                for (i in 0 until 10) {
                    gains += eqArr.optDouble(i, 0.0).toFloat().coerceIn(-12f, 12f)
                }
            }
            val posMs = if (obj.has("positionMs")) {
                obj.optLong("positionMs", 0L)
            } else {
                Math.round(obj.optDouble("currentTime", 0.0) * 1000.0)
            }.coerceAtLeast(0L)
            val qIdx = if (obj.has("queueIndex")) obj.optInt("queueIndex", 0) else obj.optInt("currentIndex", 0)
            val shuffle = if (obj.has("shuffleEnabled")) obj.optBoolean("shuffleEnabled", false) else obj.optBoolean("shuffle", false)
            ParsedAudioState(
                queueIndex = qIdx.coerceAtLeast(0),
                positionMs = posMs,
                crossfadeSeconds = obj.optInt("crossfadeSeconds", 0).coerceIn(0, 12),
                shuffleEnabled = shuffle,
                repeatMode = obj.optString("repeatMode", "all").takeIf { it in setOf("off", "all", "one") } ?: "all",
                eqEnabled = obj.optBoolean("eqEnabled", false),
                eqGains = if (gains.size == 10) gains else List(10) { 0f },
                // Always keep normalization OFF unless explicitly true in persisted state; never force ON
                normalizationEnabled = obj.optBoolean("normalizationEnabled", false),
                tracks = tracks
            )
        } catch (_: Throwable) {
            null
        }
    }
}

/**
 * One-time safe migration from v1.6.11 on-device internal files into Room + DataStore.
 * Never deletes legacy files so rollback to v1.6.11 remains safe.
 */
class LegacyV1611Migrator(
    private val context: Context,
    private val dao: SkyTunesDao,
    private val settingsStore: SettingsStore
) {
    suspend fun migrateIfNeeded(): LegacyMigrationReport? {
        val current = settingsStore.current()
        if (current.legacyMigrationCompleted) return null

        var migratedQueue = 0
        var migratedPlayback = false
        var migratedEq = false
        var migratedYtDlp = false

        // 1. Migrate skytunes_audio_state.json (queue, position, crossfade, shuffle/repeat, EQ)
        val audioStateFile = File(context.filesDir, "skytunes_audio_state.json")
        if (audioStateFile.exists()) {
            val parsed = runCatching { LegacyStateParser.parseAudioStateJson(audioStateFile.readText()) }.getOrNull()
            if (parsed != null) {
                if (parsed.tracks.isNotEmpty()) {
                    dao.upsertTracks(parsed.tracks)
                    dao.replaceQueue(parsed.tracks.map { it.id })
                    migratedQueue = parsed.tracks.size
                }
                settingsStore.update { s ->
                    s.copy(
                        lastQueueIndex = parsed.queueIndex.coerceAtMost((parsed.tracks.size - 1).coerceAtLeast(0)),
                        lastPositionMs = parsed.positionMs,
                        crossfadeSeconds = parsed.crossfadeSeconds,
                        shuffleEnabled = parsed.shuffleEnabled,
                        repeatMode = parsed.repeatMode,
                        eqEnabled = parsed.eqEnabled,
                        eqGainsDb = parsed.eqGains,
                        normalizationEnabled = parsed.normalizationEnabled
                    )
                }
                migratedPlayback = true
                migratedEq = true
            }
        }

        // 2. Migrate yt-dlp metadata prefs if present
        val ytdlpPrefs = context.getSharedPreferences("skytunes_ytdlp_prefs", Context.MODE_PRIVATE)
        val oldVer = ytdlpPrefs.getString("ytdlp_version", "") ?: ""
        val oldUpdated = ytdlpPrefs.getLong("ytdlp_last_updated_ms", 0L)
        if (oldVer.isNotBlank() || oldUpdated > 0L) {
            settingsStore.update { s ->
                s.copy(
                    ytDlpVersion = oldVer.ifBlank { s.ytDlpVersion },
                    ytDlpLastUpdatedMs = if (oldUpdated > 0L) oldUpdated else s.ytDlpLastUpdatedMs
                )
            }
            migratedYtDlp = true
        }

        val summary = buildString {
            if (migratedQueue > 0 || migratedPlayback || migratedYtDlp) {
                append("Migrated from v1.6.11: ")
                append("$migratedQueue queue track(s)")
                if (migratedEq) append(", EQ/playback settings")
                if (migratedYtDlp) append(", yt-dlp state")
                append(". Google Drive OAuth session requires one-tap re-sign-in in Settings.")
            } else {
                append("Fresh native install (no v1.6.11 state files found on device).")
            }
        }

        settingsStore.update { it.copy(legacyMigrationCompleted = true, legacyMigrationSummary = summary) }
        return LegacyMigrationReport(
            migratedQueueTracks = migratedQueue,
            migratedPlaybackPrefs = migratedPlayback,
            migratedEqSettings = migratedEq,
            migratedYtDlpMeta = migratedYtDlp,
            requiresDriveReSignIn = true,
            summary = summary
        )
    }
}
