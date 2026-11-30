import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  CheckSquare,
  Edit3,
  FolderPlus,
  ListMusic,
  Play,
  Plus,
  Search,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type { DriveFolderSource, Playlist, Track } from '../types/skytunes';
import { formatDuration } from '../utils/audioMath';
import { buildSmartPlaylists } from '../utils/libraryInsights';

interface PlaylistsViewProps {
  playlists: Playlist[];
  folders: DriveFolderSource[];
  tracks: Track[];
  favoriteTrackIds?: string[];
  playCounts?: Record<string, number>;
  historyDatesByTrack?: Record<string, string[]>;
  currentTrackId: string | null;
  selectedPlaylistId: string;
  onSelectPlaylistId: (id: string) => void;
  onCreatePlaylist: (name: string, description: string) => string;
  onCreatePlaylistWithTracks?: (name: string, description: string, trackIds: string[]) => string;
  onRenamePlaylist: (id: string, name: string) => void;
  onDeletePlaylist: (id: string) => void;
  onAddTrackToPlaylist: (playlistId: string, trackId: string) => void;
  onAddTracksToPlaylist: (playlistId: string, trackIds: string[]) => number;
  onRemoveTrackFromPlaylist: (playlistId: string, index: number) => void;
  onMoveTrackInPlaylist: (playlistId: string, fromIndex: number, toIndex: number) => void;
  onPlayTrack: (track: Track, list: Track[]) => void;
  onSmartShuffle?: (list: Track[]) => void;
}

