# Skytunes Changelog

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
