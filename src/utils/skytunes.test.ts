import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractDriveConfirmDownloadUrl,
  extractDriveFolderId,
  extractDriveFolderInfo,
  parsePublicDriveFolderHtml,
  cleanTrackMetadata,
  isAudioFileName,
} from './driveParser';
import {
  parseCookieInput,
  parseYtDlpProgressLine,
  validateMediaUrl,
  sanitizeAudioFilename,
} from './ytdlpParser';
import {
  applyToneTripletToGains,
  calculateCrossfadeGains,
  calculateNormalizationGainDb,
  clampAudioFxStrength,
  clampCrossfadeSeconds,
  clampEqGain,
  clampPercent,
  clampPlaybackRate,
  clampStereoBalance,
  computeAudioFxDspParams,
  computeCrossfadeSchedule,
  computeEqCurvePoints,
  computeEqHeadroomStatus,
  computePulseDurationMs,
  computeRemainingSleepSec,
  computeSleepTimerFadeFactor,
  computeSpatialMatrixWeights,
  computeToneTripletFromGains,
  dbGainToLoudnessEnhancerMb,
  dbToLinearGain,
  DEFAULT_EQ_PRESETS,
  DEFAULT_SETTINGS,
  evaluateTrackFailureSkip,
  formatDuration,
  formatTotalRuntime,
  formatTrackAudioSpecs,
  getContrastTextHex,
  getEqPresetDisplayName,
  generateSoftClipCurve,
  hexToRgbTriplet,
  mapEqBandsToHardware,
  NORMALIZATION_HEADROOM_DB,
  NORMALIZATION_HEADROOM_LINEAR,
  NORMALIZATION_MAX_BOOST_DB,
  resolveEffectiveOutputTarget,
  softClipSample,
  svgYToEqGain,
  switchOutputProfileInSettings,
  TRUE_PEAK_LIMITER_CEILING_DB,
  TRUE_PEAK_LIMITER_CEILING_LINEAR,
} from './audioMath';
import {
  BoundedLruCache,
  hydrateTracksFromMetadataCache,
  trimMetadataEntriesToLimits,
} from './libraryCache';
import {
  parseLrcLyrics,
  findActiveLyricIndex,
  cleanLyricsTrackTitle,
  cleanLyricsArtistName,
  splitEmbeddedArtistTitle,
  buildLyricsSearchFallbacks,
  pickBestLrcLibMatch,
} from './lyricsParser';
import {
  buildSmartPlaylists,
  collectDuplicateIdsToRemove,
  filterTracksByScope,
  findDuplicateTracks,
  formatListeningDuration,
  getAlphaIndexChar,
  getTrackStorageScope,
  pushRecentSearchQuery,
  searchLibraryTracks,
  sortLibraryTracks,
} from './libraryInsights';
import {
  parseAndroidAutoSaveFolderJson,
  resolveAutoSaveDestinationInfo,
} from './autoSaveStorage';
import {
  MAX_PLAYLIST_TRACKS,
  MIN_VERIFIED_AUDIO_BYTES,
  SERVER_CONSECUTIVE_FAILURE_LIMIT,
  buildFfmpegConversionArgs,
  buildYtmateConvertRequestUrl,
  decodeYtmateReversedKey,
  executeSequentialServerFirstQueue,
  extractInitialJsonObject,
  extractPlaylistEntriesFromJson,
  extractPlaylistTitleFromJson,
  formatEtaSec,
  formatSongProgressStage,
  formatSpeedBps,
  formatYouTubeBotGateError,
  isPrivateOrMetadataIpHost,
  isYouTubeBotGateReason,
  parseYouTubeDurationText,
  parseYtmateBootstrapConfig,
  selectBestAudioStream,
  summarizeConversionQueue,
  validateConverterServerEndpointUrl,
  verifyRealAudioBuffer,
} from './youtubeEngine';
import {
  clearEncryptedServerConfig,
  getMaskedServerConfigStatus,
  isTrackAlreadyInExistingSet,
  loadEncryptedServerConfig,
  saveEncryptedServerConfig,
  testConverterServerConnection,
  tryConvertViaConfiguredServer,
  verifyIncomingConverterAuthToken,
} from '../server/converterEndpoint';
import {
  evaluateAudioHeartbeat,
  isWaveformSilent,
} from './audioWatchdog';
import {
  cycleShuffleMode,
  normalizeArtistKey,
  pickInitialSmartIndex,
  pickNextShuffledIndex,
  stripSmartDiscoveryTracks,
} from './smartShuffle';
import {
  buildArtworkImageUrl,
  generateGradientArtworkDataUrl,
  generateGradientArtworkSvg,
  isGenericUntaggedQuery,
  MIN_COVER_DIMENSION_PX,
  normalizeArtworkKey,
  parseMp3Id3Tags,
  pickArtworkPalette,
  readImageDimensions,
  scoreArtworkCandidate,
  upscaleItunesArtworkUrl,
} from './artworkEngine';
import { ARTWORK_CACHE_DIR, resolveAndCacheArtwork } from '../server/artworkService';
import type { Track } from '../types/skytunes';

test('extractDriveFolderId handles full URLs, query ids, resourcekeys, and raw IDs', () => {
  assert.equal(
    extractDriveFolderId('https://drive.google.com/drive/folders/1AbCDefGhIjKlMnOpQrStUvWxYz?usp=sharing'),
    '1AbCDefGhIjKlMnOpQrStUvWxYz'
  );
  assert.deepEqual(
    extractDriveFolderInfo('https://drive.google.com/drive/folders/1AbCDefGhIjKlMnOpQrStUvWxYz?resourcekey=0-XYZ123'),
    { folderId: '1AbCDefGhIjKlMnOpQrStUvWxYz', resourceKey: '0-XYZ123' }
  );
  assert.equal(
    extractDriveFolderId('https://drive.google.com/drive/u/1/folders/1AbCDefGhIjKlMnOpQrStUvWxYz'),
    '1AbCDefGhIjKlMnOpQrStUvWxYz'
  );
  assert.equal(
    extractDriveFolderId('https://drive.google.com/embeddedfolderview?id=1AbCDefGhIjKlMnOpQrStUvWxYz'),
    '1AbCDefGhIjKlMnOpQrStUvWxYz'
  );
  assert.equal(
    extractDriveFolderId('1AbCDefGhIjKlMnOpQrStUvWxYz'),
    '1AbCDefGhIjKlMnOpQrStUvWxYz'
  );
  assert.equal(extractDriveFolderId('https://evil.example.com/folders/1AbCDefGhIjKlMnOp'), null);
  assert.equal(extractDriveFolderId('not-a-valid-id'), null);
});

test('parsePublicDriveFolderHtml extracts audio files cleanly across embedded and escaped JSON formats', () => {
  const sampleHtml = `
    <div class="flip-entry" id="entry-1AbCDefGhIjKlMnOp123">
      <div class="flip-entry-info"><div class="flip-entry-title">Stardust_Echoes - Hyperion.mp3</div></div>
    </div>
    <div class="flip-entry" id="entry-2XyZDefGhIjKlMnOp456">
      <div class="flip-entry-info"><div class="flip-entry-title">Flight_Manual.pdf</div></div>
    </div>
    <div class="flip-entry" id="entry-3MnOPefGhIjKlMnOp789">
      <div class="flip-entry-info"><div class="flip-entry-title">Void_Signal.m4a</div></div>
    </div>
    <div class="flip-entry" id="entry-4AudioNoExt123456">
      <div class="flip-entry-thumb"><img src="/icons/icon_10_audio_list.png" alt="Audio"/></div>
      <div class="flip-entry-info"><div class="flip-entry-title">Nebula_Sunrise</div></div>
    </div>
  `;
  const tracks = parsePublicDriveFolderHtml(sampleHtml);
  assert.equal(tracks.length, 3);
  assert.equal(tracks[0].fileId, '1AbCDefGhIjKlMnOp123');
  assert.equal(tracks[0].artist, 'Stardust Echoes');
  assert.equal(tracks[0].title, 'Hyperion');
  assert.equal(tracks[0].mimeType, 'audio/mpeg');
  assert.equal(tracks[1].fileId, '3MnOPefGhIjKlMnOp789');
  assert.equal(tracks[1].mimeType, 'audio/mp4');
  assert.equal(tracks[2].fileId, '4AudioNoExt123456');
  assert.equal(tracks[2].title, 'Nebula Sunrise');
  assert.equal(tracks[2].fileName, 'Nebula_Sunrise.mp3');

  const escapedFolderHtml = `window['_DRIVE_ivd'] = "[\\x221DriveJsonAudioId987654\\x22,[\\x22folderId\\x22],\\x22Cosmic Mix\\x22,\\x22audio/mpeg\\x22]";`;
  const jsonTracks = parsePublicDriveFolderHtml(escapedFolderHtml);
  assert.equal(jsonTracks.length, 1);
  assert.equal(jsonTracks[0].fileId, '1DriveJsonAudioId987654');
  assert.equal(jsonTracks[0].title, 'Cosmic Mix');
});

test('extractDriveConfirmDownloadUrl parses virus-scan / large-file confirmation forms', () => {
  const confirmHtml = `
    <form id="download-form" action="https://drive.usercontent.google.com/download" method="get">
      <input type="hidden" name="id" value="1AbCDefGhIjKlMnOp123">
      <input type="hidden" name="export" value="download">
      <input type="hidden" name="confirm" value="t">
      <input type="hidden" name="uuid" value="99887766-aabb-ccdd">
      <input type="hidden" name="at" value="APZUnTW-test">
    </form>
  `;
  const resolved = extractDriveConfirmDownloadUrl(confirmHtml, '1AbCDefGhIjKlMnOp123');
  assert.ok(resolved);
  const u = new URL(resolved!);
  assert.equal(u.searchParams.get('id'), '1AbCDefGhIjKlMnOp123');
  assert.equal(u.searchParams.get('confirm'), 't');
  assert.equal(u.searchParams.get('uuid'), '99887766-aabb-ccdd');
  assert.equal(u.searchParams.get('at'), 'APZUnTW-test');
});

test('isAudioFileName and cleanTrackMetadata normalize filenames', () => {
  assert.equal(isAudioFileName('track.mp3'), true);
  assert.equal(isAudioFileName('track.FLAC'), true);
  assert.equal(isAudioFileName('notes.txt'), false);
  assert.deepEqual(cleanTrackMetadata('Nova_Pulse - Deep_Orbit.mp3'), {
    artist: 'Nova Pulse',
    title: 'Deep Orbit',
  });
});

test('validateMediaUrl blocks private IPs, normalizes share text/bare domains, and detects playlists', () => {
  assert.equal(validateMediaUrl('').valid, false);
  assert.equal(validateMediaUrl('http://127.0.0.1:8080/audio').valid, false);
  assert.equal(validateMediaUrl('http://169.254.169.254/latest/meta-data').valid, false);
  assert.equal(validateMediaUrl('ftp://youtube.com/watch?v=123').valid, false);

  const single = validateMediaUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(single.valid, true);
  assert.equal(single.isPlaylist, false);
  assert.equal(single.videoId, 'dQw4w9WgXcQ');

  const shareText = validateMediaUrl('Listen to this track https://youtu.be/dQw4w9WgXcQ?si=share123');
  assert.equal(shareText.valid, true);
  assert.equal(shareText.videoId, 'dQw4w9WgXcQ');
  assert.equal(shareText.normalizedUrl, 'https://youtu.be/dQw4w9WgXcQ?si=share123');

  const bareMusic = validateMediaUrl('music.youtube.com/playlist?list=PL123456789');
  assert.equal(bareMusic.valid, true);
  assert.equal(bareMusic.isPlaylist, true);
  assert.equal(bareMusic.playlistId, 'PL123456789');

  const shorts = validateMediaUrl('https://www.youtube.com/shorts/jNQXAC9IVRw');
  assert.equal(shorts.valid, true);
  assert.equal(shorts.videoId, 'jNQXAC9IVRw');
});

test('parseYtDlpProgressLine extracts percentage, speed, ETA, and ffmpeg stage', () => {
  const dl = parseYtDlpProgressLine('[download]  45.2% of ~ 12.34MiB at  3.45MiB/s ETA 00:02');
  assert.deepEqual(dl, {
    percent: 45.2,
    speed: '3.45MiB/s',
    eta: '00:02',
    stage: 'downloading',
  });

  const item = parseYtDlpProgressLine('[download] Downloading item 3 of 10');
  assert.deepEqual(item, {
    playlistIndex: 3,
    playlistTotal: 10,
    stage: 'downloading',
  });

  const conv = parseYtDlpProgressLine('[ExtractAudio] Destination: /tmp/song.mp3');
  assert.deepEqual(conv, {
    stage: 'converting',
    percent: 100,
    destinationFile: '/tmp/song.mp3',
  });
});

test('sanitizeAudioFilename removes illegal path characters', () => {
  assert.equal(sanitizeAudioFilename('../../evil:track?*', 'mp3'), 'eviltrack.mp3');
});

test('audioMath handles crossfade curves, EQ clamping, pulse speed, and colors', () => {
  assert.deepEqual(calculateCrossfadeGains(0, 'equal-power'), { outgoing: 1, incoming: 0 });
  assert.deepEqual(calculateCrossfadeGains(1, 'equal-power'), { outgoing: 0, incoming: 1 });
  const mid = calculateCrossfadeGains(0.5, 'equal-power');
  assert.ok(Math.abs(mid.outgoing - 0.7071) < 0.01);
  assert.ok(Math.abs(mid.incoming - 0.7071) < 0.01);

  assert.equal(clampEqGain(18), 12);
  assert.equal(clampEqGain(-20), -12);
  assert.equal(clampEqGain(3.3), 3.5);

  assert.equal(computePulseDurationMs(0), 0);
  assert.equal(computePulseDurationMs(1), 3000);
  assert.equal(computePulseDurationMs(2), 1500);

  assert.equal(hexToRgbTriplet('#00FF9D'), '0 255 157');
  assert.equal(getContrastTextHex('#00F0FF'), '#020617');
  assert.equal(getContrastTextHex('#FF3366'), '#F8FAFC');
  assert.equal(getContrastTextHex('#B84DFF'), '#F8FAFC');
  assert.equal(formatDuration(195), '3:15');
});

test('persistentStorage adapter loads and saves JSON and respects native bridge', async () => {
  const store = new Map<string, string>();
  (globalThis as unknown as { localStorage: { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void; removeItem: (k: string) => void } }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  };

  const { loadJsonStorage, saveJsonStorage } = await import('./persistentStorage');

  saveJsonStorage('test.folders', [{ id: 'f-1', name: 'Cosmic Folder' }]);
  const loaded = loadJsonStorage<{ id: string; name: string }[]>('test.folders', []);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].name, 'Cosmic Folder');

  // Test fallback on missing or malformed JSON
  assert.equal(loadJsonStorage('test.missing', 42), 42);

  // Test Android native bridge priority
  const nativeStore = new Map<string, string>();
  (globalThis as unknown as { window: { SkytunesAndroidBridge?: { getStorageItem: (k: string) => string | null; setStorageItem: (k: string, v: string) => void } } }).window = {
    SkytunesAndroidBridge: {
      getStorageItem: (k: string) => nativeStore.get(k) ?? null,
      setStorageItem: (k: string, v: string) => { nativeStore.set(k, v); },
    },
  };

  nativeStore.set('test.priority', JSON.stringify({ source: 'native-android' }));
  store.set('test.priority', JSON.stringify({ source: 'local-storage' }));
  const priorityLoaded = loadJsonStorage<{ source: string }>('test.priority', { source: 'default' });
  assert.equal(priorityLoaded.source, 'native-android');
});

test('playlistUtils merges batch tracks without duplicates, normalizes viewState, and strips sample songs', async () => {
  const {
    mergeTrackIdsIntoPlaylist,
    getFolderTrackIds,
    normalizeSavedViewState,
    filterOutBuiltinSamples,
  } = await import('./playlistUtils');

  const merged = mergeTrackIdsIntoPlaylist(['t1', 't2'], ['t2', 't3', 't4', 't3']);
  assert.deepEqual(merged.nextTrackIds, ['t1', 't2', 't3', 't4']);
  assert.equal(merged.addedCount, 2);
  assert.equal(merged.skippedCount, 2);

  const sampleTracks = [
    {
      id: 'relay-orbiter-horizon',
      title: 'Orbiter',
      artist: 'Vega',
      album: 'Sample',
      durationSec: 28,
      fileName: 'orbiter.mp3',
      sizeLabel: '1 MB',
      mimeType: 'audio/mpeg',
      folderId: 'orbital-relay-vault',
      folderName: 'Deep Space Relay',
      streamUrl: '/api/demo-audio/orbiter',
      downloadUrl: '/api/demo-audio/orbiter?download=1',
      artworkUrl: '',
      sourceType: 'station-relay' as const,
    },
    {
      id: 'user-track-1',
      title: 'User Song',
      artist: 'User Artist',
      album: 'Rock',
      durationSec: 180,
      fileName: 'user.mp3',
      sizeLabel: '5 MB',
      mimeType: 'audio/mpeg',
      folderId: 'folder-rock',
      folderName: 'Rock Folder',
      streamUrl: '/api/drive/stream/abc',
      downloadUrl: '/api/drive/stream/abc?download=1',
      artworkUrl: '',
      sourceType: 'drive-public' as const,
    },
  ];

  assert.deepEqual(getFolderTrackIds(sampleTracks, 'folder-rock'), ['user-track-1']);

  const cleaned = filterOutBuiltinSamples(
    [
      {
        id: 'orbital-relay-vault',
        name: 'Deep Space Relay',
        url: 'https://drive.google.com/drive/folders/orbital-relay-vault',
        isBuiltin: true,
        addedAt: '2026-01-01',
        trackCount: 1,
      },
      {
        id: 'folder-rock',
        name: 'Rock Folder',
        url: 'https://drive.google.com/drive/folders/folder-rock',
        addedAt: '2026-01-02',
        trackCount: 1,
      },
    ],
    sampleTracks,
    [
      {
        id: 'pl-bridge-rotation',
        name: 'Bridge Night Rotation',
        description: '',
        trackIds: ['relay-orbiter-horizon'],
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      },
      {
        id: 'pl-my-rock',
        name: 'My Rock',
        description: '',
        trackIds: ['relay-orbiter-horizon', 'user-track-1'],
        createdAt: '2026-01-02',
        updatedAt: '2026-01-02',
      },
    ]
  );

  assert.equal(cleaned.folders.length, 1);
  assert.equal(cleaned.folders[0].id, 'folder-rock');
  assert.equal(cleaned.tracks.length, 1);
  assert.equal(cleaned.tracks[0].id, 'user-track-1');
  assert.equal(cleaned.playlists.length, 1);
  assert.deepEqual(cleaned.playlists[0].trackIds, ['user-track-1']);

  const normalized = normalizeSavedViewState(
    {
      activeTab: 'playlists',
      libraryFolderId: 'missing-folder',
      selectedPlaylistId: 'pl-my-rock',
      libraryScrollY: 420,
      playlistsScrollY: -10,
    },
    cleaned.folders,
    cleaned.playlists
  );
  assert.equal(normalized.activeTab, 'playlists');
  assert.equal(normalized.libraryFolderId, 'all');
  assert.equal(normalized.selectedPlaylistId, 'pl-my-rock');
  assert.equal(normalized.libraryScrollY, 420);
  assert.equal(normalized.playlistsScrollY, 0);
});

