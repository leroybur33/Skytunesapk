package app.skytunes.nativeapp.domain

import android.content.Context
import android.media.MediaMetadataRetriever
import android.net.Uri
import androidx.documentfile.provider.DocumentFile
import app.skytunes.nativeapp.data.db.FolderSourceEntity
import app.skytunes.nativeapp.data.db.SkyTunesDao
import app.skytunes.nativeapp.data.db.TrackEntity
import app.skytunes.nativeapp.player.ExoCacheManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.net.URLEncoder
import java.security.MessageDigest

/**
 * Pure native SAF (Storage Access Framework) local/SD folder scanner + real audio tag extractor
 * + duplicate finder + missing artwork iTunes fetcher.
 */
class LocalLibraryScanner(
    private val context: Context,
    private val dao: SkyTunesDao
) {
    private val audioExtensions = setOf("mp3", "m4a", "flac", "wav", "ogg", "opus", "aac", "wma")

    suspend fun scanSafTree(treeUri: Uri): Result<Int> = withContext(Dispatchers.IO) {
        try {
            val root = DocumentFile.fromTreeUri(context, treeUri)
                ?: return@withContext Result.failure(IllegalStateException("Could not open selected folder."))
            val folderName = root.name ?: "Local Folder"
            val folderId = "saf_${sha1Short(treeUri.toString())}"
            val found = mutableListOf<TrackEntity>()
            walkDocumentTree(root, folderId, folderName, found, 0)
            if (found.isNotEmpty()) {
                dao.upsertTracks(found)
            }
            dao.upsertFolder(
                FolderSourceEntity(
                    id = folderId,
                    name = folderName,
                    sourceType = "local-saf",
                    uriOrUrl = treeUri.toString(),
                    trackCount = found.size,
                    lastSyncedAtMs = System.currentTimeMillis(),
                    lastError = null
                )
            )
            Result.success(found.size)
        } catch (t: Throwable) {
            Result.failure(t)
        }
    }

    private fun walkDocumentTree(
        dir: DocumentFile,
        folderId: String,
        folderName: String,
        out: MutableList<TrackEntity>,
        depth: Int
    ) {
        if (depth > 5) return
        val children = dir.listFiles()
        for (child in children) {
            if (child.isDirectory) {
                walkDocumentTree(child, folderId, folderName, out, depth + 1)
            } else if (child.isFile) {
                val name = child.name ?: continue
                val ext = name.substringAfterLast('.', "").lowercase()
                val mime = child.type ?: ""
                if (ext !in audioExtensions && !mime.startsWith("audio/")) continue
                out += extractTrackFromUri(child.uri, name, child.length(), mime, folderId, folderName, "local")
            }
        }
    }

    fun extractTrackFromFile(file: File, folderId: String, folderName: String, sourceType: String): TrackEntity {
        return extractTrackFromUri(
            uri = Uri.fromFile(file),
            fileName = file.name,
            sizeBytes = file.length(),
            mimeType = "audio/mpeg",
            folderId = folderId,
            folderName = folderName,
            sourceType = sourceType,
            explicitOfflinePath = file.absolutePath
        )
    }

    private fun extractTrackFromUri(
        uri: Uri,
        fileName: String,
        sizeBytes: Long,
        mimeType: String,
        folderId: String,
        folderName: String,
        sourceType: String,
        explicitOfflinePath: String? = null
    ): TrackEntity {
        val mmr = MediaMetadataRetriever()
        val (fallbackArtist, fallbackTitle) = DriveRepository.parseArtistAndTitleFromFileName(fileName)
        var title = fallbackTitle
        var artist = fallbackArtist
        var album = folderName
        var durationMs = 0L
        var trackNum = 0
        var year = 0
        var genre = ""
        var bitrateKbps = 0
        var sampleRateHz = 0
        var codec = fileName.substringAfterLast('.', "").uppercase()
        var embeddedArtPath = ""

        try {
            mmr.setDataSource(context, uri)
            mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE)?.trim()?.takeIf { it.isNotEmpty() }?.let { title = it }
            mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST)?.trim()?.takeIf { it.isNotEmpty() }?.let { artist = it }
            mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM)?.trim()?.takeIf { it.isNotEmpty() }?.let { album = it }
            durationMs = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
            trackNum = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_CD_TRACK_NUMBER)
                ?.substringBefore('/')?.toIntOrNull() ?: 0
            year = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_YEAR)?.take(4)?.toIntOrNull() ?: 0
            genre = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_GENRE)?.trim().orEmpty()
            bitrateKbps = (mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_BITRATE)?.toIntOrNull() ?: 0) / 1000
            sampleRateHz = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_SAMPLERATE)?.toIntOrNull() ?: 0
            val realMime = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_MIMETYPE).orEmpty()
            if (realMime.contains("flac", true)) codec = "FLAC"
            else if (realMime.contains("mpeg", true)) codec = "MP3"
            else if (realMime.contains("mp4", true) || realMime.contains("aac", true)) codec = "AAC"
            else if (realMime.contains("opus", true)) codec = "OPUS"

            // Cache embedded APIC picture once to local thumbnail file so Coil loads it fast without re-reading MP3!
            val picBytes = mmr.embeddedPicture
            if (picBytes != null && picBytes.size > 512) {
                val artDir = File(context.cacheDir, "embedded_art").apply { mkdirs() }
                val artFile = File(artDir, "${sha1Short(uri.toString())}.jpg")
                if (!artFile.exists()) {
                    artFile.writeBytes(picBytes)
                }
                embeddedArtPath = Uri.fromFile(artFile).toString()
            }
        } catch (_: Throwable) {
            // Fallback gracefully to filename metadata
        } finally {
            runCatching { mmr.release() }
        }

        val id = "${sourceType}_${sha1Short(uri.toString())}"
        val contentHash = sha1Short("${title.lowercase()}|${artist.lowercase()}|${durationMs / 2000L}")
        return TrackEntity(
            id = id,
            title = title,
            artist = artist,
            album = album,
            trackNumber = trackNum,
            year = year,
            genre = genre,
            durationMs = durationMs,
            fileName = fileName,
            sizeBytes = sizeBytes,
            mimeType = mimeType.ifBlank { "audio/mpeg" },
            folderId = folderId,
            folderName = folderName,
            streamUrl = uri.toString(),
            localUri = uri.toString(),
            offlinePath = explicitOfflinePath,
            offlineSizeBytes = if (explicitOfflinePath != null) sizeBytes else 0L,
            artworkUrl = embeddedArtPath,
            sourceType = sourceType,
            codec = codec,
            bitrateKbps = bitrateKbps,
            sampleRateHz = sampleRateHz,
            channels = 2,
            contentHash = contentHash
        )
    }

    /**
     * Fetch missing cover art from public iTunes Search API (256px/600px) and persist URL in Room.
     */
    suspend fun fetchMissingArtworkForTrack(track: TrackEntity): String? = withContext(Dispatchers.IO) {
        val term = URLEncoder.encode("${track.artist} ${track.title}".trim(), "UTF-8")
        val url = "https://itunes.apple.com/search?term=$term&entity=song&limit=1"
        try {
            val req = Request.Builder().url(url).build()
            ExoCacheManager.sharedOkHttpClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@withContext null
                val body = resp.body?.string().orEmpty()
                val arr = JSONObject(body).optJSONArray("results") ?: return@withContext null
                if (arr.length() == 0) return@withContext null
                val art100 = arr.getJSONObject(0).optString("artworkUrl100", "")
                if (art100.isBlank()) return@withContext null
                val highRes = art100.replace("100x100bb", "300x300bb")
                dao.setArtworkUrl(track.id, highRes)
                highRes
            }
        } catch (_: Throwable) {
            null
        }
    }

    companion object {
        fun sha1Short(input: String): String {
            val digest = MessageDigest.getInstance("SHA-1").digest(input.toByteArray(Charsets.UTF_8))
            return digest.take(8).joinToString("") { "%02x".format(it) }
        }
    }
}
