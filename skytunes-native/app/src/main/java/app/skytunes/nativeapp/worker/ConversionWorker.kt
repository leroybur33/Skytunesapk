package app.skytunes.nativeapp.worker

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.pm.ServiceInfo
import android.media.MediaMetadataRetriever
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.ForegroundInfo
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import app.skytunes.android.R
import app.skytunes.nativeapp.data.db.ConversionJobEntity
import app.skytunes.nativeapp.data.db.SkyTunesDatabase
import app.skytunes.nativeapp.data.prefs.SettingsStore
import app.skytunes.nativeapp.domain.LocalLibraryScanner
import app.skytunes.nativeapp.player.ExoCacheManager
import com.yausername.ffmpeg.FFmpeg
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.UUID

/**
 * Pure native WorkManager foreground conversion engine:
 * - Strictly ONE song at a time in queue order, surviving screen-off
 * - Optional Server-First endpoint (AES-256-GCM encrypted token) with automatic on-phone fallback & 3-failure circuit breaker
 * - Real on-phone youtubedl-android:0.18.1 + FFmpeg (lazy initialized off UI thread, zero cookies per conversion)
 * - Verifies playable audio duration > 0 via MediaMetadataRetriever before marking complete
 * - Imports converted file straight into Room Library + chosen playlist
 * - Surfaces honest plain-English error reasons (bot check, private video, network) — never fakes success
 */
class ConversionWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val db = SkyTunesDatabase.getInstance(applicationContext)
        val dao = db.dao()
        val settingsStore = SettingsStore(applicationContext)
        val scanner = LocalLibraryScanner(applicationContext, dao)

        val pending = dao.getPendingConversionJobsOnce()
        if (pending.isEmpty()) return@withContext Result.success()

        val outDir = File(applicationContext.filesDir, "converted_music").apply { mkdirs() }
        val settings = settingsStore.current()
        val serverUrl = settings.converterServerUrl.trim().trimEnd('/')
        val serverToken = settingsStore.getDecryptedConverterToken()
        var consecutiveServerFailures = 0

        for ((index, job) in pending.withIndex()) {
            if (isStopped) {
                dao.updateConversionJobStatus(job.id, "cancelled", job.progressPct, job.engineUsed, "Cancelled by user.", null)
                break
            }

            setForeground(createForegroundInfo("Converting ${index + 1}/${pending.size}: ${job.title}", 5))
            dao.updateConversionJobStatus(job.id, "running", 5, if (serverUrl.isNotBlank()) "server" else "yt-dlp", null, null)

            var outputFile: File? = null
            var usedEngine = "yt-dlp"
            var serverFailReason: String? = null

            // 1. Optional Server-First attempt (tripped to phone-only after 3 consecutive failures)
            if (serverUrl.isNotBlank() && consecutiveServerFailures < 3) {
                val serverResult = tryServerFirstConversion(serverUrl, serverToken, job, outDir)
                if (serverResult.isSuccess) {
                    outputFile = serverResult.getOrNull()
                    usedEngine = "server"
                    consecutiveServerFailures = 0
                } else {
                    consecutiveServerFailures++
                    serverFailReason = serverResult.exceptionOrNull()?.message
                }
            }

            // 2. Automatic on-phone yt-dlp + FFmpeg engine
            if (outputFile == null) {
                usedEngine = "yt-dlp"
                val phoneResult = tryOnPhoneYtDlp(job, outDir) { pct ->
                    dao.updateConversionJobStatus(job.id, "running", pct, usedEngine, null, null)
                    setForegroundAsync(createForegroundInfo("Converting ${index + 1}/${pending.size}: ${job.title} ($pct%)", pct))
                }
                if (phoneResult.isSuccess) {
                    outputFile = phoneResult.getOrNull()
                } else {
                    val rawErr = phoneResult.exceptionOrNull()?.message.orEmpty()
                    val human = humanizeConverterError(rawErr, serverFailReason)
                    dao.updateConversionJobStatus(job.id, "failed", 0, usedEngine, human, null)
                    continue
                }
            }

            // 3. Verify real playable audio via MediaMetadataRetriever (never fake success!)
            val finalFile = outputFile
            if (finalFile == null || !verifyPlayableAudioFile(finalFile)) {
                finalFile?.delete()
                dao.updateConversionJobStatus(
                    job.id,
                    "failed",
                    0,
                    usedEngine,
                    "Output file failed playable audio verification (empty, HTML, or unreadable stream).",
                    null
                )
                continue
            }

            // 4. Index directly into Room library & optional target playlist
            val track = scanner.extractTrackFromFile(
                file = finalFile,
                folderId = "converted_local",
                folderName = "Converted Music",
                sourceType = "converted"
            )
            dao.upsertTrack(track)
            if (!job.targetPlaylistId.isNullOrBlank()) {
                val existingRefs = dao.getPlaylistRefsOnce(job.targetPlaylistId).map { it.trackId }
                if (track.id !in existingRefs) {
                    dao.replacePlaylistTracks(job.targetPlaylistId, existingRefs + track.id)
                }
            }

            dao.updateConversionJobStatus(job.id, "completed", 100, usedEngine, null, track.id)
        }

        Result.success()
    }

    private fun tryServerFirstConversion(
        serverBaseUrl: String,
        token: String,
        job: ConversionJobEntity,
        outDir: File
    ): kotlin.Result<File> {
        return try {
            val payload = JSONObject()
                .put("url", job.sourceUrl)
                .put("format", job.format)
                .put("bitrate", job.bitrateKbps.toString())
                .toString()
            val reqBuilder = Request.Builder()
                .url("$serverBaseUrl/api/converter/direct")
                .post(payload.toRequestBody("application/json; charset=utf-8".toMediaType()))
            if (token.isNotBlank()) {
                reqBuilder.header("Authorization", "Bearer $token")
                reqBuilder.header("X-Auth-Token", token)
            }
            ExoCacheManager.sharedOkHttpClient.newCall(reqBuilder.build()).execute().use { resp ->
                if (!resp.isSuccessful) {
                    return kotlin.Result.failure(IllegalStateException("Server HTTP ${resp.code}"))
                }
                val contentType = resp.header("Content-Type").orEmpty().lowercase()
                if (contentType.contains("text/html") || contentType.contains("application/json")) {
                    return kotlin.Result.failure(IllegalStateException("Server returned non-audio response ($contentType)"))
                }
                val safeName = "srv_${UUID.randomUUID().toString().take(8)}.${job.format}"
                val dest = File(outDir, safeName)
                resp.body?.byteStream()?.use { input ->
                    FileOutputStream(dest).use { out -> input.copyTo(out, 64 * 1024) }
                } ?: return kotlin.Result.failure(IllegalStateException("Empty server body"))
                kotlin.Result.success(dest)
            }
        } catch (t: Throwable) {
            kotlin.Result.failure(t)
        }
    }

    private suspend fun tryOnPhoneYtDlp(
        job: ConversionJobEntity,
        outDir: File,
        onProgress: suspend (Int) -> Unit
    ): kotlin.Result<File> {
        return try {
            ensureYtDlpInitialized(applicationContext)
            val prefix = "yt_${job.id.take(8)}"
            val request = YoutubeDLRequest(job.sourceUrl).apply {
                addOption("-x")
                addOption("--audio-format", job.format)
                addOption("--audio-quality", "${job.bitrateKbps}K")
                addOption("--embed-metadata")
                addOption("--embed-thumbnail")
                addOption("--no-playlist")
                addOption("--no-cookies")
                addOption("-o", "${outDir.absolutePath}/${prefix}_%(title).80s.%(ext)s")
            }
            val processId = "conv_${job.id}"
            YoutubeDL.getInstance().execute(request, processId) { progress, _, _ ->
                if (progress >= 0f) {
                    val pct = progress.toInt().coerceIn(5, 95)
                    // Best-effort non-blocking update handled in caller via setForegroundAsync
                    runCatching {
                        setForegroundAsync(createForegroundInfo("Converting: ${job.title} ($pct%)", pct))
                    }
                }
            }
            onProgress(95)
            val produced = outDir.listFiles()
                ?.filter { it.isFile && it.name.startsWith(prefix) && it.length() > 4096L }
                ?.maxByOrNull { it.lastModified() }
                ?: return kotlin.Result.failure(IllegalStateException("yt-dlp finished without producing an audio file."))
            kotlin.Result.success(produced)
        } catch (t: Throwable) {
            kotlin.Result.failure(t)
        }
    }

    private fun verifyPlayableAudioFile(file: File): Boolean {
        if (!file.exists() || file.length() < 4096L) return false
        val mmr = MediaMetadataRetriever()
        return try {
            mmr.setDataSource(file.absolutePath)
            val dur = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
            dur > 500L
        } catch (_: Throwable) {
            false
        } finally {
            runCatching { mmr.release() }
        }
    }

    private fun createForegroundInfo(text: String, progress: Int): ForegroundInfo {
        val nm = applicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channelId = "skytunes_converter"
        if (nm.getNotificationChannel(channelId) == null) {
            nm.createNotificationChannel(
                NotificationChannel(channelId, "Audio Conversion", NotificationManager.IMPORTANCE_LOW)
            )
        }
        val notification = NotificationCompat.Builder(applicationContext, channelId)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("SkyTunes Converter")
            .setContentText(text)
            .setProgress(100, progress.coerceIn(0, 100), false)
            .setOngoing(true)
            .build()
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ForegroundInfo(2003, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            ForegroundInfo(2003, notification)
        }
    }

    companion object {
        @Volatile
        private var ytDlpReady = false

        @Synchronized
        fun ensureYtDlpInitialized(context: Context) {
            if (ytDlpReady) return
            YoutubeDL.getInstance().init(context.applicationContext)
            FFmpeg.getInstance().init(context.applicationContext)
            ytDlpReady = true
        }

        suspend fun updateYtDlpEngine(context: Context, settingsStore: SettingsStore): kotlin.Result<String> = withContext(Dispatchers.IO) {
            try {
                ensureYtDlpInitialized(context)
                val status = YoutubeDL.getInstance().updateYoutubeDL(context.applicationContext, YoutubeDL.UpdateChannel._STABLE)
                val version = YoutubeDL.getInstance().version(context.applicationContext) ?: "unknown"
                settingsStore.update {
                    it.copy(ytDlpVersion = version, ytDlpLastUpdatedMs = System.currentTimeMillis())
                }
                val label = when (status) {
                    YoutubeDL.UpdateStatus.DONE -> "Updated yt-dlp to $version"
                    YoutubeDL.UpdateStatus.ALREADY_UP_TO_DATE -> "yt-dlp $version is already up to date"
                    else -> "yt-dlp version: $version"
                }
                kotlin.Result.success(label)
            } catch (t: Throwable) {
                kotlin.Result.failure(t)
            }
        }

        fun enqueueQueueProcessing(context: Context) {
            val req = OneTimeWorkRequestBuilder<ConversionWorker>()
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(
                "skytunes_conversion_serial_queue",
                ExistingWorkPolicy.KEEP,
                req
            )
        }

        fun cancelActiveConversion(context: Context, jobId: String) {
            runCatching { YoutubeDL.getInstance().destroyProcessById("conv_$jobId") }
            WorkManager.getInstance(context).cancelUniqueWork("skytunes_conversion_serial_queue")
        }

        fun humanizeConverterError(raw: String, serverFail: String? = null): String {
            val lower = raw.lowercase()
            val base = when {
                lower.contains("sign in to confirm") || lower.contains("not a bot") ->
                    "YouTube requested bot verification for this video/network. Try switching Wi-Fi/mobile data or another link."
                lower.contains("private video") ->
                    "This video is private and cannot be downloaded."
                lower.contains("video unavailable") || lower.contains("removed") ->
                    "This video is unavailable or has been removed."
                lower.contains("age") && lower.contains("confirm") ->
                    "This video is age-restricted and requires sign-in."
                lower.contains("timeout") || lower.contains("unable to resolve host") || lower.contains("network") ->
                    "Network error while contacting source. Check your connection and retry."
                else -> raw.take(180).ifBlank { "Conversion failed." }
            }
            return if (!serverFail.isNullOrBlank()) "$base (Server fallback reason: $serverFail)" else base
        }
    }
}
