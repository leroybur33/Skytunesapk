import type { StreamCacheStats, Track } from '../types/skytunes';
import { loadJsonStorage, saveJsonStorage } from './persistentStorage';

export const STREAM_CACHE_NAME = 'skytunes-stream-cache-v1';
export const STREAM_CACHE_INDEX_KEY = 'skytunes.streamCacheIndex.v1';
export const MIN_STREAM_CACHE_MB = 50;
export const MAX_STREAM_CACHE_MB = 500;
export const MAX_STREAM_CACHE_BYTES = MAX_STREAM_CACHE_MB * 1024 * 1024;
export const STREAM_CACHE_UPDATED_EVENT = 'skytunes-stream-cache-updated';

export interface StreamCacheEntry {
  trackId: string;
  cacheKey: string;
  title: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
  lastAccessedAt: number;
  cachedAt: number;
}

export interface StreamCacheEvictionResult {
  accepted: boolean;
  entriesToEvict: StreamCacheEntry[];
  nextEntries: StreamCacheEntry[];
  totalBytes: number;
}

export function clampStreamCacheLimitMb(limitMb: number): number {
  if (!Number.isFinite(limitMb)) return MAX_STREAM_CACHE_MB;
  return Math.max(MIN_STREAM_CACHE_MB, Math.min(MAX_STREAM_CACHE_MB, Math.round(limitMb)));
}

export function getStreamCacheLimitBytes(limitMb: number): number {
  return clampStreamCacheLimitMb(limitMb) * 1024 * 1024;
}

export function formatCacheSizeMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb < 1) return `${mb.toFixed(2)} MB`;
  if (mb < 100) return `${mb.toFixed(1)} MB`;
  return `${Math.round(mb)} MB`;
}

export function buildStreamCacheKey(trackId: string): string {
  return `https://skytunes.local/stream-cache/${encodeURIComponent(trackId)}`;
}

export function summarizeStreamCacheEntries(entries: StreamCacheEntry[]): StreamCacheStats {
  let totalBytes = 0;
  const cachedTrackIds: string[] = [];
  for (const entry of entries) {
    if (entry && entry.trackId && Number.isFinite(entry.byteSize) && entry.byteSize > 0) {
      totalBytes += entry.byteSize;
      cachedTrackIds.push(entry.trackId);
    }
  }
  return {
    totalBytes,
    trackCount: cachedTrackIds.length,
    cachedTrackIds,
  };
}

export function touchStreamCacheEntry(
  entries: StreamCacheEntry[],
  trackId: string,
  now = Date.now()
): StreamCacheEntry[] {
  return entries.map((entry) =>
    entry.trackId === trackId ? { ...entry, lastAccessedAt: now } : entry
  );
}

/**
 * Computes an LRU eviction plan enforcing totalBytes <= maxBytes (capped at 500 MB).
 * Oldest-accessed tracks are evicted first until the incoming entry fits cleanly.
 */
export function computeStreamCacheEvictions(
  entries: StreamCacheEntry[],
  incoming: StreamCacheEntry,
  maxBytes: number = MAX_STREAM_CACHE_BYTES
): StreamCacheEvictionResult {
  const effectiveLimit = Math.max(0, Math.min(MAX_STREAM_CACHE_BYTES, maxBytes));
  const currentTotal = entries.reduce((sum, e) => sum + (Number.isFinite(e.byteSize) ? e.byteSize : 0), 0);

  if (
    !incoming.trackId ||
    !Number.isFinite(incoming.byteSize) ||
    incoming.byteSize <= 0 ||
    incoming.byteSize > effectiveLimit
  ) {
    return {
      accepted: false,
      entriesToEvict: [],
      nextEntries: entries,
      totalBytes: currentTotal,
    };
  }

  const replaced = entries.filter((e) => e.trackId === incoming.trackId);
  const remaining = entries
    .filter((e) => e.trackId !== incoming.trackId)
    .sort((a, b) => a.lastAccessedAt - b.lastAccessedAt);

  let remainingBytes = remaining.reduce((sum, e) => sum + e.byteSize, 0);
  const entriesToEvict: StreamCacheEntry[] = [...replaced];

  while (remaining.length > 0 && remainingBytes + incoming.byteSize > effectiveLimit) {
    const oldest = remaining.shift();
    if (!oldest) break;
    remainingBytes -= oldest.byteSize;
    entriesToEvict.push(oldest);
  }

  if (remainingBytes + incoming.byteSize > effectiveLimit) {
    return {
      accepted: false,
      entriesToEvict: [],
      nextEntries: entries,
      totalBytes: currentTotal,
    };
  }

  const nextEntries = [...remaining, incoming];
  return {
    accepted: true,
    entriesToEvict,
    nextEntries,
    totalBytes: remainingBytes + incoming.byteSize,
  };
}

