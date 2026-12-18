import React, { memo, useMemo } from 'react';
import {
  Activity,
  ArrowUpRight,
  ChevronRight,
  Disc3,
  Download,
  FolderPlus,
  Heart,
  ListMusic,
  Pause,
  Play,
  Shuffle,
  Sparkles,
} from 'lucide-react';
import type {
  DriveFolderSource,
  ListeningStats,
  PlayHistoryEntry,
  Playlist,
  Track,
} from '../types/skytunes';
import {
  buildAlbumSummaries,
  getMostPlayedTracks,
  getRecentlyAddedTracks,
  getRecentlyPlayedTracks,
  getTimeOfDayGreeting,
  resolveTrackArtworkTint,
  type AlbumSummary,
} from '../utils/libraryCatalog';
import { ArtworkImg } from './ArtworkImg';
import type { CollectionDetailDescriptor } from './CollectionDetailView';

interface HomeViewProps {
  tracks: Track[];
  folders: DriveFolderSource[];
  playlists: Playlist[];
  favorites: Set<string>;
  history: PlayHistoryEntry[];
  stats: ListeningStats;
  currentTrack: Track | null;
  isPlaying: boolean;
  onPlayTracks: (tracks: Track[], startIndex?: number, shuffle?: boolean) => void;
  onTogglePlay: () => void;
  onOpenNowPlaying: () => void;
  onOpenCollection: (collection: CollectionDetailDescriptor) => void;
  onNavigateTab: (tab: 'library' | 'search' | 'extractor' | 'activity' | 'settings') => void;
}

