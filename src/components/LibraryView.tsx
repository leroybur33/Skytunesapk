import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowUpDown,
  Check,
  Clock,
  Cloud,
  CopyCheck,
  Download,
  DownloadCloud,
  Edit3,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Heart,
  ListEnd,
  ListPlus,
  ListStart,
  MoreHorizontal,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import type {
  BatchDownloadRequest,
  DriveFolderSource,
  LibrarySortMode,
  LibraryStorageScope,
  Playlist,
  StreamCacheStats,
  Track,
} from '../types/skytunes';
import { formatDuration, formatTrackAudioSpecs } from '../utils/audioMath';
import { formatCacheSizeMb } from '../utils/streamCache';
import {
  findDuplicateTracks,
  getAlphaIndexChar,
  getTrackStorageScope,
  searchLibraryTracks,
  sortLibraryTracks,
} from '../utils/libraryInsights';

const ALPHA_LETTERS = [
  '#', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M',
  'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z',
];

const SORT_LABELS: { id: LibrarySortMode; label: string }[] = [
  { id: 'default', label: 'Default' },
  { id: 'title-asc', label: 'Title A–Z' },
  { id: 'artist-asc', label: 'Artist A–Z' },
  { id: 'date-added', label: 'Date Added' },
  { id: 'most-played', label: 'Most Played' },
  { id: 'duration-desc', label: 'Duration' },
];

interface LibraryViewProps {
  folders: DriveFolderSource[];
  tracks: Track[];
  playlists: Playlist[];
  favoriteTrackIds?: string[];
  playCounts?: Record<string, number>;
  recentSearches?: string[];
  sortMode?: LibrarySortMode;
  currentTrackId: string | null;
  isPlaying: boolean;
  refreshingFolderId: string | null;
  folderError: string | null;
  activeFolderId: string;
  searchQuery: string;
  onChangeFolderId: (folderId: string) => void;
  onChangeSearchQuery: (query: string) => void;
  onCommitSearch?: (query: string) => void;
  onClearRecentSearches?: () => void;
  onChangeSortMode?: (mode: LibrarySortMode) => void;
  onGoToImport: () => void;
  onOpenDuplicates?: () => void;
  onOpenActivity?: () => void;
  onRefreshFolder: (folderId: string) => Promise<void>;
  onRemoveFolder: (folderId: string) => void;
  onPlayTrack: (track: Track, list: Track[]) => void;
  onSmartShuffle?: (list: Track[]) => void;
  onTogglePlay: () => void;
  onToggleFavorite?: (trackId: string) => void;
  onPlayNext?: (track: Track) => void;
  onAddToQueue?: (track: Track) => void;
  onAddTrackToPlaylist: (playlistId: string, trackId: string) => void;
  onAddTracksToPlaylist: (playlistId: string, trackIds: string[]) => number;
  onCreatePlaylistWithTracks: (name: string, description: string, trackIds: string[]) => string;
  onDownloadTrack: (track: Track) => Promise<void>;
  streamCacheStats?: StreamCacheStats;
  streamCacheLimitMb?: number;
  streamCacheEnabled?: boolean;
  onDownloadBatch?: (request: BatchDownloadRequest) => void;
  onUpdateTrackMetadata?: (track: Track, updates: { title: string; artist: string }) => void;
}

