package app.skytunes.nativeapp.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.skytunes.android.BuildConfig
import app.skytunes.nativeapp.data.prefs.AccentPreset
import app.skytunes.nativeapp.data.prefs.EqPresets
import app.skytunes.nativeapp.data.prefs.VisualizerStyle
import app.skytunes.nativeapp.ui.SkyTunesViewModel
import app.skytunes.nativeapp.ui.formatBytes
import app.skytunes.nativeapp.ui.theme.parseHexColor
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun SettingsScreen(
    viewModel: SkyTunesViewModel,
    onOpenDiagnostics: () -> Unit,
    onExportBackupJson: () -> Unit,
    onImportBackupJson: () -> Unit,
    onImportM3u: () -> Unit,
    onRequestMicPermission: () -> Unit,
    onOpenBatteryOptimization: () -> Unit
) {
    val settings by viewModel.settings.collectAsState()
    val cacheUsage by viewModel.cacheUsageBytes.collectAsState()
    val offlineTracks by viewModel.offlineDownloads.collectAsState()
    val audioCaps by viewModel.audioCapabilities.collectAsState()
    val apkInfo by viewModel.apkUpdateInfo.collectAsState()
    val apkDownloadPct by viewModel.apkDownloadPct.collectAsState()
    val isBusy by viewModel.isBusy.collectAsState()

    var customHex by remember(settings.customAccentHex) { mutableStateOf(settings.customAccentHex) }
    var driveEmail by remember(settings.driveAccountEmail) { mutableStateOf(settings.driveAccountEmail) }
    var driveTokenInput by remember { mutableStateOf("") }
    var convServerUrl by remember(settings.converterServerUrl) { mutableStateOf(settings.converterServerUrl) }
    var convServerToken by remember { mutableStateOf("") }
    var updateServerUrl by remember(settings.updateServerBaseUrl) { mutableStateOf(settings.updateServerBaseUrl) }

    val totalOfflineBytes = remember(offlineTracks) { offlineTracks.sumOf { it.offlineSizeBytes } }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        item {
            Text("Settings", style = MaterialTheme.typography.headlineLarge)
            Text(
                text = "SkyTunes Native v${BuildConfig.VERSION_NAME} (Build ${BuildConfig.VERSION_CODE}) · Pure Kotlin + Compose + Media3",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.primary
            )
        }

        // 1. Appearance & Themes (Full v1.6.11 parity + Dynamic Artwork Color)
        item {
            SettingsCard("Appearance & Accent Themes") {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf("dark" to "Dark", "light" to "Light", "auto" to "System").forEach { (id, label) ->
                        FilterChip(
                            selected = settings.themeMode == id,
                            onClick = { viewModel.updateSettings { it.copy(themeMode = id) } },
                            label = { Text(label) }
                        )
                    }
                }
                Spacer(Modifier.height(6.dp))
                LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    items(AccentPreset.entries.filter { it != AccentPreset.CUSTOM }) { preset ->
                        val selected = settings.accentPresetId == preset.id
                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            modifier = Modifier.clickable { viewModel.selectAccentPreset(preset) }
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(34.dp)
                                    .clip(CircleShape)
                                    .background(parseHexColor(preset.hex))
                                    .border(
                                        width = if (selected) 3.dp else 1.dp,
                                        color = if (selected) Color.White else Color.Transparent,
                                        shape = CircleShape
                                    )
                            )
                            Text(preset.displayName, style = MaterialTheme.typography.labelSmall)
                        }
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = customHex,
                        onValueChange = { customHex = it },
                        label = { Text("Custom Hex") },
                        singleLine = true,
                        modifier = Modifier.weight(1f)
                    )
                    OutlinedButton(onClick = { viewModel.setCustomAccentHex(customHex) }) { Text("Apply") }
                }
                SettingsToggleRow(
                    title = "Dynamic Artwork Accent Color",
                    subtitle = "Extract accent color from current song's cover art via AndroidX Palette.",
                    checked = settings.dynamicArtworkTheme,
                    onCheckedChange = { on -> viewModel.updateSettings { it.copy(dynamicArtworkTheme = on) } }
                )
            }
        }

        // 2. Playback, Buffer Cache & Normalization Guardrail
        item {
            SettingsCard("Playback & Media3 SimpleCache") {
                Text(
                    "Stream Cache Cap: ${settings.streamCacheLimitMb} MB (Used: ${formatBytes(cacheUsage.first)})",
                    style = MaterialTheme.typography.titleSmall
                )
                Slider(
                    value = settings.streamCacheLimitMb.toFloat(),
                    onValueChange = { v -> viewModel.updateSettings { it.copy(streamCacheLimitMb = v.toInt()) } },
                    valueRange = 100f..2048f
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = { viewModel.clearStreamCache() }) { Text("Clear Stream Cache") }
                    OutlinedButton(onClick = onOpenDiagnostics) { Text("Stall Diagnostics") }
                }

                Spacer(Modifier.height(6.dp))
                Text(
                    "Crossfade: ${if (settings.crossfadeSeconds == 0) "OFF (Gapless)" else "${settings.crossfadeSeconds}s"}",
                    style = MaterialTheme.typography.titleSmall
                )
                Slider(
                    value = settings.crossfadeSeconds.toFloat(),
                    onValueChange = { v -> viewModel.updateSettings { it.copy(crossfadeSeconds = v.toInt()) } },
                    valueRange = 0f..12f,
                    steps = 11
                )

                Text(
                    "Playback Speed: ${"%.2f".format(settings.playbackRate)}x (pitch preserved)",
                    style = MaterialTheme.typography.titleSmall
                )
                Slider(
                    value = settings.playbackRate,
                    onValueChange = { v -> viewModel.updateSettings { it.copy(playbackRate = v) } },
                    valueRange = 0.5f..2.0f
                )

                SettingsToggleRow(
                    title = "Volume Normalization (OFF by default)",
                    subtitle = "Hardware LoudnessEnhancer (+${"%.1f".format(settings.loudnessGainMb / 100f)} dB). Kept OFF by default because boost/normalization can crackle on some speakers/DACs.",
                    checked = settings.normalizationEnabled,
                    onCheckedChange = { on -> viewModel.updateSettings { it.copy(normalizationEnabled = on) } }
                )
                SettingsToggleRow(
                    title = "Resume After Call / Audio Focus",
                    subtitle = "Automatically resume playback after transient audio interruptions.",
                    checked = settings.resumeOnFocusGain,
                    onCheckedChange = { on -> viewModel.updateSettings { it.copy(resumeOnFocusGain = on) } }
                )
                SettingsToggleRow(
                    title = "Haptic Feedback",
                    subtitle = "Subtle tactile confirmation on transport actions.",
                    checked = settings.hapticsEnabled,
                    onCheckedChange = { on -> viewModel.updateSettings { it.copy(hapticsEnabled = on) } }
                )
                OutlinedButton(onClick = onOpenBatteryOptimization, modifier = Modifier.fillMaxWidth()) {
                    Text("Prevent Android Battery Killing Background Playback")
                }
            }
        }

        // 3. Hardware AudioFX, EQ, Visualizer & Honest Dolby Note
        item {
            SettingsCard("AudioFX, Equalizer & Visualizer") {
                Text(
                    "Output Route: ${audioCaps.outputRouteLabel} · Hardware EQ Bands: ${audioCaps.eqBandCount}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.primary
                )
                SettingsToggleRow(
                    title = "Hardware Equalizer",
                    subtitle = "Real android.media.audiofx.Equalizer attached to ExoPlayer session.",
                    checked = settings.eqEnabled,
                    onCheckedChange = { on -> viewModel.updateSettings { it.copy(eqEnabled = on) } }
                )
                LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    items(EqPresets.DEFAULTS) { preset ->
                        FilterChip(
                            selected = settings.activeEqPresetId == preset.id,
                            onClick = { viewModel.selectEqPreset(preset.id) },
                            label = { Text(preset.name) }
                        )
                    }
                }
                Text("Bass Boost: ${settings.bassBoostStrength / 10}%", style = MaterialTheme.typography.labelMedium)
                Slider(
                    value = settings.bassBoostStrength.toFloat(),
                    onValueChange = { v -> viewModel.updateSettings { it.copy(bassBoostStrength = v.toInt()) } },
                    valueRange = 0f..1000f
                )
                Text("Virtualizer: ${settings.virtualizerStrength / 10}%", style = MaterialTheme.typography.labelMedium)
                Slider(
                    value = settings.virtualizerStrength.toFloat(),
                    onValueChange = { v -> viewModel.updateSettings { it.copy(virtualizerStrength = v.toInt()) } },
                    valueRange = 0f..1000f
                )
                Text("Visualizer Style", style = MaterialTheme.typography.labelMedium)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    VisualizerStyle.entries.forEach { st ->
                        FilterChip(
                            selected = settings.visualizerStyle == st,
                            onClick = { viewModel.setVisualizerStyle(st) },
                            label = { Text(st.label) }
                        )
                    }
                }
                Text(audioCaps.visualizerStatusLabel, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                if (!audioCaps.isRealFftActive) {
                    OutlinedButton(onClick = onRequestMicPermission) { Text("Enable Live AudioSession FFT") }
                }
                Text(
                    text = "Honest Audio Notice: SkyTunes does NOT include a fake 'Dolby Atmos' toggle. True Dolby Atmos requires proprietary Dolby licensing and system-level OS integration (use Samsung Sound settings on Galaxy devices).",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }

        // 4. Offline Downloads Storage Manager
        item {
            SettingsCard("Offline Downloads & Storage") {
                Text(
                    text = "${offlineTracks.size} offline track(s) · ${formatBytes(totalOfflineBytes)} used on device",
                    style = MaterialTheme.typography.titleSmall
                )
                SettingsToggleRow(
                    title = "Download on Wi-Fi Only",
                    subtitle = "Prevent offline download jobs from running over mobile data.",
                    checked = settings.wifiOnlyDownloads,
                    onCheckedChange = { on -> viewModel.updateSettings { it.copy(wifiOnlyDownloads = on) } }
                )
                if (offlineTracks.isNotEmpty()) {
                    OutlinedButton(onClick = { viewModel.clearAllOfflineDownloads() }) {
                        Text("Delete All Offline Downloads")
                    }
                }
            }
        }

        // 5. Google Drive Account Session (Encrypted at Rest)
        item {
            SettingsCard("Google Drive Library Credentials") {
                Text(
                    text = if (settings.driveAccountEmail.isNotBlank()) "Signed in: ${settings.driveAccountEmail} (Token encrypted with AES-256-GCM)" else "Not signed in — public Drive links work or add an OAuth Bearer token below.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                OutlinedTextField(
                    value = driveEmail,
                    onValueChange = { driveEmail = it },
                    label = { Text("Google Account Email") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = driveTokenInput,
                    onValueChange = { driveTokenInput = it },
                    label = { Text("OAuth Bearer Access Token (stored encrypted)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = {
                        viewModel.saveDriveCredentials(driveEmail, driveTokenInput)
                        driveTokenInput = ""
                    }) { Text("Save Drive Session") }
                    if (settings.driveAccountEmail.isNotBlank() || settings.driveAccessTokenEncrypted.isNotBlank()) {
                        OutlinedButton(onClick = { viewModel.saveDriveCredentials("", "") }) { Text("Sign Out") }
                    }
                }
            }
        }

        // 6. Converter Engine (yt-dlp + Optional Server-First)
        item {
            SettingsCard("yt-dlp & Server-First Converter") {
                val updatedDate = if (settings.ytDlpLastUpdatedMs > 0L) {
                    SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.US).format(Date(settings.ytDlpLastUpdatedMs))
                } else "Bundled (not yet updated)"
                Text("yt-dlp Version: ${settings.ytDlpVersion}", style = MaterialTheme.typography.titleSmall)
                Text("Last updated: $updatedDate", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Button(onClick = { viewModel.updateYtDlpNow() }, enabled = !isBusy) {
                    Text("Update yt-dlp Engine Now")
                }

                Spacer(Modifier.height(8.dp))
                OutlinedTextField(
                    value = convServerUrl,
                    onValueChange = { convServerUrl = it },
                    label = { Text("Optional Converter Server URL (leave blank for phone-only)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = convServerToken,
                    onValueChange = { convServerToken = it },
                    label = { Text("Server Auth Token (encrypted via Keystore)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Button(onClick = {
                    viewModel.saveConverterServer(convServerUrl, convServerToken)
                    convServerToken = ""
                }) { Text("Save Converter Server Config") }
            }
        }

        // 7. Backup & Restore + Migration Status
        item {
            SettingsCard("Backup, Restore & v1.6.11 Migration") {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = onExportBackupJson, modifier = Modifier.weight(1f)) { Text("Export JSON") }
                    OutlinedButton(onClick = onImportBackupJson, modifier = Modifier.weight(1f)) { Text("Restore JSON") }
                }
                OutlinedButton(onClick = onImportM3u, modifier = Modifier.fillMaxWidth()) {
                    Text("Import M3U / M3U8 Playlist")
                }
                if (settings.legacyMigrationSummary.isNotBlank()) {
                    Text(
                        text = "v1.6.11 Migration: ${settings.legacyMigrationSummary}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.primary
                    )
                }
            }
        }

        // 8. Direct In-App APK Downloader / Sideloader
        item {
            SettingsCard("Direct In-App APK Updater / Sideloader") {
                Text(
                    text = "Installed: v${BuildConfig.VERSION_NAME} (Build ${BuildConfig.VERSION_CODE})",
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.Bold
                )
                OutlinedTextField(
                    value = updateServerUrl,
                    onValueChange = { updateServerUrl = it },
                    label = { Text("Update Server Base URL") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = {
                        viewModel.updateSettings { it.copy(updateServerBaseUrl = updateServerUrl.trim()) }
                        viewModel.checkForApkUpdate()
                    }, enabled = !isBusy) {
                        Text("Check Server APK")
                    }
                    Button(
                        onClick = { viewModel.downloadAndInstallApk() },
                        enabled = apkDownloadPct < 0
                    ) {
                        Text(if (apkDownloadPct >= 0) "Downloading $apkDownloadPct%" else "Download & Install APK")
                    }
                }
                if (apkDownloadPct >= 0) {
                    LinearProgressIndicator(
                        progress = { apkDownloadPct / 100f },
                        modifier = Modifier.fillMaxWidth()
                    )
                }
                apkInfo?.let { info ->
                    Text(
                        text = "Server APK: v${info.versionName} (Build ${info.versionCode}) · ${formatBytes(info.sizeBytes)}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.primary
                    )
                }
            }
        }
    }
}

@Composable
private fun SettingsCard(title: String, content: @Composable () -> Unit) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        shape = RoundedCornerShape(16.dp)
    ) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
            content()
        }
    }
}

@Composable
private fun SettingsToggleRow(
    title: String,
    subtitle: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column(modifier = Modifier.weight(1f).padding(end = 10.dp)) {
            Text(title, style = MaterialTheme.typography.titleSmall)
            Text(subtitle, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Switch(checked = checked, onCheckedChange = onCheckedChange)
    }
}