const HomeViewComponent: React.FC<HomeViewProps> = ({
  tracks,
  folders,
  playlists,
  favorites,
  history,
  stats,
  currentTrack,
  isPlaying,
  onPlayTracks,
  onTogglePlay,
  onOpenNowPlaying,
  onOpenCollection,
  onNavigateTab,
}) => {
  const greeting = useMemo(() => getTimeOfDayGreeting(new Date().getHours()), []);

  const trackMap = useMemo(() => {
    const map = new Map<string, Track>();
    for (const t of tracks) map.set(t.id, t);
    return map;
  }, [tracks]);

  const recentlyPlayed = useMemo(
    () => getRecentlyPlayedTracks(history, trackMap, 12),
    [history, trackMap]
  );

  const recentlyAdded = useMemo(() => getRecentlyAddedTracks(tracks, 12), [tracks]);
  const mostPlayed = useMemo(() => getMostPlayedTracks(tracks, stats, 12), [tracks, stats]);
  const favoriteTracks = useMemo(
    () => tracks.filter((t) => favorites.has(t.id)),
    [tracks, favorites]
  );
  const albums = useMemo(() => buildAlbumSummaries(tracks).slice(0, 12), [tracks]);

  const continueTrack = currentTrack || recentlyPlayed[0] || tracks[0] || null;
  const continueTint = useMemo(
    () => resolveTrackArtworkTint(continueTrack, '#22D3EE'),
    [continueTrack]
  );

  // Compact 2-column quick-access grid (Favorites, Most Played, Playlists, Folders — max 6 items)
  const quickTiles = useMemo(() => {
    const tiles: {
      id: string;
      title: string;
      subtitle: string;
      artwork: string;
      collection: CollectionDetailDescriptor;
    }[] = [];

    if (favoriteTracks.length > 0) {
      tiles.push({
        id: 'mix-favorites',
        title: 'Liked Songs',
        subtitle: `${favoriteTracks.length} songs`,
        artwork: favoriteTracks[0].artworkUrl || '/pwa-192x192.png',
        collection: {
          kind: 'mix',
          id: 'mix-favorites',
          title: 'Liked Songs',
          subtitle: 'Your favorites',
          artworkUrls: favoriteTracks.slice(0, 4).map((t) => t.artworkUrl),
          tracks: favoriteTracks,
        },
      });
    }

    if (mostPlayed.length > 0) {
      tiles.push({
        id: 'mix-most-played',
        title: 'Heavy Rotation',
        subtitle: `${mostPlayed.length} songs`,
        artwork: mostPlayed[0].artworkUrl || '/pwa-192x192.png',
        collection: {
          kind: 'mix',
          id: 'mix-most-played',
          title: 'Heavy Rotation',
          subtitle: 'Most played tracks',
          artworkUrls: mostPlayed.slice(0, 4).map((t) => t.artworkUrl),
          tracks: mostPlayed,
        },
      });
    }

    for (const pl of playlists) {
      if (tiles.length >= 6) break;
      const plTracks = pl.trackIds
        .map((id) => trackMap.get(id))
        .filter((t): t is Track => Boolean(t));
      tiles.push({
        id: pl.id,
        title: pl.name,
        subtitle: `${plTracks.length} ${plTracks.length === 1 ? 'song' : 'songs'}`,
        artwork: plTracks[0]?.artworkUrl || '/pwa-192x192.png',
        collection: {
          kind: 'playlist',
          id: pl.id,
          playlistId: pl.id,
          title: pl.name,
          subtitle: pl.description || 'Playlist',
          artworkUrls: plTracks.slice(0, 4).map((t) => t.artworkUrl),
          tracks: plTracks,
          canDelete: true,
          canRemoveTracks: true,
        },
      });
    }

    for (const folder of folders) {
      if (tiles.length >= 6) break;
      const fTracks = tracks.filter((t) => t.folderId === folder.id);
      if (fTracks.length === 0) continue;
      tiles.push({
        id: `folder-${folder.id}`,
        title: folder.name,
        subtitle: `${fTracks.length} songs`,
        artwork: fTracks[0].artworkUrl || '/pwa-192x192.png',
        collection: {
          kind: 'folder',
          id: folder.id,
          title: folder.name,
          subtitle: folder.localTreeUri ? 'Device Folder' : 'Cloud Folder',
          artworkUrls: fTracks.slice(0, 4).map((t) => t.artworkUrl),
          tracks: fTracks,
        },
      });
    }

    return tiles;
  }, [favoriteTracks, folders, mostPlayed, playlists, trackMap, tracks]);

  const openAlbumDetail = (album: AlbumSummary) => {
    const albumTracks = album.trackIds
      .map((id) => trackMap.get(id))
      .filter((t): t is Track => Boolean(t));
    onOpenCollection({
      kind: 'album',
      id: album.id,
      title: album.name,
      subtitle: album.artist,
      artworkUrls: [album.artworkUrl],
      tracks: albumTracks,
    });
  };

  if (tracks.length === 0) {
    return (
      <section data-testid="home-view" className="st-animate-fade flex flex-col gap-6">
        <header className="flex items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl dark:text-white">
              {greeting}
            </h1>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              Your SkyTunes music space is ready
            </p>
          </div>
        </header>

        <div className="hull-panel flex flex-col items-center rounded-3xl px-6 py-12 text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl neon-bg-soft neon-text">
            <Disc3 className="h-8 w-8" />
          </div>
          <h2 className="mt-5 font-display text-xl font-bold text-slate-900 dark:text-white">
            Bring your music to SkyTunes
          </h2>
          <p className="mt-2 max-w-md text-sm leading-relaxed text-slate-500 dark:text-slate-400">
            Mount a local device folder, link a public Google Drive folder, or convert a YouTube song or playlist directly to your storage.
          </p>
          <div className="mt-6 flex w-full max-w-sm flex-col gap-3 sm:flex-row">
            <button
              type="button"
              onClick={() => onNavigateTab('extractor')}
              className="neon-bg flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-full px-5 text-sm font-bold transition-transform active:scale-95"
            >
              <FolderPlus className="h-4 w-4" />
              <span>Add Folders & Convert</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('library')}
              className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-full border border-slate-300 px-5 text-sm font-semibold text-slate-800 hover:bg-slate-100 dark:border-white/10 dark:text-slate-100 dark:hover:bg-white/[0.06]"
            >
              <ListMusic className="h-4 w-4" />
              <span>Open Library</span>
            </button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section data-testid="home-view" className="st-animate-fade flex flex-col gap-7">
      {/* Clean Header */}
      <header className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate font-display text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl dark:text-white">
            {greeting}
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {tracks.length} {tracks.length === 1 ? 'song' : 'songs'} in your library
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => onPlayTracks(tracks, 0, true)}
            aria-label="Shuffle all library songs"
            className="flex min-h-[44px] items-center gap-1.5 rounded-full border border-slate-300/80 bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100 dark:border-white/10 dark:bg-white/[0.06] dark:text-slate-100 dark:hover:bg-white/[0.12]"
          >
            <Shuffle className="h-3.5 w-3.5 neon-text" />
            <span className="hidden sm:inline">Shuffle All</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('activity')}
            aria-label="Listening Activity & Duplicates"
            title="Listening Activity & Duplicates"
            className="flex h-11 w-11 items-center justify-center rounded-full border border-slate-300/80 bg-white text-slate-700 hover:bg-slate-100 dark:border-white/10 dark:bg-white/[0.06] dark:text-slate-200 dark:hover:bg-white/[0.12]"
          >
            <Activity className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Continue Listening Hero Card */}
      {continueTrack && (
        <div
          data-testid="home-continue-card"
          style={{ ['--artwork-tint-rgb' as string]: continueTint.rgbTriplet }}
          className="st-artwork-wash relative overflow-hidden rounded-3xl border border-slate-200/80 p-4 sm:p-5 dark:border-white/[0.08]"
        >
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => {
                if (currentTrack?.id === continueTrack.id) {
                  onOpenNowPlaying();
                } else {
                  const idx = tracks.findIndex((t) => t.id === continueTrack.id);
                  onPlayTracks(tracks, idx >= 0 ? idx : 0, false);
                }
              }}
              className="relative h-20 w-20 shrink-0 overflow-hidden rounded-2xl bg-slate-900 shadow-lg sm:h-24 sm:w-24"
            >
              <ArtworkImg
                src={continueTrack.artworkUrl}
                title={continueTrack.title}
                artist={continueTrack.artist}
                width={96}
                height={96}
                eager
              />
            </button>

            <button
              type="button"
              onClick={() => {
                if (currentTrack?.id === continueTrack.id) {
                  onOpenNowPlaying();
                } else {
                  const idx = tracks.findIndex((t) => t.id === continueTrack.id);
                  onPlayTracks(tracks, idx >= 0 ? idx : 0, false);
                }
              }}
              className="min-w-0 flex-1 text-left"
            >
              <span className="text-[11px] font-semibold uppercase tracking-wider neon-text">
                {currentTrack?.id === continueTrack.id
                  ? isPlaying
                    ? 'Now Playing'
                    : 'Paused'
                  : 'Continue Listening'}
              </span>
              <h2 className="mt-0.5 truncate font-display text-lg font-bold text-slate-900 sm:text-xl dark:text-white">
                {continueTrack.title}
              </h2>
              <p className="truncate text-sm text-slate-600 dark:text-slate-300">
                {continueTrack.artist}
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                if (currentTrack?.id === continueTrack.id) {
                  onTogglePlay();
                } else {
                  const idx = tracks.findIndex((t) => t.id === continueTrack.id);
                  onPlayTracks(tracks, idx >= 0 ? idx : 0, false);
                }
              }}
              aria-label={
                currentTrack?.id === continueTrack.id && isPlaying
                  ? 'Pause playback'
                  : `Play ${continueTrack.title}`
              }
              className="neon-bg flex h-12 w-12 shrink-0 items-center justify-center rounded-full shadow-lg transition-transform active:scale-95"
            >
              {currentTrack?.id === continueTrack.id && isPlaying ? (
                <Pause className="h-5 w-5 fill-current" />
              ) : (
                <Play className="ml-0.5 h-5 w-5 fill-current" />
              )}
            </button>
          </div>
        </div>
      )}

      {/* Quick-Access 2-Column Tiles (Playlists, Liked Songs, Folders) */}
      {quickTiles.length > 0 && (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {quickTiles.map((tile) => (
            <button
              key={tile.id}
              type="button"
              onClick={() => onOpenCollection(tile.collection)}
              className="st-card flex h-14 items-center gap-3 overflow-hidden rounded-xl pr-3 text-left"
            >
              <div className="relative h-14 w-14 shrink-0 bg-slate-200 dark:bg-slate-800">
                <ArtworkImg
                  src={tile.artwork}
                  title={tile.title}
                  artist={tile.subtitle}
                  width={56}
                  height={56}
                />
                {tile.id === 'mix-favorites' && (
                  <span className="absolute inset-0 flex items-center justify-center bg-rose-600/55 text-white">
                    <Heart className="h-5 w-5 fill-current" />
                  </span>
                )}
                {tile.id === 'mix-most-played' && (
                  <span className="absolute inset-0 flex items-center justify-center bg-cyan-600/55 text-white">
                    <Sparkles className="h-5 w-5" />
                  </span>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-bold text-slate-900 sm:text-sm dark:text-slate-100">
                  {tile.title}
                </p>
                <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                  {tile.subtitle}
                </p>
              </div>
            </button>
          ))}
        </div>
      )}

      {/* Recently Played Rail */}
      {recentlyPlayed.length > 0 && (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white">
              Recently Played
            </h2>
            <button
              type="button"
              onClick={() => onNavigateTab('activity')}
              className="flex min-h-[36px] items-center gap-0.5 text-xs font-semibold text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
            >
              <span>History</span>
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
          <div className="skytunes-rail -mx-4 flex gap-3.5 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
            {recentlyPlayed.map((track) => (
              <button
                key={track.id}
                type="button"
                onClick={() => {
                  const idx = recentlyPlayed.findIndex((t) => t.id === track.id);
                  onPlayTracks(recentlyPlayed, idx >= 0 ? idx : 0, false);
                }}
                className="group flex w-36 shrink-0 flex-col text-left sm:w-40"
              >
                <div className="relative aspect-square w-full overflow-hidden rounded-2xl bg-slate-200 shadow-md dark:bg-slate-800">
                  <ArtworkImg
                    src={track.artworkUrl}
                    title={track.title}
                    artist={track.artist}
                    width={160}
                    height={160}
                    className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                  />
                  {currentTrack?.id === track.id && (
                    <span className="neon-bg absolute bottom-2 right-2 flex h-9 w-9 items-center justify-center rounded-full shadow-lg">
                      {isPlaying ? (
                        <Pause className="h-4 w-4 fill-current" />
                      ) : (
                        <Play className="ml-0.5 h-4 w-4 fill-current" />
                      )}
                    </span>
                  )}
                </div>
                <p
                  className={`mt-2 truncate text-sm font-semibold ${
                    currentTrack?.id === track.id
                      ? 'neon-text'
                      : 'text-slate-900 dark:text-slate-100'
                  }`}
                >
                  {track.title}
                </p>
                <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                  {track.artist}
                </p>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Recently Added Rail */}
      {recentlyAdded.length > 0 && (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white">
              Recently Added
            </h2>
            <button
              type="button"
              onClick={() => onNavigateTab('library')}
              className="flex min-h-[36px] items-center gap-0.5 text-xs font-semibold text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
            >
              <span>See all</span>
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
          <div className="skytunes-rail -mx-4 flex gap-3.5 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
            {recentlyAdded.map((track) => (
              <button
                key={track.id}
                type="button"
                onClick={() => {
                  const idx = recentlyAdded.findIndex((t) => t.id === track.id);
                  onPlayTracks(recentlyAdded, idx >= 0 ? idx : 0, false);
                }}
                className="group flex w-36 shrink-0 flex-col text-left sm:w-40"
              >
                <div className="relative aspect-square w-full overflow-hidden rounded-2xl bg-slate-200 shadow-md dark:bg-slate-800">
                  <ArtworkImg
                    src={track.artworkUrl}
                    title={track.title}
                    artist={track.artist}
                    width={160}
                    height={160}
                    className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                  />
                </div>
                <p className="mt-2 truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {track.title}
                </p>
                <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                  {track.artist}
                </p>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Albums Rail */}
      {albums.length > 0 && (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white">
              Albums &amp; Collections
            </h2>
            <button
              type="button"
              onClick={() => onNavigateTab('library')}
              className="flex min-h-[36px] items-center gap-0.5 text-xs font-semibold text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
            >
              <span>Library</span>
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
          <div className="skytunes-rail -mx-4 flex gap-3.5 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
            {albums.map((album) => (
              <button
                key={album.id}
                type="button"
                onClick={() => openAlbumDetail(album)}
                className="group flex w-36 shrink-0 flex-col text-left sm:w-40"
              >
                <div className="relative aspect-square w-full overflow-hidden rounded-2xl bg-slate-200 shadow-md dark:bg-slate-800">
                  <ArtworkImg
                    src={album.artworkUrl}
                    title={album.name}
                    artist={album.artist}
                    width={160}
                    height={160}
                    className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                  />
                </div>
                <p className="mt-2 truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {album.name}
                </p>
                <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                  {album.artist} · {album.trackCount}
                </p>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Compact Add / Convert Banner */}
      <button
        type="button"
        onClick={() => onNavigateTab('extractor')}
        className="st-card flex items-center justify-between gap-4 rounded-2xl p-4 text-left"
      >
        <div className="flex min-w-0 items-center gap-3.5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl neon-bg-soft neon-text">
            <Download className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-bold text-slate-900 dark:text-white">
              Import Folders or Convert Music
            </p>
            <p className="truncate text-xs text-slate-500 dark:text-slate-400">
              Add local folders, Google Drive links, or convert playlists one-by-one
            </p>
          </div>
        </div>
        <ArrowUpRight className="h-5 w-5 shrink-0 text-slate-400" />
      </button>
    </section>
  );
};

export const HomeView = memo(HomeViewComponent);