test('youtubeEngine parses playlist entries across legacy, lockupViewModel, YouTube Music, and continuation tokens', () => {
  const sampleBrowse = {
    metadata: {
      playlistMetadataRenderer: {
        title: 'Nebula Anthems 2026',
      },
    },
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              content: {
                sectionListRenderer: {
                  contents: [
                    {
                      playlistVideoRenderer: {
                        videoId: 'dQw4w9WgXcQ',
                        title: { runs: [{ text: 'First Orbit Track' }] },
                        shortBylineText: { runs: [{ text: 'Warp Artist' }] },
                        lengthSeconds: '213',
                      },
                    },
                    {
                      playlistVideoRenderer: {
                        videoId: 'private1234',
                        title: { simpleText: '[Private video]' },
                      },
                    },
                    {
                      lockupViewModel: {
                        contentId: 'jNQXAC9IVRw',
                        metadata: {
                          lockupMetadataViewModel: {
                            title: { content: 'Second Lockup Track' },
                          },
                        },
                      },
                    },
                    {
                      musicResponsiveListItemRenderer: {
                        playlistItemData: { videoId: '9bZkp7q19f0' },
                        flexColumns: [
                          {
                            musicResponsiveListItemFlexColumnRenderer: {
                              text: { runs: [{ text: 'Music Item Track' }] },
                            },
                          },
                        ],
                      },
                    },
                    {
                      continuationEndpoint: {
                        continuationCommand: {
                          token: '4qmFsgI9ContinueToken',
                        },
                      },
                    },
                  ],
                },
              },
            },
          },
        ],
      },
    },
  };

  assert.equal(extractPlaylistTitleFromJson(sampleBrowse), 'Nebula Anthems 2026');
  const parsed = extractPlaylistEntriesFromJson(sampleBrowse, 50);
  assert.equal(parsed.entries.length, 3);
  assert.deepEqual(parsed.entries[0], {
    videoId: 'dQw4w9WgXcQ',
    title: 'First Orbit Track',
    author: 'Warp Artist',
    durationSec: 213,
  });
  assert.equal(parsed.entries[1].videoId, 'jNQXAC9IVRw');
  assert.equal(parsed.entries[1].title, 'Second Lockup Track');
  assert.equal(parsed.entries[2].videoId, '9bZkp7q19f0');
  assert.equal(parsed.entries[2].title, 'Music Item Track');
  assert.equal(parsed.continuationToken, '4qmFsgI9ContinueToken');
});

test('youtubeEngine extracts balanced initial JSON objects, selects highest-bitrate audio, and builds ffmpeg args', () => {
  const html = `<html><script>var ytInitialData = {"metadata":{"playlistMetadataRenderer":{"title":"Star {Brace} Mix"}}};</script></html>`;
  const obj = extractInitialJsonObject(html, 'var ytInitialData = ');
  assert.ok(obj);
  assert.equal(extractPlaylistTitleFromJson(obj), 'Star {Brace} Mix');

  assert.equal(parseYouTubeDurationText('4:05'), 245);
  assert.equal(parseYouTubeDurationText('1:02:03'), 3723);
  assert.equal(parseYouTubeDurationText('live'), undefined);

  const best = selectBestAudioStream({
    adaptiveFormats: [
      { url: 'https://cdn.example/video', mimeType: 'video/mp4; codecs="avc1"', bitrate: 900000 },
      { url: 'https://cdn.example/opus-low', mimeType: 'audio/webm; codecs="opus"', bitrate: 64000 },
      { url: 'https://cdn.example/aac-high', mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 131000 },
      { url: 'https://cdn.example/opus-hi', mimeType: 'audio/webm; codecs="opus"', bitrate: 131000 },
    ],
  });
  assert.ok(best);
  assert.equal(best?.url, 'https://cdn.example/aac-high');
  assert.equal(best?.isMp4Audio, true);

  const mp3Args = buildFfmpegConversionArgs({
    inputPath: '/tmp/in.m4a',
    outputPath: '/tmp/out.mp3',
    format: 'mp3',
    bitrateKbps: '320',
    title: 'Solar Echo',
    artist: 'Luna',
    embedMetadata: true,
    normalizeAudio: true,
  });
  assert.ok(mp3Args.includes('-progress'));
  assert.ok(mp3Args.includes('pipe:1'));
  assert.ok(mp3Args.includes('loudnorm=I=-14:TP=-1.5:LRA=11'));
  assert.ok(mp3Args.includes('libmp3lame'));
  assert.ok(mp3Args.includes('320k'));
  assert.ok(mp3Args.includes('title=Solar Echo'));

  assert.equal(formatSpeedBps(2 * 1024 * 1024), '2.00 MiB/s');
  assert.equal(formatEtaSec(125), '02:05');
});

test('audioWatchdog detects idle, unexpected pauses, context suspension, background throttling, and stream silence', () => {
  assert.equal(isWaveformSilent(new Uint8Array([128, 128, 127, 129])), true);
  assert.equal(isWaveformSilent(new Uint8Array([128, 145, 110, 128])), false);

  const idle = evaluateAudioHeartbeat({
    expectedPlaying: false,
    hasTrack: true,
    paused: true,
    ended: false,
    readyState: 4,
    currentTime: 42,
    lastObservedTime: 42,
    consecutiveStalls: 2,
    silentTicks: 3,
    audioContextState: 'suspended',
    isBuffering: false,
    elapsedSinceLastPingMs: 3500,
    waveformSilent: true,
  });
  assert.equal(idle.action, 'none');
  assert.equal(idle.nextStalls, 0);

  const unexpectedPause = evaluateAudioHeartbeat({
    expectedPlaying: true,
    hasTrack: true,
    paused: true,
    ended: false,
    readyState: 4,
    currentTime: 18.5,
    lastObservedTime: 18.5,
    consecutiveStalls: 0,
    silentTicks: 0,
    audioContextState: 'running',
    isBuffering: false,
    elapsedSinceLastPingMs: 3500,
    waveformSilent: false,
  });
  assert.equal(unexpectedPause.action, 'resume');
  assert.equal(unexpectedPause.resumeAtSec, 18.5);
  assert.equal(unexpectedPause.nextStalls, 1);

  const throttledStall = evaluateAudioHeartbeat({
    expectedPlaying: true,
    hasTrack: true,
    paused: false,
    ended: false,
    readyState: 2,
    currentTime: 55.2,
    lastObservedTime: 55.2,
    consecutiveStalls: 0,
    silentTicks: 0,
    audioContextState: 'running',
    isBuffering: true,
    elapsedSinceLastPingMs: 12000,
    waveformSilent: true,
  });
  assert.equal(throttledStall.action, 'reinitiate');
  assert.equal(throttledStall.throttled, true);
  assert.equal(throttledStall.reason, 'background-thread-throttled');
  assert.equal(throttledStall.resumeAtSec, 55.2);

  const suspendedCtx = evaluateAudioHeartbeat({
    expectedPlaying: true,
    hasTrack: true,
    paused: false,
    ended: false,
    readyState: 4,
    currentTime: 22.0,
    lastObservedTime: 19.0,
    consecutiveStalls: 0,
    silentTicks: 0,
    audioContextState: 'suspended',
    isBuffering: false,
    elapsedSinceLastPingMs: 3500,
    waveformSilent: true,
  });
  assert.equal(suspendedCtx.action, 'resume-context');

  const silentStream = evaluateAudioHeartbeat({
    expectedPlaying: true,
    hasTrack: true,
    paused: false,
    ended: false,
    readyState: 4,
    currentTime: 80.0,
    lastObservedTime: 76.5,
    consecutiveStalls: 0,
    silentTicks: 3,
    audioContextState: 'running',
    isBuffering: false,
    elapsedSinceLastPingMs: 3500,
    waveformSilent: true,
  });
  assert.equal(silentStream.action, 'reinitiate');
  assert.equal(silentStream.reason, 'stream-silent');
  assert.equal(silentStream.resumeAtSec, 80.0);
});

test('parseCookieInput parses Netscape cookies.txt and HTTP Cookie headers while filtering domains', () => {
  assert.equal(parseCookieInput(''), '');
  assert.equal(parseCookieInput('   \n# comment only\n'), '');

  const netscapeCookies = [
    '# Netscape HTTP Cookie File',
    '# regular comment',
    '.youtube.com\tTRUE\t/\tTRUE\t1800000000\tSID\tabc123',
    '#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t1800000000\tHSID\txyz789',
    '.google.com\tTRUE\t/\tTRUE\t1800000000\tNID\tnidval',
    '.example.com\tTRUE\t/\tFALSE\t1800000000\tevil\tshould_skip',
  ].join('\n');
  assert.equal(parseCookieInput(netscapeCookies), 'SID=abc123; HSID=xyz789; NID=nidval');

  assert.equal(
    parseCookieInput('Cookie: VISITOR_INFO1_LIVE=vis123; YSC=ysc456; badlinewithoutequals; PREF=tz=UTC'),
    'VISITOR_INFO1_LIVE=vis123; YSC=ysc456; PREF=tz=UTC'
  );
});

test('isYouTubeBotGateReason and formatYouTubeBotGateError produce actionable messages', () => {
  assert.equal(isYouTubeBotGateReason("MWEB: LOGIN_REQUIRED (Sign in to confirm you're not a bot)"), true);
  assert.equal(isYouTubeBotGateReason('SignIn required'), true);
  assert.equal(isYouTubeBotGateReason('Video unavailable in region'), false);

  const botMsg = formatYouTubeBotGateError("MWEB: LOGIN_REQUIRED (Sign in to confirm you're not a bot)");
  assert.ok(botMsg.includes('session cookies'));
  assert.ok(botMsg.includes('local video/audio file'));
  assert.ok(botMsg.includes('Skytunes Android APK'));

  assert.equal(
    formatYouTubeBotGateError('Age restricted'),
    'Unable to extract playable audio stream (Age restricted).'
  );
  assert.equal(
    formatYouTubeBotGateError(''),
    'This YouTube track could not be resolved as a public audio stream.'
  );
});

test('YTMate bootstrap parser decodes reversed apiKey, authOrigin, workerUrl, and convert redirect URLs', () => {
  const sampleHtml = `<script>var apiKey=decodeKey('=UWZhlTMxgjZmRTNyYWOhhjY5gTMwImZkhjMiVTZ2YDOiRWOwcjNwUWYldDZkZjZhRTOwAjN1YjNxU2M3UjZiNzXlRXYtJTe');</script>`;
  const sampleJs = `var endpoint=atob("ZXRhY2xvdWQub3Jn");o.open("GET","https://eta."+endpoint+"/api/v1/auth?api_key="+apiKey);o.open("GET",atob("aHR0cHM6Ly9mYW5jeS1zZWEtNWQzZC5ob2x5LWJyZWV6ZS1mZWM1LndvcmtlcnMuZGV2Lz9tPWk="));`;

  assert.equal(
    decodeYtmateReversedKey('=UWZhlTMxgjZmRTNyYWOhhjY5gTMwImZkhjMiVTZ2YDOiRWOwcjNwUWYldDZkZjZhRTOwAjN1YjNxU2M3UjZiNzXlRXYtJTe'),
    'y2mate_3bf573e166560094af6dd7eae06709db866e5b28dfb0189b8a9f254ff8119aee'
  );

  const cfg = parseYtmateBootstrapConfig(sampleHtml, sampleJs, 'https://y2mate.gs/');
  assert.ok(cfg);
  assert.equal(cfg?.siteOrigin, 'https://y2mate.gs');
  assert.equal(cfg?.endpoint, 'etacloud.org');
  assert.equal(cfg?.authOrigin, 'https://eta.etacloud.org');
  assert.equal(
    cfg?.workerUrl,
    'https://fancy-sea-5d3d.holy-breeze-fec5.workers.dev/?m=i'
  );

  const convUrl = buildYtmateConvertRequestUrl(
    'https://oooocc.etacloud.org/api/v1/convert?sig=ABC123&v=old&f=mp3&_=1',
    'kPa7bsKwL-c',
    'mp3',
    1795481000000
  );
  assert.equal(
    convUrl,
    'https://oooocc.etacloud.org/api/v1/convert?sig=ABC123&v=kPa7bsKwL-c&f=mp3&_=1795481000000'
  );
});

test('youtubeEngine parses playlists above 50 tracks and caps at 350 entries', () => {
  assert.equal(MAX_PLAYLIST_TRACKS, 350);

  const makeVideoId = (n: number) => `vid${String(n).padStart(8, '0')}`;
  const manyItems = Array.from({ length: 380 }, (_, idx) => ({
    playlistVideoRenderer: {
      videoId: makeVideoId(idx + 1),
      title: { simpleText: `Playlist Song ${idx + 1}` },
      lengthSeconds: String(180 + (idx % 60)),
    },
  }));

  const over350Browse = {
    metadata: { playlistMetadataRenderer: { title: 'Mega Mix 380' } },
    contents: { items: manyItems },
  };
  const parsedDefault = extractPlaylistEntriesFromJson(over350Browse);
  assert.equal(parsedDefault.entries.length, 350);
  assert.equal(parsedDefault.entries[50].title, 'Playlist Song 51');
  assert.equal(parsedDefault.entries[349].title, 'Playlist Song 350');

  const mix120Browse = {
    contents: { items: manyItems.slice(0, 120) },
  };
  const parsed120 = extractPlaylistEntriesFromJson(mix120Browse);
  assert.equal(parsed120.entries.length, 120);
});

test('summarizeConversionQueue picks only the active track in sequential playlist order and tracks saved counts', () => {
  const summaryInFlight = summarizeConversionQueue([
    {
      index: 1,
      title: 'Track One',
      url: 'https://www.youtube.com/watch?v=vid00000001',
      status: 'completed',
      percent: 100,
      speed: '0 B/s',
      eta: '00:00',
      fileName: 'Track One.mp3',
      autoSaved: true,
    },
    {
      index: 2,
      title: 'Track Two',
      url: 'https://www.youtube.com/watch?v=vid00000002',
      status: 'converting',
      percent: 64,
      speed: '1.20MiB/s',
      eta: '00:02',
    },
    {
      index: 3,
      title: 'Track Three',
      url: 'https://www.youtube.com/watch?v=vid00000003',
      status: 'queued',
      percent: 0,
      speed: '0 B/s',
      eta: '--:--',
    },
  ]);

  assert.equal(summaryInFlight.totalCount, 3);
  assert.equal(summaryInFlight.completedCount, 1);
  assert.equal(summaryInFlight.autoSavedCount, 1);
  assert.equal(summaryInFlight.errorCount, 0);
  assert.equal(summaryInFlight.activeItem?.index, 2);
  assert.equal(summaryInFlight.activeItem?.title, 'Track Two');
  assert.equal(summaryInFlight.lastCompletedItem?.index, 1);

  const summaryAllDone = summarizeConversionQueue([
    {
      index: 1,
      title: 'Track One',
      url: 'https://www.youtube.com/watch?v=vid00000001',
      status: 'completed',
      percent: 100,
      speed: '0 B/s',
      eta: '00:00',
      autoSaved: true,
    },
    {
      index: 2,
      title: 'Track Two',
      url: 'https://www.youtube.com/watch?v=vid00000002',
      status: 'completed',
      percent: 100,
      speed: '0 B/s',
      eta: '00:00',
      autoSaved: true,
    },
  ]);

  assert.equal(summaryAllDone.completedCount, 2);
  assert.equal(summaryAllDone.autoSavedCount, 2);
  assert.equal(summaryAllDone.activeItem?.index, 2);
});

