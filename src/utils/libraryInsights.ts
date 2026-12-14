import type {
  LibrarySortMode,
  LibraryStorageScope,
  ListeningStats,
  Track,
} from '../types/skytunes';

export type TrackStorageBucket = 'device' | 'cloud';

export interface DuplicateGroup {
  key: string;
  label: string;
  storageBucket: TrackStorageBucket;
  tracks: Track[];
}

export interface SmartPlaylistSummary {
  id: string;
  name: string;
  description: string;
  tracks: Track[];
}

export function getTrackStorageScope(track: Pick<Track, 'sourceType'>): TrackStorageBucket {
  return track.sourceType === 'local-folder' ? 'device' : 'cloud';
}

export function filterTracksByScope(
  tracks: Track[],
  scope: LibraryStorageScope
): Track[] {
  if (scope === 'all') return tracks;
  return tracks.filter((t) => getTrackStorageScope(t) === scope);
}

export function normalizeTrackSignature(title: string, artist: string): string {
  const cleanTitle = (title || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const cleanArtist = (artist || '')
    .toLowerCase()
    .replace(/\b(feat|ft|featuring)\b.*/i, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const genericArtist =
    !cleanArtist ||
    cleanArtist === 'unknown' ||
    cleanArtist === 'unknown artist' ||
    cleanArtist === 'public drive archive' ||
    cleanArtist === 'skytunes';
  return `${cleanTitle}::${genericArtist ? '' : cleanArtist}`;
}

/**
 * Finds duplicate songs while strictly keeping On-Device tracks and Cloud Storage tracks separate
 * so identical songs stored locally and in Google Drive never appear as duplicates of each other.
 */
export function findDuplicateTracks(tracks: Track[]): DuplicateGroup[] {
  const groups = new Map<string, { bucket: TrackStorageBucket; tracks: Track[] }>();
  for (const track of tracks) {
    const sig = normalizeTrackSignature(track.title, track.artist);
    if (!sig || sig === '::') continue;
    const bucket = getTrackStorageScope(track);
    const scopedKey = `${bucket}::${sig}`;
    const existing = groups.get(scopedKey);
    if (existing) {
      existing.tracks.push(track);
    } else {
      groups.set(scopedKey, { bucket, tracks: [track] });
    }
  }

  const duplicates: DuplicateGroup[] = [];
  for (const [key, entry] of groups.entries()) {
    if (entry.tracks.length > 1) {
      duplicates.push({
        key,
        label: `${entry.tracks[0].title}${entry.tracks[0].artist ? ` — ${entry.tracks[0].artist}` : ''}`,
        storageBucket: entry.bucket,
        tracks: entry.tracks,
      });
    }
  }
  return duplicates;
}

export function collectDuplicateIdsToRemove(tracks: Track[]): string[] {
  const groups = findDuplicateTracks(tracks);
  const toRemove: string[] = [];
  for (const group of groups) {
    // Keep the first copy (or one with known duration), mark subsequent duplicates within the same storage bucket
    const sorted = [...group.tracks].sort((a, b) => (b.durationSec || 0) - (a.durationSec || 0));
    for (let i = 1; i < sorted.length; i++) {
      toRemove.push(sorted[i].id);
    }
  }
  return toRemove;
}

export function searchLibraryTracks(
  tracks: Track[],
  query: string,
  folderId: string,
  scope: LibraryStorageScope = 'all'
): Track[] {
  const q = query.trim().toLowerCase();
  return tracks.filter((t) => {
    if (scope !== 'all' && getTrackStorageScope(t) !== scope) return false;
    if (folderId !== 'all' && t.folderId !== folderId) return false;
    if (!q) return true;
    return (
      t.title.toLowerCase().includes(q) ||
      t.artist.toLowerCase().includes(q) ||
      (t.album || '').toLowerCase().includes(q) ||
      (t.folderName || '').toLowerCase().includes(q)
    );
  });
}

export function sortLibraryTracks(
  tracks: Track[],
  sortMode: LibrarySortMode,
  playCounts: Record<string, number>
): Track[] {
  if (sortMode === 'default') return tracks;
  const copy = [...tracks];
  if (sortMode === 'title-asc') {
    copy.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }));
  } else if (sortMode === 'artist-asc') {
    copy.sort(
      (a, b) =>
        a.artist.localeCompare(b.artist, undefined, { sensitivity: 'base' }) ||
        a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })
    );
  } else if (sortMode === 'date-added') {
    copy.sort((a, b) => {
      const ta = a.addedAt ? Date.parse(a.addedAt) : 0;
      const tb = b.addedAt ? Date.parse(b.addedAt) : 0;
      return tb - ta;
    });
  } else if (sortMode === 'most-played') {
    copy.sort((a, b) => (playCounts[b.id] || 0) - (playCounts[a.id] || 0));
  } else if (sortMode === 'duration-desc') {
    copy.sort((a, b) => (b.durationSec || 0) - (a.durationSec || 0));
  }
  return copy;
}

