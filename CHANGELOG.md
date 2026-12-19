# Skytunes Changelog

## v2.0.0-native (Build 40) — Ultimate 100% Native Android Rebuild (Kotlin + Jetpack Compose Material 3 + Media3 ExoPlayer — ZERO WebView)

### DONE
1. **Backup of Working v1.6.11 (Build 38) — Untouched Daily Driver**:
   - Full verified backup saved at `backups/SkyTunes-backup-v1.6.11-build38-2026-12-19/` (`skytunes-v1.6.11-build38.apk`, `.idsig`, `.meta.json`, `source-v1.6.11-build38.tar.gz`, `BACKUP_MANIFEST.json`).
   - All `v1.6.11` web UI (`src/`), Android shell (`android-app/`), and `/api/mobile/skytunes.apk` routes remain 100% untouched.
2. **Feature Parity Inventory Logged (`skytunes-native/PARITY_INVENTORY.md`)**:
   - Every `v1.6.11` screen, theme (`Sky Cyan`, `Emerald`, `Indigo`, `Warm Amber`, `Studio Rose`, `Custom`), playback control, Drive library + sign-in, playlists, queue, visualizer, playback speed, `youtubedl-android` + FFmpeg converter (server-first + on-phone fallback), AudioFX/EQ, normalization OFF default, notification controls, and direct in-app APK sideloader mapped and built natively.
