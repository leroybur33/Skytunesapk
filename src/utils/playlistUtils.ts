import type { AppTab, DriveFolderSource, Playlist, Track } from '../types/skytunes';

export interface SavedViewState {
  activeTab: AppTab;
  libraryFolderId: string;
  librarySearchQuery: string;
  selectedPlaylistId: string;
  libraryScrollY: number;
  playlistsScrollY: number;
  lastTrackId: string | null;
  lastQueueTrackIds: string[];
}

export const DEFAULT_VIEW_STATE: SavedViewState = {
  activeTab: 'library',
  libraryFolderId: 'all',
  librarySearchQuery: '',
  selectedPlaylistId: '',
  libraryScrollY: 0,
  playlistsScrollY: 0,
  lastTrackId: null,
  lastQueueTrackIds: [],
};

const VALID_TABS: readonly AppTab[] = ['library', 'playlists', 'extractor', 'settings'];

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
      : 'library';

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

  return {
    activeTab,
    libraryFolderId,
    librarySearchQuery:
      typeof source.librarySearchQuery === 'string' ? source.librarySearchQuery : '',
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
    (f) => f.id !== SAMPLE_FOLDER_ID && !f.isBuiltin
  );
  const cleanTracks = tracks.filter(
    (t) =>
      t.folderId !== SAMPLE_FOLDER_ID &&
      t.sourceType !== 'station-relay' &&
      !SAMPLE_TRACK_IDS.has(t.id)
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