export function enforceStreamCacheBudget(
  entries: StreamCacheEntry[],
  maxBytes: number = MAX_STREAM_CACHE_BYTES
): { kept: StreamCacheEntry[]; evicted: StreamCacheEntry[]; totalBytes: number } {
  const effectiveLimit = Math.max(0, Math.min(MAX_STREAM_CACHE_BYTES, maxBytes));
  const sortedNewestFirst = [...entries].sort((a, b) => b.lastAccessedAt - a.lastAccessedAt);
  const kept: StreamCacheEntry[] = [];
  const evicted: StreamCacheEntry[] = [];
  let running = 0;

  for (const entry of sortedNewestFirst) {
    if (entry.byteSize > 0 && running + entry.byteSize <= effectiveLimit) {
      kept.push(entry);
      running += entry.byteSize;
    } else {
      evicted.push(entry);
    }
  }

  return { kept, evicted, totalBytes: running };
}

// --- Runtime Browser CacheStorage + Native Android Bridge Integration ---

const inFlightTrackCaching = new Map<string, Promise<boolean>>();
const objectUrlPool = new Map<string, string>();
const MAX_ACTIVE_OBJECT_URLS = 8;

function notifyStreamCacheListeners(stats: StreamCacheStats): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(new CustomEvent<StreamCacheStats>(STREAM_CACHE_UPDATED_EVENT, { detail: stats }));
    } catch {
      // ignore
    }
  }
}

export function readStreamCacheIndex(): StreamCacheEntry[] {
  if (typeof window === 'undefined') return [];
  const list = loadJsonStorage<StreamCacheEntry[]>(STREAM_CACHE_INDEX_KEY, []);
  return Array.isArray(list)
    ? list.filter(
        (e) =>
          e &&
          typeof e.trackId === 'string' &&
          typeof e.cacheKey === 'string' &&
          Number.isFinite(e.byteSize) &&
          e.byteSize > 0
      )
    : [];
}

function writeStreamCacheIndex(entries: StreamCacheEntry[]): StreamCacheStats {
  saveJsonStorage<StreamCacheEntry[]>(STREAM_CACHE_INDEX_KEY, entries);
  const stats = summarizeStreamCacheEntries(entries);
  notifyStreamCacheListeners(stats);
  return stats;
}

function hasNativeDiskCacheBridge(): boolean {
  try {
    return Boolean(window.SkytunesAndroidBridge?.getNativeStreamCacheStats);
  } catch {
    return false;
  }
}

export function getStreamCacheStats(): StreamCacheStats {
  if (typeof window !== 'undefined' && hasNativeDiskCacheBridge()) {
    try {
      const raw = window.SkytunesAndroidBridge?.getNativeStreamCacheStats?.();
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<StreamCacheStats>;
        return {
          totalBytes: Number(parsed.totalBytes || 0),
          trackCount: Number(parsed.trackCount || 0),
          cachedTrackIds: Array.isArray(parsed.cachedTrackIds) ? parsed.cachedTrackIds : [],
        };
      }
    } catch {
      // fallback to local index
    }
  }
  return summarizeStreamCacheEntries(readStreamCacheIndex());
}

export function syncNativeStreamCacheConfig(enabled: boolean, limitMb: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.SkytunesAndroidBridge?.setNativeStreamCacheConfig?.(
      Boolean(enabled),
      clampStreamCacheLimitMb(limitMb)
    );
  } catch {
    // ignore
  }
}

export async function trimStreamCacheToLimit(limitMb: number): Promise<StreamCacheStats> {
  const maxBytes = getStreamCacheLimitBytes(limitMb);
  if (typeof window !== 'undefined' && hasNativeDiskCacheBridge()) {
    syncNativeStreamCacheConfig(true, limitMb);
    const stats = getStreamCacheStats();
    notifyStreamCacheListeners(stats);
    return stats;
  }

  const current = readStreamCacheIndex();
  const { kept, evicted } = enforceStreamCacheBudget(current, maxBytes);
  if (evicted.length > 0 && typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(STREAM_CACHE_NAME);
      await Promise.all(evicted.map((e) => cache.delete(e.cacheKey).catch(() => false)));
    } catch {
      // ignore
    }
  }
  return writeStreamCacheIndex(kept);
}

export async function getCachedTrackBlob(
  trackId: string
): Promise<{ blob: Blob; mimeType: string } | null> {
  if (typeof window === 'undefined' || typeof caches === 'undefined') return null;
  const index = readStreamCacheIndex();
  const entry = index.find((e) => e.trackId === trackId);
  if (!entry) return null;

  try {
    const cache = await caches.open(STREAM_CACHE_NAME);
    const matched = await cache.match(entry.cacheKey);
    if (!matched) {
      writeStreamCacheIndex(index.filter((e) => e.trackId !== trackId));
      return null;
    }
    const blob = await matched.blob();
    if (!blob || blob.size === 0) {
      await cache.delete(entry.cacheKey).catch(() => false);
      writeStreamCacheIndex(index.filter((e) => e.trackId !== trackId));
      return null;
    }
    writeStreamCacheIndex(touchStreamCacheEntry(index, trackId));
    return {
      blob,
      mimeType: blob.type || entry.mimeType || 'audio/mpeg',
    };
  } catch {
    return null;
  }
}