test('smartShuffle cycles modes, enforces no-repeat bags, avoids artist/folder clumping, and manages discovery picks', () => {
  assert.equal(cycleShuffleMode('off'), 'shuffle');
  assert.equal(cycleShuffleMode('shuffle'), 'smart');
  assert.equal(cycleShuffleMode('smart'), 'off');

  assert.equal(normalizeArtistKey('Unknown Artist'), '');
  assert.equal(normalizeArtistKey('  Solaris   Vibe '), 'solaris vibe');

  const mkTrack = (id: string, artist: string, folderId: string) => ({
    id,
    title: `Title ${id}`,
    artist,
    album: folderId,
    durationSec: 180,
    fileName: `${id}.mp3`,
    sizeLabel: '4 MB',
    mimeType: 'audio/mpeg',
    folderId,
    folderName: folderId,
    streamUrl: `/api/drive/stream/${id}`,
    downloadUrl: `/api/drive/stream/${id}?download=1`,
    artworkUrl: '/pwa-192x192.png',
    sourceType: 'drive-public' as const,
  });

  // 1. Standard shuffle visits every track once without repeats, then stops if repeat=off
  const queue4 = [
    mkTrack('t1', 'Artist A', 'folder1'),
    mkTrack('t2', 'Artist B', 'folder2'),
    mkTrack('t3', 'Artist C', 'folder3'),
    mkTrack('t4', 'Artist D', 'folder4'),
  ];
  const visited = new Set<string>(['t1']);
  let cur = 0;
  for (let step = 0; step < 3; step++) {
    const res = pickNextShuffledIndex({
      queue: queue4,
      currentIndex: cur,
      shuffleMode: 'shuffle',
      repeat: 'off',
      fromManualNext: false,
      playedIds: visited,
      recentIds: Array.from(visited),
      rng: () => 0.4,
    });
    assert.ok(res.nextIndex >= 0);
    assert.equal(visited.has(queue4[res.nextIndex].id), false);
    cur = res.nextIndex;
    visited.add(queue4[cur].id);
  }
  assert.equal(visited.size, 4);

  const endedOff = pickNextShuffledIndex({
    queue: queue4,
    currentIndex: cur,
    shuffleMode: 'shuffle',
    repeat: 'off',
    fromManualNext: false,
    playedIds: visited,
    recentIds: Array.from(visited),
  });
  assert.equal(endedOff.nextIndex, -1);

  const wrapAll = pickNextShuffledIndex({
    queue: queue4,
    currentIndex: cur,
    shuffleMode: 'shuffle',
    repeat: 'all',
    fromManualNext: false,
    playedIds: visited,
    recentIds: Array.from(visited),
    rng: () => 0.1,
  });
  assert.equal(wrapAll.resetCycle, true);
  assert.notEqual(wrapAll.nextIndex, cur);

  // 2. Smart Shuffle separates same-artist/same-folder tracks using deterministic rng near center
  const clumpedQueue = [
    mkTrack('a1', 'Nova Pulse', 'folder-synth'),
    mkTrack('a2', 'Nova Pulse', 'folder-synth'),
    mkTrack('a3', 'Nova Pulse', 'folder-synth'),
    mkTrack('b1', 'Orbit Chill', 'folder-ambient'),
  ];
  const playedSmart = new Set<string>(['a1']);
  const smartNext = pickNextShuffledIndex({
    queue: clumpedQueue,
    currentIndex: 0,
    shuffleMode: 'smart',
    repeat: 'all',
    fromManualNext: false,
    playedIds: playedSmart,
    recentIds: ['a1'],
    rng: () => 0.5,
  });
  // Because b1 has weight 162.5 vs a2/a3 having weight ~0.3, rng=0.5 deterministically lands on b1 (index 3)
  assert.equal(smartNext.nextIndex, 3);
  assert.equal(clumpedQueue[smartNext.nextIndex].artist, 'Orbit Chill');

  // 3. Discovery interleaving injects complementary Library track after >=3 played tracks & strips cleanly on toggle off
  const extraLibTrack = mkTrack('lib-pick', 'Orbit Chill', 'folder-vault');
  const fullLib = [...queue4, extraLibTrack];
  const discoveryRes = pickNextShuffledIndex({
    queue: queue4,
    currentIndex: 0,
    shuffleMode: 'smart',
    repeat: 'all',
    fromManualNext: false,
    playedIds: new Set(['t1', 't2']),
    recentIds: ['t2', 't1'],
    allLibraryTracks: fullLib,
    playedSinceDiscovery: 3,
    rng: () => 0.5,
  });
  assert.equal(discoveryRes.injectedTrack?.id, 'lib-pick');
  assert.equal(discoveryRes.nextIndex, queue4.length);

  const extendedQueue = [...queue4, extraLibTrack];
  const cleanedQueue = stripSmartDiscoveryTracks(
    extendedQueue,
    new Set(['lib-pick']),
    't2'
  );
  assert.equal(cleanedQueue.queue.length, 4);
  assert.equal(cleanedQueue.queueIndex, 1);

  // 4. pickInitialSmartIndex prefers non-recent tracks
  const initIdx = pickInitialSmartIndex(queue4, ['t1', 't2', 't3'], () => 0.9);
  assert.equal(initIdx, 3);
});

test('lyricsParser parses LRC timestamps, multi-tag lines, and finds active line index', () => {
  const sampleLrc = [
    '[ar:Vega]',
    '[ti:Starlight]',
    '[00:05.50]First line appears',
    '[00:12.00][00:45.25]Chorus refrain line',
    '[00:20.100]Final verse line',
  ].join('\n');

  const parsed = parseLrcLyrics(sampleLrc);
  assert.equal(parsed.length, 4);
  assert.deepEqual(parsed[0], { timeSec: 5.5, text: 'First line appears' });
  assert.deepEqual(parsed[1], { timeSec: 12, text: 'Chorus refrain line' });
  assert.deepEqual(parsed[2], { timeSec: 20.1, text: 'Final verse line' });
  assert.deepEqual(parsed[3], { timeSec: 45.25, text: 'Chorus refrain line' });

  assert.equal(findActiveLyricIndex(parsed, 1.0), -1);
  assert.equal(findActiveLyricIndex(parsed, 5.5), 0);
  assert.equal(findActiveLyricIndex(parsed, 15.0), 1);
  assert.equal(findActiveLyricIndex(parsed, 50.0), 3);
});

test('audioMath includes Bass Boost, Rock, Hip-Hop presets and syncs bass/mids/treble sliders', () => {
  const names = DEFAULT_EQ_PRESETS.map((p) => p.id);
  assert.ok(names.includes('bass-boost'));
  assert.ok(names.includes('rock'));
  assert.ok(names.includes('hip-hop'));

  const flat = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const withBass = applyToneTripletToGains(flat, 'bass', 6);
  const triplet = computeToneTripletFromGains(withBass);
  assert.equal(triplet.bass, 6);
  assert.equal(triplet.mids, 0);
  assert.equal(triplet.treble, 0);

  const withTreble = applyToneTripletToGains(withBass, 'treble', -4);
  assert.equal(computeToneTripletFromGains(withTreble).treble, -4);
  assert.equal(computeToneTripletFromGains(withTreble).bass, 6);
});

test('libraryInsights detects duplicates, searches across fields, sorts, indexes A-Z, and builds smart playlists', () => {
  const mkTrack = (overrides: Record<string, unknown>) => ({
    id: 't0',
    title: 'Alpha Song',
    artist: 'Luna',
    album: 'Orbit',
    durationSec: 180,
    fileName: 'alpha.mp3',
    sizeLabel: '4 MB',
    mimeType: 'audio/mpeg',
    folderId: 'f1',
    folderName: 'Vault One',
    streamUrl: '/stream',
    downloadUrl: '/dl',
    artworkUrl: '',
    sourceType: 'drive-public' as const,
    addedAt: '2026-11-30T10:00:00.000Z',
    ...overrides,
  });

  const t1 = mkTrack({ id: 't1', title: 'Midnight Echoes (Live)', artist: 'Nova', durationSec: 240, addedAt: '2026-11-28T10:00:00.000Z' });
  const t2 = mkTrack({ id: 't2', title: 'Midnight Echoes', artist: 'Nova', durationSec: 0, addedAt: '2026-11-29T10:00:00.000Z' });
  const t3 = mkTrack({ id: 't3', title: '100 Miles', artist: 'Zenith', album: 'Horizon LP', durationSec: 300, addedAt: '2026-11-30T12:00:00.000Z' });

  const dups = findDuplicateTracks([t1, t2, t3]);
  assert.equal(dups.length, 1);
  assert.deepEqual(collectDuplicateIdsToRemove([t1, t2, t3]), ['t2']);

  assert.equal(searchLibraryTracks([t1, t2, t3], 'horizon lp', 'all').length, 1);
  assert.equal(searchLibraryTracks([t1, t2, t3], 'vault one', 'f1').length, 3);

  const sortedDuration = sortLibraryTracks([t1, t2, t3], 'duration-desc', {});
  assert.equal(sortedDuration[0].id, 't3');

  const sortedPlays = sortLibraryTracks([t1, t2, t3], 'most-played', { t2: 9, t3: 2 });
  assert.equal(sortedPlays[0].id, 't2');

  assert.equal(getAlphaIndexChar('100 Miles'), '#');
  assert.equal(getAlphaIndexChar('midnight'), 'M');

  const recent = pushRecentSearchQuery(['old'], 'Nova');
  assert.deepEqual(pushRecentSearchQuery(recent, 'nova'), ['nova', 'old']);

  assert.equal(formatListeningDuration(3725), '1h 2m');
  assert.equal(formatListeningDuration(125), '2m');

  const smart = buildSmartPlaylists({
    tracks: [t1, t2, t3],
    favoriteTrackIds: ['t3'],
    playCounts: { t1: 5 },
    historyDatesByTrack: { t2: ['2025-11-30T08:00:00.000Z'] },
    now: new Date('2026-11-30T15:00:00.000Z'),
  });
  assert.deepEqual(smart.find((s) => s.id === 'smart-favorites')?.tracks.map((t) => t.id), ['t3']);
  assert.deepEqual(smart.find((s) => s.id === 'smart-most-played')?.tracks.map((t) => t.id), ['t1']);
  assert.equal(smart.find((s) => s.id === 'smart-recently-added')?.tracks[0].id, 't3');
  assert.deepEqual(
    smart.find((s) => s.id === 'smart-on-this-day')?.tracks.map((t) => t.id),
    ['t2', 't3']
  );
});

test('playlistUtils normalizes activity tab, sort modes, recent searches, and resume position', async () => {
  const { normalizeSavedViewState } = await import('./playlistUtils');
  const norm = normalizeSavedViewState(
    {
      activeTab: 'activity',
      librarySortMode: 'most-played',
      recentSearches: ['synthwave', ''],
      lastTrackId: 'track-99',
      lastPositionSec: 84.5,
      lastQueueTrackIds: ['track-99', 'track-100'],
    },
    [],
    []
  );
  assert.equal(norm.activeTab, 'activity');
  assert.equal(norm.librarySortMode, 'most-played');
  assert.deepEqual(norm.recentSearches, ['synthwave']);
  assert.equal(norm.lastTrackId, 'track-99');
  assert.equal(norm.lastPositionSec, 84.5);
  assert.deepEqual(norm.lastQueueTrackIds, ['track-99', 'track-100']);
});

test('filterOutBuiltinSamples preserves persistent Android local-folder tracks while dropping session-only folders and blob URLs', async () => {
  const { filterOutBuiltinSamples } = await import('./playlistUtils');

  const cleaned = filterOutBuiltinSamples(
    [
      {
        id: 'android-saf-folder',
        name: 'Cloud Music (Device)',
        url: 'content://com.android.externalstorage.documents/tree/primary%3AMusic',
        localTreeUri: 'content://com.android.externalstorage.documents/tree/primary%3AMusic',
        addedAt: '2026-12-01',
        trackCount: 1,
      },
      {
        id: 'web-session-folder',
        name: 'Temp Browser Folder',
        url: 'local://Temp Browser Folder',
        isSessionOnly: true,
        addedAt: '2026-12-01',
        trackCount: 1,
      },
    ],
    [
      {
        id: 'saf-track-1',
        title: 'Persistent Song',
        artist: 'Artist A',
        album: 'Cloud Music (Device)',
        durationSec: 210,
        fileName: 'persistent.mp3',
        sizeLabel: '5 MB',
        mimeType: 'audio/mpeg',
        folderId: 'android-saf-folder',
        folderName: 'Cloud Music (Device)',
        streamUrl: '/api/local-folder/stream?uri=content%3A%2F%2Ftrack1&name=persistent.mp3',
        downloadUrl: '/api/local-folder/stream?uri=content%3A%2F%2Ftrack1&name=persistent.mp3&download=1',
        artworkUrl: '',
        sourceType: 'local-folder',
      },
      {
        id: 'blob-track-1',
        title: 'Expired Blob Song',
        artist: 'Artist B',
        album: 'Temp Browser Folder',
        durationSec: 180,
        fileName: 'temp.mp3',
        sizeLabel: '3 MB',
        mimeType: 'audio/mpeg',
        folderId: 'web-session-folder',
        folderName: 'Temp Browser Folder',
        streamUrl: 'blob:http://localhost:3000/1234',
        downloadUrl: 'blob:http://localhost:3000/1234',
        artworkUrl: '',
        sourceType: 'local-folder',
      },
    ],
    []
  );

  assert.equal(cleaned.folders.length, 1);
  assert.equal(cleaned.folders[0].id, 'android-saf-folder');
  assert.equal(cleaned.tracks.length, 1);
  assert.equal(cleaned.tracks[0].id, 'saf-track-1');
});

test('cleanTrackMetadata strips Public Drive Folder boilerplate and video tags cleanly', () => {
  assert.deepEqual(
    cleanTrackMetadata('04. Public Drive Folder - Blinding Lights [Official Video].mp3'),
    {
      artist: 'Unknown Artist',
      title: 'Blinding Lights',
    }
  );
  assert.deepEqual(
    cleanTrackMetadata('The_Weeknd - Starboy (320kbps) [y2mate.com].mp3'),
    {
      artist: 'The Weeknd',
      title: 'Starboy',
    }
  );
  assert.deepEqual(cleanTrackMetadata('Midnight City.m4a'), {
    artist: 'Unknown Artist',
    title: 'Midnight City',
  });
});

test('lyricsParser strips folder/drive words and picks closest LRCLIB match by title, artist, and duration', () => {
  assert.equal(
    cleanLyricsTrackTitle('01 - Public Drive Archive Blinding Lights (Official Audio).mp3'),
    'Blinding Lights'
  );
  assert.equal(cleanLyricsArtistName('Public Drive Archive', 'Public Drive Archive'), '');
  assert.equal(cleanLyricsArtistName('Google Drive Picker', 'My Music'), '');
  assert.equal(cleanLyricsArtistName('Daft Punk', 'Homework'), 'Daft Punk');

  assert.deepEqual(
    splitEmbeddedArtistTitle(
      'Public Drive Folder - The Weeknd - Blinding Lights [Official Video].mp3',
      'Public Drive Archive',
      'Public Drive Folder'
    ),
    {
      artist: 'The Weeknd',
      title: 'Blinding Lights',
    }
  );

  const fallbacks = buildLyricsSearchFallbacks('Blinding Lights (Radio Edit)', 'The Weeknd');
  assert.equal(fallbacks[0], 'The Weeknd Blinding Lights (Radio Edit)');
  assert.ok(fallbacks.includes('Blinding Lights (Radio Edit)'));
  assert.ok(fallbacks.includes('blinding lights'));

  const best = pickBestLrcLibMatch(
    [
      {
        id: 1,
        trackName: 'Blinding Lights (Acoustic Cover)',
        artistName: 'Random Cover Band',
        duration: 140,
        plainLyrics: 'Cover plain lyrics',
      },
      {
        id: 2,
        trackName: 'Blinding Lights',
        artistName: 'The Weeknd',
        duration: 200,
        syncedLyrics: '[00:13.00] I been tryna call',
      },
      {
        id: 3,
        trackName: 'Completely Different Song',
        artistName: 'The Weeknd',
        duration: 200,
        syncedLyrics: '[00:05.00] Unrelated words',
      },
    ],
    'Blinding Lights',
    'The Weeknd',
    201
  );
  assert.equal(best?.id, 2);
});

test('apiKeyPool parses keys, rotates round-robin, cools down quota/invalid keys, and fails over cleanly', async () => {
  const {
    ApiKeyPool,
    classifyApiKeyError,
    createDriveApiKeyPoolFromEnv,
    createYouTubeApiKeyPoolFromEnv,
    isQuotaOrRateLimitResponse,
    parseApiKeyList,
  } = await import('../server/apiKeyPool');

  assert.deepEqual(
    parseApiKeyList('MY_PLACEHOLDER, short, AIzaTestKeyOne12345; "AIzaTestKeyTwo67890" AIzaTestKeyOne12345'),
    ['AIzaTestKeyOne12345', 'AIzaTestKeyTwo67890']
  );

  assert.equal(classifyApiKeyError(429, 'Too many requests').rateLimited, true);
  assert.equal(classifyApiKeyError(403, '{"error":{"errors":[{"reason":"quotaExceeded"}]}}').rateLimited, true);
  assert.equal(classifyApiKeyError(400, '{"error":{"details":[{"reason":"API_KEY_INVALID"}]}}').invalidKey, true);
  assert.equal(isQuotaOrRateLimitResponse(403, 'userRateLimitExceeded'), true);
  assert.equal(isQuotaOrRateLimitResponse(404, 'File not found'), false);

  const pool = new ApiKeyPool(['AIzaKeyAlpha123456', 'AIzaKeyBeta789012', 'AIzaKeyGamma345678']);
  assert.equal(pool.size, 3);
  assert.equal(pool.getStats(1000).healthyKeys, 3);

  const attempted: string[] = [];
  const res = await pool.runWithFallback(async (key) => {
    attempted.push(key);
    if (key === 'AIzaKeyAlpha123456') {
      return { ok: false, status: 403, errorText: 'quotaExceeded' };
    }
    return { ok: true, value: `ok-via-${key}` };
  }, 10_000);

  assert.equal(res.ok, true);
  assert.equal(res.value, 'ok-via-AIzaKeyBeta789012');
  assert.deepEqual(attempted, ['AIzaKeyAlpha123456', 'AIzaKeyBeta789012']);
  assert.equal(pool.getStats().cooledDownKeys, 1);

  const nextOrder = pool.getOrderedKeys();
  assert.equal(nextOrder[nextOrder.length - 1], 'AIzaKeyAlpha123456');

  const envDrivePool = createDriveApiKeyPoolFromEnv({
    GOOGLE_DRIVE_API_KEYS: 'AIzaDrivePrimary1111, AIzaDriveBackup2222',
    GOOGLE_API_KEYS: 'AIzaSharedBackup3333',
  });
  assert.equal(envDrivePool.size, 3);

  const envYtPool = createYouTubeApiKeyPoolFromEnv({
    YOUTUBE_API_KEYS: 'AIzaYtPrimary111111',
    GOOGLE_API_KEY: 'AIzaSharedBackup3333',
  });
  assert.equal(envYtPool.size, 2);
});

