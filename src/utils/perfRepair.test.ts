import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BoundedArtworkLoader,
  selectArtworkThumbSize,
  withArtworkSizeParam,
} from './artworkLoader.ts';
import {
  AdaptiveStallTracker,
  buildAtomicMediaNotificationState,
  evaluateNextTrackPrefetch,
  extractStreamHost,
} from './playbackDiagnostics.ts';
import {
  normalizeServerArtworkSize,
  readSizedArtworkBytes,
  resolveAndCacheArtwork,
  getServerArtworkCacheStats,
} from '../server/artworkService.ts';

test('selectArtworkThumbSize maps display sizes to canonical thumbnail buckets', () => {
  assert.equal(selectArtworkThumbSize(48, 48), 128);
  assert.equal(selectArtworkThumbSize(64, 64), 128);
  assert.equal(selectArtworkThumbSize(120, 120), 256);
  assert.equal(selectArtworkThumbSize(180, 180), 256);
  assert.equal(selectArtworkThumbSize(320, 320), 600);
  assert.equal(selectArtworkThumbSize(0, 0), 256);
});

test('withArtworkSizeParam adds size and thumb=1 for thumbnails and preserves non-artwork URLs', () => {
  const rowUrl = withArtworkSizeParam('/api/artwork/image?title=Sky&artist=Band', 128);
  assert.match(rowUrl, /size=128/);
  assert.match(rowUrl, /thumb=1/);

  const fullUrl = withArtworkSizeParam('/api/artwork/image?title=Sky&size=128&thumb=1', 600);
  assert.match(fullUrl, /size=600/);
  assert.doesNotMatch(fullUrl, /thumb=1/);

  assert.equal(withArtworkSizeParam('data:image/svg+xml;base64,abc', 128), 'data:image/svg+xml;base64,abc');
  assert.equal(withArtworkSizeParam('blob:http://localhost/123', 128), 'blob:http://localhost/123');
});

test('BoundedArtworkLoader enforces bounded concurrency, L1/L2 caching, and AbortController cancellation', async () => {
  let maxConcurrentSeen = 0;
  let activeFetches = 0;
  let networkCalls = 0;
  let objCounter = 0;
  const revokedUrls: string[] = [];
  const fakeDisk = new Map<string, Response>();

  const loader = new BoundedArtworkLoader({
    maxMemoryEntries: 3,
    maxConcurrentVisible: 2,
    maxConcurrentPrefetch: 1,
    deps: {
      fetcher: (async (input: RequestInfo | URL, init?: RequestInit) => {
        networkCalls += 1;
        activeFetches += 1;
        maxConcurrentSeen = Math.max(maxConcurrentSeen, activeFetches);
        try {
          await new Promise<void>((resolve, reject) => {
            const t = setTimeout(resolve, 25);
            init?.signal?.addEventListener('abort', () => {
              clearTimeout(t);
              reject(new DOMException('Aborted', 'AbortError'));
            });
          });
          return new Response(new Uint8Array([1, 2, 3, 4]), {
            status: 200,
            headers: { 'Content-Type': 'image/jpeg' },
          });
        } finally {
          activeFetches -= 1;
        }
      }) as typeof fetch,
      createObjectURL: () => `blob:test-${++objCounter}`,
      revokeObjectURL: (u) => {
        revokedUrls.push(u);
      },
      openCache: async () =>
        ({
          match: async (req: string) => fakeDisk.get(req)?.clone(),
          put: async (req: string, resp: Response) => {
            fakeDisk.set(req, resp.clone());
          },
        }) as unknown as Cache,
    },
  });

  // 1. Fire 6 simultaneous visible requests; concurrency must stay <= 2
  const results = await Promise.all([
    loader.load('/api/artwork/image?title=A&size=128&thumb=1'),
    loader.load('/api/artwork/image?title=B&size=128&thumb=1'),
    loader.load('/api/artwork/image?title=C&size=128&thumb=1'),
    loader.load('/api/artwork/image?title=D&size=128&thumb=1'),
    loader.load('/api/artwork/image?title=E&size=128&thumb=1'),
    loader.load('/api/artwork/image?title=F&size=128&thumb=1'),
  ]);
  assert.equal(results.filter(Boolean).length, 6);
  assert.ok(maxConcurrentSeen <= 2, `Expected max concurrency <= 2, got ${maxConcurrentSeen}`);
  assert.equal(networkCalls, 6);

  // 2. Visible queue pops LIFO so C (last started) stays in L1 memory LRU with 0 extra network calls
  const memHit = await loader.load('/api/artwork/image?title=C&size=128&thumb=1');
  assert.ok(memHit);
  assert.equal(memHit?.source, 'memory');
  assert.equal(networkCalls, 6);

  // 3. Earliest started item A was evicted from the 3-slot LRU and hits L2 disk cache with 0 extra network calls
  const diskHit = await loader.load('/api/artwork/image?title=A&size=128&thumb=1');
  assert.ok(diskHit);
  assert.equal(diskHit?.source, 'disk');
  assert.equal(networkCalls, 6);

  // 4. Aborted scroll-off request cancels cleanly and returns null
  const ac = new AbortController();
  const pendingAborted = loader.load('/api/artwork/image?title=G&size=128&thumb=1', {
    signal: ac.signal,
  });
  ac.abort();
  const abortedResult = await pendingAborted;
  assert.equal(abortedResult, null);

  // 5. Prefetch pause prevents background prefetch while audio is buffering
  loader.setPrefetchPaused(true);
  const beforePrefetch = networkCalls;
  loader.prefetchWindow(['/api/artwork/image?title=Z'], 128);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(networkCalls, beforePrefetch);
  loader.setPrefetchPaused(false);

  const stats = loader.getStats();
  assert.ok(stats.memoryHits >= 1);
  assert.ok(stats.diskHits >= 1);
  assert.ok(stats.evictions >= 1);
  assert.ok(stats.aborted >= 1);
  assert.ok(stats.hitRatePct > 0);
  loader.clearMemoryCache();
  assert.ok(revokedUrls.length >= 1);
});

