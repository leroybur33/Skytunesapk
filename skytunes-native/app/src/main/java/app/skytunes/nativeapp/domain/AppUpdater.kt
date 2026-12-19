package app.skytunes.nativeapp.domain

import android.content.Context
import android.content.Intent
import androidx.core.content.FileProvider
import app.skytunes.android.BuildConfig
import app.skytunes.nativeapp.player.ExoCacheManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream

data class ApkUpdateInfo(
    val available: Boolean,
    val versionName: String,
    val versionCode: Int,
    val sizeBytes: Long,
    val downloadUrl: String,
    val isNewerThanInstalled: Boolean
)

/**
 * Honest in-app direct APK updater & sideloader (derived strictly from real BuildConfig + server metadata).
 */
object AppUpdater {
    suspend fun checkForUpdate(serverBaseUrl: String): Result<ApkUpdateInfo> = withContext(Dispatchers.IO) {
        val base = serverBaseUrl.trim().trimEnd('/')
        if (base.isBlank()) return@withContext Result.failure(IllegalArgumentException("Update server URL is empty."))
        try {
            val req = Request.Builder().url("$base/api/mobile/native-apk-info").build()
            ExoCacheManager.sharedOkHttpClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    return@withContext Result.failure(IllegalStateException("Update check failed (HTTP ${resp.code})."))
                }
                val json = JSONObject(resp.body?.string().orEmpty())
                val available = json.optBoolean("available", false)
                val verName = json.optString("versionName", BuildConfig.VERSION_NAME)
                val verCode = json.optInt("versionCode", BuildConfig.VERSION_CODE)
                val sizeBytes = json.optLong("sizeBytes", 0L)
                val dl = json.optString("absoluteDownloadUrl", "").ifBlank {
                    "$base${json.optString("downloadUrl", "/api/mobile/skytunes-native.apk")}"
                }
                Result.success(
                    ApkUpdateInfo(
                        available = available,
                        versionName = verName,
                        versionCode = verCode,
                        sizeBytes = sizeBytes,
                        downloadUrl = dl,
                        isNewerThanInstalled = available && verCode > BuildConfig.VERSION_CODE
                    )
                )
            }
        } catch (t: Throwable) {
            Result.failure(t)
        }
    }

    suspend fun downloadAndLaunchInstaller(
        context: Context,
        downloadUrl: String,
        onProgress: (Int) -> Unit
    ): Result<File> = withContext(Dispatchers.IO) {
        try {
            val dir = File(context.filesDir, "apk_updates").apply { mkdirs() }
            val dest = File(dir, "SkyTunes-update.apk")
            val req = Request.Builder().url(downloadUrl).build()
            ExoCacheManager.sharedOkHttpClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    return@withContext Result.failure(IllegalStateException("APK download failed (HTTP ${resp.code})."))
                }
                val body = resp.body ?: return@withContext Result.failure(IllegalStateException("Empty APK response."))
                val total = body.contentLength().coerceAtLeast(1L)
                var copied = 0L
                body.byteStream().use { input ->
                    FileOutputStream(dest).use { out ->
                        val buf = ByteArray(64 * 1024)
                        var read: Int
                        while (input.read(buf).also { read = it } != -1) {
                            out.write(buf, 0, read)
                            copied += read
                            onProgress(((copied * 100L) / total).toInt().coerceIn(0, 100))
                        }
                        out.flush()
                    }
                }
            }
            val uri = FileProvider.getUriForFile(context, "app.skytunes.android.fileprovider", dest)
            val installIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(installIntent)
            Result.success(dest)
        } catch (t: Throwable) {
            Result.failure(t)
        }
    }
}