test('lyricsParser parses artist typed after song name and preserves overrides/cached lyrics across reloads', async () => {
  const {
    applyTrackOverridesToList,
    getCachedTrackLyrics,
    parseManualLyricsQuery,
    saveCachedTrackLyrics,
    upsertTrackOverride,
  } = await import('./lyricsParser');

  const appended = parseManualLyricsQuery(
    'Blinding Lights The Weeknd',
    'Blinding Lights',
    'Unknown Artist',
    'Public Drive Folder'
  );
  assert.equal(appended.trackName, 'Blinding Lights');
  assert.equal(appended.artistName, 'The Weeknd');
  assert.equal(appended.artistFromInput, 'The Weeknd');

  const dashed = parseManualLyricsQuery(
    'Midnight City - M83',
    'Midnight City.mp3',
    'Unknown Artist'
  );
  assert.equal(dashed.trackName, 'Midnight City');
  assert.equal(dashed.artistName, 'M83');
  assert.equal(dashed.artistFromInput, 'M83');

  const byPattern = parseManualLyricsQuery(
    'Starboy by The Weeknd',
    'Starboy',
    'Unknown Artist'
  );
  assert.equal(byPattern.trackName, 'Starboy');
  assert.equal(byPattern.artistName, 'The Weeknd');
  assert.equal(byPattern.artistFromInput, 'The Weeknd');

  const track = {
    id: 'drive-folder-file1',
    title: 'Blinding Lights',
    artist: 'Unknown Artist',
    album: 'Public Drive Folder',
    durationSec: 200,
    fileName: 'Blinding Lights.mp3',
    sizeLabel: '4 MB',
    mimeType: 'audio/mpeg',
    folderId: 'folder-1',
    folderName: 'Public Drive Folder',
    streamUrl: '/api/drive/stream/file1',
    downloadUrl: '/api/drive/stream/file1?download=1',
    artworkUrl: '/pwa-192x192.png',
    sourceType: 'drive-public' as const,
    driveFileId: 'file1',
  };

  const overrides = upsertTrackOverride({}, track, {
    artist: 'The Weeknd',
    lyricsQuery: 'Blinding Lights The Weeknd',
    updatedAt: '2026-12-01T15:00:00.000Z',
  });

  const reSyncedTracks = applyTrackOverridesToList([track], overrides);
  assert.equal(reSyncedTracks[0].artist, 'The Weeknd');
  assert.equal(reSyncedTracks[0].lyricsQuery, 'Blinding Lights The Weeknd');

  const savedResult = {
    found: true,
    trackName: 'Blinding Lights',
    artistName: 'The Weeknd',
    syncedLines: [{ timeSec: 13, text: 'I been tryna call' }],
    plainLyrics: 'I been tryna call',
    source: 'lrclib' as const,
  };
  const cache = saveCachedTrackLyrics({}, reSyncedTracks[0], savedResult);
  const hit = getCachedTrackLyrics(cache, reSyncedTracks[0]);
  assert.ok(hit);
  assert.equal(hit?.artistName, 'The Weeknd');
  assert.equal(hit?.syncedLines[0].text, 'I been tryna call');
});

test('streamCache enforces 500 MB cap, LRU eviction order, size limits, and touch timestamps', async () => {
  const {
    MAX_STREAM_CACHE_BYTES,
    MAX_STREAM_CACHE_MB,
    buildStreamCacheKey,
    clampStreamCacheLimitMb,
    computeStreamCacheEvictions,
    enforceStreamCacheBudget,
    formatCacheSizeMb,
    getStreamCacheLimitBytes,
    summarizeStreamCacheEntries,
    touchStreamCacheEntry,
  } = await import('./streamCache');

  assert.equal(MAX_STREAM_CACHE_MB, 500);
  assert.equal(MAX_STREAM_CACHE_BYTES, 500 * 1024 * 1024);
  assert.equal(clampStreamCacheLimitMb(900), 500);
  assert.equal(clampStreamCacheLimitMb(10), 50);
  assert.equal(getStreamCacheLimitBytes(500), 500 * 1024 * 1024);
  assert.equal(formatCacheSizeMb(0), '0 MB');
  assert.equal(formatCacheSizeMb(12.5 * 1024 * 1024), '12.5 MB');
  assert.ok(buildStreamCacheKey('track 1').includes('track%201'));

  const mb = 1024 * 1024;
  const initialEntries = [
    {
      trackId: 't-old',
      cacheKey: buildStreamCacheKey('t-old'),
      title: 'Oldest Song',
      fileName: 'old.mp3',
      mimeType: 'audio/mpeg',
      byteSize: 200 * mb,
      lastAccessedAt: 1000,
      cachedAt: 1000,
    },
    {
      trackId: 't-mid',
      cacheKey: buildStreamCacheKey('t-mid'),
      title: 'Middle Song',
      fileName: 'mid.mp3',
      mimeType: 'audio/mpeg',
      byteSize: 200 * mb,
      lastAccessedAt: 2000,
      cachedAt: 2000,
    },
  ];

  // Adding a 150 MB track under a 500 MB budget (400 + 150 = 550 > 500) evicts oldest accessed ('t-old') first
  const plan = computeStreamCacheEvictions(
    initialEntries,
    {
      trackId: 't-new',
      cacheKey: buildStreamCacheKey('t-new'),
      title: 'Newest Song',
      fileName: 'new.mp3',
      mimeType: 'audio/mpeg',
      byteSize: 150 * mb,
      lastAccessedAt: 3000,
      cachedAt: 3000,
    },
    MAX_STREAM_CACHE_BYTES
  );

  assert.equal(plan.accepted, true);
  assert.deepEqual(
    plan.entriesToEvict.map((e) => e.trackId),
    ['t-old']
  );
  assert.deepEqual(
    plan.nextEntries.map((e) => e.trackId),
    ['t-mid', 't-new']
  );
  assert.equal(plan.totalBytes, 350 * mb);

  // Oversized single track (> 500 MB limit) is rejected cleanly without disturbing cache
  const rejected = computeStreamCacheEvictions(
    initialEntries,
    {
      trackId: 't-huge',
      cacheKey: buildStreamCacheKey('t-huge'),
      title: 'Oversized Lossless',
      fileName: 'huge.wav',
      mimeType: 'audio/wav',
      byteSize: 550 * mb,
      lastAccessedAt: 4000,
      cachedAt: 4000,
    },
    MAX_STREAM_CACHE_BYTES
  );
  assert.equal(rejected.accepted, false);
  assert.equal(rejected.nextEntries.length, 2);

  // Touching 't-old' promotes it above 't-mid' so lowering budget to 250 MB keeps 't-old'
  const touched = touchStreamCacheEntry(initialEntries, 't-old', 9999);
  const trimmed = enforceStreamCacheBudget(touched, 250 * mb);
  assert.deepEqual(
    trimmed.kept.map((e) => e.trackId),
    ['t-old']
  );
  assert.deepEqual(
    trimmed.evicted.map((e) => e.trackId),
    ['t-mid']
  );
  assert.equal(summarizeStreamCacheEntries(trimmed.kept).trackCount, 1);
});

test('batchDownload resolves high-quality URLs and builds deduplicated clean filenames for library, folder, and playlist bundles', async () => {
  const {
    buildDownloadFilename,
    buildSafeBundleFilename,
    prepareBatchDownloadDescriptors,
    resolveDirectTrackDownloadUrl,
  } = await import('./batchDownload');

  assert.equal(buildSafeBundleFilename('Road Trip Vibes / 2026'), 'Road_Trip_Vibes_2026_HQ.zip');

  const used = new Set<string>();
  const f1 = buildDownloadFilename(
    { title: 'Midnight', artist: 'The Weeknd', fileName: 'Midnight.flac', mimeType: 'audio/flac' },
    0,
    used
  );
  const f2 = buildDownloadFilename(
    { title: 'Midnight', artist: 'The Weeknd', fileName: 'Midnight_copy.flac', mimeType: 'audio/flac' },
    0,
    used
  );
  assert.equal(f1, '01 - The Weeknd - Midnight.flac');
  assert.equal(f2, '01 - The Weeknd - Midnight (2).flac');

  const fGeneric = buildDownloadFilename(
    { title: 'Orbiter Horizon', artist: 'Unknown Artist', fileName: 'orbiter.mp3', mimeType: 'audio/mpeg' },
    1
  );
  assert.equal(fGeneric, '02 - Orbiter Horizon.mp3');

  const driveTrack = {
    id: 'tr-1',
    title: 'Solar Echo',
    artist: 'Luna',
    album: 'Space',
    durationSec: 210,
    fileName: 'Solar Echo.mp3',
    sizeLabel: '5 MB',
    mimeType: 'audio/mpeg',
    folderId: 'f1',
    folderName: 'Space Folder',
    streamUrl: '/api/drive/stream/abc123?name=Solar+Echo.mp3',
    downloadUrl: '/api/drive/stream/abc123?download=1&name=Solar+Echo.mp3',
    artworkUrl: '',
    sourceType: 'drive-public' as const,
  };
  const pickerTrack = {
    ...driveTrack,
    id: 'tr-2',
    sourceType: 'drive-picker' as const,
    driveFileId: 'pickerFileXYZ',
    downloadUrl: '',
    streamUrl: '',
  };

  assert.equal(
    resolveDirectTrackDownloadUrl(driveTrack),
    '/api/drive/stream/abc123?download=1&name=Solar+Echo.mp3'
  );
  assert.ok(
    resolveDirectTrackDownloadUrl(pickerTrack, 'tkt-123').includes('/api/drive/auth-stream/pickerFileXYZ?download=1&ticket=tkt-123')
  );

  // Deduplicates repeated track IDs while keeping valid ordered descriptors
  const descriptors = prepareBatchDownloadDescriptors([driveTrack, driveTrack, pickerTrack], 'tkt-123');
  assert.equal(descriptors.length, 2);
  assert.equal(descriptors[0].fileName, '01 - Luna - Solar Echo.mp3');
  assert.equal(descriptors[1].fileName, '02 - Luna - Solar Echo.mp3');
});

test('firestickMode detects Fire TV devices, returns fast GPU-light profile, and routes D-pad navigation accurately', async () => {
  const {
    detectFirestickDevice,
    getFirestickOptimizationProfile,
    getNextDpadCandidate,
  } = await import('./firestickMode');

  // Fire TV / Firestick 4K Plus user agents & native bridge
  assert.equal(
    detectFirestickDevice(
      'Mozilla/5.0 (Linux; Android 11; AFTKA Build/RS8149) AppleWebKit/537.36 Chrome/116.0.0.0 Safari/537.36',
      false
    ),
    true
  );
  assert.equal(
    detectFirestickDevice(
      'Mozilla/5.0 (Linux; Android 9; AFTMM) AppleWebKit/537.36',
      undefined
    ),
    true
  );
  assert.equal(
    detectFirestickDevice(
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36',
      true
    ),
    true
  );
  assert.equal(
    detectFirestickDevice(
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile Safari/537.36',
      false
    ),
    false
  );

  // Optimization profile disables heavy GPU passes in Firestick mode
  const tvProfile = getFirestickOptimizationProfile(true);
  assert.equal(tvProfile.mode, 'firestick');
  assert.equal(tvProfile.disableBackdropBlur, true);
  assert.equal(tvProfile.disableAmbientPulse, true);
  assert.equal(tvProfile.disableSpectrumRaf, true);
  assert.equal(tvProfile.fastRowRendering, true);
  assert.equal(tvProfile.overscanPaddingPx, 24);

  const stdProfile = getFirestickOptimizationProfile(false);
  assert.equal(stdProfile.mode, 'standard');
  assert.equal(stdProfile.disableBackdropBlur, false);
  assert.equal(stdProfile.disableSpectrumRaf, false);

  // 2D spatial D-pad movement across a TV grid
  const grid = [
    { id: 'nav-lib', rect: { left: 24, top: 24, right: 200, bottom: 72 } },
    { id: 'nav-pl', rect: { left: 24, top: 84, right: 200, bottom: 132 } },
    { id: 'row-1', rect: { left: 240, top: 24, right: 880, bottom: 84 } },
    { id: 'row-2', rect: { left: 240, top: 94, right: 880, bottom: 154 } },
    { id: 'fav-1', rect: { left: 900, top: 24, right: 960, bottom: 84 } },
  ];

  assert.equal(getNextDpadCandidate(grid, 'nav-lib', 'down'), 'nav-pl');
  assert.equal(getNextDpadCandidate(grid, 'nav-pl', 'up'), 'nav-lib');
  assert.equal(getNextDpadCandidate(grid, 'nav-lib', 'right'), 'row-1');
  assert.equal(getNextDpadCandidate(grid, 'row-1', 'right'), 'fav-1');
  assert.equal(getNextDpadCandidate(grid, 'row-1', 'left'), 'nav-lib');
  assert.equal(getNextDpadCandidate(grid, 'row-1', 'down'), 'row-2');
  assert.equal(getNextDpadCandidate(grid, 'row-2', 'up'), 'row-1');
});

test('libraryInsights separates on-device music from cloud storage in duplicate detection and scope filtering', () => {
  const sampleTracks: Track[] = [
    {
      id: 'dev-1',
      driveFileId: 'local:1',
      folderId: 'local-1',
      folderName: 'Phone Music',
      title: 'Midnight City',
      artist: 'M83',
      album: 'Hurry Up',
      fileName: 'Midnight City.mp3',
      mimeType: 'audio/mpeg',
      sizeLabel: '5.0 MB',
      durationSec: 243,
      streamUrl: 'blob:1',
      downloadUrl: 'blob:1',
      artworkUrl: '',
      sourceType: 'local-folder' as const,
      addedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'cloud-1',
      driveFileId: 'drive-1',
      folderId: 'drive-folder-1',
      folderName: 'Cloud Drive',
      title: 'Midnight City',
      artist: 'M83',
      album: 'Hurry Up',
      fileName: 'Midnight City.mp3',
      mimeType: 'audio/mpeg',
      sizeLabel: '6.2 MB',
      durationSec: 243,
      streamUrl: '/api/drive/stream/drive-1',
      downloadUrl: '/api/drive/stream/drive-1',
      artworkUrl: '',
      sourceType: 'drive-public' as const,
      addedAt: '2026-01-01T00:00:01.000Z',
    },
    {
      id: 'cloud-2',
      driveFileId: 'drive-2',
      folderId: 'drive-folder-2',
      folderName: 'Backup Drive',
      title: 'Midnight City',
      artist: 'M83',
      album: 'Hurry Up',
      fileName: 'Midnight City (Copy).mp3',
      mimeType: 'audio/mpeg',
      sizeLabel: '4.8 MB',
      durationSec: 243,
      streamUrl: '/api/drive/stream/drive-2',
      downloadUrl: '/api/drive/stream/drive-2',
      artworkUrl: '',
      sourceType: 'drive-picker' as const,
      addedAt: '2026-01-01T00:00:02.000Z',
    },
  ];

  assert.equal(getTrackStorageScope(sampleTracks[0]), 'device');
  assert.equal(getTrackStorageScope(sampleTracks[1]), 'cloud');
  assert.equal(getTrackStorageScope(sampleTracks[2]), 'cloud');

  assert.equal(filterTracksByScope(sampleTracks, 'all').length, 3);
  assert.deepEqual(
    filterTracksByScope(sampleTracks, 'device').map((t) => t.id),
    ['dev-1']
  );
  assert.deepEqual(
    filterTracksByScope(sampleTracks, 'cloud').map((t) => t.id),
    ['cloud-1', 'cloud-2']
  );

  // Device track and Cloud track must NEVER appear together in a duplicate group
  const duplicates = findDuplicateTracks(sampleTracks);
  assert.equal(duplicates.length, 1);
  assert.equal(duplicates[0].storageBucket, 'cloud');
  assert.deepEqual(
    duplicates[0].tracks.map((t) => t.id),
    ['cloud-1', 'cloud-2']
  );
  assert.equal(
    duplicates.some((g) => g.tracks.some((t) => t.id === 'dev-1')),
    false
  );
  assert.deepEqual(collectDuplicateIdsToRemove(sampleTracks), ['cloud-2']);

  // Search respects storage scope
  assert.equal(searchLibraryTracks(sampleTracks, 'midnight', 'all', 'device').length, 1);
  assert.equal(searchLibraryTracks(sampleTracks, 'midnight', 'all', 'cloud').length, 2);
});

test('audioMath studio EQ curve, balance, preamp dB-to-gain, and playback rate clamping work accurately', () => {
  assert.equal(clampStereoBalance(-2), -1);
  assert.equal(clampStereoBalance(2), 1);
  assert.equal(clampStereoBalance(0.35), 0.35);

  assert.equal(clampPlaybackRate(0.2), 0.5);
  assert.equal(clampPlaybackRate(5), 2);
  assert.equal(clampPlaybackRate(1.25), 1.25);

  assert.ok(Math.abs(dbToLinearGain(0) - 1) < 1e-6);
  assert.ok(Math.abs(dbToLinearGain(6) - 1.99526) < 0.01);
  assert.ok(Math.abs(dbToLinearGain(-6) - 0.50118) < 0.01);

  assert.ok(DEFAULT_EQ_PRESETS.some((p) => p.id === 'edm-club'));
  assert.ok(DEFAULT_EQ_PRESETS.some((p) => p.id === 'late-night'));

  const pts = computeEqCurvePoints([12, 0, -12, 0, 0, 0, 0, 0, 0, 6], 560, 140, 20, 20);
  assert.equal(pts.length, 10);
  assert.equal(pts[0].y, 20); // +12 dB -> top
  assert.equal(pts[1].y, 70); // 0 dB -> center
  assert.equal(pts[2].y, 120); // -12 dB -> bottom

  assert.equal(svgYToEqGain(20, 140, 20), 12);
  assert.equal(svgYToEqGain(70, 140, 20), 0);
  assert.equal(svgYToEqGain(120, 140, 20), -12);
});

