import React, { memo, useMemo } from 'react';
import {
  ArrowLeft,
  Download,
  Play,
  Plus,
  Shuffle,
  Trash2,
} from 'lucide-react';
import type { Playlist, Track } from '../types/skytunes';
import { formatTotalRuntime } from '../utils/audioMath';
import { resolveTrackArtworkTint } from '../utils/libraryCatalog';
import { ArtworkImg } from './ArtworkImg';
import { VirtualizedTrackList } from './VirtualizedTrackList';

export interface CollectionDetailDescriptor {
  kind: 'album' | 'artist' | 'playlist' | 'folder' | 'mix';
  id: string;
  title: string;
  subtitle: string;
  artworkUrls: string[];
  tracks: Track[];
  canDelete?: boolean;
  canRemoveTracks?: boolean;
  playlistId?: string;
}

interface CollectionDetailViewProps {
  collection: CollectionDetailDescriptor;
  currentTrackId: string | null;
  isPlaying: boolean;
  favorites: Set<string>;
  cachedTrackIds?: Set<string>;
  playlists: Playlist[];
  onBack: () => void;
  onPlayTracks: (tracks: Track[], startIndex?: number, shuffle?: boolean) => void;
  onToggleFavorite: (trackId: string) => void;
  onPlayNext: (track: Track) => void;
  onAddToQueue: (track: Track) => void;
  onAddToPlaylist?: (playlistId: string, trackId: string) => void;
  onDownloadTrack?: (track: Track) => void;
  onDownloadCollection?: (label: string, tracks: Track[]) => void;
  onRemoveTrackFromCollection?: (trackId: string) => void;
  onDeleteCollection?: () => void;
  onAddTracksClick?: () => void;
}