export function getAlphaIndexChar(title: string): string {
  const first = (title || '').trim().charAt(0).toUpperCase();
  return first >= 'A' && first <= 'Z' ? first : '#';
}

export function pushRecentSearchQuery(
  existing: string[],
  query: string,
  maxItems = 8
): string[] {
  const trimmed = query.trim();
  if (!trimmed) return existing;
  const filtered = existing.filter(
    (item) => item.toLowerCase() !== trimmed.toLowerCase()
  );
  return [trimmed, ...filtered].slice(0, maxItems);
}

export function buildSmartPlaylists(params: {
  tracks: Track[];
  favoriteTrackIds: string[];
  playCounts: Record<string, number>;
  historyDatesByTrack?: Record<string, string[]>;
  now?: Date;
}): SmartPlaylistSummary[] {
  const { tracks, favoriteTrackIds, playCounts, historyDatesByTrack = {}, now = new Date() } = params;
  const favSet = new Set(favoriteTrackIds);

  const favorites = tracks.filter((t) => favSet.has(t.id));

  const mostPlayed = [...tracks]
    .filter((t) => (playCounts[t.id] || 0) > 0)
    .sort((a, b) => (playCounts[b.id] || 0) - (playCounts[a.id] || 0))
    .slice(0, 50);

  const recentlyAdded = [...tracks]
    .sort((a, b) => {
      const ta = a.addedAt ? Date.parse(a.addedAt) : 0;
      const tb = b.addedAt ? Date.parse(b.addedAt) : 0;
      return tb - ta;
    })
    .slice(0, 50);

  const targetMonth = now.getMonth();
  const targetDay = now.getDate();
  const onThisDay = tracks.filter((t) => {
    if (t.addedAt) {
      const d = new Date(t.addedAt);
      if (!Number.isNaN(d.getTime()) && d.getMonth() === targetMonth && d.getDate() === targetDay) {
        return true;
      }
    }
    const dates = historyDatesByTrack[t.id] || [];
    return dates.some((iso) => {
      const d = new Date(iso);
      return !Number.isNaN(d.getTime()) && d.getMonth() === targetMonth && d.getDate() === targetDay;
    });
  });

  return [
    {
      id: 'smart-favorites',
      name: 'Favorites',
      description: 'Songs you liked with the Heart button',
      tracks: favorites,
    },
    {
      id: 'smart-most-played',
      name: 'Most Played',
      description: 'Your highest-rotation tracks ranked by plays',
      tracks: mostPlayed,
    },
    {
      id: 'smart-recently-added',
      name: 'Recently Added',
      description: 'Latest tracks mounted into your library',
      tracks: recentlyAdded,
    },
    {
      id: 'smart-on-this-day',
      name: 'On This Day',
      description: `Tracks added or streamed on ${now.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`,
      tracks: onThisDay,
    },
  ];
}

export function formatListeningDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return '0m';
  const mins = Math.floor(totalSeconds / 60);
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours > 0) {
    return `${hours}h ${remMins}m`;
  }
  if (mins > 0) return `${mins}m`;
  return `${Math.floor(totalSeconds)}s`;
}

export function createEmptyStats(): ListeningStats {
  return {
    totalListeningSec: 0,
    trackPlayCounts: {},
    trackListeningSec: {},
    artistListeningSec: {},
    dailyListeningSec: {},
  };
}
