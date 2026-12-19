package app.skytunes.nativeapp.data.prefs

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.floatPreferencesKey
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import app.skytunes.nativeapp.data.crypto.SecureVault
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map

private val Context.skyTunesDataStore: DataStore<Preferences> by preferencesDataStore(name = "skytunes_native_settings")

enum class AccentPreset(val id: String, val displayName: String, val hex: String) {
    SKY_CYAN("sky-cyan", "Sky Cyan", "#22D3EE"),
    EMERALD("emerald-pulse", "Emerald", "#10B981"),
    INDIGO("indigo-wave", "Indigo", "#818CF8"),
    WARM_AMBER("amber-glow", "Warm Amber", "#F59E0B"),
    STUDIO_ROSE("rose-studio", "Studio Rose", "#F43F5E"),
    CUSTOM("custom", "Custom", "#22D3EE");

    companion object {
        fun fromId(id: String): AccentPreset = entries.firstOrNull { it.id == id } ?: SKY_CYAN
    }
}

enum class VisualizerStyle(val id: String, val label: String) {
    BARS("bars", "Bars"),
    WAVE("wave", "Wave"),
    MIRROR("mirror", "Mirror");

    companion object {
        fun fromId(id: String): VisualizerStyle = entries.firstOrNull { it.id == id } ?: BARS
    }
}

data class EqPresetSpec(
    val id: String,
    val name: String,
    val gainsDb: List<Float>
)

object EqPresets {
    val BAND_LABELS = listOf("32", "64", "125", "250", "500", "1K", "2K", "4K", "8K", "16K")
    val DEFAULTS = listOf(
        EqPresetSpec("flat", "Flat", listOf(0f, 0f, 0f, 0f, 0f, 0f, 0f, 0f, 0f, 0f)),
        EqPresetSpec("bass-boost", "Bass Boost", listOf(7f, 6f, 4.5f, 2f, 0.5f, 0f, 0f, 0f, 0f, 0f)),
        EqPresetSpec("rock", "Rock", listOf(4.5f, 3.5f, 1.5f, -1f, -2f, 0f, 2.5f, 4f, 5f, 4.5f)),
        EqPresetSpec("vocal-clarity", "Vocal", listOf(-2f, -1.5f, 0f, 2f, 4f, 4.5f, 3.5f, 2f, 1f, 0f)),
        EqPresetSpec("treble", "Treble", listOf(-1f, -0.5f, 0f, 0f, 0.5f, 1.5f, 3f, 5f, 6.5f, 7f)),
        EqPresetSpec("edm-club", "EDM / Club", listOf(7.5f, 6f, 3.5f, 0f, -1.5f, 0.5f, 2.5f, 4.5f, 5.5f, 4f)),
        EqPresetSpec("hip-hop", "Hip-Hop", listOf(6.5f, 5.5f, 3.5f, 1f, -1f, -0.5f, 1f, 2.5f, 3.5f, 3f)),
        EqPresetSpec("acoustic", "Acoustic Studio", listOf(2.5f, 2f, 1f, 0f, 1.5f, 2f, 2.5f, 3f, 2.5f, 1.5f)),
        EqPresetSpec("late-night", "Late Night", listOf(3f, 2f, 0.5f, -0.5f, 0f, 1f, 1.5f, 0.5f, -1f, -2f)),
        EqPresetSpec("podcast-voice", "Spoken / Podcast", listOf(-6f, -4f, -1.5f, 1f, 3.5f, 4.5f, 4f, 2f, 0f, -2f))
    )
}

