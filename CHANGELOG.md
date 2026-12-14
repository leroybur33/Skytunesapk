# Skytunes Changelog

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
