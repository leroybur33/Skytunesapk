import type { Track, TrackAudioSpecs } from '../types/skytunes';

export interface CachedTrackMetadata {
  id: string;
  durationSec?: number;
  artworkUrl?: string;
  audioSpecs?: TrackAudioSpecs;
  updatedAtMs: number;
}

interface PersistedMetadataIndex {
  version: 1;
  entries: CachedTrackMetadata[];
}

const METADATA_CACHE_STORAGE_KEY = 'skytunes.metadataCache.v1';
export const MAX_METADATA_CACHE_ENTRIES = 400;
export const MAX_METADATA_CACHE_BYTES = 180 * 1024; // ~180 KB JSON cap for metadata/art index

export class BoundedLruCache<K, V> {
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private readonly getSizeBytes: (val: V) => number;
  private readonly map = new Map<K, { value: V; bytes: number }>();
  private currentBytes = 0;

  constructor(options: {
    maxEntries: number;
    maxBytes?: number;
    getSizeBytes?: (val: V) => number;
  }) {
    this.maxEntries = Math.max(1, options.maxEntries);
    this.maxBytes = options.maxBytes ?? Number.POSITIVE_INFINITY;
    this.getSizeBytes = options.getSizeBytes ?? (() => 1);
  }

  get size(): number {
    return this.map.size;
  }

  get bytesUsed(): number {
    return this.currentBytes;
  }

  get(key: K): V | undefined {
    const existing = this.map.get(key);
    if (!existing) return undefined;
    // Refresh recency
    this.map.delete(key);
    this.map.set(key, existing);
    return existing.value;
  }

  set(key: K, value: V): void {
    const entryBytes = Math.max(1, this.getSizeBytes(value));
    if (entryBytes > this.maxBytes) {
      return;
    }
    const prev = this.map.get(key);
    if (prev) {
      this.currentBytes -= prev.bytes;
      this.map.delete(key);
    }
    this.map.set(key, { value, bytes: entryBytes });
    this.currentBytes += entryBytes;
    this.evictIfNeeded();
  }

  delete(key: K): void {
    const prev = this.map.get(key);
    if (prev) {
      this.currentBytes -= prev.bytes;
      this.map.delete(key);
    }
  }

  clear(): void {
    this.map.clear();
    this.currentBytes = 0;
  }

  values(): V[] {
    return Array.from(this.map.values(), (entry) => entry.value);
  }

  private evictIfNeeded(): void {
    while (this.map.size > this.maxEntries || this.currentBytes > this.maxBytes) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.map.get(oldestKey);
      if (oldest) {
        this.currentBytes -= oldest.bytes;
      }
      this.map.delete(oldestKey);
    }
  }
}

export function trimMetadataEntriesToLimits(
  entries: CachedTrackMetadata[],
  maxEntries = MAX_METADATA_CACHE_ENTRIES,
  maxBytes = MAX_METADATA_CACHE_BYTES
): CachedTrackMetadata[] {
  const deduped = new Map<string, CachedTrackMetadata>();
  const sorted = [...entries].sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
  for (const item of sorted) {
    if (!item?.id || deduped.has(item.id)) continue;
    deduped.set(item.id, item);
    if (deduped.size >= maxEntries) break;
  }
  const kept = Array.from(deduped.values());
  while (kept.length > 0 && JSON.stringify(kept).length > maxBytes) {
    kept.pop();
  }
  return kept;
}

export function loadMetadataCache(): Map<string, CachedTrackMetadata> {
  const result = new Map<string, CachedTrackMetadata>();
  if (typeof localStorage === 'undefined') return result;
  try {
    const raw = localStorage.getItem(METADATA_CACHE_STORAGE_KEY);
    if (!raw) return result;
    const parsed = JSON.parse(raw) as Partial<PersistedMetadataIndex>;
    if (!Array.isArray(parsed.entries)) return result;
    for (const item of parsed.entries) {
      if (item && typeof item.id === 'string') {
        result.set(item.id, item);
      }
    }
  } catch {
    // ignore corrupt cache
  }
  return result;
}

let saveCacheTimer: ReturnType<typeof setTimeout> | null = null;

export function scheduleSaveMetadataCache(cache: Map<string, CachedTrackMetadata>): void {
  if (typeof localStorage === 'undefined') return;
  if (saveCacheTimer) clearTimeout(saveCacheTimer);
  saveCacheTimer = setTimeout(() => {
    saveCacheTimer = null;
    try {
      const bounded = trimMetadataEntriesToLimits(Array.from(cache.values()));
      const payload: PersistedMetadataIndex = { version: 1, entries: bounded };
      localStorage.setItem(METADATA_CACHE_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignore storage quota overflow
    }
  }, 600);
}

export function hydrateTracksFromMetadataCache(
  tracks: Track[],
  cache: Map<string, CachedTrackMetadata>
): Track[] {
  if (tracks.length === 0 || cache.size === 0) return tracks;
  let changed = false;
  const hydrated = tracks.map((track) => {
    const cached = cache.get(track.id);
    if (!cached) return track;
    const nextDur =
      (!track.durationSec || track.durationSec <= 0) && cached.durationSec && cached.durationSec > 0
        ? cached.durationSec
        : track.durationSec;
    const nextArt =
      !track.artworkUrl && cached.artworkUrl ? cached.artworkUrl : track.artworkUrl;
    const nextSpecs = track.audioSpecs || cached.audioSpecs;
    if (nextDur !== track.durationSec || nextArt !== track.artworkUrl || nextSpecs !== track.audioSpecs) {
      changed = true;
      return {
        ...track,
        durationSec: nextDur,
        artworkUrl: nextArt,
        audioSpecs: nextSpecs,
      };
    }
    return track;
  });
  return changed ? hydrated : tracks;
}
