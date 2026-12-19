package app.skytunes.nativeapp.player

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Shader
import android.graphics.Typeface
import android.util.LruCache
import coil.ImageLoader
import coil.disk.DiskCache
import coil.memory.MemoryCache
import coil.request.ImageRequest
import coil.request.SuccessResult
import coil.size.Precision
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File
import kotlin.math.abs

/**
 * Pure native artwork bitmap & Coil thumbnail manager.
 * - Row thumbnails are strictly decoded at 128x128 (never 600x600 PNGs!)
 * - Notification / widget artwork is 256x256 JPEG bytes for instant atomic MediaMetadata swaps
 * - Full Now Playing art is 600x600
 * - Deterministic Canvas gradient placeholder guarantees instant paint with zero stale artwork
 */
object ArtworkBitmapHelper {
    private val palettes = listOf(
        intArrayOf(0xFF0E2A47.toInt(), 0xFF1E1B4B.toInt(), 0xFF22D3EE.toInt()),
        intArrayOf(0xFF064E3B.toInt(), 0xFF134E4A.toInt(), 0xFF10B981.toInt()),
        intArrayOf(0xFF312E81.toInt(), 0xFF1E1B4B.toInt(), 0xFF818CF8.toInt()),
        intArrayOf(0xFF78350F.toInt(), 0xFF451A03.toInt(), 0xFFF59E0B.toInt()),
        intArrayOf(0xFF881337.toInt(), 0xFF3B0764.toInt(), 0xFFF43F5E.toInt()),
        intArrayOf(0xFF1E293B.toInt(), 0xFF0F172A.toInt(), 0xFF38BDF8.toInt())
    )

    private val placeholderCache = LruCache<String, Bitmap>(48)

    @Volatile
    private var imageLoader: ImageLoader? = null

    fun getImageLoader(context: Context): ImageLoader {
        return imageLoader ?: synchronized(this) {
            imageLoader ?: ImageLoader.Builder(context.applicationContext)
                .okHttpClient(ExoCacheManager.sharedOkHttpClient)
                .memoryCache {
                    MemoryCache.Builder(context.applicationContext)
                        .maxSizePercent(0.15)
                        .build()
                }
                .diskCache {
                    DiskCache.Builder()
                        .directory(File(context.cacheDir, "coil_artwork_cache"))
                        .maxSizeBytes(60L * 1024L * 1024L) // 60 MB bounded artwork disk cache
                        .build()
                }
                .crossfade(160)
                .respectCacheHeaders(false)
                .build()
                .also { imageLoader = it }
        }
    }

    fun pickPalette(title: String, artist: String): IntArray {
        val hash = abs("$title::$artist".hashCode())
        return palettes[hash % palettes.size]
    }

    fun createGradientBitmap(title: String, artist: String, sizePx: Int = 256): Bitmap {
        val key = "$title::$artist::$sizePx"
        placeholderCache.get(key)?.takeIf { !it.isRecycled }?.let { return it }

        val bmp = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.RGB_565)
        val canvas = Canvas(bmp)
        val colors = pickPalette(title, artist)
        val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            shader = LinearGradient(
                0f, 0f, sizePx.toFloat(), sizePx.toFloat(),
                intArrayOf(colors[0], colors[1]),
                null,
                Shader.TileMode.CLAMP
            )
        }
        canvas.drawRect(0f, 0f, sizePx.toFloat(), sizePx.toFloat(), bgPaint)

        // Subtle orbital accent ring matching SkyTunes visual identity
        val ringPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = colors[2]
            alpha = 46
            style = Paint.Style.STROKE
            strokeWidth = sizePx * 0.03f
        }
        canvas.drawCircle(sizePx * 0.72f, sizePx * 0.28f, sizePx * 0.34f, ringPaint)

        val initials = buildString {
            val t = title.trim().firstOrNull { it.isLetterOrDigit() }?.uppercaseChar()
            val a = artist.trim().firstOrNull { it.isLetterOrDigit() }?.uppercaseChar()
            if (t != null) append(t)
            if (a != null) append(a)
            if (isEmpty()) append("ST")
        }
        val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE
            alpha = 230
            textSize = sizePx * 0.28f
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
            textAlign = Paint.Align.CENTER
        }
        val fm = textPaint.fontMetrics
        val centerY = sizePx / 2f - (fm.ascent + fm.descent) / 2f
        canvas.drawText(initials, sizePx / 2f, centerY, textPaint)

        placeholderCache.put(key, bmp)
        return bmp
    }

    fun bitmapToJpegBytes(bitmap: Bitmap, quality: Int = 82): ByteArray {
        val baos = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.JPEG, quality, baos)
        return baos.toByteArray()
    }

    suspend fun loadNotificationArtworkBytes(
        context: Context,
        artworkUrl: String,
        title: String,
        artist: String,
        sizePx: Int = 256
    ): Pair<Bitmap, ByteArray> = withContext(Dispatchers.IO) {
        if (artworkUrl.isNotBlank()) {
            try {
                val req = ImageRequest.Builder(context.applicationContext)
                    .data(artworkUrl)
                    .size(sizePx, sizePx)
                    .precision(Precision.INEXACT)
                    .allowHardware(false)
                    .build()
                val res = getImageLoader(context).execute(req)
                if (res is SuccessResult) {
                    val d = res.drawable
                    val bmp = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.RGB_565)
                    val c = Canvas(bmp)
                    d.setBounds(0, 0, sizePx, sizePx)
                    d.draw(c)
                    return@withContext bmp to bitmapToJpegBytes(bmp, 84)
                }
            } catch (_: Throwable) {
                // fallback cleanly to deterministic gradient
            }
        }
        val fallback = createGradientBitmap(title, artist, sizePx)
        fallback to bitmapToJpegBytes(fallback, 82)
    }
}