data class SkyTunesSettings(
    val themeMode: String = "dark", // "dark" | "light" | "auto"
    val accentPresetId: String = AccentPreset.SKY_CYAN.id,
    val customAccentHex: String = "#22D3EE",
    val dynamicArtworkTheme: Boolean = false,
    val crossfadeSeconds: Int = 0, // 0 = Gapless
    val normalizationEnabled: Boolean = false, // ALWAYS OFF by default (crackles on some devices)
    val playbackRate: Float = 1.0f, // 0.5x .. 2.0x without chipmunk pitch
    val streamCacheLimitMb: Int = 500, // Configurable SimpleCache LRU cap
    val wifiOnlyDownloads: Boolean = true,
    val hapticsEnabled: Boolean = true,
    val resumeOnFocusGain: Boolean = true,
    val eqEnabled: Boolean = false,
    val activeEqPresetId: String = "flat",
    val eqGainsDb: List<Float> = EqPresets.DEFAULTS.first().gainsDb,
    val bassBoostStrength: Int = 0, // 0..1000
    val virtualizerStrength: Int = 0, // 0..1000
    val loudnessGainMb: Int = 180, // conservative +1.8 dB when normalization explicitly enabled
    val visualizerStyle: VisualizerStyle = VisualizerStyle.BARS,
    val librarySortMode: String = "title-asc",
    val libraryStorageScope: String = "all", // "all" | "device" | "cloud"
    val shuffleEnabled: Boolean = false,
    val repeatMode: String = "all", // "off" | "all" | "one"
    val lastQueueIndex: Int = 0,
    val lastPositionMs: Long = 0L,
    val driveAccountEmail: String = "",
    val driveAccessTokenEncrypted: String = "",
    val converterServerUrl: String = "",
    val converterServerTokenEncrypted: String = "",
    val ytDlpVersion: String = "bundled",
    val ytDlpLastUpdatedMs: Long = 0L,
    val updateServerBaseUrl: String = "https://ais-pre-v3jylapypryzu6fjcdhphd-300696030601.us-east1.run.app",
    val legacyMigrationCompleted: Boolean = false,
    val legacyMigrationSummary: String = ""
) {
    val activeAccentHex: String
        get() = if (accentPresetId == AccentPreset.CUSTOM.id) {
            customAccentHex
        } else {
            AccentPreset.fromId(accentPresetId).hex
        }
}

class SettingsStore(private val context: Context) {
    private object Keys {
        val THEME_MODE = stringPreferencesKey("theme_mode")
        val ACCENT_PRESET = stringPreferencesKey("accent_preset")
        val CUSTOM_ACCENT_HEX = stringPreferencesKey("custom_accent_hex")
        val DYNAMIC_ART_THEME = booleanPreferencesKey("dynamic_art_theme")
        val CROSSFADE_SEC = intPreferencesKey("crossfade_sec")
        val NORMALIZATION = booleanPreferencesKey("normalization_enabled")
        val PLAYBACK_RATE = floatPreferencesKey("playback_rate")
        val CACHE_LIMIT_MB = intPreferencesKey("stream_cache_limit_mb")
        val WIFI_ONLY_DL = booleanPreferencesKey("wifi_only_downloads")
        val HAPTICS = booleanPreferencesKey("haptics_enabled")
        val RESUME_FOCUS = booleanPreferencesKey("resume_on_focus_gain")
        val EQ_ENABLED = booleanPreferencesKey("eq_enabled")
        val EQ_PRESET = stringPreferencesKey("eq_preset")
        val EQ_GAINS = stringPreferencesKey("eq_gains_csv")
        val BASS_BOOST = intPreferencesKey("bass_boost_strength")
        val VIRTUALIZER = intPreferencesKey("virtualizer_strength")
        val LOUDNESS_MB = intPreferencesKey("loudness_gain_mb")
        val VIS_STYLE = stringPreferencesKey("visualizer_style")
        val LIB_SORT = stringPreferencesKey("library_sort_mode")
        val LIB_SCOPE = stringPreferencesKey("library_storage_scope")
        val SHUFFLE = booleanPreferencesKey("shuffle_enabled")
        val REPEAT = stringPreferencesKey("repeat_mode")
        val LAST_Q_INDEX = intPreferencesKey("last_queue_index")
        val LAST_POS_MS = longPreferencesKey("last_position_ms")
        val DRIVE_EMAIL = stringPreferencesKey("drive_account_email")
        val DRIVE_TOKEN_ENC = stringPreferencesKey("drive_token_enc")
        val CONV_SERVER_URL = stringPreferencesKey("converter_server_url")
        val CONV_TOKEN_ENC = stringPreferencesKey("converter_token_enc")
        val YTDLP_VER = stringPreferencesKey("ytdlp_version")
        val YTDLP_UPDATED = longPreferencesKey("ytdlp_last_updated_ms")
        val UPDATE_SERVER = stringPreferencesKey("update_server_base_url")
        val MIGRATED = booleanPreferencesKey("legacy_migration_done")
        val MIGRATION_SUMMARY = stringPreferencesKey("legacy_migration_summary")
    }