const CollectionDetailViewComponent: React.FC<CollectionDetailViewProps> = ({
  collection,
  currentTrackId,
  isPlaying,
  favorites,
  cachedTrackIds,
  playlists,
  onBack,
  onPlayTracks,
  onToggleFavorite,
  onPlayNext,
  onAddToQueue,
  onAddToPlaylist,
  onDownloadTrack,
  onDownloadCollection,
  onRemoveTrackFromCollection,
  onDeleteCollection,
  onAddTracksClick,
}) => {
  const totalSec = useMemo(
    () => collection.tracks.reduce((sum, t) => sum + (t.durationSec > 0 ? t.durationSec : 0), 0),
    [collection.tracks]
  );

  const runtimeLabel = formatTotalRuntime(totalSec);
  const tint = useMemo(
    () => resolveTrackArtworkTint(collection.tracks[0], '#22D3EE'),
    [collection.tracks]
  );

  const collageUrls = useMemo(() => {
    const unique = Array.from(new Set(collection.artworkUrls.filter(Boolean)));
    return unique.slice(0, 4);
  }, [collection.artworkUrls]);

  const kindLabel =
    collection.kind === 'album'
      ? 'Album'
      : collection.kind === 'artist'
        ? 'Artist'
        : collection.kind === 'playlist'
          ? 'Playlist'
          : collection.kind === 'mix'
            ? 'Smart Mix'
            : 'Folder';

  return (
    <section
      data-testid="collection-detail-view"
      className="st-animate-fade flex flex-col gap-5"
      style={{ ['--artwork-tint-rgb' as string]: tint.rgbTriplet }}
    >
      {/* Artwork-led Hero Header */}
      <div className="st-artwork-wash overflow-hidden rounded-3xl border border-slate-200/80 p-5 sm:p-6 dark:border-white/[0.08]">
        <div className="mb-4 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onBack}
            data-testid="collection-back-btn"
            className="flex min-h-[44px] items-center gap-1.5 rounded-full bg-white/70 px-3.5 text-sm font-semibold text-slate-900 transition-colors hover:bg-white dark:bg-black/35 dark:text-slate-100 dark:hover:bg-black/55"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back</span>
          </button>

          <div className="flex items-center gap-2">
            {onAddTracksClick && (
              <button
                type="button"
                onClick={onAddTracksClick}
                className="flex min-h-[44px] items-center gap-1.5 rounded-full border border-slate-300/80 bg-white/70 px-3.5 text-xs font-semibold text-slate-800 hover:bg-white dark:border-white/10 dark:bg-white/[0.06] dark:text-slate-100 dark:hover:bg-white/[0.12]"
              >
                <Plus className="h-4 w-4" />
                <span>Add Songs</span>
              </button>
            )}
            {onDownloadCollection && collection.tracks.length > 0 && (
              <button
                type="button"
                onClick={() => onDownloadCollection(collection.title, collection.tracks)}
                aria-label={`Download ${collection.title}`}
                className="flex h-11 w-11 items-center justify-center rounded-full border border-slate-300/80 bg-white/70 text-slate-800 hover:bg-white dark:border-white/10 dark:bg-white/[0.06] dark:text-slate-100 dark:hover:bg-white/[0.12]"
              >
                <Download className="h-4 w-4" />
              </button>
            )}
            {collection.canDelete && onDeleteCollection && (
              <button
                type="button"
                onClick={onDeleteCollection}
                aria-label={`Delete ${collection.title}`}
                className="flex h-11 w-11 items-center justify-center rounded-full border border-rose-500/30 bg-rose-500/10 text-rose-500 hover:bg-rose-500/20"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-end">
          {/* Square Cover or 2x2 Collage */}
          <div className="h-44 w-44 shrink-0 overflow-hidden rounded-2xl bg-slate-900 shadow-2xl ring-1 ring-white/15 sm:h-48 sm:w-48">
            {collageUrls.length >= 4 && collection.kind === 'playlist' ? (
              <div className="grid h-full w-full grid-cols-2 grid-rows-2">
                {collageUrls.map((src, i) => (
                  <ArtworkImg
                    key={`${src}-${i}`}
                    src={src}
                    title={collection.title}
                    artist={`Track ${i + 1}`}
                  />
                ))}
              </div>
            ) : (
              <ArtworkImg
                src={collageUrls[0]}
                title={collection.title}
                artist={collection.subtitle}
                eager
              />
            )}
          </div>

          <div className="flex min-w-0 flex-1 flex-col items-center text-center sm:items-start sm:text-left">
            <span className="text-xs font-semibold uppercase tracking-widest text-slate-500 dark:text-slate-400">
              {kindLabel}
            </span>
            <h1 className="mt-1 line-clamp-2 font-display text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl dark:text-white">
              {collection.title}
            </h1>
            <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300">
              {collection.subtitle}
              {' · '}
              {collection.tracks.length} {collection.tracks.length === 1 ? 'song' : 'songs'}
              {runtimeLabel ? ` · ${runtimeLabel}` : ''}
            </p>

            {/* Primary Play / Shuffle CTA */}
            <div className="mt-5 flex w-full flex-wrap items-center justify-center gap-3 sm:w-auto sm:justify-start">
              <button
                type="button"
                disabled={collection.tracks.length === 0}
                onClick={() => onPlayTracks(collection.tracks, 0, false)}
                data-testid="collection-play-all-btn"
                className="neon-bg flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-full px-7 text-sm font-bold shadow-lg transition-transform active:scale-95 disabled:opacity-40 sm:flex-initial"
              >
                <Play className="h-4 w-4 fill-current" />
                <span>Play</span>
              </button>
              <button
                type="button"
                disabled={collection.tracks.length === 0}
                onClick={() => onPlayTracks(collection.tracks, 0, true)}
                data-testid="collection-shuffle-btn"
                className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-full border border-slate-300 bg-white/80 px-6 text-sm font-semibold text-slate-900 transition-colors hover:bg-white disabled:opacity-40 sm:flex-initial dark:border-white/15 dark:bg-white/[0.08] dark:text-white dark:hover:bg-white/[0.14]"
              >
                <Shuffle className="h-4 w-4" />
                <span>Shuffle</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Virtualized Track Rows */}
      <div className="hull-panel rounded-3xl p-2 sm:p-3">
        <VirtualizedTrackList
          tracks={collection.tracks}
          currentTrackId={currentTrackId}
          isPlaying={isPlaying}
          favorites={favorites}
          cachedTrackIds={cachedTrackIds}
          playlists={playlists}
          showIndexNumber
          maxHeightClassName="h-[calc(100dvh-420px)] min-h-[280px]"
          onPlayTrack={(track, list) => {
            const idx = list.findIndex((t) => t.id === track.id);
            onPlayTracks(list, idx >= 0 ? idx : 0, false);
          }}
          onToggleFavorite={onToggleFavorite}
          onPlayNext={onPlayNext}
          onAddToQueue={onAddToQueue}
          onAddToPlaylist={onAddToPlaylist}
          onDownloadTrack={onDownloadTrack}
          onRemoveTrack={collection.canRemoveTracks ? onRemoveTrackFromCollection : undefined}
          emptyState={
            <div className="py-10 text-center">
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                This {kindLabel.toLowerCase()} has no songs yet
              </p>
              {onAddTracksClick && (
                <button
                  type="button"
                  onClick={onAddTracksClick}
                  className="neon-bg mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-full px-5 text-xs font-bold"
                >
                  <Plus className="h-4 w-4" />
                  <span>Add Songs</span>
                </button>
              )}
            </div>
          }
        />
      </div>
    </section>
  );
};

export const CollectionDetailView = memo(CollectionDetailViewComponent);
