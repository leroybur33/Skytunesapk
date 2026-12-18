import type { ListeningStats, PlayHistoryEntry, Playlist, Track } from '../types/skytunes';
import { pickArtworkPalette } from './artworkEngine';
import { hexToRgbTriplet } from './audioMath';

export interface AlbumSummary {
  id: string;
  name: string;
  artist: string;
  artworkUrl: string;
  trackIds: string[];
  trackCount: number;
  totalDurationSec: number;
}

export interface ArtistSummary {
  id: string;
  name: string;
  artworkUrl: string;
  trackIds: string[];
  albumCount: number;
  trackCount: number;
  totalDurationSec: number;
}

export interface GroupedSearchResults {
  songs: Track[];
  albums: AlbumSummary[];
  artists: ArtistSummary[];
  playlists: Playlist[];
}

export interface VirtualWindow {
  startIndex: number;
  endIndex: number;
  totalHeight: number;
  offsetY: number;
}

export interface ArtworkTint {
  primaryHex: string;
  secondaryHex: string;
  accentHex: string;
  rgbTriplet: string;
}

export function getTimeOfDayGreeting(hour: number): string {
  const h = ((Math.floor(hour) % 24) + 24) % 24;
  if (h >= 5 && h < 12) return 'Good morning';
  if (h >= 12 && h < 18) return 'Good afternoon';
  return 'Good evening';
}

export function buildAlbumSummaries(tracks: Track[]): AlbumSummary[] {
  const map = new Map<
    string,
    {
      name: string;
      artistCounts: Map<string, number>;
      artworkUrl: string;
      trackIds: string[];
      totalDurationSec: number;
    }
  >();

  for (const track of tracks) {
    const rawAlbum = (track.album || track.folderName || 'Singles').trim() || 'Singles';
    const key = rawAlbum.toLowerCase();
    let entry = map.get(key);
    if (!entry) {
      entry = {
        name: rawAlbum,
        artistCounts: new Map(),
        artworkUrl: track.artworkUrl || '/pwa-192x192.png',
        trackIds: [],
        totalDurationSec: 0,
      };
      map.set(key, entry);
    }
    entry.trackIds.push(track.id);
    if (track.durationSec > 0) {
      entry.totalDurationSec += track.durationSec;
    }
    const artistName = (track.artist || 'Unknown Artist').trim() || 'Unknown Artist';
    entry.artistCounts.set(artistName, (entry.artistCounts.get(artistName) || 0) + 1);
    if ((!entry.artworkUrl || entry.artworkUrl === '/pwa-192x192.png') && track.artworkUrl) {
      entry.artworkUrl = track.artworkUrl;
    }
  }

  const albums: AlbumSummary[] = [];
  for (const [key, entry] of map.entries()) {
    let primaryArtist = 'Various Artists';
    if (entry.artistCounts.size === 1) {
      primaryArtist = Array.from(entry.artistCounts.keys())[0];
    } else if (entry.artistCounts.size > 1) {
      let topArtist = 'Various Artists';
      let topCount = 0;
      for (const [artist, count] of entry.artistCounts.entries()) {
        if (count > topCount) {
          topCount = count;
          topArtist = artist;
        }
      }
      primaryArtist = topCount / entry.trackIds.length >= 0.65 ? topArtist : 'Various Artists';
    }

    albums.push({
      id: `album:${key}`,
      name: entry.name,
      artist: primaryArtist,
      artworkUrl: entry.artworkUrl,
      trackIds: entry.trackIds,
      trackCount: entry.trackIds.length,
      totalDurationSec: entry.totalDurationSec,
    });
  }

  return albums.sort((a, b) => a.name.localeCompare(b.name));
}

export function buildArtistSummaries(tracks: Track[]): ArtistSummary[] {
  const map = new Map<
    string,
    {
      name: string;
      artworkUrl: string;
      trackIds: string[];
      albumKeys: Set<string>;
      totalDurationSec: number;
    }
  >();

  for (const track of tracks) {
    const rawArtist = (track.artist || 'Unknown Artist').trim() || 'Unknown Artist';
    const key = rawArtist.toLowerCase();
    let entry = map.get(key);
    if (!entry) {
      entry = {
        name: rawArtist,
        artworkUrl: track.artworkUrl || '/pwa-192x192.png',
        trackIds: [],
        albumKeys: new Set(),
        totalDurationSec: 0,
      };
      map.set(key, entry);
    }
    entry.trackIds.push(track.id);
    entry.albumKeys.add((track.album || track.folderName || 'Singles').trim().toLowerCase());
    if (track.durationSec > 0) {
      entry.totalDurationSec += track.durationSec;
    }
    if ((!entry.artworkUrl || entry.artworkUrl === '/pwa-192x192.png') && track.artworkUrl) {
      entry.artworkUrl = track.artworkUrl;
    }
  }

  return Array.from(map.entries())
    .map(([key, entry]) => ({
      id: `artist:${key}`,
      name: entry.name,
      artworkUrl: entry.artworkUrl,
      trackIds: entry.trackIds,
      albumCount: entry.albumKeys.size,
      trackCount: entry.trackIds.length,
      totalDurationSec: entry.totalDurationSec,
    }))
    .sort((a, b) => b.trackCount - a.trackCount || a.name.localeCompare(b.name));
}