export const PlaylistsView: React.FC<PlaylistsViewProps> = ({
  playlists,
  folders,
  tracks,
  favoriteTrackIds = [],
  playCounts = {},
  historyDatesByTrack = {},
  currentTrackId,
  selectedPlaylistId,
  onSelectPlaylistId,
  onCreatePlaylist,
  onCreatePlaylistWithTracks,
  onRenamePlaylist,
  onDeletePlaylist,
  onAddTrackToPlaylist,
  onAddTracksToPlaylist,
  onRemoveTrackFromPlaylist,
  onMoveTrackInPlaylist,
  onPlayTrack,
  onSmartShuffle,
}) => {
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [showAddTracks, setShowAddTracks] = useState(false);
  const [pickerFolderId, setPickerFolderId] = useState<string>('all');
  const [pickerQuery, setPickerQuery] = useState('');
  const [selectedTrackIds, setSelectedTrackIds] = useState<Set<string>>(() => new Set());
  const [quickFolderId, setQuickFolderId] = useState<string>(() => folders[0]?.id || '');
  const [batchFeedback, setBatchFeedback] = useState<string | null>(null);

  const trackMap = useMemo(() => {
    const map = new Map<string, Track>();
    tracks.forEach((t) => map.set(t.id, t));
    return map;
  }, [tracks]);

  const activePlaylist = useMemo(
    () => playlists.find((p) => p.id === selectedPlaylistId) || playlists[0] || null,
    [playlists, selectedPlaylistId]
  );

  const activePlaylistTrackIdSet = useMemo(() => {
    return new Set(activePlaylist?.trackIds || []);
  }, [activePlaylist]);

  const activePlaylistTracks = useMemo(() => {
    if (!activePlaylist) return [];
    return activePlaylist.trackIds
      .map((id) => trackMap.get(id))
      .filter((t): t is Track => Boolean(t));
  }, [activePlaylist, trackMap]);

  const pickerFilteredTracks = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    return tracks.filter((t) => {
      if (pickerFolderId !== 'all' && t.folderId !== pickerFolderId) return false;
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.folderName.toLowerCase().includes(q)
      );
    });
  }, [pickerFolderId, pickerQuery, tracks]);

  const pickerFolder = useMemo(
    () => folders.find((f) => f.id === pickerFolderId) || null,
    [folders, pickerFolderId]
  );

  const resolvedQuickFolder = useMemo(
    () => folders.find((f) => f.id === quickFolderId) || folders[0] || null,
    [folders, quickFolderId]
  );

  const smartPlaylists = useMemo(
    () =>
      buildSmartPlaylists({
        tracks,
        favoriteTrackIds,
        playCounts,
        historyDatesByTrack,
      }),
    [tracks, favoriteTrackIds, playCounts, historyDatesByTrack]
  );

  const showFeedback = (msg: string) => {
    setBatchFeedback(msg);
    window.setTimeout(() => setBatchFeedback(null), 3000);
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) {
      setCreateError('Enter a playlist name first.');
      return;
    }
    setCreateError(null);
    const id = onCreatePlaylist(trimmed, newDesc.trim());
    onSelectPlaylistId(id);
    setNewName('');
    setNewDesc('');
    setShowAddTracks(true);
    setSelectedTrackIds(new Set());
  };

  const handleConfirmRename = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePlaylist || !renameDraft.trim()) return;
    onRenamePlaylist(activePlaylist.id, renameDraft.trim());
    setIsRenaming(false);
  };

  const toggleSelectTrack = (trackId: string) => {
    setSelectedTrackIds((prev) => {
      const next = new Set(prev);
      if (next.has(trackId)) next.delete(trackId);
      else next.add(trackId);
      return next;
    });
  };

  const handleSelectAllVisible = () => {
    setSelectedTrackIds((prev) => {
      const next = new Set(prev);
      pickerFilteredTracks.forEach((t) => next.add(t.id));
      return next;
    });
  };

  const handleClearSelection = () => {
    setSelectedTrackIds(new Set());
  };

  const handleAddSelectedTracks = () => {
    if (!activePlaylist || selectedTrackIds.size === 0) return;
    const orderedIds = tracks
      .filter((t) => selectedTrackIds.has(t.id))
      .map((t) => t.id);
    const added = onAddTracksToPlaylist(activePlaylist.id, orderedIds);
    setSelectedTrackIds(new Set());
    if (added > 0) {
      showFeedback(`Added ${added} ${added === 1 ? 'song' : 'songs'} to ${activePlaylist.name}`);
    } else {
      showFeedback('Selected songs are already in this playlist');
    }
  };

  const handleAddEntireFolder = () => {
    if (!activePlaylist) return;
    const targetFolder = pickerFolder || resolvedQuickFolder;
    const ids = pickerFolder
      ? pickerFilteredTracks.map((t) => t.id)
      : targetFolder
        ? tracks.filter((t) => t.folderId === targetFolder.id).map((t) => t.id)
        : pickerFilteredTracks.map((t) => t.id);
    if (ids.length === 0) return;
    const added = onAddTracksToPlaylist(activePlaylist.id, ids);
    const sourceLabel = targetFolder ? `"${targetFolder.name}"` : 'folder';
    if (added > 0) {
      showFeedback(`Added ${added} ${added === 1 ? 'song' : 'songs'} from ${sourceLabel}`);
    } else {
      showFeedback(`All songs from ${sourceLabel} are already in ${activePlaylist.name}`);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Auto-Generated Smart Playlists */}
      <section className="hull-panel rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 font-display text-lg font-bold text-slate-900 dark:text-slate-50">
              <Sparkles className="h-4 w-4 neon-text" />
              <span>Smart Playlists</span>
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Live dynamic mixes updated automatically from your favorites, plays, additions, and calendar date.
            </p>
          </div>
          {batchFeedback && (
            <span className="font-mono text-xs font-medium neon-text">{batchFeedback}</span>
          )}
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {smartPlaylists.map((sp) => (
            <div
              key={sp.id}
              className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50/80 p-3.5 dark:border-slate-800/80 dark:bg-slate-950/55"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <p className="font-display text-sm font-bold text-slate-900 dark:text-slate-50">
                    {sp.name}
                  </p>
                  <span className="font-mono text-xs font-semibold neon-text tabular-nums">
                    {sp.tracks.length}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  {sp.description}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={sp.tracks.length === 0}
                  onClick={() => onPlayTrack(sp.tracks[0], sp.tracks)}
                  className="neon-bg flex min-h-[38px] flex-1 items-center justify-center gap-1 rounded-lg px-2.5 text-xs font-semibold disabled:opacity-40 whitespace-nowrap"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  <span>Play</span>
                </button>
                {onSmartShuffle && (
                  <button
                    type="button"
                    disabled={sp.tracks.length === 0}
                    onClick={() => onSmartShuffle(sp.tracks)}
                    title={`Smart Shuffle ${sp.name}`}
                    aria-label={`Smart Shuffle ${sp.name}`}
                    className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg border border-cyan-500/40 bg-cyan-500/10 neon-text disabled:opacity-40"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                  </button>
                )}
                {onCreatePlaylistWithTracks && (
                  <button
                    type="button"
                    disabled={sp.tracks.length === 0}
                    onClick={() => {
                      const createdId = onCreatePlaylistWithTracks(
                        `${sp.name} Snapshot`,
                        sp.description,
                        sp.tracks.map((t) => t.id)
                      );
                      onSelectPlaylistId(createdId);
                      showFeedback(`Saved "${sp.name} Snapshot"`);
                    }}
                    title={`Save ${sp.name} as custom playlist`}
                    aria-label={`Save ${sp.name} as custom playlist`}
                    className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Playlist Sidebar & Creator */}
        <section className="hull-panel rounded-2xl p-5 lg:col-span-4">
        <h1 className="font-display text-xl font-bold text-slate-900 dark:text-slate-50">
          Playlists
        </h1>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Organize tracks across your public Google Drive folders without storing audio locally.
        </p>

        <form onSubmit={handleCreate} className="mt-4 flex flex-col gap-2.5">
          <div>
            <label htmlFor="new-playlist-name" className="sr-only">
              New playlist name
            </label>
            <input
              id="new-playlist-name"
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="New playlist name..."
              className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
            />
          </div>
          <div>
            <label htmlFor="new-playlist-desc" className="sr-only">
              Playlist description
            </label>
            <input
              id="new-playlist-desc"
              type="text"
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="Description (optional)"
              className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
            />
          </div>
          {createError && (
            <p role="alert" className="text-xs text-rose-500">
              {createError}
            </p>
          )}
          <button
            type="submit"
            className="neon-bg flex h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition-opacity hover:opacity-90"
          >
            <Plus className="h-4 w-4" />
            <span>Create Playlist</span>
          </button>
        </form>

        <div className="mt-5 flex gap-2.5 overflow-x-auto border-t border-slate-200/80 pt-4 pb-1 lg:flex-col lg:gap-0 lg:divide-y lg:divide-slate-200/70 lg:overflow-visible dark:lg:divide-slate-800/70 dark:border-slate-800/80">
          {playlists.map((pl) => {
            const selected = activePlaylist?.id === pl.id;
            const firstTrack = pl.trackIds.length > 0 ? trackMap.get(pl.trackIds[0]) : undefined;
            return (
              <button
                key={pl.id}
                type="button"
                onClick={() => {
                  onSelectPlaylistId(pl.id);
                  setIsRenaming(false);
                  setSelectedTrackIds(new Set());
                }}
                className={`flex min-h-[56px] min-w-[165px] shrink-0 items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition-colors lg:min-w-0 lg:w-full lg:rounded-none ${
                  selected
                    ? 'neon-bg-soft neon-text lg:rounded-xl'
                    : 'border border-slate-200 text-slate-700 hover:bg-slate-100 lg:border-0 dark:border-slate-800 dark:text-slate-200 dark:hover:bg-slate-800/60'
                }`}
              >
                <div className="h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-slate-900">
                  {firstTrack?.artworkUrl ? (
                    <img
                      src={firstTrack.artworkUrl}
                      alt=""
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-slate-400">
                      <ListMusic className="h-4 w-4" />
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{pl.name}</p>
                  <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                    {pl.trackIds.length} {pl.trackIds.length === 1 ? 'track' : 'tracks'}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Active Playlist Detail */}
      <section className="hull-panel rounded-2xl p-5 lg:col-span-8">
        {!activePlaylist ? (
          <div className="py-16 text-center">
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Create your first playlist on the left to start organizing tracks.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            <div className="flex flex-col justify-between gap-4 border-b border-slate-200/80 pb-4 sm:flex-row sm:items-start dark:border-slate-800/80">
              <div className="min-w-0 flex-1">
                {isRenaming ? (
                  <form onSubmit={handleConfirmRename} className="flex items-center gap-2">
                    <label htmlFor="rename-playlist-input" className="sr-only">
                      Rename playlist
                    </label>
                    <input
                      id="rename-playlist-input"
                      type="text"
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      className="h-10 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
                    />
                    <button
                      type="submit"
                      aria-label="Save playlist name"
                      className="neon-bg flex h-10 w-10 items-center justify-center rounded-xl"
                    >
                      <Check className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsRenaming(false)}
                      aria-label="Cancel rename"
                      className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </form>
                ) : (
                  <>
                    <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-50">
                      {activePlaylist.name}
                    </h2>
                    <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                      {activePlaylist.description || 'Custom streaming rotation'} ·{' '}
                      {activePlaylistTracks.length} tracks
                    </p>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={activePlaylistTracks.length === 0}
                  onClick={() =>
                    onPlayTrack(activePlaylistTracks[0], activePlaylistTracks)
                  }
                  className="neon-bg flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-sm font-semibold disabled:opacity-45 whitespace-nowrap shrink-0"
                >
                  <Play className="h-4 w-4 fill-current" />
                  <span>Play All</span>
                </button>

                {onSmartShuffle && (
                  <button
                    type="button"
                    disabled={activePlaylistTracks.length === 0}
                    onClick={() => onSmartShuffle(activePlaylistTracks)}
                    className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3.5 text-xs font-semibold neon-text hover:opacity-90 disabled:opacity-45 whitespace-nowrap shrink-0"
                  >
                    <Sparkles className="h-4 w-4" />
                    <span>Smart Shuffle</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setShowAddTracks((prev) => !prev)}
                  className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <Plus className="h-4 w-4" />
                  <span>{showAddTracks ? 'Done Adding' : 'Add Tracks'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setRenameDraft(activePlaylist.name);
                    setIsRenaming(true);
                  }}
                  aria-label={`Rename ${activePlaylist.name}`}
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <Edit3 className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={() => setConfirmDeleteId(activePlaylist.id)}
                  aria-label={`Delete ${activePlaylist.name}`}
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-300 text-rose-500 hover:bg-rose-500/10 dark:border-slate-700"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>

            {confirmDeleteId === activePlaylist.id && (
              <div className="flex flex-col justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 sm:flex-row sm:items-center">
                <p className="text-sm text-rose-600 dark:text-rose-300">
                  Delete playlist "{activePlaylist.name}"? Your Drive audio files will not be affected.
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(null)}
                    className="min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onDeletePlaylist(activePlaylist.id);
                      setConfirmDeleteId(null);
                    }}
                    className="min-h-[40px] rounded-lg bg-rose-600 px-3.5 text-xs font-semibold text-white hover:bg-rose-700"
                  >
                    Confirm Delete
                  </button>
                </div>
              </div>
            )}

            {showAddTracks && (
              <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 dark:border-slate-800 dark:bg-slate-950/50">
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Add Multiple Songs or an Entire Folder
                    </p>
                    {batchFeedback && (
                      <span className="font-mono text-xs font-medium neon-text">
                        {batchFeedback}
                      </span>
                    )}
                  </div>

                  {/* Folder Filter Strip */}
                  {folders.length > 0 && (
                    <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                      <button
                        type="button"
                        onClick={() => setPickerFolderId('all')}
                        className={`min-h-[36px] shrink-0 rounded-lg px-3 text-xs font-medium whitespace-nowrap transition-colors ${
                          pickerFolderId === 'all'
                            ? 'neon-bg-soft neon-text border border-current/30'
                            : 'border border-slate-200 bg-white text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
                        }`}
                      >
                        All Folders ({tracks.length})
                      </button>
                      {folders.map((folder) => {
                        const folderCount = tracks.filter((t) => t.folderId === folder.id).length;
                        const active = pickerFolderId === folder.id;
                        return (
                          <button
                            key={folder.id}
                            type="button"
                            onClick={() => {
                              setPickerFolderId(folder.id);
                              setQuickFolderId(folder.id);
                            }}
                            className={`min-h-[36px] shrink-0 rounded-lg px-3 text-xs font-medium whitespace-nowrap transition-colors ${
                              active
                                ? 'neon-bg-soft neon-text border border-current/30'
                                : 'border border-slate-200 bg-white text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
                            }`}
                          >
                            {folder.name} ({folderCount})
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Quick Add Entire Folder Bar */}
                  {folders.length > 0 && (
                    <div className="flex flex-col gap-2 rounded-xl border border-slate-200/80 bg-white/70 p-2.5 sm:flex-row sm:items-center dark:border-slate-800/80 dark:bg-slate-900/60">
                      {!pickerFolder && (
                        <div className="flex-1">
                          <label htmlFor="quick-add-folder-select" className="sr-only">
                            Select folder to add all songs
                          </label>
                          <select
                            id="quick-add-folder-select"
                            value={resolvedQuickFolder?.id || ''}
                            onChange={(e) => setQuickFolderId(e.target.value)}
                            className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          >
                            {folders.map((folder) => {
                              const folderCount = tracks.filter((t) => t.folderId === folder.id).length;
                              return (
                                <option key={folder.id} value={folder.id}>
                                  {folder.name} ({folderCount} songs)
                                </option>
                              );
                            })}
                          </select>
                        </div>
                      )}
                      <button
                        type="button"
                        disabled={
                          pickerFolder
                            ? pickerFilteredTracks.length === 0
                            : !resolvedQuickFolder || tracks.filter((t) => t.folderId === resolvedQuickFolder.id).length === 0
                        }
                        onClick={handleAddEntireFolder}
                        className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3.5 text-xs font-semibold neon-text hover:opacity-90 disabled:opacity-40 whitespace-nowrap shrink-0"
                      >
                        <FolderPlus className="h-3.5 w-3.5" />
                        <span>
                          {pickerFolder
                            ? `Add Entire Folder (${pickerFilteredTracks.length})`
                            : resolvedQuickFolder
                              ? `Add Entire Folder "${resolvedQuickFolder.name}"`
                              : 'Add Entire Folder'}
                        </span>
                      </button>
                    </div>
                  )}

                  {/* Search Input */}
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <label htmlFor="playlist-track-picker-search" className="sr-only">
                      Search tracks to add
                    </label>
                    <input
                      id="playlist-track-picker-search"
                      type="search"
                      value={pickerQuery}
                      onChange={(e) => setPickerQuery(e.target.value)}
                      placeholder="Search songs or artist..."
                      className="h-10 w-full rounded-xl border border-slate-300 bg-white pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>

                  {/* Multi-select Toolbar */}
                  {pickerFilteredTracks.length > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-y border-slate-200/80 py-2 dark:border-slate-800/80">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleSelectAllVisible}
                          className="min-h-[34px] rounded-lg border border-slate-300 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                        >
                          Select All ({pickerFilteredTracks.length})
                        </button>
                        {selectedTrackIds.size > 0 && (
                          <button
                            type="button"
                            onClick={handleClearSelection}
                            className="min-h-[34px] rounded-lg px-2 text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100"
                          >
                            Clear ({selectedTrackIds.size})
                          </button>
                        )}
                      </div>

                      <button
                        type="button"
                        disabled={selectedTrackIds.size === 0}
                        onClick={handleAddSelectedTracks}
                        className="neon-bg flex min-h-[36px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold disabled:opacity-40 whitespace-nowrap"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>Add Selected ({selectedTrackIds.size})</span>
                      </button>
                    </div>
                  )}

                  {/* Track Checkbox List */}
                  {tracks.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                      Mount a Google Drive folder in the Library tab first to add tracks here.
                    </p>
                  ) : pickerFilteredTracks.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                      No songs match your filter.
                    </p>
                  ) : (
                    <div className="grid max-h-64 grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2">
                      {pickerFilteredTracks.map((track) => {
                        const checked = selectedTrackIds.has(track.id);
                        const alreadyInPlaylist = activePlaylistTrackIdSet.has(track.id);
                        return (
                          <div
                            key={track.id}
                            className={`flex min-h-[46px] items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 transition-colors ${
                              checked
                                ? 'neon-bg-soft border-current/40'
                                : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => toggleSelectTrack(track.id)}
                              aria-pressed={checked}
                              className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                            >
                              {checked ? (
                                <CheckSquare className="h-4 w-4 shrink-0 neon-text" />
                              ) : (
                                <Square className="h-4 w-4 shrink-0 text-slate-400" />
                              )}
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                                  {track.title}
                                </p>
                                <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                                  {track.artist} · {track.folderName}
                                </p>
                              </div>
                            </button>

                            {alreadyInPlaylist && (
                              <span className="shrink-0 font-mono text-[10px] font-semibold neon-text">
                                Added
                              </span>
                            )}

                            <button
                              type="button"
                              onClick={() => {
                                onAddTrackToPlaylist(activePlaylist.id, track.id);
                                showFeedback(`Added "${track.title}"`);
                              }}
                              aria-label={`Quick add ${track.title} to ${activePlaylist.name}`}
                              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:border-cyan-500/60 hover:text-cyan-400 dark:border-slate-700 dark:text-slate-300"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {activePlaylistTracks.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 py-12 text-center dark:border-slate-700">
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  This playlist has no tracks yet. Click "Add Tracks" above or add any track from the Library tab.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                {activePlaylistTracks.map((track, idx) => {
                  const isCurrent = currentTrackId === track.id;
                  return (
                    <div
                      key={`${track.id}-${idx}`}
                      className={`flex items-center justify-between gap-3 py-3 ${
                        isCurrent ? 'neon-bg-soft -mx-2 rounded-xl px-2' : ''
                      }`}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <span className="hidden w-5 text-right font-mono text-xs text-slate-400 sm:inline">
                          {idx + 1}
                        </span>
                        <img
                          src={track.artworkUrl}
                          alt=""
                          referrerPolicy="no-referrer"
                          className="h-11 w-11 shrink-0 rounded-lg object-cover"
                        />
                        <button
                          type="button"
                          onClick={() => onPlayTrack(track, activePlaylistTracks)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <p
                            className={`truncate text-sm font-semibold ${
                              isCurrent ? 'neon-text' : 'text-slate-900 dark:text-slate-100'
                            }`}
                          >
                            {track.title}
                          </p>
                          <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                            {track.artist} · {track.folderName}
                          </p>
                        </button>
                      </div>

                      <div className="flex items-center gap-1">
                        <span className="mr-2 hidden font-mono text-xs text-slate-500 sm:inline">
                          {track.durationSec > 0 ? formatDuration(track.durationSec) : 'Stream'}
                        </span>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => onMoveTrackInPlaylist(activePlaylist.id, idx, idx - 1)}
                          aria-label={`Move ${track.title} up`}
                          className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/70 disabled:opacity-30 dark:text-slate-400 dark:hover:bg-slate-800"
                        >
                          <ArrowUp className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === activePlaylistTracks.length - 1}
                          onClick={() => onMoveTrackInPlaylist(activePlaylist.id, idx, idx + 1)}
                          aria-label={`Move ${track.title} down`}
                          className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/70 disabled:opacity-30 dark:text-slate-400 dark:hover:bg-slate-800"
                        >
                          <ArrowDown className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveTrackFromPlaylist(activePlaylist.id, idx)}
                          aria-label={`Remove ${track.title} from playlist`}
                          className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-slate-500 hover:text-rose-500 dark:text-slate-400"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>
      </div>
    </div>
  );
};