    val settingsFlow: Flow<SkyTunesSettings> = context.skyTunesDataStore.data.map { p ->
        val parsedGains = p[Keys.EQ_GAINS]
            ?.split(",")
            ?.mapNotNull { it.toFloatOrNull()?.coerceIn(-12f, 12f) }
            ?.takeIf { it.size == 10 }
            ?: EqPresets.DEFAULTS.first().gainsDb

        SkyTunesSettings(
            themeMode = p[Keys.THEME_MODE] ?: "dark",
            accentPresetId = p[Keys.ACCENT_PRESET] ?: AccentPreset.SKY_CYAN.id,
            customAccentHex = p[Keys.CUSTOM_ACCENT_HEX] ?: "#22D3EE",
            dynamicArtworkTheme = p[Keys.DYNAMIC_ART_THEME] ?: false,
            crossfadeSeconds = (p[Keys.CROSSFADE_SEC] ?: 0).coerceIn(0, 12),
            normalizationEnabled = p[Keys.NORMALIZATION] ?: false,
            playbackRate = (p[Keys.PLAYBACK_RATE] ?: 1.0f).coerceIn(0.5f, 2.0f),
            streamCacheLimitMb = (p[Keys.CACHE_LIMIT_MB] ?: 500).coerceIn(100, 2048),
            wifiOnlyDownloads = p[Keys.WIFI_ONLY_DL] ?: true,
            hapticsEnabled = p[Keys.HAPTICS] ?: true,
            resumeOnFocusGain = p[Keys.RESUME_FOCUS] ?: true,
            eqEnabled = p[Keys.EQ_ENABLED] ?: false,
            activeEqPresetId = p[Keys.EQ_PRESET] ?: "flat",
            eqGainsDb = parsedGains,
            bassBoostStrength = (p[Keys.BASS_BOOST] ?: 0).coerceIn(0, 1000),
            virtualizerStrength = (p[Keys.VIRTUALIZER] ?: 0).coerceIn(0, 1000),
            loudnessGainMb = (p[Keys.LOUDNESS_MB] ?: 180).coerceIn(0, 600),
            visualizerStyle = VisualizerStyle.fromId(p[Keys.VIS_STYLE] ?: "bars"),
            librarySortMode = p[Keys.LIB_SORT] ?: "title-asc",
            libraryStorageScope = p[Keys.LIB_SCOPE] ?: "all",
            shuffleEnabled = p[Keys.SHUFFLE] ?: false,
            repeatMode = p[Keys.REPEAT] ?: "all",
            lastQueueIndex = (p[Keys.LAST_Q_INDEX] ?: 0).coerceAtLeast(0),
            lastPositionMs = (p[Keys.LAST_POS_MS] ?: 0L).coerceAtLeast(0L),
            driveAccountEmail = p[Keys.DRIVE_EMAIL] ?: "",
            driveAccessTokenEncrypted = p[Keys.DRIVE_TOKEN_ENC] ?: "",
            converterServerUrl = p[Keys.CONV_SERVER_URL] ?: "",
            converterServerTokenEncrypted = p[Keys.CONV_TOKEN_ENC] ?: "",
            ytDlpVersion = p[Keys.YTDLP_VER] ?: "bundled",
            ytDlpLastUpdatedMs = p[Keys.YTDLP_UPDATED] ?: 0L,
            updateServerBaseUrl = p[Keys.UPDATE_SERVER]
                ?: "https://ais-pre-v3jylapypryzu6fjcdhphd-300696030601.us-east1.run.app",
            legacyMigrationCompleted = p[Keys.MIGRATED] ?: false,
            legacyMigrationSummary = p[Keys.MIGRATION_SUMMARY] ?: ""
        )
    }

