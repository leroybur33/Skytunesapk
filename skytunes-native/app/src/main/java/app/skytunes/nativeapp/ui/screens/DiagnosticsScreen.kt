package app.skytunes.nativeapp.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import app.skytunes.nativeapp.ui.components.SkyIcons
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.skytunes.android.BuildConfig
import app.skytunes.nativeapp.ui.SkyTunesViewModel
import app.skytunes.nativeapp.ui.formatBytes
import app.skytunes.nativeapp.ui.formatTimeMs
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun DiagnosticsScreen(
    viewModel: SkyTunesViewModel,
    onBack: () -> Unit
) {
    val stalls by viewModel.stallEvents.collectAsState()
    val cacheUsage by viewModel.cacheUsageBytes.collectAsState()
    val offlineTracks by viewModel.offlineDownloads.collectAsState()
    val caps by viewModel.audioCapabilities.collectAsState()
    val settings by viewModel.settings.collectAsState()
    val dateFmt = remember { SimpleDateFormat("MM-dd HH:mm:ss", Locale.US) }

    Surface(
        modifier = Modifier.fillMaxSize().statusBarsPadding(),
        color = MaterialTheme.colorScheme.background
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                IconButton(onClick = onBack) {
                    Icon(SkyIcons.ArrowBack, contentDescription = "Back")
                }
                Text("Playback & Stall Diagnostics", style = MaterialTheme.typography.headlineSmall)
            }

            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                item {
                    Card(
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                        shape = RoundedCornerShape(14.dp)
                    ) {
                        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text("Native Engine Verification", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                            Text("Version: v${BuildConfig.VERSION_NAME} (Build ${BuildConfig.VERSION_CODE})", style = MaterialTheme.typography.bodySmall)
                            Text("UI Stack: 100% Jetpack Compose Material 3 (ZERO WebView)", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.primary)
                            Text("Audio Engine: Media3 ExoPlayer + OkHttp Single-Connection + SimpleCache LRU", style = MaterialTheme.typography.bodySmall)
                            Text("LoadControl: 25s min / 90s max / 2.5s start / 5.0s after rebuffer", style = MaterialTheme.typography.bodySmall)
                            Text("SimpleCache: ${formatBytes(cacheUsage.first)} / ${formatBytes(cacheUsage.second)}", style = MaterialTheme.typography.bodySmall)
                            Text("Offline Storage: ${offlineTracks.size} tracks (${formatBytes(offlineTracks.sumOf { it.offlineSizeBytes })})", style = MaterialTheme.typography.bodySmall)
                            Text("Normalization: ${if (settings.normalizationEnabled) "ON (User enabled)" else "OFF (Default safe)"}", style = MaterialTheme.typography.bodySmall)
                            Text("Audio Output: ${caps.outputRouteLabel} · Hardware EQ Bands: ${caps.eqBandCount}", style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }

                item {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = "Recorded Rebuffers / Stalls (${stalls.size})",
                            style = MaterialTheme.typography.titleMedium
                        )
                        if (stalls.isNotEmpty()) {
                            OutlinedButton(onClick = { viewModel.clearStallEvents() }) { Text("Clear Log") }
                        }
                    }
                }

                if (stalls.isEmpty()) {
                    item {
                        Text(
                            text = "0 rebuffer/underrun events recorded in Room stall_events table.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.primary
                        )
                    }
                }

                items(stalls, key = { it.id }) { ev ->
                    Card(
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                        shape = RoundedCornerShape(12.dp)
                    ) {
                        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text(ev.trackTitle, style = MaterialTheme.typography.titleSmall)
                                Text(dateFmt.format(Date(ev.timestampMs)), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                            Text(
                                text = "Pos ${formatTimeMs(ev.positionMs)} · Net: ${ev.networkType} · Buffer ahead: ${ev.bufferedAheadMs}ms · Recovery: ${ev.recoveryDurationMs}ms",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            if (ev.detail.isNotBlank()) {
                                Text(ev.detail, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.error)
                            }
                        }
                    }
                }
            }
        }
    }
}
