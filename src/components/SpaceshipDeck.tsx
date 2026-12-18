import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AudioLines,
  Bluetooth,
  Car,
  Cast,
  ChevronDown,
  Headphones,
  Heart,
  ListMusic,
  Loader2,
  Mic2,
  Moon,
  MoreHorizontal,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  Sparkles,
  Speaker,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  AudioOutputStatus,
  RepeatMode,
  ShuffleMode,
  SkytunesSettings,
  SleepTimerState,
  SpatializerStatus,
  Track,
  TrackAudioSpecs,
} from '../types/skytunes';
import { formatDuration, formatTrackAudioSpecs } from '../utils/audioMath';
import { createActionCooldown, resolveTrackArtworkTint } from '../utils/libraryCatalog';
import type { VisualizerPermissionStatus } from '../utils/visualizerPermission';
import { ArtworkImg } from './ArtworkImg';
import { NowPlayingSheet, type NowPlayingSheetTab } from './NowPlayingSheet';

interface SpaceshipDeckProps {
  currentTrack: Track | null;
  isPlaying: boolean;
  isBuffering: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  isMuted: boolean;
  shuffle: boolean;
  shuffleMode: ShuffleMode;
  repeat: RepeatMode;
  playbackError: string | null;
  analyserRef: React.RefObject<AnalyserNode | null>;
  nativeFftBinsRef?: React.RefObject<Uint8Array | null>;
  visualizerPermissionGranted?: boolean;
  visualizerPermissionStatus?: VisualizerPermissionStatus;
  visualizerInitFailed?: boolean;
  visualizerError?: string;
  onRequestVisualizerPermission?: () => void;
  onOpenAppSettings?: () => void;
  onRecheckPermission?: () => void;
  onVisualizerOpenChange?: (open: boolean) => void;
  settings: SkytunesSettings;
  onUpdateSettings?: (patch: Partial<SkytunesSettings>) => void;
  onApplyEqPreset?: (presetId: string) => void;
  detectedOutput?: AudioOutputStatus;
  spatializerStatus?: SpatializerStatus;
  activeTrackSpecs?: TrackAudioSpecs | null;
  isFavorite: boolean;
  queueCount: number;
  sleepTimer: SleepTimerState;
  sleepRemainingSec: number;
  onSetSleepTimer?: (
    mode: SleepTimerState['mode'],
    durationMin?: number | null,
    fadeOut?: boolean
  ) => void;
  nowPlayingOpen: boolean;
  onNowPlayingOpenChange: (open: boolean) => void;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrev: () => void;
  onSeek: (sec: number) => void;
  onVolumeChange: (v: number) => void;
  onToggleMute: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleFavorite: () => void;
  onOpenQueue: () => void;
  onOpenLyrics: () => void;
  onOpenSleepTimer: () => void;
  onOpenCast: () => void;
  onOpenCarMode: () => void;
}

