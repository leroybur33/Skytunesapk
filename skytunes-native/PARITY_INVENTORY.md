# SkyTunes v1.6.11 -> v2.0.0-native Parity & Ultimate Checklist (Checkpoint B)

## 1. Navigation & Core Screens (v1.6.11 Parity)
- **Home**: Greeting header, Continue Listening card, Quick Actions (Shuffle, Visualizer), Recently Added horizontal rail, Recently Played / Albums & Collections rails, Folder quick pills.
- **Search**: Instant fuzzy search across Title, Artist, Album, Lyrics with highlighted matches and grouped results (Songs, Albums, Artists, Playlists).
- **Library**: Songs, Albums, Artists, Playlists, Folders, Recently Added, Recently Played, Most Played, Favorites, Downloads; persistent sort/filter/storage-scope (All / Device / Cloud); Compose `LazyColumn` with stable keys; duplicate finder + missing-artwork finder + metadata editor for local/converted files.
- **Convert**: yt-dlp (`youtubedl-android:0.18.1` + FFmpeg) on-phone engine + optional Server-First converter endpoint (AES-256-GCM encrypted auth token on-device) with automatic per-song phone fallback; strictly 1 song at a time in playlist order; format (`MP3`, `M4A`, `FLAC`, `OPUS`, `WAV`) & bitrate (`320`, `256`, `192`, `128`) selectors; destination playlist picker; real-time progress/cancel in UI + foreground notification; honest plain-English errors.
- **Settings**: Themes (Dark-first / Light / Auto + 5 accents: Sky Cyan `#22D3EE`, Emerald `#10B981`, Indigo `#818CF8`, Warm Amber `#F59E0B`, Studio Rose `#F43F5E` + Custom hex + optional dynamic artwork accent), Playback & Cache (SimpleCache LRU configurable up to 2 GB default 500 MB, Crossfade 0–12s default 0 gapless, Playback Speed 0.5x–2.0x, Normalization **OFF** default, Sleep Timer, Audio Focus / Ducking / Resume behavior, Haptics toggle), AudioFX & EQ (10 presets + custom, BassBoost, Virtualizer, LoudnessEnhancer, honest no-Dolby-Atmos explanation), Visualizer (Bars / Wave / Mirror, real FFT or labeled decorative fallback), Offline Storage Manager, yt-dlp Engine version + manual Update Now + 24h auto-update, Server-First Converter config, Backup/Restore (JSON + M3U), Stall Diagnostics screen, Direct In-App APK Updater/Sideloader, Migration Status from v1.6.11.
- **Now Playing Deck + Mini-Player**: Mini-player anchored above bottom nav, swipe down to minimize, swipe artwork left/right for next/prev, lyrics sheet, queue sheet (drag-reorder, Play Next, Add to Queue, Save as Playlist), A-B loop controls, per-track bookmarks, real audio codec/bitrate/sample-rate readout (never fake Hi-Res/Lossless badges), visualizer panel, quick AudioFX/speed/sleep-timer sheets.

## 2. Data, Sources & Persistence (v1.6.11 Parity + Native Upgrades)
- **Google Drive**: Public folder link + signed-in Google Drive OAuth folder picker, indexed into Room SQLite (`tracks`, `folders`) with instant startup from local DB and background sync.
- **Local Folders / SD Card (SAF)**: `ACTION_OPEN_DOCUMENT_TREE` persistent URI permissions + `DocumentFile` scanning + `MediaMetadataRetriever` real ID3/codec/bitrate/sample-rate extraction.
- **Room Database**: `tracks`, `folders`, `playlists`, `playlist_tracks`, `smart_playlists`, `queue_items`, `play_history`, `listening_stats`, `track_bookmarks`, `stall_events`, `conversion_jobs`.
- **DataStore Preferences**: Reactive typed settings, playback state persistence across restart/process death, theme & accent, AudioFX per-output profiles (Speaker / Bluetooth / Wired Headphones), normalization strictly `false` by default.
- **Migration from v1.6.11**: Automatic one-time migration reader on startup inspecting existing `app.skytunes.android` internal files (`skytunes_audio_state.json`, `skytunes_converter_endpoint.enc`, `skytunes_playback_prefs.xml`, `skytunes_ytdlp_prefs.xml`, WebView LocalStorage / IndexedDB export if readable), plus clear changelog disclosure of anything that requires one-tap re-sign-in (e.g., browser OAuth Drive token).

## 3. Native Stack Verification Requirements (ZERO WebView)
- UI: 100% Kotlin + Jetpack Compose Material 3 (Adaptive phone / landscape / tablet navigation rail).
- Playback: 100% Media3 ExoPlayer + `SimpleCache` + single-connection `Progressive` / `Range`-resumable HTTP data source + `MediaLibraryService` (foreground service, MediaSession, Android Auto, Bluetooth/headset, atomic notification artwork + timestamped progress + seek).
- Artwork: 100% Coil (memory + disk cache, row-sized thumbnails, crossfade, gradient placeholder, automatic cancellation).
- Background jobs: 100% WorkManager + foreground `Notification`.
- Widget: Native `AppWidgetProvider` (`RemoteViews`) with artwork, title, artist, play/pause/prev/next, progress bar.
- Forbidden anywhere in `skytunes-native` or final APK: `WebView`, `loadUrl`, `assets/www`, `.html`, `.css`, `.js` UI bundles, `CacheStorage`, `webkit`.
