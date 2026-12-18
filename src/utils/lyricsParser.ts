import type { LyricsResult, SyncedLyricLine, Track } from '../types/skytunes';

const TIMESTAMP_TAG_RE = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

export function parseLrcLyrics(lrcText: string): SyncedLyricLine[] {
  if (!lrcText || typeof lrcText !== 'string') return [];
  const parsed: SyncedLyricLine[] = [];
  const rawLines = lrcText.split(/\r?\n/);

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const times: number[] = [];
    TIMESTAMP_TAG_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = TIMESTAMP_TAG_RE.exec(trimmed)) !== null) {
      const mins = Number(match[1]);
      const secs = Number(match[2]);
      const fracRaw = match[3] || '0';
      const frac =
        fracRaw.length === 3
          ? Number(fracRaw) / 1000
          : fracRaw.length === 2
            ? Number(fracRaw) / 100
            : Number(fracRaw) / 10;
      if (Number.isFinite(mins) && Number.isFinite(secs) && Number.isFinite(frac)) {
        times.push(mins * 60 + secs + frac);
      }
    }

    if (times.length === 0) continue;
    const text = trimmed.replace(TIMESTAMP_TAG_RE, '').trim();
    if (!text) continue;

    for (const timeSec of times) {
      parsed.push({ timeSec: Number(timeSec.toFixed(3)), text });
    }
  }

  parsed.sort((a, b) => a.timeSec - b.timeSec);
  return parsed;
}

export function findActiveLyricIndex(
  lines: SyncedLyricLine[],
  currentTimeSec: number
): number {
  if (!lines || lines.length === 0 || !Number.isFinite(currentTimeSec)) return -1;
  const t = currentTimeSec + 0.12;
  if (t < lines[0].timeSec) return -1;

  let lo = 0;
  let hi = lines.length - 1;
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].timeSec <= t) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

const GENERIC_ARTIST_NAMES = new Set([
  'unknown',
  'unknown artist',
  'skytunes',
  'public drive archive',
  'public drive folder',
  'google drive',
  'google drive picker',
  'google drive folder',
  'drive stream',
  'drive archive',
  'local file',
  'local folder',
  'local music folder',
  'downloads',
  'music',
  'audio',
  'songs',
  'various artists',
  'va',
]);

export interface LrcLibCandidate {
  id?: number;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string;
  syncedLyrics?: string;
}

export function cleanLyricsTrackTitle(rawTitle: string): string {
  if (!rawTitle || typeof rawTitle !== 'string') return '';
  const cleaned = rawTitle
    .replace(/\.(mp3|m4a|wav|flac|ogg|opus|aac|webm)$/gi, '')
    .replace(/_/g, ' ')
    .replace(
      /\b(?:public\s+drive\s+(?:folder|archive)|google\s+drive\s*(?:picker|folder|archive)?|drive\s+(?:stream|archive)|y2mate\.com|ytmate)\b/gi,
      ' '
    )
    .replace(
      /\s*[\[(][^\]\)]*(?:official|audio|video|lyric|lyrics|visualizer|hd|hq|4k|explicit|clean|remaster(?:ed)?|live|version|edit|mix|kbps|mp3|m4a|flac|public\s+drive|drive\s+folder)[^\]\)]*[\])]/gi,
      ''
    )
    .replace(/\s*\[[^\]]*\]/g, '')
    .replace(/^\d{1,2}\s*[.)_-]+\s+(?=\S)/, '')
    .replace(/\s*\b(?:ft\.?|feat\.?|featuring)\s+[^-|(]+$/i, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-_|]+|[\s\-_|]+$/g, '')
    .trim();

  return cleaned || rawTitle.trim();
}

export function cleanLyricsArtistName(rawArtist: string, albumOrFolder?: string): string {
  if (!rawArtist || typeof rawArtist !== 'string') return '';
  const trimmed = rawArtist
    .replace(
      /\b(?:public\s+drive\s+(?:folder|archive)|google\s+drive\s*(?:picker|folder|archive)?|drive\s+(?:stream|archive))\b/gi,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  if (GENERIC_ARTIST_NAMES.has(lower)) return '';
  if (
    albumOrFolder &&
    lower === albumOrFolder.trim().toLowerCase() &&
    /(?:folder|drive|downloads|archive|library|playlist|relay|music|songs|audio)/i.test(lower)
  ) {
    return '';
  }
  return trimmed;
}

export function splitEmbeddedArtistTitle(
  rawTitle: string,
  rawArtist: string,
  albumOrFolder?: string
): { title: string; artist: string } {
  let title = cleanLyricsTrackTitle(rawTitle);
  let artist = cleanLyricsArtistName(rawArtist, albumOrFolder);

  const dashIdx = title.indexOf(' - ');
  if (dashIdx > 0 && dashIdx < title.length - 3) {
    const left = cleanLyricsArtistName(title.slice(0, dashIdx).trim(), albumOrFolder);
    const right = cleanLyricsTrackTitle(title.slice(dashIdx + 3).trim());
    if (!artist && left && right) {
      artist = left;
      title = right;
    } else if (artist && left && left.toLowerCase() === artist.toLowerCase() && right) {
      title = right;
    }
  }

  return { title: title || rawTitle.trim(), artist };
}

function tokenizeForMatch(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length > 0 && tok !== 'the' && tok !== 'a' && tok !== 'an');
}