test('AdaptiveStallTracker escalates buffer tiers on repeated host stalls and logs recovery', () => {
  const tracker = new AdaptiveStallTracker();
  const host = extractStreamHost('/api/drive/stream?fileId=abc123');
  assert.equal(host, 'google-drive');

  assert.equal(tracker.getProfileForHost(host).tier, 0);
  assert.equal(tracker.getProfileForHost(host).allowNextTrackPrefetch, true);

  tracker.recordStallStart({
    trackId: 't1',
    host,
    bufferAheadSec: 0.4,
    networkType: 'mobile',
    nowMs: 1000,
  });
  assert.equal(tracker.getProfileForHost(host).tier, 1);
  assert.ok(tracker.getProfileForHost(host).bufferAfterRebufferSec > 5.0);

  const recovered1 = tracker.recordStallRecovery('t1', 2400);
  assert.ok(recovered1);
  assert.equal(recovered1?.durationMs, 1400);

  tracker.recordStallStart({
    trackId: 't1',
    host,
    bufferAheadSec: 0.1,
    networkType: 'mobile',
    nowMs: 5000,
  });
  assert.equal(tracker.getProfileForHost(host).tier, 2);
  assert.equal(tracker.getProfileForHost(host).allowNextTrackPrefetch, false);
  tracker.recordStallRecovery('t1', 6200);
  assert.equal(tracker.getHistory().length, 2);
});

test('evaluateNextTrackPrefetch prioritizes active track and blocks prefetch during buffering or distressed tier 2', () => {
  const blockedByBuffering = evaluateNextTrackPrefetch({
    hasNextTrack: true,
    nextTrackAlreadyCached: false,
    currentTrackIsPlaying: true,
    currentTrackIsBuffering: true,
    currentTrackCachedOrComplete: false,
    currentBufferAheadSec: 40,
    currentProgressRatio: 0.5,
    networkOnline: true,
  });
  assert.equal(blockedByBuffering.shouldPrefetch, false);
  assert.equal(blockedByBuffering.reason, 'current_track_buffering');

  const blockedEarly = evaluateNextTrackPrefetch({
    hasNextTrack: true,
    nextTrackAlreadyCached: false,
    currentTrackIsPlaying: true,
    currentTrackIsBuffering: false,
    currentTrackCachedOrComplete: false,
    currentBufferAheadSec: 8,
    currentProgressRatio: 0.1,
    networkOnline: true,
  });
  assert.equal(blockedEarly.shouldPrefetch, false);
  assert.equal(blockedEarly.reason, 'waiting_for_current_buffer');

  const blockedTier2 = evaluateNextTrackPrefetch({
    hasNextTrack: true,
    nextTrackAlreadyCached: false,
    currentTrackIsPlaying: true,
    currentTrackIsBuffering: false,
    currentTrackCachedOrComplete: false,
    currentBufferAheadSec: 30,
    currentProgressRatio: 0.6,
    networkOnline: true,
    adaptiveTier: 2,
  });
  assert.equal(blockedTier2.shouldPrefetch, false);
  assert.equal(blockedTier2.reason, 'host_distressed_tier2');

  const ready = evaluateNextTrackPrefetch({
    hasNextTrack: true,
    nextTrackAlreadyCached: false,
    currentTrackIsPlaying: true,
    currentTrackIsBuffering: false,
    currentTrackCachedOrComplete: false,
    currentBufferAheadSec: 30,
    currentProgressRatio: 0.4,
    networkOnline: true,
    adaptiveTier: 0,
  });
  assert.equal(ready.shouldPrefetch, true);
  assert.equal(ready.reason, 'ready');
});

