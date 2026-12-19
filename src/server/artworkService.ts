import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  generateGradientArtworkSvg,
  isGenericUntaggedQuery,
  MIN_COVER_DIMENSION_PX,
  normalizeArtworkKey,
  parseMp3Id3Tags,
  pickArtworkPalette,
  readImageDimensions,
  scoreArtworkCandidate,
  upscaleItunesArtworkUrl,
  type ParsedTrackTags,
} from '../utils/artworkEngine.ts';
import { cleanLyricsArtistName } from '../utils/lyricsParser.ts';

const execFileAsync = promisify(execFile);

export const ARTWORK_CACHE_DIR = path.join(os.tmpdir(), 'skytunes-artwork-cache');
const ARTWORK_USER_AGENT = 'Skytunes/1.6.8 (https://skytunes.app)';

export interface ResolvedArtworkRecord {
  hashHex: string;
  cacheKey: string;
  title: string;
  artist: string;
  album: string;
  tagSource: 'id3v2' | 'id3v1' | 'filename' | 'metadata';
  source: 'embedded' | 'itunes' | 'musicbrainz' | 'gradient';
  width: number;
  height: number;
  mimeType: string;
  imageFile: string;
  dominantColor: string;
  updatedAtMs: number;
  cached?: boolean;
}

export interface ArtworkLookupInput {
  title?: string;
  artist?: string;
  album?: string;
  fileName?: string;
  streamUrl?: string;
  audioBuffer?: Uint8Array;
  localAudioResolver?: (streamUrl: string) => Promise<Uint8Array | null>;
  disableNetwork?: boolean;
  /** Skip expensive remote audio-stream header probes (used for list-scroll thumbnails). */
  thumbMode?: boolean;
}

export type ServerArtworkSizeBucket = 128 | 256 | 600;

export function normalizeServerArtworkSize(raw?: unknown): ServerArtworkSizeBucket {
  const n = Number(raw || 0);
  if (!Number.isFinite(n) || n <= 0) return 600;
  if (n <= 144) return 128;
  if (n <= 300) return 256;
  return 600;
}

const MAX_MEMORY_META_ENTRIES = 400;
const MAX_MEMORY_THUMB_ENTRIES = 220;
const MAX_DISK_CACHE_BYTES = 48 * 1024 * 1024; // 48 MB disk cap

const memoryCache = new Map<string, ResolvedArtworkRecord>();
const thumbBytesMemoryCache = new Map<
  string,
  { bytes: Uint8Array; mimeType: string; width: number; height: number }
>();
const inFlightLookups = new Map<string, Promise<ResolvedArtworkRecord>>();
const inFlightThumbs = new Map<
  string,
  Promise<{ bytes: Uint8Array; mimeType: string; width: number; height: number } | null>
>();

const artworkStats = {
  requests: 0,
  memoryHits: 0,
  diskHits: 0,
  misses: 0,
  thumbServed: 0,
  fullServed: 0,
  skippedRemoteAudioProbe: 0,
};

export function getServerArtworkCacheStats() {
  const totalHits = artworkStats.memoryHits + artworkStats.diskHits;
  const total = totalHits + artworkStats.misses;
  return {
    ...artworkStats,
    memoryMetaEntries: memoryCache.size,
    memoryThumbEntries: thumbBytesMemoryCache.size,
    hitRatePct: total > 0 ? Math.round((totalHits / total) * 1000) / 10 : 0,
  };
}

function putMemoryMeta(hashHex: string, record: ResolvedArtworkRecord): void {
  memoryCache.delete(hashHex);
  memoryCache.set(hashHex, record);
  while (memoryCache.size > MAX_MEMORY_META_ENTRIES) {
    const oldest = memoryCache.keys().next().value;
    if (!oldest) break;
    memoryCache.delete(oldest);
  }
}

function putThumbMemory(
  key: string,
  val: { bytes: Uint8Array; mimeType: string; width: number; height: number }
): void {
  thumbBytesMemoryCache.delete(key);
  thumbBytesMemoryCache.set(key, val);
  while (thumbBytesMemoryCache.size > MAX_MEMORY_THUMB_ENTRIES) {
    const oldest = thumbBytesMemoryCache.keys().next().value;
    if (!oldest) break;
    thumbBytesMemoryCache.delete(oldest);
  }
}