function normalizedPhrase(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function scoreLrcLibCandidate(
  candidate: LrcLibCandidate,
  queryTitle: string,
  queryArtist: string,
  targetDurationSec = 0
): number {
  const hasLyrics = Boolean(
    candidate.syncedLyrics?.trim() || candidate.plainLyrics?.trim() || candidate.instrumental
  );
  if (!hasLyrics) return -1;

  const qTitleNorm = normalizedPhrase(cleanLyricsTrackTitle(queryTitle));
  const cTitleNorm = normalizedPhrase(cleanLyricsTrackTitle(candidate.trackName || ''));
  if (!qTitleNorm || !cTitleNorm) return candidate.syncedLyrics ? 5 : 1;

  let score = 0;

  if (cTitleNorm === qTitleNorm) {
    score += 110;
  } else if (cTitleNorm.includes(qTitleNorm) || qTitleNorm.includes(cTitleNorm)) {
    score += 55;
  }

  const qTokens = tokenizeForMatch(qTitleNorm);
  const cTokens = tokenizeForMatch(cTitleNorm);
  if (qTokens.length > 0 && cTokens.length > 0) {
    const cSet = new Set(cTokens);
    const overlap = qTokens.filter((t) => cSet.has(t)).length;
    const f1 = (2 * overlap) / (qTokens.length + cTokens.length);
    score += Math.round(f1 * 75);
  }

  if (queryArtist) {
    const qArtistNorm = normalizedPhrase(queryArtist);
    const cArtistNorm = normalizedPhrase(candidate.artistName || '');
    if (qArtistNorm && cArtistNorm) {
      if (cArtistNorm === qArtistNorm) {
        score += 40;
      } else if (cArtistNorm.includes(qArtistNorm) || qArtistNorm.includes(cArtistNorm)) {
        score += 25;
      } else {
        const qa = tokenizeForMatch(qArtistNorm);
        const ca = new Set(tokenizeForMatch(cArtistNorm));
        if (qa.length > 0 && ca.size > 0) {
          const aOverlap = qa.filter((t) => ca.has(t)).length;
          score += Math.round(((2 * aOverlap) / (qa.length + ca.size)) * 25);
        }
      }
    }
  }

  if (
    targetDurationSec > 5 &&
    typeof candidate.duration === 'number' &&
    candidate.duration > 5
  ) {
    const diff = Math.abs(candidate.duration - targetDurationSec);
    if (diff <= 3) score += 20;
    else if (diff <= 8) score += 12;
    else if (diff <= 15) score += 4;
    else if (diff > 45) score -= 10;
  }

  if (candidate.syncedLyrics?.trim()) score += 18;
  else if (candidate.plainLyrics?.trim()) score += 8;

  return score;
}

export function pickBestLrcLibMatch<T extends LrcLibCandidate>(
  candidates: T[],
  queryTitle: string,
  queryArtist: string,
  targetDurationSec = 0
): T | null {
  if (!Array.isArray(candidates) || candidates.length === 0) return null;
  let best: T | null = null;
  let bestScore = -1;

  for (const item of candidates) {
    const s = scoreLrcLibCandidate(item, queryTitle, queryArtist, targetDurationSec);
    if (s > bestScore) {
      bestScore = s;
      best = item;
    }
  }

  return best;
}

export function buildLyricsSearchFallbacks(cleanTitle: string, cleanArtist: string): string[] {
  const queries: string[] = [];
  const pushUnique = (q: string) => {
    const t = q.replace(/\s+/g, ' ').trim();
    if (t && !queries.some((existing) => existing.toLowerCase() === t.toLowerCase())) {
      queries.push(t);
    }
  };

  if (cleanArtist && cleanTitle) {
    pushUnique(`${cleanArtist} ${cleanTitle}`);
  }
  if (cleanTitle) {
    pushUnique(cleanTitle);
  }
  // Core words without parentheses/punctuation or trailing subtitles
  const core = normalizedPhrase(
    cleanTitle.replace(/\([^)]*\)/g, '').replace(/\s*[-:|/].*$/, '')
  );
  if (core && core.split(' ').length >= 1) {
    pushUnique(core);
  }
  const tokens = tokenizeForMatch(cleanTitle);
  if (tokens.length > 3) {
    pushUnique(tokens.slice(0, 4).join(' '));
  }
  return queries;
}