const SpaceshipDeckComponent: React.FC<SpaceshipDeckProps> = ({
  currentTrack,
  isPlaying,
  isBuffering,
  currentTime,
  duration,
  volume,
  isMuted,
  shuffleMode,
  repeat,
  playbackError,
  analyserRef,
  nativeFftBinsRef,
  visualizerPermissionGranted = false,
  visualizerPermissionStatus,
  visualizerInitFailed = false,
  visualizerError = '',
  onRequestVisualizerPermission,
  onOpenAppSettings,
  onRecheckPermission,
  onVisualizerOpenChange,
  settings,
  onUpdateSettings,
  onApplyEqPreset,
  detectedOutput,
  spatializerStatus,
  activeTrackSpecs,
  isFavorite,
  queueCount,
  sleepTimer,
  sleepRemainingSec,
  onSetSleepTimer,
  nowPlayingOpen,
  onNowPlayingOpenChange,
  onTogglePlay,
  onNext,
  onPrev,
  onSeek,
  onVolumeChange,
  onToggleMute,
  onToggleShuffle,
  onCycleRepeat,
  onToggleFavorite,
  onOpenQueue,
  onOpenLyrics,
  onOpenSleepTimer,
  onOpenCast,
  onOpenCarMode,
}) => {
  const [activeSheet, setActiveSheet] = useState<NowPlayingSheetTab | null>(null);
  const [showRemainingTime, setShowRemainingTime] = useState(false);
  const [showMoreActions, setShowMoreActions] = useState(false);
  const [dragOffsetY, setDragOffsetY] = useState(0);

  // Double-tap guards (220ms) prevent accidental duplicate skips or rapid toggle flicker
  const playGuardRef = useRef(createActionCooldown(200));
  const nextGuardRef = useRef(createActionCooldown(240));
  const prevGuardRef = useRef(createActionCooldown(240));

  // Touch swipe tracking (mini-player swipe-up, full-screen Now Playing swipe-down)
  const miniTouchStartY = useRef<number | null>(null);
  const fullTouchStartY = useRef<number | null>(null);

  const safeTogglePlay = useCallback(() => {
    if (!playGuardRef.current()) return;
    onTogglePlay();
  }, [onTogglePlay]);

  const safeNext = useCallback(() => {
    if (!nextGuardRef.current()) return;
    onNext();
  }, [onNext]);

  const safePrev = useCallback(() => {
    if (!prevGuardRef.current()) return;
    onPrev();
  }, [onPrev]);

  useEffect(() => {
    onVisualizerOpenChange?.(activeSheet === 'visualizer');
    return () => {
      if (activeSheet === 'visualizer') {
        onVisualizerOpenChange?.(false);
      }
    };
  }, [activeSheet, onVisualizerOpenChange]);

  useEffect(() => {
    if (!nowPlayingOpen) {
      setShowMoreActions(false);
      setDragOffsetY(0);
    }
  }, [nowPlayingOpen]);

  // Close Now Playing with Escape on desktop
  useEffect(() => {
    if (!nowPlayingOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !activeSheet) {
        onNowPlayingOpenChange(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeSheet, nowPlayingOpen, onNowPlayingOpenChange]);

  const progressRatio = useMemo(() => {
    if (!duration || duration <= 0) return 0;
    return Math.min(1, Math.max(0, currentTime / duration));
  }, [currentTime, duration]);

  const artworkTint = useMemo(
    () => resolveTrackArtworkTint(currentTrack, settings.neonColorHex),
    [currentTrack, settings.neonColorHex]
  );

  const formattedSpecs = useMemo(
    () => formatTrackAudioSpecs(activeTrackSpecs),
    [activeTrackSpecs]
  );

  const remainingLabel = useMemo(() => {
    if (!duration || duration <= 0) return '--:--';
    if (!showRemainingTime) return formatDuration(duration);
    return `-${formatDuration(Math.max(0, duration - currentTime))}`;
  }, [currentTime, duration, showRemainingTime]);

  const sleepCountdownLabel = useMemo(() => {
    if (sleepTimer.mode === 'end-of-song') return 'End of song';
    if (sleepTimer.mode === 'duration' && sleepRemainingSec > 0) {
      const m = Math.floor(sleepRemainingSec / 60);
      const s = sleepRemainingSec % 60;
      return `${m}:${String(s).padStart(2, '0')}`;
    }
    return null;
  }, [sleepRemainingSec, sleepTimer.mode]);

  if (!currentTrack) {
    return null;
  }

  return (
    <>
      {/* PERSISTENT MINI-PLAYER BAR (Above bottom nav on mobile, floating obsidian bar on desktop) */}
      {!nowPlayingOpen && (
        <div
          data-testid="mobile-mini-player"
          onTouchStart={(e) => {
            miniTouchStartY.current = e.touches[0]?.clientY ?? null;
          }}
          onTouchEnd={(e) => {
            if (miniTouchStartY.current === null) return;
            const endY = e.changedTouches[0]?.clientY ?? miniTouchStartY.current;
            const deltaY = miniTouchStartY.current - endY;
            miniTouchStartY.current = null;
            if (deltaY >= 40) {
              onNowPlayingOpenChange(true);
            }
          }}
          style={{ ['--artwork-tint-rgb' as string]: artworkTint.rgbTriplet }}
          className="fixed inset-x-2 bottom-[68px] z-40 mx-auto max-w-3xl overflow-hidden rounded-2xl border border-slate-200/90 bg-white/95 shadow-2xl backdrop-blur-md md:inset-x-6 md:bottom-4 dark:border-white/[0.1] dark:bg-[#131826]/95"
        >
          {/* Thin top progress track */}
          <div className="h-[2.5px] w-full bg-slate-200 dark:bg-white/10">
            <div
              className="neon-bg h-full w-full origin-left will-change-transform transition-transform duration-200"
              style={{ transform: `scaleX(${progressRatio})` }}
            />
          </div>

          <div className="flex h-[62px] items-center gap-2.5 px-3">
            {/* Tap artwork/title to expand full Now Playing */}
            <button
              type="button"
              onClick={() => onNowPlayingOpenChange(true)}
              data-testid="mini-player-open-btn"
              aria-label={`Open Now Playing for ${currentTrack.title}`}
              className="flex h-full min-w-0 flex-1 items-center gap-3 text-left focus:outline-none"
            >
              <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl bg-slate-200 shadow-sm dark:bg-slate-800">
                <ArtworkImg
                  src={currentTrack.artworkUrl}
                  title={currentTrack.title}
                  artist={currentTrack.artist}
                  width={44}
                  height={44}
                  eager
                />
              </div>

              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold leading-tight text-slate-900 dark:text-white">
                  {currentTrack.title}
                </p>
                <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                  {isBuffering ? 'Buffering…' : currentTrack.artist}
                </p>
              </div>
            </button>

            {/* Quick Controls */}
            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                onClick={onToggleFavorite}
                aria-label={isFavorite ? 'Remove favorite' : 'Favorite track'}
                className={`hidden h-11 w-11 items-center justify-center rounded-full sm:flex ${
                  isFavorite ? 'text-rose-500' : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                <Heart className={`h-4 w-4 ${isFavorite ? 'fill-current' : ''}`} />
              </button>

              <button
                type="button"
                onClick={safePrev}
                aria-label="Previous track"
                className="hidden h-11 w-11 items-center justify-center rounded-full text-slate-700 hover:bg-slate-100 md:flex dark:text-slate-200 dark:hover:bg-white/10"
              >
                <SkipBack className="h-4 w-4 fill-current" />
              </button>

              <button
                type="button"
                onClick={safeTogglePlay}
                data-testid="mini-player-play-btn"
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="neon-bg flex h-11 w-11 items-center justify-center rounded-full shadow-md transition-transform active:scale-95"
              >
                {isBuffering ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : isPlaying ? (
                  <Pause className="h-5 w-5 fill-current" />
                ) : (
                  <Play className="ml-0.5 h-5 w-5 fill-current" />
                )}
              </button>

              <button
                type="button"
                onClick={safeNext}
                data-testid="mini-player-next-btn"
                aria-label="Next track"
                className="flex h-11 w-11 items-center justify-center rounded-full text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-white/10"
              >
                <SkipForward className="h-5 w-5 fill-current" />
              </button>

              <button
                type="button"
                onClick={onOpenQueue}
                aria-label="Open queue"
                className="hidden h-11 w-11 items-center justify-center rounded-full text-slate-600 hover:bg-slate-100 md:flex dark:text-slate-300 dark:hover:bg-white/10"
              >
                <ListMusic className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* FULL-SCREEN NOW PLAYING (Zero-Scroll Single Screen on Galaxy A16 & Desktop) */}
      {nowPlayingOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Now Playing"
          data-testid="now-playing-screen"
          style={{
            ['--artwork-tint-rgb' as string]: artworkTint.rgbTriplet,
            transform: dragOffsetY > 0 ? `translate3d(0, ${dragOffsetY}px, 0)` : undefined,
          }}
          onTouchStart={(e) => {
            const target = e.target as HTMLElement | null;
            if (target?.closest('input[type="range"]')) return;
            fullTouchStartY.current = e.touches[0]?.clientY ?? null;
          }}
          onTouchMove={(e) => {
            if (fullTouchStartY.current === null) return;
            const curY = e.touches[0]?.clientY ?? fullTouchStartY.current;
            const delta = curY - fullTouchStartY.current;
            if (delta > 8) {
              setDragOffsetY(Math.min(180, delta * 0.65));
            }
          }}
          onTouchEnd={() => {
            if (fullTouchStartY.current === null) return;
            fullTouchStartY.current = null;
            if (dragOffsetY >= 56) {
              setDragOffsetY(0);
              onNowPlayingOpenChange(false);
            } else {
              setDragOffsetY(0);
            }
          }}
          className="st-animate-sheet st-artwork-wash skytunes-safe-top skytunes-safe-bottom fixed inset-0 z-50 flex h-dvh flex-col justify-between overflow-hidden bg-[var(--bg-canvas)] px-5 py-3 transition-transform duration-150 sm:px-8"
        >
          {/* Top Bar */}
          <div className="mx-auto flex w-full max-w-lg shrink-0 items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => onNowPlayingOpenChange(false)}
              data-testid="now-playing-close-btn"
              aria-label="Minimize Now Playing"
              className="flex h-12 w-12 items-center justify-center rounded-full text-slate-700 hover:bg-black/5 dark:text-slate-200 dark:hover:bg-white/10"
            >
              <ChevronDown className="h-6 w-6" />
            </button>

            <div className="min-w-0 flex-1 text-center">
              <p className="text-[11px] font-semibold uppercase tracking-widest text-slate-500 dark:text-slate-400">
                Playing from
              </p>
              <p className="truncate text-xs font-bold text-slate-900 dark:text-white">
                {currentTrack.album || currentTrack.folderName || 'Your Library'}
              </p>
            </div>

            <button
              type="button"
              onClick={onOpenQueue}
              data-testid="now-playing-queue-btn"
              aria-label={`Open queue (${queueCount} tracks)`}
              className="flex h-12 w-12 items-center justify-center rounded-full text-slate-700 hover:bg-black/5 dark:text-slate-200 dark:hover:bg-white/10"
            >
              <ListMusic className="h-5 w-5" />
            </button>
          </div>

          {/* Center Artwork Stage */}
          <div className="mx-auto flex w-full max-w-lg flex-1 flex-col items-center justify-center py-2">
            <div className="relative aspect-square w-[min(74vw,34dvh,320px)] overflow-hidden rounded-3xl bg-slate-900 shadow-[0_24px_56px_rgba(0,0,0,0.55)] ring-1 ring-white/15">
              <ArtworkImg
                src={currentTrack.artworkUrl}
                title={currentTrack.title}
                artist={currentTrack.artist}
                alt={`${currentTrack.title} cover art`}
                eager
              />
            </div>

            {/* Track Title, Artist & Favorite */}
            <div className="mt-5 flex w-full items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <h1
                  data-testid="now-playing-title"
                  className="truncate font-display text-xl font-extrabold tracking-tight text-slate-900 sm:text-2xl dark:text-white"
                >
                  {currentTrack.title}
                </h1>
                <p className="mt-0.5 truncate text-sm font-medium text-slate-600 dark:text-slate-300">
                  {currentTrack.artist}
                </p>
                <div className="mt-1.5 flex items-center gap-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {detectedOutput && (
                    <span className="inline-flex items-center gap-1">
                      {detectedOutput.type === 'bluetooth' ? (
                        <Bluetooth className="h-3 w-3 neon-text" />
                      ) : detectedOutput.type === 'headphones' ? (
                        <Headphones className="h-3 w-3 neon-text" />
                      ) : (
                        <Speaker className="h-3 w-3 neon-text" />
                      )}
                      <span className="truncate max-w-[160px]">{detectedOutput.label}</span>
                    </span>
                  )}
                  {formattedSpecs && <span>· {formattedSpecs}</span>}
                  {sleepCountdownLabel && <span className="neon-text">· Sleep {sleepCountdownLabel}</span>}
                </div>
              </div>

              <button
                type="button"
                onClick={onToggleFavorite}
                aria-label={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
                className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full transition-colors ${
                  isFavorite
                    ? 'bg-rose-500/15 text-rose-500'
                    : 'text-slate-500 hover:bg-black/5 dark:text-slate-300 dark:hover:bg-white/10'
                }`}
              >
                <Heart className={`h-6 w-6 ${isFavorite ? 'fill-current' : ''}`} />
              </button>
            </div>

            {playbackError && (
              <p
                role="alert"
                className="mt-2 w-full truncate rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-center text-xs text-rose-400"
              >
                {playbackError}
              </p>
            )}
          </div>

          {/* Bottom Controls Container */}
          <div className="mx-auto flex w-full max-w-lg shrink-0 flex-col gap-3 pb-1">
            {/* Seek Bar */}
            <div>
              <input
                type="range"
                min={0}
                max={Math.max(1, duration || 1)}
                step={0.5}
                value={Math.min(currentTime, Math.max(1, duration || 1))}
                onChange={(e) => onSeek(Number(e.target.value))}
                aria-label="Seek track position"
                data-testid="now-playing-seek-slider"
                className="skytunes-range h-6 w-full"
              />
              <div className="-mt-1 flex items-center justify-between font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                <span>{formatDuration(currentTime)}</span>
                <button
                  type="button"
                  onClick={() => setShowRemainingTime((v) => !v)}
                  className="hover:text-slate-900 dark:hover:text-white"
                  title="Toggle remaining / total duration"
                >
                  {remainingLabel}
                </button>
              </div>
            </div>

            {/* Primary Transport Controls */}
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={onToggleShuffle}
                aria-label={`Shuffle mode: ${shuffleMode}`}
                data-testid="now-playing-shuffle-btn"
                className={`relative flex h-12 w-12 items-center justify-center rounded-full transition-colors ${
                  shuffleMode !== 'off'
                    ? 'neon-text'
                    : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                {shuffleMode === 'smart' ? (
                  <Sparkles className="h-5 w-5" />
                ) : (
                  <Shuffle className="h-5 w-5" />
                )}
                {shuffleMode !== 'off' && (
                  <span className="neon-bg absolute bottom-1.5 h-1 w-1 rounded-full" />
                )}
              </button>

              <button
                type="button"
                onClick={safePrev}
                aria-label="Previous track"
                data-testid="now-playing-prev-btn"
                className="flex h-12 w-12 items-center justify-center rounded-full text-slate-900 transition-transform active:scale-90 dark:text-white"
              >
                <SkipBack className="h-7 w-7 fill-current" />
              </button>

              <button
                type="button"
                onClick={safeTogglePlay}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                data-testid="now-playing-play-btn"
                className="neon-bg flex h-16 w-16 items-center justify-center rounded-full shadow-xl transition-transform active:scale-95"
              >
                {isBuffering ? (
                  <Loader2 className="h-7 w-7 animate-spin" />
                ) : isPlaying ? (
                  <Pause className="h-7 w-7 fill-current" />
                ) : (
                  <Play className="ml-0.5 h-7 w-7 fill-current" />
                )}
              </button>

              <button
                type="button"
                onClick={safeNext}
                aria-label="Next track"
                data-testid="now-playing-next-btn"
                className="flex h-12 w-12 items-center justify-center rounded-full text-slate-900 transition-transform active:scale-90 dark:text-white"
              >
                <SkipForward className="h-7 w-7 fill-current" />
              </button>

              <button
                type="button"
                onClick={onCycleRepeat}
                aria-label={`Repeat mode: ${repeat}`}
                data-testid="now-playing-repeat-btn"
                className={`relative flex h-12 w-12 items-center justify-center rounded-full transition-colors ${
                  repeat !== 'off'
                    ? 'neon-text'
                    : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                {repeat === 'one' ? (
                  <Repeat1 className="h-5 w-5" />
                ) : (
                  <Repeat className="h-5 w-5" />
                )}
                {repeat !== 'off' && (
                  <span className="neon-bg absolute bottom-1.5 h-1 w-1 rounded-full" />
                )}
              </button>
            </div>

            {/* Desktop Volume Slider */}
            <div className="hidden items-center gap-3 px-2 sm:flex">
              <button
                type="button"
                onClick={onToggleMute}
                aria-label={isMuted ? 'Unmute' : 'Mute'}
                className="flex h-8 w-8 items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
              >
                {isMuted || volume === 0 ? (
                  <VolumeX className="h-4 w-4" />
                ) : (
                  <Volume2 className="h-4 w-4" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={isMuted ? 0 : volume}
                onChange={(e) => onVolumeChange(Number(e.target.value))}
                aria-label="Volume"
                className="skytunes-range flex-1"
              />
            </div>

            {/* Compact 5-Action Utility Strip */}
            <div className="relative grid grid-cols-5 gap-1 border-t border-slate-200/70 pt-2 dark:border-white/[0.08]">
              <button
                type="button"
                onClick={onOpenLyrics}
                className="flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-xl text-[11px] font-medium text-slate-600 hover:bg-black/5 dark:text-slate-300 dark:hover:bg-white/[0.06]"
              >
                <Mic2 className="h-4 w-4" />
                <span>Lyrics</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveSheet('eq')}
                className={`flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-xl text-[11px] font-medium hover:bg-black/5 dark:hover:bg-white/[0.06] ${
                  settings.eqEnabled ? 'neon-text' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Sliders className="h-4 w-4" />
                <span>EQ</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveSheet('effects')}
                className={`flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-xl text-[11px] font-medium hover:bg-black/5 dark:hover:bg-white/[0.06] ${
                  settings.bassBoostStrength > 0 || settings.virtualizerStrength > 0
                    ? 'neon-text'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <AudioLines className="h-4 w-4" />
                <span>Effects</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveSheet('visualizer')}
                className="flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-xl text-[11px] font-medium text-slate-600 hover:bg-black/5 dark:text-slate-300 dark:hover:bg-white/[0.06]"
              >
                <Activity className="h-4 w-4" />
                <span>Visual</span>
              </button>

              <button
                type="button"
                onClick={() => setShowMoreActions((v) => !v)}
                aria-expanded={showMoreActions}
                className="flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-xl text-[11px] font-medium text-slate-600 hover:bg-black/5 dark:text-slate-300 dark:hover:bg-white/[0.06]"
              >
                <MoreHorizontal className="h-4 w-4" />
                <span>More</span>
              </button>

              {/* Overflow Quick Drawer (Sleep Timer, Cast, Car Mode) */}
              {showMoreActions && (
                <div className="st-animate-fade absolute bottom-[58px] right-0 z-20 flex w-48 flex-col gap-1 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-2xl dark:border-white/10 dark:bg-[#171D2C]">
                  <button
                    type="button"
                    onClick={() => {
                      setShowMoreActions(false);
                      onOpenSleepTimer();
                    }}
                    className="flex min-h-[44px] items-center gap-2.5 rounded-xl px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-white/[0.06]"
                  >
                    <Moon className="h-4 w-4 neon-text" />
                    <span>Sleep Timer</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowMoreActions(false);
                      onOpenCast();
                    }}
                    className="flex min-h-[44px] items-center gap-2.5 rounded-xl px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-white/[0.06]"
                  >
                    <Cast className="h-4 w-4 text-slate-400" />
                    <span>Cast / Output</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowMoreActions(false);
                      onOpenCarMode();
                    }}
                    className="flex min-h-[44px] items-center gap-2.5 rounded-xl px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-white/[0.06]"
                  >
                    <Car className="h-4 w-4 text-slate-400" />
                    <span>Car Mode</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Slide-Over Bottom Sheets for EQ, Effects & Live Visualizer */}
      {activeSheet && onUpdateSettings && onApplyEqPreset && (
        <NowPlayingSheet
          openTab={activeSheet}
          onSelectTab={setActiveSheet}
          onClose={() => setActiveSheet(null)}
          settings={settings}
          onUpdateSettings={onUpdateSettings}
          onApplyEqPreset={onApplyEqPreset}
          detectedOutput={detectedOutput}
          spatializerStatus={spatializerStatus}
          sleepTimer={sleepTimer}
          sleepRemainingSec={sleepRemainingSec}
          onSetSleepTimer={onSetSleepTimer}
          visualizerPermissionStatus={visualizerPermissionStatus || 'prompt_required'}
          visualizerPermissionGranted={visualizerPermissionGranted}
          visualizerInitFailed={visualizerInitFailed}
          visualizerError={visualizerError}
          analyserRef={analyserRef}
          nativeFftBinsRef={nativeFftBinsRef}
          isPlaying={isPlaying}
          onRequestVisualizerPermission={onRequestVisualizerPermission || (() => {})}
          onOpenAppSettings={onOpenAppSettings || (() => {})}
          onRecheckPermission={onRecheckPermission || (() => {})}
        />
      )}
    </>
  );
};

export const SpaceshipDeck = memo(SpaceshipDeckComponent);
