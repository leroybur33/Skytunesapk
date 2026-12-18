import React, { memo, useEffect, useMemo, useState } from 'react';
import {
  Clock,
  Disc3,
  FolderPlus,
  Heart,
  ListMusic,
  Play,
  Search,
  User,
  X,
} from 'lucide-react';
import type { LibraryStorageScope, Playlist, Track } from '../types/skytunes';
import { formatDuration } from '../utils/audioMath';
import {
  buildAlbumSummaries,
  buildArtistSummaries,
  groupSearchResults,
} from '../utils/libraryCatalog';
import { ArtworkImg } from './ArtworkImg';
import type { CollectionDetailDescriptor } from './CollectionDetailView';

interface SearchViewProps {
  tracks: Track[];
  playlists: Playlist[];
  favorites: Set<string>;
  currentTrackId: string | null;
  isPlaying: boolean;
  recentSearches: string[];
  onRecordRecentSearch: (q: string) => void;
  onClearRecentSearches: () => void;
  onPlayTrack: (track: Track, list: Track[]) => void;
  onToggleFavorite: (trackId: string) => void;
  onOpenCollection: (collection: CollectionDetailDescriptor) => void;
  onGoToImport: () => void;
}

const SearchViewComponent: React.FC<SearchViewProps> = ({
  tracks,
  playlists,
  favorites,
  currentTrackId,
  isPlaying,
  recentSearches,
  onRecordRecentSearch,
  onClearRecentSearches,
  onPlayTrack,
  onToggleFavorite,
  onOpenCollection,
  onGoToImport,
}) => {
  const [rawQuery, setRawQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [scope, setScope] = useState<LibraryStorageScope>('all');
  const [showAllSongs, setShowAllSongs] = useState(false);

  // Smooth 140ms debounce so typing stays crisp on mobile
  useEffect(() => {
    const id = window.setTimeout(() => {
      setDebouncedQuery(rawQuery);
      setShowAllSongs(false);
    }, 140);
    return () => window.clearTimeout(id);
  }, [rawQuery]);

  const scopedTracks = useMemo(() => {
    if (scope === 'device') return tracks.filter((t) => t.sourceType === 'local-folder');
    if (scope === 'cloud') return tracks.filter((t) => t.sourceType !== 'local-folder');
    return tracks;
  }, [scope, tracks]);

  const trackMap = useMemo(() => {
    const m = new Map<string, Track>();
    for (const t of tracks) m.set(t.id, t);
    return m;
  }, [tracks]);

  const albums = useMemo(() => buildAlbumSummaries(scopedTracks), [scopedTracks]);
  const artists = useMemo(() => buildArtistSummaries(scopedTracks), [scopedTracks]);

  const grouped = useMemo(
    () => groupSearchResults(debouncedQuery, scopedTracks, albums, artists, playlists),
    [albums, artists, debouncedQuery, playlists, scopedTracks]
  );

  const hasQuery = debouncedQuery.trim().length > 0;
  const totalMatches =
    grouped.songs.length +
    grouped.albums.length +
    grouped.artists.length +
    grouped.playlists.length;

  const displayedSongs = showAllSongs ? grouped.songs.slice(0, 120) : grouped.songs.slice(0, 8);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = rawQuery.trim();
    if (trimmed) {
      setDebouncedQuery(trimmed);
      onRecordRecentSearch(trimmed);
    }
  };

  return (
    <section data-testid="search-view" className="st-animate-fade flex flex-col gap-5">
      <div>
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl dark:text-white">
          Search
        </h1>
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
          Songs, albums, artists, and playlists across your library
        </p>
      </div>

      {/* Search Bar */}
      <form onSubmit={handleSubmit} className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            inputMode="search"
            value={rawQuery}
            onChange={(e) => setRawQuery(e.target.value)}
            placeholder="What do you want to listen to?"
            aria-label="Search library"
            data-testid="search-input"
            className="h-12 w-full rounded-2xl border border-slate-200 bg-white pl-11 pr-10 text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-white/10 dark:bg-[#111520] dark:text-white"
          />
          {rawQuery && (
            <button
              type="button"
              onClick={() => {
                setRawQuery('');
                setDebouncedQuery('');
              }}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="flex self-start rounded-2xl border border-slate-200 bg-white p-1 dark:border-white/[0.08] dark:bg-[#111520]">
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
              onClick={() => setScope(s.id)}
              className={`min-h-[36px] rounded-xl px-3.5 text-xs font-semibold transition-colors ${
                scope === s.id
                  ? 'neon-bg'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
      </form>

      {/* Idle State: Recent Searches & Quick Browse */}
      {!hasQuery && (
        <div className="flex flex-col gap-6">
          {recentSearches.length > 0 && (
            <div className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Recent Searches
                </h2>
                <button
                  type="button"
                  onClick={onClearRecentSearches}
                  className="text-xs font-semibold text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                >
                  Clear
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {recentSearches.map((term) => (
                  <button
                    key={term}
                    type="button"
                    onClick={() => {
                      setRawQuery(term);
                      setDebouncedQuery(term);
                    }}
                    className="flex min-h-[40px] items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-white/[0.08] dark:bg-[#111520] dark:text-slate-200 dark:hover:bg-white/[0.08]"
                  >
                    <Clock className="h-3.5 w-3.5 text-slate-400" />
                    <span>{term}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {artists.length > 0 && (
            <div className="flex flex-col gap-3">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Top Artists in Your Library
              </h2>
              <div className="skytunes-rail -mx-4 flex gap-3.5 overflow-x-auto px-4 sm:mx-0 sm:px-0">
                {artists.slice(0, 10).map((artist) => {
                  const artistTracks = artist.trackIds
                    .map((id) => trackMap.get(id))
                    .filter((t): t is Track => Boolean(t));
                  return (
                    <button
                      key={artist.id}
                      type="button"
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
                      className="flex w-28 shrink-0 flex-col items-center text-center"
                    >
                      <ArtworkImg
                        src={artist.artworkUrl}
                        title={artist.name}
                        artist="Artist"
                        width={96}
                        height={96}
                        className="h-24 w-24 rounded-full object-cover shadow-md"
                      />
                      <p className="mt-2 w-full truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {artist.name}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {tracks.length === 0 && (
            <div className="hull-panel flex flex-col items-center rounded-3xl p-10 text-center">
              <Disc3 className="h-10 w-10 text-slate-400" />
              <p className="mt-3 text-sm font-semibold text-slate-800 dark:text-slate-200">
                Add music to start searching
              </p>
              <button
                type="button"
                onClick={onGoToImport}
                className="neon-bg mt-4 flex min-h-[44px] items-center gap-2 rounded-full px-5 text-xs font-bold"
              >
                <FolderPlus className="h-4 w-4" />
                <span>Import or Convert</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* No Results State */}
      {hasQuery && totalMatches === 0 && (
        <div
          data-testid="search-empty-state"
          className="hull-panel flex flex-col items-center rounded-3xl px-6 py-12 text-center"
        >
          <Search className="h-9 w-9 text-slate-400" />
          <p className="mt-3 text-sm font-bold text-slate-900 dark:text-white">
            No matches for &ldquo;{debouncedQuery.trim()}&rdquo;
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Check your spelling or import new tracks from Device, Drive, or Convert.
          </p>
          <button
            type="button"
            onClick={onGoToImport}
            className="mt-4 flex min-h-[44px] items-center gap-2 rounded-full border border-slate-300 px-5 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-white/10 dark:text-slate-100 dark:hover:bg-white/[0.06]"
          >
            <FolderPlus className="h-4 w-4" />
            <span>Open Convert &amp; Import</span>
          </button>
        </div>
      )}

      {/* Grouped Results */}
      {hasQuery && totalMatches > 0 && (
        <div data-testid="search-grouped-results" className="flex flex-col gap-6">
          {/* Songs Group */}
          {grouped.songs.length > 0 && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Songs <span className="font-mono text-xs text-slate-400">({grouped.songs.length})</span>
                </h2>
                {grouped.songs.length > 8 && !showAllSongs && (
                  <button
                    type="button"
                    onClick={() => setShowAllSongs(true)}
                    className="text-xs font-semibold neon-text hover:underline"
                  >
                    Show all {grouped.songs.length}
                  </button>
                )}
              </div>
              <div className="hull-panel divide-y divide-slate-200/60 rounded-2xl px-2 py-1 dark:divide-white/[0.05]">
                {displayedSongs.map((track) => {
                  const isCurrent = currentTrackId === track.id;
                  const isFav = favorites.has(track.id);
                  return (
                    <div
                      key={track.id}
                      className="flex min-h-[64px] items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-slate-100/70 dark:hover:bg-white/[0.04]"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onRecordRecentSearch(debouncedQuery.trim());
                          onPlayTrack(track, grouped.songs);
                        }}
                        className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      >
                        <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-slate-200 dark:bg-slate-800">
                          <ArtworkImg
                            src={track.artworkUrl}
                            title={track.title}
                            artist={track.artist}
                            width={44}
                            height={44}
                          />
                          {isCurrent && (
                            <span className="absolute inset-0 flex items-center justify-center bg-black/50 text-white">
                              <Play className="h-4 w-4 fill-current" />
                            </span>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p
                            className={`truncate text-sm font-semibold ${
                              isCurrent ? 'neon-text' : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {track.title}
                          </p>
                          <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                            {track.artist} · {track.album || track.folderName}
                          </p>
                        </div>
                      </button>

                      <span className="hidden font-mono text-xs tabular-nums text-slate-400 sm:inline">
                        {track.durationSec > 0 ? formatDuration(track.durationSec) : '--:--'}
                      </span>

                      <button
                        type="button"
                        onClick={() => onToggleFavorite(track.id)}
                        aria-label={isFav ? 'Remove from favorites' : 'Favorite'}
                        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${
                          isFav ? 'text-rose-500' : 'text-slate-400 hover:text-slate-700 dark:hover:text-white'
                        }`}
                      >
                        <Heart className={`h-4 w-4 ${isFav ? 'fill-current' : ''}`} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Albums Group */}
          {grouped.albums.length > 0 && (
            <div className="flex flex-col gap-2.5">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Albums <span className="font-mono text-xs text-slate-400">({grouped.albums.length})</span>
              </h2>
              <div className="skytunes-rail -mx-4 flex gap-3 overflow-x-auto px-4 sm:mx-0 sm:px-0">
                {grouped.albums.slice(0, 12).map((album) => {
                  const albumTracks = album.trackIds
                    .map((id) => trackMap.get(id))
                    .filter((t): t is Track => Boolean(t));
                  return (
                    <button
                      key={album.id}
                      type="button"
                      onClick={() => {
                        onRecordRecentSearch(debouncedQuery.trim());
                        onOpenCollection({
                          kind: 'album',
                          id: album.id,
                          title: album.name,
                          subtitle: album.artist,
                          artworkUrls: [album.artworkUrl],
                          tracks: albumTracks,
                        });
                      }}
                      className="st-card flex w-36 shrink-0 flex-col rounded-2xl p-2.5 text-left"
                    >
                      <ArtworkImg
                        src={album.artworkUrl}
                        title={album.name}
                        artist={album.artist}
                        className="aspect-square w-full rounded-xl object-cover"
                      />
                      <p className="mt-2 truncate text-xs font-bold text-slate-900 dark:text-white">
                        {album.name}
                      </p>
                      <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {album.artist}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Artists Group */}
          {grouped.artists.length > 0 && (
            <div className="flex flex-col gap-2.5">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Artists <span className="font-mono text-xs text-slate-400">({grouped.artists.length})</span>
              </h2>
              <div className="skytunes-rail -mx-4 flex gap-3 overflow-x-auto px-4 sm:mx-0 sm:px-0">
                {grouped.artists.slice(0, 12).map((artist) => {
                  const artistTracks = artist.trackIds
                    .map((id) => trackMap.get(id))
                    .filter((t): t is Track => Boolean(t));
                  return (
                    <button
                      key={artist.id}
                      type="button"
                      onClick={() => {
                        onRecordRecentSearch(debouncedQuery.trim());
                        onOpenCollection({
                          kind: 'artist',
                          id: artist.id,
                          title: artist.name,
                          subtitle: `${artist.albumCount} ${artist.albumCount === 1 ? 'album' : 'albums'}`,
                          artworkUrls: [artist.artworkUrl],
                          tracks: artistTracks,
                        });
                      }}
                      className="st-card flex w-32 shrink-0 flex-col items-center rounded-2xl p-3 text-center"
                    >
                      <div className="h-20 w-20 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                        <ArtworkImg
                          src={artist.artworkUrl}
                          title={artist.name}
                          artist="Artist"
                        />
                      </div>
                      <p className="mt-2 w-full truncate text-xs font-bold text-slate-900 dark:text-white">
                        {artist.name}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {artist.trackCount} songs
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Playlists Group */}
          {grouped.playlists.length > 0 && (
            <div className="flex flex-col gap-2.5">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Playlists{' '}
                <span className="font-mono text-xs text-slate-400">({grouped.playlists.length})</span>
              </h2>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {grouped.playlists.map((pl) => {
                  const plTracks = pl.trackIds
                    .map((id) => trackMap.get(id))
                    .filter((t): t is Track => Boolean(t));
                  return (
                    <button
                      key={pl.id}
                      type="button"
                      onClick={() => {
                        onRecordRecentSearch(debouncedQuery.trim());
                        onOpenCollection({
                          kind: 'playlist',
                          id: pl.id,
                          playlistId: pl.id,
                          title: pl.name,
                          subtitle: pl.description || 'Playlist',
                          artworkUrls: plTracks.slice(0, 4).map((t) => t.artworkUrl),
                          tracks: plTracks,
                          canDelete: true,
                          canRemoveTracks: true,
                        });
                      }}
                      className="st-card flex items-center gap-3 rounded-2xl p-3 text-left"
                    >
                      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl neon-bg-soft neon-text">
                        <ListMusic className="h-5 w-5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-slate-900 dark:text-white">
                          {pl.name}
                        </p>
                        <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                          {plTracks.length} {plTracks.length === 1 ? 'song' : 'songs'}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};

export const SearchView = memo(SearchViewComponent);