export interface ParsedManualLyricsQuery {
  query: string;
  trackName: string;
  artistName: string;
  artistFromInput: string;
}

export interface TrackLyricsOverride {
  title?: string;
  artist: string;
  lyricsQuery: string;
  updatedAt: string;
}

export interface CachedLyricsEntry {
  signature: string;
  result: LyricsResult;
  savedAt: string;
}

function titlesCloselyMatch(candidateText: string, cleanTrackTitle: string): boolean {
  const a = normalizedPhrase(cleanLyricsTrackTitle(candidateText));
  const b = normalizedPhrase(cleanTrackTitle);
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.includes(b) || b.includes(a)) return true;
  const aTok = tokenizeForMatch(a);
  const bTok = tokenizeForMatch(b);
  if (aTok.length === 0 || bTok.length === 0) return false;
  const bSet = new Set(bTok);
  const overlap = aTok.filter((t) => bSet.has(t)).length;
  return (2 * overlap) / (aTok.length + bTok.length) >= 0.78;
}

function extractTrailingArtistAfterTitle(trimmedQuery: string, cleanTitle: string): string {
  const targetNorm = normalizedPhrase(cleanTitle);
  if (!targetNorm) return '';

  const wordMatches = Array.from(trimmedQuery.matchAll(/\S+/g));
  if (wordMatches.length < 2) return '';

  let accumulated = '';
  for (let i = 0; i < wordMatches.length - 1; i++) {
    const wordNorm = normalizedPhrase(wordMatches[i][0]);
    if (!wordNorm) continue;
    accumulated = accumulated ? `${accumulated} ${wordNorm}` : wordNorm;
    if (accumulated === targetNorm) {
      const endOffset = (wordMatches[i].index ?? 0) + wordMatches[i][0].length;
      const rawRemainder = trimmedQuery
        .slice(endOffset)
        .replace(/^[\s\-–—:|,]+/, '')
        .replace(/^by\s+/i, '')
        .trim();
      const cleaned = cleanLyricsArtistName(rawRemainder);
      if (cleaned && !/^(?:lyrics?|official|audio|video)$/i.test(cleaned)) {
        return cleaned;
      }
      return '';
    }
    if (!targetNorm.startsWith(accumulated)) {
      break;
    }
  }
  return '';
}

export function parseManualLyricsQuery(
  inputQuery: string,
  trackTitle: string,
  trackArtist: string,
  albumOrFolder?: string
): ParsedManualLyricsQuery {
  const trimmed = (inputQuery || '').replace(/\s+/g, ' ').trim();
  const baseTitle = cleanLyricsTrackTitle(trackTitle) || trackTitle.trim();
  const existingArtist = cleanLyricsArtistName(trackArtist, albumOrFolder);

  if (!trimmed) {
    return {
      query: baseTitle,
      trackName: baseTitle,
      artistName: existingArtist,
      artistFromInput: '',
    };
  }

  // 1. Explicit dash separator: "Song - Artist" or "Artist - Song"
  const dashMatch = trimmed.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (dashMatch) {
    const left = dashMatch[1].trim();
    const right = dashMatch[2].trim();
    if (titlesCloselyMatch(left, baseTitle) && right) {
      const artist = cleanLyricsArtistName(right, albumOrFolder) || right;
      return {
        query: trimmed,
        trackName: cleanLyricsTrackTitle(left) || baseTitle,
        artistName: artist,
        artistFromInput: artist,
      };
    }
    if (titlesCloselyMatch(right, baseTitle) && left) {
      const artist = cleanLyricsArtistName(left, albumOrFolder) || left;
      return {
        query: trimmed,
        trackName: cleanLyricsTrackTitle(right) || baseTitle,
        artistName: artist,
        artistFromInput: artist,
      };
    }
    const fallbackArtist = cleanLyricsArtistName(left, albumOrFolder) || left;
    return {
      query: trimmed,
      trackName: cleanLyricsTrackTitle(right) || right,
      artistName: fallbackArtist,
      artistFromInput: fallbackArtist,
    };
  }

  // 2. Explicit "Song by Artist" pattern
  const byMatch = trimmed.match(/^(.+?)\s+by\s+(.+)$/i);
  if (byMatch) {
    const left = byMatch[1].trim();
    const right = byMatch[2].trim();
    const artist = cleanLyricsArtistName(right, albumOrFolder) || right;
    if (left && artist) {
      return {
        query: trimmed,
        trackName: cleanLyricsTrackTitle(left) || left,
        artistName: artist,
        artistFromInput: artist,
      };
    }
  }

  // 3. Artist appended directly after song title: "Blinding Lights The Weeknd"
  const appendedArtist = extractTrailingArtistAfterTitle(trimmed, baseTitle);
  if (appendedArtist) {
    return {
      query: trimmed,
      trackName: baseTitle,
      artistName: appendedArtist,
      artistFromInput: appendedArtist,
    };
  }

  return {
    query: trimmed,
    trackName: trimmed,
    artistName: existingArtist,
    artistFromInput: '',
  };
}

