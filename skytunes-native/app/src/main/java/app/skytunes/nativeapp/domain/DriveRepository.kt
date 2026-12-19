package app.skytunes.nativeapp.domain

import app.skytunes.nativeapp.data.db.FolderSourceEntity
import app.skytunes.nativeapp.data.db.SkyTunesDao
import app.skytunes.nativeapp.data.db.TrackEntity
import app.skytunes.nativeapp.data.prefs.SettingsStore
import app.skytunes.nativeapp.player.ExoCacheManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Request
import org.json.JSONObject
import java.net.URLEncoder
import java.util.UUID

/**
 * Pure native Google Drive library indexer (supports both public Drive folder links & signed-in OAuth Bearer folders).
 * Indexes audio files directly into Room so Library opens instantaneously from SQLite.
 */
class DriveRepository(
    private val dao: SkyTunesDao,
    private val settingsStore: SettingsStore
) {
    suspend fun syncDriveFolder(
        rawUrlOrId: String,
        folderLabel: String,
        apiKey: String = ""
    ): Result<Int> = withContext(Dispatchers.IO) {
        val folderId = extractDriveFolderId(rawUrlOrId)
            ?: return@withContext Result.failure(IllegalArgumentException("Enter a valid Google Drive folder URL or folder ID."))

        val token = settingsStore.getDecryptedDriveToken()
        val sourceId = "drive_$folderId"
        val now = System.currentTimeMillis()
        val displayName = folderLabel.ifBlank { "Google Drive Folder" }

        try {
            val discovered = mutableListOf<TrackEntity>()
            var pageToken: String? = null
            var pages = 0

            do {
                pages++
                val q = URLEncoder.encode(
                    "'$folderId' in parents and trashed = false and (mimeType contains 'audio/' or name contains '.mp3' or name contains '.m4a' or name contains '.flac' or name contains '.wav' or name contains '.ogg' or name contains '.opus')",
                    "UTF-8"
                )
                val fields = URLEncoder.encode("nextPageToken,files(id,name,mimeType,size)", "UTF-8")
                val urlBuilder = StringBuilder("https://www.googleapis.com/drive/v3/files?q=$q&fields=$fields&pageSize=200&supportsAllDrives=true&includeItemsFromAllDrives=true")
                if (!pageToken.isNullOrBlank()) {
                    urlBuilder.append("&pageToken=").append(URLEncoder.encode(pageToken, "UTF-8"))
                }
                if (token.isBlank() && apiKey.isNotBlank()) {
                    urlBuilder.append("&key=").append(URLEncoder.encode(apiKey, "UTF-8"))
                }

                val reqBuilder = Request.Builder().url(urlBuilder.toString())
                if (token.isNotBlank()) {
                    reqBuilder.header("Authorization", "Bearer $token")
                }

                ExoCacheManager.sharedOkHttpClient.newCall(reqBuilder.build()).execute().use { resp ->
                    val bodyStr = resp.body?.string().orEmpty()
                    if (!resp.isSuccessful) {
                        val msg = if (resp.code == 401 || resp.code == 403) {
                            "Google Drive access denied (HTTP ${resp.code}). Sign in with Google Drive or add a Drive API key in Settings."
                        } else {
                            "Google Drive sync failed (HTTP ${resp.code})."
                        }
                        dao.upsertFolder(
                            FolderSourceEntity(
                                id = sourceId,
                                name = displayName,
                                sourceType = if (token.isNotBlank()) "drive-oauth" else "drive-public",
                                uriOrUrl = rawUrlOrId.trim(),
                                trackCount = 0,
                                lastSyncedAtMs = now,
                                lastError = msg
                            )
                        )
                        return@withContext Result.failure(IllegalStateException(msg))
                    }

                    val json = JSONObject(bodyStr)
                    pageToken = json.optString("nextPageToken", "").takeIf { it.isNotBlank() }
                    val files = json.optJSONArray("files")
                    if (files != null) {
                        for (i in 0 until files.length()) {
                            val f = files.optJSONObject(i) ?: continue
                            val fid = f.optString("id", "").trim()
                            val fname = f.optString("name", "").trim()
                            if (fid.isEmpty() || fname.isEmpty()) continue
                            val (parsedArtist, parsedTitle) = parseArtistAndTitleFromFileName(fname)
                            val streamUri = if (token.isNotBlank()) {
                                "https://www.googleapis.com/drive/v3/files/$fid?alt=media"
                            } else if (apiKey.isNotBlank()) {
                                "https://www.googleapis.com/drive/v3/files/$fid?alt=media&key=${URLEncoder.encode(apiKey, "UTF-8")}"
                            } else {
                                "https://drive.usercontent.google.com/download?id=$fid&export=download&confirm=t"
                            }
                            discovered += TrackEntity(
                                id = "drv_$fid",
                                title = parsedTitle,
                                artist = parsedArtist,
                                album = displayName,
                                fileName = fname,
                                sizeBytes = f.optString("size", "0").toLongOrNull() ?: 0L,
                                mimeType = f.optString("mimeType", "audio/mpeg"),
                                folderId = sourceId,
                                folderName = displayName,
                                streamUrl = streamUri,
                                sourceType = if (token.isNotBlank()) "drive-oauth" else "drive-public",
                                driveFileId = fid,
                                addedAtMs = now - i
                            )
                        }
                    }
                }
            } while (!pageToken.isNullOrBlank() && pages < 15)

            if (discovered.isNotEmpty()) {
                dao.upsertTracks(discovered)
            }
            dao.upsertFolder(
                FolderSourceEntity(
                    id = sourceId,
                    name = displayName,
                    sourceType = if (token.isNotBlank()) "drive-oauth" else "drive-public",
                    uriOrUrl = rawUrlOrId.trim(),
                    trackCount = discovered.size,
                    lastSyncedAtMs = now,
                    lastError = null
                )
            )
            Result.success(discovered.size)
        } catch (t: Throwable) {
            val err = "Drive sync error: ${t.message ?: "Network error"}"
            dao.upsertFolder(
                FolderSourceEntity(
                    id = sourceId,
                    name = displayName,
                    sourceType = if (token.isNotBlank()) "drive-oauth" else "drive-public",
                    uriOrUrl = rawUrlOrId.trim(),
                    trackCount = 0,
                    lastSyncedAtMs = now,
                    lastError = err
                )
            )
            Result.failure(t)
        }
    }

    companion object {
        fun extractDriveFolderId(raw: String): String? {
            val trimmed = raw.trim()
            if (trimmed.isEmpty()) return null
            Regex("/folders/([a-zA-Z0-9_-]{10,})").find(trimmed)?.let { return it.groupValues[1] }
            Regex("[?&]id=([a-zA-Z0-9_-]{10,})").find(trimmed)?.let { return it.groupValues[1] }
            if (Regex("^[a-zA-Z0-9_-]{12,}$").matches(trimmed)) return trimmed
            return null
        }

        fun parseArtistAndTitleFromFileName(fileName: String): Pair<String, String> {
            val base = fileName.substringBeforeLast('.').trim()
            val cleaned = base.replace(Regex("\\s*\\((Official|Audio|Lyrics|HD|HQ)[^)]*\\)", RegexOption.IGNORE_CASE), "")
                .replace(Regex("\\s*\\[(Official|Audio|Lyrics|HD|HQ)[^\\]]*]", RegexOption.IGNORE_CASE), "")
                .trim()
            val parts = cleaned.split(" - ", limit = 2)
            return if (parts.size == 2 && parts[0].isNotBlank() && parts[1].isNotBlank()) {
                parts[0].trim() to parts[1].trim()
            } else {
                "Unknown Artist" to cleaned.ifBlank { "Untitled Track ${UUID.randomUUID().toString().take(4)}" }
            }
        }
    }
}