test('autoSaveStorage parses Android SAF folder info and resolves storage destination modes', () => {
  assert.deepEqual(parseAndroidAutoSaveFolderJson(null), {
    isCustom: false,
    label: 'Downloads/Skytunes',
    treeUri: '',
  });
  assert.deepEqual(
    parseAndroidAutoSaveFolderJson(
      JSON.stringify({
        isCustom: true,
        label: 'Music / Studio Exports',
        treeUri: 'content://com.android.externalstorage.documents/tree/primary%3AMusic',
      })
    ),
    {
      isCustom: true,
      label: 'Music / Studio Exports',
      treeUri: 'content://com.android.externalstorage.documents/tree/primary%3AMusic',
    }
  );

  const webCustom = resolveAutoSaveDestinationInfo({
    isAndroidNative: false,
    webCustomFolderName: 'My Rips',
    webPickerSupported: true,
  });
  assert.equal(webCustom.mode, 'web-custom-folder');
  assert.equal(webCustom.isCustom, true);
  assert.equal(webCustom.label, 'My Rips');

  const androidDefault = resolveAutoSaveDestinationInfo({
    isAndroidNative: true,
    androidFolderRaw: '{}',
  });
  assert.equal(androidDefault.mode, 'android-downloads');
  assert.equal(androidDefault.isCustom, false);
  assert.equal(androidDefault.canPickFolder, true);
});

test('audioMath EQ headroom safety monitor, preset names, and total runtime formatter', () => {
  assert.equal(formatTotalRuntime(0), '');
  assert.equal(formatTotalRuntime(185), '3m');
  assert.equal(formatTotalRuntime(5280), '1h 28m');

  assert.equal(getEqPresetDisplayName('bass-boost', DEFAULT_EQ_PRESETS), 'Bass Boost');
  assert.equal(getEqPresetDisplayName('custom', DEFAULT_EQ_PRESETS), 'Custom Curve');

  const safeStatus = computeEqHeadroomStatus(true, [2, 1, 0, 0, 0, 0, 0, 0, 1, 2], 0);
  assert.equal(safeStatus.isClippingRisk, false);
  assert.equal(safeStatus.peakBandDb, 2);
  assert.equal(safeStatus.combinedPeakDb, 2);

  const clippedStatus = computeEqHeadroomStatus(true, [9, 6, 2, 0, 0, 0, 0, 0, 0, 0], 4);
  assert.equal(clippedStatus.isClippingRisk, true);
  assert.equal(clippedStatus.peakBandDb, 9);
  assert.equal(clippedStatus.combinedPeakDb, 13);
  assert.equal(clippedStatus.recommendedPreampDb, -6);

  const bypassedStatus = computeEqHeadroomStatus(false, [12, 12, 0, 0, 0, 0, 0, 0, 0, 0], 12);
  assert.equal(bypassedStatus.isClippingRisk, false);
  assert.equal(bypassedStatus.summaryText, 'Bypassed · Flat signal');
});

test('EQ presets and mapEqBandsToHardware log-frequency interpolation + dB clamping', () => {
  const requiredNames = ['Flat', 'Bass Boost', 'Rock', 'Vocal', 'Treble'];
  for (const name of requiredNames) {
    assert.ok(
      DEFAULT_EQ_PRESETS.some((p) => p.name === name),
      `Expected EQ preset "${name}" to exist`
    );
  }

  // Simulate typical 5-band Android hardware EQ (60Hz, 230Hz, 910Hz, 3.6kHz, 14kHz)
  const bassPreset = DEFAULT_EQ_PRESETS.find((p) => p.name === 'Bass Boost')!;
  const mapped5 = mapEqBandsToHardware(bassPreset.gains, [60, 230, 910, 3600, 14000], -15, 15, 0);
  assert.equal(mapped5.length, 5);
  assert.ok(mapped5[0] > 5, '60 Hz hardware band should reflect Bass Boost');
  assert.ok(mapped5[2] < 0.2, '910 Hz band should remain near flat for Bass Boost');
  assert.equal(mapped5[4], 0, '14 kHz band should stay flat for Bass Boost');

  // Verify preamp addition and clamping to hardware [-12, +12] dB ceiling
  const clamped = mapEqBandsToHardware([12, 12, 12, 0, 0, 0, 0, 0, 0, 0], [60, 1000], -12, 12, 6);
  assert.equal(clamped[0], 12);
  assert.equal(clamped[1], 6);

  assert.deepEqual(mapEqBandsToHardware(bassPreset.gains, []), []);
});

test('ReplayGain normalization gain calculation and peak safety ceiling + LoudnessEnhancer mB', () => {
  const off = calculateNormalizationGainDb({ enabled: false, trackGainDb: -4 });
  assert.equal(off.appliedGainDb, 0);
  assert.equal(off.linearGain, 1);
  assert.equal(off.loudnessEnhancerMb, 0);
  assert.equal(off.headroomDb, 0);
  assert.equal(off.headroomLinear, 1.0);

  // Track has +4 dB ReplayGain tag, but peak is 0.9 -> -20*log10(0.9) - 0.5 ≈ +0.42 dB max safe boost
  const peakLimited = calculateNormalizationGainDb({
    enabled: true,
    trackGainDb: 4,
    trackPeak: 0.9,
  });
  assert.equal(peakLimited.clippedLimited, true);
  assert.ok(peakLimited.appliedGainDb < 1.0 && peakLimited.appliedGainDb > 0);
  assert.equal(peakLimited.loudnessEnhancerMb, Math.round(peakLimited.appliedGainDb * 100));
  assert.equal(peakLimited.headroomDb, -6.0);
  assert.equal(peakLimited.headroomLinear, 0.501187);
  assert.equal(peakLimited.limiterCeilingDb, -1.0);

  // Loud track with -5.5 dB ReplayGain cut
  const loudCut = calculateNormalizationGainDb({
    enabled: true,
    trackGainDb: -5.5,
    trackPeak: 0.98,
  });
  assert.equal(loudCut.appliedGainDb, -5.5);
  assert.equal(loudCut.loudnessEnhancerMb, 0);
  assert.ok(loudCut.linearGain < 0.6);

  // Extreme +10 dB boost request is capped at +6 dB max (Requirement 2)
  const extremeBoost = calculateNormalizationGainDb({
    enabled: true,
    trackGainDb: 10,
  });
  assert.equal(extremeBoost.appliedGainDb, 6.0);
  assert.equal(extremeBoost.loudnessEnhancerMb, 600);

  // Fallback LUFS measurement compensation
  const quietMeasured = calculateNormalizationGainDb({
    enabled: true,
    measuredIntegratedLufs: -18,
    targetLufs: -14,
  });
  assert.equal(quietMeasured.appliedGainDb, 4);
  assert.equal(quietMeasured.loudnessEnhancerMb, 400);

  assert.equal(dbGainToLoudnessEnhancerMb(-3), 0);
  assert.equal(dbGainToLoudnessEnhancerMb(4.5), 450);
  assert.equal(dbGainToLoudnessEnhancerMb(20), 600); // Capped at +6 dB (600 mB)
});

test('crossfade timing schedule (0s gapless vs 1-12s crossfade vs short tracks)', () => {
  assert.equal(clampCrossfadeSeconds(-5), 0);
  assert.equal(clampCrossfadeSeconds(25), 12);
  assert.equal(clampCrossfadeSeconds(6), 6);

  const gapless = computeCrossfadeSchedule(0, 210);
  assert.equal(gapless.mode, 'gapless');
  assert.equal(gapless.effectiveSeconds, 0);
  assert.equal(gapless.triggerAtRemainingSec, 0);
  assert.ok(gapless.preloadLeadSec >= 1);

  const xfade = computeCrossfadeSchedule(8, 200);
  assert.equal(xfade.mode, 'crossfade');
  assert.equal(xfade.effectiveSeconds, 8);
  assert.equal(xfade.triggerAtRemainingSec, 8);
  assert.equal(xfade.preloadLeadSec, 12);

  // Short 7s intro track cannot sustain an 8s crossfade -> safely falls back to gapless
  const shortFallback = computeCrossfadeSchedule(8, 7);
  assert.equal(shortFallback.mode, 'gapless');
  assert.equal(shortFallback.effectiveSeconds, 0);
});

test('sleep timer fade-out factor and remaining countdown calculation', () => {
  assert.equal(computeRemainingSleepSec(null, 1000), null);
  assert.equal(computeRemainingSleepSec(65000, 5000), 60);
  assert.equal(computeRemainingSleepSec(4000, 5000), 0);

  // Outside 15s fade window -> full gain (1)
  assert.equal(computeSleepTimerFadeFactor(25000, 15000, true), 1);
  // Halfway through 15s fade window -> 0.5 gain
  assert.equal(computeSleepTimerFadeFactor(7500, 15000, true), 0.5);
  // At 0ms -> 0 gain
  assert.equal(computeSleepTimerFadeFactor(0, 15000, true), 0);
  // When fadeOut disabled -> always 1 while >0ms
  assert.equal(computeSleepTimerFadeFactor(3000, 15000, false), 1);
});

test('audioFx DSP computation, spatial M/S unity preservation, and per-output memory switching', () => {
  assert.equal(clampAudioFxStrength(-50), 0);
  assert.equal(clampAudioFxStrength(1500), 1000);
  assert.equal(resolveEffectiveOutputTarget('auto', 'bluetooth'), 'bluetooth');

  const dsp = computeAudioFxDspParams(
    {
      ...DEFAULT_SETTINGS,
      bassBoostStrength: 600,
      virtualizerStrength: 800,
      volumeNormalization: true,
      audioOutputTarget: 'headphones',
    },
    'speaker'
  );
  assert.equal(dsp.effectiveOutput, 'headphones');
  assert.equal(dsp.bassBoostStrength, 600);
  assert.equal(dsp.virtualizerStrength, 800);
  assert.ok(dsp.subBassDb > 3);
  assert.ok(dsp.stereoWidth > 1.3);
  assert.match(dsp.summaryLabel, /Wired · Bass 60% · Virtualizer 80% · Normalized/);

  const { directW, crossW } = computeSpatialMatrixWeights(dsp.stereoWidth);
  assert.ok(Math.abs(directW + crossW - 1.0) < 0.002);
  assert.deepEqual(computeSpatialMatrixWeights(Number.NaN), { directW: 1, crossW: 0 });

  // Per-output profile isolation: tweak speaker, switch to bluetooth, tweak, switch back
  const editedSpeaker = {
    ...DEFAULT_SETTINGS,
    bassBoostStrength: 900,
    activeEqPresetId: 'vocal-clarity',
  };
  const onBluetooth = switchOutputProfileInSettings(editedSpeaker, 'speaker', 'bluetooth');
  assert.equal(onBluetooth.activeEqPresetId, 'bass-boost');
  assert.equal(onBluetooth.perOutputProfiles.speaker?.bassBoostStrength, 900);

  const backToSpeaker = switchOutputProfileInSettings(onBluetooth, 'bluetooth', 'speaker');
  assert.equal(backToSpeaker.bassBoostStrength, 900);
  assert.equal(backToSpeaker.activeEqPresetId, 'vocal-clarity');
});

test('library LRU metadata cache, audio spec formatting, and corrupt-track skip guard', () => {
  const lru = new BoundedLruCache<string, number>({ maxEntries: 2 });
  lru.set('a', 1);
  lru.set('b', 2);
  assert.equal(lru.get('a'), 1); // 'a' refreshed as MRU, 'b' is LRU
  lru.set('c', 3); // evicts 'b'
  assert.equal(lru.get('b'), undefined);
  assert.equal(lru.get('a'), 1);
  assert.equal(lru.get('c'), 3);

  const trimmed = trimMetadataEntriesToLimits(
    [
      { id: '1', updatedAtMs: 10 },
      { id: '2', updatedAtMs: 30 },
      { id: '3', updatedAtMs: 20 },
    ],
    2
  );
  assert.deepEqual(
    trimmed.map((e) => e.id),
    ['2', '3']
  );

  const hydrated = hydrateTracksFromMetadataCache(
    [
      {
        id: 't1',
        title: 'Demo',
        artist: 'Artist',
        album: 'Album',
        durationSec: 0,
        fileName: 'demo.flac',
        sizeLabel: '12 MB',
        mimeType: 'audio/flac',
        folderId: 'f1',
        folderName: 'F1',
        streamUrl: '/api/demo-audio/t1',
        downloadUrl: '/api/demo-audio/t1',
        artworkUrl: '',
        sourceType: 'drive-public',
      },
    ],
    new Map([
      [
        't1',
        {
          id: 't1',
          durationSec: 215,
          artworkUrl: '/cached.png',
          audioSpecs: { codec: 'FLAC', sampleRateHz: 96000, bitrateKbps: 2800, channels: 2 },
          updatedAtMs: 100,
        },
      ],
    ])
  );
  assert.equal(hydrated[0].durationSec, 215);
  assert.equal(hydrated[0].artworkUrl, '/cached.png');
  assert.equal(formatTrackAudioSpecs(hydrated[0].audioSpecs), 'FLAC · 2800 kbps · 96 kHz · Stereo');

  // Corrupt track skip guard skips while under cap, stops safely at cap
  const skip1 = evaluateTrackFailureSkip({
    queueLength: 10,
    currentIndex: 2,
    consecutiveFailures: 0,
    maxConsecutiveFailures: 5,
    trackTitle: 'Broken File',
  });
  assert.equal(skip1.shouldSkip, true);
  assert.equal(skip1.nextIndex, 3);
  assert.equal(skip1.nextConsecutiveFailures, 1);

  const stop = evaluateTrackFailureSkip({
    queueLength: 10,
    currentIndex: 6,
    consecutiveFailures: 4,
    maxConsecutiveFailures: 5,
    trackTitle: 'Broken File 5',
  });
  assert.equal(stop.shouldSkip, false);
  assert.equal(stop.nextIndex, -1);
});

test('visualizerPermission resolves grant, denial, permanent denial, Settings return, lifecycle, capture size, and decorative fallback', async () => {
  const {
    VISUALIZER_PERMISSION_RATIONALE,
    handleVisualizerPrePromptConfirm,
    pickValidVisualizerCaptureSize,
    resolveResumePermissionTransition,
    resolveVisualizerPermissionStatus,
    resolveVisualizerRenderState,
    resolveVisualizerSessionLifecycle,
  } = await import('./visualizerPermission');

  // Exact plain-English pre-prompt rationale before system permission dialog
  assert.equal(
    VISUALIZER_PERMISSION_RATIONALE,
    'SkyTunes needs microphone permission only to read the audio waveform for the visualizer — it does not record or send audio'
  );

  // 1. Permission resolution states on native Android
  assert.equal(
    resolveVisualizerPermissionStatus({
      isNativeAndroid: true,
      granted: true,
      askedBefore: true,
      shouldShowRationale: false,
    }),
    'granted'
  );
  assert.equal(
    resolveVisualizerPermissionStatus({
      isNativeAndroid: true,
      granted: false,
      askedBefore: false,
      shouldShowRationale: false,
    }),
    'prompt_required'
  );
  assert.equal(
    resolveVisualizerPermissionStatus({
      isNativeAndroid: true,
      granted: false,
      askedBefore: true,
      shouldShowRationale: true,
    }),
    'denied'
  );
  assert.equal(
    resolveVisualizerPermissionStatus({
      isNativeAndroid: true,
      granted: false,
      askedBefore: true,
      shouldShowRationale: false,
    }),
    'permanently_denied'
  );
  assert.equal(
    resolveVisualizerPermissionStatus({
      isNativeAndroid: false,
      granted: false,
      askedBefore: false,
      shouldShowRationale: false,
    }),
    'granted'
  );

  // 2. Pre-prompt confirmation action
  assert.equal(
    handleVisualizerPrePromptConfirm({ isNativeAndroid: true, status: 'prompt_required' }),
    'request_system'
  );
  assert.equal(
    handleVisualizerPrePromptConfirm({ isNativeAndroid: true, status: 'denied' }),
    'request_system'
  );
  assert.equal(
    handleVisualizerPrePromptConfirm({ isNativeAndroid: true, status: 'permanently_denied' }),
    'open_settings'
  );
  assert.equal(
    handleVisualizerPrePromptConfirm({ isNativeAndroid: true, status: 'granted' }),
    'already_granted'
  );

  // 3. Return from Android App Settings (onResume) re-checks and auto-starts visualizer when granted
  const resumedGranted = resolveResumePermissionTransition({
    wasOpenOnSettings: true,
    prevStatus: 'permanently_denied',
    nextStatus: 'granted',
    isPlaying: true,
  });
  assert.equal(resumedGranted.nextStatus, 'granted');
  assert.equal(resumedGranted.resumedFromSettings, true);
  assert.equal(resumedGranted.shouldAutoStartVisualizer, true);

  const resumedStillDenied = resolveResumePermissionTransition({
    wasOpenOnSettings: true,
    prevStatus: 'permanently_denied',
    nextStatus: 'permanently_denied',
    isPlaying: true,
  });
  assert.equal(resumedStillDenied.shouldAutoStartVisualizer, false);
  assert.equal(resumedStillDenied.resumedFromSettings, false);

  // 4. Visualizer session start/stop/release lifecycle
  assert.deepEqual(
    resolveVisualizerSessionLifecycle({
      isNativeAndroid: true,
      permissionStatus: 'granted',
      isPlaying: true,
      isVisualizerScreenOpen: true,
      audioSessionId: 42,
    }),
    { shouldRunVisualizer: true, shouldReleaseVisualizer: false }
  );
  assert.deepEqual(
    resolveVisualizerSessionLifecycle({
      isNativeAndroid: true,
      permissionStatus: 'granted',
      isPlaying: false,
      isVisualizerScreenOpen: true,
      audioSessionId: 42,
    }),
    { shouldRunVisualizer: false, shouldReleaseVisualizer: true }
  );
  assert.deepEqual(
    resolveVisualizerSessionLifecycle({
      isNativeAndroid: true,
      permissionStatus: 'granted',
      isPlaying: true,
      isVisualizerScreenOpen: false,
      audioSessionId: 42,
    }),
    { shouldRunVisualizer: false, shouldReleaseVisualizer: true }
  );
  assert.deepEqual(
    resolveVisualizerSessionLifecycle({
      isNativeAndroid: true,
      permissionStatus: 'denied',
      isPlaying: true,
      isVisualizerScreenOpen: true,
      audioSessionId: 42,
    }),
    { shouldRunVisualizer: false, shouldReleaseVisualizer: true }
  );

  // 5. Capture size selection clamped strictly inside power-of-two hardware range
  assert.equal(pickValidVisualizerCaptureSize(128, 1024, 256), 256);
  assert.equal(pickValidVisualizerCaptureSize(64, 128, 256), 128);
  assert.equal(pickValidVisualizerCaptureSize(512, 2048, 256), 512);
  assert.equal(pickValidVisualizerCaptureSize(100, 300, 256), 256);

  // 6. Hardware Visualizer failure falls back to explicitly labeled decorative animation
  const hwFail = resolveVisualizerRenderState({
    isNativeAndroid: true,
    isPlaying: true,
    permissionStatus: 'granted',
    visualizerInitFailed: true,
    visualizerError: 'Audio session blocked Visualizer',
  });
  assert.equal(hwFail.mode, 'decorative_fallback');
  assert.equal(hwFail.isDecorativeFallback, true);
  assert.match(hwFail.message, /Audio session blocked Visualizer/);

  const live = resolveVisualizerRenderState({
    isNativeAndroid: true,
    isPlaying: true,
    permissionStatus: 'granted',
    visualizerInitFailed: false,
  });
  assert.equal(live.mode, 'live_fft');
  assert.equal(live.isDecorativeFallback, false);
});

