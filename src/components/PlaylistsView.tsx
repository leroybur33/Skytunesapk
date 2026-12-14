import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  CheckSquare,
  Download,
  Edit3,
  FolderPlus,
  GripVertical,
  ListMusic,
  MoreHorizontal,
  Play,
  Plus,
  Search,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type { BatchDownloadRequest, DriveFolderSource, Playlist, Track } from '../types/skytunes';
import { formatDuration, formatTotalRuntime } from '../utils/audioMath';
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
  onDownloadBatch?: (request: BatchDownloadRequest) => void;
}

const PlaylistsViewComponent: React.FC<PlaylistsViewProps> = ({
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
  onDownloadBatch,
}) => {
  const [showCreateForm, setShowCreateForm] = useState(playlists.length === 0);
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
  const [openSmartMenuId, setOpenSmartMenuId] = useState<string | null>(null);
  const [showHeaderActionsMenu, setShowHeaderActionsMenu] = useState(false);
  const [draggedIdx, setDraggedIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);
  const smartStripRef = useRef<HTMLDivElement | null>(null);
  const headerActionsMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openSmartMenuId && !showHeaderActionsMenu) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (openSmartMenuId && smartStripRef.current && !smartStripRef.current.contains(target)) {
        setOpenSmartMenuId(null);
      }
      if (
        showHeaderActionsMenu &&
        headerActionsMenuRef.current &&
        !headerActionsMenuRef.current.contains(target)
      ) {
        setShowHeaderActionsMenu(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenSmartMenuId(null);
        setShowHeaderActionsMenu(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openSmartMenuId, showHeaderActionsMenu]);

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

  const activePlaylistRuntime = useMemo(() => {
    const total = activePlaylistTracks.reduce((sum, t) => sum + (t.durationSec > 0 ? t.durationSec : 0), 0);
    return formatTotalRuntime(total);
  }, [activePlaylistTracks]);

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
    setShowCreateForm(false);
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
    <div className="flex flex-col gap-4 lg:gap-5">
      {/* Compact Smart Mixes Strip (Horizontal Snap Carousel on Mobile, 4-col Grid on Desktop) */}
      <section className="hull-panel rounded-2xl p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-2">
            <h2 className="flex items-center gap-1.5 font-display text-sm font-bold text-slate-900 sm:text-base dark:text-slate-50">
              <Sparkles className="h-4 w-4 neon-text" />
              <span>Smart Mixes</span>
            </h2>
            <span className="hidden text-xs text-slate-500 sm:inline dark:text-slate-400">
              Auto-updated from favorites, plays, additions, and date
            </span>
          </div>
          {batchFeedback && (
            <span className="font-mono text-xs font-medium neon-text">{batchFeedback}</span>
          )}
        </div>

        <div
          ref={smartStripRef}
          className="skytunes-scroll mt-2 flex snap-x gap-2.5 overflow-x-auto pb-1 lg:grid lg:grid-cols-4 lg:overflow-visible lg:pb-0"
        >
          {smartPlaylists.map((sp) => {
            const hasMoreMenu = Boolean(onSmartShuffle || onCreatePlaylistWithTracks || onDownloadBatch);
            const isMenuOpen = openSmartMenuId === sp.id;
            return (
              <div
                key={sp.id}
                className="relative flex w-[220px] shrink-0 snap-start flex-col justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 p-2.5 sm:p-3 lg:w-auto dark:border-slate-800/80 dark:bg-slate-950/50"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-display text-sm font-bold text-slate-900 dark:text-slate-50">
                      {sp.name}
                    </p>
                    <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {sp.description}
                    </p>
                  </div>
                  <span className="shrink-0 font-mono text-xs font-semibold neon-text tabular-nums">
                    {sp.tracks.length}
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={sp.tracks.length === 0}
                    onClick={() => onPlayTrack(sp.tracks[0], sp.tracks)}
                    className="neon-bg flex min-h-[38px] flex-1 items-center justify-center gap-1 rounded-lg px-2.5 text-xs font-semibold disabled:opacity-40 whitespace-nowrap"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    <span>Play Mix</span>
                  </button>
                  {hasMoreMenu && (
                    <button
                      type="button"
                      disabled={sp.tracks.length === 0}
                      onClick={() => setOpenSmartMenuId((prev) => (prev === sp.id ? null : sp.id))}
                      aria-expanded={isMenuOpen}
                      aria-haspopup="menu"
                      aria-label={`More actions for ${sp.name}`}
                      data-testid={`smart-mix-more-${sp.id}`}
                      className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </button>
                  )}
                </div>

                {isMenuOpen && (
                  <div
                    role="menu"
                    className="absolute right-2 top-[calc(100%-4px)] z-30 w-48 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-900"
                  >
                    {onSmartShuffle && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          onSmartShuffle(sp.tracks);
                          setOpenSmartMenuId(null);
                        }}
                        className="flex min-h-[38px] w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-medium text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-800"
                      >
                        <Sparkles className="h-3.5 w-3.5 neon-text" />
                        <span>Smart Shuffle</span>
                      </button>
                    )}
                    {onCreatePlaylistWithTracks && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          const createdId = onCreatePlaylistWithTracks(
                            `${sp.name} Snapshot`,
                            sp.description,
                            sp.tracks.map((t) => t.id)
                          );
                          onSelectPlaylistId(createdId);
                          showFeedback(`Saved "${sp.name} Snapshot"`);
                          setOpenSmartMenuId(null);
                        }}
                        className="flex min-h-[38px] w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-medium text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-800"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>Save Snapshot</span>
                      </button>
                    )}
                    {onDownloadBatch && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          onDownloadBatch({
                            scope: 'playlist',
                            label: sp.name,
                            tracks: sp.tracks,
                          });
                          setOpenSmartMenuId(null);
                        }}
                        className="flex min-h-[38px] w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-medium text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-800"
                      >
                        <Download className="h-3.5 w-3.5 neon-text" />
                        <span>Download Mix</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Organized Playlist Workspace */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-start lg:gap-5">
        {/* Desktop Sidebar: Bounded Scrollable Playlist Selector (hidden on mobile; mobile uses compact selector inside right panel) */}
        <aside className="hull-panel hidden flex-col gap-3 rounded-2xl p-4 lg:col-span-4 lg:flex">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-50">
                Playlists
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {playlists.length} saved {playlists.length === 1 ? 'mix' : 'mixes'}
              </p>
            </div>
            <button
              type="button"
              data-testid="toggle-new-playlist-btn"
              onClick={() => {
                setShowCreateForm((prev) => !prev);
                setCreateError(null);
              }}
              className={`flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                showCreateForm
                  ? 'border border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
                  : 'neon-bg'
              }`}
            >
              {showCreateForm ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
              <span>{showCreateForm ? 'Close' : 'New Playlist'}</span>
            </button>
          </div>

          {showCreateForm && (
            <form
              onSubmit={handleCreate}
              className="flex flex-col gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-800/80 dark:bg-slate-950/50"
            >
              <div>
                <label htmlFor="new-playlist-name" className="sr-only">
                  New playlist name
                </label>
                <input
                  id="new-playlist-name"
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Playlist name..."
                  className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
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
                  className="h-9 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
                />
              </div>
              {createError && (
                <p role="alert" className="text-xs text-rose-500">
                  {createError}
                </p>
              )}
              <button
                type="submit"
                className="neon-bg flex h-10 items-center justify-center gap-2 rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Create Playlist</span>
              </button>
            </form>
          )}

          <div className="skytunes-scroll flex max-h-[440px] flex-col gap-1 overflow-y-auto rounded-xl border border-slate-200/80 bg-slate-50/60 p-1.5 dark:border-slate-800/80 dark:bg-slate-950/45">
            {playlists.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                No playlists yet. Create one above to get started.
              </p>
            ) : (
              playlists.map((pl) => {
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
                    className={`flex min-h-[52px] w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${
                      selected
                        ? 'neon-bg-soft neon-text font-semibold'
                        : 'text-slate-700 hover:bg-slate-200/60 dark:text-slate-200 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <div className="h-9 w-9 shrink-0 overflow-hidden rounded-lg bg-slate-900">
                      {(() => {
                        const artworks = pl.trackIds
                          .map((id) => trackMap.get(id)?.artworkUrl)
                          .filter((url): url is string => Boolean(url));
                        if (artworks.length >= 4) {
                          return (
                            <div className="grid h-full w-full grid-cols-2 grid-rows-2">
                              {artworks.slice(0, 4).map((url, idx) => (
                                <img
                                  key={idx}
                                  src={url}
                                  alt=""
                                  referrerPolicy="no-referrer"
                                  className="h-full w-full object-cover"
                                />
                              ))}
                            </div>
                          );
                        }
                        if (firstTrack?.artworkUrl) {
                          return (
                            <img
                              src={firstTrack.artworkUrl}
                              alt=""
                              referrerPolicy="no-referrer"
                              className="h-full w-full object-cover"
                            />
                          );
                        }
                        return (
                          <div className="flex h-full w-full items-center justify-center text-slate-400">
                            <ListMusic className="h-4 w-4" />
                          </div>
                        );
                      })()}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold">{pl.name}</p>
                      <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {pl.trackIds.length} {pl.trackIds.length === 1 ? 'track' : 'tracks'}
                      </p>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Main Active Playlist Panel + Bounded Scrollable Song Box */}
        <section className="hull-panel flex flex-col gap-3.5 rounded-2xl p-3.5 sm:p-5 lg:col-span-8">
          {/* Mobile Compact Playlist Selector & New Button */}
          <div className="flex flex-col gap-2 border-b border-slate-200/80 pb-3 lg:hidden dark:border-slate-800/80">
            <div className="flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <ListMusic className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 neon-text" />
                <label htmlFor="mobile-playlist-select" className="sr-only">
                  Select playlist
                </label>
                <select
                  id="mobile-playlist-select"
                  value={activePlaylist?.id || ''}
                  onChange={(e) => {
                    onSelectPlaylistId(e.target.value);
                    setIsRenaming(false);
                    setSelectedTrackIds(new Set());
                  }}
                  disabled={playlists.length === 0}
                  className="h-12 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-xs font-semibold text-slate-800 focus:border-cyan-500 focus:outline-none disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
                >
                  {playlists.length === 0 ? (
                    <option value="">No playlists yet</option>
                  ) : (
                    playlists.map((pl) => (
                      <option key={pl.id} value={pl.id}>
                        {pl.name} ({pl.trackIds.length} tracks)
                      </option>
                    ))
                  )}
                </select>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowCreateForm((prev) => !prev);
                  setCreateError(null);
                }}
                className={`flex h-12 shrink-0 items-center gap-1.5 rounded-xl px-4 text-xs font-semibold whitespace-nowrap ${
                  showCreateForm
                    ? 'border border-slate-300 text-slate-700 dark:border-slate-700 dark:text-slate-200'
                    : 'neon-bg'
                }`}
              >
                {showCreateForm ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                <span>{showCreateForm ? 'Close' : 'New'}</span>
              </button>
            </div>

            {showCreateForm && (
              <form
                onSubmit={handleCreate}
                className="flex flex-col gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-800/80 dark:bg-slate-950/50"
              >
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Playlist name..."
                  aria-label="Mobile new playlist name"
                  className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
                />
                <input
                  type="text"
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="Description (optional)"
                  aria-label="Mobile playlist description"
                  className="h-9 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
                />
                {createError && (
                  <p role="alert" className="text-xs text-rose-500">
                    {createError}
                  </p>
                )}
                <button
                  type="submit"
                  className="neon-bg flex h-10 items-center justify-center gap-2 rounded-xl px-4 text-xs font-semibold"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Create Playlist</span>
                </button>
              </form>
            )}
          </div>

          {!activePlaylist ? (
            <div className="py-14 text-center">
              <p className="text-sm text-slate-600 dark:text-slate-400">
                Create your first playlist to organize songs into mixes.
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-3.5">
              {/* Clean Active Playlist Header & Cohesive Action Toolbar */}
              <div className="flex flex-col gap-2.5 border-b border-slate-200/80 pb-3 dark:border-slate-800/80">
                <div className="min-w-0">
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
                        className="neon-bg flex h-11 w-11 items-center justify-center rounded-xl sm:h-10 sm:w-10"
                      >
                        <Check className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsRenaming(false)}
                        aria-label="Cancel rename"
                        className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-300 text-slate-600 sm:h-10 sm:w-10 dark:border-slate-700 dark:text-slate-300"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </form>
                  ) : (
                    <div className="min-w-0">
                      <h1 className="truncate font-display text-base font-bold text-slate-900 sm:text-xl dark:text-slate-50">
                        {activePlaylist.name}
                      </h1>
                      <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                        {activePlaylist.description || 'Custom rotation'} ·{' '}
                        <span className="font-mono tabular-nums">
                          {activePlaylistTracks.length}{' '}
                          {activePlaylistTracks.length === 1 ? 'track' : 'tracks'}
                          {activePlaylistRuntime ? ` · ${activePlaylistRuntime}` : ''}
                        </span>
                      </p>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                  <button
                    type="button"
                    disabled={activePlaylistTracks.length === 0}
                    onClick={() =>
                      onPlayTrack(activePlaylistTracks[0], activePlaylistTracks)
                    }
                    className="neon-bg flex min-h-[48px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold disabled:opacity-45 whitespace-nowrap shrink-0 sm:min-h-[42px]"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    <span>Play All</span>
                  </button>

                  {onSmartShuffle && (
                    <button
                      type="button"
                      disabled={activePlaylistTracks.length === 0}
                      onClick={() => onSmartShuffle(activePlaylistTracks)}
                      className="flex min-h-[48px] items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3 text-xs font-semibold neon-text hover:opacity-90 disabled:opacity-45 whitespace-nowrap shrink-0 sm:min-h-[42px]"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span className="sm:hidden">Shuffle</span>
                      <span className="hidden sm:inline">Smart Shuffle</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setShowAddTracks((prev) => !prev)}
                    className="flex min-h-[48px] items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 sm:min-h-[42px]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{showAddTracks ? 'Done Adding' : 'Add Tracks'}</span>
                  </button>

                  <div ref={headerActionsMenuRef} className="relative ml-auto">
                    <button
                      type="button"
                      onClick={() => setShowHeaderActionsMenu((v) => !v)}
                      aria-expanded={showHeaderActionsMenu}
                      aria-haspopup="menu"
                      aria-label={`Playlist actions for ${activePlaylist.name}`}
                      data-testid="playlist-actions-menu-btn"
                      className="flex min-h-[48px] min-w-[48px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 sm:min-h-[42px] sm:min-w-[42px]"
                    >
                      <MoreHorizontal className="h-4 w-4" />
                      <span className="hidden sm:inline">More</span>
                    </button>

                    {showHeaderActionsMenu && (
                      <div
                        role="menu"
                        className="absolute right-0 top-[calc(100%+6px)] z-30 w-52 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-900"
                      >
                        {onDownloadBatch && (
                          <button
                            type="button"
                            role="menuitem"
                            disabled={activePlaylistTracks.length === 0}
                            onClick={() => {
                              onDownloadBatch({
                                scope: 'playlist',
                                label: activePlaylist.name,
                                tracks: activePlaylistTracks,
                              });
                              setShowHeaderActionsMenu(false);
                            }}
                            data-testid="download-playlist-btn"
                            className="flex min-h-[40px] w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-45 dark:text-slate-100 dark:hover:bg-slate-800"
                          >
                            <Download className="h-4 w-4 neon-text" />
                            <span>Download Playlist</span>
                          </button>
                        )}
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setRenameDraft(activePlaylist.name);
                            setIsRenaming(true);
                            setShowHeaderActionsMenu(false);
                          }}
                          className="flex min-h-[40px] w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-medium text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-800"
                        >
                          <Edit3 className="h-4 w-4" />
                          <span>Rename Playlist</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setConfirmDeleteId(activePlaylist.id);
                            setShowHeaderActionsMenu(false);
                          }}
                          className="flex min-h-[40px] w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-medium text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
                        >
                          <Trash2 className="h-4 w-4" />
                          <span>Delete Playlist</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {confirmDeleteId === activePlaylist.id && (
                <div className="flex flex-col justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 sm:flex-row sm:items-center">
                  <p className="text-xs font-medium text-rose-600 dark:text-rose-300">
                    Delete playlist "{activePlaylist.name}"? Your audio files will not be affected.
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onDeletePlaylist(activePlaylist.id);
                        setConfirmDeleteId(null);
                      }}
                      className="min-h-[38px] rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700"
                    >
                      Confirm Delete
                    </button>
                  </div>
                </div>
              )}

              {showAddTracks && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 dark:border-slate-800 dark:bg-slate-950/50">
                  <div className="flex flex-col gap-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Add Songs or an Entire Folder
                      </p>
                      {batchFeedback && (
                        <span className="font-mono text-xs font-medium neon-text">
                          {batchFeedback}
                        </span>
                      )}
                    </div>

                    {folders.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPickerFolderId('all')}
                          className={`min-h-[34px] rounded-lg px-2.5 text-xs font-medium transition-colors ${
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
                              className={`min-h-[34px] max-w-[200px] truncate rounded-lg px-2.5 text-xs font-medium transition-colors ${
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

                    {folders.length > 0 && (
                      <div className="flex flex-col gap-2 rounded-xl border border-slate-200/80 bg-white/70 p-2 sm:flex-row sm:items-center dark:border-slate-800/80 dark:bg-slate-900/60">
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
                              : !resolvedQuickFolder ||
                                tracks.filter((t) => t.folderId === resolvedQuickFolder.id).length === 0
                          }
                          onClick={handleAddEntireFolder}
                          className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3 text-xs font-semibold neon-text hover:opacity-90 disabled:opacity-40 whitespace-nowrap shrink-0"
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

                    {pickerFilteredTracks.length > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-y border-slate-200/80 py-1.5 dark:border-slate-800/80">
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
                          className="neon-bg flex min-h-[36px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold disabled:opacity-40 whitespace-nowrap"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>Add Selected ({selectedTrackIds.size})</span>
                        </button>
                      </div>
                    )}

                    {tracks.length === 0 ? (
                      <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                        Mount a folder in the Library or Import tab first to add tracks here.
                      </p>
                    ) : pickerFilteredTracks.length === 0 ? (
                      <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                        No songs match your filter.
                      </p>
                    ) : (
                      <div className="skytunes-scroll grid max-h-52 grid-cols-1 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
                        {pickerFilteredTracks.map((track) => {
                          const checked = selectedTrackIds.has(track.id);
                          const alreadyInPlaylist = activePlaylistTrackIdSet.has(track.id);
                          return (
                            <div
                              key={track.id}
                              className={`flex min-h-[44px] items-center justify-between gap-2 rounded-lg border px-2.5 py-1 transition-colors ${
                                checked
                                  ? 'neon-bg-soft border-current/40'
                                  : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => toggleSelectTrack(track.id)}
                                aria-pressed={checked}
                                className="flex min-w-0 flex-1 items-center gap-2 text-left"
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
                                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:border-cyan-500/60 hover:text-cyan-400 dark:border-slate-700 dark:text-slate-300"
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

              {/* Bounded Scrollable Playlist Song Box */}
              {activePlaylistTracks.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 py-14 text-center dark:border-slate-700">
                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    This playlist has no tracks yet. Click "Add Tracks" above or add any track from the Library tab.
                  </p>
                </div>
              ) : (
                <div
                  data-testid="playlist-scroll-box"
                  className="skytunes-scroll h-[30vh] min-h-[210px] max-h-[500px] overflow-y-auto rounded-xl border border-slate-200/90 bg-slate-50/70 divide-y divide-slate-200/75 px-2.5 sm:h-[40vh] sm:px-3.5 lg:h-[46vh] dark:border-slate-800/90 dark:bg-slate-950/45 dark:divide-slate-800/75"
                >
                  {activePlaylistTracks.map((track, idx) => {
                    const isCurrent = currentTrackId === track.id;
                    const isDropTarget =
                      dragOverIdx === idx && draggedIdx !== null && draggedIdx !== idx;
                    return (
                      <div
                        key={`${track.id}-${idx}`}
                        draggable
                        data-testid={`playlist-track-row-${idx}`}
                        onDragStart={(e) => {
                          setDraggedIdx(idx);
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', String(idx));
                        }}
                        onDragOver={(e) => {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          if (dragOverIdx !== idx) {
                            setDragOverIdx(idx);
                          }
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          const rawFrom = e.dataTransfer.getData('text/plain');
                          const from =
                            draggedIdx !== null
                              ? draggedIdx
                              : rawFrom !== ''
                                ? Number(rawFrom)
                                : -1;
                          if (from >= 0 && from !== idx) {
                            onMoveTrackInPlaylist(activePlaylist.id, from, idx);
                          }
                          setDraggedIdx(null);
                          setDragOverIdx(null);
                        }}
                        onDragEnd={() => {
                          setDraggedIdx(null);
                          setDragOverIdx(null);
                        }}
                        className={`skytunes-fast-row flex h-[68px] min-h-[68px] items-center justify-between gap-1.5 transition-colors sm:gap-2.5 ${
                          isCurrent ? 'neon-bg-soft -mx-2 rounded-xl px-2' : ''
                        } ${draggedIdx === idx ? 'opacity-50' : ''} ${
                          isDropTarget
                            ? 'ring-2 ring-cyan-400/70 rounded-xl'
                            : ''
                        }`}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
                          <span
                            title="Drag to reorder track"
                            aria-hidden="true"
                            className="flex h-10 w-6 shrink-0 cursor-grab items-center justify-center text-slate-400 active:cursor-grabbing dark:text-slate-500"
                          >
                            <GripVertical className="h-4 w-4" />
                          </span>
                          <span className="hidden w-5 text-right font-mono text-xs text-slate-400 tabular-nums sm:inline">
                            {idx + 1}
                          </span>
                          <img
                            src={track.artworkUrl || '/pwa-192x192.png'}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            referrerPolicy="no-referrer"
                            className="h-12 w-12 shrink-0 rounded-xl object-cover"
                          />
                          <button
                            type="button"
                            onClick={() => onPlayTrack(track, activePlaylistTracks)}
                            className="flex min-h-[48px] min-w-0 flex-1 flex-col justify-center text-left"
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

                        <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
                          <span className="mr-1.5 hidden font-mono text-xs text-slate-500 tabular-nums sm:inline">
                            {track.durationSec > 0 ? formatDuration(track.durationSec) : 'Stream'}
                          </span>
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => onMoveTrackInPlaylist(activePlaylist.id, idx, idx - 1)}
                            aria-label={`Move ${track.title} up`}
                            className="flex min-h-[48px] min-w-[48px] items-center justify-center rounded-xl text-slate-500 hover:bg-slate-200/70 disabled:opacity-30 dark:text-slate-400 dark:hover:bg-slate-800"
                          >
                            <ArrowUp className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === activePlaylistTracks.length - 1}
                            onClick={() => onMoveTrackInPlaylist(activePlaylist.id, idx, idx + 1)}
                            aria-label={`Move ${track.title} down`}
                            className="flex min-h-[48px] min-w-[48px] items-center justify-center rounded-xl text-slate-500 hover:bg-slate-200/70 disabled:opacity-30 dark:text-slate-400 dark:hover:bg-slate-800"
                          >
                            <ArrowDown className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onRemoveTrackFromPlaylist(activePlaylist.id, idx)}
                            aria-label={`Remove ${track.title} from playlist`}
                            className="flex min-h-[48px] min-w-[48px] items-center justify-center rounded-xl text-slate-500 hover:text-rose-500 dark:text-slate-400"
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

export const PlaylistsView = memo(PlaylistsViewComponent);

