/**
 * Pure, unit-testable state machines & diagnostics for SkyTunes playback performance:
 * 1. Adaptive Stall & Buffer Recovery Tracker (detects repeated stalls per host and escalates buffering)
 * 2. Next-Track Prefetch Policy (bounds prefetch to 1 track, yields immediately to active track)
 * 3. Atomic MediaSession & Notification State Sync (prevents stale artwork & progress drift)
 */

export interface StallEventRecord {
  trackId: string;
  host: string;
  startedAtMs: number;
  recoveredAtMs: number | null;
  durationMs: number;
  bufferAheadSec: number;
  networkType: string;
  adaptiveTierAfter: number;
}

export interface AdaptiveBufferProfile {
  tier: 0 | 1 | 2;
  minBufferSec: number;
  maxBufferSec: number;
  bufferForPlaybackSec: number;
  bufferAfterRebufferSec: number;
  readAheadBytes: number;
  allowNextTrackPrefetch: boolean;
}

const BUFFER_PROFILES: Record<0 | 1 | 2, AdaptiveBufferProfile> = {
  // Tier 0: Healthy streaming baseline
  0: {
    tier: 0,
    minBufferSec: 20,
    maxBufferSec: 90,
    bufferForPlaybackSec: 2.5,
    bufferAfterRebufferSec: 5.0,
    readAheadBytes: 512 * 1024, // 512 KB initial read-ahead before resuming
    allowNextTrackPrefetch: true,
  },
  // Tier 1: Host stalled once — hold deeper buffer before resuming to avoid rapid re-stalls
  1: {
    tier: 1,
    minBufferSec: 35,
    maxBufferSec: 120,
    bufferForPlaybackSec: 4.0,
    bufferAfterRebufferSec: 8.5,
    readAheadBytes: 1024 * 1024, // 1 MB read-ahead
    allowNextTrackPrefetch: true,
  },
  // Tier 2: Host stalled 2+ times — aggressive buffering & prioritize current track exclusively
  2: {
    tier: 2,
    minBufferSec: 50,
    maxBufferSec: 180,
    bufferForPlaybackSec: 6.0,
    bufferAfterRebufferSec: 12.0,
    readAheadBytes: 2 * 1024 * 1024, // 2 MB read-ahead
    allowNextTrackPrefetch: false,
  },
};

export function extractStreamHost(streamUrl: string): string {
  const raw = (streamUrl || '').trim();
  if (!raw) return 'unknown';
  if (raw.startsWith('/api/drive/')) return 'google-drive';
  if (raw.startsWith('/api/local-folder/')) return 'local-storage';
  if (raw.startsWith('/api/demo-audio/')) return 'local-demo';
  try {
    const parsed = new URL(raw, 'http://localhost');
    return parsed.hostname.toLowerCase() || 'localhost';
  } catch {
    return 'unknown';
  }
}

export class AdaptiveStallTracker {
  private readonly hostStallCounts = new Map<string, number>();
  private readonly activeStalls = new Map<string, StallEventRecord>();
  private readonly history: StallEventRecord[] = [];
  private readonly maxHistory: number;

  constructor(maxHistory = 100) {
    this.maxHistory = maxHistory;
  }

  public getProfileForHost(host: string): AdaptiveBufferProfile {
    const count = this.hostStallCounts.get(host) ?? 0;
    const tier: 0 | 1 | 2 = count >= 2 ? 2 : count === 1 ? 1 : 0;
    return { ...BUFFER_PROFILES[tier] };
  }

  public recordStallStart(params: {
    trackId: string;
    host: string;
    bufferAheadSec: number;
    networkType: string;
    nowMs?: number;
  }): StallEventRecord {
    const now = params.nowMs ?? Date.now();
    const nextCount = (this.hostStallCounts.get(params.host) ?? 0) + 1;
    this.hostStallCounts.set(params.host, nextCount);
    const tier = this.getProfileForHost(params.host).tier;
    const rec: StallEventRecord = {
      trackId: params.trackId,
      host: params.host,
      startedAtMs: now,
      recoveredAtMs: null,
      durationMs: 0,
      bufferAheadSec: Math.max(0, Number(params.bufferAheadSec || 0)),
      networkType: params.networkType || 'unknown',
      adaptiveTierAfter: tier,
    };
    this.activeStalls.set(params.trackId, rec);
    return rec;
  }

  public recordStallRecovery(
    trackId: string,
    nowMs = Date.now()
  ): StallEventRecord | null {
    const active = this.activeStalls.get(trackId);
    if (!active) return null;
    this.activeStalls.delete(trackId);
    active.recoveredAtMs = nowMs;
    active.durationMs = Math.max(0, nowMs - active.startedAtMs);
    this.history.push(active);
    if (this.history.length > this.maxHistory) {
      this.history.shift();
    }
    return active;
  }

  public getHostStallCount(host: string): number {
    return this.hostStallCounts.get(host) ?? 0;
  }

  public getHistory(): StallEventRecord[] {
    return [...this.history];
  }
}

export interface NextTrackPrefetchDecision {
  shouldPrefetch: boolean;
  reason: string;
}