const LibraryViewComponent: React.FC<LibraryViewProps> = ({
  folders,
  tracks,
  playlists,
  favoriteTrackIds = [],
  playCounts = {},
  recentSearches = [],
  sortMode = 'default',
  currentTrackId,
  isPlaying,
  refreshingFolderId,
  folderError,
  activeFolderId,
  searchQuery,
  onChangeFolderId,
  onChangeSearchQuery,
  onCommitSearch,
  onClearRecentSearches,
  onChangeSortMode,
  onGoToImport,
  onOpenDuplicates,
  onOpenActivity,
  onRefreshFolder,
  onRemoveFolder,
  onPlayTrack,
  onSmartShuffle,
  onTogglePlay,
  onToggleFavorite,
  onPlayNext,
  onAddToQueue,
  onAddTrackToPlaylist,
  onAddTracksToPlaylist,
  onCreatePlaylistWithTracks,
  onDownloadTrack,
  streamCacheStats = { totalBytes: 0, trackCount: 0, cachedTrackIds: [] },
  streamCacheLimitMb = 500,
  streamCacheEnabled = true,
  onDownloadBatch,
  onUpdateTrackMetadata,
}) => {
  const [playlistMenuTrackId, setPlaylistMenuTrackId] = useState<string | null>(null);
  const [editingTrackMeta, setEditingTrackMeta] = useState<{
    id: string;
    title: string;
    artist: string;
  } | null>(null);
  const [storageScope, setStorageScope] = useState<LibraryStorageScope>('all');
  const [folderMenuOpen, setFolderMenuOpen] = useState(false);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const headerMenuRef = useRef<HTMLDivElement | null>(null);
  const [addedFeedback, setAddedFeedback] = useState<string | null>(null);
  const [searchFocused, setSearchFocused] = useState(false);
  const [visibleCount, setVisibleCount] = useState(80);
  const scrollBoxRef = useRef<HTMLDivElement | null>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    if (!headerMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (headerMenuRef.current && !headerMenuRef.current.contains(e.target as Node)) {
        setHeaderMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setHeaderMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [headerMenuOpen]);

  const favoriteSet = useMemo(() => new Set(favoriteTrackIds), [favoriteTrackIds]);

  const activeFolder = useMemo(
    () => folders.find((f) => f.id === activeFolderId) || null,
    [folders, activeFolderId]
  );

  const duplicateCount = useMemo(() => {
    const groups = findDuplicateTracks(tracks);
    return groups.reduce((acc, g) => acc + Math.max(0, g.tracks.length - 1), 0);
  }, [tracks]);

  const scopeCounts = useMemo(() => {
    let device = 0;
    let cloud = 0;
    for (const t of tracks) {
      if (getTrackStorageScope(t) === 'device') device++;
      else cloud++;
    }
    return { all: tracks.length, device, cloud };
  }, [tracks]);

  const filteredTracks = useMemo(() => {
    const searched = searchLibraryTracks(tracks, searchQuery, activeFolderId, storageScope);
    return sortLibraryTracks(searched, sortMode, playCounts);
  }, [activeFolderId, playCounts, searchQuery, sortMode, storageScope, tracks]);

  useEffect(() => {
    setVisibleCount(80);
  }, [activeFolderId, searchQuery, sortMode, storageScope]);

  const renderedTracks = useMemo(
    () => filteredTracks.slice(0, visibleCount),
    [filteredTracks, visibleCount]
  );

  useEffect(() => {
    const sentinel = loadMoreSentinelRef.current;
    const root = scrollBoxRef.current;
    if (!sentinel || !root || visibleCount >= filteredTracks.length) return;
    if (typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((prev) => Math.min(filteredTracks.length, prev + 80));
        }
      },
      { root, rootMargin: '220px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [filteredTracks.length, visibleCount]);

  const alphaTargets = useMemo(() => {
    const map = new Map<string, string>();
    for (const track of filteredTracks) {
      const targetStr = sortMode === 'artist-asc' ? track.artist : track.title;
      const ch = getAlphaIndexChar(targetStr);
      if (!map.has(ch)) {
        map.set(ch, track.id);
      }
    }
    return map;
  }, [filteredTracks, sortMode]);

  useEffect(() => {
    if (playlistMenuTrackId) {
      const tr = tracks.find((t) => t.id === playlistMenuTrackId);
      if (tr) {
        setEditingTrackMeta({ id: tr.id, title: tr.title, artist: tr.artist });
      }
    } else {
      setEditingTrackMeta(null);
    }
  }, [playlistMenuTrackId, tracks]);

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

  const handleJumpToLetter = (letter: string) => {
    const trackId = alphaTargets.get(letter);
    if (!trackId) return;
    const targetIdx = filteredTracks.findIndex((t) => t.id === trackId);
    if (targetIdx >= 0 && targetIdx + 20 > visibleCount) {
      setVisibleCount(Math.min(filteredTracks.length, targetIdx + 40));
    }
    window.requestAnimationFrame(() => {
      const rowEl = rowRefs.current[trackId];
      const container = scrollBoxRef.current;
      if (!rowEl || !container) return;
      const targetTop = Math.max(0, rowEl.offsetTop - container.offsetTop - 8);
      container.scrollTo({ top: targetTop, behavior: 'smooth' });
    });
  };

  const handlePlayWithSearchCommit = (track: Track) => {
    if (searchQuery.trim()) {
      onCommitSearch?.(searchQuery.trim());
    }
    onPlayTrack(track, filteredTracks);
  };

  const activeFolderCount = activeFolder
    ? tracks.filter((t) => t.folderId === activeFolder.id).length
    : tracks.length;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-start lg:gap-5">
      {/* Desktop Left Rail: Folder Sources (hidden on mobile to keep Song Box right at top of screen) */}
      <aside className="hull-panel hidden flex-col gap-3 rounded-2xl p-4 lg:col-span-3 lg:flex">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-slate-50">
              Sources
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {folders.length} {folders.length === 1 ? 'folder' : 'folders'} · {tracks.length}{' '}
              {tracks.length === 1 ? 'song' : 'songs'}
            </p>
          </div>

          <button
            type="button"
            onClick={onGoToImport}
            className="flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <DownloadCloud className="h-3.5 w-3.5 neon-text" />
            <span>Import</span>
          </button>
        </div>

        {duplicateCount > 0 && onOpenDuplicates && (
          <button
            type="button"
            onClick={onOpenDuplicates}
            className="flex min-h-[36px] w-full items-center justify-between rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 text-xs font-semibold text-amber-600 hover:opacity-90 dark:text-amber-300"
          >
            <span className="flex items-center gap-1.5">
              <CopyCheck className="h-3.5 w-3.5 shrink-0" />
              <span>{duplicateCount} Duplicate{duplicateCount > 1 ? 's' : ''}</span>
            </span>
            <span className="text-[11px] opacity-80">Review</span>
          </button>
        )}

        <div className="skytunes-scroll flex max-h-[470px] flex-col gap-1 overflow-y-auto rounded-xl border border-slate-200/80 bg-slate-50/60 p-1.5 dark:border-slate-800/80 dark:bg-slate-950/45">
          <button
            type="button"
            onClick={() => onChangeFolderId('all')}
            className={`flex min-h-[40px] w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-medium transition-colors ${
              activeFolderId === 'all'
                ? 'neon-bg-soft neon-text font-semibold'
                : 'text-slate-700 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800/70'
            }`}
          >
            <FolderOpen className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">All Sources ({tracks.length})</span>
          </button>

          {folders.map((folder) => {
            const count = tracks.filter((t) => t.folderId === folder.id).length;
            const active = activeFolderId === folder.id;
            return (
              <div
                key={folder.id}
                className={`flex min-h-[42px] items-center gap-1 rounded-lg px-1.5 transition-colors ${
                  active
                    ? 'neon-bg-soft'
                    : 'hover:bg-slate-200/50 dark:hover:bg-slate-800/60'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onChangeFolderId(folder.id)}
                  title={folder.name}
                  className={`flex min-h-[38px] min-w-0 flex-1 items-center px-1.5 text-left text-xs font-medium ${
                    active ? 'neon-text font-semibold' : 'text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <span className="truncate">{folder.name} ({count})</span>
                </button>

                <div className="flex shrink-0 items-center">
                  {count > 0 && onDownloadBatch && (
                    <button
                      type="button"
                      onClick={() => {
                        const folderTracks = tracks.filter((t) => t.folderId === folder.id);
                        onDownloadBatch({
                          scope: 'folder',
                          label: folder.name,
                          tracks: folderTracks,
                        });
                      }}
                      aria-label={`Download folder ${folder.name}`}
                      title={`Download all ${count} tracks in ${folder.name} at high quality`}
                      className="flex min-h-[36px] min-w-[32px] items-center justify-center rounded-md text-slate-500 hover:text-cyan-500 dark:text-slate-400"
                    >
                      <Download className="h-3.5 w-3.5" />
                    </button>
                  )}
                  {!folder.isBuiltin && (
                    <>
                      {!folder.isSessionOnly && (
                        <button
                          type="button"
                          onClick={() => void onRefreshFolder(folder.id)}
                          aria-label={`Refresh ${folder.name}`}
                          className="flex min-h-[36px] min-w-[32px] items-center justify-center rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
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
                        className="flex min-h-[36px] min-w-[32px] items-center justify-center rounded-md text-slate-500 hover:text-rose-500 dark:text-slate-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </aside>

      {/* Main Catalog Card (Mobile-First + Bounded Scrollable Song Box) */}
      <section className="hull-panel flex flex-col gap-3 rounded-2xl p-3.5 sm:p-5 lg:col-span-9">
        {/* Mobile Compact Source Bar (Only shown on < lg screens so songs stay front-and-center) */}
        <div className="flex flex-col gap-2 border-b border-slate-200/80 pb-3 lg:hidden dark:border-slate-800/80">
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <FolderOpen className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 neon-text" />
              <label htmlFor="mobile-folder-select" className="sr-only">
                Filter by folder
              </label>
              <select
                id="mobile-folder-select"
                value={activeFolderId}
                onChange={(e) => onChangeFolderId(e.target.value)}
                className="h-12 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-xs font-semibold text-slate-800 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
              >
                <option value="all">All Sources ({tracks.length})</option>
                {folders.map((folder) => {
                  const count = tracks.filter((t) => t.folderId === folder.id).length;
                  return (
                    <option key={folder.id} value={folder.id}>
                      {folder.name} ({count})
                    </option>
                  );
                })}
              </select>
            </div>

            {activeFolder && !activeFolder.isBuiltin && (
              <div className="flex shrink-0 items-center gap-1">
                {!activeFolder.isSessionOnly && (
                  <button
                    type="button"
                    onClick={() => void onRefreshFolder(activeFolder.id)}
                    aria-label={`Refresh ${activeFolder.name}`}
                    className="flex h-12 w-12 items-center justify-center rounded-xl border border-slate-300 text-slate-700 dark:border-slate-700 dark:text-slate-200"
                  >
                    <RefreshCw
                      className={`h-4 w-4 ${
                        refreshingFolderId === activeFolder.id ? 'animate-spin' : ''
                      }`}
                    />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onChangeFolderId('all');
                    onRemoveFolder(activeFolder.id);
                  }}
                  aria-label={`Remove folder ${activeFolder.name}`}
                  className="flex h-12 w-12 items-center justify-center rounded-xl border border-slate-300 text-rose-500 dark:border-slate-700"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onGoToImport}
              className="flex h-12 shrink-0 items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <DownloadCloud className="h-4 w-4 neon-text" />
              <span>Import</span>
            </button>

            {(onOpenActivity || onOpenDuplicates) && (
              <button
                type="button"
                onClick={onOpenActivity || onOpenDuplicates}
                aria-label="Open Activity and Insights"
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Activity className="h-4 w-4" />
              </button>
            )}
          </div>

          {duplicateCount > 0 && onOpenDuplicates && (
            <button
              type="button"
              onClick={onOpenDuplicates}
              className="flex min-h-[36px] items-center justify-between rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 text-xs font-semibold text-amber-600 dark:text-amber-300"
            >
              <span className="flex items-center gap-1.5">
                <CopyCheck className="h-3.5 w-3.5" />
                <span>{duplicateCount} Duplicate{duplicateCount > 1 ? 's' : ''} Found</span>
              </span>
              <span className="text-[11px] opacity-80">Review</span>
            </button>
          )}
        </div>

        {folderError && (
          <p role="alert" className="text-xs text-rose-500">
            {folderError}
          </p>
        )}

        {/* Header Row + Quick Actions + Search/Sort */}
        <div className="flex flex-col gap-2.5 border-b border-slate-200/80 pb-3 dark:border-slate-800/80">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                <h1 className="font-display text-base font-bold text-slate-900 sm:text-lg dark:text-slate-50">
                  {activeFolder ? activeFolder.name : 'Music Library'}
                </h1>
                <span
                  data-testid="library-cache-readout"
                  className="font-mono text-[11px] text-slate-500 tabular-nums sm:text-xs dark:text-slate-400"
                >
                  {filteredTracks.length} {filteredTracks.length === 1 ? 'track' : 'tracks'} ·{' '}
                  {streamCacheEnabled
                    ? `${formatCacheSizeMb(streamCacheStats.totalBytes)} / ${streamCacheLimitMb} MB cached`
                    : 'Cache off'}
                </span>
              </div>
              {addedFeedback && (
                <p className="mt-0.5 font-mono text-xs neon-text">{addedFeedback}</p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {filteredTracks.length > 0 && (
                <button
                  type="button"
                  data-testid="library-play-all-btn"
                  onClick={() => onPlayTrack(filteredTracks[0], filteredTracks)}
                  className="neon-bg flex min-h-[48px] items-center gap-1.5 rounded-xl px-4 text-xs font-semibold whitespace-nowrap shrink-0 sm:min-h-[42px]"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  <span>Play All</span>
                </button>
              )}

              {filteredTracks.length > 1 && onSmartShuffle && (
                <button
                  type="button"
                  onClick={() => onSmartShuffle(filteredTracks)}
                  className="flex min-h-[48px] items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3.5 text-xs font-semibold neon-text hover:opacity-90 whitespace-nowrap shrink-0 sm:min-h-[42px]"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span className="sm:hidden">Shuffle</span>
                  <span className="hidden sm:inline">Smart Shuffle</span>
                </button>
              )}

              {(filteredTracks.length > 0 || (tracks.length > 0 && onDownloadBatch)) && (
                <div ref={headerMenuRef} className="relative">
                  <button
                    type="button"
                    data-testid="library-actions-menu-btn"
                    aria-label="Library actions"
                    aria-expanded={headerMenuOpen}
                    aria-haspopup="menu"
                    onClick={() => setHeaderMenuOpen((v) => !v)}
                    className="flex min-h-[48px] min-w-[48px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 sm:min-h-[42px] sm:min-w-[42px]"
                  >
                    <MoreHorizontal className="h-4 w-4" />
                    <span className="hidden sm:inline">Actions</span>
                  </button>

                  {headerMenuOpen && (
                    <div
                      role="menu"
                      aria-label="Library batch actions"
                      className="hull-panel skytunes-gpu-layer absolute right-0 top-full z-40 mt-2 w-60 rounded-2xl p-1.5 shadow-2xl"
                    >
                      {filteredTracks.length > 0 && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setHeaderMenuOpen(false);
                            setFolderMenuOpen(true);
                          }}
                          className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-800"
                        >
                          <ListPlus className="h-4 w-4 neon-text shrink-0" />
                          <span>
                            {activeFolderId === 'all'
                              ? `Add All to Playlist (${filteredTracks.length})`
                              : `Add Folder to Playlist (${filteredTracks.length})`}
                          </span>
                        </button>
                      )}

                      {activeFolderId !== 'all' &&
                        activeFolder &&
                        activeFolderCount > 0 &&
                        onDownloadBatch && (
                          <button
                            type="button"
                            role="menuitem"
                            data-testid="download-folder-btn"
                            onClick={() => {
                              setHeaderMenuOpen(false);
                              const folderTracks = tracks.filter(
                                (t) => t.folderId === activeFolder.id
                              );
                              onDownloadBatch({
                                scope: 'folder',
                                label: activeFolder.name,
                                tracks: folderTracks.length > 0 ? folderTracks : filteredTracks,
                              });
                            }}
                            className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-800"
                          >
                            <Download className="h-4 w-4 neon-text shrink-0" />
                            <span>Download Folder ({activeFolderCount})</span>
                          </button>
                        )}

                      {tracks.length > 0 && onDownloadBatch && (
                        <button
                          type="button"
                          role="menuitem"
                          data-testid="download-library-btn"
                          onClick={() => {
                            setHeaderMenuOpen(false);
                            onDownloadBatch({
                              scope: 'library',
                              label: 'Entire Skytunes Library',
                              tracks,
                            });
                          }}
                          className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-800"
                        >
                          <Download className="h-4 w-4 neon-text shrink-0" />
                          <span>Download Library ({tracks.length})</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Quiet Segmented Storage Scope Switcher: All | Device | Cloud */}
          <div
            className="grid w-full grid-cols-3 items-center gap-1 rounded-xl bg-slate-100 p-1 sm:inline-flex sm:w-auto dark:bg-slate-900/90"
            role="tablist"
            aria-label="Storage Scope"
          >
            <button
              type="button"
              role="tab"
              aria-selected={storageScope === 'all'}
              data-testid="scope-filter-all"
              onClick={() => setStorageScope('all')}
              className={`flex min-h-[36px] items-center justify-center gap-1 rounded-lg px-2 text-[11px] font-semibold transition-colors sm:px-3 sm:text-xs ${
                storageScope === 'all'
                  ? 'neon-bg shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <span className="sm:hidden">All</span>
              <span className="hidden sm:inline">All Tracks</span>
              <span className="font-mono text-[10px] opacity-80 sm:text-[11px]">({scopeCounts.all})</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={storageScope === 'device'}
              data-testid="scope-filter-device"
              onClick={() => setStorageScope('device')}
              className={`flex min-h-[36px] items-center justify-center gap-1 rounded-lg px-2 text-[11px] font-semibold transition-colors sm:px-3 sm:text-xs ${
                storageScope === 'device'
                  ? 'neon-bg shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <HardDrive className="h-3.5 w-3.5 shrink-0" />
              <span className="sm:hidden">Device</span>
              <span className="hidden sm:inline">On Device</span>
              <span className="font-mono text-[10px] opacity-80 sm:text-[11px]">({scopeCounts.device})</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={storageScope === 'cloud'}
              data-testid="scope-filter-cloud"
              onClick={() => setStorageScope('cloud')}
              className={`flex min-h-[36px] items-center justify-center gap-1 rounded-lg px-2 text-[11px] font-semibold transition-colors sm:px-3 sm:text-xs ${
                storageScope === 'cloud'
                  ? 'neon-bg shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <Cloud className="h-3.5 w-3.5 shrink-0" />
              <span className="sm:hidden">Cloud</span>
              <span className="hidden sm:inline">Cloud Storage</span>
              <span className="font-mono text-[10px] opacity-80 sm:text-[11px]">({scopeCounts.cloud})</span>
            </button>
          </div>

          {/* Search + Sort Bar on Single Clean Row */}
          <div className="flex items-center gap-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (searchQuery.trim()) onCommitSearch?.(searchQuery.trim());
              }}
              className="relative min-w-0 flex-1"
            >
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <label htmlFor="library-search" className="sr-only">
                Search songs, artists, albums, folders
              </label>
              <input
                id="library-search"
                type="search"
                value={searchQuery}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => window.setTimeout(() => setSearchFocused(false), 180)}
                onChange={(e) => onChangeSearchQuery(e.target.value)}
                placeholder="Search songs..."
                className="h-10 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-8 text-sm text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onChangeSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </form>

            {onChangeSortMode && (
              <div className="relative flex shrink-0 items-center">
                <ArrowUpDown className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
                <label htmlFor="library-sort-select" className="sr-only">
                  Sort tracks
                </label>
                <select
                  id="library-sort-select"
                  value={sortMode}
                  onChange={(e) => onChangeSortMode(e.target.value as LibrarySortMode)}
                  className="h-10 rounded-xl border border-slate-300 bg-white pl-8 pr-2.5 text-xs font-semibold text-slate-800 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
                >
                  {SORT_LABELS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {(searchFocused || recentSearches.length > 0) && recentSearches.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              <span className="flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <Clock className="h-3 w-3" />
                <span>Recent:</span>
              </span>
              {recentSearches.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => onChangeSearchQuery(q)}
                  className="rounded-lg border border-slate-200 bg-slate-100/80 px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-cyan-500/40 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
                >
                  {q}
                </button>
              ))}
              {onClearRecentSearches && (
                <button
                  type="button"
                  onClick={onClearRecentSearches}
                  className="ml-auto text-[11px] font-medium text-slate-400 hover:text-rose-500"
                >
                  Clear
                </button>
              )}
            </div>
          )}
        </div>

        {/* Bounded Scrollable Song Box */}
        {filteredTracks.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 px-4 py-14 text-center dark:border-slate-700">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              {tracks.length === 0
                ? 'No music folders mounted yet.'
                : 'No audio tracks match the current filter.'}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {tracks.length === 0
                ? 'Open the Import tab to mount any public Google Drive folder, pick a device/cloud folder, or convert music URLs.'
                : 'Clear your search or mount another folder in the Import tab.'}
            </p>
            {tracks.length === 0 && (
              <button
                type="button"
                onClick={onGoToImport}
                className="neon-bg mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90"
              >
                <DownloadCloud className="h-4 w-4" />
                <span>Go to Import</span>
              </button>
            )}
          </div>
        ) : (
          <div className="flex overflow-hidden rounded-xl border border-slate-200/90 bg-slate-50/70 dark:border-slate-800/90 dark:bg-slate-950/45">
            <div
              ref={scrollBoxRef}
              data-testid="library-scroll-box"
              className="skytunes-scroll h-[43vh] min-h-[250px] max-h-[540px] flex-1 overflow-y-auto divide-y divide-slate-200/75 px-2.5 sm:px-3.5 lg:h-[52vh] dark:divide-slate-800/75"
            >
              {renderedTracks.map((track) => {
                const isActive = currentTrackId === track.id;
                const isFav = favoriteSet.has(track.id);
                const plays = playCounts[track.id] || 0;
                const inlineSpecs = track.audioSpecs
                  ? formatTrackAudioSpecs(track.audioSpecs)
                  : '';
                return (
                    <div
                      key={track.id}
                      ref={(el) => {
                        rowRefs.current[track.id] = el;
                      }}
                      className={`skytunes-fast-row flex h-[68px] min-h-[68px] items-center justify-between gap-2 sm:gap-3 ${
                        isActive ? 'neon-bg-soft -mx-2 rounded-xl px-2' : ''
                      }`}
                    >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          if (isActive) onTogglePlay();
                          else handlePlayWithSearchCommit(track);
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
                          src={track.artworkUrl || '/pwa-192x192.png'}
                          alt=""
                          loading="lazy"
                          decoding="async"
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
                            <Volume2 className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            <Play className="h-4 w-4 fill-current" />
                          )}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handlePlayWithSearchCommit(track)}
                        className="flex min-h-[48px] min-w-0 flex-1 flex-col justify-center text-left"
                      >
                        <span
                          className={`block max-w-full truncate text-sm font-semibold ${
                            isActive
                              ? 'neon-text'
                              : 'text-slate-900 hover:underline dark:text-slate-100'
                          }`}
                        >
                          {track.title}
                        </span>
                        <span className="block max-w-full truncate text-xs text-slate-500 dark:text-slate-400">
                          {track.artist}
                          {track.album && track.album !== track.folderName ? ` · ${track.album}` : ''}
                          {` · ${track.folderName}`}
                          {inlineSpecs ? ` · ${inlineSpecs}` : ''}
                          {plays > 0 ? ` · ${plays} plays` : ''}
                          {(track.sourceType === 'local-folder' ||
                            streamCacheStats?.cachedTrackIds?.includes(track.id)) && (
                            <span className="font-semibold text-cyan-600 dark:text-cyan-400">
                              {' '}· Offline Ready
                            </span>
                          )}
                        </span>
                      </button>
                    </div>

                    <div className="relative flex shrink-0 items-center justify-end gap-0.5">
                      <span className="mr-1.5 hidden font-mono text-xs text-slate-500 tabular-nums md:inline dark:text-slate-400">
                        {track.durationSec > 0 ? formatDuration(track.durationSec) : 'Stream'}
                      </span>

                      {onToggleFavorite && (
                        <button
                          type="button"
                          onClick={() => onToggleFavorite(track.id)}
                          aria-label={isFav ? `Unlike ${track.title}` : `Like ${track.title}`}
                          aria-pressed={isFav}
                          className={`flex min-h-[48px] min-w-[48px] items-center justify-center rounded-xl transition-colors ${
                            isFav
                              ? 'text-rose-500'
                              : 'text-slate-400 hover:text-rose-400'
                          }`}
                        >
                          <Heart className={`h-4 w-4 ${isFav ? 'fill-current' : ''}`} />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() =>
                          setPlaylistMenuTrackId(
                            playlistMenuTrackId === track.id ? null : track.id
                          )
                        }
                        aria-label={`Track options for ${track.title}`}
                        title="Queue, Download, Edit Info & Add to Playlist"
                        className="flex min-h-[48px] min-w-[48px] items-center justify-center rounded-xl text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 shrink-0"
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}

              {visibleCount < filteredTracks.length && (
                <div
                  ref={loadMoreSentinelRef}
                  className="flex items-center justify-center py-3"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setVisibleCount((prev) => Math.min(filteredTracks.length, prev + 80))
                    }
                    className="min-h-[38px] rounded-xl border border-slate-300 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    Show More ({filteredTracks.length - visibleCount} remaining)
                  </button>
                </div>
              )}
            </div>

            {filteredTracks.length >= 6 && (
              <nav
                aria-label="Alphabet fast jump"
                className="hidden flex-col items-center justify-between border-l border-slate-200/80 bg-white/50 px-1 py-2 sm:flex dark:border-slate-800/80 dark:bg-slate-900/50"
              >
                {ALPHA_LETTERS.map((letter) => {
                  const hasTarget = alphaTargets.has(letter);
                  return (
                    <button
                      key={letter}
                      type="button"
                      disabled={!hasTarget}
                      onClick={() => handleJumpToLetter(letter)}
                      aria-label={`Jump to ${letter}`}
                      className={`h-4 w-5 font-mono text-[10px] font-semibold leading-none transition-colors ${
                        hasTarget
                          ? 'neon-text cursor-pointer hover:underline'
                          : 'cursor-default text-slate-400/35'
                      }`}
                    >
                      {letter}
                    </button>
                  );
                })}
              </nav>
            )}
          </div>
        )}
      </section>

      {/* Non-clipped Bottom Sheet / Modal for Track Queue & Playlist Assignment */}
      {playlistMenuTrackId && (() => {
        const menuTrack = tracks.find((t) => t.id === playlistMenuTrackId);
        if (!menuTrack) return null;
        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Options for ${menuTrack.title}`}
            onClick={() => setPlaylistMenuTrackId(null)}
            className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 p-0 backdrop-blur-xs sm:items-center sm:p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="hull-panel w-full max-w-md rounded-t-2xl p-4 shadow-2xl sm:rounded-2xl"
            >
              <div className="mb-3 flex items-center justify-between gap-3 border-b border-slate-200/80 pb-2.5 dark:border-slate-800/80">
                <div className="min-w-0">
                  <p className="truncate font-display text-sm font-bold text-slate-900 dark:text-slate-50">
                    {menuTrack.title}
                  </p>
                  <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                    Queue or add to playlist
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPlaylistMenuTrackId(null)}
                  aria-label="Close track options"
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex flex-col gap-1">
                {onPlayNext && (
                  <button
                    type="button"
                    onClick={() => {
                      onPlayNext(menuTrack);
                      setPlaylistMenuTrackId(null);
                      showTempFeedback(`Playing next: ${menuTrack.title}`);
                    }}
                    className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-sm font-medium text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-800"
                  >
                    <ListStart className="h-4 w-4 neon-text" />
                    <span>Play Next</span>
                  </button>
                )}
                {onAddToQueue && (
                  <button
                    type="button"
                    onClick={() => {
                      onAddToQueue(menuTrack);
                      setPlaylistMenuTrackId(null);
                      showTempFeedback(`Queued: ${menuTrack.title}`);
                    }}
                    className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-sm font-medium text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-800"
                  >
                    <ListEnd className="h-4 w-4 neon-text" />
                    <span>Add to Queue</span>
                  </button>
                )}

                {menuTrack.sourceType === 'drive-picker' ? (
                  <button
                    type="button"
                    onClick={() => {
                      setPlaylistMenuTrackId(null);
                      void onDownloadTrack(menuTrack);
                    }}
                    className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl border-b border-slate-200/80 px-3 pb-1 text-left text-sm font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-800/80 dark:text-slate-100 dark:hover:bg-slate-800"
                  >
                    <Download className="h-4 w-4 neon-text" />
                    <span>Download Track Offline</span>
                  </button>
                ) : (
                  <a
                    href={menuTrack.downloadUrl}
                    download={menuTrack.fileName}
                    onClick={() => setPlaylistMenuTrackId(null)}
                    className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl border-b border-slate-200/80 px-3 pb-1 text-left text-sm font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-800/80 dark:text-slate-100 dark:hover:bg-slate-800 no-underline"
                  >
                    <Download className="h-4 w-4 neon-text" />
                    <span>Download Track Offline</span>
                  </a>
                )}

                {/* Track Metadata Editor (Title & Artist) */}
                {editingTrackMeta && editingTrackMeta.id === menuTrack.id && (
                  <div className="my-2 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/40">
                    <div className="flex items-center gap-1.5 pb-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                      <Edit3 className="h-3.5 w-3.5 neon-text" />
                      <span>Edit Song Information</span>
                    </div>
                    <div className="flex flex-col gap-2">
                      <div>
                        <label
                          htmlFor="edit-meta-title"
                          className="block text-[11px] font-medium text-slate-500 dark:text-slate-400"
                        >
                          Song Title
                        </label>
                        <input
                          id="edit-meta-title"
                          type="text"
                          value={editingTrackMeta.title}
                          onChange={(e) =>
                            setEditingTrackMeta((prev) =>
                              prev ? { ...prev, title: e.target.value } : null
                            )
                          }
                          className="mt-0.5 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="edit-meta-artist"
                          className="block text-[11px] font-medium text-slate-500 dark:text-slate-400"
                        >
                          Artist Name
                        </label>
                        <input
                          id="edit-meta-artist"
                          type="text"
                          value={editingTrackMeta.artist}
                          onChange={(e) =>
                            setEditingTrackMeta((prev) =>
                              prev ? { ...prev, artist: e.target.value } : null
                            )
                          }
                          className="mt-0.5 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
                        />
                      </div>
                      <button
                        type="button"
                        data-testid="save-track-metadata-btn"
                        onClick={() => {
                          if (!editingTrackMeta.title.trim()) return;
                          onUpdateTrackMetadata?.(menuTrack, {
                            title: editingTrackMeta.title.trim(),
                            artist: editingTrackMeta.artist.trim(),
                          });
                          showTempFeedback(`Updated: "${editingTrackMeta.title.trim()}"`);
                          setPlaylistMenuTrackId(null);
                        }}
                        className="neon-bg mt-1 flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold"
                      >
                        <Check className="h-3.5 w-3.5" />
                        <span>Save Changes</span>
                      </button>
                    </div>
                  </div>
                )}

                <p className="mt-1 px-3 py-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Add to Playlist
                </p>
                {playlists.length === 0 ? (
                  <p className="px-3 py-2 text-xs text-slate-500">
                    Create a playlist in the Playlists tab first.
                  </p>
                ) : (
                  <div className="skytunes-scroll max-h-52 overflow-y-auto">
                    {playlists.map((pl) => (
                      <button
                        key={pl.id}
                        type="button"
                        onClick={() => handleAssignPlaylist(pl.id, pl.name, menuTrack.id)}
                        className="flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 text-left text-sm font-medium text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-800"
                      >
                        <span className="truncate">{pl.name}</span>
                        <span className="font-mono text-xs text-slate-400">
                          {pl.trackIds.length}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Non-clipped Bottom Sheet / Modal for Bulk Add Filtered Tracks */}
      {folderMenuOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Add tracks to playlist"
          onClick={() => setFolderMenuOpen(false)}
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 p-0 backdrop-blur-xs sm:items-center sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="hull-panel w-full max-w-md rounded-t-2xl p-4 shadow-2xl sm:rounded-2xl"
          >
            <div className="mb-3 flex items-center justify-between gap-3 border-b border-slate-200/80 pb-2.5 dark:border-slate-800/80">
              <p className="font-display text-sm font-bold text-slate-900 dark:text-slate-50">
                Add {filteredTracks.length} tracks to playlist
              </p>
              <button
                type="button"
                onClick={() => setFolderMenuOpen(false)}
                aria-label="Close playlist picker"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={handleCreatePlaylistFromCurrent}
              className="mb-2 flex min-h-[44px] w-full items-center gap-2 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3 text-left text-sm font-semibold neon-text hover:opacity-90"
            >
              <FolderPlus className="h-4 w-4 shrink-0" />
              <span className="truncate">
                New Playlist "{activeFolder ? activeFolder.name : 'All Mounted Tracks'}"
              </span>
            </button>

            {playlists.length === 0 ? (
              <p className="px-2 py-2 text-xs text-slate-500">
                Or create custom playlists in the Playlists tab.
              </p>
            ) : (
              <div className="skytunes-scroll max-h-56 overflow-y-auto">
                {playlists.map((pl) => (
                  <button
                    key={pl.id}
                    type="button"
                    onClick={() => handleAddFilteredToPlaylist(pl.id, pl.name)}
                    className="flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 text-left text-sm font-medium text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-800"
                  >
                    <span className="truncate">{pl.name}</span>
                    <span className="font-mono text-xs text-slate-400">
                      {pl.trackIds.length}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export const LibraryView = memo(LibraryViewComponent);
