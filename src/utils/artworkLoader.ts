/**
 * Bounded-concurrency, two-level (memory LRU + CacheStorage) artwork thumbnail loader.
 *
 * Designed for smooth 60fps scrolling on mid-range Android devices (e.g., Galaxy A16):
 * - Requests thumbnail dimensions matching display size (128px list rows, 256px cards, 600px player)
 * - Cancels in-flight requests when rows recycle/unmount via AbortController
 * - Prevents stale artwork flashing via per-request token & URL matching
 * - Prioritizes visible rows (LIFO) ahead of limited-window prefetch
 * - Pauses low-priority prefetch while active audio playback is buffering
 * - Tracks real cache hit/miss stats for diagnostics
 */

export type ArtworkSizeBucket = 128 | 256 | 600;

export interface ArtworkLoaderStats {
  requests: number;
  memoryHits: number;
  diskHits: number;
  networkLoads: number;
  failures: number;
  aborted: number;
  evictions: number;
  inFlight: number;
  queuedVisible: number;
  queuedPrefetch: number;
  memoryEntries: number;
  hitRatePct: number;
}

export interface ArtworkLoadResult {
  objectUrl: string;
  source: 'memory' | 'disk' | 'network';
  requestUrl: string;
}

const ARTWORK_CACHE_STORAGE_NAME = 'skytunes-artwork-thumbs-v1';
const MAX_MEMORY_ENTRIES = 180;
const MAX_CONCURRENT_VISIBLE = 4;
const MAX_CONCURRENT_PREFETCH = 2;

/**
 * Snap display dimensions to a small set of canonical thumbnail sizes so cache hit rate stays high
 * while avoiding decoding 600x600+ full covers for 48x48 list rows.
 */
export function selectArtworkThumbSize(
  width?: number,
  height?: number
): ArtworkSizeBucket {
  const maxDim = Math.max(Number(width || 0), Number(height || 0));
  if (maxDim <= 0) return 256;
  if (maxDim <= 72) return 128; // 48px-64px rows @ ~2-2.5x DPR
  if (maxDim <= 180) return 256; // grid cards & mini-player
  return 600; // full Now Playing cover
}

/**
 * Rewrite `/api/artwork/image?...` URLs to include an explicit `size` bucket so
 * server/native engines return properly downscaled thumbnails without probing remote audio streams.
 */
export function withArtworkSizeParam(
  rawUrl: string,
  size: ArtworkSizeBucket
): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  if (
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:') ||
    !/\/api\/artwork\/image(\?|$)/i.test(trimmed)
  ) {
    return trimmed;
  }
  try {
    const isAbsolute = /^https?:\/\//i.test(trimmed);
    const parsed = new URL(trimmed, isAbsolute ? undefined : 'http://skytunes.local');
    parsed.searchParams.set('size', String(size));
    // Never probe remote Google Drive audio headers just to paint a list thumbnail
    if (size <= 256) {
      parsed.searchParams.set('thumb', '1');
    } else {
      parsed.searchParams.delete('thumb');
    }
    return isAbsolute
      ? parsed.toString()
      : `${parsed.pathname}${parsed.search}`;
  } catch {
    return trimmed;
  }
}

interface MemoryEntry {
  objectUrl: string;
  sizeBytes: number;
  lastAccessMs: number;
  refCount: number;
}

interface QueuedTask {
  url: string;
  priority: 'visible' | 'prefetch';
  signal?: AbortSignal;
  resolve: (result: ArtworkLoadResult | null) => void;
  enqueuedAt: number;
}

export interface ArtworkLoaderFetchDeps {
  fetcher?: typeof fetch;
  createObjectURL?: (blob: Blob) => string;
  revokeObjectURL?: (url: string) => void;
  openCache?: () => Promise<Cache | null>;
}

export class BoundedArtworkLoader {
  private readonly memoryLru = new Map<string, MemoryEntry>();
  private readonly inFlightByUrl = new Map<
    string,
    {
      controller: AbortController;
      waiters: Array<{
        signal?: AbortSignal;
        resolve: (res: ArtworkLoadResult | null) => void;
        onAbort?: () => void;
      }>;
      priority: 'visible' | 'prefetch';
    }
  >();
  private readonly visibleQueue: QueuedTask[] = [];
  private readonly prefetchQueue: QueuedTask[] = [];
  private activeVisibleCount = 0;
  private activePrefetchCount = 0;
  private prefetchPaused = false;
  private readonly maxMemoryEntries: number;
  private readonly maxConcurrentVisible: number;
  private readonly maxConcurrentPrefetch: number;
  private readonly deps: ArtworkLoaderFetchDeps;
  private cachePromise: Promise<Cache | null> | null = null;