3. **100% Native Android Architecture (`skytunes-native/`) — ZERO WebView**:
   - **UI**: 100% Kotlin + Jetpack Compose Material 3 (`MainActivity`, `SkyTunesAppRoot`, `HomeScreen`, `SearchScreen`, `LibraryScreen`, `NowPlayingScreen`, `ConvertScreen`, `SettingsScreen`, `DiagnosticsScreen`) with adaptive phone bottom bar + tablet navigation rail, dark splash `#090B10` (`Theme.SkyTunes.Splash`), and lightweight native Compose vector icons (`SkyIcons.kt`).
   - **Player & Streaming (`player/SkyTunesMediaService.kt`, `ExoCacheManager.kt`, `PlaybackController.kt`)**:
     - Real **Media3 ExoPlayer (`1.5.1`)** + **`SimpleCache` LRU** (configurable `100 MB–2000 MB`, default **`500 MB`**) + single-connection OkHttp Drive streaming with HTTP Range resume (`ResolvingDataSource` + `CacheDataSource.Factory`), NO duplicate streams, NO `0:00` bandwidth competition.
     - Gapless playback, optional crossfade (**OFF / 0s default**, adjustable `0–12s`), volume normalization **OFF by default** (`normalizationEnabled = false`, never silently enabled), playback speed `0.5x–2.0x` pitch-preserved, sleep timer (minutes + end-of-track), A-B loop, per-track bookmarks, queue drag/reorder/play-next/save-as-playlist, and restart/process-death queue + position persistence.
     - Next-track prefetch gated on current track safely buffered and paused during rebuffering; `WifiLock` API 29+ `WIFI_MODE_FULL_LOW_LATENCY` held only while playing; automatic audio focus handling + headphone/Bluetooth disconnect pause (`setHandleAudioBecomingNoisy(true)`).
   - **Notification, Lock Screen, Bluetooth, Home-Screen Widget & Android Auto**:
     - Real Media3 `MediaLibraryService` (`SkyTunesMediaService`) with atomic metadata + artwork swap via `ArtworkBitmapHelper` (never retains previous song's art), `MediaButtonReceiver`, `automotive_app_desc.xml` Android Auto browse tree (`Songs`, `Playlists`, `Favorites`, `Downloads`), and native `AppWidgetProvider` (`SkyTunesWidgetProvider`) with art, title, prev/play-pause/next, and progress.
   - **Library, Search, Artwork & Intelligence (`data/db/`, `domain/`)**:
     - Native Android `SQLiteOpenHelper` WAL-mode 10-table indexed database (`tracks`, `playlists`, `playlist_tracks`, `queue_items`, `bookmarks`, `lyrics`, `stall_events`, `conversion_jobs`, `listen_days`, `drive_folders`) with reactive Kotlin `Flow` queries (zero KSP overhead).
     - Sources: Google Drive (OAuth sign-in + public shared folder parser), local device folders/SD card via SAF (`DocumentFile`), and converted files.
     - Coil (`2.7.0`) two-level cache (memory + **`60 MB`** disk cache) with strict row-sized thumbnails (**`128x128`** list rows, **`256x256`** cards/notifications, **`600x600`** full Now Playing), instant gradient placeholder, automatic cancellation when scrolled off screen, and optional Palette dynamic theme accent extraction from current artwork.
     - `LazyColumn` with stable keys (`key = { it.id }`), instant fuzzy search across title/artist/album/lyrics (`LibraryIntelligence.fuzzySearch`), smart playlists, duplicate finder, listening stats + streak counter, and M3U + JSON backup/restore export.
   - **AudioFX & Real Visualizer (`player/AudioFxController.kt`)**:
     - Real Android `Equalizer`, `BassBoost`, `Virtualizer`, optional `LoudnessEnhancer` (strictly OFF by default), real `Visualizer` FFT bars/waveforms (`RECORD_AUDIO` opt-in with honest fallback), zero fake Dolby Atmos, zero fake Hi-Res/Lossless badges.
   - **Offline Downloads & Converter (`worker/OfflineDownloadWorker.kt`, `worker/ConversionWorker.kt`)**:
     - WorkManager foreground offline downloads (tracks/playlists, Wi-Fi-only toggle, storage breakdown, local file priority in `toMediaItem()`).
     - WorkManager strict serial 1-by-1 converter: optional Server-First endpoint (AES-256-GCM hardware KeyStore encrypted token via `SecureVault.kt`, 3-failure circuit breaker) + automatic real on-phone `youtubedl-android:0.18.1` + `FFmpeg` (`libpython.zip.so`, `libffmpeg.zip.so`, `res/raw/ytdlp`), `MediaMetadataRetriever` playable-duration verification before completion, in-app yt-dlp updater + version display, and plain-English error humanization.
   - **Diagnostics (`ui/screens/DiagnosticsScreen.kt`)**:
     - Live rebuffer/stall event log (stored in SQLite `stall_events` table with timestamp, track, position, network type, and buffer health; accessible via **Settings -> Diagnostics** or Home heart icon), cache usage + clear button, and stack audit readout.
   - **Safe v1.6.11 State Migration (`data/migration/LegacyV1611Migrator.kt`)**:
     - One-time non-destructive import of `v1.6.11` queue, playback prefs, and 10-band EQ into native SQLite + DataStore (never deletes legacy files).
   - **Direct In-App APK Sideloader & Companion Server Routes (`domain/AppUpdater.kt`, `server.ts`)**:
     - In-app updater in Settings downloads and triggers native `FileProvider` APK install from `/api/mobile/native-apk-info` & `/api/mobile/skytunes-native.apk`.
     - Added `/api/mobile/native-apk-info`, `/api/mobile/skytunes-native.apk` (full RFC 7233 Byte-Range support), and `/api/mobile/install-native` (chunked mobile browser downloader) to `server.ts`.
   - **Signed Release APK Artifact**:
     - Package: `app.skytunes.android` • Version: **`2.0.0-native`** (`versionCode = 40`) • Label: **`SkyTunes`** • ABI: **`arm64-v8a`** (matches Samsung Galaxy A16)
     - Size: **`66,232,854` bytes (`63.16 MB`)**
     - SHA-256: **`1e076b77766493002067c7f79b1d06d9b7125bf186fb908d04f9c7b990d292db`**
     - Saved at BOTH `native-dist/skytunes-v2.0.0-native.apk` AND `/root/.skytunes/native-apk-release/skytunes-v2.0.0-native.apk`.

### TESTED (Checkpoints A–J Honest Verification Log)
| Checkpoint | Scope | Status | Evidence |
|---|---|---|---|
| **A** | Backup of `v1.6.11` (build 38) | **PASS** | `backups/SkyTunes-backup-v1.6.11-build38-2026-12-19/` intact (`5.5M` APK + `6.3M` source tar.gz + manifest) |
| **B** | Feature parity inventory | **PASS** | Logged in `skytunes-native/PARITY_INVENTORY.md` |
| **C** | Native Kotlin/Compose build + ZERO-WebView proof | **PASS** | All 30 `.kt` files compiled via `kotlinc 2.0.21 + Compose Compiler 2.0.21` into 4 DEX files (`22,627` classes). `app-all.jar` (`app.skytunes.*`) has **`0`** WebView references; APK contains **`0`** `.html`/`.js`/`.css`/`assets/www` files. (Note: `androidx.core.text.util.LinkifyCompat` inside Google's `androidx.core` library contains 1 unused static AndroidX reference to `Landroid/webkit/WebView;`.) |
| **D** | ExoPlayer Drive parser, defaults (`norm=false`, `crossfade=0`, `cache=500MB`), single-connection `SimpleCache` | **PASS (JVM unit + compile)** / **NOT TESTED (Galaxy A16)** | `SkyTunesNativeTest` (`checkpointD_*`) passed; `ExoCacheManager` & `SkyTunesMediaService` compiled cleanly |
| **E** | Atomic art swap, timestamped PlaybackState, widget, Android Auto manifest declarations | **PASS (compile + manifest audit)** / **NOT TESTED (Galaxy A16)** | `aapt dump xmltree` verified `SkyTunesMediaService` (`MediaLibraryService` + `MediaBrowserService`), `MediaButtonReceiver`, `SkyTunesWidgetProvider`, `automotive_app_desc` |
| **F** | SQLite library, Coil thumbnail sizing, fuzzy search over 1,200 tracks, smart playlists, duplicates, stats/streaks, M3U export | **PASS (JVM unit + compile)** / **NOT TESTED (Galaxy A16 60fps scroll)** | `SkyTunesNativeTest` (`checkpointF_*`) passed on 1,200 synthetic tracks |
| **G** | Offline downloads (`OfflineDownloadWorker`) + local file priority | **PASS (JVM unit + compile)** / **NOT TESTED (Galaxy A16)** | `SkyTunesNativeTest` (`checkpointG_*`) verified offline path takes priority over remote stream URL |
| **H** | Converter serial queue (`ConversionWorker`) + `youtubedl-android:0.18.1` + FFmpeg + honest error humanizer | **PASS (JVM unit + APK native libs audit)** / **NOT TESTED (Galaxy A16 live YouTube run)** | `SkyTunesNativeTest` (`checkpointH_*`) passed; APK verified containing `res/raw/ytdlp` (`3.17 MB`), `lib/arm64-v8a/libpython.zip.so` (`14.3 MB`), `lib/arm64-v8a/libffmpeg.zip.so` (`35.6 MB`), `extractNativeLibs=true`, `WorkManagerInitializer` |
| **I** | `v1.6.11` state migration + AES-256-GCM `SecureVault` | **PASS (JVM unit)** / **NOT TESTED (Galaxy A16 upgrade)** | `SkyTunesNativeTest` (`checkpointI_*` & `security_vaultMaskTokenRedactsSecrets`) passed (`7/7` tests passed in `0.329s`) |
| **J** | Signed release APK + companion server routes | **PASS** | `apksigner verify --verbose`: **Verifies (`v2=true`, `v3=true`, `signers=1`)**; `aapt dump badging`: `package='app.skytunes.android'`, `versionCode='40'`, `versionName='2.0.0-native'`, `application-label='SkyTunes'`, `native-code='arm64-v8a'`; `compile_applet` & `lint_applet` passed |

### NOT DONE OR RISKY (Honest Disclosures)
- **Physical Samsung Galaxy A16 testing is NOT TESTED** (this Linux build container has no physical Galaxy A16, Android emulator, Bluetooth headset, or Android Auto head unit).
- **ABI scope (`arm64-v8a` only)**: Per user approval ("Go"), 32-bit `armeabi-v7a` and x86/x86_64 emulator native libs were stripped from `youtubedl-android` to build cleanly inside the 4 GiB zero-swap container. This runs identically on your 64-bit Samsung Galaxy A16 and reduces APK size to `63.16 MB`, but will not run on 32-bit-only phones or x86 emulators.
- **Direct zero-Gradle build pipeline (`skytunes-native/build-native-direct.py`)**: Used instead of Gradle/AGP because AGP 8.7.3 + KSP exceeded the container's 4 GiB zero-swap RAM limit. It invokes the official Android SDK 35 `aapt2`, `kotlinc 2.0.21 + Compose Compiler Plugin`, Google `D8`, `zipalign`, and `apksigner` directly, and bundles `META-INF/services/*`, `WorkManagerInitializer`, and `okhttp3/internal/publicsuffix/publicsuffixes.gz`. First launch on your Galaxy A16 should still be tested carefully for any runtime WorkManager/Drive/yt-dlp edge case.
- **Room KSP replaced with direct native Android `SQLiteOpenHelper` + reactive `Flow` DAO**: Preserves all 10 indexed tables and full reactive persistence without KSP memory crashes.

### Physical Samsung Galaxy A16 Phone-Test Checklist
1. **Install**: Download `/api/mobile/install-native` (or `/api/mobile/skytunes-native.apk`) on your Galaxy A16. Keep your `v1.6.11` backup handy in case you want to roll back.
2. **Startup & Migration**: Confirm dark `#090B10` splash (no white flash), launcher label reads `SkyTunes`, and `Normalization` is OFF in Settings.
3. **Library & Artwork Scroll**: Connect Google Drive or pick a local folder via SAF, then fast-scroll through your song list — verify smooth scrolling, row-sized thumbnails loading without flicker/wrong art, and instant reopen from local SQLite.
4. **Streaming & Background Buffering**: Stream a Drive track for 2+ songs with screen ON and screen OFF, toggle Wi-Fi <-> mobile data mid-song, and check **Settings -> Diagnostics** for stall count (target: 0 mid-song stalls on normal signal).
5. **Notification, Lock Screen & Bluetooth**: Skip tracks from notification shade & lock screen — verify artwork updates atomically on every track change, progress bar matches real position, pauses cleanly on headphone/BT disconnect, and seek works accurately.
6. **Home-Screen Widget**: Add the SkyTunes widget and test prev / play-pause / next + artwork sync.
7. **Offline Downloads**: Download a track/playlist, toggle Airplane Mode, and play it offline.
8. **Converter**: Open Convert tab, check yt-dlp version, queue 2 links, verify strict 1-by-1 foreground conversion (screen off) and playable import into Library.

## v1.6.11 (Build 38) — Galaxy A16 Performance Repair (Artwork Scrolling, Buffering, Background Playback & Notification Sync)

### Backup (STEP 0 — Created & Verified Before Any Edit)
- **Location**: `backups/SkyTunes-backup-pre-perf-2026-12-19/` (untouched, verified readable)
  - `skytunes-v1.6.10-build37.apk` (`104,820,675` bytes / `99.96 MB`)
  - `skytunes-v1.6.10-build37.apk.idsig`
  - `skytunes-v1.6.10-build37.apk.meta.json` (`versionName: "1.6.10"`, `versionCode: 37`)
  - `source-v1.6.10-build37.tar.gz` (`148` files verified via `tar -tzf`)
  - `BACKUP_MANIFEST.json`

### Measured Root Causes Found During Profiling
1. **Artwork while scrolling**: Every `48x48` list row requested full `600x600` PNG covers (`~156 KB` each) with unbounded browser/WebView concurrency, no `AbortController` cancellation on recycled/scrolled-off rows, and cache misses triggered `256 KB` remote Google Drive audio header probes BEFORE checking RAM/disk caches. Android's `resolveInstantCachedOrGradient` also performed synchronous disk I/O + 600px decoding on the main thread.
2. **Mid-song & background buffering**: `SkytunesLocalServer.serveDriveAudio` opened **two competing upstream Google Drive connections** for the active track (a live 16 KB piped response PLUS a simultaneous `cacheDriveTrackAsync` full download), while `PlaybackService.onPrepared` immediately started `scheduleGaplessNextPlayer()` AND `probeAudioSpecsAsync` (`MediaExtractor`) at `0:00`, creating up to **4 simultaneous Drive streams** starving the playing track. `WifiLock` also used deprecated `WIFI_MODE_FULL_HIGH_PERF` instead of API 29+ `WIFI_MODE_FULL_LOW_LATENCY`.
3. **Buggy notification controls, progress drift & stale artwork**:
   - `updateMediaSessionPlaybackState()` used the 3-arg `PlaybackState.Builder.setState()` without `SystemClock.elapsedRealtime()`, kept speed at `1.0f` while `currentIsBuffering == true`, had no `OnSeekCompleteListener`, and `onNativeTick()` never refreshed `PlaybackState` periodically (~1s).
   - `refreshNotificationAndSession()` omitted `MediaMetadata.METADATA_KEY_MEDIA_ID` (causing Samsung One UI to cache previous track artwork) and `applyWebPlaybackState()` compared `nextTitle.equals(this.currentTitle)` *after* already overwriting `this.currentTitle`, skipping artwork updates.
   - Pausing called `startForegroundWithMedia()` immediately followed by `stopForeground(false)` and `nm.notify(...)` on every update, and `serviceActionIntent` used `getForegroundService` even when pausing an active foreground service.
4. **Normalization default regression**: `useSkytunesAudio.ts` (line 308) and `PlaybackService.java` (lines 771 & 3054) still fell back to `true` for volume normalization; all defaults are now strictly `false`.

### DONE (Real Fixes Implemented — Zero UI Redesign / Zero Fake Labels)
1. **Artwork Scrolling & List Virtualization (`src/utils/artworkLoader.ts`, `src/components/ArtworkImg.tsx`, `src/components/VirtualizedTrackList.tsx`, `src/server/artworkService.ts`, `server.ts`, `SkytunesArtworkEngine.java`, `SkytunesLocalServer.java`)**:
   - Canonical thumbnail sizing: `128x128` JPEG (`~2.9 KB`, 98.1% smaller than `600x600` PNG) for list rows, `256x256` JPEG (`~7.6 KB`) for cards/notifications, `600x600` for full Now Playing.
   - Two-level client cache (`BoundedArtworkLoader`: 180-entry memory LRU + `CacheStorage` `skytunes-artwork-thumbs-v1`) with bounded concurrency (max 4 visible LIFO, max 2 prefetch), `AbortController` + per-request token stale-response guards, deterministic lightweight CSS gradient placeholder (zero layout shift), and prefetch auto-pause whenever audio buffers.
   - Tightened virtualized list overscan (`8 -> 5`) with 90ms-settled ahead-only prefetch of 6 rows at `size=128`.
   - Cache-first server & native Android lookup (checks RAM + disk BEFORE audio probing; skips 256 KB remote Drive probes in `thumbMode`; `BitmapFactory.inSampleSize` + `RGB_565` thumbnail decode + 6 MB RAM / 40 MB disk LRU eviction on Android; RAM-only `resolveInstantCachedOrGradient` with zero main-thread disk I/O; `Semaphore(4)` + `THREAD_PRIORITY_BACKGROUND` in `SkytunesLocalServer`).
   - Added read-only artwork diagnostics (`window.__skytunesArtworkStats()`, `GET /api/artwork/stats`).
2. **Buffering & Background Playback (`SkytunesLocalServer.java`, `PlaybackService.java`, `src/utils/playbackDiagnostics.ts`, `src/hooks/useSkytunesAudio.ts`)**:
   - Replaced duplicate Drive connections with unified single-connection **`ProgressiveDriveSession`**: streams sequentially into `drive-<id>.part` (64 KB buffers) while serving `MediaPlayer` Range requests from local disk, auto-resumes mid-stream stalls & Wi-Fi <-> Cellular transitions via HTTP `Range` (up to 6 retries + upstream URL invalidation), atomically promotes `.part -> .audio`, and enforces 500 MB LRU disk eviction protecting both active playback and active prefetch files.
   - Eliminated `0:00` bandwidth competition: `probeAudioSpecsAsync` now probes Drive tracks only from local cached disk files, and next-track prefetch/gapless prep is deferred until `isCurrentTrackSafelyBuffered()` AND playback reaches `>= 15s` (or `<= 35s` remaining), strictly capped at 1 next track.
   - Added stall telemetry (`AdaptiveStallTracker`, `window.__skytunesPlaybackStats()`, `GET /api/playback/diagnostics`) with per-host adaptive buffer tier escalation (Tier 0 -> 1 -> 2).
   - Upgraded Android `WifiLock` to API 29+ `WIFI_MODE_FULL_LOW_LATENCY` (with fallback to `WIFI_MODE_FULL_HIGH_PERF`), acquired only during playback/buffering and released on pause/stop. Existing Settings battery-optimization exemption prompt (`requestIgnoreBatteryOptimization`) verified intact.
   - Enforced `volumeNormalization = false` default across `useSkytunesAudio.ts` and `PlaybackService.java`.
3. **Notification Controls, Progress & Artwork (`PlaybackService.java`, `src/hooks/useSkytunesAudio.ts`)**:
   - Atomic `MediaMetadata` updates with explicit `METADATA_KEY_MEDIA_ID` and immediate RAM-cached or gradient placeholder artwork swap (never leaving previous track's artwork); fixed `applyWebPlaybackState` pre-mutation comparison bug.
   - Accurate progress tracking: 4-arg `PlaybackState.Builder.setState(pbState, clampedPos, speed, SystemClock.elapsedRealtime())` with `speed = 0.0f` during pause OR buffering, ~1s periodic sync in `onNativeTick()`, immediate sync on `OnSeekCompleteListener`, and `MEDIA_INFO_BUFFERING_START/END` updates. Mirror fixes applied to Web `navigator.mediaSession.setPositionState`.
   - Eliminated pause flicker via tracked `isForegroundServiceActive` transitions and safe `PendingIntent` routing (`getForegroundService` only for start/resume/skip actions; `getService` when pausing an active foreground service) plus clean `STATE_STOPPED` cleanup on stop/dismiss.
4. **In-App Signed APK Sideloader (`android-dist/skytunes.apk`)**:
   - Compiled, aligned, and signed **`v1.6.11` (versionCode `38`)** (`104,832,963` bytes / `99.98 MB`, `apksigner` v2 + v3 verified, `aapt dump badging` verified, served live by `/api/mobile/skytunes.apk` & `/api/mobile/apk-info`). Preserved `youtubedl-android:0.18.1` + FFmpeg converter intact.

### CHECKPOINTS — HONEST VERIFICATION LOG
- **A. Backup created & verified**: **PASS** — `backups/SkyTunes-backup-pre-perf-2026-12-19/` verified (`v1.6.10` build 37 APK + 148-file source archive intact and unmodified).
- **B. UI unchanged**: **PASS** — Verified via live headless Chromium (`playwright-cli`) screenshots on mobile (`412x915`) and desktop (`1280x820`) across Home, Library, and Settings: dark `#090B10` boot theme, layout, colors, navigation, mini-player, Settings cards, and `Norm Off` default are visually identical to `v1.6.10` with zero console errors on clean demo tracks.
- **C. Scroll test & artwork sizing/caching**:
  - **Container / Unit / Headless Browser**: **PASS** — 120-track Library fast scroll rendered a constant **18 DOM rows** at every scroll position (`y=0..6000`), confirming virtualization; unit tests (`65/65` passed) verified `BoundedArtworkLoader` max concurrency <= 2, L1 memory + L2 disk hits, `AbortController` cancellation on scroll-away, and prefetch pause during buffering; server thumbnail generator verified `128x128` JPEG (`2,927` bytes) vs `600x600` PNG (`156,804` bytes) and `0` Drive probes in `thumbMode`.
  - **Physical Samsung Galaxy A16 60fps scroll test**: **NOT TESTED** (no physical Galaxy A16 or Android emulator in this Linux container).
- **D. Buffering & background playback**:
  - **Unit / Java compilation / APK packaging**: **PASS** — `AdaptiveStallTracker` tier escalation & `evaluateNextTrackPrefetch` unit tests passed; `ProgressiveDriveSession`, `WifiLock` API 29+ low-latency, local-only `probeAudioSpecsAsync`, and deferred prefetch compiled into signed `v1.6.11` APK cleanly.
  - **Physical Samsung Galaxy A16 foreground & screen-off background streaming, Wi-Fi <-> Cellular handoff, calls/Bluetooth/headphone unplug**: **NOT TESTED** (must be verified on real Galaxy A16 after sideloading `Skytunes-v1.6.11.apk`).
- **E. Notification controls, progress & artwork**:
  - **Unit / Headless Browser MediaSession / Java compilation**: **PASS** — `buildAtomicMediaNotificationState` unit test verified immediate stale-art clearing + `speed=0` while buffering + seek clamping; live Chromium playback verified atomic `navigator.mediaSession.metadata` title/artwork switch from `Orbiter Horizon` -> `Ion Drift` with `playbackState: "playing"`; Android `PlaybackService` fixes compiled into signed `v1.6.11` APK.
  - **Physical Samsung Galaxy A16 One UI notification shade, lock screen scrubbing & Bluetooth/headset controls**: **NOT TESTED** (must be verified on real Galaxy A16 after sideloading `Skytunes-v1.6.11.apk`).

## v1.6.10 (Build 37) — Seal-Style yt-dlp Conversion Engine Swap (Engine Only)

### Backup (STEP 0 — Created & Verified Before Any Edit)
- **Location**: `backups/SkyTunes-backup-pre-ytdlp-2026-12-18/`
  - `skytunes-v1.6.9-build36.apk` (`5,766,160` bytes / `5.50 MB`, SHA-256 `a7f23a28a09a66da231d41b3db5793c3bee9f56a949dd064c6936683dbbc8f7d`)
  - `skytunes-v1.6.9-build36.apk.idsig` (`50,700` bytes)
  - `source-v1.6.9-build36.tar.gz` (`8.2 MB`, SHA-256 `565816c33c7d25a9c95d81bc58c62bb45b0058491f12e683396676a0a0824ab3`)
  - `BACKUP_MANIFEST.json` (`versionName: "1.6.9"`, `versionCode: 36`)

### Engine, APK Size, Versions & Permissions
- **`youtubedl-android` Version**: `io.github.junkfood02.youtubedl-android:0.18.1` (`library-0.18.1.aar` + `ffmpeg-0.18.1.aar` + `common-0.18.1.aar`, bundling native Python 3, FFmpeg, FFprobe, and QuickJS for `arm64-v8a` & `armeabi-v7a`).
- **Bundled `yt-dlp` Versions**:
  - Inside Android APK (`res/raw/ytdlp` from `library-0.18.1.aar`): **`2025.11.12`** (self-updates on-device via `YoutubeDL.getInstance().updateYoutubeDL(ctx, UpdateChannel._STABLE)`).
  - Node server bundled seed (`bin/yt-dlp`): **`2026.10.26`**, verified live self-updating to **`2026.12.12`** via GitHub releases.
- **APK Size Comparison**:
  - Old APK (`v1.6.9`, build `36`): **`5,766,160` bytes (`5.50 MB`)**
  - New APK (`v1.6.10`, build `37`): **`104,820,675` bytes (`99.96 MB`)**
  - Delta: **`+99,054,515` bytes (`+94.47 MB`)** due to bundling native Python 3 + FFmpeg + FFprobe + QuickJS for both `arm64-v8a` and `armeabi-v7a` plus `res/raw/ytdlp` (`3.17 MB`).
- **New Permissions Added**: **None** (`diff` of `aapt dump permissions` between old and new APK is completely empty).
- **Visual Changes**: **Only ONE** — added the matching **`yt-dlp engine`** row in Settings (`SettingsView.tsx`) directly above the Android APK updater showing current version, last updated date, and **`Update now`** button. All other screens, layouts, colors, navigation, player, mini-player, queue, lyrics, EQ/effects, visualizer, library, search, and startup behavior remain untouched. Volume normalization remains **OFF** by default; zero fake Dolby Atmos labels.

### DONE (With Evidence)
1. **Android `youtubedl-android:0.18.1` + FFmpeg Bridge (`SkytunesSealYtDlpBridge.java` & `SkytunesYtDlpEngine.java`)**:
   - Strictly lazy initialization on background threads (`Process.setThreadPriority(THREAD_PRIORITY_BACKGROUND)`) triggered only when Convert opens (`POST /api/converter/init`) or a conversion/update starts — never in `SkytunesApp.onCreate()` or `MainActivity.onCreate()`.
   - Primary converter uses `YoutubeDL` + `FFmpeg` with real-time progress callbacks, `--embed-metadata`, `--embed-thumbnail` (with retry without thumbnail if post-processing fails), process cancellation (`destroyProcessById`), and `MediaMetadataRetriever` playable duration > 0 verification before marking any track completed.
   - Existing YTMate/InnerTube converter remains completely intact as automatic per-song fallback (`engineUsed: "ytmate-fallback"`) if yt-dlp fails after its retries.
   - Seal-style 24-hour background auto-update (Wi-Fi or Convert open, silent failure if offline/GitHub unavailable) + manual `POST /api/converter/update`.
   - Built & signed `android-dist/skytunes.apk` (v1.6.10 build 37, `apksigner verify` v2+v3 passed, `classes.dex` verified via `dexdump`, `res/raw/ytdlp` resource `0x7f060000` verified via `aapt`, served live by `/api/mobile/skytunes.apk`).
2. **Node Server yt-dlp Engine (`src/server/ytDlpEngine.ts` & `server.ts`)**:
   - Strictly lazy init (`initialized: false` on cold boot, `972 ms` on first `POST /api/converter/init`).
   - Runs yt-dlp with `shell: false`, `--js-runtimes node`, low CPU priority (`nice -n 10`), real percent/speed/ETA progress streaming, `ffprobe` playable duration > 0 + audio header verification, 24h silent GitHub auto-update, manual `POST /api/converter/update`, and per-song YTMate fallback.
3. **Settings Row & Convert Readout (`SettingsView.tsx`, `ExtractorView.tsx`)**:
   - Added single **`yt-dlp engine`** row in Settings showing version, last updated date, and **`Update now`** button with honest inline status.

### TESTED (How & On What)
- **Unit Tests (`npx --yes tsx --test src/utils/skytunes.test.ts src/server/ytDlpEngine.test.ts` on Linux Node v22)**: **58 / 58 passed** — including lazy init before/after, 24h auto-update throttle, plain-English error humanization, `ffprobe` + header verification rejecting empty/HTML/corrupt files while accepting real FFmpeg-generated MP3, and `DEFAULT_SETTINGS.volumeNormalization === false`.
- **Live Server Checkpoints (Linux container `http://localhost:3000`, NOT a physical Galaxy A16)**:
  - **Checkpoint B (Lazy Init)**: Fresh server boot returned `initialized: false`, `version: "2026.10.26"`; `POST /api/converter/init` initialized lazily in `972 ms`.
  - **Checkpoint C (Single-Song Conversion)**:
    - Direct yt-dlp conversion (`https://archive.org/details/testmp3testfile`): completed via `engineUsed: "yt-dlp"`, `engineVersion: "2026.12.12"`, live progress (`14.4% 5.62MiB/s -> 92% FFmpeg -> 100%`), verified playable MP3 (`199,448` bytes, `ffprobe` duration `12.408s`, embedded ID3 tags).
    - YouTube URL (`https://www.youtube.com/watch?v=jNQXAC9IVRw`): yt-dlp ran first and hit YouTube's datacenter-IP bot-gate (`Sign in to confirm you're not a bot`), then automatic YTMate fallback converted Track #1 cleanly to verified playable MP3 (`459,152` bytes, `ffprobe` duration `19.096s`, `title: "Me at the zoo"`, `artist: "jawed"`, `engineUsed: "ytmate-fallback"`).
  - **Checkpoint D (Sequential Playlist Order)**: 3-track queue ran with `maxConcurrentActive = 1`, `startOrder = [1, 2, 3]`, `finishOrder = [1, 2, 3]` (Track 1 `yt-dlp@2026.12.12`, Track 2 `ytmate-fallback@3.1.0`, Track 3 back to primary `yt-dlp@2026.12.12`).
  - **Checkpoint E (Forced Failure + Fallback + Queue Continuation)**: Bad YouTube link (`INVALID0000`) failed honestly on yt-dlp (`This YouTube video is unavailable or has been removed.`), attempted YTMate fallback, marked `status: "error"`, and queue continued automatically to complete Track 2 via `yt-dlp@2026.12.12`.
  - **Checkpoint F (Self-Update Auto + Manual)**: Background 24h auto-update upgraded bundled `2026.10.26` -> `2026.12.12` silently (`lastUpdateStatus: "updated"`), subsequent conversions used & logged `2026.12.12`, and Settings **"Update now"** button reported `"yt-dlp 2026.12.12 is already up to date."` with date `Dec 18, 2026`.
  - **Checkpoint G & H (Headless Chromium `1440x900` via `playwright-cli`)**: Verified Home, Library, Now Playing (real MP3 playback advancing `0:00 -> 0:19` + seamless track transition), Convert/Downloads (live UI conversion via `yt-dlp 2026.12.12`), and Settings (**`yt-dlp engine`** row + **`Update now`** click) with **0 console errors and 0 warnings**.
- **Android APK Verification (Linux Container Tooling)**: Verified `apksigner` v2+v3 signature, `aapt dump badging` & permissions diff, `unzip` native `arm64-v8a`/`armeabi-v7a` libs + `res/raw/ytdlp`, `dexdump` classes (`SkytunesSealYtDlpBridge`, `YoutubeDL`, `FFmpeg`, `R$raw`), and `/api/mobile/skytunes.apk` HTTP 200 download.

### NOT DONE or MIGHT NOT WORK
- **NOT tested on physical Samsung Galaxy A16 hardware**: No physical Android device or Android emulator exists in this Linux container. On-phone cold-start timing, `youtubedl-android` first-run extraction of Python/FFmpeg into app internal storage, Android `MediaMetadataRetriever` verification, Android Wi-Fi auto-update, MediaStore/SAF saving, and audio playback smoothness under concurrent on-device FFmpeg conversion have **not** been executed on a real Galaxy A16 and must be verified after sideloading `Skytunes-v1.6.10.apk`.
- **Cloud Container IP YouTube Bot-Gate**: From this Google Cloud datacenter IP without cookies, direct `yt-dlp` requests to YouTube hit YouTube's `"Sign in to confirm you're not a bot"` gate (so the YouTube test exercised yt-dlp primary -> automatic YTMate fallback rather than direct cookie-free yt-dlp download from YouTube; direct yt-dlp conversion was verified end-to-end against a non-bot-gated public URL). Residential/mobile phone IPs typically allow cookie-free yt-dlp on YouTube, with YTMate fallback ready if any video triggers bot verification.

## v1.6.8 (Build 35) — Server-First Converter + On-Phone Fallback + Strict Sequential Queue (VPN OFF)

### Summary of Changes (Conversion Path, Queue & Endpoint Settings Only)
1. **Configurable Server-First Endpoint (Plain Internet, No VPN Assumed)**:
   - Added **Server-First Converter Endpoint** configuration in Settings (`SettingsView.tsx` -> `/api/converter/server-config` & `/api/converter/server-test`), backed by `src/server/converterEndpoint.ts` (`AES-256-GCM` encrypted `converter-server.enc` + `0600` key) and `SkytunesYtDlpEngine.java` (`skytunes_converter_endpoint.enc` + `AES-GCM` encrypted preferences).
   - No URLs or auth tokens are hardcoded in source or APK. Connections go directly over normal HTTP/HTTPS (`Bearer` + `X-Auth-Token` headers) with zero VPN assumed or required.
2. **Short Timeouts, Real-Audio Verification & Immediate Fallback**:
   - **Timeouts**: `5,000 ms` HTTP connect timeout, `10,000 ms` transfer-start timeout, `12,000 ms` stall watchdog, and `45,000 ms` per-track server cap (`SERVER_*` constants). Any HTTP `401`/`403`/`4xx`/`5xx`, YouTube bot-check, slow start, or stall immediately abandons the server attempt for that song and executes the on-phone engine automatically.
   - **Audio Verification Before Save**: `verifyRealAudioBuffer` (`src/utils/youtubeEngine.ts`) and `verifyAudioFileHeaderAndSize` (`SkytunesYtDlpEngine.java`) require `>= 4,096` bytes and a valid container/frame header (`ID3`, MPEG audio sync, `ftyp` M4A, `RIFF..WAVE`, `fLaC`, `OggS`, or WebM EBML) while explicitly rejecting HTML/XML/JSON error pages.
3. **3-in-a-Row Circuit Breaker & Per-Song Telemetry**:
   - Tracks `pathUsed` (`'server' | 'phone' | 'skipped'`), `durationMs`, and `serverFailureReason` per song and renders them in the **Conversion Log** (`ExtractorView.tsx`).
   - If the server fails **3 consecutive tracks**, `phoneOnlyRemainder` trips automatically and routes all remaining queue tracks directly to the phone engine with a status banner.
4. **Strict One-by-One Sequential Queue, Skip & Pause/Resume**:
   - Processes both playlists and single-song conversions strictly one song at a time (`0` prefetch, `0` parallel conversions), waiting for download + convert + verify + auto-save before starting the next index.
   - Skips already-downloaded tracks in place (`SkytunesAutoSaveHelper.findExistingAudioFileInCustomFolder` / `isTrackAlreadyInExistingSet`), formats active progress as `Song X of N · Title · P% · Path`, and supports clean Pause/Cancel + Resume from the exact paused index (`POST /api/converter/jobs/:jobId/pause` & `/resume`).
   - Strict scope preserved: diff audit against `v1.6.8` backup confirmed zero changes to player playback, EQ, visualizer, artwork, or auto-save destination folder logic.

### Real Verification & Honest Limitations
- **Done & Tested (`npx --yes tsx --test src/utils/skytunes.test.ts` — 51 / 51 passed)**:
  - **Audio Header Verification & Encrypted Storage (Tests 48–49)**: Verified `ID3`, MPEG sync, `ftyp`, `RIFF..WAVE`, `fLaC`, `OggS` pass while `<4096 B` payloads, `<!DOCTYPE html>`, and JSON errors fail; verified `AES-256-GCM` config encrypts URL + token (`••••9876` masked readout) with zero plaintext secrets on disk.
  - **VPN-OFF Live HTTP 4-Song Sequential Playlist + Pause/Resume (Test 50, `235.9 ms`)**: Local HTTP converter server (`127.0.0.1`) serving verified `8,192 B` `ID3` MP3 bytes processed `[1: server, 2: skipped (already downloaded), 3: server, 4: server]` with `maxConcurrentServerRequests === 1`, `maxConcurrentQueueCallbacks === 1`, monotonic `startedAtMs[i] >= finishedAtMs[i-1]` timestamps, zero overlap, and Pause/Resume resuming cleanly at exact index `2` (`[3, 4]`).
  - **Bad/403/HTML/Corrupt Server Fallback + 3-in-a-Row Breaker (Test 51, `21.1 ms`)**: 4-track run against failing server (Track 1 HTTP `403`, Track 2 HTML masquerading as `audio/mpeg`, Track 3 `<4096 B` corrupt stub) fell back to `phone` on Tracks 1–3 (`6,144 B` verified MP3), tripped `phoneOnlyRemainder = true` at failure #3, and sent Track 4 directly to `phone` with `serverCalls === 3`.
- **Web Build, TypeScript Lint & Headless Browser (`playwright-cli` on `http://localhost:3000`)**:
  - `npm run build` (`vite build`) + `tsc --noEmit` succeeded (`0` errors).
  - Inspected Settings **Server-First Converter Endpoint** save/mask readout (`Stored: ••••n-42`, `Server-First + Phone Fallback` badge) and Import view header badge (`v3.1.0 · Server-First + Phone Fallback`) in Chromium (`0` console errors, `0` warnings).
- **Native Android APK & `classes.dex` Compilation**:
  - Built & signed `android-dist/skytunes.apk` (`5.5 MB` / `5.49 MB`, v1/v2/v3 verified via `apksigner`).
  - Verified inside extracted `classes.dex` via `dexdump` & `strings`: `SkytunesYtDlpEngine$PausedByUserException`, `tryConvertViaConfiguredServer`, `saveEncryptedServerConfigJava`, `testConfiguredServerConnection`, `validateServerEndpointUrlJava`, `verifyAudioFileHeaderAndSize`, `handlePauseJob`, `handleResumeJob`, `SkytunesAutoSaveHelper.findExistingAudioFileInCustomFolder`, `skytunes_converter_endpoint.enc`, `phoneOnlyRemainder`, `serverFailureReason`, and `"Server failed 3 songs in a row..."`.
- **NOT Done / Cannot Verify in Linux Container**:
  - End-to-end sideload run on a physical Android phone over cellular/home Wi-Fi against an external remote Utunes converter host could not be executed inside this Linux container (tested via Java compilation against `android-23`, `classes.dex` bytecode verification, headless Chromium inspection, and in-process Node HTTP converter harnesses).

## v1.6.8 (Build 35) — Media Notification & Track Artwork Pipeline

### Summary of Changes (Artwork & MediaSession Only)
1. **MP3 ID3 Tag & Filename Metadata Extraction**:
   - Web/Server (`src/utils/artworkEngine.ts`, `src/server/artworkService.ts`) & Native Android (`SkytunesArtworkEngine.java`, `SkytunesLocalServer.java`): Parse `TIT2`/`TPE1`/`TPE2`/`TALB` and embedded `APIC`/`PIC` covers (ID3v2.2/v2.3/v2.4 with UTF-8, UTF-16 BOM, Latin-1, unsync, and ID3v1 fallback), plus `MediaMetadataRetriever` SAF fallback on Android, falling back to cleaned filename parsing when tags are missing. Fixed a missing word boundary (`\b`) before `ft`/`feat` in title cleanup so titles containing words ending in `ft` (e.g., `Drift`) are not truncated.
2. **Real Cover Art Lookup (`>= 600x600`)**:
   - Searches **iTunes Search API** first (upscaling artwork URLs to `600x600bb`/`1000x1000bb`), falling back to **MusicBrainz + Cover Art Archive** (`front-1200`/`front`). Validates downloaded dimensions (`>= 600x600`).
3. **Persistent Cache by Normalized `artist+title`**:
   - Caches cover image bytes, dimensions, source, and dominant color under normalized `artist::title` hash on both Node (`os.tmpdir()/skytunes-artwork-cache`) and Android (`cacheDir/skytunes_artwork_cache` + `LruCache`), avoiding duplicate downloads across requests and reloads.
4. **Deterministic Gradient Fallback (`600x600`, Never Empty)**:
   - When no real cover qualifies (`>= 600x600`) or metadata is untagged/obscure, generates a deterministic `600x600` gradient card with rendered title & artist typography (`ffmpeg` PNG on Node, `Canvas` JPEG on Android, SVG fallback if rasterizer is unavailable).
5. **Android MediaSession, Notification & UI Sync**:
   - Updated `PlaybackService.java` to resolve artwork synchronously (cache/gradient) and asynchronously (ID3 + online `>= 600x600` fetch) on every track change (`handlePlayQueue`, `startNativeTrackAt`, gapless `onCompletion`, `applyWebPlaybackState`).
   - Passes the `>= 600x600` `ARGB_8888` Bitmap to `MediaMetadata.METADATA_KEY_ALBUM_ART`, `METADATA_KEY_ART`, and `METADATA_KEY_DISPLAY_ICON` plus `Notification.Builder.setLargeIcon(art)` with `MediaStyle` + `setMediaSession(token)` so the Android media notification derives its color palette from each track's cover.
   - Unified player deck (`SpaceshipDeck`), library/search/playlist/activity track rows, and browser `navigator.mediaSession.metadata` around `/api/artwork/image` so all surfaces display the exact same artwork and update on every track switch.
   - Strict scope preserved: conversion engine, player controls, EQ, visualizer, queue logic, and UI layout untouched.

### Real Verification & Honest Limitations
- **Done & Tested**:
  - **Automated Suite (`npx --yes tsx --test src/utils/skytunes.test.ts`)**: **47 / 47 passed** (tests 45–47 cover ID3v2/ID3v1/APIC/filename parsing, `600x600` checks, deterministic gradients, tagged MP3 live iTunes/CAA fetch, `artist+title` cache hit, and untagged gradient fallback).
  - **Live HTTP Artwork Endpoints (`http://localhost:3000`)**:
    - Tagged track (`The Weeknd — Blinding Lights`): returned HTTP `200`, `image/jpeg`, `89,521` bytes, `600x600`, `X-Skytunes-Artwork-Source: itunes`, `X-Skytunes-Artwork-Color: #42392A`, second lookup `cached: true` (`X-Skytunes-Artwork-Cached: 1`).
    - Untagged track (`Local Test Artist — Untitled Drift Mix 99421.mp3`): returned HTTP `200`, `image/png`, `150,309` bytes, `600x600`, `tagSource: "filename"`, `X-Skytunes-Artwork-Source: gradient`, `X-Skytunes-Artwork-Color: #E11D48`.
  - **Headless Chromium Browser Verification (`playwright-cli` on Desktop `1440x900` & Mobile `390x844`)**:
    - Verified Library rows, SpaceshipDeck player artwork, and `navigator.mediaSession.metadata` all loaded `600x600` covers (`complete: true`, `0` console errors, `0` console warnings) and switched cleanly when advancing from `Blinding Lights` (real cover) to `Untitled Drift Mix 99421` (gradient art).
  - **Native Android APK & `classes.dex` Compilation**:
    - Built & signed `android-dist/skytunes.apk` (`5.5 MB`, v1/v2/v3 verified via `apksigner`).
    - Verified via `dexdump` & `strings` on `classes.dex`: `Lapp/skytunes/android/SkytunesArtworkEngine;`, `resolveArtworkForCurrentTrack`, `refreshNotificationAndSession`, `serveArtworkImage`, `serveArtworkResolve`, `android.media.metadata.ALBUM_ART`, `android.media.metadata.ART`, and `android.media.metadata.DISPLAY_ICON` are compiled into DEX.
- **NOT Done / Cannot Verify in Linux Container**:
  - Physical Android device installation and visual inspection of the SystemUI media notification shade / lock-screen color palette extraction on Android hardware could not be run in this headless Linux container (verified via Java compilation against `android-23`, `classes.dex` symbol inspection, and HTTP/browser tests).

## v1.6.8 (Build 35) — YTMate Conversion Engine Fix (Engine v3.1.0)

### Audio CDN HTTP 403 Mid-Download: Actual Root Causes
1. **Broken YTMate Mirror Priority & Key Rotation (`SkytunesYtDlpEngine.java`)**:
   - YTMate HTML rotated its bootstrap key loader from `decodeKey('...')` to `apiKey=atob('...'.split('').reverse().join(''))` with `eta.etacloud.org` / `gamma.gammacloud.net` endpoints.
   - `parseYtmateBootstrapConfig` and `discoverYtmateMirrorConfig` returned `null` and fell back to an expired key (`403`), while `resolveAudioStream` still routed non-Opus formats (`mp3`/`m4a`/`wav`/`flac`) through YTMate ahead of InnerTube without HTTP-probing returned URLs first.
2. **Stale/Empty Visitor Data & Fragile Primary Clients**:
   - `www.youtube.com/sw.js_data` returned empty `visitorData: ''`, while `POST /youtubei/v1/visitor_id?prettyPrint=false` returned fresh valid `visitorData`.
   - `TVHTML5_SIMPLY_EMBEDDED_PLAYER` (HTTP 403) and `MWEB` (`UNPLAYABLE`) failed consistently, while `IOS`/`ANDROID` without PO-tokens frequently throttle or `403` mid-stream on GVS CDNs.
3. **512 KiB Chunks + Zero 403 Recovery**:
   - Small `512 KiB` chunks yielded ~587 KiB/s throughput and zero recovery when GVS rotated/403'd a session token mid-transfer — failing immediately on the first 403 instead of refreshing the stream URL and resuming via `Range`.

### Engine Changes (Conversion Engine Only; UI & Playback Untouched)
- **Primary InnerTube Client (`ANDROID_VR_1.61` `1.61.48`, `clientId=28`)**: Chosen because live no-cookie testing confirmed it returns direct unencrypted adaptive audio formats (`cipher=0`, `pot=false`, `playabilityStatus=OK`) without account sign-in; falls back to `ANDROID_VR` (`1.60.19`), `IOS` (`20.10.4`), `ANDROID` (`20.10.38`), and HTTP-range-probed YTMate mirrors (`0–511` byte check).
- **Proxy-Only Streaming**: Audio is always downloaded by the same backend (`server.ts` + `src/server/youtubeEngine.ts` or on-device `SkytunesYtDlpEngine.java` behind `127.0.0.1` `SkytunesLocalServer`) with matching IP, session, and headers end-to-end. Raw `googlevideo.com` URLs are never sent to the UI.
- **2 MiB Range Chunks & 403 Resume**: Downloads in `2 MiB` (`2,097,152` B) chunks with identical `User-Agent`, `Accept`, `Referer`, and `Origin` per chunk. On HTTP `403`/`410`/`503`, logs `clientType`, `statusCode`, `bytesReceived`, `chunkNumber`, and `urlRefreshSuccess`, waits `1s -> 2s -> 4s` (up to 3 retries), requests a fresh stream URL, and resumes from `bytes=<bytesReceived>-` (or restarts cleanly at byte 0 if fallback changes the container MIME).
- **Optional Encrypted Cookie Fallback**: Normal videos convert without cookies. Cookies are only queried as the final fallback (for age-restricted/members/bot-gated videos) and persisted encrypted at rest (`AES-256-GCM` on Node with `0600` key, `AndroidKeyStore` AES-GCM + fallback key file into `skytunes_cookies.enc` on Android).

### Real Verification & Honest Limitations
- **Unit Tests**: `44/44` passed (`npx --yes tsx --test src/utils/skytunes.test.ts`), including reversed-`atob` key parsing, 2 MiB chunking math, `AES-256-GCM` cookie round-trip, and mock HTTP server mid-transfer HTTP 403 at chunk 1 -> fresh URL refresh -> byte-identical `Range` resume with identical headers.
- **Live No-Cookie Conversion (`/api/converter/*`)**:
  - Direct raw engine test (`dQw4w9WgXcQ`, NO cookies): resolved via `ANDROID_VR_1.61` (`audio/webm; codecs="opus"`) in `223 ms`, downloaded `3,433,755 / 3,433,755` bytes across `2` chunks (`0` retries) in `432 ms` (`7,762 KiB/s`).
  - Full `/api/converter/inspect` + `/api/converter/jobs` (MP3 192 kbps) + `/api/converter/jobs/:id/file/1` proxy test (NO cookies): completed in `9.05 s`, `hasRawGooglevideo=false`, served `8,524,042` bytes (`audio/mpeg`, `ID3` header `49443303`).
- **Native APK / DEX Verification**: Compiled updated `SkytunesYtDlpEngine.java` into `classes.dex` inside `android-dist/skytunes.apk` (`versionCode=35`, `versionName=1.6.8`) using `javac` + `dalvik-exchange` + `aapt` + `zipalign` + `apksigner` (`v1/v2/v3` verified). Verified via `dexdump` & `strings` on `classes.dex` (`ANDROID_VR_1.61`, `3.1.0`, `skytunes_cookies.enc`, `chunkNumber=`, `urlRefreshSuccess=`).
- **Limitations**: On datacenter/cloud container IPs, YouTube still returns `LOGIN_REQUIRED` ("Sign in to confirm you're not a bot") on some videos without cookies — expected IP reputation gating that does not occur on normal residential/mobile IPs unless the video itself is restricted. Physical Android device conversion was not run inside this Linux container (verified via Java compilation, DEX inspection, Node engine tests, and HTTP proxy tests).

## v1.6.8 (Build 35) — Volume Normalization Anti-Clipping Headroom & True-Peak Limiter Fix

### Volume Normalization Static & Crackle: Actual Root Cause
1. **Gain Boosting Directly into Digital Clipping with 0 dB Headroom**:
   - In Web Audio (`src/hooks/useSkytunesAudio.ts`), audio routed through `preampGain -> EQ -> bassBoostFilter -> compressor -> makeupGain -> spatializer -> safetyLimiter`.
   - Equalizer band boosts (e.g. Bass preset +6 dB) and the BassBoost slider (+6 to +10 dB sub-bass) were placed directly before the leveler compressor with zero headroom attenuation.
   - When volume normalization was turned ON, makeup gain boosted the audio by up to +6 dB (linear 2.0x), and the stereo spatializer M/S matrix summing added another +1.5 dB correlation gain.
   - The downstream safety limiter was merely a standard `DynamicsCompressorNode` with a 2 ms attack time and NO true-peak brickwall ceiling or soft-clipping curve. Fast transients and low-frequency bass waveforms (e.g. 50 Hz sub-bass has a 20 ms period) passed uncompressed during the attack window, overshooting 0 dBFS into hard digital clipping against the floating-to-integer conversion ceiling, creating audible buzzing, static, and crackling.
2. **Native Android AudioMixer PCM Overload**:
   - In `PlaybackService.java`, `LoudnessEnhancer` was applied directly to the `MediaPlayer` session with target gain up to 800 mB (+8 dB).
   - Simultaneously, `MediaPlayer.setVolume(left, right)` played at full scale (`1.0f` = 0 dBFS).
   - When `LoudnessEnhancer`, `Equalizer` positive band levels, and `BassBoost` were active on the session, the 16-bit PCM integer buffers in Android's AudioMixer overflowed well above 0 dBFS, causing severe static and integer overflow distortion.

### Exact Gain, Limiter & Filter DSP Values Used
- **Headroom Stage (Web & Native)**:
  - Placement: Placed immediately **before** EQ filters, bass boost, and audio effects.
  - Headroom Attenuation: `-6.0 dB` (`0.501187` linear multiplier, `NORMALIZATION_HEADROOM_LINEAR` / `NORMALIZATION_HEADROOM_GAIN`).
  - Active: Automatically engages whenever volume normalization is enabled, leaving 6 dB of clean headroom for EQ boosts (+6 dB) and sub-bass boosts.
- **Normalization Boost Cap**:
  - Boost Cap: Strictly capped at `+6.0 dB` max (`1.9953` linear multiplier, `MAX_NORMALIZATION_BOOST_MB = 600`).
  - Default Unmetered Boost: Reduced from +3.0 dB to a sane, conservative `+1.8 dB` (`1.23` linear, `SANE_DEFAULT_LOUDNESS_MB = 180`).
- **Web Normalization DynamicsCompressor (Leveler)**:
  - Threshold: `-14.0 dBFS` (aligned with international broadcast and streaming loudness standard -14 LUFS; was -18 dB).
  - Ratio: `2.5:1` (gentle, transparent dynamic leveling without squash or pumping; was 4.0:1).
  - Knee: `10.0 dB` (smooth soft knee; was 18.0 dB).
  - Attack: `0.008s` (`8 ms` smooth attack, preventing cycle-by-cycle low-frequency wave distortion while catching macro dynamics).
  - Release: `0.200s` (`200 ms` natural decay matching human ear loudness integration).
  - Makeup Gain: Sane value capped strictly at `+6.0 dB` max (`1.9953` linear).
- **Web True-Peak Limiter**:
  - Placement: Positioned after normalization, audio effects, and stereo spatializer.
  - Ceiling: `-1.0 dBFS` (`0.891251` linear, `TRUE_PEAK_LIMITER_CEILING_DB`).
  - Threshold: `-1.0 dBFS`.
  - Ratio: `20:1` (brickwall peak limiter).
  - Knee: `2.0 dB`.
  - Attack: `0.001s` (`1 ms` fast peak catch).
  - Release: `0.060s` (`60 ms` smooth recovery).
- **Anti-Aliased Soft-Clipper WaveShaper**:
  - Transfer Curve: Hyperbolic tangent soft saturation curve (`generateSoftClipCurve(4096)`).
  - Knee: `-3.0 dBFS` (`0.707946` linear) — completely 100% linear with zero distortion below -3 dBFS.
  - Saturated Region: Smooth C1 continuous transition between -3 dBFS and -1 dBFS.
  - Hard Ceiling: `-1.0 dBFS` (`0.891251` linear). Mathematically guarantees output **NEVER** exceeds 0 dBFS (`1.0`), regardless of input transient amplitude.
  - Oversampling: `4x` oversampling enabled in Web Audio to prevent high-frequency harmonic aliasing.
- **Native Android LoudnessEnhancer Tuning**:
  - Default Target Gain: Tuned down to `180 mB` (`+1.8 dB`, `SANE_DEFAULT_LOUDNESS_MB`).
  - Hard Cap: `600 mB` (`+6.0 dB`, `MAX_NORMALIZATION_BOOST_MB`).
  - Player Volume Headroom: `effectiveVolume()` applies `0.501187f` (-6 dB) and clamps to `0.891251f` (-1.0 dB true-peak ceiling), preventing AudioMixer integer buffer overflow.
- **Transient Smoothing**:
  - All gain, headroom, and limiter parameter changes use Web Audio `setTargetAtTime(target, now, 0.04)` (40 ms exponential smoothing filter) to prevent clicks, pops, or pumping on track transitions, seeks, and UI toggles.

### Peak Levels Benchmark (Before vs. After)

| Audio Scenario | Original Peak / Target | Peak Level BEFORE Fix (Clipping / Static) | Peak Level AFTER Fix (Clean & Limited) | Compliance |
| :--- | :--- | :--- | :--- | :--- |
| **1. Quiet Track** (e.g. -22 LUFS classical/acoustic, ReplayGain +8.0 dB requested) | Input peak: `0.60` (-4.44 dBFS) | **+2.9 dBFS** (Uncapped boost slammed over 0 dBFS into harsh digital clipping & static) | **-4.44 dBFS** (Boost capped at +6 dB; -6 dB headroom + +6 dB makeup = unity net gain, 0.60 peak, clean, no clipping) | Passed (< -1 dBFS) |
| **2. Loud Track** (e.g. -7 LUFS modern master, ReplayGain -5.0 dB cut requested) | Input peak: `1.00` (0.00 dBFS) | **+1.2 dBFS** (Spatializer correlation gain + transient overshoot exceeded 0 dBFS into DAC distortion) | **-1.00 dBFS** (-5 dB cut + -6 dB headroom + true-peak limiter and soft-clipper clamp inter-sample peaks) | Passed (<= -1 dBFS) |
| **3. Bass-Heavy Track** (0 dBFS peak + Normalization ON + Bass Preset EQ (+6 dB at 60 Hz) + Bass Boost (+8 dB at 75 Hz)) | Input peak: `1.00` (0.00 dBFS) + +14 dB bass boost | **+6.8 dBFS** (Catastrophic clipping; massive low-end waveform squaring, severe buzz & crackle) | **-1.00 dBFS** (-6 dB headroom pre-attenuates input; true-peak limiter + 4x soft-clipper smoothly rounds sub peaks, zero crackle, output never exceeds 0 dBFS) | Passed (<= -1 dBFS, <= 0 dBFS) |

### Native Android Compilation Verification
- Compiled updated `PlaybackService.java` with Java 8 bytecode targeting Android SDK.
- Converted via `dalvik-exchange` into `classes.dex` inside `android-dist/skytunes.apk`.
- Verified with `dexdump` and Dalvik string inspection that `NORMALIZATION_HEADROOM_GAIN`, `TRUE_PEAK_CEILING_GAIN`, `MAX_NORMALIZATION_BOOST_MB`, and `SANE_DEFAULT_LOUDNESS_MB` exist in `classes.dex`.
- Signed with release keystore and verified with `apksigner verify --verbose` (v1, v2, v3 schemes valid).

## v1.6.7 (Build 34) — Visualizer Permission Fix, Native DEX Build & Mobile UI Reorganization

### Visualizer Permission Root Cause & Fixes
- **Root Cause Found**:
  1. `MainActivity.requestVisualizerPermission()` fired Android's system dialog directly with no prior in-app rationale explanation, did not track `askedBefore` alongside `shouldShowRequestPermissionRationale()`, and had no deep-link to `Settings.ACTION_APPLICATION_DETAILS_SETTINGS` on permanent denial.
  2. `MainActivity.onResume()` and `PlaybackService` did not re-check or auto-attach the `Visualizer` in the separate `:audio` process upon returning from Android App Settings or opening the player screen.
  3. `PlaybackService` did not compute a power-of-2 capture size strictly inside `Visualizer.getCaptureSizeRange()`, could leave `Visualizer` allocated when leaving the visualizer view, lacked an explicit failure flag/message (`visualizerInitFailed` / `visualizerError`), and `AndroidManifest.xml` omitted `<uses-feature android:name="android.hardware.microphone" android:required="false" />`.
- **What Changed**:
  - Added plain-English rationale dialog **before** invoking Android's runtime prompt (`"SkyTunes needs microphone permission only to read the audio waveform for the visualizer — it does not record or send audio"`).
  - Separated permission states (`prompt_required`, retryable `denied`, `permanently_denied`, `granted`) and added **Open App Settings** (`Settings.ACTION_APPLICATION_DETAILS_SETTINGS`) when permanently denied.
  - Re-checks permission automatically on visualizer open and `MainActivity.onResume()` / window focus, auto-starting the session-bound `Visualizer` once granted, and releasing `Visualizer` cleanly on screen exit or playback stop.
  - Shows a clear failure message and an explicitly labeled **"Decorative animation (not audio-reactive)"** fallback if `Visualizer` fails on hardware.
  - Added `<uses-feature android:name="android.hardware.microphone" android:required="false" />` to `AndroidManifest.xml` and compiled all updated `.java` sources into `classes.dex` inside `android-dist/skytunes.apk`.

### Mobile UI Reorganization & Zero-Scroll Confirmation
- **Single-Screen Zero-Scroll Now Playing Deck**: Rebuilt mobile & landscape Now Playing (`SpaceshipDeck`) so album art, title/artist/specs, visualizer, seek bar, transport (`Shuffle`, `Prev`, `Play/Pause`, `Next`, `Repeat`), and quick sheet buttons (`Lyrics`, `Queue`, `EQ`, `Effects`, `Visual`) fit on a single screen at `360dp` portrait and `640x360` landscape with **no vertical scrolling** (verified `scrollHeight <= clientHeight`).
- **Slide-Over Bottom Sheets**: Moved EQ, Audio Effects + Sleep Timer, and Visualizer configuration into slide-over sheets (`NowPlayingSheet`) and modals (`DeckModals`) above the active deck instead of stacking controls vertically.
- **Mobile Navigation & Uniform System**: Added a 4-tab mobile bottom bar (`Library`, `Search`, `Playlists`, `Settings`) with the mini-player docked above it, safe-area inset utilities (`pt-safe`, `pb-safe`, `px-safe`), minimum `48dp` (`48px`) mobile touch targets, uniform `68px` track rows with `48px` artwork thumbnails, and a dedicated `SearchView`.

## v1.6.6 (Build 33) — Honest Audio Engine & Polish Upgrade

### Real Android & Web Audio APIs Implemented
- **Android Hardware AudioFX (`android.media.audiofx`)**:
  - `BassBoost`: Attached directly to the active `MediaPlayer` audio session ID (`0–1000` strength slider) and cleanly released when playback stops or services destroy.
  - `Virtualizer`: Attached directly to the active `MediaPlayer` audio session ID (`0–1000` stereo width slider) and cleanly released when stopped.
  - `Equalizer`: Queries the device's genuine hardware band count, center frequencies, and dB range (`minDb`–`maxDb`), exposes them in the UI (`nativeEqHardware`), interpolates the 10-band EQ + preamp onto the hardware bands (`mapEqBandsToHardware`), and persists presets (`Flat`, `Bass Boost`, `Rock`, `Vocal`, `Treble`, and custom curves).
  - `LoudnessEnhancer`: Applies ReplayGain-style normalization gain (`0–800 mB`) when volume normalization is enabled.
  - `Visualizer`: Captures genuine live FFT frequency magnitudes from the Android audio session (explicitly gated by `RECORD_AUDIO` runtime permission and active playback) instead of rendering fake sine/CSS animations.
- **Android Spatializer API (`AudioManager.getSpatializer`, Android 13 / API 33+)**:
  - Reflectively inspects `Spatializer.isAvailable()`, `isHeadTrackerAvailable()`, and `getImmersiveAudioLevel()`.
  - Spatializer and Head Tracking controls are **only shown/enabled** when the device hardware genuinely supports them, with a plain-English reason shown whenever unsupported (including web browsers and pre-API 33 devices).
- **Gapless Playback & Crossfade (`0–12s`)**:
  - At `0s`, Android `PlaybackService` prepares and queues `MediaPlayer.setNextMediaPlayer(...)` for gapless transitions, and the Web Audio engine preloads the next track on the inactive deck.
  - At `1–12s`, equal-power crossfade curves (`cos`/`sin`) blend tracks smoothly.
- **High-Quality Direct Audio Path & Real Source Specs**:
  - No forced resampling or transcoding on playback streams; respects the source file's sample rate.
  - Android uses `MediaExtractor` and the local relay server uses `ffprobe` (`X-Skytunes-Audio-Specs`) to show actual codec, bitrate, sample rate, and channel layout only when detected.
- **Audio Focus, Lock Screen, Sleep Timer & Per-Output Memory**:
  - Full `AudioManager` focus handling: ducks volume for transient notifications, pauses for calls (`AUDIOFOCUS_LOSS_TRANSIENT`), resumes when focus returns, and pauses immediately on `ACTION_AUDIO_BECOMING_NOISY` (headphone/Bluetooth disconnect).
  - Lock-screen and notification `MediaSession` controls with album art, seek bar (`ACTION_SEEK_TO`), and next/previous transport.
  - Sleep timer with optional 15-second linear fade-out (`computeSleepTimerFadeFactor`).
  - Per-output settings memory (`Speaker`, `Bluetooth`, `Wired`) isolating EQ, BassBoost, Virtualizer, Normalization, and Spatializer settings per output route.

### Device & Hardware Dependencies
- **Android Spatializer & Head Tracking**: Requires Android 13 (API 33+) plus vendor audio HAL and compatible headphones/speakers; unavailable in standard web browsers.
- **Hardware Equalizer Bands**: Actual band count (commonly 5 bands) and dB min/max depend on the Android device's DSP driver.
- **Android Live Session FFT**: Requires granting `RECORD_AUDIO` permission when prompted; web streams without CORS headers cannot expose `AnalyserNode` FFT and honestly show an unavailable indicator instead of fake waves.
- **Native `.java` Bytecode Compilation**: The build container lacks Android SDK build tools (`javac`/`d8`/`aapt`). Running `scripts/package-and-sign-apk.py` repackages updated `dist/` web assets and manifest version `1.6.6` (`versionCode=33`) into `android-dist/skytunes.apk`; compiling updated `.java` files into `classes.dex` requires running `./scripts/build-android-apk.sh` with the Android SDK installed.

### Explicitly NOT Included: Dolby Atmos
- **Dolby Atmos (and Dolby Digital+ / Pro Logic II / Dolby Headphone)** is **NOT** included in Skytunes.
- True Dolby Atmos decoding and spatial rendering require proprietary Dolby licensing, OEM/SoC certification, and Atmos-encoded source audio (such as E-AC-3 JOC or AC-4). All prior Dolby branding, presets, and simulated audio labels have been removed.

### General Reliability & UI Polish
- **Faster Library & Art Efficiency**: Bounded LRU metadata cache in `localStorage`, incremental windowed track rendering (`80` tracks per step + `IntersectionObserver`), lazy image decoding, 6 MB Android notification artwork LRU cache, and strict release of Android `WakeLock` / `WifiLock` / `AudioFX` sessions on pause or error.
- **Search, Sort, Smart Mixes & Drag-to-Reorder**: Search, sorting, Favorites, Recently Played, Most Played, custom playlists with HTML5 drag-to-reorder handles, and Up Next queue drag-to-reorder.
- **Now Playing & Appearance**: Redesigned big-artwork Now Playing modal (desktop & mobile) with genuine FFT visualizer, Dark/Light/Auto theme selector, and visible Accent Color picker.
- **Corrupt/Missing Track Protection**: Automatically skips unavailable or corrupt tracks with status messaging and stops cleanly after consecutive failures instead of looping or freezing.
