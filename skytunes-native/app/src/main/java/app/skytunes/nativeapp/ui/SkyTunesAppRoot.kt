package app.skytunes.nativeapp.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import app.skytunes.nativeapp.ui.components.SkyIcons
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import app.skytunes.nativeapp.ui.components.MiniPlayerBar
import app.skytunes.nativeapp.ui.screens.ConvertScreen
import app.skytunes.nativeapp.ui.screens.DiagnosticsScreen
import app.skytunes.nativeapp.ui.screens.HomeScreen
import app.skytunes.nativeapp.ui.screens.LibraryScreen
import app.skytunes.nativeapp.ui.screens.NowPlayingScreen
import app.skytunes.nativeapp.ui.screens.SearchScreen
import app.skytunes.nativeapp.ui.screens.SettingsScreen
import app.skytunes.nativeapp.ui.theme.SkyTunesTheme

enum class MainTab(val label: String, val icon: ImageVector) {
    HOME("Home", Icons.Filled.Home),
    SEARCH("Search", Icons.Filled.Search),
    LIBRARY("Library", SkyIcons.LibraryMusic),
    CONVERT("Convert", SkyIcons.SwapHoriz),
    SETTINGS("Settings", Icons.Filled.Settings)
}

@Composable
fun SkyTunesAppRoot(
    viewModel: SkyTunesViewModel,
    onPickLocalFolder: () -> Unit,
    onExportBackupJson: () -> Unit,
    onImportBackupJson: () -> Unit,
    onImportM3u: () -> Unit,
    onRequestMicPermission: () -> Unit,
    onOpenBatteryOptimization: () -> Unit
) {
    val settings by viewModel.settings.collectAsState()
    val dynamicAccent by viewModel.dynamicAccent.collectAsState()
    val playbackState by viewModel.playbackState.collectAsState()
    val statusMsg by viewModel.statusMessage.collectAsState()

    var activeTab by rememberSaveable { mutableStateOf(MainTab.HOME) }
    var showNowPlaying by rememberSaveable { mutableStateOf(false) }
    var showDiagnostics by rememberSaveable { mutableStateOf(false) }
    val snackbarHostState = remember { SnackbarHostState() }

    LaunchedEffect(statusMsg) {
        if (!statusMsg.isNullOrBlank()) {
            snackbarHostState.showSnackbar(statusMsg!!)
            viewModel.clearStatusMessage()
        }
    }

    val isWideScreen = LocalConfiguration.current.screenWidthDp >= 600

    SkyTunesTheme(settings = settings, dynamicArtworkAccent = dynamicAccent) {
        Box(modifier = Modifier.fillMaxSize()) {
            if (showDiagnostics) {
                DiagnosticsScreen(
                    viewModel = viewModel,
                    onBack = { showDiagnostics = false }
                )
            } else {
                Scaffold(
                    containerColor = MaterialTheme.colorScheme.background,
                    snackbarHost = { SnackbarHost(snackbarHostState) },
                    bottomBar = {
                        Column {
                            if (playbackState.currentTrack != null) {
                                MiniPlayerBar(
                                    playbackState = playbackState,
                                    onOpenNowPlaying = { showNowPlaying = true },
                                    onTogglePlay = { viewModel.playback.togglePlayPause() },
                                    onNext = { viewModel.playback.next() }
                                )
                            }
                            if (!isWideScreen) {
                                NavigationBar(containerColor = MaterialTheme.colorScheme.surface) {
                                    MainTab.entries.forEach { tab ->
                                        NavigationBarItem(
                                            selected = activeTab == tab,
                                            onClick = { activeTab = tab },
                                            icon = { Icon(tab.icon, contentDescription = tab.label) },
                                            label = { Text(tab.label) }
                                        )
                                    }
                                }
                            }
                        }
                    }
                ) { innerPadding ->
                    Row(
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(innerPadding)
                    ) {
                        if (isWideScreen) {
                            NavigationRail(
                                containerColor = MaterialTheme.colorScheme.surface,
                                modifier = Modifier.fillMaxHeight()
                            ) {
                                MainTab.entries.forEach { tab ->
                                    NavigationRailItem(
                                        selected = activeTab == tab,
                                        onClick = { activeTab = tab },
                                        icon = { Icon(tab.icon, contentDescription = tab.label) },
                                        label = { Text(tab.label) }
                                    )
                                }
                            }
                        }
                        Box(modifier = Modifier.weight(1f).fillMaxHeight()) {
                            when (activeTab) {
                                MainTab.HOME -> HomeScreen(
                                    viewModel = viewModel,
                                    onOpenLibrary = { activeTab = MainTab.LIBRARY },
                                    onOpenDiagnostics = { showDiagnostics = true },
                                    onPickLocalFolder = onPickLocalFolder
                                )
                                MainTab.SEARCH -> SearchScreen(viewModel = viewModel)
                                MainTab.LIBRARY -> LibraryScreen(
                                    viewModel = viewModel,
                                    onPickLocalFolder = onPickLocalFolder
                                )
                                MainTab.CONVERT -> ConvertScreen(
                                    viewModel = viewModel,
                                    onOpenSettings = { activeTab = MainTab.SETTINGS }
                                )
                                MainTab.SETTINGS -> SettingsScreen(
                                    viewModel = viewModel,
                                    onOpenDiagnostics = { showDiagnostics = true },
                                    onExportBackupJson = onExportBackupJson,
                                    onImportBackupJson = onImportBackupJson,
                                    onImportM3u = onImportM3u,
                                    onRequestMicPermission = onRequestMicPermission,
                                    onOpenBatteryOptimization = onOpenBatteryOptimization
                                )
                            }
                        }
                    }
                }
            }

            AnimatedVisibility(
                visible = showNowPlaying && playbackState.currentTrack != null,
                enter = slideInVertically(initialOffsetY = { it }),
                exit = slideOutVertically(targetOffsetY = { it })
            ) {
                NowPlayingScreen(
                    viewModel = viewModel,
                    onMinimize = { showNowPlaying = false },
                    onRequestMicPermission = onRequestMicPermission
                )
            }
        }
    }
}