export function getRecentlyPlayedTracks(
  history: PlayHistoryEntry[],
  trackMap: Map<string, Track>,
  limit = 12
): Track[] {
  const seen = new Set<string>();
  const out: Track[] = [];
  for (const item of history) {
    if (seen.has(item.trackId)) continue;
    const found = trackMap.get(item.trackId);
    if (!found) continue;
    seen.add(item.trackId);
    out.push(found);
    if (out.length >= limit) break;
  }
  return out;
}

export function getRecentlyAddedTracks(tracks: Track[], limit = 12): Track[] {
  return [...tracks]
    .sort((a, b) => {
      const timeA = a.addedAt ? Date.parse(a.addedAt) : 0;
      const timeB = b.addedAt ? Date.parse(b.addedAt) : 0;
      return (Number.isFinite(timeB) ? timeB : 0) - (Number.isFinite(timeA) ? timeA : 0);
    })
    .slice(0, limit);
}

export function getMostPlayedTracks(
  tracks: Track[],
  stats: ListeningStats,
  limit = 12
): Track[] {
  return tracks
    .filter((t) => (stats.trackPlayCounts[t.id] || 0) > 0)
    .sort((a, b) => (stats.trackPlayCounts[b.id] || 0) - (stats.trackPlayCounts[a.id] || 0))
    .slice(0, limit);
}

export function groupSearchResults(
  query: string,
  tracks: Track[],
  albums: AlbumSummary[],
  artists: ArtistSummary[],
  playlists: Playlist[]
): GroupedSearchResults {
  const q = query.trim().toLowerCase();
  if (!q) {
    return { songs: [], albums: [], artists: [], playlists: [] };
  }

  const tokens = q.split(/\s+/).filter(Boolean);
  const matchesAll = (haystack: string) => {
    const lower = haystack.toLowerCase();
    return tokens.every((tok) => lower.includes(tok));
  };

  const songs = tracks.filter((t) =>
    matchesAll(`${t.title} ${t.artist} ${t.album} ${t.folderName} ${t.fileName}`)
  );
  const matchedAlbums = albums.filter((a) => matchesAll(`${a.name} ${a.artist}`));
  const matchedArtists = artists.filter((a) => matchesAll(a.name));
  const matchedPlaylists = playlists.filter((p) =>
    matchesAll(`${p.name} ${p.description || ''}`)
  );

  return {
    songs,
    albums: matchedAlbums,
    artists: matchedArtists,
    playlists: matchedPlaylists,
  };
}

export function computeVirtualWindow(
  totalCount: number,
  rowHeight: number,
  scrollTop: number,
  viewportHeight: number,
  overscan = 6
): VirtualWindow {
  const safeCount = Math.max(0, Math.floor(totalCount));
  const safeRowH = Math.max(1, rowHeight);
  const totalHeight = safeCount * safeRowH;
  if (safeCount === 0) {
    return { startIndex: 0, endIndex: 0, totalHeight: 0, offsetY: 0 };
  }
  const safeScroll = Math.max(0, scrollTop);
  const safeViewport = Math.max(safeRowH, viewportHeight);
  const rawStart = Math.floor(safeScroll / safeRowH);
  const visibleCount = Math.ceil(safeViewport / safeRowH);
  const startIndex = Math.max(0, rawStart - overscan);
  const endIndex = Math.min(safeCount, rawStart + visibleCount + overscan);
  return {
    startIndex,
    endIndex,
    totalHeight,
    offsetY: startIndex * safeRowH,
  };
}

export function createActionCooldown(cooldownMs = 220): () => boolean {
  let lastTriggerMs = 0;
  return () => {
    const now = Date.now();
    if (now - lastTriggerMs < cooldownMs) {
      return false;
    }
    lastTriggerMs = now;
    return true;
  };
}

const artworkTintCache = new Map<string, ArtworkTint>();

export function resolveTrackArtworkTint(
  track: Pick<Track, 'title' | 'artist'> | null | undefined,
  fallbackHex = '#22D3EE'
): ArtworkTint {
  if (!track) {
    return {
      primaryHex: '#111827',
      secondaryHex: '#0F172A',
      accentHex: fallbackHex,
      rgbTriplet: hexToRgbTriplet(fallbackHex),
    };
  }
  const key = `${track.artist || ''}::${track.title || ''}`;
  const cached = artworkTintCache.get(key);
  if (cached) return cached;
  const palette = pickArtworkPalette(track.artist || '', track.title || '');
  const tint: ArtworkTint = {
    primaryHex: palette.primaryHex,
    secondaryHex: palette.secondaryHex,
    accentHex: palette.accentHex,
    rgbTriplet: hexToRgbTriplet(palette.secondaryHex),
  };
  if (artworkTintCache.size > 400) {
    const firstKey = artworkTintCache.keys().next().value;
    if (firstKey) artworkTintCache.delete(firstKey);
  }
  artworkTintCache.set(key, tint);
  return tint;
}
