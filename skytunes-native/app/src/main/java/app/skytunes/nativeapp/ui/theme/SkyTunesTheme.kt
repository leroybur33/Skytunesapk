package app.skytunes.nativeapp.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import app.skytunes.nativeapp.data.prefs.SkyTunesSettings

val SkyBgDark = Color(0xFF090B10)
val SkySurfaceDark = Color(0xFF121622)
val SkySurfaceElevatedDark = Color(0xFF181E2E)
val SkyOutlineDark = Color(0xFF263046)
val SkyTextPrimaryDark = Color(0xFFF3F6FC)
val SkyTextSecondaryDark = Color(0xFF94A3B8)

val SkyBgLight = Color(0xFFF5F7FA)
val SkySurfaceLight = Color(0xFFFFFFFF)
val SkySurfaceElevatedLight = Color(0xFFEBF0F7)
val SkyOutlineLight = Color(0xFFD0D9E8)
val SkyTextPrimaryLight = Color(0xFF0F172A)
val SkyTextSecondaryLight = Color(0xFF475569)

fun parseHexColor(hex: String, fallback: Color = Color(0xFF22D3EE)): Color {
    return try {
        val cleaned = hex.trim().removePrefix("#")
        val value = cleaned.toLong(16)
        when (cleaned.length) {
            6 -> Color((0xFF000000L or value).toInt())
            8 -> Color(value.toInt())
            else -> fallback
        }
    } catch (_: Throwable) {
        fallback
    }
}

private val SkyTunesTypography = Typography(
    headlineLarge = TextStyle(
        fontSize = 26.sp,
        lineHeight = 32.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = (-0.5).sp
    ),
    headlineSmall = TextStyle(
        fontSize = 20.sp,
        lineHeight = 26.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = (-0.2).sp
    ),
    titleMedium = TextStyle(
        fontSize = 16.sp,
        lineHeight = 22.sp,
        fontWeight = FontWeight.SemiBold
    ),
    titleSmall = TextStyle(
        fontSize = 14.sp,
        lineHeight = 20.sp,
        fontWeight = FontWeight.SemiBold
    ),
    bodyMedium = TextStyle(
        fontSize = 14.sp,
        lineHeight = 20.sp,
        fontWeight = FontWeight.Normal
    ),
    bodySmall = TextStyle(
        fontSize = 12.sp,
        lineHeight = 16.sp,
        fontWeight = FontWeight.Normal
    ),
    labelMedium = TextStyle(
        fontSize = 12.sp,
        lineHeight = 16.sp,
        fontWeight = FontWeight.Medium
    ),
    labelSmall = TextStyle(
        fontSize = 11.sp,
        lineHeight = 14.sp,
        fontWeight = FontWeight.Medium
    )
)

@Composable
fun SkyTunesTheme(
    settings: SkyTunesSettings,
    dynamicArtworkAccent: Color? = null,
    content: @Composable () -> Unit
) {
    val useDark = when (settings.themeMode) {
        "light" -> false
        "auto" -> isSystemInDarkTheme()
        else -> true
    }

    val accent = if (settings.dynamicArtworkTheme && dynamicArtworkAccent != null) {
        dynamicArtworkAccent
    } else {
        parseHexColor(settings.activeAccentHex)
    }

    val onAccent = if (accent.luminance() > 0.45f) Color(0xFF061018) else Color(0xFFF8FAFC)

    val colors = if (useDark) {
        darkColorScheme(
            primary = accent,
            onPrimary = onAccent,
            primaryContainer = accent.copy(alpha = 0.18f),
            onPrimaryContainer = accent,
            secondary = accent.copy(alpha = 0.8f),
            onSecondary = onAccent,
            background = SkyBgDark,
            onBackground = SkyTextPrimaryDark,
            surface = SkySurfaceDark,
            onSurface = SkyTextPrimaryDark,
            surfaceVariant = SkySurfaceElevatedDark,
            onSurfaceVariant = SkyTextSecondaryDark,
            outline = SkyOutlineDark,
            error = Color(0xFFFB7185),
            onError = Color(0xFF1F060C)
        )
    } else {
        lightColorScheme(
            primary = accent,
            onPrimary = onAccent,
            primaryContainer = accent.copy(alpha = 0.14f),
            onPrimaryContainer = accent,
            secondary = accent.copy(alpha = 0.85f),
            onSecondary = onAccent,
            background = SkyBgLight,
            onBackground = SkyTextPrimaryLight,
            surface = SkySurfaceLight,
            onSurface = SkyTextPrimaryLight,
            surfaceVariant = SkySurfaceElevatedLight,
            onSurfaceVariant = SkyTextSecondaryLight,
            outline = SkyOutlineLight,
            error = Color(0xFFE11D48),
            onError = Color.White
        )
    }

    MaterialTheme(
        colorScheme = colors,
        typography = SkyTunesTypography,
        content = content
    )
}
