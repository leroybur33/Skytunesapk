package app.skytunes.nativeapp

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.core.content.ContextCompat
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.lifecycle.lifecycleScope
import app.skytunes.nativeapp.ui.SkyTunesAppRoot
import app.skytunes.nativeapp.ui.SkyTunesViewModel
import kotlinx.coroutines.launch

/**
 * Pure native Jetpack Compose entry Activity.
 * ZERO WebView. ZERO HTML/JS/CSS. Dark splash (#090B10) with zero white flash.
 */
class MainActivity : ComponentActivity() {
    private val viewModel: SkyTunesViewModel by viewModels()

    private val safFolderPicker = registerForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri: Uri? ->
        if (uri != null) {
            runCatching {
                contentResolver.takePersistableUriPermission(
                    uri,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION
                )
            }
            viewModel.scanSafFolder(uri)
        }
    }

    private val exportBackupLauncher = registerForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri: Uri? ->
        if (uri != null) {
            lifecycleScope.launch {
                val json = viewModel.buildBackupJson()
                runCatching {
                    contentResolver.openOutputStream(uri)?.use { it.write(json.toByteArray(Charsets.UTF_8)) }
                    viewModel.postMessage("Backup JSON exported successfully.")
                }.onFailure {
                    viewModel.postMessage("Backup export failed: ${it.message}")
                }
            }
        }
    }

    private val importBackupLauncher = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        if (uri != null) {
            runCatching {
                val text = contentResolver.openInputStream(uri)?.bufferedReader()?.use { it.readText() }.orEmpty()
                viewModel.restoreBackupJson(text)
            }.onFailure {
                viewModel.postMessage("Could not read backup file: ${it.message}")
            }
        }
    }

    private val importM3uLauncher = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        if (uri != null) {
            runCatching {
                val text = contentResolver.openInputStream(uri)?.bufferedReader()?.use { it.readText() }.orEmpty()
                val name = uri.lastPathSegment?.substringAfterLast('/')?.substringBeforeLast('.') ?: "Imported M3U"
                viewModel.importM3uPlaylist(name, text)
            }.onFailure {
                viewModel.postMessage("Could not read M3U file: ${it.message}")
            }
        }
    }

    private val permissionLauncher = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { results ->
        val micGranted = results[Manifest.permission.RECORD_AUDIO] == true
        if (micGranted) {
            viewModel.postMessage("Microphone permission granted — live AudioSession FFT enabled on next track/play.")
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            permissionLauncher.launch(arrayOf(Manifest.permission.POST_NOTIFICATIONS))
        }

        handleIncomingAudioIntent(intent)

        setContent {
            SkyTunesAppRoot(
                viewModel = viewModel,
                onPickLocalFolder = { safFolderPicker.launch(null) },
                onExportBackupJson = { exportBackupLauncher.launch("skytunes-backup.json") },
                onImportBackupJson = { importBackupLauncher.launch(arrayOf("application/json", "*/*")) },
                onImportM3u = { importM3uLauncher.launch(arrayOf("audio/x-mpegurl", "text/plain", "*/*")) },
                onRequestMicPermission = { permissionLauncher.launch(arrayOf(Manifest.permission.RECORD_AUDIO)) },
                onOpenBatteryOptimization = { openBatteryOptimizationSettings() }
            )
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIncomingAudioIntent(intent)
    }

    private fun handleIncomingAudioIntent(intent: Intent?) {
        if (intent?.action == Intent.ACTION_VIEW && intent.data != null) {
            viewModel.importIncomingAudioUri(intent.data!!)
        }
    }

    private fun openBatteryOptimizationSettings() {
        val req = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
            data = Uri.parse("package:$packageName")
        }
        runCatching { startActivity(req) }.onFailure {
            runCatching { startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) }
        }
    }
}