test('true-peak limiter (-1 dB ceiling), soft-clipping curve, -6 dB headroom, and audio peak benchmarks', () => {
  // 1. Soft-clipping transfer function guarantees output NEVER exceeds 0 dBFS
  const ceilingLinear = TRUE_PEAK_LIMITER_CEILING_LINEAR; // ~0.891251 (-1.0 dBFS)
  const kneeLinear = Math.pow(10, -3.0 / 20); // ~0.707946 (-3.0 dBFS)

  // Sub-knee samples must be 100% linear (zero distortion)
  assert.equal(softClipSample(0), 0);
  assert.equal(softClipSample(0.3), 0.3);
  assert.equal(softClipSample(0.5), 0.5);
  assert.equal(softClipSample(-0.5), -0.5);
  assert.equal(softClipSample(kneeLinear), kneeLinear);

  // Above knee samples must be smoothly saturated and strictly <= ceilingLinear
  const peakAtZeroDb = softClipSample(1.0);
  assert.ok(peakAtZeroDb > kneeLinear && peakAtZeroDb <= ceilingLinear);
  assert.ok(peakAtZeroDb < 1.0); // strictly below 0 dBFS

  const extremePeakPlus6 = softClipSample(2.0); // +6 dBFS massive transient
  assert.ok(extremePeakPlus6 > peakAtZeroDb && extremePeakPlus6 <= ceilingLinear);
  assert.ok(extremePeakPlus6 < 1.0);

  const crazyPeakPlus40 = softClipSample(100.0); // +40 dBFS absurd transient
  assert.ok(crazyPeakPlus40 <= ceilingLinear);
  assert.ok(crazyPeakPlus40 < 1.0);

  // Anti-symmetry: odd harmonics only, no DC offset
  assert.equal(softClipSample(-1.5), -softClipSample(1.5));

  // 2. WaveShaper curve generation
  const curve = generateSoftClipCurve(4096, TRUE_PEAK_LIMITER_CEILING_DB, -3.0);
  assert.equal(curve.length, 4096);
  assert.ok(Math.abs(curve[2047]) < 0.001);

  const curveOdd = generateSoftClipCurve(4097, TRUE_PEAK_LIMITER_CEILING_DB, -3.0);
  assert.equal(curveOdd[2048], 0);
  for (let i = 0; i < curve.length; i++) {
    assert.ok(curve[i] <= ceilingLinear, `Sample at ${i} exceeded ceiling`);
    assert.ok(curve[i] >= -ceilingLinear, `Sample at ${i} fell below negative ceiling`);
    assert.ok(Math.abs(curve[i]) < 1.0, `Sample at ${i} hit or exceeded 0 dBFS`);
  }

  // 3. Normalization parameters audit
  const fxParamsOn = computeAudioFxDspParams({
    bassBoostStrength: 800,
    virtualizerStrength: 500,
    volumeNormalization: true,
    spatializerEnabled: false,
    headTrackingEnabled: false,
    audioOutputTarget: 'speaker',
    stereoBalance: 0,
  });
  assert.equal(fxParamsOn.levelerThresholdDb, -14.0);
  assert.equal(fxParamsOn.levelerRatio, 2.5);
  assert.equal(fxParamsOn.levelerKneeDb, 10.0);
  assert.equal(fxParamsOn.headroomDb, -6.0);
  assert.equal(fxParamsOn.headroomLinear, 0.501187);
  assert.ok(fxParamsOn.makeupGain <= 1.9953); // capped at +6 dB max
  assert.ok(fxParamsOn.loudnessTargetMb <= 600); // capped at +6 dB max

  // 4. Benchmarking Peak Levels Before vs After:
  // Scenario A: Quiet track (-22 LUFS / +8 dB requested, initial peak 0.60 = -4.44 dBFS)
  // With fix: -6 dB headroom + capped +6 dB makeup -> 0.60 * 0.501187 * 1.9953 ≈ 0.60 (-4.44 dBFS)
  const quietNorm = calculateNormalizationGainDb({ enabled: true, trackGainDb: 8 });
  assert.equal(quietNorm.appliedGainDb, 6.0); // capped at +6 dB max
  const quietNetGain = quietNorm.headroomLinear * quietNorm.linearGain;
  const quietOutPeak = 0.60 * quietNetGain;
  const quietOutDb = 20 * Math.log10(softClipSample(quietOutPeak));
  assert.ok(quietOutDb <= -1.0, `Quiet track peak was ${quietOutDb} dBFS, must be <= -1.0 dBFS`);

  // Scenario B: Loud track (-7 LUFS, initial peak 1.00 = 0.0 dBFS)
  // With fix: -5 dB cut + -6 dB headroom + true peak limiter & soft clipper -> output strictly <= -1.0 dBFS
  const loudNorm = calculateNormalizationGainDb({ enabled: true, trackGainDb: -5, trackPeak: 1.0 });
  const loudNetGain = loudNorm.headroomLinear * loudNorm.linearGain;
  const loudOutPeak = softClipSample(1.00 * loudNetGain);
  const loudOutDb = 20 * Math.log10(loudOutPeak);
  assert.ok(loudOutDb <= -1.0, `Loud track peak was ${loudOutDb} dBFS, must be <= -1.0 dBFS`);

  // Scenario C: Bass-heavy track (0 dBFS peak + 6 dB Bass EQ + 8 dB Bass Boost + Normalization ON)
  // Input peak 1.00 with massive bass boosts:
  // Raw combined boost would be 1.00 * 10^((6 + 8)/20) = 5.0118 (+14 dBFS!)
  // With -6 dB headroom stage: input to EQ is 1.00 * 0.501187 = 0.501187.
  // Boosted sub-bass is 0.501187 * 5.0118 = 2.5118 (+8.0 dBFS into compressor/limiter).
  // True-peak limiter and soft-clipper ensure output never exceeds -1.0 dBFS:
  const rawSubPeakIntoLimiter = 2.5118;
  const bassLimitedPeak = softClipSample(rawSubPeakIntoLimiter);
  const bassLimitedDb = 20 * Math.log10(bassLimitedPeak);
  assert.ok(bassLimitedPeak <= ceilingLinear);
  assert.ok(bassLimitedDb <= -1.0, `Bass-heavy peak was ${bassLimitedDb} dBFS, must be <= -1.0 dBFS`);
  assert.ok(bassLimitedPeak < 1.0, 'Bass-heavy output must never exceed 0 dBFS');
});

test('conversion engine parses modern YTMate apiKey, enforces 2 MiB chunking, encrypts optional cookies, and resumes after mid-stream HTTP 403', async () => {
  const fs = await import('node:fs');
  const fsp = await import('node:fs/promises');
  const http = await import('node:http');
  const os = await import('node:os');
  const path = await import('node:path');

  const {
    CONVERTER_CHUNK_SIZE_BYTES,
    MAX_CDN_403_RETRIES,
    getRetryBackoffMs,
    isStreamContainerCompatibleForResume,
    parseYtmateBootstrapConfig,
  } = await import('./youtubeEngine');
  const {
    downloadAudioStreamToFile,
    loadEncryptedCookies,
    saveEncryptedCookies,
  } = await import('../server/youtubeEngine');

  // 1. Chunk size & retry constants
  assert.ok(CONVERTER_CHUNK_SIZE_BYTES >= 1024 * 1024 && CONVERTER_CHUNK_SIZE_BYTES <= 4 * 1024 * 1024);
  assert.equal(CONVERTER_CHUNK_SIZE_BYTES, 2 * 1024 * 1024);
  assert.equal(MAX_CDN_403_RETRIES, 3);
  assert.equal(getRetryBackoffMs(0), 1000);
  assert.equal(getRetryBackoffMs(1), 2000);
  assert.equal(getRetryBackoffMs(2), 4000);
  assert.equal(isStreamContainerCompatibleForResume('audio/mp4; codecs="mp4a.40.2"', 'audio/mp4'), true);
  assert.equal(isStreamContainerCompatibleForResume('audio/mp4', 'audio/webm'), false);

  // 2. Modern reversed-atob apiKey + gamma.gammacloud.net JS parsing
  const encodedRev = Buffer.from('ytmp3_test_live_key_99', 'utf8').toString('base64').split('').reverse().join('');
  const mockHtml = `<script>var apiKey=atob('${encodedRev}'.split('').reverse().join(''));</script>`;
  const mockJs = `var endpoint=atob("Z2FtbWFjbG91ZC5uZXQ=");xhr.open("GET","https://gamma."+endpoint+"/api/v1/auth?api_key="+apiKey);`;
  const parsedCfg = parseYtmateBootstrapConfig(mockHtml, mockJs, 'https://yt-mp3.sc/');
  assert.ok(parsedCfg);
  assert.equal(parsedCfg?.apiKey, 'ytmp3_test_live_key_99');
  assert.equal(parsedCfg?.endpoint, 'gammacloud.net');
  assert.equal(parsedCfg?.authOrigin, 'https://gamma.gammacloud.net');

  // 3. AES-256-GCM encrypted cookie storage round-trip
  const tmpSecrets = await fsp.mkdtemp(path.join(os.tmpdir(), 'skytunes-cookie-test-'));
  const sampleNetscape = [
    '# Netscape HTTP Cookie File',
    '.youtube.com\tTRUE\t/\tTRUE\t1893456000\tSAPISID\tsecret_sapisid_value_123',
    '.youtube.com\tTRUE\t/\tTRUE\t1893456000\tHSID\tsecret_hsid_456',
  ].join('\n');
  const savedOk = await saveEncryptedCookies(sampleNetscape, tmpSecrets);
  assert.equal(savedOk, true);
  const rawDiskText = await fsp.readFile(path.join(tmpSecrets, 'cookies.enc'), 'utf8');
  assert.equal(rawDiskText.includes('secret_sapisid_value_123'), false, 'Cookies must be encrypted on disk');
  const decrypted = await loadEncryptedCookies(tmpSecrets);
  assert.equal(decrypted, 'SAPISID=secret_sapisid_value_123; HSID=secret_hsid_456');

  // 4. Mid-download HTTP 403 at chunk 1 -> URL refresh -> Range resume from exact byte offset
  const totalPayload = Buffer.alloc(CONVERTER_CHUNK_SIZE_BYTES + 128 * 1024);
  for (let i = 0; i < totalPayload.length; i++) {
    totalPayload[i] = i & 0xff;
  }
  const seenRanges: string[] = [];
  const seenUserAgents: string[] = [];
  let tokenVersion = 1;

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const tok = reqUrl.searchParams.get('tok');
    const range = String(req.headers.range || '');
    const ua = String(req.headers['user-agent'] || '');
    seenRanges.push(range);
    seenUserAgents.push(ua);

    const m = range.match(/^bytes=(\d+)-(\d+)$/);
    if (!m) {
      res.writeHead(400);
      res.end();
      return;
    }
    const start = Number(m[1]);
    const end = Math.min(totalPayload.length - 1, Number(m[2]));

    // Simulate CDN returning HTTP 403 on chunk 1 for old tok=1
    if (start > 0 && tok === '1') {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden');
      return;
    }

    const slice = totalPayload.subarray(start, end + 1);
    res.writeHead(206, {
      'Content-Type': 'audio/mp4',
      'Content-Range': `bytes ${start}-${end}/${totalPayload.length}`,
      'Content-Length': String(slice.length),
    });
    res.end(slice);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const destPath = path.join(tmpSecrets, 'resumed.m4a');

  try {
    const dlResult = await downloadAudioStreamToFile({
      streamUrl: `http://127.0.0.1:${addr.port}/audio?tok=1`,
      destPath,
      userAgent: 'Skytunes-Test-VR/1.61.48',
      clientType: 'ANDROID_VR_1.61',
      mimeType: 'audio/mp4',
      refreshStream: async ({ bytesReceived, clientType }) => {
        assert.equal(bytesReceived, CONVERTER_CHUNK_SIZE_BYTES);
        assert.equal(clientType, 'ANDROID_VR_1.61');
        tokenVersion = 2;
        return {
          title: 'Resumed Track',
          clientType: 'ANDROID_VR_1.61',
          streamUrl: `http://127.0.0.1:${addr.port}/audio?tok=${tokenVersion}`,
          mimeType: 'audio/mp4',
          userAgent: 'Skytunes-Test-VR/1.61.48',
        };
      },
      isCancelled: () => false,
      onProgress: () => {},
    });

    assert.equal(dlResult.retriesUsed, 1);
    assert.equal(dlResult.bytesReceived, totalPayload.length);
    assert.equal(dlResult.chunksCompleted, 2);
    // Identical User-Agent sent across initial chunk, 403 chunk, and resumed chunk
    assert.ok(seenUserAgents.every((u) => u === 'Skytunes-Test-VR/1.61.48'));
    assert.equal(seenRanges[0], `bytes=0-${CONVERTER_CHUNK_SIZE_BYTES - 1}`);
    assert.equal(seenRanges[1], `bytes=${CONVERTER_CHUNK_SIZE_BYTES}-${totalPayload.length - 1}`);
    assert.equal(seenRanges[2], `bytes=${CONVERTER_CHUNK_SIZE_BYTES}-${totalPayload.length - 1}`);

    const written = await fsp.readFile(destPath);
    assert.equal(Buffer.compare(written, totalPayload), 0, 'Resumed file bytes must match source exactly');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await fsp.rm(tmpSecrets, { recursive: true, force: true }).catch(() => {});
  }
});

function buildTestId3v23Tag(frames: Array<{ id: string; payload: Buffer }>): Buffer {
  const frameBufs: Buffer[] = [];
  for (const f of frames) {
    const hdr = Buffer.alloc(10);
    hdr.write(f.id, 0, 4, 'ascii');
    hdr.writeUInt32BE(f.payload.length, 4);
    frameBufs.push(hdr, f.payload);
  }
  const body = Buffer.concat(frameBufs);
  const tagSize = body.length;
  const header = Buffer.alloc(10);
  header.write('ID3', 0, 3, 'ascii');
  header[3] = 3; // ID3v2.3
  header[4] = 0;
  header[5] = 0;
  header[6] = (tagSize >> 21) & 0x7f;
  header[7] = (tagSize >> 14) & 0x7f;
  header[8] = (tagSize >> 7) & 0x7f;
  header[9] = tagSize & 0x7f;
  return Buffer.concat([header, body]);
}

function buildMinimalPngHeader(width: number, height: number): Buffer {
  const buf = Buffer.alloc(36);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 4, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8;
  buf[25] = 2;
  return buf;
}

