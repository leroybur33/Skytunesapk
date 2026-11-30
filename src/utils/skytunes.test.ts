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
  clampEqGain,
  computePulseDurationMs,
  computeToneTripletFromGains,
  DEFAULT_EQ_PRESETS,
  formatDuration,
  getContrastTextHex,
  hexToRgbTriplet,
} from './audioMath';
import {
  parseLrcLyrics,
  findActiveLyricIndex,
} from './lyricsParser';
import {
  buildSmartPlaylists,
  collectDuplicateIdsToRemove,
  findDuplicateTracks,
  formatListeningDuration,
  getAlphaIndexChar,
  pushRecentSearchQuery,
  searchLibraryTracks,
  sortLibraryTracks,
} from './libraryInsights';
import {
  MAX_PLAYLIST_TRACKS,
  buildFfmpegConversionArgs,
  buildYtmateConvertRequestUrl,
  decodeYtmateReversedKey,
  extractInitialJsonObject,
  extractPlaylistEntriesFromJson,
  extractPlaylistTitleFromJson,
  formatEtaSec,
  formatSpeedBps,
  formatYouTubeBotGateError,
  isYouTubeBotGateReason,
  parseYouTubeDurationText,
  parseYtmateBootstrapConfig,
  selectBestAudioStream,
  summarizeConversionQueue,
} from './youtubeEngine';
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
