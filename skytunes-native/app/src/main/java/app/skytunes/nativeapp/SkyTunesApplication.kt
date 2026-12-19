package app.skytunes.nativeapp

import android.app.Application
import app.skytunes.nativeapp.data.db.SkyTunesDatabase
import app.skytunes.nativeapp.data.migration.LegacyV1611Migrator
import app.skytunes.nativeapp.data.prefs.SettingsStore
import app.skytunes.nativeapp.player.ArtworkBitmapHelper
import coil.ImageLoader
import coil.ImageLoaderFactory
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * SkyTunes Native Application class.
 * Keeps cold startup ultra-fast (NO heavy yt-dlp init or network calls on main thread!).
 */
class SkyTunesApplication : Application(), ImageLoaderFactory {
    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    lateinit var database: SkyTunesDatabase
        private set
    lateinit var settingsStore: SettingsStore
        private set

    override fun onCreate() {
        super.onCreate()
        database = SkyTunesDatabase.getInstance(this)
        settingsStore = SettingsStore(this)

        // One-time safe background migration from v1.6.11 if present on device
        appScope.launch {
            runCatching {
                LegacyV1611Migrator(this@SkyTunesApplication, database.dao(), settingsStore).migrateIfNeeded()
            }
        }
    }

    override fun newImageLoader(): ImageLoader = ArtworkBitmapHelper.getImageLoader(this)
}