let lastDiskPruneMs = 0;
async function pruneArtworkDiskCacheIfNeeded(): Promise<void> {
  const now = Date.now();
  if (now - lastDiskPruneMs < 60_000) return;
  lastDiskPruneMs = now;
  try {
    const entries = await fsp.readdir(ARTWORK_CACHE_DIR);
    const stats: Array<{ file: string; size: number; mtimeMs: number }> = [];
    let totalBytes = 0;
    for (const file of entries) {
      const full = path.join(ARTWORK_CACHE_DIR, file);
      const st = await fsp.stat(full).catch(() => null);
      if (!st || !st.isFile()) continue;
      totalBytes += st.size;
      stats.push({ file: full, size: st.size, mtimeMs: st.mtimeMs });
    }
    if (totalBytes <= MAX_DISK_CACHE_BYTES) return;
    stats.sort((a, b) => a.mtimeMs - b.mtimeMs);
    const targetBytes = Math.floor(MAX_DISK_CACHE_BYTES * 0.8);
    for (const item of stats) {
      if (totalBytes <= targetBytes) break;
      await fsp.rm(item.file, { force: true }).catch(() => {});
      totalBytes -= item.size;
    }
  } catch {
    // ignore background eviction error
  }
}

let cacheDirReady = false;
async function ensureArtworkCacheDir(): Promise<void> {
  if (cacheDirReady) return;
  await fsp.mkdir(ARTWORK_CACHE_DIR, { recursive: true });
  cacheDirReady = true;
}

function extForMime(mime: string): string {
  const m = (mime || '').toLowerCase();
  if (m.includes('png')) return 'png';
  if (m.includes('webp')) return 'webp';
  if (m.includes('svg')) return 'svg';
  return 'jpg';
}

async function readDiskCacheRecord(hashHex: string): Promise<ResolvedArtworkRecord | null> {
  try {
    const metaPath = path.join(ARTWORK_CACHE_DIR, `${hashHex}.json`);
    const raw = await fsp.readFile(metaPath, 'utf8');
    const parsed = JSON.parse(raw) as ResolvedArtworkRecord;
    if (!parsed || !parsed.imageFile) return null;
    const imgPath = path.join(ARTWORK_CACHE_DIR, parsed.imageFile);
    const stat = await fsp.stat(imgPath);
    if (!stat.isFile() || stat.size < 32) return null;
    return { ...parsed, cached: true };
  } catch {
    return null;
  }
}

async function writeDiskCacheRecord(
  record: ResolvedArtworkRecord,
  imageBytes: Uint8Array
): Promise<void> {
  await ensureArtworkCacheDir();
  const imgPath = path.join(ARTWORK_CACHE_DIR, record.imageFile);
  const metaPath = path.join(ARTWORK_CACHE_DIR, `${record.hashHex}.json`);
  const tmpImg = `${imgPath}.${process.pid}.${Date.now()}.tmp`;
  const tmpMeta = `${metaPath}.${process.pid}.${Date.now()}.tmp`;
  await fsp.writeFile(tmpImg, imageBytes);
  await fsp.rename(tmpImg, imgPath);
  const diskMeta: ResolvedArtworkRecord = {
    hashHex: record.hashHex,
    cacheKey: record.cacheKey,
    title: record.title,
    artist: record.artist,
    album: record.album,
    tagSource: record.tagSource,
    source: record.source,
    width: record.width,
    height: record.height,
    mimeType: record.mimeType,
    imageFile: record.imageFile,
    dominantColor: record.dominantColor,
    updatedAtMs: record.updatedAtMs,
  };
  await fsp.writeFile(tmpMeta, JSON.stringify(diskMeta), 'utf8');
  await fsp.rename(tmpMeta, metaPath);
  void pruneArtworkDiskCacheIfNeeded();
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 7000
): Promise<globalThis.Response | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        'User-Agent': ARTWORK_USER_AGENT,
        ...(init.headers || {}),
      },
    });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function downloadAndValidateCoverImage(
  url: string,
  minDimension = MIN_COVER_DIMENSION_PX
): Promise<{ bytes: Uint8Array; width: number; height: number; mimeType: string } | null> {
  const resp = await fetchWithTimeout(url, { redirect: 'follow' }, 8500);
  if (!resp || !resp.ok) return null;
  const buf = new Uint8Array(await resp.arrayBuffer());
  if (buf.length < 256) return null;
  const dims = readImageDimensions(buf);
  if (!dims) return null;
  if (dims.width < minDimension || dims.height < minDimension) {
    return null;
  }
  return {
    bytes: buf,
    width: dims.width,
    height: dims.height,
    mimeType: dims.mimeType,
  };
}

