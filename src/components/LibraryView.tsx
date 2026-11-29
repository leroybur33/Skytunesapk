import React, { useMemo, useState } from 'react';
import {
  Download,
  DownloadCloud,
  FolderPlus,
  ListPlus,
  Pause,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { DriveFolderSource, Playlist, Track } from '../types/skytunes';
import { formatDuration } from '../utils/audioMath';

interface LibraryViewProps {
  folders: DriveFolderSource[];
  tracks: Track[];
  playlists: Playlist[];
  currentTrackId: string | null;
  isPlaying: boolean;
  refreshingFolderId: string | null;
  folderError: string | null;
  activeFolderId: string;
  searchQuery: string;
  onChangeFolderId: (folderId: string) => void;
  onChangeSearchQuery: (query: string) => void;
  onGoToImport: () => void;
  onRefreshFolder: (folderId: string) => Promise<void>;
  onRemoveFolder: (folderId: string) => void;
  onPlayTrack: (track: Track, list: Track[]) => void;
  onSmartShuffle?: (list: Track[]) => void;
  onTogglePlay: () => void;
  onAddTrackToPlaylist: (playlistId: string, trackId: string) => void;
  onAddTracksToPlaylist: (playlistId: string, trackIds: string[]) => number;
  onCreatePlaylistWithTracks: (name: string, description: string, trackIds: string[]) => string;
  onDownloadTrack: (track: Track) => Promise<void>;
}

export const LibraryView: React.FC<LibraryViewProps> = ({
  folders,
  tracks,
  playlists,
  currentTrackId,
  isPlaying,
  refreshingFolderId,
  folderError,
  activeFolderId,
  searchQuery,
  onChangeFolderId,
  onChangeSearchQuery,
  onGoToImport,
  onRefreshFolder,
  onRemoveFolder,
  onPlayTrack,
  onSmartShuffle,
  onTogglePlay,
  onAddTrackToPlaylist,
  onAddTracksToPlaylist,
  onCreatePlaylistWithTracks,
  onDownloadTrack,
}) => {
  const [playlistMenuTrackId, setPlaylistMenuTrackId] = useState<string | null>(null);
  const [folderMenuOpen, setFolderMenuOpen] = useState(false);
  const [addedFeedback, setAddedFeedback] = useState<string | null>(null);

  const activeFolder = useMemo(
    () => folders.find((f) => f.id === activeFolderId) || null,
    [folders, activeFolderId]
  );

  const filteredTracks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tracks.filter((t) => {
      if (activeFolderId !== 'all' && t.folderId !== activeFolderId) return false;
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.folderName.toLowerCase().includes(q)
      );
    });
  }, [activeFolderId, searchQuery, tracks]);

  const showTempFeedback = (msg: string) => {
    setAddedFeedback(msg);
    window.setTimeout(() => setAddedFeedback(null), 2800);
  };

  const handleAssignPlaylist = (playlistId: string, playlistName: string, trackId: string) => {
    onAddTrackToPlaylist(playlistId, trackId);
    setPlaylistMenuTrackId(null);
    showTempFeedback(`Added to ${playlistName}`);
  };

  const handleAddFilteredToPlaylist = (playlistId: string, playlistName: string) => {
    const ids = filteredTracks.map((t) => t.id);
    const added = onAddTracksToPlaylist(playlistId, ids);
    setFolderMenuOpen(false);
    if (added > 0) {
      showTempFeedback(`Added ${added} tracks to ${playlistName}`);
    } else {
      showTempFeedback(`All tracks already in ${playlistName}`);
    }
  };

  const handleCreatePlaylistFromCurrent = () => {
    const ids = filteredTracks.map((t) => t.id);
    if (ids.length === 0) return;
    const baseName = activeFolder ? activeFolder.name : 'All Mounted Tracks';
    onCreatePlaylistWithTracks(
      baseName,
      `Created from ${baseName} (${ids.length} tracks)`,
      ids
    );
    setFolderMenuOpen(false);
    showTempFeedback(`Created playlist "${baseName}" (${ids.length})`);
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Connected Folder Sources Bar */}
      <section className="hull-panel rounded-2xl px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-50">
              Music Library
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Filter mounted Google Drive audio sources or jump to Import to add folders and music.
            </p>
          </div>
          <button
            type="button"
            onClick={onGoToImport}
            className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <DownloadCloud className="h-3.5 w-3.5 neon-text" />
            <span>Import Music</span>
          </button>
        </div>

        {folderError && (
          <p role="alert" className="mt-2.5 text-xs text-rose-500">
            {folderError}
          </p>
        )}

        {/* Connected Folder Sources (Horizontal Swipe Strip on Portrait) */}
        <div className="mt-3.5 flex items-center gap-2 overflow-x-auto border-t border-slate-200/80 pt-3 pb-1 dark:border-slate-800/80">
          <button
            type="button"
            onClick={() => onChangeFolderId('all')}
            className={`min-h-[40px] rounded-xl px-3.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeFolderId === 'all'
                ? 'neon-bg-soft neon-text border border-current/30'
                : 'border border-slate-200 text-slate-600 hover:text-slate-900 dark:border-slate-800 dark:text-slate-400 dark:hover:text-slate-100'
            }`}
          >
            All Sources ({tracks.length})
          </button>

          {folders.map((folder) => {
            const count = tracks.filter((t) => t.folderId === folder.id).length;
            const active = activeFolderId === folder.id;
            return (
              <div
                key={folder.id}
                className={`flex shrink-0 items-center rounded-xl border transition-colors ${
                  active
                    ? 'neon-bg-soft border-current/30'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onChangeFolderId(folder.id)}
                  className={`min-h-[40px] px-3 text-xs font-medium whitespace-nowrap ${
                    active ? 'neon-text' : 'text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {folder.name} ({count})
                </button>
                {!folder.isBuiltin && (
                  <>
                    {!folder.isSessionOnly && (
                      <button
                        type="button"
                        onClick={() => void onRefreshFolder(folder.id)}
                        aria-label={`Refresh ${folder.name}`}
                        className="flex min-h-[40px] min-w-[36px] items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${
                            refreshingFolderId === folder.id ? 'animate-spin' : ''
                          }`}
                        />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        if (activeFolderId === folder.id) onChangeFolderId('all');
                        onRemoveFolder(folder.id);
                      }}
                      aria-label={`Remove folder ${folder.name}`}
                      className="flex min-h-[40px] min-w-[36px] items-center justify-center text-slate-500 hover:text-rose-500 dark:text-slate-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Search & Track Stream List */}
      <section className="hull-panel rounded-2xl p-5">
        <div className="mb-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-50">
              {activeFolder ? activeFolder.name : 'Stream Catalog'}
            </h2>
            <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
              {filteredTracks.length} {filteredTracks.length === 1 ? 'track' : 'tracks'} · 0 MB cached
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {addedFeedback && (
              <span className="font-mono text-xs neon-text">{addedFeedback}</span>
            )}

            {filteredTracks.length > 1 && onSmartShuffle && (
              <button
                type="button"
                onClick={() => onSmartShuffle(filteredTracks)}
                className="flex h-10 items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3 text-xs font-semibold neon-text hover:opacity-90 whitespace-nowrap"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Smart Shuffle</span>
              </button>
            )}

            {filteredTracks.length > 0 && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setFolderMenuOpen((prev) => !prev)}
                  className="flex h-10 items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <ListPlus className="h-4 w-4 neon-text" />
                  <span>
                    {activeFolderId === 'all'
                      ? `Add All (${filteredTracks.length})`
                      : `Add Folder (${filteredTracks.length})`}
                  </span>
                </button>

                {folderMenuOpen && (
                  <div className="hull-panel absolute right-0 top-12 z-20 w-64 rounded-xl p-2 shadow-xl">
                    <p className="px-2 py-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
                      Add {filteredTracks.length} tracks to playlist
                    </p>
                    <button
                      type="button"
                      onClick={handleCreatePlaylistFromCurrent}
                      className="mb-1 flex min-h-[40px] w-full items-center gap-2 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2.5 text-left text-xs font-semibold neon-text hover:opacity-90"
                    >
                      <FolderPlus className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">
                        New Playlist "{activeFolder ? activeFolder.name : 'All Mounted Tracks'}"
                      </span>
                    </button>
                    {playlists.length === 0 ? (
                      <p className="px-2 py-2 text-xs text-slate-500">
                        Or create custom playlists in the Playlists tab.
                      </p>
                    ) : (
                      playlists.map((pl) => (
                        <button
                          key={pl.id}
                          type="button"
                          onClick={() => handleAddFilteredToPlaylist(pl.id, pl.name)}
                          className="flex min-h-[40px] w-full items-center justify-between rounded-lg px-2.5 text-left text-xs font-medium text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-800"
                        >
                          <span className="truncate">{pl.name}</span>
                          <span className="font-mono text-[11px] text-slate-400">
                            {pl.trackIds.length}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <label htmlFor="library-search" className="sr-only">
                Search tracks
              </label>
              <input
                id="library-search"
                type="search"
                value={searchQuery}
                onChange={(e) => onChangeSearchQuery(e.target.value)}
                placeholder="Filter by title or artist..."
                className="h-10 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
              />
            </div>
          </div>
        </div>

        {filteredTracks.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 px-4 py-12 text-center dark:border-slate-700">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              {tracks.length === 0
                ? 'No Google Drive folders mounted yet.'
                : 'No audio tracks match the current filter.'}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {tracks.length === 0
                ? 'Open the Import tab to mount a public Google Drive folder, use Google Picker, or convert music URLs.'
                : 'Clear your search or mount another public Google Drive folder in the Import tab.'}
            </p>
            {tracks.length === 0 && (
              <button
                type="button"
                onClick={onGoToImport}
                className="neon-bg mt-4 inline-flex min-h-[40px] items-center gap-2 rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90"
              >
                <DownloadCloud className="h-4 w-4" />
                <span>Go to Import</span>
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
            {filteredTracks.map((track, idx) => {
              const isActive = currentTrackId === track.id;
              return (
                <div
                  key={track.id}
                  className={`flex items-center justify-between gap-2.5 py-2.5 sm:gap-3 sm:py-3 ${
                    isActive ? 'neon-bg-soft -mx-3 rounded-xl px-3' : ''
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        if (isActive) onTogglePlay();
                        else onPlayTrack(track, filteredTracks);
                      }}
                      aria-label={
                        isActive && isPlaying
                          ? `Pause ${track.title}`
                          : `Play ${track.title}`
                      }
                      className={`relative h-12 w-12 shrink-0 overflow-hidden rounded-xl transition-transform active:scale-95 ${
                        isActive ? 'ring-2 ring-current neon-text' : ''
                      }`}
                    >
                      <img
                        src={track.artworkUrl}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                      <span
                        className={`absolute inset-0 flex items-center justify-center transition-opacity ${
                          isActive
                            ? 'bg-black/55 text-white opacity-100'
                            : 'bg-black/35 text-white opacity-80 hover:opacity-100'
                        }`}
                      >
                        {isActive && isPlaying ? (
                          <Pause className="h-4 w-4 fill-current" />
                        ) : (
                          <Play className="h-4 w-4 fill-current" />
                        )}
                      </span>
                    </button>

                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => onPlayTrack(track, filteredTracks)}
                        className={`block max-w-full truncate text-left text-sm font-semibold ${
                          isActive
                            ? 'neon-text'
                            : 'text-slate-900 hover:underline dark:text-slate-100'
                        }`}
                      >
                        {track.title}
                      </button>
                      <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                        {track.artist} · {track.folderName}
                      </p>
                    </div>
                  </div>

                  <div className="relative flex items-center justify-end gap-1.5 sm:gap-2 shrink-0">
                    <span className="mr-1 hidden font-mono text-xs text-slate-500 sm:inline dark:text-slate-400">
                      {track.durationSec > 0 ? formatDuration(track.durationSec) : 'Stream'}
                    </span>

                    <button
                      type="button"
                      onClick={() =>
                        setPlaylistMenuTrackId(
                          playlistMenuTrackId === track.id ? null : track.id
                        )
                      }
                      aria-label={`Add ${track.title} to playlist`}
                      className="flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 sm:px-3 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                    >
                      <ListPlus className="h-4 w-4" />
                      <span className="hidden sm:inline">Playlist</span>
                    </button>

                    {track.sourceType === 'drive-picker' ? (
                      <button
                        type="button"
                        onClick={() => void onDownloadTrack(track)}
                        aria-label={`Download ${track.title}`}
                        title="Explicit offline download (never auto-cached)"
                        className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        <Download className="h-4 w-4" />
                      </button>
                    ) : (
                      <a
                        href={track.downloadUrl}
                        download={track.fileName}
                        aria-label={`Download ${track.title}`}
                        title="Explicit offline download (never auto-cached)"
                        className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        <Download className="h-4 w-4" />
                      </a>
                    )}

                    {playlistMenuTrackId === track.id && (
                      <div className="hull-panel absolute right-0 top-12 z-20 w-56 rounded-xl p-2 shadow-xl">
                        <p className="px-2 py-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
                          Save to Playlist
                        </p>
                        {playlists.length === 0 ? (
                          <p className="px-2 py-2 text-xs text-slate-500">
                            Create a playlist in the Playlists tab first.
                          </p>
                        ) : (
                          playlists.map((pl) => (
                            <button
                              key={pl.id}
                              type="button"
                              onClick={() => handleAssignPlaylist(pl.id, pl.name, track.id)}
                              className="flex min-h-[40px] w-full items-center justify-between rounded-lg px-2.5 text-left text-xs font-medium text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-800"
                            >
                              <span className="truncate">{pl.name}</span>
                              <span className="font-mono text-[11px] text-slate-400">
                                {pl.trackIds.length}
                              </span>
                            </button>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