test('parseMp3Id3Tags extracts UTF-8/UTF-16 ID3v2 tags, APIC dimensions, ID3v1, and falls back to filename', () => {
  // ID3v2.3 UTF-16 TIT2 + UTF-8 TPE1 + TALB + embedded 800x800 PNG APIC
  const titleUtf16 = Buffer.concat([
    Buffer.from([0x01, 0xff, 0xfe]),
    Buffer.from('Midnight City\0', 'utf16le'),
  ]);
  const artistUtf8 = Buffer.concat([
    Buffer.from([0x03]),
    Buffer.from('M83'),
  ]);
  const albumUtf8 = Buffer.concat([
    Buffer.from([0x03]),
    Buffer.from('Hurry Up, Were Dreaming'),
  ]);
  const png800 = buildMinimalPngHeader(800, 800);
  const apic = Buffer.concat([
    Buffer.from([0x00]),
    Buffer.from('image/png\0', 'latin1'),
    Buffer.from([0x03]),
    Buffer.from('\0', 'latin1'),
    png800,
  ]);
  const id3Buf = buildTestId3v23Tag([
    { id: 'TIT2', payload: titleUtf16 },
    { id: 'TPE1', payload: artistUtf8 },
    { id: 'TALB', payload: albumUtf8 },
    { id: 'APIC', payload: apic },
  ]);

  const parsed = parseMp3Id3Tags(id3Buf, 'wrong_file_name.mp3');
  assert.equal(parsed.source, 'id3v2');
  assert.equal(parsed.title, 'Midnight City');
  assert.equal(parsed.artist, 'M83');
  assert.equal(parsed.album, 'Hurry Up, Were Dreaming');
  assert.ok(parsed.embeddedCover);
  assert.equal(parsed.embeddedCover?.width, 800);
  assert.equal(parsed.embeddedCover?.height, 800);
  assert.equal(parsed.embeddedCover?.mimeType, 'image/png');

  // ID3v1 fallback
  const id3v1 = Buffer.alloc(128);
  id3v1.write('TAG', 0, 3, 'ascii');
  id3v1.write('Starlight', 3, 'latin1');
  id3v1.write('Muse', 33, 'latin1');
  id3v1.write('Black Holes', 63, 'latin1');
  const v1Parsed = parseMp3Id3Tags(id3v1, '01_track.mp3');
  assert.equal(v1Parsed.source, 'id3v1');
  assert.equal(v1Parsed.title, 'Starlight');
  assert.equal(v1Parsed.artist, 'Muse');

  // Untagged fallback to cleaned filename
  const rawAudioOnly = Buffer.from([0xff, 0xfb, 0x90, 0x64, 0x00, 0x00]);
  const fnameParsed = parseMp3Id3Tags(rawAudioOnly, '03 - Daft_Punk - Instant_Crush (Official Audio).mp3');
  assert.equal(fnameParsed.source, 'filename');
  assert.equal(fnameParsed.artist, 'Daft Punk');
  assert.equal(fnameParsed.title, 'Instant Crush');
});

test('normalizeArtworkKey, dimension checks, candidate scoring, and deterministic 600x600 gradient art', () => {
  const k1 = normalizeArtworkKey('The Weeknd', 'Blinding Lights (Official Audio)');
  const k2 = normalizeArtworkKey('the   weeknd', 'Blinding Lights [320kbps]');
  assert.equal(k1.cacheKey, k2.cacheKey);
  assert.equal(k1.hashHex, k2.hashHex);

  assert.equal(
    upscaleItunesArtworkUrl('https://is1-ssl.mzstatic.com/image/thumb/Music/100x100bb.jpg', 600),
    'https://is1-ssl.mzstatic.com/image/thumb/Music/600x600bb.jpg'
  );

  const dims = readImageDimensions(buildMinimalPngHeader(600, 600));
  assert.deepEqual(dims, { width: 600, height: 600, mimeType: 'image/png' });

  assert.ok(scoreArtworkCandidate('Blinding Lights', 'The Weeknd', 'Blinding Lights', 'The Weeknd') >= 90);
  assert.equal(scoreArtworkCandidate('Completely Unrelated', 'Other Artist', 'Blinding Lights', 'The Weeknd'), -1);
  assert.equal(isGenericUntaggedQuery('Unknown Artist', 'Track 04'), true);
  assert.equal(isGenericUntaggedQuery('The Weeknd', 'Blinding Lights'), false);

  const svg = generateGradientArtworkSvg('Untitled Drift Mix', 'Local Synth', 600);
  assert.ok(svg.includes('width="600" height="600"'));
  assert.ok(svg.includes('Untitled Drift Mix'));
  assert.ok(svg.includes('Local Synth'));

  const dataUrl = generateGradientArtworkDataUrl('Orbiter Horizon', 'Vega Propulsion');
  assert.ok(dataUrl.startsWith('data:image/svg+xml;charset=utf-8,'));
  assert.ok(buildArtworkImageUrl({ title: 'A', artist: 'B' }).startsWith('/api/artwork/image?'));

  const pA = pickArtworkPalette('The Weeknd', 'Blinding Lights');
  const pB = pickArtworkPalette('Local Test Artist', 'Untitled Drift Mix 99421');
  assert.ok(pA.primaryHex && pB.primaryHex);
});

test('resolveAndCacheArtwork handles tagged MP3 (real cover >=600x600 + artist+title cache hit) and untagged gradient fallback', async () => {
  const os = await import('node:os');
  const path = await import('node:path');
  const fsp = await import('node:fs/promises');

  // Ensure clean test cache keys for both tracks
  const taggedKey = normalizeArtworkKey('The Weeknd', 'Blinding Lights').hashHex;
  const untaggedKey = normalizeArtworkKey('Local Test Artist', 'Untitled Drift Mix 99421').hashHex;
  await Promise.all([
    fsp.rm(path.join(ARTWORK_CACHE_DIR, `${taggedKey}.json`), { force: true }).catch(() => {}),
    fsp.rm(path.join(ARTWORK_CACHE_DIR, `${taggedKey}.jpg`), { force: true }).catch(() => {}),
    fsp.rm(path.join(ARTWORK_CACHE_DIR, `${taggedKey}.png`), { force: true }).catch(() => {}),
    fsp.rm(path.join(ARTWORK_CACHE_DIR, `${untaggedKey}.json`), { force: true }).catch(() => {}),
    fsp.rm(path.join(ARTWORK_CACHE_DIR, `${untaggedKey}.png`), { force: true }).catch(() => {}),
    fsp.rm(path.join(ARTWORK_CACHE_DIR, `${untaggedKey}.svg`), { force: true }).catch(() => {}),
  ]);

  // 1. Tagged MP3 buffer without embedded cover -> reads ID3 tags -> fetches real cover (>=600x600) -> caches
  const taggedMp3 = Buffer.concat([
    buildTestId3v23Tag([
      { id: 'TIT2', payload: Buffer.concat([Buffer.from([0x03]), Buffer.from('Blinding Lights')]) },
      { id: 'TPE1', payload: Buffer.concat([Buffer.from([0x03]), Buffer.from('The Weeknd')]) },
    ]),
    Buffer.from([0xff, 0xfb, 0x90, 0x64]),
  ]);
  const resTaggedFirst = await resolveAndCacheArtwork({
    fileName: 'random_file_123.mp3',
    audioBuffer: new Uint8Array(taggedMp3),
  });
  assert.equal(resTaggedFirst.title, 'Blinding Lights');
  assert.equal(resTaggedFirst.artist, 'The Weeknd');
  assert.equal(resTaggedFirst.tagSource, 'id3v2');
  assert.ok(
    resTaggedFirst.source === 'itunes' || resTaggedFirst.source === 'musicbrainz',
    `Expected real online cover source (itunes or musicbrainz), got ${resTaggedFirst.source}`
  );
  assert.ok(resTaggedFirst.width >= MIN_COVER_DIMENSION_PX, `width=${resTaggedFirst.width}`);
  assert.ok(resTaggedFirst.height >= MIN_COVER_DIMENSION_PX, `height=${resTaggedFirst.height}`);
  assert.equal(resTaggedFirst.cached, false);

  // Second request with identical artist+title (even without ID3 buffer) MUST hit cache without re-downloading
  const resTaggedCached = await resolveAndCacheArtwork({
    title: 'Blinding Lights',
    artist: 'The Weeknd',
  });
  assert.equal(resTaggedCached.cached, true);
  assert.equal(resTaggedCached.hashHex, resTaggedFirst.hashHex);
  assert.equal(resTaggedCached.source, resTaggedFirst.source);

  // 2. Untagged obscure track -> filename fallback -> gradient 600x600 with title/artist text
  const untaggedMp3 = Buffer.from([0xff, 0xfb, 0x90, 0x64, 0x11, 0x22]);
  const resUntagged = await resolveAndCacheArtwork({
    fileName: 'Local Test Artist - Untitled Drift Mix 99421.mp3',
    audioBuffer: new Uint8Array(untaggedMp3),
  });
  assert.equal(resUntagged.title, 'Untitled Drift Mix 99421');
  assert.equal(resUntagged.artist, 'Local Test Artist');
  assert.equal(resUntagged.tagSource, 'filename');
  assert.equal(resUntagged.source, 'gradient');
  assert.ok(resUntagged.width >= MIN_COVER_DIMENSION_PX);
  assert.ok(resUntagged.height >= MIN_COVER_DIMENSION_PX);
  assert.ok(resUntagged.dominantColor.startsWith('#'));
  assert.notEqual(resUntagged.dominantColor, resTaggedFirst.dominantColor);
  void os;
});

function buildValidMp3SampleBuffer(sizeBytes = 6144): Buffer {
  const buf = Buffer.alloc(sizeBytes, 0x55);
  buf.write('ID3', 0, 3, 'ascii');
  buf[3] = 3; // ID3v2.3
  buf[4] = 0;
  buf[5] = 0;
  buf[9] = 16; // tag size 16 bytes
  // MPEG1 Layer3 valid frame sync after tag
  buf[26] = 0xff;
  buf[27] = 0xfb;
  buf[28] = 0x90;
  buf[29] = 0x64;
  return buf;
}

test('verifyRealAudioBuffer accepts valid audio containers and rejects HTML/JSON error pages and tiny files', () => {
  const mp3Id3 = buildValidMp3SampleBuffer(4096);
  assert.deepEqual(verifyRealAudioBuffer(new Uint8Array(mp3Id3), 'mp3'), {
    ok: true,
    detectedFormat: 'mp3',
  });

  // Raw MPEG frame sync without ID3 tag
  const rawMpeg = Buffer.alloc(5000, 0x22);
  rawMpeg[0] = 0xff;
  rawMpeg[1] = 0xfb;
  rawMpeg[2] = 0x90;
  rawMpeg[3] = 0x64;
  assert.deepEqual(verifyRealAudioBuffer(new Uint8Array(rawMpeg), 'mp3'), {
    ok: true,
    detectedFormat: 'mp3',
  });

  // M4A ISO BMFF ("ftyp")
  const m4a = Buffer.alloc(5000, 0);
  m4a.write('ftypM4A ', 4, 'ascii');
  assert.deepEqual(verifyRealAudioBuffer(new Uint8Array(m4a), 'm4a'), {
    ok: true,
    detectedFormat: 'm4a',
  });

  // WAV ("RIFF....WAVE")
  const wav = Buffer.alloc(5000, 0);
  wav.write('RIFF', 0, 'ascii');
  wav.write('WAVE', 8, 'ascii');
  assert.deepEqual(verifyRealAudioBuffer(new Uint8Array(wav), 'wav'), {
    ok: true,
    detectedFormat: 'wav',
  });

  // FLAC ("fLaC")
  const flac = Buffer.alloc(5000, 0);
  flac.write('fLaC', 0, 'ascii');
  assert.deepEqual(verifyRealAudioBuffer(new Uint8Array(flac), 'flac'), {
    ok: true,
    detectedFormat: 'flac',
  });

  // Ogg / Opus ("OggS")
  const ogg = Buffer.alloc(5000, 0);
  ogg.write('OggS', 0, 'ascii');
  assert.deepEqual(verifyRealAudioBuffer(new Uint8Array(ogg), 'opus'), {
    ok: true,
    detectedFormat: 'opus',
  });

  // Reject HTML bot error page even if padded over 4096 bytes
  const htmlErr = Buffer.concat([
    Buffer.from('<!DOCTYPE html><html><body>Confirm you are not a bot</body></html>', 'utf8'),
    Buffer.alloc(5000, 0x20),
  ]);
  const htmlCheck = verifyRealAudioBuffer(new Uint8Array(htmlErr), 'mp3');
  assert.equal(htmlCheck.ok, false);
  assert.match(htmlCheck.reason || '', /HTML\/XML\/JSON/i);

  // Reject JSON error response
  const jsonErr = Buffer.concat([
    Buffer.from('{"error":"bot check failed","status":403}', 'utf8'),
    Buffer.alloc(5000, 0x20),
  ]);
  assert.equal(verifyRealAudioBuffer(new Uint8Array(jsonErr), 'mp3').ok, false);

  // Reject tiny corrupt file < 4096 bytes
  const tinyMp3 = buildValidMp3SampleBuffer(MIN_VERIFIED_AUDIO_BYTES - 1);
  assert.equal(verifyRealAudioBuffer(new Uint8Array(tinyMp3), 'mp3').ok, false);
});

test('encrypted server converter config stores token AES-GCM encrypted, masks status, and validates URLs', async () => {
  const os = await import('node:os');
  const path = await import('node:path');
  const fsp = await import('node:fs/promises');

  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'skytunes-srv-cfg-'));
  try {
    assert.equal(isPrivateOrMetadataIpHost('169.254.169.254'), true);
    assert.equal(isPrivateOrMetadataIpHost('192.168.1.50'), true);
    assert.equal(isPrivateOrMetadataIpHost('converter.utunes.example'), false);

    assert.equal(validateConverterServerEndpointUrl('ftp://converter.example.com').valid, false);
    assert.equal(validateConverterServerEndpointUrl('http://169.254.169.254/latest').valid, false);
    assert.equal(
      validateConverterServerEndpointUrl('https://converter.utunes.example/api/').normalizedUrl,
      'https://converter.utunes.example/api'
    );

    const secretToken = 'utunes-super-secret-token-9876';
    const saved = await saveEncryptedServerConfig(
      { serverUrl: 'https://converter.utunes.example/', authToken: secretToken },
      tmpDir
    );
    assert.equal(saved.ok, true);
    assert.equal(saved.status.configured, true);
    assert.equal(saved.status.serverUrl, 'https://converter.utunes.example');
    assert.equal(saved.status.hasAuthToken, true);
    assert.equal(saved.status.maskedToken, '••••9876');

    const rawEncText = await fsp.readFile(path.join(tmpDir, 'converter-server.enc'), 'utf8');
    assert.equal(rawEncText.includes(secretToken), false, 'Encrypted file must never store plaintext token');
    assert.equal(rawEncText.includes('converter.utunes.example'), false);

    const loaded = await loadEncryptedServerConfig(tmpDir);
    assert.equal(loaded?.serverUrl, 'https://converter.utunes.example');
    assert.equal(loaded?.authToken, secretToken);

    const masked = await getMaskedServerConfigStatus(tmpDir);
    assert.equal(masked.maskedToken, '••••9876');
    assert.equal(JSON.stringify(masked).includes(secretToken), false);

    assert.equal(verifyIncomingConverterAuthToken(`Bearer ${secretToken}`, undefined, secretToken), true);
    assert.equal(verifyIncomingConverterAuthToken(undefined, secretToken, secretToken), true);
    assert.equal(verifyIncomingConverterAuthToken('Bearer wrong-token', undefined, secretToken), false);

    await clearEncryptedServerConfig(tmpDir);
    assert.equal(await loadEncryptedServerConfig(tmpDir), null);
    assert.equal((await getMaskedServerConfigStatus(tmpDir)).configured, false);
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
});

