import React, { useState } from 'react';
import {
  AlignLeft,
  Car,
  Cast,
  ChevronDown,
  Download,
  Heart,
  ListMusic,
  Moon,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { RepeatMode, ShuffleMode, SleepTimerState, Track } from '../types/skytunes';
import { formatDuration } from '../utils/audioMath';
import { SpectrumVisualizer } from './SpectrumVisualizer';

interface SpaceshipDeckProps {
  currentTrack: Track | null;
  isPlaying: boolean;
  isBuffering: boolean;
  isCrossfading: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  isMuted: boolean;
  shuffle: boolean;
  shuffleMode?: ShuffleMode;
  isSmartPick?: boolean;
  repeat: RepeatMode;
  playbackError: string | null;
  neonColorHex: string;
  pulseSpeed: number;
  lowPowerBackground: boolean;
  canPlayInitial: boolean;
  isFavorite?: boolean;
  queueCount?: number;
  sleepTimer?: SleepTimerState;
  sleepRemainingSec?: number;
  analyserRef: React.RefObject<AnalyserNode | null>;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrev: () => void;
  onSeek: (sec: number) => void;
  onVolumeChange: (vol: number) => void;
  onToggleMute: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleFavorite?: () => void;
  onOpenQueue?: () => void;
  onOpenLyrics?: () => void;
  onOpenSleepTimer?: () => void;
  onOpenCast?: () => void;
  onOpenCarMode?: () => void;
}

export const SpaceshipDeck: React.FC<SpaceshipDeckProps> = ({
  currentTrack,
  isPlaying,
  isBuffering,
  isCrossfading,
  currentTime,
  duration,
  volume,
  isMuted,
  shuffle,
  shuffleMode,
  isSmartPick = false,
  repeat,
  playbackError,
  neonColorHex,
  pulseSpeed,
  lowPowerBackground,
  canPlayInitial,
  isFavorite = false,
  queueCount = 0,
  sleepTimer = { mode: 'off', endsAtMs: null, durationMin: null, fadeOut: true },
  sleepRemainingSec = 0,
  analyserRef,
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
  const [mobileExpanded, setMobileExpanded] = useState(false);
  const resolvedShuffleMode: ShuffleMode = shuffleMode ?? (shuffle ? 'shuffle' : 'off');
  const shuffleAriaLabel = `Shuffle mode: ${resolvedShuffleMode}`;
  const shuffleTitle =
    resolvedShuffleMode === 'smart'
      ? 'Smart Shuffle: anti-clump & library discovery (click to turn off)'
      : resolvedShuffleMode === 'shuffle'
        ? 'Shuffle: standard (click for Smart Shuffle)'
        : 'Shuffle: off (click to enable shuffle)';
  const safeDuration = duration > 0 ? duration : 0;
  const progressPercent =
    safeDuration > 0 ? Math.min(100, Math.max(0, (currentTime / safeDuration) * 100)) : 0;

  const sleepLabel =
    sleepTimer.mode === 'duration'
      ? `${Math.floor(sleepRemainingSec / 60)}:${(sleepRemainingSec % 60).toString().padStart(2, '0')}`
      : sleepTimer.mode === 'end-of-song'
        ? 'EOS'
        : null;

  return (
    <>
      {/* Desktop Full Spaceship Audio Deck */}
      <section
        aria-label="Spaceship Audio Deck"
        className="hull-panel neon-border-active hidden rounded-2xl p-4 transition-colors md:block"
      >
        <div className="flex flex-col gap-3.5 lg:flex-row lg:items-center lg:gap-5">
          {/* Track Identity & Artwork */}
          <div className="flex min-w-0 items-center gap-3.5 lg:w-80 lg:shrink-0">
            <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-slate-300/60 bg-slate-900 dark:border-slate-700/80">
              {currentTrack ? (
                <img
                  src={currentTrack.artworkUrl || '/pwa-192x192.png'}
                  alt={`${currentTrack.title} cover`}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              ) : (
                <img
                  src="/pwa-192x192.png"
                  alt="Skytunes"
                  className="h-full w-full object-cover"
                />
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <h2 className="truncate font-display text-base font-bold tracking-tight text-slate-900 dark:text-slate-50">
                  {currentTrack ? currentTrack.title : 'Audio Deck Ready'}
                </h2>
                {currentTrack && onToggleFavorite && (
                  <button
                    type="button"
                    onClick={onToggleFavorite}
                    aria-label={isFavorite ? 'Remove from favorites' : 'Like track'}
                    aria-pressed={isFavorite}
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors ${
                      isFavorite
                        ? 'text-rose-500'
                        : 'text-slate-400 hover:text-rose-400'
                    }`}
                  >
                    <Heart className={`h-4 w-4 ${isFavorite ? 'fill-current' : ''}`} />
                  </button>
                )}
              </div>
              <p className="truncate text-xs text-slate-600 dark:text-slate-400">
                {currentTrack
                  ? `${currentTrack.artist} · ${currentTrack.folderName}`
                  : 'Select any stream from Library or Playlists'}
              </p>
              {resolvedShuffleMode === 'smart' && (
                <p className="mt-0.5 flex items-center gap-1 font-mono text-[11px] font-medium neon-text">
                  <Sparkles className="h-3 w-3 shrink-0" />
                  <span>{isSmartPick ? 'Smart Pick · Smart Shuffle' : 'Smart Shuffle'}</span>
                </p>
              )}
              {isCrossfading && (
                <p className="mt-0.5 font-mono text-[11px] font-medium neon-text">
                  Crossfading decks
                </p>
              )}
              {playbackError && (
                <p role="alert" className="mt-0.5 text-xs text-rose-500">
                  {playbackError}
                </p>
              )}
            </div>
          </div>

          {/* Transport & Scrubber */}
          <div className="flex flex-1 flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={onToggleShuffle}
                  aria-label={shuffleAriaLabel}
                  aria-pressed={resolvedShuffleMode !== 'off'}
                  title={shuffleTitle}
                  className={`relative flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 ${
                    resolvedShuffleMode === 'smart'
                      ? 'neon-bg font-semibold'
                      : resolvedShuffleMode === 'shuffle'
                        ? 'neon-bg-soft neon-text'
                        : 'text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/80 dark:hover:text-slate-100'
                  }`}
                >
                  <Shuffle className="h-4 w-4" />
                  {resolvedShuffleMode === 'smart' && (
                    <Sparkles className="absolute right-1.5 top-1.5 h-2.5 w-2.5" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={onPrev}
                  aria-label="Previous track"
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-700 transition-colors hover:bg-slate-200/70 dark:text-slate-200 dark:hover:bg-slate-800/80"
                >
                  <SkipBack className="h-5 w-5" />
                </button>

                <button
                  type="button"
                  onClick={onTogglePlay}
                  disabled={!currentTrack && !canPlayInitial}
                  aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
                  className={`neon-pulse flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl px-4 font-semibold transition-transform active:scale-95 disabled:opacity-45 ${
                    currentTrack || canPlayInitial
                      ? 'neon-bg'
                      : 'bg-slate-300 text-slate-700 dark:bg-slate-700 dark:text-slate-300'
                  }`}
                >
                  {isBuffering ? (
                    <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                  ) : isPlaying ? (
                    <Pause className="h-5 w-5 fill-current" />
                  ) : (
                    <Play className="h-5 w-5 fill-current" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={onNext}
                  aria-label="Next track"
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-700 transition-colors hover:bg-slate-200/70 dark:text-slate-200 dark:hover:bg-slate-800/80"
                >
                  <SkipForward className="h-5 w-5" />
                </button>

                <button
                  type="button"
                  onClick={onCycleRepeat}
                  aria-label={`Repeat mode: ${repeat}`}
                  className={`flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl transition-colors ${
                    repeat !== 'off'
                      ? 'neon-bg-soft neon-text'
                      : 'text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/80 dark:hover:text-slate-100'
                  }`}
                >
                  {repeat === 'one' ? (
                    <Repeat1 className="h-4 w-4" />
                  ) : (
                    <Repeat className="h-4 w-4" />
                  )}
                </button>
              </div>

              <div className="hidden flex-1 px-2 xl:block">
                <SpectrumVisualizer
                  analyserRef={analyserRef}
                  isPlaying={isPlaying}
                  neonColorHex={neonColorHex}
                  pulseSpeed={pulseSpeed}
                  lowPowerBackground={lowPowerBackground}
                />
              </div>

              {/* Deck Utility Cluster: Queue, Lyrics, Sleep, Cast, Car Mode + Volume + Save */}
              <div className="flex items-center gap-1">
                {onOpenQueue && (
                  <button
                    type="button"
                    onClick={onOpenQueue}
                    aria-label="Open play queue"
                    title={`Up Next Queue (${queueCount})`}
                    className="relative flex min-h-[42px] min-w-[42px] items-center justify-center rounded-xl text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800/80"
                  >
                    <ListMusic className="h-4 w-4" />
                    {queueCount > 0 && (
                      <span className="absolute right-1 top-1 font-mono text-[9px] font-bold neon-text tabular-nums">
                        {queueCount}
                      </span>
                    )}
                  </button>
                )}
                {onOpenLyrics && (
                  <button
                    type="button"
                    onClick={onOpenLyrics}
                    aria-label="Synced lyrics"
                    title="Synced Lyrics (LRCLIB)"
                    className="flex min-h-[42px] min-w-[42px] items-center justify-center rounded-xl text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800/80"
                  >
                    <AlignLeft className="h-4 w-4" />
                  </button>
                )}
                {onOpenSleepTimer && (
                  <button
                    type="button"
                    onClick={onOpenSleepTimer}
                    aria-label="Sleep timer"
                    title="Sleep Timer"
                    className={`flex min-h-[42px] items-center justify-center gap-1 rounded-xl px-2.5 text-xs font-medium transition-colors ${
                      sleepTimer.mode !== 'off'
                        ? 'neon-bg-soft neon-text'
                        : 'text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800/80'
                    }`}
                  >
                    <Moon className="h-4 w-4" />
                    {sleepLabel && (
                      <span className="font-mono text-[11px] font-bold tabular-nums">
                        {sleepLabel}
                      </span>
                    )}
                  </button>
                )}
                {onOpenCast && (
                  <button
                    type="button"
                    onClick={onOpenCast}
                    aria-label="Cast to speaker or TV"
                    title="Cast to Chromecast / Speaker"
                    className="flex min-h-[42px] min-w-[42px] items-center justify-center rounded-xl text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800/80"
                  >
                    <Cast className="h-4 w-4" />
                  </button>
                )}
                {onOpenCarMode && (
                  <button
                    type="button"
                    onClick={onOpenCarMode}
                    aria-label="Car mode"
                    title="Car Mode / Android Auto"
                    className="flex min-h-[42px] min-w-[42px] items-center justify-center rounded-xl text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800/80"
                  >
                    <Car className="h-4 w-4" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={onToggleMute}
                  aria-label={isMuted ? 'Unmute volume' : 'Mute volume'}
                  className="flex min-h-[42px] min-w-[42px] items-center justify-center rounded-xl text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800/80"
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
                  aria-label="Master volume"
                  className="skytunes-range w-16"
                />
                {currentTrack && (
                  <a
                    href={currentTrack.downloadUrl}
                    download={currentTrack.fileName}
                    aria-label={`Download ${currentTrack.title} for offline listening`}
                    title="Download for offline listening"
                    className="flex min-h-[42px] min-w-[42px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-200/60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800/80 whitespace-nowrap shrink-0"
                  >
                    <Download className="h-4 w-4" />
                    <span className="hidden lg:inline">Save</span>
                  </a>
                )}
              </div>
            </div>

            {/* Seek Scrubber */}
            <div className="flex items-center gap-3">
              <span className="w-10 text-right font-mono text-xs text-slate-600 tabular-nums dark:text-slate-400">
                {formatDuration(currentTime)}
              </span>
              <input
                type="range"
                min={0}
                max={safeDuration || 100}
                step={0.5}
                value={safeDuration ? Math.min(currentTime, safeDuration) : 0}
                disabled={!currentTrack || safeDuration === 0}
                onChange={(e) => onSeek(Number(e.target.value))}
                aria-label="Seek audio position"
                className="skytunes-range flex-1"
              />
              <span className="w-10 font-mono text-xs text-slate-600 tabular-nums dark:text-slate-400">
                {formatDuration(safeDuration)}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Spotify-Style Portrait Mobile Mini-Player (56px, docked directly above 52px bottom nav) */}
      <div
        role="region"
        aria-label="Mini audio player"
        className="fixed bottom-[52px] left-2 right-2 z-30 overflow-hidden rounded-xl border border-slate-200/90 bg-white/95 shadow-lg backdrop-blur-md md:hidden dark:border-slate-800 dark:bg-[#0D131F]/95"
      >
        <div className="h-[2px] w-full bg-slate-200 dark:bg-slate-800">
          <div
            className="neon-bg h-full transition-all duration-200"
            style={{ width: `${progressPercent}%` }}
          />
        </div>

        <div className="flex h-[54px] items-center justify-between gap-1.5 px-2.5">
          <button
            type="button"
            onClick={() => setMobileExpanded(true)}
            aria-label="Expand full player"
            className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
          >
            <div className="h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-slate-900">
              {currentTrack ? (
                <img
                  src={currentTrack.artworkUrl || '/pwa-192x192.png'}
                  alt=""
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              ) : (
                <img
                  src="/pwa-192x192.png"
                  alt=""
                  className="h-full w-full object-cover"
                />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-bold text-slate-900 dark:text-slate-50">
                {currentTrack ? currentTrack.title : 'Skytunes Deck Ready'}
              </p>
              <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                {playbackError
                  ? playbackError
                  : currentTrack
                  ? `${currentTrack.artist}`
                  : 'Tap Play or choose any track'}
              </p>
            </div>
          </button>

          <div className="flex items-center gap-0.5 shrink-0">
            {currentTrack && onToggleFavorite && (
              <button
                type="button"
                onClick={onToggleFavorite}
                aria-label={isFavorite ? 'Remove favorite' : 'Like song'}
                aria-pressed={isFavorite}
                className={`flex h-11 w-10 items-center justify-center rounded-xl ${
                  isFavorite ? 'text-rose-500' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Heart className={`h-4 w-4 ${isFavorite ? 'fill-current' : ''}`} />
              </button>
            )}
            <button
              type="button"
              onClick={onTogglePlay}
              disabled={!currentTrack && !canPlayInitial}
              aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
              className="neon-bg flex h-11 w-11 items-center justify-center rounded-xl font-semibold disabled:opacity-45"
            >
              {isBuffering ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
              ) : isPlaying ? (
                <Pause className="h-4 w-4 fill-current" />
              ) : (
                <Play className="h-4 w-4 fill-current" />
              )}
            </button>
            <button
              type="button"
              onClick={onNext}
              aria-label="Next track"
              className="flex h-11 w-10 items-center justify-center rounded-xl text-slate-700 dark:text-slate-200"
            >
              <SkipForward className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Spotify-Style Full-Screen Portrait Now Playing Drawer */}
      {mobileExpanded && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Now Playing"
          className="fixed inset-0 z-50 flex flex-col justify-between overflow-y-auto bg-slate-50 px-6 pb-8 pt-4 md:hidden dark:bg-[#080B12]"
        >
          {/* Top Bar */}
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setMobileExpanded(false)}
              aria-label="Collapse now playing"
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-700 dark:text-slate-200"
            >
              <ChevronDown className="h-6 w-6" />
            </button>
            <div className="min-w-0 text-center">
              <p className="font-mono text-[10px] font-semibold tracking-widest text-slate-500 uppercase dark:text-slate-400">
                Playing From Relay
              </p>
              <p className="truncate text-xs font-semibold text-slate-800 dark:text-slate-200">
                {currentTrack?.folderName || 'Deep Space Relay'}
              </p>
            </div>
            {currentTrack ? (
              <a
                href={currentTrack.downloadUrl}
                download={currentTrack.fileName}
                aria-label={`Download ${currentTrack.title}`}
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-700 dark:text-slate-200"
              >
                <Download className="h-5 w-5" />
              </a>
            ) : (
              <div className="w-[44px]" />
            )}
          </div>

          {/* Large Album Artwork & Visualizer */}
          <div className="my-3 flex flex-col items-center gap-4">
            <div className="neon-border-active aspect-square w-full max-w-[270px] overflow-hidden rounded-2xl bg-slate-900 shadow-2xl">
              {currentTrack ? (
                <img
                  src={currentTrack.artworkUrl || '/pwa-512x512.png'}
                  alt={`${currentTrack.title} cover`}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              ) : (
                <img
                  src="/pwa-512x512.png"
                  alt="Skytunes"
                  className="h-full w-full object-cover"
                />
              )}
            </div>

            <div className="w-full max-w-[320px]">
              <SpectrumVisualizer
                analyserRef={analyserRef}
                isPlaying={isPlaying}
                neonColorHex={neonColorHex}
                pulseSpeed={pulseSpeed}
                lowPowerBackground={lowPowerBackground}
              />
            </div>
          </div>

          {/* Track Info, Scrubber, Large Transport & Utility Bar */}
          <div className="mx-auto flex w-full max-w-[340px] flex-col gap-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <h2 className="truncate font-display text-xl font-bold text-slate-900 dark:text-slate-50">
                  {currentTrack ? currentTrack.title : 'Audio Deck Ready'}
                </h2>
                <p className="mt-0.5 truncate text-sm text-slate-600 dark:text-slate-400">
                  {currentTrack
                    ? `${currentTrack.artist} · ${currentTrack.sizeLabel}`
                    : 'Select a track from Library or Playlists'}
                </p>
                {resolvedShuffleMode === 'smart' && (
                  <p className="mt-1 flex items-center gap-1 font-mono text-xs neon-text">
                    <Sparkles className="h-3.5 w-3.5 shrink-0" />
                    <span>{isSmartPick ? 'Smart Pick · Smart Shuffle' : 'Smart Shuffle'}</span>
                  </p>
                )}
                {isCrossfading && (
                  <p className="mt-1 font-mono text-xs neon-text">Crossfading decks</p>
                )}
                {playbackError && (
                  <p role="alert" className="mt-1 text-xs text-rose-500">
                    {playbackError}
                  </p>
                )}
              </div>

              {currentTrack && onToggleFavorite && (
                <button
                  type="button"
                  onClick={onToggleFavorite}
                  aria-label={isFavorite ? 'Remove favorite' : 'Like song'}
                  aria-pressed={isFavorite}
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${
                    isFavorite
                      ? 'border-rose-500/40 bg-rose-500/15 text-rose-500'
                      : 'border-slate-300 text-slate-500 dark:border-slate-700 dark:text-slate-300'
                  }`}
                >
                  <Heart className={`h-5 w-5 ${isFavorite ? 'fill-current' : ''}`} />
                </button>
              )}
            </div>

            <div>
              <input
                type="range"
                min={0}
                max={safeDuration || 100}
                step={0.5}
                value={safeDuration ? Math.min(currentTime, safeDuration) : 0}
                disabled={!currentTrack || safeDuration === 0}
                onChange={(e) => onSeek(Number(e.target.value))}
                aria-label="Seek audio position"
                className="skytunes-range w-full"
              />
              <div className="mt-1 flex justify-between font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                <span>{formatDuration(currentTime)}</span>
                <span>{formatDuration(safeDuration)}</span>
              </div>
            </div>

            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={onToggleShuffle}
                aria-label={shuffleAriaLabel}
                aria-pressed={resolvedShuffleMode !== 'off'}
                title={shuffleTitle}
                className={`relative flex h-12 w-12 items-center justify-center rounded-xl ${
                  resolvedShuffleMode === 'smart'
                    ? 'neon-bg font-semibold'
                    : resolvedShuffleMode === 'shuffle'
                      ? 'neon-bg-soft neon-text'
                      : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Shuffle className="h-5 w-5" />
                {resolvedShuffleMode === 'smart' && (
                  <Sparkles className="absolute right-2 top-2 h-3 w-3" />
                )}
              </button>
              <button
                type="button"
                onClick={onPrev}
                aria-label="Previous track"
                className="flex h-12 w-12 items-center justify-center rounded-xl text-slate-800 dark:text-slate-100"
              >
                <SkipBack className="h-7 w-7 fill-current" />
              </button>
              <button
                type="button"
                onClick={onTogglePlay}
                disabled={!currentTrack && !canPlayInitial}
                aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
                className="neon-bg neon-pulse flex h-16 w-16 items-center justify-center rounded-2xl shadow-lg disabled:opacity-45"
              >
                {isBuffering ? (
                  <span className="h-6 w-6 animate-spin rounded-full border-2 border-current border-t-transparent" />
                ) : isPlaying ? (
                  <Pause className="h-7 w-7 fill-current" />
                ) : (
                  <Play className="h-7 w-7 fill-current" />
                )}
              </button>
              <button
                type="button"
                onClick={onNext}
                aria-label="Next track"
                className="flex h-12 w-12 items-center justify-center rounded-xl text-slate-800 dark:text-slate-100"
              >
                <SkipForward className="h-7 w-7 fill-current" />
              </button>
              <button
                type="button"
                onClick={onCycleRepeat}
                aria-label={`Repeat mode: ${repeat}`}
                className={`flex h-12 w-12 items-center justify-center rounded-xl ${
                  repeat !== 'off' ? 'neon-bg-soft neon-text' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {repeat === 'one' ? (
                  <Repeat1 className="h-5 w-5" />
                ) : (
                  <Repeat className="h-5 w-5" />
                )}
              </button>
            </div>

            {/* Utility Bar: Queue, Lyrics, Sleep, Cast, Car Mode */}
            <div className="grid grid-cols-5 gap-2 border-t border-slate-200/80 pt-3 dark:border-slate-800/80">
              <button
                type="button"
                onClick={() => {
                  setMobileExpanded(false);
                  onOpenQueue?.();
                }}
                aria-label="Queue"
                className="flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-xl text-[10px] font-medium text-slate-600 dark:text-slate-300"
              >
                <ListMusic className="h-4 w-4" />
                <span>Queue</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileExpanded(false);
                  onOpenLyrics?.();
                }}
                aria-label="Lyrics"
                className="flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-xl text-[10px] font-medium text-slate-600 dark:text-slate-300"
              >
                <AlignLeft className="h-4 w-4" />
                <span>Lyrics</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileExpanded(false);
                  onOpenSleepTimer?.();
                }}
                aria-label="Sleep timer"
                className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-xl text-[10px] font-medium ${
                  sleepTimer.mode !== 'off' ? 'neon-text' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Moon className="h-4 w-4" />
                <span>{sleepLabel || 'Sleep'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileExpanded(false);
                  onOpenCast?.();
                }}
                aria-label="Cast"
                className="flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-xl text-[10px] font-medium text-slate-600 dark:text-slate-300"
              >
                <Cast className="h-4 w-4" />
                <span>Cast</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileExpanded(false);
                  onOpenCarMode?.();
                }}
                aria-label="Car mode"
                className="flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-xl text-[10px] font-medium text-slate-600 dark:text-slate-300"
              >
                <Car className="h-4 w-4" />
                <span>Car</span>
              </button>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onToggleMute}
                aria-label={isMuted ? 'Unmute volume' : 'Mute volume'}
                className="flex h-10 w-10 items-center justify-center text-slate-600 dark:text-slate-300"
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
                aria-label="Master volume"
                className="skytunes-range flex-1"
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
};