async function computeDominantHexColor(
  imageBytes: Uint8Array,
  fallbackHex: string
): Promise<string> {
  const tmpId = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const tmpIn = path.join(os.tmpdir(), `skytunes-dom-${tmpId}.bin`);
  try {
    await fsp.writeFile(tmpIn, imageBytes);
    const { stdout } = await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-loglevel',
        'error',
        '-i',
        tmpIn,
        '-vf',
        'scale=1:1:flags=area',
        '-frames:v',
        '1',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        'pipe:1',
      ],
      { encoding: 'buffer', maxBuffer: 64 * 1024 }
    );
    if (stdout && stdout.length >= 3) {
      const r = stdout[0].toString(16).padStart(2, '0');
      const g = stdout[1].toString(16).padStart(2, '0');
      const b = stdout[2].toString(16).padStart(2, '0');
      return `#${r}${g}${b}`.toUpperCase();
    }
  } catch {
    // ignore ffmpeg color extraction failure
  } finally {
    await fsp.rm(tmpIn, { force: true }).catch(() => {});
  }
  return fallbackHex.toUpperCase();
}

async function renderGradientCoverBytes(
  title: string,
  artist: string
): Promise<{
  bytes: Uint8Array;
  mimeType: string;
  width: number;
  height: number;
  dominantColor: string;
}> {
  const palette = pickArtworkPalette(artist, title);
  const svg = generateGradientArtworkSvg(title, artist, MIN_COVER_DIMENSION_PX);
  const tmpId = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const tmpSvg = path.join(os.tmpdir(), `skytunes-grad-${tmpId}.svg`);
  const tmpPng = path.join(os.tmpdir(), `skytunes-grad-${tmpId}.png`);
  try {
    await fsp.writeFile(tmpSvg, svg, 'utf8');
    await execFileAsync(
      'ffmpeg',
      ['-y', '-loglevel', 'error', '-i', tmpSvg, '-frames:v', '1', tmpPng],
      { timeout: 6000 }
    );
    const pngBytes = new Uint8Array(await fsp.readFile(tmpPng));
    const dims = readImageDimensions(pngBytes);
    if (dims && dims.width >= MIN_COVER_DIMENSION_PX && dims.height >= MIN_COVER_DIMENSION_PX) {
      return {
        bytes: pngBytes,
        mimeType: 'image/png',
        width: dims.width,
        height: dims.height,
        dominantColor: palette.secondaryHex.toUpperCase(),
      };
    }
  } catch {
    // Fallback cleanly to SVG if ffmpeg rasterizer unavailable
  } finally {
    await fsp.rm(tmpSvg, { force: true }).catch(() => {});
    await fsp.rm(tmpPng, { force: true }).catch(() => {});
  }

  return {
    bytes: new TextEncoder().encode(svg),
    mimeType: 'image/svg+xml',
    width: MIN_COVER_DIMENSION_PX,
    height: MIN_COVER_DIMENSION_PX,
    dominantColor: palette.secondaryHex.toUpperCase(),
  };
}

interface ItunesSearchResult {
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  artworkUrl100?: string;
  artworkUrl60?: string;
}