  private stats = {
    requests: 0,
    memoryHits: 0,
    diskHits: 0,
    networkLoads: 0,
    failures: 0,
    aborted: 0,
    evictions: 0,
  };

  constructor(
    opts: {
      maxMemoryEntries?: number;
      maxConcurrentVisible?: number;
      maxConcurrentPrefetch?: number;
      deps?: ArtworkLoaderFetchDeps;
    } = {}
  ) {
    this.maxMemoryEntries = opts.maxMemoryEntries ?? MAX_MEMORY_ENTRIES;
    this.maxConcurrentVisible = opts.maxConcurrentVisible ?? MAX_CONCURRENT_VISIBLE;
    this.maxConcurrentPrefetch = opts.maxConcurrentPrefetch ?? MAX_CONCURRENT_PREFETCH;
    this.deps = opts.deps ?? {};
  }

  public setPrefetchPaused(paused: boolean): void {
    const next = Boolean(paused);
    if (this.prefetchPaused === next) return;
    this.prefetchPaused = next;
    if (!next) {
      this.pumpQueues();
    }
  }

  public isPrefetchPaused(): boolean {
    return this.prefetchPaused;
  }

  public getCachedMemoryUrl(url: string): string | null {
    const entry = this.memoryLru.get(url);
    if (!entry) return null;
    // Refresh LRU recency
    this.memoryLru.delete(url);
    entry.lastAccessMs = Date.now();
    this.memoryLru.set(url, entry);
    return entry.objectUrl;
  }

  public getStats(): ArtworkLoaderStats {
    const totalHits = this.stats.memoryHits + this.stats.diskHits;
    const totalMeasured = totalHits + this.stats.networkLoads;
    return {
      ...this.stats,
      inFlight: this.inFlightByUrl.size,
      queuedVisible: this.visibleQueue.length,
      queuedPrefetch: this.prefetchQueue.length,
      memoryEntries: this.memoryLru.size,
      hitRatePct:
        totalMeasured > 0 ? Math.round((totalHits / totalMeasured) * 1000) / 10 : 0,
    };
  }

  public load(
    url: string,
    opts: { priority?: 'visible' | 'prefetch'; signal?: AbortSignal } = {}
  ): Promise<ArtworkLoadResult | null> {
    const trimmed = (url || '').trim();
    if (!trimmed) return Promise.resolve(null);

    if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
      return Promise.resolve({
        objectUrl: trimmed,
        source: 'memory',
        requestUrl: trimmed,
      });
    }

    if (opts.signal?.aborted) {
      this.stats.aborted += 1;
      return Promise.resolve(null);
    }

    const priority = opts.priority ?? 'visible';
    this.stats.requests += 1;

    // Level 1: Memory LRU hit (synchronous fast path)
    const memUrl = this.getCachedMemoryUrl(trimmed);
    if (memUrl) {
      this.stats.memoryHits += 1;
      return Promise.resolve({
        objectUrl: memUrl,
        source: 'memory',
        requestUrl: trimmed,
      });
    }

    // Coalesce with an already in-flight fetch for the exact same sized URL
    const existingFlight = this.inFlightByUrl.get(trimmed);
    if (existingFlight) {
      if (priority === 'visible') {
        existingFlight.priority = 'visible';
      }
      return new Promise<ArtworkLoadResult | null>((resolve) => {
        const waiter = {
          signal: opts.signal,
          resolve,
          onAbort: undefined as (() => void) | undefined,
        };
        if (opts.signal) {
          const onAbort = () => {
            this.stats.aborted += 1;
            const idx = existingFlight.waiters.indexOf(waiter);
            if (idx >= 0) existingFlight.waiters.splice(idx, 1);
            resolve(null);
            // If ALL waiters cancelled, abort the underlying network fetch immediately!
            if (existingFlight.waiters.length === 0) {
              existingFlight.controller.abort();
            }
          };
          waiter.onAbort = onAbort;
          opts.signal.addEventListener('abort', onAbort, { once: true });
        }
        existingFlight.waiters.push(waiter);
      });
    }

    // Avoid duplicate prefetch entries for the same URL
    if (priority === 'prefetch') {
      const alreadyQueued =
        this.prefetchQueue.some((t) => t.url === trimmed) ||
        this.visibleQueue.some((t) => t.url === trimmed);
      if (alreadyQueued) {
        return Promise.resolve(null);
      }
    }

