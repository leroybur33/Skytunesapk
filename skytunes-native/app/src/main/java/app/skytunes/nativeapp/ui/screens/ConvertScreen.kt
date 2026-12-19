package app.skytunes.nativeapp.ui.screens

import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Settings
import app.skytunes.nativeapp.ui.components.SkyIcons
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.skytunes.nativeapp.ui.SkyTunesViewModel

@Composable
fun ConvertScreen(
    viewModel: SkyTunesViewModel,
    onOpenSettings: () -> Unit
) {
    val jobs by viewModel.conversionJobs.collectAsState()
    val playlists by viewModel.playlists.collectAsState()
    val settings by viewModel.settings.collectAsState()
    val isBusy by viewModel.isBusy.collectAsState()

    var urlInput by rememberSaveable { mutableStateOf("") }
    var format by rememberSaveable { mutableStateOf("mp3") }
    var bitrate by rememberSaveable { mutableIntStateOf(320) }
    var targetPlaylistId by rememberSaveable { mutableStateOf<String?>(null) }

    val formats = listOf("mp3", "m4a", "flac", "opus", "wav")
    val bitrates = listOf(320, 256, 192, 128)

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column {
                    Text("Audio Converter", style = MaterialTheme.typography.headlineLarge)
                    Text(
                        text = if (settings.converterServerUrl.isNotBlank()) {
                            "Engine: Server-First → Phone yt-dlp (${settings.ytDlpVersion})"
                        } else {
                            "Engine: On-Phone yt-dlp (${settings.ytDlpVersion}) + FFmpeg"
                        },
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.primary
                    )
                }
                IconButton(onClick = onOpenSettings) {
                    Icon(Icons.Filled.Settings, contentDescription = "Converter Settings")
                }
            }
        }

        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                shape = RoundedCornerShape(16.dp)
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedTextField(
                        value = urlInput,
                        onValueChange = { urlInput = it },
                        label = { Text("Paste URL(s) — one per line for serial queue") },
                        placeholder = { Text("https://youtu.be/... or SoundCloud / Bandcamp URL") },
                        minLines = 3,
                        maxLines = 6,
                        modifier = Modifier.fillMaxWidth()
                    )

                    Text("Format", style = MaterialTheme.typography.labelMedium)
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        items(formats) { f ->
                            FilterChip(
                                selected = format == f,
                                onClick = { format = f },
                                label = { Text(f.uppercase()) }
                            )
                        }
                    }

                    Text("Bitrate (kbps)", style = MaterialTheme.typography.labelMedium)
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        items(bitrates) { br ->
                            FilterChip(
                                selected = bitrate == br,
                                onClick = { bitrate = br },
                                label = { Text("${br}k") }
                            )
                        }
                    }

                    if (playlists.isNotEmpty()) {
                        Text("Auto-add to Playlist (optional)", style = MaterialTheme.typography.labelMedium)
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            item {
                                FilterChip(
                                    selected = targetPlaylistId == null,
                                    onClick = { targetPlaylistId = null },
                                    label = { Text("Library Only") }
                                )
                            }
                            items(playlists) { pl ->
                                FilterChip(
                                    selected = targetPlaylistId == pl.id,
                                    onClick = { targetPlaylistId = pl.id },
                                    label = { Text(pl.name) }
                                )
                            }
                        }
                    }

                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(
                            onClick = {
                                viewModel.enqueueConversions(urlInput, format, bitrate, targetPlaylistId)
                                urlInput = ""
                            },
                            enabled = urlInput.isNotBlank(),
                            modifier = Modifier.weight(1f)
                        ) {
                            Icon(SkyIcons.Download, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("Convert (1-by-1)")
                        }
                        OutlinedButton(onClick = { viewModel.updateYtDlpNow() }, enabled = !isBusy) {
                            Icon(Icons.Filled.Refresh, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("Update yt-dlp")
                        }
                    }

                    Text(
                        text = "Runs strictly ONE track at a time in a foreground WorkManager service so screen-off won't interrupt conversions. Output files are verified as playable audio before being added to Room.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }

        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("Conversion Queue (${jobs.size})", style = MaterialTheme.typography.headlineSmall)
                if (jobs.any { it.status in listOf("completed", "failed", "cancelled") }) {
                    TextButton(onClick = { viewModel.clearFinishedConversions() }) {
                        Icon(SkyIcons.DeleteSweep, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(4.dp))
                        Text("Clear Done")
                    }
                }
            }
        }

        if (jobs.isEmpty()) {
            item {
                Text(
                    text = "No queued conversions. Converted tracks are saved locally, embedded with metadata/artwork, and immediately indexed in your Library.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }

        items(jobs, key = { it.id }) { job ->
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                shape = RoundedCornerShape(14.dp)
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = job.title,
                                style = MaterialTheme.typography.titleSmall,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Text(
                                text = job.sourceUrl,
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        if (job.status == "queued" || job.status == "running") {
                            IconButton(onClick = { viewModel.cancelConversionJob(job) }) {
                                Icon(SkyIcons.Cancel, contentDescription = "Cancel", tint = MaterialTheme.colorScheme.error)
                            }
                        }
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Text(
                            text = "${job.format.uppercase()} ${job.bitrateKbps}k · ${job.engineUsed}",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        val statusColor = when (job.status) {
                            "completed" -> MaterialTheme.colorScheme.primary
                            "failed" -> MaterialTheme.colorScheme.error
                            else -> MaterialTheme.colorScheme.onSurface
                        }
                        Text(
                            text = "${job.status.uppercase()} ${if (job.status == "running") "${job.progressPct}%" else ""}",
                            style = MaterialTheme.typography.labelSmall,
                            fontWeight = FontWeight.Bold,
                            color = statusColor
                        )
                    }

                    if (job.status == "running") {
                        LinearProgressIndicator(
                            progress = { (job.progressPct / 100f).coerceIn(0f, 1f) },
                            modifier = Modifier.fillMaxWidth()
                        )
                    }

                    if (!job.errorMessage.isNullOrBlank()) {
                        Text(
                            text = job.errorMessage,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.error
                        )
                    }
                }
            }
        }
    }
}