export function getTrackOverrideKeys(track: Pick<Track, 'id' | 'driveFileId' | 'fileName'>): string[] {
  const keys: string[] = [];
  if (track.id) keys.push(track.id);
  if (track.driveFileId) keys.push(`drive:${track.driveFileId}`);
  if (track.fileName) {
    const normFile = track.fileName.trim().toLowerCase();
    if (normFile) keys.push(`file:${normFile}`);
  }
  return keys;
}

export function findTrackOverride(
  track: Pick<Track, 'id' | 'driveFileId' | 'fileName'>,
  overrides: Record<string, TrackLyricsOverride>
): TrackLyricsOverride | null {
  for (const key of getTrackOverrideKeys(track)) {
    const hit = overrides[key];
    if (hit && (hit.artist || hit.lyricsQuery || hit.title)) {
      return hit;
    }
  }
  return null;
}

export function applyTrackOverridesToList(
  tracks: Track[],
  overrides: Record<string, TrackLyricsOverride>
): Track[] {
  if (!overrides || Object.keys(overrides).length === 0) return tracks;
  let changed = false;
  const next = tracks.map((track) => {
    const ov = findTrackOverride(track, overrides);
    if (!ov) return track;
    const nextTitle = ov.title?.trim() || track.title;
    const nextArtist = ov.artist?.trim() || track.artist;
    const nextQuery = ov.lyricsQuery?.trim() || track.lyricsQuery;
    if (
      nextTitle === track.title &&
      nextArtist === track.artist &&
      nextQuery === track.lyricsQuery
    ) {
      return track;
    }
    changed = true;
    return {
      ...track,
      title: nextTitle,
      artist: nextArtist,
      ...(nextQuery ? { lyricsQuery: nextQuery } : {}),
    };
  });
  return changed ? next : tracks;
}

export function upsertTrackOverride(
  existing: Record<string, TrackLyricsOverride>,
  track: Pick<Track, 'id' | 'driveFileId' | 'fileName'>,
  patch: TrackLyricsOverride
): Record<string, TrackLyricsOverride> {
  const next = { ...existing };
  for (const key of getTrackOverrideKeys(track)) {
    next[key] = patch;
  }
  return next;
}

export function makeLyricsCacheSignature(
  title: string,
  artist: string,
  lyricsQuery?: string
): string {
  const cleaned = splitEmbeddedArtistTitle(title, artist);
  return `${normalizedPhrase(cleaned.title)}::${normalizedPhrase(cleaned.artist)}::${normalizedPhrase(lyricsQuery || '')}`;
}

export function getCachedTrackLyrics(
  cache: Record<string, CachedLyricsEntry>,
  track: Pick<Track, 'id' | 'title' | 'artist' | 'lyricsQuery'>
): LyricsResult | null {
  const entry = cache[track.id];
  if (!entry || !entry.result?.found) return null;
  const expectedSig = makeLyricsCacheSignature(track.title, track.artist, track.lyricsQuery);
  if (entry.signature !== expectedSig) return null;
  return entry.result;
}

export function saveCachedTrackLyrics(
  cache: Record<string, CachedLyricsEntry>,
  track: Pick<Track, 'id' | 'title' | 'artist' | 'lyricsQuery'>,
  result: LyricsResult,
  maxEntries = 120
): Record<string, CachedLyricsEntry> {
  if (!result.found || !track.id) return cache;
  const next: Record<string, CachedLyricsEntry> = {
    ...cache,
    [track.id]: {
      signature: makeLyricsCacheSignature(track.title, track.artist, track.lyricsQuery),
      result,
      savedAt: new Date().toISOString(),
    },
  };
  const keys = Object.keys(next);
  if (keys.length > maxEntries) {
    keys.sort((a, b) => (next[a].savedAt < next[b].savedAt ? -1 : 1));
    for (let i = 0; i < keys.length - maxEntries; i++) {
      delete next[keys[i]];
    }
  }
  return next;
}