    return new Promise<ArtworkLoadResult | null>((resolve) => {
      const task: QueuedTask = {
        url: trimmed,
        priority,
        signal: opts.signal,
        resolve,
        enqueuedAt: Date.now(),
      };

      if (opts.signal) {
        const onAbort = () => {
          this.stats.aborted += 1;
          this.removeFromQueue(task);
          resolve(null);
        };
        opts.signal.addEventListener('abort', onAbort, { once: true });
      }

      if (priority === 'visible') {
        this.visibleQueue.push(task);
      } else {
        // Bound prefetch queue so fast scrolls never accumulate stale prefetch work
        if (this.prefetchQueue.length >= 12) {
          const dropped = this.prefetchQueue.shift();
          dropped?.resolve(null);
        }
        this.prefetchQueue.push(task);
      }

      this.pumpQueues();
    });
  }

  public prefetchWindow(urls: string[], size: ArtworkSizeBucket = 128): void {
    if (this.prefetchPaused || urls.length === 0) return;
    const limited = urls.slice(0, 8);
    for (const raw of limited) {
      const sized = withArtworkSizeParam(raw, size);
      if (!sized || sized.startsWith('data:') || sized.startsWith('blob:')) continue;
      if (this.memoryLru.has(sized) || this.inFlightByUrl.has(sized)) continue;
      void this.load(sized, { priority: 'prefetch' });
    }
  }

  public clearMemoryCache(): void {
    const revoke =
      this.deps.revokeObjectURL ??
      (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function'
        ? (u: string) => URL.revokeObjectURL(u)
        : undefined);
    for (const entry of this.memoryLru.values()) {
      if (revoke && entry.objectUrl.startsWith('blob:')) {
        try {
          revoke(entry.objectUrl);
        } catch {
          // ignore
        }
      }
    }
    this.memoryLru.clear();
  }

  private removeFromQueue(task: QueuedTask): void {
    const q = task.priority === 'visible' ? this.visibleQueue : this.prefetchQueue;
    const idx = q.indexOf(task);
    if (idx >= 0) q.splice(idx, 1);
  }

  private pumpQueues(): void {
    // Visible rows ALWAYS win; pick LIFO so the rows currently in viewport load first
    while (
      this.activeVisibleCount < this.maxConcurrentVisible &&
      this.visibleQueue.length > 0
    ) {
      const next = this.visibleQueue.pop();
      if (!next) break;
      if (next.signal?.aborted) {
        next.resolve(null);
        continue;
      }
      // Check memory cache again in case a sibling populated it while queued
      const memHit = this.getCachedMemoryUrl(next.url);
      if (memHit) {
        this.stats.memoryHits += 1;
        next.resolve({
          objectUrl: memHit,
          source: 'memory',
          requestUrl: next.url,
        });
        continue;
      }
      this.startTask(next);
    }

    // Only run background prefetch when not paused and visible slots aren't saturated
    if (this.prefetchPaused) return;
    while (
      this.activePrefetchCount < this.maxConcurrentPrefetch &&
      this.activeVisibleCount < this.maxConcurrentVisible &&
      this.visibleQueue.length === 0 &&
      this.prefetchQueue.length > 0
    ) {
      const next = this.prefetchQueue.shift();
      if (!next) break;
      if (next.signal?.aborted) {
        next.resolve(null);
        continue;
      }
      if (this.memoryLru.has(next.url) || this.inFlightByUrl.has(next.url)) {
        next.resolve(null);
        continue;
      }
      this.startTask(next);
    }
  }

  private startTask(task: QueuedTask): void {
    const controller = new AbortController();
    const isVisible = task.priority === 'visible';
    if (isVisible) this.activeVisibleCount += 1;
    else this.activePrefetchCount += 1;

    const flight = {
      controller,
      priority: task.priority,
      waiters: [
        {
          signal: task.signal,
          resolve: task.resolve,
          onAbort: undefined as (() => void) | undefined,
        },
      ],
    };

    if (task.signal) {
      const onAbort = () => {
        this.stats.aborted += 1;
        const idx = flight.waiters.findIndex((w) => w.resolve === task.resolve);
        if (idx >= 0) flight.waiters.splice(idx, 1);
        task.resolve(null);
        if (flight.waiters.length === 0) {
          controller.abort();
        }
      };
      flight.waiters[0].onAbort = onAbort;
      task.signal.addEventListener('abort', onAbort, { once: true });
    }

    this.inFlightByUrl.set(task.url, flight);

    void this.executeFetch(task.url, controller.signal)
      .then((result) => {
        for (const w of flight.waiters) {
          if (w.signal && w.onAbort) {
            w.signal.removeEventListener('abort', w.onAbort);
          }
          w.resolve(result);
        }
      })
      .finally(() => {
        this.inFlightByUrl.delete(task.url);
        if (isVisible) this.activeVisibleCount = Math.max(0, this.activeVisibleCount - 1);
        else this.activePrefetchCount = Math.max(0, this.activePrefetchCount - 1);
        this.pumpQueues();
      });
  }

  private async openDiskCache(): Promise<Cache | null> {
    if (this.deps.openCache) {
      return this.deps.openCache().catch(() => null);
    }
    if (typeof caches === 'undefined') return null;
    if (!this.cachePromise) {
      this.cachePromise = caches.open(ARTWORK_CACHE_STORAGE_NAME).catch(() => null);
    }
    return this.cachePromise;
  }

  private putMemoryLru(url: string, objectUrl: string, sizeBytes: number): void {
    const existing = this.memoryLru.get(url);
    if (existing) {
      this.memoryLru.delete(url);
      existing.lastAccessMs = Date.now();
      this.memoryLru.set(url, existing);
      return;
    }

    this.memoryLru.set(url, {
      objectUrl,
      sizeBytes,
      lastAccessMs: Date.now(),
      refCount: 1,
    });

    while (this.memoryLru.size > this.maxMemoryEntries) {
      const oldestKey = this.memoryLru.keys().next().value;
      if (!oldestKey) break;
      const evicted = this.memoryLru.get(oldestKey);
      this.memoryLru.delete(oldestKey);
      this.stats.evictions += 1;
      if (evicted && evicted.objectUrl.startsWith('blob:')) {
        const revoke =
          this.deps.revokeObjectURL ??
          (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function'
            ? (u: string) => URL.revokeObjectURL(u)
            : undefined);
        // Delay blob revocation slightly so an img currently mid-decode doesn't break
        if (revoke) {
          setTimeout(() => {
            try {
              revoke(evicted.objectUrl);
            } catch {
              // ignore
            }
          }, 5000);
        }
      }
    }
  }

  private async executeFetch(
    url: string,
    signal: AbortSignal
  ): Promise<ArtworkLoadResult | null> {
    const createUrl =
      this.deps.createObjectURL ??
      (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        ? (b: Blob) => URL.createObjectURL(b)
        : null);

    try {
      // Level 2: Disk CacheStorage check
      const diskCache = await this.openDiskCache();
      if (diskCache) {
        const cachedResp = await diskCache.match(url).catch(() => undefined);
        if (signal.aborted) return null;
        if (cachedResp && cachedResp.ok) {
          const blob = await cachedResp.blob();
          if (signal.aborted) return null;
          if (blob.size > 0 && createUrl) {
            const objUrl = createUrl(blob);
            this.putMemoryLru(url, objUrl, blob.size);
            this.stats.diskHits += 1;
            return { objectUrl: objUrl, source: 'disk', requestUrl: url };
          }
        }
      }

      // Level 3: Network fetch (bounded concurrency)
      const fetchFn = this.deps.fetcher ?? fetch;
      const resp = await fetchFn(url, {
        signal,
        credentials: 'same-origin',
      });
      if (signal.aborted) return null;
      if (!resp || !resp.ok) {
        this.stats.failures += 1;
        return null;
      }

      const clonedForCache = diskCache ? resp.clone() : null;
      const blob = await resp.blob();
      if (signal.aborted) return null;
      if (blob.size === 0) {
        this.stats.failures += 1;
        return null;
      }

      // Persist thumbnail to CacheStorage asynchronously (never blocks render)
      if (diskCache && clonedForCache) {
        void diskCache.put(url, clonedForCache).catch(() => {});
      }

      const objUrl = createUrl ? createUrl(blob) : url;
      this.putMemoryLru(url, objUrl, blob.size);
      if (resp.headers?.get('x-skytunes-artwork-cached') === '1') {
        this.stats.diskHits += 1;
        return { objectUrl: objUrl, source: 'disk', requestUrl: url };
      }
      this.stats.networkLoads += 1;
      return { objectUrl: objUrl, source: 'network', requestUrl: url };
    } catch {
      if (!signal.aborted) {
        this.stats.failures += 1;
      }
      return null;
    }
  }
}

export const artworkLoader = new BoundedArtworkLoader();

// Expose read-only perf diagnostics handle for automated verification & logging
if (typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>).__skytunesArtworkStats = () =>
    artworkLoader.getStats();
}
