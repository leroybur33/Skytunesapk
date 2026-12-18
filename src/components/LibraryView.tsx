import React, { memo, useEffect, useMemo, useState } from 'react';
import {
  Cloud,
  Disc3,
  Download,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Heart,
  ListMusic,
  Play,
  Plus,
  RefreshCw,
  Search,
  Shuffle,
  Sparkles,
  Trash2,
  User,
  X,
} from 'lucide-react';
import type {
  DriveFolderSource,
  LibrarySortMode,
  LibraryStorageScope,
  ListeningStats,
  Playlist,
  Track,
} from '../types/skytunes';
import { formatTotalRuntime } from '../utils/audioMath';
import {
  buildAlbumSummaries,
  buildArtistSummaries,
  getMostPlayedTracks,
  getRecentlyAddedTracks,
} from '../utils/libraryCatalog';
import { sortLibraryTracks } from '../utils/libraryInsights';
import { ArtworkImg } from './ArtworkImg';
import type { CollectionDetailDescriptor } from './CollectionDetailView';
import { VirtualizedTrackList } from './VirtualizedTrackList';

export type LibrarySubTab = 'songs' | 'playlists' | 'albums' | 'artists' | 'folders';

interface LibraryViewProps {
  folders: DriveFolderSource[];
  tracks: Track[];
  playlists: Playlist[];
  favorites: Set<string>;
  stats: ListeningStats;
  cachedTrackIds?: Set<string>;
  currentTrackId: string | null;
  isPlaying: boolean;
  selectedFolderId: string;
  searchQuery: string;
  sortMode: LibrarySortMode;
  initialScrollTop?: number;
  initialSubTab?: LibrarySubTab;
  onSelectFolder: (folderId: string) => void;
  onSearchQueryChange: (q: string) => void;
  onSortModeChange: (mode: LibrarySortMode) => void;
  onScrollTopChange?: (scrollTop: number) => void;
  onPlayTracks: (tracks: Track[], startIndex?: number, shuffle?: boolean) => void;
  onToggleFavorite: (trackId: string) => void;
  onPlayNext: (track: Track) => void;
  onAddToQueue: (track: Track) => void;
  onAddToPlaylist: (playlistId: string, trackId: string) => void;
  onCreatePlaylist: (name: string, description: string) => void;
  onDeletePlaylist: (playlistId: string) => void;
  onRefreshFolder: (folderId: string) => Promise<void>;
  onRemoveFolder: (folderId: string) => void;
  onDownloadTrack: (track: Track) => void;
  onDownloadCollection: (label: string, tracks: Track[]) => void;
  onOpenCollection: (collection: CollectionDetailDescriptor) => void;
  onGoToImport: () => void;
  onOpenPlaylistsManager: () => void;
}

