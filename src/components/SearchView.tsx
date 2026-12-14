import React, { memo, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Clock,
  Heart,
  MoreHorizontal,
  Play,
  Search,
  Volume2,
  X,
} from 'lucide-react';
import type {
  LibrarySortMode,
  LibraryStorageScope,
  Track,
} from '../types/skytunes';
import { formatDuration, formatTrackAudioSpecs } from '../utils/audioMath';
import {
  getTrackStorageScope,
  searchLibraryTracks,
  sortLibraryTracks,
} from '../utils/libraryInsights';

const SORT_LABELS: { id: LibrarySortMode; label: string }[] = [
  { id: 'default', label: 'Relevance / Default' },
  { id: 'title-asc', label: 'Title A–Z' },
  { id: 'artist-asc', label: 'Artist A–Z' },
  { id: 'date-added', label: 'Date Added' },
  { id: 'most-played', label: 'Most Played' },
  { id: 'duration-desc', label: 'Duration' },
];

interface SearchViewProps {
  tracks: Track[];
  favoriteTrackIds: string[];
  playCounts: Record<string, number>;
  recentSearches: string[];
  searchQuery: string;
  sortMode: LibrarySortMode;
  currentTrackId: string | null;
  isPlaying: boolean;
  onChangeSearchQuery: (query: string) => void;
  onCommitSearch: (query: string) => void;
  onClearRecentSearches: () => void;
  onChangeSortMode: (mode: LibrarySortMode) => void;
  onPlayTrack: (track: Track, list: Track[]) => void;
  onTogglePlay: () => void;
  onToggleFavorite: (trackId: string) => void;
  onAddToQueue: (track: Track) => void;
  onPlayNext: (track: Track) => void;
  onGoToImport: () => void;
}