    suspend fun current(): SkyTunesSettings = settingsFlow.first()

    suspend fun update(transform: (SkyTunesSettings) -> SkyTunesSettings) {
        context.skyTunesDataStore.edit { p ->
            val cur = SkyTunesSettings(
                themeMode = p[Keys.THEME_MODE] ?: "dark",
                accentPresetId = p[Keys.ACCENT_PRESET] ?: AccentPreset.SKY_CYAN.id,
                customAccentHex = p[Keys.CUSTOM_ACCENT_HEX] ?: "#22D3EE",
                dynamicArtworkTheme = p[Keys.DYNAMIC_ART_THEME] ?: false,
                crossfadeSeconds = p[Keys.CROSSFADE_SEC] ?: 0,
                normalizationEnabled = p[Keys.NORMALIZATION] ?: false,
                playbackRate = p[Keys.PLAYBACK_RATE] ?: 1.0f,
                streamCacheLimitMb = p[Keys.CACHE_LIMIT_MB] ?: 500,
                wifiOnlyDownloads = p[Keys.WIFI_ONLY_DL] ?: true,
                hapticsEnabled = p[Keys.HAPTICS] ?: true,
                resumeOnFocusGain = p[Keys.RESUME_FOCUS] ?: true,
                eqEnabled = p[Keys.EQ_ENABLED] ?: false,
                activeEqPresetId = p[Keys.EQ_PRESET] ?: "flat",
                eqGainsDb = p[Keys.EQ_GAINS]?.split(",")?.mapNotNull { it.toFloatOrNull() }
                    ?.takeIf { it.size == 10 } ?: EqPresets.DEFAULTS.first().gainsDb,
                bassBoostStrength = p[Keys.BASS_BOOST] ?: 0,
                virtualizerStrength = p[Keys.VIRTUALIZER] ?: 0,
                loudnessGainMb = p[Keys.LOUDNESS_MB] ?: 180,
                visualizerStyle = VisualizerStyle.fromId(p[Keys.VIS_STYLE] ?: "bars"),
                librarySortMode = p[Keys.LIB_SORT] ?: "title-asc",
                libraryStorageScope = p[Keys.LIB_SCOPE] ?: "all",
                shuffleEnabled = p[Keys.SHUFFLE] ?: false,
                repeatMode = p[Keys.REPEAT] ?: "all",
                lastQueueIndex = p[Keys.LAST_Q_INDEX] ?: 0,
                lastPositionMs = p[Keys.LAST_POS_MS] ?: 0L,
                driveAccountEmail = p[Keys.DRIVE_EMAIL] ?: "",
                driveAccessTokenEncrypted = p[Keys.DRIVE_TOKEN_ENC] ?: "",
                converterServerUrl = p[Keys.CONV_SERVER_URL] ?: "",
                converterServerTokenEncrypted = p[Keys.CONV_TOKEN_ENC] ?: "",
                ytDlpVersion = p[Keys.YTDLP_VER] ?: "bundled",
                ytDlpLastUpdatedMs = p[Keys.YTDLP_UPDATED] ?: 0L,
                updateServerBaseUrl = p[Keys.UPDATE_SERVER]
                    ?: "https://ais-pre-v3jylapypryzu6fjcdhphd-300696030601.us-east1.run.app",
                legacyMigrationCompleted = p[Keys.MIGRATED] ?: false,
                legacyMigrationSummary = p[Keys.MIGRATION_SUMMARY] ?: ""
            )
            val next = transform(cur)
            p[Keys.THEME_MODE] = next.themeMode
            p[Keys.ACCENT_PRESET] = next.accentPresetId
            p[Keys.CUSTOM_ACCENT_HEX] = next.customAccentHex
            p[Keys.DYNAMIC_ART_THEME] = next.dynamicArtworkTheme
            p[Keys.CROSSFADE_SEC] = next.crossfadeSeconds.coerceIn(0, 12)
            p[Keys.NORMALIZATION] = next.normalizationEnabled
            p[Keys.PLAYBACK_RATE] = next.playbackRate.coerceIn(0.5f, 2.0f)
            p[Keys.CACHE_LIMIT_MB] = next.streamCacheLimitMb.coerceIn(100, 2048)
            p[Keys.WIFI_ONLY_DL] = next.wifiOnlyDownloads
            p[Keys.HAPTICS] = next.hapticsEnabled
            p[Keys.RESUME_FOCUS] = next.resumeOnFocusGain
            p[Keys.EQ_ENABLED] = next.eqEnabled
            p[Keys.EQ_PRESET] = next.activeEqPresetId
            p[Keys.EQ_GAINS] = next.eqGainsDb.joinToString(",")
            p[Keys.BASS_BOOST] = next.bassBoostStrength.coerceIn(0, 1000)
            p[Keys.VIRTUALIZER] = next.virtualizerStrength.coerceIn(0, 1000)
            p[Keys.LOUDNESS_MB] = next.loudnessGainMb.coerceIn(0, 600)
            p[Keys.VIS_STYLE] = next.visualizerStyle.id
            p[Keys.LIB_SORT] = next.librarySortMode
            p[Keys.LIB_SCOPE] = next.libraryStorageScope
            p[Keys.SHUFFLE] = next.shuffleEnabled
            p[Keys.REPEAT] = next.repeatMode
            p[Keys.LAST_Q_INDEX] = next.lastQueueIndex.coerceAtLeast(0)
            p[Keys.LAST_POS_MS] = next.lastPositionMs.coerceAtLeast(0L)
            p[Keys.DRIVE_EMAIL] = next.driveAccountEmail
            p[Keys.DRIVE_TOKEN_ENC] = next.driveAccessTokenEncrypted
            p[Keys.CONV_SERVER_URL] = next.converterServerUrl
            p[Keys.CONV_TOKEN_ENC] = next.converterServerTokenEncrypted
            p[Keys.YTDLP_VER] = next.ytDlpVersion
            p[Keys.YTDLP_UPDATED] = next.ytDlpLastUpdatedMs
            p[Keys.UPDATE_SERVER] = next.updateServerBaseUrl
            p[Keys.MIGRATED] = next.legacyMigrationCompleted
            p[Keys.MIGRATION_SUMMARY] = next.legacyMigrationSummary
        }
    }

    suspend fun saveDriveSession(email: String, plainAccessToken: String) {
        val enc = if (plainAccessToken.isBlank()) "" else SecureVault.encrypt(plainAccessToken)
        update { it.copy(driveAccountEmail = email.trim(), driveAccessTokenEncrypted = enc) }
    }

    suspend fun getDecryptedDriveToken(): String {
        val enc = current().driveAccessTokenEncrypted
        return if (enc.isBlank()) "" else SecureVault.decrypt(enc)
    }

    suspend fun saveConverterServerConfig(url: String, plainToken: String) {
        val enc = if (plainToken.isBlank()) "" else SecureVault.encrypt(plainToken)
        update { it.copy(converterServerUrl = url.trim(), converterServerTokenEncrypted = enc) }
    }

    suspend fun getDecryptedConverterToken(): String {
        val enc = current().converterServerTokenEncrypted
        return if (enc.isBlank()) "" else SecureVault.decrypt(enc)
    }
}