const LibraryViewComponent: React.FC<LibraryViewProps> = ({
  folders,
  tracks,
  playlists,
  favorites,
  stats,
  cachedTrackIds,
  currentTrackId,
  isPlaying,
  selectedFolderId,
  searchQuery,
  sortMode,
  initialScrollTop = 0,
  initialSubTab = 'songs',
  onSelectFolder,
  onSearchQueryChange,
  onSortModeChange,
  onScrollTopChange,
  onPlayTracks,
  onToggleFavorite,
  onPlayNext,
  onAddToQueue,
  onAddToPlaylist,
  onCreatePlaylist,
  onRefreshFolder,
  onRemoveFolder,
  onDownloadTrack,
  onDownloadCollection,
  onOpenCollection,
  onGoToImport,
  onOpenPlaylistsManager,
}) => {
  const [subTab, setSubTab] = useState<LibrarySubTab>(initialSubTab);
  const [storageScope, setStorageScope] = useState<LibraryStorageScope>('all');
  const [localSearch, setLocalSearch] = useState(searchQuery);
  const [refreshingFolderId, setRefreshingFolderId] = useState<string | null>(null);
  const [showCreatePlaylist, setShowCreatePlaylist] = useState(false);
  const [newPlName, setNewPlName] = useState('');

  // Debounce search filter so typing stays 60fps on 1,000+ track libraries
  useEffect(() => {
    setLocalSearch(searchQuery);
  }, [searchQuery]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      if (localSearch !== searchQuery) {
        onSearchQueryChange(localSearch);
      }
    }, 150);
    return () => window.clearTimeout(id);
  }, [localSearch, onSearchQueryChange, searchQuery]);

  const trackMap = useMemo(() => {
    const map = new Map<string, Track>();
    for (const t of tracks) map.set(t.id, t);
    return map;
  }, [tracks]);

  const scopedTracks = useMemo(() => {
    let list = tracks;
    if (selectedFolderId !== 'all') {
      list = list.filter((t) => t.folderId === selectedFolderId);
    }
    if (storageScope === 'device') {
      list = list.filter((t) => t.sourceType === 'local-folder');
    } else if (storageScope === 'cloud') {
      list = list.filter((t) => t.sourceType !== 'local-folder');
    }
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      list = list.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.artist.toLowerCase().includes(q) ||
          t.album.toLowerCase().includes(q) ||
          t.folderName.toLowerCase().includes(q)
      );
    }
    return sortLibraryTracks(list, sortMode, stats.trackPlayCounts);
  }, [searchQuery, selectedFolderId, sortMode, stats.trackPlayCounts, storageScope, tracks]);

  const albums = useMemo(() => buildAlbumSummaries(scopedTracks), [scopedTracks]);
  const artists = useMemo(() => buildArtistSummaries(scopedTracks), [scopedTracks]);

  const totalSec = useMemo(
    () => scopedTracks.reduce((sum, t) => sum + (t.durationSec > 0 ? t.durationSec : 0), 0),
    [scopedTracks]
  );

  const favoriteTracks = useMemo(
    () => tracks.filter((t) => favorites.has(t.id)),
    [tracks, favorites]
  );
  const mostPlayedTracks = useMemo(
    () => getMostPlayedTracks(tracks, stats, 40),
    [tracks, stats]
  );
  const recentlyAddedTracks = useMemo(() => getRecentlyAddedTracks(tracks, 40), [tracks]);

  const handleQuickCreatePlaylist = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPlName.trim()) return;
    onCreatePlaylist(newPlName.trim(), '');
    setNewPlName('');
    setShowCreatePlaylist(false);
  };

  const subTabs: { id: LibrarySubTab; label: string; count: number }[] = [
    { id: 'songs', label: 'Songs', count: tracks.length },
    { id: 'playlists', label: 'Playlists', count: playlists.length },
    { id: 'albums', label: 'Albums', count: albums.length },
    { id: 'artists', label: 'Artists', count: artists.length },
    { id: 'folders', label: 'Folders', count: folders.length },
  ];

  return (
    <section data-testid="library-view" className="st-animate-fade flex flex-col gap-5">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl dark:text-white">
            Your Library
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {scopedTracks.length} {scopedTracks.length === 1 ? 'song' : 'songs'}
            {totalSec > 0 ? ` · ${formatTotalRuntime(totalSec)}` : ''}
            {folders.length > 0 ? ` · ${folders.length} ${folders.length === 1 ? 'folder' : 'folders'}` : ''}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {scopedTracks.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => onPlayTracks(scopedTracks, 0, false)}
                data-testid="library-play-all-btn"
                className="neon-bg flex min-h-[44px] items-center gap-1.5 rounded-full px-4 text-xs font-bold shadow-md transition-transform active:scale-95"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>Play</span>
              </button>
              <button
                type="button"
                onClick={() => onPlayTracks(scopedTracks, 0, true)}
                data-testid="library-shuffle-btn"
                className="flex min-h-[44px] items-center gap-1.5 rounded-full border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-white/10 dark:bg-white/[0.06] dark:text-slate-100 dark:hover:bg-white/[0.12]"
              >
                <Shuffle className="h-3.5 w-3.5" />
                <span>Shuffle</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onGoToImport}
            aria-label="Add folder or convert music"
            title="Add folder or convert music"
            className="flex h-11 w-11 items-center justify-center rounded-full border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-white/10 dark:bg-white/[0.06] dark:text-slate-200 dark:hover:bg-white/[0.12]"
          >
            <FolderPlus className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Segmented Category Tabs */}
      <div
        role="tablist"
        aria-label="Library categories"
        className="skytunes-rail -mx-4 flex items-center gap-2 overflow-x-auto px-4 sm:mx-0 sm:px-0"
      >
        {subTabs.map((item) => {
          const active = subTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`library-subtab-${item.id}`}
              onClick={() => setSubTab(item.id)}
              className={`flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-full px-4 text-xs font-semibold transition-colors ${
                active
                  ? 'neon-bg shadow-sm'
                  : 'border border-slate-300/80 bg-white text-slate-700 hover:bg-slate-100 dark:border-white/[0.08] dark:bg-white/[0.05] dark:text-slate-300 dark:hover:bg-white/[0.1]'
              }`}
            >
              <span>{item.label}</span>
              <span className={`font-mono text-[11px] ${active ? 'opacity-80' : 'opacity-60'}`}>
                {item.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Filter & Sort Controls (for Songs / Albums / Artists) */}
      {(subTab === 'songs' || subTab === 'albums' || subTab === 'artists') && tracks.length > 0 && (
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              inputMode="search"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder={`Filter ${subTab}...`}
              aria-label="Filter library"
              data-testid="library-filter-input"
              className="h-11 w-full rounded-2xl border border-slate-200 bg-white pl-10 pr-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-white/[0.08] dark:bg-[#111520] dark:text-slate-100"
            />
            {localSearch && (
              <button
                type="button"
                onClick={() => {
                  setLocalSearch('');
                  onSearchQueryChange('');
                }}
                aria-label="Clear filter"
                className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {/* Scope Filter */}
            <div className="flex rounded-2xl border border-slate-200 bg-white p-1 dark:border-white/[0.08] dark:bg-[#111520]">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'device', label: 'Device' },
                  { id: 'cloud', label: 'Cloud' },
                ] as const
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setStorageScope(s.id)}
                  className={`min-h-[34px] rounded-xl px-3 text-xs font-semibold transition-colors ${
                    storageScope === s.id
                      ? 'neon-bg'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            {subTab === 'songs' && (
              <select
                value={sortMode}
                onChange={(e) => onSortModeChange(e.target.value as LibrarySortMode)}
                aria-label="Sort songs"
                data-testid="library-sort-select"
                className="skytunes-select h-11 rounded-2xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 focus:border-cyan-500 focus:outline-none dark:border-white/[0.08] dark:bg-[#111520] dark:text-slate-200"
              >
                <option value="default">Default Order</option>
                <option value="title-asc">Title (A–Z)</option>
                <option value="artist-asc">Artist (A–Z)</option>
                <option value="date-added">Recently Added</option>
                <option value="most-played">Most Played</option>
                <option value="duration-desc">Longest First</option>
              </select>
            )}
          </div>
        </div>
      )}

      {/* Active Folder Filter Banner */}
      {selectedFolderId !== 'all' && subTab === 'songs' && (
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-2.5 text-xs">
          <span className="truncate font-semibold text-slate-800 dark:text-cyan-200">
            Folder: {folders.find((f) => f.id === selectedFolderId)?.name || 'Selected Folder'}
          </span>
          <button
            type="button"
            onClick={() => onSelectFolder('all')}
            className="shrink-0 font-bold neon-text hover:underline"
          >
            Show All Folders
          </button>
        </div>
      )}

      {/* SUB-TAB 1: VIRTUALIZED SONGS LIST */}
      {subTab === 'songs' && (
        <div className="hull-panel rounded-3xl p-2 sm:p-3">
          <VirtualizedTrackList
            tracks={scopedTracks}
            currentTrackId={currentTrackId}
            isPlaying={isPlaying}
            favorites={favorites}
            cachedTrackIds={cachedTrackIds}
            playlists={playlists}
            initialScrollTop={initialScrollTop}
            onScrollTopChange={onScrollTopChange}
            onPlayTrack={(track, list) => {
              const idx = list.findIndex((t) => t.id === track.id);
              onPlayTracks(list, idx >= 0 ? idx : 0, false);
            }}
            onToggleFavorite={onToggleFavorite}
            onPlayNext={onPlayNext}
            onAddToQueue={onAddToQueue}
            onAddToPlaylist={onAddToPlaylist}
            onDownloadTrack={onDownloadTrack}
            emptyState={
              <div className="flex flex-col items-center py-10 text-center">
                <Disc3 className="h-10 w-10 text-slate-400" />
                <p className="mt-3 text-sm font-semibold text-slate-800 dark:text-slate-200">
                  {tracks.length === 0 ? 'Your library is empty' : 'No songs match this filter'}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {tracks.length === 0
                    ? 'Add a local music folder, mount a public Google Drive folder, or convert a playlist.'
                    : 'Try clearing your filter or switching between Device and Cloud.'}
                </p>
                {tracks.length === 0 && (
                  <button
                    type="button"
                    onClick={onGoToImport}
                    className="neon-bg mt-4 flex min-h-[44px] items-center gap-2 rounded-full px-5 text-xs font-bold"
                  >
                    <FolderPlus className="h-4 w-4" />
                    <span>Import or Convert Music</span>
                  </button>
                )}
              </div>
            }
          />
        </div>
      )}

      {/* SUB-TAB 2: PLAYLISTS & SMART MIXES */}
      {subTab === 'playlists' && (
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowCreatePlaylist((v) => !v)}
              data-testid="library-new-playlist-btn"
              className="neon-bg flex min-h-[44px] items-center gap-2 rounded-full px-4 text-xs font-bold"
            >
              <Plus className="h-4 w-4" />
              <span>New Playlist</span>
            </button>
            <button
              type="button"
              onClick={onOpenPlaylistsManager}
              className="flex min-h-[44px] items-center gap-1.5 rounded-full border border-slate-300 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-white/10 dark:text-slate-200 dark:hover:bg-white/[0.06]"
            >
              <ListMusic className="h-4 w-4" />
              <span>Manage &amp; Reorder</span>
            </button>
          </div>

          {showCreatePlaylist && (
            <form
              onSubmit={handleQuickCreatePlaylist}
              className="hull-panel flex items-center gap-2 rounded-2xl p-3"
            >
              <input
                type="text"
                value={newPlName}
                onChange={(e) => setNewPlName(e.target.value)}
                placeholder="Playlist name..."
                autoFocus
                className="h-11 min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-white/10 dark:bg-black/30 dark:text-white"
              />
              <button
                type="submit"
                className="neon-bg h-11 shrink-0 rounded-xl px-4 text-xs font-bold"
              >
                Create
              </button>
            </form>
          )}

          {/* Smart Mixes */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {[
              {
                id: 'smart-favorites',
                title: 'Liked Songs',
                subtitle: `${favoriteTracks.length} songs`,
                tracks: favoriteTracks,
                icon: Heart,
                accent: 'from-rose-600/35 to-rose-950/60',
              },
              {
                id: 'smart-heavy',
                title: 'Most Played',
                subtitle: `${mostPlayedTracks.length} songs`,
                tracks: mostPlayedTracks,
                icon: Sparkles,
                accent: 'from-cyan-600/35 to-slate-900/70',
              },
              {
                id: 'smart-recent',
                title: 'Recently Added',
                subtitle: `${recentlyAddedTracks.length} songs`,
                tracks: recentlyAddedTracks,
                icon: Disc3,
                accent: 'from-indigo-600/35 to-slate-900/70',
              },
            ].map((mix) => {
              const Icon = mix.icon;
              return (
                <button
                  key={mix.id}
                  type="button"
                  onClick={() =>
                    onOpenCollection({
                      kind: 'mix',
                      id: mix.id,
                      title: mix.title,
                      subtitle: 'Smart Mix',
                      artworkUrls: mix.tracks.slice(0, 4).map((t) => t.artworkUrl),
                      tracks: mix.tracks,
                    })
                  }
                  className={`flex items-center gap-3.5 rounded-2xl border border-slate-200/80 bg-gradient-to-br ${mix.accent} p-4 text-left transition-transform active:scale-[0.985] dark:border-white/[0.08]`}
                >
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-black/30 text-white">
                    <Icon className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate font-display text-sm font-bold text-slate-900 dark:text-white">
                      {mix.title}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-300">{mix.subtitle}</p>
                  </div>
                </button>
              );
            })}
          </div>

          {/* User Playlists Grid */}
          {playlists.length === 0 ? (
            <div className="hull-panel rounded-3xl p-8 text-center">
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                No custom playlists yet
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Tap New Playlist above or save your Up Next queue anytime.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-4">
              {playlists.map((pl) => {
                const plTracks = pl.trackIds
                  .map((id) => trackMap.get(id))
                  .filter((t): t is Track => Boolean(t));
                const covers = Array.from(
                  new Set(plTracks.map((t) => t.artworkUrl).filter(Boolean))
                ).slice(0, 4);
                return (
                  <button
                    key={pl.id}
                    type="button"
                    data-testid={`playlist-card-${pl.id}`}
                    onClick={() =>
                      onOpenCollection({
                        kind: 'playlist',
                        id: pl.id,
                        playlistId: pl.id,
                        title: pl.name,
                        subtitle: pl.description || 'Playlist',
                        artworkUrls: covers,
                        tracks: plTracks,
                        canDelete: true,
                        canRemoveTracks: true,
                      })
                    }
                    className="st-card group flex flex-col rounded-2xl p-3 text-left"
                  >
                    <div className="aspect-square w-full overflow-hidden rounded-xl bg-slate-200 dark:bg-slate-800">
                      {covers.length >= 4 ? (
                        <div className="grid h-full w-full grid-cols-2 grid-rows-2">
                          {covers.map((src, idx) => (
                            <ArtworkImg
                              key={`${src}-${idx}`}
                              src={src}
                              title={pl.name}
                              artist={`Track ${idx + 1}`}
                            />
                          ))}
                        </div>
                      ) : (
                        <ArtworkImg
                          src={covers[0]}
                          title={pl.name}
                          artist={pl.description || 'Playlist'}
                          className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                        />
                      )}
                    </div>
                    <p className="mt-2.5 truncate text-sm font-bold text-slate-900 dark:text-white">
                      {pl.name}
                    </p>
                    <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                      {plTracks.length} {plTracks.length === 1 ? 'song' : 'songs'}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 3: ALBUMS GRID */}
      {subTab === 'albums' && (
        <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-4">
          {albums.map((album) => {
            const albumTracks = album.trackIds
              .map((id) => trackMap.get(id))
              .filter((t): t is Track => Boolean(t));
            return (
              <button
                key={album.id}
                type="button"
                data-testid="album-card"
                onClick={() =>
                  onOpenCollection({
                    kind: 'album',
                    id: album.id,
                    title: album.name,
                    subtitle: album.artist,
                    artworkUrls: [album.artworkUrl],
                    tracks: albumTracks,
                  })
                }
                className="st-card group flex flex-col rounded-2xl p-3 text-left"
              >
                <div className="aspect-square w-full overflow-hidden rounded-xl bg-slate-200 dark:bg-slate-800">
                  <ArtworkImg
                    src={album.artworkUrl}
                    title={album.name}
                    artist={album.artist}
                    className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                  />
                </div>
                <p className="mt-2.5 truncate text-sm font-bold text-slate-900 dark:text-white">
                  {album.name}
                </p>
                <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                  {album.artist} · {album.trackCount}
                </p>
              </button>
            );
          })}
        </div>
      )}

      {/* SUB-TAB 4: ARTISTS GRID */}
      {subTab === 'artists' && (
        <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-4">
          {artists.map((artist) => {
            const artistTracks = artist.trackIds
              .map((id) => trackMap.get(id))
              .filter((t): t is Track => Boolean(t));
            return (
              <button
                key={artist.id}
                type="button"
                data-testid="artist-card"
                onClick={() =>
                  onOpenCollection({
                    kind: 'artist',
                    id: artist.id,
                    title: artist.name,
                    subtitle: `${artist.albumCount} ${artist.albumCount === 1 ? 'album' : 'albums'}`,
                    artworkUrls: [artist.artworkUrl],
                    tracks: artistTracks,
                  })
                }
                className="st-card group flex flex-col items-center rounded-2xl p-4 text-center"
              >
                <div className="h-28 w-28 overflow-hidden rounded-full bg-slate-200 shadow-md dark:bg-slate-800">
                  <ArtworkImg
                    src={artist.artworkUrl}
                    title={artist.name}
                    artist="Artist"
                    className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.04]"
                  />
                </div>
                <p className="mt-3 w-full truncate text-sm font-bold text-slate-900 dark:text-white">
                  {artist.name}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {artist.trackCount} {artist.trackCount === 1 ? 'song' : 'songs'}
                </p>
              </button>
            );
          })}
        </div>
      )}

      {/* SUB-TAB 5: MOUNTED FOLDERS */}
      {subTab === 'folders' && (
        <div className="flex flex-col gap-3">
          {folders.length === 0 ? (
            <div className="hull-panel flex flex-col items-center rounded-3xl p-10 text-center">
              <FolderOpen className="h-10 w-10 text-slate-400" />
              <p className="mt-3 text-sm font-semibold text-slate-800 dark:text-slate-200">
                No folders mounted yet
              </p>
              <button
                type="button"
                onClick={onGoToImport}
                className="neon-bg mt-4 flex min-h-[44px] items-center gap-2 rounded-full px-5 text-xs font-bold"
              >
                <FolderPlus className="h-4 w-4" />
                <span>Add Device or Drive Folder</span>
              </button>
            </div>
          ) : (
            folders.map((folder) => {
              const fTracks = tracks.filter((t) => t.folderId === folder.id);
              const isLocal = Boolean(folder.localTreeUri || folder.url.startsWith('local://'));
              return (
                <div
                  key={folder.id}
                  className="hull-panel flex items-center justify-between gap-3 rounded-2xl p-4"
                >
                  <button
                    type="button"
                    onClick={() =>
                      onOpenCollection({
                        kind: 'folder',
                        id: folder.id,
                        title: folder.name,
                        subtitle: isLocal ? 'Device Storage' : 'Google Drive Folder',
                        artworkUrls: fTracks.slice(0, 4).map((t) => t.artworkUrl),
                        tracks: fTracks,
                      })
                    }
                    className="flex min-w-0 flex-1 items-center gap-3.5 text-left"
                  >
                    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl neon-bg-soft neon-text">
                      {isLocal ? <HardDrive className="h-5 w-5" /> : <Cloud className="h-5 w-5" />}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-slate-900 dark:text-white">
                        {folder.name}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {fTracks.length} {fTracks.length === 1 ? 'song' : 'songs'} ·{' '}
                        {isLocal ? 'Device' : 'Cloud'}
                      </p>
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-1">
                    {!isLocal && (
                      <button
                        type="button"
                        disabled={refreshingFolderId === folder.id}
                        onClick={async () => {
                          setRefreshingFolderId(folder.id);
                          try {
                            await onRefreshFolder(folder.id);
                          } finally {
                            setRefreshingFolderId(null);
                          }
                        }}
                        aria-label={`Refresh ${folder.name}`}
                        className="flex h-11 w-11 items-center justify-center rounded-full text-slate-500 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-white/10"
                      >
                        <RefreshCw
                          className={`h-4 w-4 ${refreshingFolderId === folder.id ? 'animate-spin' : ''}`}
                        />
                      </button>
                    )}
                    {fTracks.length > 0 && (
                      <button
                        type="button"
                        onClick={() => onDownloadCollection(folder.name, fTracks)}
                        aria-label={`Download all from ${folder.name}`}
                        className="flex h-11 w-11 items-center justify-center rounded-full text-slate-500 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-white/10"
                      >
                        <Download className="h-4 w-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onRemoveFolder(folder.id)}
                      aria-label={`Remove ${folder.name}`}
                      className="flex h-11 w-11 items-center justify-center rounded-full text-slate-500 hover:bg-rose-500/15 hover:text-rose-500 dark:text-slate-400"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
    </section>
  );
};

export const LibraryView = memo(LibraryViewComponent);