const SearchViewComponent: React.FC<SearchViewProps> = ({
  tracks,
  favoriteTrackIds,
  playCounts,
  recentSearches,
  searchQuery,
  sortMode,
  currentTrackId,
  isPlaying,
  onChangeSearchQuery,
  onCommitSearch,
  onClearRecentSearches,
  onChangeSortMode,
  onPlayTrack,
  onTogglePlay,
  onToggleFavorite,
  onAddToQueue,
  onPlayNext,
  onGoToImport,
}) => {
  const [scope, setScope] = useState<LibraryStorageScope>('all');
  const [menuTrackId, setMenuTrackId] = useState<string | null>(null);
  const favoriteSet = useMemo(() => new Set(favoriteTrackIds), [favoriteTrackIds]);

  const scopedTracks = useMemo(() => {
    if (scope === 'all') return tracks;
    return tracks.filter((t) => getTrackStorageScope(t) === scope);
  }, [scope, tracks]);

  const results = useMemo(() => {
    const matched = searchLibraryTracks(scopedTracks, searchQuery, 'all');
    return sortLibraryTracks(matched, sortMode, playCounts);
  }, [playCounts, scopedTracks, searchQuery, sortMode]);

  const menuTrack = useMemo(
    () => (menuTrackId ? tracks.find((t) => t.id === menuTrackId) || null : null),
    [menuTrackId, tracks]
  );

  return (
    <section
      data-testid="search-view"
      className="hull-panel skytunes-gpu-layer flex flex-col gap-3 rounded-2xl p-4 sm:p-5"
    >
      <div className="flex flex-col gap-2.5 border-b border-slate-200/80 pb-3 dark:border-slate-800/80">
        <div className="flex items-center justify-between gap-2">
          <h1 className="font-display text-lg font-bold text-slate-900 dark:text-slate-50">
            Search Library
          </h1>
          <span className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
            {results.length} {results.length === 1 ? 'result' : 'results'}
          </span>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (searchQuery.trim()) onCommitSearch(searchQuery.trim());
          }}
          className="relative"
        >
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <label htmlFor="dedicated-search-input" className="sr-only">
            Search songs, artists, albums, or folders
          </label>
          <input
            id="dedicated-search-input"
            data-testid="dedicated-search-input"
            type="search"
            value={searchQuery}
            onChange={(e) => onChangeSearchQuery(e.target.value)}
            placeholder="Search songs, artists, albums..."
            className="h-12 w-full rounded-xl border border-slate-300 bg-white pl-10 pr-12 text-sm text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onChangeSearchQuery('')}
              aria-label="Clear search query"
              className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </form>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="Search Scope"
            className="grid flex-1 grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1 sm:flex-none dark:bg-slate-900"
          >
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'device', label: 'Device' },
                { id: 'cloud', label: 'Cloud' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={scope === opt.id}
                onClick={() => setScope(opt.id)}
                className={`min-h-[40px] rounded-lg px-3 text-xs font-semibold transition-colors ${
                  scope === opt.id
                    ? 'neon-bg shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="relative flex shrink-0 items-center">
            <ArrowUpDown className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-slate-400" />
            <select
              aria-label="Sort search results"
              value={sortMode}
              onChange={(e) => onChangeSortMode(e.target.value as LibrarySortMode)}
              className="h-10 rounded-xl border border-slate-300 bg-white pl-8 pr-3 text-xs font-semibold text-slate-800 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
            >
              {SORT_LABELS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {recentSearches.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              <Clock className="h-3 w-3" />
              <span>Recent:</span>
            </span>
            {recentSearches.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => onChangeSearchQuery(q)}
                className="min-h-[36px] rounded-lg border border-slate-200 bg-slate-100/80 px-2.5 text-xs font-medium text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
              >
                {q}
              </button>
            ))}
            <button
              type="button"
              onClick={onClearRecentSearches}
              className="ml-auto min-h-[36px] px-2 text-xs font-medium text-slate-400 hover:text-rose-500"
            >
              Clear
            </button>
          </div>
        )}
      </div>

      {tracks.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 px-4 py-12 text-center dark:border-slate-700">
          <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
            No tracks loaded yet.
          </p>
          <button
            type="button"
            onClick={onGoToImport}
            className="neon-bg mt-3 inline-flex min-h-[48px] items-center justify-center rounded-xl px-5 text-xs font-bold"
          >
            Import Music Folder
          </button>
        </div>
      ) : results.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 px-4 py-12 text-center dark:border-slate-700">
          <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
            No songs matched "{searchQuery}".
          </p>
        </div>
      ) : (
        <div className="skytunes-scroll max-h-[58dvh] divide-y divide-slate-200/75 overflow-y-auto rounded-xl border border-slate-200/90 bg-slate-50/70 px-2.5 sm:px-3.5 dark:divide-slate-800/75 dark:border-slate-800/90 dark:bg-slate-950/45">
          {results.slice(0, 120).map((track) => {
            const isActive = currentTrackId === track.id;
            const isFav = favoriteSet.has(track.id);
            const inlineSpecs = track.audioSpecs
              ? formatTrackAudioSpecs(track.audioSpecs)
              : '';
            return (
              <div
                key={track.id}
                className={`skytunes-fast-row flex h-[68px] min-h-[68px] items-center justify-between gap-2 ${
                  isActive ? 'neon-bg-soft -mx-2 rounded-xl px-2' : ''
                }`}
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      if (isActive) onTogglePlay();
                      else {
                        if (searchQuery.trim()) onCommitSearch(searchQuery.trim());
                        onPlayTrack(track, results);
                      }
                    }}
                    aria-label={isActive && isPlaying ? `Pause ${track.title}` : `Play ${track.title}`}
                    className={`relative h-12 w-12 shrink-0 overflow-hidden rounded-xl ${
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
                    <span className="absolute inset-0 flex items-center justify-center bg-black/40 text-white">
                      {isActive && isPlaying ? (
                        <Volume2 className="h-4 w-4" />
                      ) : (
                        <Play className="h-4 w-4 fill-current" />
                      )}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (searchQuery.trim()) onCommitSearch(searchQuery.trim());
                      onPlayTrack(track, results);
                    }}
                    className="flex min-h-[48px] min-w-0 flex-1 flex-col justify-center text-left"
                  >
                    <span
                      className={`truncate text-sm font-semibold ${
                        isActive ? 'neon-text' : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {track.title}
                    </span>
                    <span className="truncate text-xs text-slate-500 dark:text-slate-400">
                      {track.artist} · {track.folderName}
                      {inlineSpecs ? ` · ${inlineSpecs}` : ''}
                    </span>
                  </button>
                </div>

                <div className="flex shrink-0 items-center gap-0.5">
                  <span className="mr-1.5 hidden font-mono text-xs text-slate-500 tabular-nums md:inline dark:text-slate-400">
                    {track.durationSec > 0 ? formatDuration(track.durationSec) : 'Stream'}
                  </span>
                  <button
                    type="button"
                    onClick={() => onToggleFavorite(track.id)}
                    aria-label={isFav ? `Unlike ${track.title}` : `Like ${track.title}`}
                    className={`flex min-h-[48px] min-w-[48px] items-center justify-center rounded-xl ${
                      isFav ? 'text-rose-500' : 'text-slate-400 hover:text-rose-400'
                    }`}
                  >
                    <Heart className={`h-4 w-4 ${isFav ? 'fill-current' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setMenuTrackId(menuTrackId === track.id ? null : track.id)}
                    aria-label={`Queue options for ${track.title}`}
                    className="flex min-h-[48px] min-w-[48px] items-center justify-center rounded-xl text-slate-500 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-slate-800"
                  >
                    <MoreHorizontal className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {menuTrack && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setMenuTrackId(null)}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 pb-safe backdrop-blur-xs sm:items-center sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="hull-panel w-full max-w-sm rounded-t-2xl p-4 shadow-2xl sm:rounded-2xl"
          >
            <div className="mb-3 flex items-center justify-between border-b border-slate-200/80 pb-2 dark:border-slate-800/80">
              <p className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">
                {menuTrack.title}
              </p>
              <button
                type="button"
                onClick={() => setMenuTrackId(null)}
                aria-label="Close track options"
                className="flex min-h-[48px] min-w-[48px] items-center justify-center rounded-xl text-slate-500"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => {
                  onPlayNext(menuTrack);
                  setMenuTrackId(null);
                }}
                className="flex min-h-[48px] w-full items-center justify-center rounded-xl border border-slate-300 text-xs font-semibold text-slate-800 dark:border-slate-700 dark:text-slate-100"
              >
                Play Next
              </button>
              <button
                type="button"
                onClick={() => {
                  onAddToQueue(menuTrack);
                  setMenuTrackId(null);
                }}
                className="flex min-h-[48px] w-full items-center justify-center rounded-xl border border-slate-300 text-xs font-semibold text-slate-800 dark:border-slate-700 dark:text-slate-100"
              >
                Add to End of Queue
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

export const SearchView = memo(SearchViewComponent);