async function searchItunesCoverArt(
  title: string,
  artist: string
): Promise<{ bytes: Uint8Array; width: number; height: number; mimeType: string } | null> {
  const cleanArtist = cleanLyricsArtistName(artist);
  const queries = cleanArtist ? [`${artist} ${title}`, title] : [title];

  for (const q of queries) {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(
      q
    )}&media=music&entity=song&limit=8`;
    const resp = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } }, 6500);
    if (!resp || !resp.ok) continue;
    let list: ItunesSearchResult[] = [];
    try {
      const json = (await resp.json()) as { results?: ItunesSearchResult[] };
      if (Array.isArray(json.results)) list = json.results;
    } catch {
      continue;
    }

    const scored: Array<{ score: number; artUrl: string }> = [];
    for (const item of list) {
      const rawArt = item.artworkUrl100 || item.artworkUrl60 || '';
      if (!rawArt || !item.trackName) continue;
      const score = scoreArtworkCandidate(
        item.trackName,
        item.artistName || '',
        title,
        cleanArtist
      );
      if (score >= 65) {
        scored.push({ score, artUrl: rawArt });
      }
    }
    scored.sort((a, b) => b.score - a.score);

    for (const cand of scored.slice(0, 3)) {
      const hiResUrl = upscaleItunesArtworkUrl(cand.artUrl, 600);
      const downloaded = await downloadAndValidateCoverImage(hiResUrl, MIN_COVER_DIMENSION_PX);
      if (downloaded) return downloaded;
      const ultraUrl = upscaleItunesArtworkUrl(cand.artUrl, 1000);
      if (ultraUrl !== hiResUrl) {
        const ultra = await downloadAndValidateCoverImage(ultraUrl, MIN_COVER_DIMENSION_PX);
        if (ultra) return ultra;
      }
    }
  }

  return null;
}

interface MusicBrainzRecording {
  id?: string;
  title?: string;
  score?: number;
  'artist-credit'?: Array<{ name?: string }>;
  releases?: Array<{ id?: string; title?: string; status?: string }>;
}

interface CoverArtArchiveJson {
  images?: Array<{
    front?: boolean;
    image?: string;
    thumbnails?: {
      '1200'?: string;
      large?: string;
    };
  }>;
}

async function searchMusicBrainzCoverArt(
  title: string,
  artist: string
): Promise<{ bytes: Uint8Array; width: number; height: number; mimeType: string } | null> {
  const cleanArtist = cleanLyricsArtistName(artist);
  const safeTitle = title.replace(/"/g, '').trim();
  const safeArtist = cleanArtist.replace(/"/g, '').trim();
  const lucene = safeArtist
    ? `recording:"${safeTitle}" AND artist:"${safeArtist}"`
    : `recording:"${safeTitle}"`;
  const mbUrl = `https://musicbrainz.org/ws/2/recording/?query=${encodeURIComponent(
    lucene
  )}&fmt=json&limit=5`;

  const resp = await fetchWithTimeout(mbUrl, { headers: { Accept: 'application/json' } }, 7500);
  if (!resp || !resp.ok) return null;

  let recordings: MusicBrainzRecording[] = [];
  try {
    const json = (await resp.json()) as { recordings?: MusicBrainzRecording[] };
    if (Array.isArray(json.recordings)) recordings = json.recordings;
  } catch {
    return null;
  }

  const releaseIds: string[] = [];
  const seenReleaseIds = new Set<string>();
  for (const rec of recordings) {
    const recTitle = rec.title || '';
    const recArtist =
      rec['artist-credit']?.map((a) => a.name || '').filter(Boolean).join(' ') || '';
    const matchScore = scoreArtworkCandidate(recTitle, recArtist, title, cleanArtist);
    if (matchScore < 65) continue;
    for (const rel of rec.releases || []) {
      if (rel.id && !seenReleaseIds.has(rel.id)) {
        seenReleaseIds.add(rel.id);
        releaseIds.push(rel.id);
      }
    }
  }

  for (const mbid of releaseIds.slice(0, 4)) {
    // Check Cover Art Archive release JSON first so we only download front >= 600px
    const caaResp = await fetchWithTimeout(
      `https://coverartarchive.org/release/${encodeURIComponent(mbid)}`,
      { headers: { Accept: 'application/json' }, redirect: 'follow' },
      7500
    );
    if (caaResp && caaResp.ok) {
      try {
        const caaJson = (await caaResp.json()) as CoverArtArchiveJson;
        const frontImg =
          caaJson.images?.find((img) => img.front) || caaJson.images?.[0];
        if (frontImg) {
          const urlsToTry = [frontImg.thumbnails?.['1200'], frontImg.image].filter(
            (u): u is string => Boolean(u)
          );
          for (const u of urlsToTry) {
            const dl = await downloadAndValidateCoverImage(u, MIN_COVER_DIMENSION_PX);
            if (dl) return dl;
          }
        }
      } catch {
        // continue to direct front fallback
      }
    }
    const directFront = await downloadAndValidateCoverImage(
      `https://coverartarchive.org/release/${encodeURIComponent(mbid)}/front-1200`,
      MIN_COVER_DIMENSION_PX
    );
    if (directFront) return directFront;
  }

  return null;
}

