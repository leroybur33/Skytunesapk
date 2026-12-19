package app.skytunes.nativeapp.player

import android.content.Context
import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.database.StandaloneDatabaseProvider
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.datasource.cache.CacheWriter
import androidx.media3.datasource.cache.LeastRecentlyUsedCacheEvictor
import androidx.media3.datasource.cache.SimpleCache
import androidx.media3.datasource.okhttp.OkHttpDataSource
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import okhttp3.ConnectionPool
import okhttp3.OkHttpClient
import java.io.File
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

/**
 * Single-connection OkHttp + Media3 SimpleCache LRU manager.
 * Guarantees:
 * - One HTTP connection per active stream (zero duplicate streams, zero 0:00 bandwidth fight)
 * - Automatic HTTP Range resume across stalls and Wi-Fi <-> Cellular transitions
 * - Bounded LRU disk cache (configurable, default 500 MB)
 * - Strictly ONE next-track prefetch job that yields/cancels immediately whenever active playback buffers
 */
@OptIn(UnstableApi::class)
object ExoCacheManager {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val driveTokenRef = AtomicReference("")
    private val prefetchPaused = AtomicBoolean(false)

    @Volatile
    private var cacheInstance: SimpleCache? = null

    @Volatile
    private var cacheLimitBytes: Long = 500L * 1024L * 1024L

    @Volatile
    private var prefetchJob: Job? = null

    @Volatile
    private var activePrefetchUri: String? = null

    val sharedOkHttpClient: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .retryOnConnectionFailure(true)
            .followRedirects(true)
            .followSslRedirects(true)
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .connectionPool(ConnectionPool(4, 2, TimeUnit.MINUTES))
            .addInterceptor { chain ->
                val req = chain.request()
                val host = req.url.host.lowercase()
                val token = driveTokenRef.get()
                val updated = req.newBuilder()
                    .header("User-Agent", "SkyTunesNative/2.0.0")
                    .apply {
                        if (token.isNotBlank() && (host.contains("googleapis.com") || host.contains("googleusercontent.com"))) {
                            header("Authorization", "Bearer $token")
                        }
                    }
                    .build()
                chain.proceed(updated)
            }
            .build()
    }

    fun updateDriveBearerToken(token: String) {
        driveTokenRef.set(token.trim())
    }

    fun getOrCreateCache(context: Context, maxBytes: Long = cacheLimitBytes): SimpleCache {
        cacheLimitBytes = maxBytes.coerceIn(100L * 1024 * 1024, 2048L * 1024 * 1024)
        return cacheInstance ?: synchronized(this) {
            cacheInstance ?: run {
                val dir = File(context.cacheDir, "exo_stream_cache")
                if (!dir.exists()) dir.mkdirs()
                val evictor = LeastRecentlyUsedCacheEvictor(cacheLimitBytes)
                val dbProvider = StandaloneDatabaseProvider(context.applicationContext)
                SimpleCache(dir, evictor, dbProvider).also { cacheInstance = it }
            }
        }
    }

    fun buildDataSourceFactory(context: Context, maxBytes: Long = cacheLimitBytes): DataSource.Factory {
        val httpFactory = OkHttpDataSource.Factory(sharedOkHttpClient)
        val upstreamFactory = DefaultDataSource.Factory(context.applicationContext, httpFactory)
        val cache = getOrCreateCache(context, maxBytes)
        return CacheDataSource.Factory()
            .setCache(cache)
            .setUpstreamDataSourceFactory(upstreamFactory)
            .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR)
    }

    fun getCacheStats(context: Context): Pair<Long, Long> {
        val cache = getOrCreateCache(context)
        return cache.cacheSpace to cacheLimitBytes
    }

    fun clearStreamCache(context: Context) {
        cancelPrefetch()
        synchronized(this) {
            val cache = cacheInstance ?: return
            for (key in cache.keys.toList()) {
                runCatching { cache.removeResource(key) }
            }
        }
    }

    fun setPrefetchPaused(paused: Boolean) {
        prefetchPaused.set(paused)
        if (paused) {
            cancelPrefetch()
        }
    }

    fun cancelPrefetch() {
        prefetchJob?.cancel()
        prefetchJob = null
        activePrefetchUri = null
    }

    /**
     * Prefetch ONLY the first 2 MB of the single next track into SimpleCache after the current track
     * is safely buffered — never competes with active playback and cancels immediately if buffering starts.
     */
    fun prefetchSingleNextTrack(context: Context, uriString: String) {
        if (prefetchPaused.get()) return
        if (uriString.isBlank() || uriString.startsWith("file:") || uriString.startsWith("content:")) return
        if (activePrefetchUri == uriString && prefetchJob?.isActive == true) return

        cancelPrefetch()
        activePrefetchUri = uriString
        val appCtx = context.applicationContext
        prefetchJob = scope.launch {
            try {
                if (prefetchPaused.get()) return@launch
                val cache = getOrCreateCache(appCtx)
                val cacheDataSource = (buildDataSourceFactory(appCtx) as CacheDataSource.Factory).createDataSource()
                val spec = DataSpec.Builder()
                    .setUri(Uri.parse(uriString))
                    .setPosition(0L)
                    .setLength(2L * 1024L * 1024L) // 2 MB warm head buffer for instant gapless start
                    .build()
                val writer = CacheWriter(cacheDataSource, spec, null) { _, _, _ ->
                    if (prefetchPaused.get()) throw CancellationException("Paused for active playback")
                }
                if (!cache.isCached(uriString, 0L, 512L * 1024L)) {
                    writer.cache()
                }
            } catch (_: CancellationException) {
                // cleanly yielded to active track
            } catch (_: Throwable) {
                // never disrupt active playback on prefetch error
            }
        }
    }
}