test('buildAtomicMediaNotificationState never leaves stale previous artwork and freezes progress speed while buffering', () => {
  const first = buildAtomicMediaNotificationState(null, {
    trackId: 'song-1',
    title: 'First Song',
    artist: 'Artist A',
    album: 'Album A',
    artworkUrl: '/api/artwork/image?title=First&size=256',
    artworkReady: true,
    placeholderArtworkUrl: 'data:image/svg+xml;base64,placeholder1',
    isPlaying: true,
    isBuffering: false,
    positionSec: 42,
    durationSec: 200,
    playbackRate: 1,
    nowMs: 10_000,
  });
  assert.equal(first.trackChanged, true);
  assert.equal(first.effectiveMediaSessionSpeed, 1);
  assert.equal(first.snapshot.artworkState, 'loaded');

  // Track changes to song-2 BEFORE song-2 artwork is ready -> must swap immediately to placeholder
  const changed = buildAtomicMediaNotificationState(first.snapshot, {
    trackId: 'song-2',
    title: 'Second Song',
    artist: 'Artist B',
    album: 'Album B',
    artworkUrl: '',
    artworkReady: false,
    placeholderArtworkUrl: 'data:image/svg+xml;base64,placeholder2',
    isPlaying: true,
    isBuffering: true,
    positionSec: 0,
    durationSec: 185,
    playbackRate: 1,
    nowMs: 11_000,
  });
  assert.equal(changed.trackChanged, true);
  assert.equal(changed.artworkClearedStale, true);
  assert.equal(changed.snapshot.artworkUrl, 'data:image/svg+xml;base64,placeholder2');
  assert.notEqual(changed.snapshot.artworkUrl, first.snapshot.artworkUrl);
  // While buffering, speed MUST be 0 so notification progress bar does not drift ahead
  assert.equal(changed.effectiveMediaSessionSpeed, 0);

  // Seek clamping beyond duration
  const clamped = buildAtomicMediaNotificationState(changed.snapshot, {
    trackId: 'song-2',
    title: 'Second Song',
    artist: 'Artist B',
    album: 'Album B',
    artworkUrl: '/api/artwork/image?title=Second&size=256',
    artworkReady: true,
    placeholderArtworkUrl: 'data:image/svg+xml;base64,placeholder2',
    isPlaying: true,
    isBuffering: false,
    positionSec: 999,
    durationSec: 185,
    playbackRate: 1,
    nowMs: 12_000,
  });
  assert.equal(clamped.snapshot.positionSec, 185);
  assert.equal(clamped.effectiveMediaSessionSpeed, 1);
});

test('server artworkService skips remote audio probe in thumbMode and serves cached hits without re-probing', async () => {
  assert.equal(normalizeServerArtworkSize(48), 128);
  assert.equal(normalizeServerArtworkSize(128), 128);
  assert.equal(normalizeServerArtworkSize(256), 256);
  assert.equal(normalizeServerArtworkSize(600), 600);

  let resolverCalls = 0;
  const uniqueTitle = `PerfTestTrack_${Date.now()}`;
  const first = await resolveAndCacheArtwork({
    title: uniqueTitle,
    artist: 'PerfTestArtist',
    streamUrl: '/api/drive/stream?fileId=fake123',
    disableNetwork: true,
    thumbMode: true,
    localAudioResolver: async () => {
      resolverCalls += 1;
      return null;
    },
  });
  assert.equal(resolverCalls, 0, 'thumbMode must NOT call localAudioResolver for remote Drive stream');
  assert.ok(first.imageFile);

  // Second request must be served from RAM cache with zero resolver calls
  const second = await resolveAndCacheArtwork({
    title: uniqueTitle,
    artist: 'PerfTestArtist',
    streamUrl: '/api/drive/stream?fileId=fake123',
    disableNetwork: true,
    thumbMode: false,
    localAudioResolver: async () => {
      resolverCalls += 1;
      return null;
    },
  });
  assert.equal(resolverCalls, 0, 'RAM/disk cache hit must short-circuit BEFORE localAudioResolver');
  assert.equal(second.cached, true);

  const sized = await readSizedArtworkBytes(second, 128);
  assert.ok(sized && sized.bytes.byteLength > 0);
  const stats = getServerArtworkCacheStats();
  assert.ok(stats.memoryHits >= 1);
});