export async function getCachedAudioObjectUrl(trackId: string): Promise<string | null> {
  const existingUrl = objectUrlPool.get(trackId);
  if (existingUrl) {
    // Refresh pool LRU position
    objectUrlPool.delete(trackId);
    objectUrlPool.set(trackId, existingUrl);
    const idx = readStreamCacheIndex();
    if (idx.some((e) => e.trackId === trackId)) {
      writeStreamCacheIndex(touchStreamCacheEntry(idx, trackId));
      return existingUrl;
    }
  }

  const cached = await getCachedTrackBlob(trackId);
  if (!cached) return null;

  const objUrl = URL.createObjectURL(cached.blob);
  objectUrlPool.set(trackId, objUrl);
  while (objectUrlPool.size > MAX_ACTIVE_OBJECT_URLS) {
    const oldestKey = objectUrlPool.keys().next().value;
    if (!oldestKey) break;
    const oldUrl = objectUrlPool.get(oldestKey);
    objectUrlPool.delete(oldestKey);
    if (oldUrl) {
      try {
        URL.revokeObjectURL(oldUrl);
      } catch {
        // ignore
      }
    }
  }
  return objUrl;
}

export async function cacheAudioTrackInBackground(
  track: Track,
  streamUrl: string,
  limitMb: number
): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    typeof caches === 'undefined' ||
    hasNativeDiskCacheBridge() ||
    !streamUrl ||
    streamUrl.startsWith('blob:') ||
    track.sourceType === 'local-folder'
  ) {
    return false;
  }

  const maxBytes = getStreamCacheLimitBytes(limitMb);
  const existingIndex = readStreamCacheIndex();
  const alreadyCached = existingIndex.find((e) => e.trackId === track.id);
  if (alreadyCached) {
    try {
      const cache = await caches.open(STREAM_CACHE_NAME);
      const hit = await cache.match(alreadyCached.cacheKey);
      if (hit) {
        writeStreamCacheIndex(touchStreamCacheEntry(existingIndex, track.id));
        return true;
      }
    } catch {
      // fall through and re-cache
    }
  }

  const existingPromise = inFlightTrackCaching.get(track.id);
  if (existingPromise) {
    return existingPromise;
  }

  const task = (async () => {
    try {
      const res = await fetch(streamUrl, { mode: 'cors', credentials: 'same-origin' });
      if (!res.ok || res.status === 206) {
        return false;
      }
      const cType = (res.headers.get('content-type') || '').toLowerCase();
      if (cType.includes('text/html') || cType.includes('application/json')) {
        return false;
      }
      const blob = await res.blob();
      if (!blob || blob.size <= 0 || blob.size > maxBytes) {
        return false;
      }

      const mimeType =
        (blob.type && blob.type.startsWith('audio/') ? blob.type : '') ||
        track.mimeType ||
        'audio/mpeg';
      const now = Date.now();
      const cacheKey = buildStreamCacheKey(track.id);
      const incoming: StreamCacheEntry = {
        trackId: track.id,
        cacheKey,
        title: track.title,
        fileName: track.fileName,
        mimeType,
        byteSize: blob.size,
        lastAccessedAt: now,
        cachedAt: now,
      };

      const latestIndex = readStreamCacheIndex();
      const plan = computeStreamCacheEvictions(latestIndex, incoming, maxBytes);
      if (!plan.accepted) {
        return false;
      }

      const cache = await caches.open(STREAM_CACHE_NAME);
      await cache.put(
        cacheKey,
        new Response(blob, {
          status: 200,
          headers: {
            'Content-Type': mimeType,
            'Content-Length': String(blob.size),
          },
        })
      );

      for (const evicted of plan.entriesToEvict) {
        await cache.delete(evicted.cacheKey).catch(() => false);
        const oldUrl = objectUrlPool.get(evicted.trackId);
        if (oldUrl) {
          objectUrlPool.delete(evicted.trackId);
          try {
            URL.revokeObjectURL(oldUrl);
          } catch {
            // ignore
          }
        }
      }

      writeStreamCacheIndex(plan.nextEntries);
      return true;
    } catch {
      return false;
    } finally {
      inFlightTrackCaching.delete(track.id);
    }
  })();

  inFlightTrackCaching.set(track.id, task);
  return task;
}

export async function clearStreamCache(): Promise<StreamCacheStats> {
  if (typeof window !== 'undefined' && hasNativeDiskCacheBridge()) {
    try {
      window.SkytunesAndroidBridge?.clearNativeStreamCache?.();
    } catch {
      // ignore
    }
    const empty: StreamCacheStats = { totalBytes: 0, trackCount: 0, cachedTrackIds: [] };
    notifyStreamCacheListeners(empty);
    return empty;
  }

  for (const [, oldUrl] of objectUrlPool.entries()) {
    try {
      URL.revokeObjectURL(oldUrl);
    } catch {
      // ignore
    }
  }
  objectUrlPool.clear();

  if (typeof caches !== 'undefined') {
    try {
      await caches.delete(STREAM_CACHE_NAME);
    } catch {
      // ignore
    }
  }

  return writeStreamCacheIndex([]);
}