export async function resolveAndCacheArtwork(
  input: ArtworkLookupInput
): Promise<ResolvedArtworkRecord> {
  await ensureArtworkCacheDir();
  artworkStats.requests += 1;

  let title = (input.title || '').trim();
  let artist = (input.artist || '').trim();
  let album = (input.album || '').trim();
  let tagSource: ResolvedArtworkRecord['tagSource'] = input.title ? 'metadata' : 'filename';
  let parsedTags: ParsedTrackTags | null = null;

  if (input.fileName && (!title || !cleanLyricsArtistName(artist))) {
    const fileParsed = parseMp3Id3Tags(new Uint8Array(0), input.fileName);
    tagSource = 'filename';
    if (!title) title = fileParsed.title;
    if (!cleanLyricsArtistName(artist)) artist = fileParsed.artist;
  }

  // Fast-path cache check FIRST (before ANY network or 256 KB Drive stream probing!)
  if (!input.audioBuffer) {
    const initialKey = normalizeArtworkKey(artist, title, input.fileName);
    const fastMemHit = memoryCache.get(initialKey.hashHex);
    if (fastMemHit) {
      const imgPath = path.join(ARTWORK_CACHE_DIR, fastMemHit.imageFile);
      if (fs.existsSync(imgPath)) {
        artworkStats.memoryHits += 1;
        putMemoryMeta(initialKey.hashHex, fastMemHit);
        return { ...fastMemHit, cached: true };
      }
      memoryCache.delete(initialKey.hashHex);
    }
    const fastDiskHit = await readDiskCacheRecord(initialKey.hashHex);
    if (fastDiskHit) {
      artworkStats.diskHits += 1;
      putMemoryMeta(initialKey.hashHex, fastDiskHit);
      return { ...fastDiskHit, cached: true };
    }
  }

  // Only probe MP3 ID3 tags on cache miss — and NEVER fetch 256 KB from remote Drive streams for list thumbnails!
  let audioBytes = input.audioBuffer || null;
  const isRemoteDriveStream = Boolean(
    input.streamUrl &&
      (/\/api\/drive\/(auth-)?stream([/?]|$)/i.test(input.streamUrl) ||
        /^https?:\/\//i.test(input.streamUrl))
  );
  if (!audioBytes && input.streamUrl && input.localAudioResolver) {
    if (input.thumbMode && isRemoteDriveStream) {
      artworkStats.skippedRemoteAudioProbe += 1;
    } else {
      audioBytes = await input.localAudioResolver(input.streamUrl).catch(() => null);
    }
  }
  if (audioBytes && audioBytes.length > 10) {
    parsedTags = parseMp3Id3Tags(audioBytes, input.fileName);
    if (parsedTags.source === 'id3v2' || parsedTags.source === 'id3v1') {
      tagSource = parsedTags.source;
      if (parsedTags.title) title = parsedTags.title;
      if (parsedTags.artist && cleanLyricsArtistName(parsedTags.artist)) {
        artist = parsedTags.artist;
      }
      if (parsedTags.album) album = parsedTags.album;
    } else if (!title || !cleanLyricsArtistName(artist)) {
      tagSource = 'filename';
      if (!title) title = parsedTags.title;
      if (!cleanLyricsArtistName(artist)) artist = parsedTags.artist;
    }
  }

  const keyInfo = normalizeArtworkKey(artist, title, input.fileName);
  const { hashHex, cacheKey, cleanArtist, cleanTitle } = keyInfo;

  // 1. Check in-memory cache (in case ID3 tags resolved to an already-cached canonical artist+title)
  const memHit = memoryCache.get(hashHex);
  if (memHit) {
    const imgPath = path.join(ARTWORK_CACHE_DIR, memHit.imageFile);
    if (fs.existsSync(imgPath)) {
      artworkStats.memoryHits += 1;
      putMemoryMeta(hashHex, memHit);
      return { ...memHit, cached: true };
    }
    memoryCache.delete(hashHex);
  }

  // 2. Check disk cache
  const diskHit = await readDiskCacheRecord(hashHex);
  if (diskHit) {
    artworkStats.diskHits += 1;
    putMemoryMeta(hashHex, diskHit);
    return { ...diskHit, cached: true };
  }

  // 3. Coalesce concurrent requests for identical artist+title
  const pending = inFlightLookups.get(hashHex);
  if (pending) {
    return pending;
  }

  artworkStats.misses += 1;

  const job = (async (): Promise<ResolvedArtworkRecord> => {
    let chosenBytes: Uint8Array | null = null;
    let chosenSource: ResolvedArtworkRecord['source'] = 'gradient';
    let chosenMime = 'image/png';
    let chosenWidth = MIN_COVER_DIMENSION_PX;
    let chosenHeight = MIN_COVER_DIMENSION_PX;
    let dominantColor = pickArtworkPalette(cleanArtist, cleanTitle).secondaryHex.toUpperCase();

    // 4a. Check embedded APIC artwork if >= 600x600
    if (
      parsedTags?.embeddedCover &&
      parsedTags.embeddedCover.width >= MIN_COVER_DIMENSION_PX &&
      parsedTags.embeddedCover.height >= MIN_COVER_DIMENSION_PX
    ) {
      chosenBytes = parsedTags.embeddedCover.data;
      chosenSource = 'embedded';
      chosenMime = parsedTags.embeddedCover.mimeType;
      chosenWidth = parsedTags.embeddedCover.width;
      chosenHeight = parsedTags.embeddedCover.height;
      dominantColor = await computeDominantHexColor(chosenBytes, dominantColor);
    }

    // 4b. Search iTunes Search API first -> MusicBrainz / Cover Art Archive fallback
    if (
      !chosenBytes &&
      !input.disableNetwork &&
      !isGenericUntaggedQuery(cleanArtist, cleanTitle)
    ) {
      const itunesCover = await searchItunesCoverArt(cleanTitle, cleanArtist);
      if (itunesCover) {
        chosenBytes = itunesCover.bytes;
        chosenSource = 'itunes';
        chosenMime = itunesCover.mimeType;
        chosenWidth = itunesCover.width;
        chosenHeight = itunesCover.height;
        dominantColor = await computeDominantHexColor(chosenBytes, dominantColor);
      } else if (!input.thumbMode) {
        // MusicBrainz + CAA can take multiple sequential hops; skip during fast list scrolling
        const mbCover = await searchMusicBrainzCoverArt(cleanTitle, cleanArtist);
        if (mbCover) {
          chosenBytes = mbCover.bytes;
          chosenSource = 'musicbrainz';
          chosenMime = mbCover.mimeType;
          chosenWidth = mbCover.width;
          chosenHeight = mbCover.height;
          dominantColor = await computeDominantHexColor(chosenBytes, dominantColor);
        }
      }
    }

    // 4c. Deterministic 600x600+ gradient artwork with title + artist text (NEVER empty)
    if (!chosenBytes) {
      const grad = await renderGradientCoverBytes(cleanTitle, cleanArtist);
      chosenBytes = grad.bytes;
      chosenSource = 'gradient';
      chosenMime = grad.mimeType;
      chosenWidth = grad.width;
      chosenHeight = grad.height;
      dominantColor = grad.dominantColor;
    }

    const record: ResolvedArtworkRecord = {
      hashHex,
      cacheKey,
      title: cleanTitle,
      artist: cleanArtist,
      album,
      tagSource,
      source: chosenSource,
      width: chosenWidth,
      height: chosenHeight,
      mimeType: chosenMime,
      imageFile: `${hashHex}.${extForMime(chosenMime)}`,
      dominantColor,
      updatedAtMs: Date.now(),
      cached: false,
    };

    await writeDiskCacheRecord(record, chosenBytes);
    putMemoryMeta(hashHex, record);
    return record;
  })();

  inFlightLookups.set(hashHex, job);
  try {
    return await job;
  } finally {
    inFlightLookups.delete(hashHex);
  }
}

export async function readCachedArtworkBytes(
  record: ResolvedArtworkRecord
): Promise<Uint8Array | null> {
  try {
    const imgPath = path.join(ARTWORK_CACHE_DIR, record.imageFile);
    return new Uint8Array(await fsp.readFile(imgPath));
  } catch {
    return null;
  }
}

/**
 * Return artwork bytes scaled to the requested thumbnail size bucket (128px / 256px / 600px).
 * Cached in both RAM LRU and disk so list rows never transfer or decode full 600x600+ bitmaps.
 */
export async function readSizedArtworkBytes(
  record: ResolvedArtworkRecord,
  requestedSize: ServerArtworkSizeBucket = 600
): Promise<{ bytes: Uint8Array; mimeType: string; width: number; height: number } | null> {
  if (requestedSize >= 600 || record.mimeType.includes('svg')) {
    artworkStats.fullServed += 1;
    const fullBytes = await readCachedArtworkBytes(record);
    if (!fullBytes) return null;
    return {
      bytes: fullBytes,
      mimeType: record.mimeType,
      width: record.width,
      height: record.height,
    };
  }

  artworkStats.thumbServed += 1;
  const thumbKey = `${record.hashHex}_${requestedSize}`;
  const memHit = thumbBytesMemoryCache.get(thumbKey);
  if (memHit) {
    putThumbMemory(thumbKey, memHit);
    return memHit;
  }

  const thumbFile = path.join(ARTWORK_CACHE_DIR, `${thumbKey}.jpg`);
  try {
    const diskBytes = await fsp.readFile(thumbFile);
    if (diskBytes.byteLength >= 64) {
      const hit = {
        bytes: new Uint8Array(diskBytes),
        mimeType: 'image/jpeg',
        width: requestedSize,
        height: requestedSize,
      };
      putThumbMemory(thumbKey, hit);
      return hit;
    }
  } catch {
    // not generated yet
  }

  const pending = inFlightThumbs.get(thumbKey);
  if (pending) return pending;

  const resizeJob = (async () => {
    const srcPath = path.join(ARTWORK_CACHE_DIR, record.imageFile);
    const tmpOut = `${thumbFile}.${process.pid}.${Date.now()}.tmp.jpg`;
    try {
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-loglevel',
          'error',
          '-i',
          srcPath,
          '-vf',
          `scale=${requestedSize}:${requestedSize}:force_original_aspect_ratio=increase,crop=${requestedSize}:${requestedSize}`,
          '-frames:v',
          '1',
          '-q:v',
          '4',
          tmpOut,
        ],
        { timeout: 5000 }
      );
      const resized = new Uint8Array(await fsp.readFile(tmpOut));
      if (resized.byteLength >= 64) {
        await fsp.rename(tmpOut, thumbFile).catch(async () => {
          await fsp.writeFile(thumbFile, resized).catch(() => {});
          await fsp.rm(tmpOut, { force: true }).catch(() => {});
        });
        const entry = {
          bytes: resized,
          mimeType: 'image/jpeg',
          width: requestedSize,
          height: requestedSize,
        };
        putThumbMemory(thumbKey, entry);
        return entry;
      }
    } catch {
      await fsp.rm(tmpOut, { force: true }).catch(() => {});
    }

    // Fallback to original cached bytes if ffmpeg resize fails
    const fullBytes = await readCachedArtworkBytes(record);
    if (!fullBytes) return null;
    return {
      bytes: fullBytes,
      mimeType: record.mimeType,
      width: record.width,
      height: record.height,
    };
  })();

  inFlightThumbs.set(thumbKey, resizeJob);
  try {
    return await resizeJob;
  } finally {
    inFlightThumbs.delete(thumbKey);
  }
}
