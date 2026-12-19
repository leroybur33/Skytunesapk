import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Heart,
  ListEnd,
  ListPlus,
  MoreVertical,
  Play,
  Plus,
  Trash2,
} from 'lucide-react';
import type { Playlist, Track } from '../types/skytunes';
import { formatDuration } from '../utils/audioMath';
import { computeVirtualWindow } from '../utils/libraryCatalog';
import { ArtworkImg } from './ArtworkImg';
import { artworkLoader } from '../utils/artworkLoader';

export const TRACK_ROW_HEIGHT = 68;

interface TrackRowProps {
  track: Track;
  index: number;
  isCurrent: boolean;
  isPlaying: boolean;
  isFavorite: boolean;
  isCached: boolean;
  showIndexNumber?: boolean;
  menuOpen: boolean;
  playlists: Playlist[];
  onPlay: (track: Track) => void;
  onToggleFavorite: (trackId: string) => void;
  onPlayNext: (track: Track) => void;
  onAddToQueue: (track: Track) => void;
  onAddToPlaylist?: (playlistId: string, trackId: string) => void;
  onDownloadTrack?: (track: Track) => void;
  onRemoveTrack?: (trackId: string) => void;
  onToggleMenu: (trackId: string | null) => void;
}

const TrackRowComponent: React.FC<TrackRowProps> = ({
  track,
  index,
  isCurrent,
  isPlaying,
  isFavorite,
  isCached,
  showIndexNumber = false,
  menuOpen,
  playlists,
  onPlay,
  onToggleFavorite,
  onPlayNext,
  onAddToQueue,
  onAddToPlaylist,
  onDownloadTrack,
  onRemoveTrack,
  onToggleMenu,
}) => {
  const [showPlaylistSubmenu, setShowPlaylistSubmenu] = useState(false);

  return (
    <div
      data-testid="track-row"
      style={{ height: TRACK_ROW_HEIGHT }}
      className={`skytunes-track-row skytunes-fast-row group relative flex items-center gap-3 rounded-xl px-2.5 transition-colors ${
        isCurrent
          ? 'bg-slate-200/75 dark:bg-white/[0.07]'
          : 'hover:bg-slate-200/45 dark:hover:bg-white/[0.04]'
      }`}
    >
      {/* Main tap target to play */}
      <button
        type="button"
        onClick={() => onPlay(track)}
        className="flex h-full min-w-0 flex-1 items-center gap-3 text-left focus:outline-none"
      >
        {showIndexNumber && (
          <span className="w-6 shrink-0 text-right font-mono text-xs tabular-nums text-slate-400 dark:text-slate-500">
            {isCurrent && isPlaying ? (
              <span className="inline-flex h-3 items-end gap-[2px] align-middle" aria-label="Playing">
                <span className="st-eq-bar h-3 w-[2.5px] rounded-full neon-bg" />
                <span className="st-eq-bar st-eq-bar-2 h-3 w-[2.5px] rounded-full neon-bg" />
                <span className="st-eq-bar st-eq-bar-3 h-3 w-[2.5px] rounded-full neon-bg" />
              </span>
            ) : (
              index + 1
            )}
          </span>
        )}

        <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-slate-200 dark:bg-slate-800/90">
          <ArtworkImg
            src={track.artworkUrl}
            title={track.title}
            artist={track.artist}
            width={48}
            height={48}
          />
          {isCurrent && !showIndexNumber && (
            <span className="absolute inset-0 flex items-center justify-center bg-black/50">
              {isPlaying ? (
                <span className="inline-flex h-3.5 items-end gap-[2px]">
                  <span className="st-eq-bar h-3.5 w-[2.5px] rounded-full neon-bg" />
                  <span className="st-eq-bar st-eq-bar-2 h-3.5 w-[2.5px] rounded-full neon-bg" />
                  <span className="st-eq-bar st-eq-bar-3 h-3.5 w-[2.5px] rounded-full neon-bg" />
                </span>
              ) : (
                <Play className="h-4 w-4 fill-white text-white" />
              )}
            </span>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <p
            className={`truncate text-sm font-semibold leading-snug ${
              isCurrent ? 'neon-text' : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {track.title}
          </p>
          <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
            {track.artist}
            {track.album && track.album !== track.folderName ? ` · ${track.album}` : ''}
            {isCached ? ' · Offline' : ''}
          </p>
        </div>
      </button>

      {/* Duration + Quick Actions */}
      <div className="flex shrink-0 items-center gap-0.5">
        <span className="mr-1.5 hidden font-mono text-xs tabular-nums text-slate-400 sm:inline dark:text-slate-500">
          {track.durationSec > 0 ? formatDuration(track.durationSec) : '--:--'}
        </span>

        <button
          type="button"
          onClick={() => onToggleFavorite(track.id)}
          aria-label={isFavorite ? `Remove ${track.title} from favorites` : `Favorite ${track.title}`}
          className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors ${
            isFavorite
              ? 'text-rose-500'
              : 'text-slate-400 hover:text-slate-700 dark:text-slate-500 dark:hover:text-slate-200'
          }`}
        >
          <Heart className={`h-4 w-4 ${isFavorite ? 'fill-current' : ''}`} />
        </button>

        <button
          type="button"
          onClick={() => {
            setShowPlaylistSubmenu(false);
            onToggleMenu(menuOpen ? null : track.id);
          }}
          aria-label={`More actions for ${track.title}`}
          aria-expanded={menuOpen}
          className="flex h-11 w-11 items-center justify-center rounded-full text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-slate-100"
        >
          <MoreVertical className="h-4 w-4" />
        </button>
      </div>

      {/* Inline Overflow Popover Menu */}
      {menuOpen && (
        <div
          role="menu"
          className="st-animate-fade absolute right-2 top-[60px] z-40 w-56 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-2xl dark:border-white/10 dark:bg-[#171D2C]"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onPlayNext(track);
              onToggleMenu(null);
            }}
            className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-white/[0.06]"
          >
            <ListPlus className="h-4 w-4 neon-text" />
            <span>Play Next</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onAddToQueue(track);
              onToggleMenu(null);
            }}
            className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-white/[0.06]"
          >
            <ListEnd className="h-4 w-4 text-slate-400" />
            <span>Add to Queue</span>
          </button>

          {onAddToPlaylist && playlists.length > 0 && (
            <div className="border-t border-slate-200/70 pt-1 dark:border-white/10">
              <button
                type="button"
                role="menuitem"
                onClick={() => setShowPlaylistSubmenu((v) => !v)}
                className="flex min-h-[42px] w-full items-center justify-between rounded-xl px-3 text-left text-xs font-medium text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-white/[0.06]"
              >
                <span className="flex items-center gap-2.5">
                  <Plus className="h-4 w-4 text-slate-400" />
                  <span>Add to Playlist</span>
                </span>
                <span className="text-[10px] text-slate-400">{playlists.length}</span>
              </button>
              {showPlaylistSubmenu && (
                <div className="mt-1 max-h-36 overflow-y-auto pl-2">
                  {playlists.map((pl) => (
                    <button
                      key={pl.id}
                      type="button"
                      onClick={() => {
                        onAddToPlaylist(pl.id, track.id);
                        onToggleMenu(null);
                      }}
                      className="flex min-h-[36px] w-full items-center truncate rounded-lg px-2.5 text-left text-xs text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/[0.06]"
                    >
                      {pl.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {onDownloadTrack && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onDownloadTrack(track);
                onToggleMenu(null);
              }}
              className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-white/[0.06]"
            >
              <Download className="h-4 w-4 text-slate-400" />
              <span>Save Audio File</span>
            </button>
          )}

          {onRemoveTrack && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onRemoveTrack(track.id);
                onToggleMenu(null);
              }}
              className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-rose-500 hover:bg-rose-500/10"
            >
              <Trash2 className="h-4 w-4" />
              <span>Remove from List</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};

const TrackRow = memo(TrackRowComponent);

interface VirtualizedTrackListProps {
  tracks: Track[];
  currentTrackId: string | null;
  isPlaying: boolean;
  favorites: Set<string>;
  cachedTrackIds?: Set<string>;
  playlists?: Playlist[];
  showIndexNumber?: boolean;
  maxHeightClassName?: string;
  initialScrollTop?: number;
  onScrollTopChange?: (scrollTop: number) => void;
  onPlayTrack: (track: Track, list: Track[]) => void;
  onToggleFavorite: (trackId: string) => void;
  onPlayNext: (track: Track) => void;
  onAddToQueue: (track: Track) => void;
  onAddToPlaylist?: (playlistId: string, trackId: string) => void;
  onDownloadTrack?: (track: Track) => void;
  onRemoveTrack?: (trackId: string) => void;
  emptyState?: React.ReactNode;
  testId?: string;
}

const VirtualizedTrackListComponent: React.FC<VirtualizedTrackListProps> = ({
  tracks,
  currentTrackId,
  isPlaying,
  favorites,
  cachedTrackIds,
  playlists = [],
  showIndexNumber = false,
  maxHeightClassName = 'h-[calc(100dvh-290px)] min-h-[320px]',
  initialScrollTop = 0,
  onScrollTopChange,
  onPlayTrack,
  onToggleFavorite,
  onPlayNext,
  onAddToQueue,
  onAddToPlaylist,
  onDownloadTrack,
  onRemoveTrack,
  emptyState,
  testId = 'virtualized-track-list',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(initialScrollTop);
  const [viewportHeight, setViewportHeight] = useState(560);
  const [openMenuTrackId, setOpenMenuTrackId] = useState<string | null>(null);
  const rafScrollRef = useRef<number | null>(null);
  const pendingScrollRef = useRef(initialScrollTop);
  const restoredRef = useRef(false);

  // Measure container height once + on resize
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateHeight = () => {
      const h = el.clientHeight;
      if (h > 0) setViewportHeight(h);
    };
    updateHeight();

    if (!restoredRef.current && initialScrollTop > 0) {
      restoredRef.current = true;
      el.scrollTop = initialScrollTop;
      setScrollTop(initialScrollTop);
    }

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateHeight);
      ro.observe(el);
      return () => ro.disconnect();
    }
    return undefined;
  }, [initialScrollTop]);

  // Close open menu on outside tap
  useEffect(() => {
    if (!openMenuTrackId) return;
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest('[role="menu"]') && !target?.closest('[aria-expanded="true"]')) {
        setOpenMenuTrackId(null);
      }
    };
    document.addEventListener('click', onDocClick);
    return () => document.removeEventListener('click', onDocClick);
  }, [openMenuTrackId]);

  const prefetchTimerRef = useRef<number | null>(null);

  const handleScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      const nextTop = e.currentTarget.scrollTop;
      pendingScrollRef.current = nextTop;
      if (openMenuTrackId) setOpenMenuTrackId(null);
      if (rafScrollRef.current !== null) return;
      rafScrollRef.current = window.requestAnimationFrame(() => {
        rafScrollRef.current = null;
        setScrollTop(pendingScrollRef.current);
        onScrollTopChange?.(pendingScrollRef.current);
      });
    },
    [onScrollTopChange, openMenuTrackId]
  );

  useEffect(() => {
    return () => {
      if (rafScrollRef.current !== null) {
        window.cancelAnimationFrame(rafScrollRef.current);
      }
      if (prefetchTimerRef.current !== null) {
        window.clearTimeout(prefetchTimerRef.current);
      }
    };
  }, []);

  const handlePlay = useCallback(
    (track: Track) => {
      onPlayTrack(track, tracks);
    },
    [onPlayTrack, tracks]
  );

  const windowSlice = useMemo(
    () => computeVirtualWindow(tracks.length, TRACK_ROW_HEIGHT, scrollTop, viewportHeight, 5),
    [tracks.length, scrollTop, viewportHeight]
  );

  const visibleTracks = useMemo(
    () => tracks.slice(windowSlice.startIndex, windowSlice.endIndex),
    [tracks, windowSlice.startIndex, windowSlice.endIndex]
  );

  // Prefetch ONLY 6 rows ahead of the visible window after scroll settles slightly
  // (never fires hundreds of requests during a fast fling)
  useEffect(() => {
    if (tracks.length === 0) return;
    if (prefetchTimerRef.current !== null) {
      window.clearTimeout(prefetchTimerRef.current);
    }
    prefetchTimerRef.current = window.setTimeout(() => {
      prefetchTimerRef.current = null;
      const aheadUrls: string[] = [];
      const end = Math.min(tracks.length, windowSlice.endIndex + 6);
      for (let idx = windowSlice.endIndex; idx < end; idx += 1) {
        const art = tracks[idx]?.artworkUrl;
        if (art) aheadUrls.push(art);
      }
      if (aheadUrls.length > 0) {
        artworkLoader.prefetchWindow(aheadUrls, 128);
      }
    }, 90);
    return () => {
      if (prefetchTimerRef.current !== null) {
        window.clearTimeout(prefetchTimerRef.current);
        prefetchTimerRef.current = null;
      }
    };
  }, [tracks, windowSlice.endIndex]);

  if (tracks.length === 0) {
    return (
      <div className="py-12 text-center">
        {emptyState || (
          <p className="text-sm text-slate-500 dark:text-slate-400">No tracks found.</p>
        )}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      data-testid={testId}
      onScroll={handleScroll}
      className={`skytunes-scroll relative overflow-y-auto ${maxHeightClassName}`}
    >
      <div style={{ height: windowSlice.totalHeight, position: 'relative' }}>
        <div
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            transform: `translate3d(0, ${windowSlice.offsetY}px, 0)`,
          }}
        >
          {visibleTracks.map((track, i) => {
            const absoluteIndex = windowSlice.startIndex + i;
            return (
              <TrackRow
                key={`${track.id}-${absoluteIndex}`}
                track={track}
                index={absoluteIndex}
                isCurrent={currentTrackId === track.id}
                isPlaying={isPlaying}
                isFavorite={favorites.has(track.id)}
                isCached={Boolean(cachedTrackIds?.has(track.id))}
                showIndexNumber={showIndexNumber}
                menuOpen={openMenuTrackId === track.id}
                playlists={playlists}
                onPlay={handlePlay}
                onToggleFavorite={onToggleFavorite}
                onPlayNext={onPlayNext}
                onAddToQueue={onAddToQueue}
                onAddToPlaylist={onAddToPlaylist}
                onDownloadTrack={onDownloadTrack}
                onRemoveTrack={onRemoveTrack}
                onToggleMenu={setOpenMenuTrackId}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
};

export const VirtualizedTrackList = memo(VirtualizedTrackListComponent);