/**
 * Current song ALWAYS wins:
 * Only prefetch the single next track when:
 * - Current track is playing & NOT buffering
 * - Current track is either already cached OR buffered ahead enough (>= 75% or >= 25s ahead)
 * - Network is healthy (not save-data / 2g / offline)
 * - Adaptive stall tier allows prefetch (not tier 2 distressed host)
 */
export function evaluateNextTrackPrefetch(params: {
  hasNextTrack: boolean;
  nextTrackAlreadyCached: boolean;
  currentTrackIsPlaying: boolean;
  currentTrackIsBuffering: boolean;
  currentTrackCachedOrComplete: boolean;
  currentBufferAheadSec: number;
  currentProgressRatio: number;
  networkOnline: boolean;
  networkSaveData?: boolean;
  networkEffectiveType?: string;
  adaptiveTier?: 0 | 1 | 2;
}): NextTrackPrefetchDecision {
  if (!params.hasNextTrack) {
    return { shouldPrefetch: false, reason: 'no_next_track' };
  }
  if (params.nextTrackAlreadyCached) {
    return { shouldPrefetch: false, reason: 'already_cached' };
  }
  if (!params.networkOnline) {
    return { shouldPrefetch: false, reason: 'offline' };
  }
  if (params.networkSaveData) {
    return { shouldPrefetch: false, reason: 'save_data_enabled' };
  }
  const eff = (params.networkEffectiveType || '').toLowerCase();
  if (eff === 'slow-2g' || eff === '2g') {
    return { shouldPrefetch: false, reason: 'slow_network' };
  }
  if (params.currentTrackIsBuffering) {
    return { shouldPrefetch: false, reason: 'current_track_buffering' };
  }
  if (!params.currentTrackIsPlaying) {
    return { shouldPrefetch: false, reason: 'not_playing' };
  }
  if ((params.adaptiveTier ?? 0) >= 2 && !params.currentTrackCachedOrComplete) {
    return { shouldPrefetch: false, reason: 'host_distressed_tier2' };
  }
  const currentSafe =
    params.currentTrackCachedOrComplete ||
    params.currentBufferAheadSec >= 25 ||
    params.currentProgressRatio >= 0.72;
  if (!currentSafe) {
    return { shouldPrefetch: false, reason: 'waiting_for_current_buffer' };
  }
  return { shouldPrefetch: true, reason: 'ready' };
}

export interface MediaNotificationSnapshot {
  trackId: string;
  title: string;
  artist: string;
  album: string;
  artworkUrl: string;
  artworkState: 'placeholder' | 'loaded';
  isPlaying: boolean;
  isBuffering: boolean;
  positionSec: number;
  durationSec: number;
  playbackRate: number;
  updatedAtMs: number;
}

/**
 * Atomic track-change & progress-state builder for MediaSession / Notification controls.
 * Guarantees:
 * - On track change, artwork immediately swaps to either the new track's loaded art or a placeholder
 *   (NEVER retains previous track's artwork).
 * - Effective playback speed is 0 whenever paused OR buffering so the system seekbar never drifts ahead.
 * - Position is always clamped to [0, duration].
 */
export function buildAtomicMediaNotificationState(
  prev: MediaNotificationSnapshot | null,
  next: {
    trackId: string;
    title: string;
    artist: string;
    album: string;
    artworkUrl: string;
    artworkReady: boolean;
    placeholderArtworkUrl: string;
    isPlaying: boolean;
    isBuffering: boolean;
    positionSec: number;
    durationSec: number;
    playbackRate: number;
    nowMs?: number;
  }
): {
  snapshot: MediaNotificationSnapshot;
  effectiveMediaSessionSpeed: number;
  trackChanged: boolean;
  artworkClearedStale: boolean;
} {
  const trackChanged = !prev || prev.trackId !== next.trackId;
  const safeDuration =
    Number.isFinite(next.durationSec) && next.durationSec > 0 ? next.durationSec : 0;
  const rawPos = Number.isFinite(next.positionSec) && next.positionSec > 0 ? next.positionSec : 0;
  const clampedPos = safeDuration > 0 ? Math.min(rawPos, safeDuration) : rawPos;
  const safeRate =
    Number.isFinite(next.playbackRate) && next.playbackRate > 0 ? next.playbackRate : 1;

  // Never keep previous song's art when track changes and new art isn't ready yet!
  const useLoadedArt = Boolean(next.artworkReady && next.artworkUrl);
  const resolvedArtworkUrl = useLoadedArt
    ? next.artworkUrl
    : next.placeholderArtworkUrl;
  const artworkClearedStale = trackChanged && !useLoadedArt;

  const effectiveMediaSessionSpeed =
    next.isPlaying && !next.isBuffering ? safeRate : 0;

  return {
    snapshot: {
      trackId: next.trackId,
      title: next.title || 'SkyTunes',
      artist: next.artist || 'Unknown Artist',
      album: next.album || '',
      artworkUrl: resolvedArtworkUrl,
      artworkState: useLoadedArt ? 'loaded' : 'placeholder',
      isPlaying: next.isPlaying,
      isBuffering: next.isBuffering,
      positionSec: clampedPos,
      durationSec: safeDuration,
      playbackRate: safeRate,
      updatedAtMs: next.nowMs ?? Date.now(),
    },
    effectiveMediaSessionSpeed,
    trackChanged,
    artworkClearedStale,
  };
}
