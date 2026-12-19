package app.skytunes.nativeapp.worker

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.pm.ServiceInfo
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.Data
import androidx.work.ExistingWorkPolicy
import androidx.work.ForegroundInfo
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import app.skytunes.android.R
import app.skytunes.nativeapp.data.db.SkyTunesDatabase
import app.skytunes.nativeapp.data.prefs.SettingsStore
import app.skytunes.nativeapp.player.ExoCacheManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream

/**
 * WorkManager foreground worker downloading tracks/playlists/albums to private offline storage
 * for true 100% airplane-mode playback. Respects Wi-Fi-only preference.
 */
class OfflineDownloadWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val trackIds = inputData.getStringArray(KEY_TRACK_IDS)?.toList().orEmpty()
        if (trackIds.isEmpty()) return@withContext Result.success()

        val db = SkyTunesDatabase.getInstance(applicationContext)
        val dao = db.dao()
        val settingsStore = SettingsStore(applicationContext)
        val token = settingsStore.getDecryptedDriveToken()
        ExoCacheManager.updateDriveBearerToken(token)

        val offlineDir = File(applicationContext.filesDir, "offline_audio").apply { mkdirs() }
        var completed = 0

        for ((idx, tid) in trackIds.withIndex()) {
            if (isStopped) break
            val track = dao.getTrackById(tid) ?: continue
            if (!track.offlinePath.isNullOrBlank() && File(track.offlinePath).exists()) {
                completed++
                continue
            }
            if (track.streamUrl.startsWith("content://") || track.streamUrl.startsWith("file://")) {
                completed++
                continue
            }

            setForeground(createForegroundInfo("Downloading ${idx + 1}/${trackIds.size}: ${track.title}", idx, trackIds.size))
            val ext = track.fileName.substringAfterLast('.', "mp3").take(5).ifBlank { "mp3" }
            val destFile = File(offlineDir, "${track.id.replace(Regex("[^a-zA-Z0-9_-]"), "_")}.$ext")
            val partFile = File(offlineDir, "${destFile.name}.part")

            try {
                val req = Request.Builder().url(track.streamUrl).build()
                ExoCacheManager.sharedOkHttpClient.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) return@use
                    val body = resp.body ?: return@use
                    body.byteStream().use { input ->
                        FileOutputStream(partFile).use { out ->
                            val buf = ByteArray(64 * 1024)
                            var read: Int
                            while (input.read(buf).also { read = it } != -1) {
                                if (isStopped) return@use
                                out.write(buf, 0, read)
                            }
                            out.flush()
                        }
                    }
                    if (partFile.exists() && partFile.length() > 4096L) {
                        if (destFile.exists()) destFile.delete()
                        partFile.renameTo(destFile)
                        dao.setOfflineFile(track.id, destFile.absolutePath, destFile.length())
                        completed++
                    } else {
                        partFile.delete()
                    }
                }
            } catch (_: Throwable) {
                partFile.delete()
            }
        }
        Result.success(Data.Builder().putInt("completedCount", completed).build())
    }

    private fun createForegroundInfo(text: String, progress: Int, max: Int): ForegroundInfo {
        val nm = applicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channelId = "skytunes_offline_dl"
        if (nm.getNotificationChannel(channelId) == null) {
            nm.createNotificationChannel(
                NotificationChannel(channelId, "Offline Downloads", NotificationManager.IMPORTANCE_LOW)
            )
        }
        val notification = NotificationCompat.Builder(applicationContext, channelId)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("SkyTunes Offline Download")
            .setContentText(text)
            .setProgress(max.coerceAtLeast(1), progress, false)
            .setOngoing(true)
            .build()
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ForegroundInfo(2002, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            ForegroundInfo(2002, notification)
        }
    }

    companion object {
        const val KEY_TRACK_IDS = "track_ids"

        fun enqueueTracks(context: Context, trackIds: List<String>, wifiOnly: Boolean) {
            if (trackIds.isEmpty()) return
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(if (wifiOnly) NetworkType.UNMETERED else NetworkType.CONNECTED)
                .build()
            val req = OneTimeWorkRequestBuilder<OfflineDownloadWorker>()
                .setConstraints(constraints)
                .setInputData(Data.Builder().putStringArray(KEY_TRACK_IDS, trackIds.toTypedArray()).build())
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(
                "skytunes_offline_downloads",
                ExistingWorkPolicy.APPEND_OR_REPLACE,
                req
            )
        }
    }
}
