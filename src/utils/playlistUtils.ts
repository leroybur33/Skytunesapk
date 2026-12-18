import type { AppTab, DriveFolderSource, LibrarySortMode, Playlist, Track } from '../types/skytunes';

export interface SavedViewState {
  activeTab: AppTab;
  libraryFolderId: string;
  librarySearchQuery: string;
  librarySortMode: LibrarySortMode;
  recentSearches: string[];
  selectedPlaylistId: string;
  libraryScrollY: number;
  playlistsScrollY: number;
  lastTrackId: string | null;
  lastPositionSec: number;
  lastQueueTrackIds: string[];
}

export const DEFAULT_VIEW_STATE: SavedViewState = {
  activeTab: 'home',
  libraryFolderId: 'all',
  librarySearchQuery: '',
  librarySortMode: 'default',
  recentSearches: [],
  selectedPlaylistId: '',
  libraryScrollY: 0,
  playlistsScrollY: 0,
  lastTrackId: null,
  lastPositionSec: 0,
  lastQueueTrackIds: [],
};

const VALID_TABS: readonly AppTab[] = ['home', 'library', 'search', 'playlists', 'extractor', 'activity', 'settings'];
const VALID_SORT_MODES: readonly LibrarySortMode[] = [
  'default',
  'title-asc',
  'artist-asc',
  'date-added',
  'most-played',
  'duration-desc',
];

export function mergeTrackIdsIntoPlaylist(
  existingTrackIds: string[],
  incomingTrackIds: string[]
): { nextTrackIds: string[]; addedCount: number; skippedCount: number } {
  const existingSet = new Set(existingTrackIds);
  const toAppend: string[] = [];
  let skippedCount = 0;

  for (const id of incomingTrackIds) {
    if (!id) continue;
    if (existingSet.has(id)) {
      skippedCount++;
      continue;
    }
    existingSet.add(id);
    toAppend.push(id);
  }

  return {
    nextTrackIds: [...existingTrackIds, ...toAppend],
    addedCount: toAppend.length,
    skippedCount,
  };
}

export function getFolderTrackIds(tracks: Track[], folderId: string): string[] {
  if (folderId === 'all') {
    return tracks.map((t) => t.id);
  }
  return tracks.filter((t) => t.folderId === folderId).map((t) => t.id);
}

export function normalizeSavedViewState(
  raw: Partial<SavedViewState> | null | undefined,
  folders: DriveFolderSource[],
  playlists: Playlist[]
): SavedViewState {
  const source = raw || {};
  const activeTab: AppTab =
    source.activeTab && VALID_TABS.includes(source.activeTab)
      ? source.activeTab
      : 'home';

  const rawFolderId =
    typeof source.libraryFolderId === 'string' ? source.libraryFolderId : 'all';
  const folderExists =
    rawFolderId === 'all' || folders.some((f) => f.id === rawFolderId);
  const libraryFolderId = folderExists ? rawFolderId : 'all';

  const rawPlaylistId =
    typeof source.selectedPlaylistId === 'string' ? source.selectedPlaylistId : '';
  const playlistExists = playlists.some((p) => p.id === rawPlaylistId);
  const selectedPlaylistId = playlistExists
    ? rawPlaylistId
    : playlists[0]?.id || '';

  const librarySortMode: LibrarySortMode =
    source.librarySortMode && VALID_SORT_MODES.includes(source.librarySortMode)
      ? source.librarySortMode
      : 'default';

  return {
    activeTab,
    libraryFolderId,
    librarySearchQuery:
      typeof source.librarySearchQuery === 'string' ? source.librarySearchQuery : '',
    librarySortMode,
    recentSearches: Array.isArray(source.recentSearches)
      ? source.recentSearches.filter((q): q is string => typeof q === 'string' && q.trim().length > 0).slice(0, 8)
      : [],
    selectedPlaylistId,
    libraryScrollY:
      typeof source.libraryScrollY === 'number' &&
      Number.isFinite(source.libraryScrollY) &&
      source.libraryScrollY >= 0
        ? source.libraryScrollY
        : 0,
    playlistsScrollY:
      typeof source.playlistsScrollY === 'number' &&
      Number.isFinite(source.playlistsScrollY) &&
      source.playlistsScrollY >= 0
        ? source.playlistsScrollY
        : 0,
    lastTrackId:
      typeof source.lastTrackId === 'string' && source.lastTrackId.length > 0
        ? source.lastTrackId
        : null,
    lastPositionSec:
      typeof source.lastPositionSec === 'number' &&
      Number.isFinite(source.lastPositionSec) &&
      source.lastPositionSec >= 0
        ? source.lastPositionSec
        : 0,
    lastQueueTrackIds: Array.isArray(source.lastQueueTrackIds)
      ? source.lastQueueTrackIds.filter((id): id is string => typeof id === 'string')
      : [],
  };
}

const SAMPLE_FOLDER_ID = 'orbital-relay-vault';
const SAMPLE_TRACK_IDS = new Set([
  'relay-orbiter-horizon',
  'relay-ion-drift',
  'relay-nebula-resonance',
  'relay-warp-harmonics',
]);
const SAMPLE_PLAYLIST_IDS = new Set(['pl-bridge-rotation', 'pl-sublight-ambient']);

export function filterOutBuiltinSamples(
  folders: DriveFolderSource[],
  tracks: Track[],
  playlists: Playlist[]
): {
  folders: DriveFolderSource[];
  tracks: Track[];
  playlists: Playlist[];
} {
  const cleanFolders = folders.filter(
    (f) => f.id !== SAMPLE_FOLDER_ID && !f.isBuiltin && !f.isSessionOnly
  );
  const validFolderIds = new Set(cleanFolders.map((f) => f.id));
  const cleanTracks = tracks.filter(
    (t) =>
      t.folderId !== SAMPLE_FOLDER_ID &&
      t.sourceType !== 'station-relay' &&
      !SAMPLE_TRACK_IDS.has(t.id) &&
      !t.streamUrl.startsWith('blob:') &&
      (validFolderIds.size === 0 || validFolderIds.has(t.folderId) || t.sourceType !== 'local-folder')
  );
  const cleanPlaylists = playlists
    .map((pl) => ({
      ...pl,
      trackIds: pl.trackIds.filter((id) => !SAMPLE_TRACK_IDS.has(id)),
    }))
    .filter((pl) => !(SAMPLE_PLAYLIST_IDS.has(pl.id) && pl.trackIds.length === 0));

  return {
    folders: cleanFolders,
    tracks: cleanTracks,
    playlists: cleanPlaylists,
  };
}
