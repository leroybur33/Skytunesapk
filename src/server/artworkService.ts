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
}

const memoryCache = new Map<string, ResolvedArtworkRecord>();
const inFlightLookups = new Map<string, Promise<ResolvedArtworkRecord>>();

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

  let title = (input.title || '').trim();
  let artist = (input.artist || '').trim();
  let album = (input.album || '').trim();
  let tagSource: ResolvedArtworkRecord['tagSource'] = input.title ? 'metadata' : 'filename';
  let parsedTags: ParsedTrackTags | null = null;

  // Probe MP3 ID3 tags if raw buffer or stream resolver is supplied
  let audioBytes = input.audioBuffer || null;
  if (!audioBytes && input.streamUrl && input.localAudioResolver) {
    audioBytes = await input.localAudioResolver(input.streamUrl).catch(() => null);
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
  } else if (input.fileName && (!title || !cleanLyricsArtistName(artist))) {
    const fileParsed = parseMp3Id3Tags(new Uint8Array(0), input.fileName);
    tagSource = 'filename';
    if (!title) title = fileParsed.title;
    if (!cleanLyricsArtistName(artist)) artist = fileParsed.artist;
  }

  const keyInfo = normalizeArtworkKey(artist, title, input.fileName);
  const { hashHex, cacheKey, cleanArtist, cleanTitle } = keyInfo;

  // 1. Check in-memory cache
  const memHit = memoryCache.get(hashHex);
  if (memHit) {
    const imgPath = path.join(ARTWORK_CACHE_DIR, memHit.imageFile);
    if (fs.existsSync(imgPath)) {
      return { ...memHit, cached: true };
    }
    memoryCache.delete(hashHex);
  }

  // 2. Check disk cache
  const diskHit = await readDiskCacheRecord(hashHex);
  if (diskHit) {
    memoryCache.set(hashHex, diskHit);
    return { ...diskHit, cached: true };
  }

  // 3. Coalesce concurrent requests for identical artist+title
  const pending = inFlightLookups.get(hashHex);
  if (pending) {
    return pending;
  }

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
      } else {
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
    memoryCache.set(hashHex, record);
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