test('VPN-off live HTTP server-first 4-track playlist executes strictly one-by-one, verifies audio, skips existing, and pauses/resumes at exact index', async () => {
  const http = await import('node:http');
  const os = await import('node:os');
  const path = await import('node:path');
  const fsp = await import('node:fs/promises');

  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'skytunes-srv-seq-'));
  const authSecret = 'direct-internet-token-4455';
  const serverHits: string[] = [];
  let maxConcurrentServerRequests = 0;
  let activeServerRequests = 0;
  const sampleMp3 = buildValidMp3SampleBuffer(8192);

  const server = http.createServer((req, res) => {
    const auth = String(req.headers.authorization || '');
    if (auth !== `Bearer ${authSecret}`) {
      res.statusCode = 401;
      res.end('Unauthorized');
      return;
    }
    if (req.method === 'GET' && req.url === '/api/converter/version') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ ok: true, mode: 'test-converter' }));
      return;
    }
    if (req.method === 'POST' && req.url === '/api/converter/jobs') {
      res.statusCode = 404;
      res.end('Use direct Utunes endpoint');
      return;
    }
    if (req.method === 'POST' && req.url === '/convert') {
      activeServerRequests++;
      maxConcurrentServerRequests = Math.max(maxConcurrentServerRequests, activeServerRequests);
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(Buffer.from(c)));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { url: string };
        serverHits.push(body.url);
        setTimeout(() => {
          activeServerRequests--;
          res.setHeader('Content-Type', 'audio/mpeg');
          res.setHeader('Content-Length', String(sampleMp3.length));
          res.end(sampleMp3);
        }, 25);
      });
      return;
    }
    res.statusCode = 404;
    res.end('Not found');
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  const serverBaseUrl = `http://127.0.0.1:${addr.port}/convert`;
  const config = { serverUrl: serverBaseUrl, authToken: authSecret, updatedAt: Date.now() };

  try {
    const connTest = await testConverterServerConnection(
      { serverUrl: `http://127.0.0.1:${addr.port}`, authToken: authSecret },
      { allowPrivateNetwork: true }
    );
    assert.equal(connTest.ok, true);

    const existing = new Set<string>(['track 2 existing.mp3']);
    assert.equal(
      isTrackAlreadyInExistingSet('Track 2 Existing', 'mp3', existing),
      'Track 2 Existing.mp3'
    );

    const items = [
      {
        index: 1,
        title: 'Alpha Song',
        url: 'https://www.youtube.com/watch?v=vidA0000001',
        status: 'queued' as const,
        percent: 0,
        speed: '0 B/s',
        eta: '--:--',
      },
      {
        index: 2,
        title: 'Track 2 Existing',
        url: 'https://www.youtube.com/watch?v=vidB0000002',
        status: 'queued' as const,
        percent: 0,
        speed: '0 B/s',
        eta: '--:--',
      },
      {
        index: 3,
        title: 'Gamma Song',
        url: 'https://www.youtube.com/watch?v=vidC0000003',
        status: 'queued' as const,
        percent: 0,
        speed: '0 B/s',
        eta: '--:--',
      },
      {
        index: 4,
        title: 'Delta Song',
        url: 'https://www.youtube.com/watch?v=vidD0000004',
        status: 'queued' as const,
        percent: 0,
        speed: '0 B/s',
        eta: '--:--',
      },
    ];

    let maxConcurrentQueueCallbacks = 0;
    let activeQueueCallbacks = 0;
    let shouldPauseAfterIndex3 = true;
    const progressStages: string[] = [];

    const firstPass = await executeSequentialServerFirstQueue({
      items,
      serverConfigured: true,
      expectedFormat: 'mp3',
      isAlreadyDownloaded: (it) => Boolean(isTrackAlreadyInExistingSet(it.title, 'mp3', existing)),
      convertViaServer: async (it) => {
        activeQueueCallbacks++;
        maxConcurrentQueueCallbacks = Math.max(maxConcurrentQueueCallbacks, activeQueueCallbacks);
        try {
          const destPath = path.join(tmpDir, `${it.index}.mp3`);
          const res = await tryConvertViaConfiguredServer({
            url: it.url,
            title: it.title,
            format: 'mp3',
            bitrate: '320',
            destPath,
            config,
            isCancelled: () => false,
            allowPrivateNetwork: true,
          });
          if (!res.ok) return { ok: false, error: res.error };
          const audioBytes = new Uint8Array(await fsp.readFile(destPath));
          return { ok: true, fileName: res.fileName, actualFormat: res.actualFormat, audioBytes };
        } finally {
          activeQueueCallbacks--;
        }
      },
      convertViaPhone: async () => {
        throw new Error('Phone fallback must not run when server succeeds');
      },
      isPaused: () => false,
      onProgress: (_it, stage, idx) => {
        progressStages.push(stage);
        // Trigger clean pause check right after Song 3 finishes -> handled via separate explicit pause test below
        void idx;
        void shouldPauseAfterIndex3;
      },
    });

    assert.equal(firstPass.status, 'completed');
    assert.equal(maxConcurrentServerRequests, 1, 'Zero parallel server conversions allowed');
    assert.equal(maxConcurrentQueueCallbacks, 1, 'Zero parallel queue items allowed');
    assert.deepEqual(serverHits, [
      'https://www.youtube.com/watch?v=vidA0000001',
      'https://www.youtube.com/watch?v=vidC0000003',
      'https://www.youtube.com/watch?v=vidD0000004',
    ]);
    assert.deepEqual(
      firstPass.log.map((l) => [l.index, l.pathUsed, l.status]),
      [
        [1, 'server', 'completed'],
        [2, 'skipped', 'completed'],
        [3, 'server', 'completed'],
        [4, 'server', 'completed'],
      ]
    );
    // Strict non-overlapping timestamps
    for (let i = 1; i < firstPass.log.length; i++) {
      assert.ok(
        firstPass.log[i].startedAtMs >= firstPass.log[i - 1].finishedAtMs,
        'Next track must not start before previous track finished'
      );
    }
    assert.ok(progressStages.some((s) => s.includes('Song 1 of 4 · Alpha Song') && s.includes('Server')));
    assert.ok(progressStages.some((s) => s.includes('Song 2 of 4 · Track 2 Existing · 100% · Skipped')));

    const summary = summarizeConversionQueue(firstPass.items);
    assert.equal(summary.serverCount, 3);
    assert.equal(summary.skippedCount, 1);
    assert.equal(summary.phoneCount, 0);

    // Pause right before index 2 and resume cleanly at exact index 2
    let pausedFlag = false;
    const pausedRun = await executeSequentialServerFirstQueue({
      items,
      serverConfigured: true,
      expectedFormat: 'mp3',
      isAlreadyDownloaded: (it) => Boolean(isTrackAlreadyInExistingSet(it.title, 'mp3', existing)),
      convertViaServer: async (it) => {
        const destPath = path.join(tmpDir, `p-${it.index}.mp3`);
        const res = await tryConvertViaConfiguredServer({
          url: it.url,
          title: it.title,
          format: 'mp3',
          bitrate: '320',
          destPath,
          config,
          isCancelled: () => false,
          allowPrivateNetwork: true,
        });
        if (!res.ok) return { ok: false, error: res.error };
        return {
          ok: true,
          fileName: res.fileName,
          actualFormat: res.actualFormat,
          audioBytes: new Uint8Array(await fsp.readFile(destPath)),
        };
      },
      convertViaPhone: async () => ({ ok: false, error: 'unused' }),
      isPaused: () => pausedFlag,
      onProgress: (_it, _stage, idx) => {
        if (idx === 1) pausedFlag = true;
      },
    });
    assert.equal(pausedRun.status, 'paused');
    assert.equal(pausedRun.pausedAtIndex, 2);

    pausedFlag = false;
    const resumedRun = await executeSequentialServerFirstQueue({
      items: pausedRun.items,
      startIndex: pausedRun.pausedAtIndex,
      serverConfigured: true,
      expectedFormat: 'mp3',
      isAlreadyDownloaded: () => false,
      convertViaServer: async (it) => {
        const destPath = path.join(tmpDir, `r-${it.index}.mp3`);
        const res = await tryConvertViaConfiguredServer({
          url: it.url,
          title: it.title,
          format: 'mp3',
          bitrate: '320',
          destPath,
          config,
          isCancelled: () => false,
          allowPrivateNetwork: true,
        });
        if (!res.ok) return { ok: false, error: res.error };
        return {
          ok: true,
          fileName: res.fileName,
          actualFormat: res.actualFormat,
          audioBytes: new Uint8Array(await fsp.readFile(destPath)),
        };
      },
      convertViaPhone: async () => ({ ok: false, error: 'unused' }),
    });
    assert.equal(resumedRun.status, 'completed');
    assert.deepEqual(
      resumedRun.log.map((l) => l.index),
      [3, 4]
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
});

test('bad converter server (403, HTML error page, corrupt small file) immediately falls back to phone and trips 3-in-a-row circuit breaker', async () => {
  const http = await import('node:http');
  const os = await import('node:os');
  const path = await import('node:path');
  const fsp = await import('node:fs/promises');

  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'skytunes-srv-fail-'));
  const phoneMp3 = buildValidMp3SampleBuffer(6144);
  let serverCalls = 0;

  const badServer = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/convert') {
      serverCalls++;
      if (serverCalls === 1) {
        res.statusCode = 403;
        res.end('Forbidden: Confirm you are not a bot');
        return;
      }
      if (serverCalls === 2) {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'audio/mpeg');
        // Mislabelled HTML error page masquerading as audio/mpeg
        res.end(Buffer.concat([Buffer.from('<html><body>Bot check error</body></html>'), Buffer.alloc(5000, 0x20)]));
        return;
      }
      // 3rd call: truncated/corrupt < 4096 bytes
      res.statusCode = 200;
      res.setHeader('Content-Type', 'audio/mpeg');
      res.end(Buffer.from('tiny-corrupt-payload'));
      return;
    }
    res.statusCode = 404;
    res.end('Not found');
  });

  await new Promise<void>((resolve) => badServer.listen(0, '127.0.0.1', () => resolve()));
  const addr = badServer.address() as { port: number };
  const badConfig = { serverUrl: `http://127.0.0.1:${addr.port}/convert`, authToken: '', updatedAt: Date.now() };

  try {
    assert.equal(SERVER_CONSECUTIVE_FAILURE_LIMIT, 3);
    const items = [1, 2, 3, 4].map((index) => ({
      index,
      title: `Track ${index}`,
      url: `https://www.youtube.com/watch?v=badvid0000${index}`,
      status: 'queued' as const,
      percent: 0,
      speed: '0 B/s',
      eta: '--:--',
    }));

    const phoneHits: number[] = [];
    const result = await executeSequentialServerFirstQueue({
      items,
      serverConfigured: true,
      expectedFormat: 'mp3',
      isAlreadyDownloaded: () => false,
      convertViaServer: async (it) => {
        const destPath = path.join(tmpDir, `bad-${it.index}.mp3`);
        const res = await tryConvertViaConfiguredServer({
          url: it.url,
          title: it.title,
          format: 'mp3',
          bitrate: '320',
          destPath,
          config: badConfig,
          isCancelled: () => false,
          allowPrivateNetwork: true,
        });
        if (!res.ok) return { ok: false, error: res.error };
        return {
          ok: true,
          fileName: res.fileName,
          actualFormat: res.actualFormat,
          audioBytes: new Uint8Array(await fsp.readFile(destPath)),
        };
      },
      convertViaPhone: async (it) => {
        phoneHits.push(it.index);
        return {
          ok: true,
          fileName: `${it.title}.mp3`,
          actualFormat: 'mp3',
          audioBytes: new Uint8Array(phoneMp3),
        };
      },
    });

    assert.equal(result.status, 'completed');
    assert.equal(serverCalls, 3, 'Song 4 must NOT touch server after 3 consecutive server failures');
    assert.equal(result.phoneOnlyRemainder, true);
    assert.equal(result.consecutiveServerFailures, 3);
    assert.ok(result.circuitBreakerNote);
    assert.deepEqual(phoneHits, [1, 2, 3, 4]);
    assert.deepEqual(
      result.log.map((l) => [l.index, l.pathUsed, l.status]),
      [
        [1, 'phone', 'completed'],
        [2, 'phone', 'completed'],
        [3, 'phone', 'completed'],
        [4, 'phone', 'completed'],
      ]
    );
    assert.match(result.log[0].serverFailureReason || '', /403|bot/i);
    assert.match(result.log[1].serverFailureReason || '', /HTML\/XML\/JSON/i);
    assert.match(result.log[2].serverFailureReason || '', /too small/i);
    assert.equal(result.log[3].serverFailureReason, undefined);

    const stageSample = formatSongProgressStage({
      songNumber: 3,
      totalSongs: 12,
      title: 'Track 3',
      percent: 58,
      pathUsed: 'phone',
    });
    assert.equal(stageSample, 'Song 3 of 12 · Track 3 · 58% · Phone');
  } finally {
    await new Promise<void>((resolve) => badServer.close(() => resolve()));
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
});

test('v1.6.9 repolish defaults: dark theme, normalization OFF across default & all output profiles, home default tab', async () => {
  const { DEFAULT_OUTPUT_PROFILES } = await import('./audioMath');
  const { DEFAULT_VIEW_STATE, normalizeSavedViewState } = await import('./playlistUtils');

  assert.equal(DEFAULT_SETTINGS.themeMode, 'dark');
  assert.equal(DEFAULT_SETTINGS.pulseSpeed, 0);
  assert.equal(DEFAULT_SETTINGS.volumeNormalization, false);
  assert.equal(DEFAULT_OUTPUT_PROFILES.speaker.volumeNormalization, false);
  assert.equal(DEFAULT_OUTPUT_PROFILES.bluetooth.volumeNormalization, false);
  assert.equal(DEFAULT_OUTPUT_PROFILES.headphones.volumeNormalization, false);

  assert.equal(DEFAULT_VIEW_STATE.activeTab, 'home');
  const legacyNorm = normalizeSavedViewState({}, [], []);
  assert.equal(legacyNorm.activeTab, 'home');
  const keptLibrary = normalizeSavedViewState({ activeTab: 'library' }, [], []);
  assert.equal(keptLibrary.activeTab, 'library');
  const keptHome = normalizeSavedViewState({ activeTab: 'home' }, [], []);
  assert.equal(keptHome.activeTab, 'home');
});

test('libraryCatalog builds albums/artists, groups search results, virtualizes 1,200+ rows smoothly, and guards double-taps', async () => {
  const {
    buildAlbumSummaries,
    buildArtistSummaries,
    computeVirtualWindow,
    createActionCooldown,
    getMostPlayedTracks,
    getRecentlyAddedTracks,
    getRecentlyPlayedTracks,
    getTimeOfDayGreeting,
    groupSearchResults,
    resolveTrackArtworkTint,
  } = await import('./libraryCatalog');

  assert.equal(getTimeOfDayGreeting(8), 'Good morning');
  assert.equal(getTimeOfDayGreeting(14), 'Good afternoon');
  assert.equal(getTimeOfDayGreeting(20), 'Good evening');
  assert.equal(getTimeOfDayGreeting(2), 'Good evening');

  const sampleTracks: Track[] = [
    {
      id: 't-1',
      title: 'Starlight Drive',
      artist: 'Nova Pulse',
      album: 'Midnight Horizon',
      durationSec: 210,
      fileName: 'starlight.mp3',
      sizeLabel: '5.1 MB',
      mimeType: 'audio/mpeg',
      folderId: 'f1',
      folderName: 'Synthwave',
      streamUrl: '/api/local-folder/stream?id=1',
      downloadUrl: '/api/local-folder/stream?id=1&download=1',
      artworkUrl: '/api/artwork?id=1',
      sourceType: 'local-folder',
      addedAt: '2026-12-10T10:00:00.000Z',
    },
    {
      id: 't-2',
      title: 'Neon Drift',
      artist: 'Nova Pulse',
      album: 'Midnight Horizon',
      durationSec: 195,
      fileName: 'neon.mp3',
      sizeLabel: '4.8 MB',
      mimeType: 'audio/mpeg',
      folderId: 'f1',
      folderName: 'Synthwave',
      streamUrl: '/api/local-folder/stream?id=2',
      downloadUrl: '/api/local-folder/stream?id=2&download=1',
      artworkUrl: '/api/artwork?id=2',
      sourceType: 'local-folder',
      addedAt: '2026-12-12T10:00:00.000Z',
    },
    {
      id: 't-3',
      title: 'Solar Rain',
      artist: 'Luna Echo',
      album: 'Cloud Atlas',
      durationSec: 245,
      fileName: 'solar.mp3',
      sizeLabel: '6.2 MB',
      mimeType: 'audio/mpeg',
      folderId: 'f2',
      folderName: 'Chill',
      streamUrl: '/api/drive/stream/3',
      downloadUrl: '/api/drive/stream/3?download=1',
      artworkUrl: '/api/artwork?id=3',
      sourceType: 'drive-public',
      addedAt: '2026-12-14T10:00:00.000Z',
    },
  ];

  const albums = buildAlbumSummaries(sampleTracks);
  assert.equal(albums.length, 2);
  const mhAlbum = albums.find((a) => a.name === 'Midnight Horizon');
  assert.ok(mhAlbum);
  assert.equal(mhAlbum!.trackIds.length, 2);
  assert.equal(mhAlbum!.totalDurationSec, 405);

  const artists = buildArtistSummaries(sampleTracks);
  assert.equal(artists.length, 2);
  assert.equal(artists[0].name, 'Nova Pulse');
  assert.equal(artists[0].trackIds.length, 2);
  assert.equal(artists[0].albumCount, 1);

  const recentAdded = getRecentlyAddedTracks(sampleTracks, 2);
  assert.deepEqual(
    recentAdded.map((t) => t.id),
    ['t-3', 't-2']
  );

  const trackMap = new Map(sampleTracks.map((t) => [t.id, t]));
  const recentPlayed = getRecentlyPlayedTracks(
    [
      {
        id: 'h1',
        trackId: 't-2',
        title: 'Neon Drift',
        artist: 'Nova Pulse',
        album: 'Midnight Horizon',
        folderName: 'Synthwave',
        artworkUrl: '',
        playedAt: '2026-12-15T12:00:00.000Z',
      },
      {
        id: 'h2',
        trackId: 't-2',
        title: 'Neon Drift',
        artist: 'Nova Pulse',
        album: 'Midnight Horizon',
        folderName: 'Synthwave',
        artworkUrl: '',
        playedAt: '2026-12-15T11:00:00.000Z',
      },
      {
        id: 'h3',
        trackId: 't-1',
        title: 'Starlight Drive',
        artist: 'Nova Pulse',
        album: 'Midnight Horizon',
        folderName: 'Synthwave',
        artworkUrl: '',
        playedAt: '2026-12-15T10:00:00.000Z',
      },
    ],
    trackMap,
    10
  );
  assert.deepEqual(
    recentPlayed.map((t) => t.id),
    ['t-2', 't-1']
  );

  const mostPlayed = getMostPlayedTracks(
    sampleTracks,
    {
      totalListeningSec: 600,
      trackPlayCounts: { 't-3': 9, 't-1': 3 },
      trackListeningSec: {},
      artistListeningSec: {},
      dailyListeningSec: {},
    },
    2
  );
  assert.deepEqual(
    mostPlayed.map((t) => t.id),
    ['t-3', 't-1']
  );

  const grouped = groupSearchResults(
    'nova',
    sampleTracks,
    albums,
    artists,
    [
      {
        id: 'pl-1',
        name: 'Nova Night Mix',
        description: 'Late drives',
        trackIds: ['t-1', 't-2'],
        createdAt: '2026-12-01',
        updatedAt: '2026-12-01',
      },
    ]
  );
  assert.equal(grouped.songs.length, 2);
  assert.equal(grouped.albums.length, 1);
  assert.equal(grouped.artists.length, 1);
  assert.equal(grouped.playlists.length, 1);

  const win = computeVirtualWindow(1200, 68, 13600, 700, 6);
  assert.equal(win.totalHeight, 1200 * 68);
  assert.equal(win.startIndex, 194);
  assert.equal(win.endIndex, 217);
  assert.ok(win.endIndex - win.startIndex <= 26);

  const guard = createActionCooldown(50);
  assert.equal(guard(), true);
  assert.equal(guard(), false);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(guard(), true);

  const tintA = resolveTrackArtworkTint(sampleTracks[0]);
  const tintB = resolveTrackArtworkTint(sampleTracks[0]);
  assert.deepEqual(tintA, tintB);
  assert.match(tintA.primaryHex, /^#[0-9A-Fa-f]{6}$/);
  assert.match(tintA.accentHex, /^#[0-9A-Fa-f]{6}$/);
});








