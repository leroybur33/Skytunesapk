import React, { memo, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlignLeft,
  AudioLines,
  Car,
  ChevronDown,
  Heart,
  ListMusic,
  Maximize2,
  Mic,
  Moon,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  Sparkles,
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
  VisualizerStyle,
} from '../types/skytunes';
import { DEFAULT_SETTINGS, formatDuration, formatTrackAudioSpecs } from '../utils/audioMath';
import {
  VISUALIZER_PERMISSION_RATIONALE,
  type VisualizerPermissionStatus,
} from '../utils/visualizerPermission';
import { NowPlayingSheet, type NowPlayingSheetTab } from './NowPlayingSheet';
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
  pulseSpeed?: number;
  lowPowerBackground: boolean;
  canPlayInitial: boolean;
  isFavorite?: boolean;
  queueCount?: number;
  sleepTimer?: SleepTimerState;
  sleepRemainingSec?: number;
  firestickMode?: boolean;
  visualizerStyle?: VisualizerStyle;
  audioFxSummary?: string;
  activeTrackSpecs?: TrackAudioSpecs | null;
  visualizerPermissionGranted?: boolean;
  visualizerPermissionStatus?: VisualizerPermissionStatus;
  visualizerPrePromptOpen?: boolean;
  visualizerInitFailed?: boolean;
  visualizerError?: string;
  onRequestVisualizerPermission?: () => void;
  onConfirmVisualizerPrompt?: () => void;
  onDismissVisualizerPrompt?: () => void;
  onOpenAppSettings?: () => void;
  onRecheckVisualizerPermission?: () => void;
  onVisualizerScreenOpenChange?: (open: boolean) => void;
  settings?: SkytunesSettings;
  onUpdateSettings?: (patch: Partial<SkytunesSettings>) => void;
  onApplyEqPreset?: (presetId: string) => void;
  detectedOutput?: AudioOutputStatus;
  spatializerStatus?: SpatializerStatus;
  onSetSleepTimer?: (
    mode: SleepTimerState['mode'],
    durationMin?: number | null,
    fadeOut?: boolean
  ) => void;
  analyserRef: React.RefObject<AnalyserNode | null>;
  nativeFftBinsRef?: React.RefObject<Uint8Array | null>;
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
  onOpenCarMode?: () => void;
}

const SpaceshipDeckComponent: React.FC<SpaceshipDeckProps> = ({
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
  lowPowerBackground,
  canPlayInitial,
  isFavorite = false,
  queueCount = 0,
  sleepTimer = { mode: 'off', endsAtMs: null, durationMin: null, fadeOut: true },
  sleepRemainingSec = 0,
  firestickMode = false,
  visualizerStyle,
  audioFxSummary,
  activeTrackSpecs,
  visualizerPermissionGranted = false,
  visualizerPermissionStatus = visualizerPermissionGranted ? 'granted' : 'prompt_required',
  visualizerPrePromptOpen = false,
  visualizerInitFailed = false,
  visualizerError = '',
  onRequestVisualizerPermission,
  onConfirmVisualizerPrompt,
  onDismissVisualizerPrompt,
  onOpenAppSettings,
  onRecheckVisualizerPermission,
  onVisualizerScreenOpenChange,
  settings = DEFAULT_SETTINGS,
  onUpdateSettings,
  onApplyEqPreset,
  detectedOutput,
  spatializerStatus,
  onSetSleepTimer,
  analyserRef,
  nativeFftBinsRef,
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
  onOpenCarMode,
}) => {
  const [nowPlayingOpen, setNowPlayingOpen] = useState(false);
  const [activeSheetTab, setActiveSheetTab] = useState<NowPlayingSheetTab | null>(null);
  const [showRemainingTime, setShowRemainingTime] = useState(false);

  useEffect(() => {
    onVisualizerScreenOpenChange?.(nowPlayingOpen);
    return () => {
      if (nowPlayingOpen) {
        onVisualizerScreenOpenChange?.(false);
      }
    };
  }, [nowPlayingOpen, onVisualizerScreenOpenChange]);

  const resolvedShuffleMode: ShuffleMode = shuffleMode ?? (shuffle ? 'shuffle' : 'off');
  const shuffleAriaLabel = `Shuffle mode: ${resolvedShuffleMode}`;
  const shuffleTitle =
    resolvedShuffleMode === 'smart'
      ? 'Smart Shuffle: anti-clump & library discovery (click to turn off)'
      : resolvedShuffleMode === 'shuffle'
        ? 'Shuffle: standard (click for Smart Shuffle)'
        : 'Shuffle: off (click to enable shuffle)';
  const safeDuration = duration > 0 ? duration : 0;
  const progressRatio = safeDuration > 0 ? Math.min(1, Math.max(0, currentTime / safeDuration)) : 0;

  const sleepLabel =
    sleepTimer.mode === 'duration'
      ? `${Math.floor(sleepRemainingSec / 60)}:${(sleepRemainingSec % 60).toString().padStart(2, '0')}`
      : sleepTimer.mode === 'end-of-song'
        ? 'EOS'
        : null;

  const formattedSpecs = useMemo(() => {
    const specs = activeTrackSpecs ?? currentTrack?.audioSpecs;
    return formatTrackAudioSpecs(specs, currentTrack?.mimeType);
  }, [activeTrackSpecs, currentTrack?.audioSpecs, currentTrack?.mimeType]);

  const statusLine = useMemo(() => {
    const parts: string[] = [];
    if (formattedSpecs) parts.push(formattedSpecs);
    if (audioFxSummary) parts.push(audioFxSummary);
    return parts.join(' · ') || 'Direct PCM Stereo';
  }, [audioFxSummary, formattedSpecs]);

  return (
    <>
      {/* Desktop Hardware-Accelerated Spaceship Audio Deck */}
      <section
        aria-label="Spaceship Audio Deck"
        data-testid="spaceship-deck"
        className="hull-panel neon-border-active skytunes-gpu-layer relative hidden overflow-hidden rounded-2xl p-4 transition-colors md:block"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-slate-200/50 dark:bg-slate-800/60"
        >
          <div
            className="neon-bg skytunes-gpu-layer h-full w-full origin-left will-change-transform transition-transform duration-150"
            style={{ transform: `scaleX(${progressRatio.toFixed(4)})` }}
          />
        </div>

        <div className="flex flex-col gap-3.5 lg:flex-row lg:items-center lg:gap-5">
          {/* Track Identity & Click-to-Expand Cover */}
          <div className="flex min-w-0 items-center gap-3.5 lg:w-80 lg:shrink-0">
            <button
              type="button"
              onClick={() => setNowPlayingOpen(true)}
              aria-label="Open full Now Playing view"
              title="Expand Now Playing view"
              className="group relative h-14 w-14 shrink-0 text-left focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              {!firestickMode && isPlaying && (
                <div
                  aria-hidden="true"
                  className="neon-bg skytunes-gpu-layer pointer-events-none absolute -inset-1 rounded-2xl opacity-30 blur-md"
                />
              )}
              <div className="relative h-14 w-14 overflow-hidden rounded-xl border border-slate-300/70 bg-slate-900 dark:border-slate-700/80">
                <img
                  src={currentTrack?.artworkUrl || '/pwa-192x192.png'}
                  alt={currentTrack ? `${currentTrack.title} cover` : 'Skytunes'}
                  referrerPolicy="no-referrer"
                  decoding="async"
                  className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                />
                <span className="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 transition-opacity group-hover:opacity-100">
                  <Maximize2 className="h-4 w-4 text-white" />
                </span>
              </div>
            </button>

            <div className="min-w-0 flex-1">
              <button
                type="button"
                onClick={() => setNowPlayingOpen(true)}
                className="block max-w-full truncate text-left font-display text-sm font-bold text-slate-900 hover:underline sm:text-base dark:text-slate-50"
              >
                {currentTrack ? currentTrack.title : 'Skytunes Deck Ready'}
              </button>
              <p className="truncate text-xs text-slate-600 dark:text-slate-300">
                {currentTrack
                  ? `${currentTrack.artist} · ${currentTrack.folderName}`
                  : 'Select a song from your Library to begin streaming'}
              </p>
              <p
                data-testid="deck-status-specs"
                className="mt-0.5 truncate font-mono text-[11px] font-medium text-slate-500 dark:text-slate-400"
              >
                {playbackError ? (
                  <span className="text-rose-500">{playbackError}</span>
                ) : isCrossfading ? (
                  <span className="neon-text">Crossfading decks</span>
                ) : isSmartPick ? (
                  <span className="inline-flex items-center gap-1 neon-text">
                    <Sparkles className="h-3 w-3 shrink-0" />
                    <span>Smart Pick</span>
                  </span>
                ) : (
                  statusLine
                )}
              </p>
            </div>

            {currentTrack && onToggleFavorite && (
              <button
                type="button"
                onClick={onToggleFavorite}
                aria-label={isFavorite ? 'Remove favorite' : 'Like song'}
                aria-pressed={isFavorite}
                className={`flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl transition-colors ${
                  isFavorite
                    ? 'text-rose-500 hover:bg-rose-500/10'
                    : 'text-slate-400 hover:bg-slate-200/70 hover:text-rose-400 dark:hover:bg-slate-800'
                }`}
              >
                <Heart className={`h-4 w-4 ${isFavorite ? 'fill-current' : ''}`} />
              </button>
            )}
          </div>

          {/* Center Transport + Scrubber + Real FFT Visualizer + Utility Controls */}
          <div className="flex flex-1 flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Primary Transport Cluster */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onToggleShuffle}
                  aria-label={shuffleAriaLabel}
                  aria-pressed={resolvedShuffleMode !== 'off'}
                  title={shuffleTitle}
                  className={`relative flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl transition-colors ${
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
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-700 transition-colors hover:bg-slate-200/70 active:scale-95 dark:text-slate-200 dark:hover:bg-slate-800/80"
                >
                  <SkipBack className="h-5 w-5" />
                </button>

                <button
                  type="button"
                  onClick={onTogglePlay}
                  disabled={!currentTrack && !canPlayInitial}
                  aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
                  className="neon-bg neon-pulse skytunes-gpu-layer flex h-12 w-12 items-center justify-center rounded-2xl shadow-md transition-transform hover:scale-105 active:scale-95 disabled:opacity-45"
                >
                  {isBuffering ? (
                    <span className="h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent" />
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
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-700 transition-colors hover:bg-slate-200/70 active:scale-95 dark:text-slate-200 dark:hover:bg-slate-800/80"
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

              {!firestickMode && (
                <div className="hidden flex-1 px-2 xl:block">
                  <SpectrumVisualizer
                    analyserRef={analyserRef}
                    nativeFftBinsRef={nativeFftBinsRef}
                    isPlaying={isPlaying}
                    neonColorHex={neonColorHex}
                    lowPowerBackground={lowPowerBackground}
                    style={visualizerStyle}
                    visualizerPermissionGranted={visualizerPermissionGranted}
                    visualizerPermissionStatus={visualizerPermissionStatus}
                    visualizerInitFailed={visualizerInitFailed}
                    visualizerError={visualizerError}
                    onRequestVisualizerPermission={onRequestVisualizerPermission}
                    onOpenAppSettings={onOpenAppSettings}
                  />
                </div>
              )}

              {/* Focused Utility Cluster */}
              <div data-testid="deck-utility-bar" className="flex items-center gap-1">
                <button
                  type="button"
                  data-testid="deck-expand-nowplaying-btn"
                  onClick={() => setNowPlayingOpen(true)}
                  aria-label="Expand Now Playing screen"
                  title="Full Now Playing Screen"
                  className="flex min-h-[42px] min-w-[42px] items-center justify-center rounded-xl text-slate-600 transition-colors hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/80 dark:hover:text-slate-50"
                >
                  <Maximize2 className="h-4 w-4" />
                </button>

                {onOpenQueue && (
                  <button
                    type="button"
                    data-testid="deck-queue-btn"
                    onClick={onOpenQueue}
                    aria-label="Open play queue"
                    title={`Up Next Queue (${queueCount})`}
                    className="relative flex min-h-[42px] min-w-[42px] items-center justify-center rounded-xl text-slate-600 transition-colors hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/80 dark:hover:text-slate-50"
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
                    data-testid="deck-lyrics-btn"
                    onClick={onOpenLyrics}
                    aria-label="Synced lyrics"
                    title="Synced Lyrics"
                    className="flex min-h-[42px] min-w-[42px] items-center justify-center rounded-xl text-slate-600 transition-colors hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/80 dark:hover:text-slate-50"
                  >
                    <AlignLeft className="h-4 w-4" />
                  </button>
                )}

                {onOpenSleepTimer && (
                  <button
                    type="button"
                    data-testid="deck-sleep-btn"
                    onClick={onOpenSleepTimer}
                    aria-label="Sleep timer"
                    title="Sleep Timer"
                    className={`flex min-h-[42px] min-w-[42px] items-center justify-center gap-1 rounded-xl px-2 transition-colors ${
                      sleepTimer.mode !== 'off'
                        ? 'neon-bg-soft neon-text'
                        : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/80 dark:hover:text-slate-50'
                    }`}
                  >
                    <Moon className="h-4 w-4 shrink-0" />
                    {sleepLabel && (
                      <span className="font-mono text-[11px] font-bold tabular-nums">
                        {sleepLabel}
                      </span>
                    )}
                  </button>
                )}

                {onOpenCarMode && (
                  <button
                    type="button"
                    data-testid="deck-car-btn"
                    onClick={onOpenCarMode}
                    aria-label="Car mode"
                    title="Car Mode"
                    className="flex min-h-[42px] min-w-[42px] items-center justify-center rounded-xl text-slate-600 transition-colors hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/80 dark:hover:text-slate-50"
                  >
                    <Car className="h-4 w-4" />
                  </button>
                )}

                <div className="mx-0.5 h-5 w-px bg-slate-200 dark:bg-slate-800" />

                <button
                  type="button"
                  onClick={onToggleMute}
                  aria-label={isMuted ? 'Unmute volume' : 'Mute volume'}
                  className="flex min-h-[42px] min-w-[40px] items-center justify-center rounded-xl text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800/80"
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
                  className="skytunes-range w-20"
                />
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
              <button
                type="button"
                onClick={() => setShowRemainingTime((v) => !v)}
                aria-label={showRemainingTime ? 'Show total duration' : 'Show remaining time'}
                title="Click to toggle remaining / total time"
                className="w-12 text-left font-mono text-xs text-slate-600 tabular-nums hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
              >
                {showRemainingTime && safeDuration > 0
                  ? `-${formatDuration(Math.max(0, safeDuration - currentTime))}`
                  : formatDuration(safeDuration)}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Docked Mobile Mini-Player (above 56px bottom nav + safe inset) */}
      <div
        role="region"
        aria-label="Mini audio player"
        data-testid="mobile-mini-player"
        className="skytunes-gpu-layer fixed bottom-[calc(56px+max(0.5rem,env(safe-area-inset-bottom))+4px)] left-2 right-2 z-30 overflow-hidden rounded-2xl border border-slate-200/90 bg-white/95 shadow-lg md:hidden dark:border-slate-800 dark:bg-[#0D131F]/95"
      >
        <div className="h-[2px] w-full overflow-hidden bg-slate-200 dark:bg-slate-800">
          <div
            className="neon-bg skytunes-gpu-layer h-full w-full origin-left will-change-transform transition-transform duration-150"
            style={{ transform: `scaleX(${progressRatio.toFixed(4)})` }}
          />
        </div>

        <div className="flex h-[58px] items-center justify-between gap-1.5 px-2.5">
          <button
            type="button"
            data-testid="mini-player-expand-btn"
            onClick={() => setNowPlayingOpen(true)}
            aria-label="Expand full player"
            className="flex min-h-[48px] min-w-0 flex-1 items-center gap-2.5 text-left"
          >
            <div className="h-11 w-11 shrink-0 overflow-hidden rounded-xl bg-slate-900">
              <img
                src={currentTrack?.artworkUrl || '/pwa-192x192.png'}
                alt=""
                referrerPolicy="no-referrer"
                decoding="async"
                className="h-full w-full object-cover"
              />
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-bold text-slate-900 dark:text-slate-50">
                {currentTrack ? currentTrack.title : 'Skytunes Deck Ready'}
              </p>
              <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                {playbackError
                  ? playbackError
                  : currentTrack
                    ? `${currentTrack.artist}${formattedSpecs ? ` · ${formattedSpecs}` : ''}`
                    : audioFxSummary || 'Tap to open player'}
              </p>
            </div>
          </button>

          <div className="flex shrink-0 items-center gap-0.5">
            {currentTrack && onToggleFavorite && (
              <button
                type="button"
                onClick={onToggleFavorite}
                aria-label={isFavorite ? 'Remove favorite' : 'Like song'}
                aria-pressed={isFavorite}
                className={`flex min-h-[48px] min-w-[44px] items-center justify-center rounded-xl ${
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
              className="neon-bg skytunes-gpu-layer flex h-12 w-12 items-center justify-center rounded-xl font-semibold disabled:opacity-45"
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
              className="flex min-h-[48px] min-w-[44px] items-center justify-center rounded-xl text-slate-700 dark:text-slate-200"
            >
              <SkipForward className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Zero-Scroll Single-Screen Now Playing Deck (360dp Portrait & Landscape Safe) */}
      {nowPlayingOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Now Playing"
          data-testid="now-playing-screen"
          className="skytunes-gpu-layer fixed inset-0 z-[45] flex h-dvh flex-col justify-between overflow-hidden bg-slate-50 px-4 pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] px-safe sm:px-8 sm:py-5 dark:bg-[#080B12]"
        >
          {!firestickMode && currentTrack?.artworkUrl && (
            <div
              aria-hidden="true"
              className="pointer-events-none fixed inset-0 -z-10 overflow-hidden opacity-20 dark:opacity-25"
            >
              <img
                src={currentTrack.artworkUrl}
                alt=""
                referrerPolicy="no-referrer"
                className="h-full w-full scale-125 object-cover blur-3xl"
              />
            </div>
          )}

          {/* Top Bar (48dp touch targets) */}
          <div className="mx-auto flex h-12 w-full max-w-4xl shrink-0 items-center justify-between gap-2">
            <button
              type="button"
              data-testid="now-playing-close-btn"
              onClick={() => {
                setActiveSheetTab(null);
                setNowPlayingOpen(false);
              }}
              aria-label="Collapse now playing"
              className="flex min-h-[48px] min-w-[48px] items-center justify-center rounded-xl border border-slate-200/80 bg-white/75 text-slate-700 hover:bg-white dark:border-slate-800 dark:bg-slate-900/75 dark:text-slate-200"
            >
              <ChevronDown className="h-6 w-6" />
            </button>

            <div className="min-w-0 flex-1 text-center">
              <p className="truncate font-mono text-[10px] font-semibold tracking-widest text-slate-500 uppercase dark:text-slate-400">
                {audioFxSummary || 'Direct Stereo Output'}
              </p>
              <p className="truncate text-xs font-semibold text-slate-800 dark:text-slate-200">
                {currentTrack?.folderName || 'Skytunes Deck'}
              </p>
            </div>

            {onOpenCarMode ? (
              <button
                type="button"
                onClick={onOpenCarMode}
                aria-label="Open Car Mode"
                title="Car Mode"
                className="flex min-h-[48px] min-w-[48px] items-center justify-center rounded-xl border border-slate-200/80 bg-white/75 text-slate-700 hover:bg-white dark:border-slate-800 dark:bg-slate-900/75 dark:text-slate-200"
              >
                <Car className="h-5 w-5" />
              </button>
            ) : (
              <div className="w-12" />
            )}
          </div>

          {/* Center Main Area: Stacks cleanly in portrait; 2-column side-by-side in landscape */}
          <div className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col items-center justify-evenly gap-2 landscape:grid landscape:grid-cols-[auto_1fr] landscape:items-center landscape:gap-6">
            {/* Hero Artwork */}
            <div className="relative flex shrink-0 items-center justify-center">
              {!firestickMode && isPlaying && (
                <div
                  aria-hidden="true"
                  className="neon-bg skytunes-gpu-layer pointer-events-none absolute -inset-2.5 rounded-3xl opacity-20 blur-xl"
                />
              )}
              <div className="neon-border-active relative h-[min(30dvh,50vw,216px)] w-[min(30dvh,50vw,216px)] overflow-hidden rounded-2xl bg-slate-900 shadow-2xl sm:h-[min(34dvh,290px)] sm:w-[min(34dvh,290px)] landscape:h-[min(56dvh,188px)] landscape:w-[min(56dvh,188px)]">
                <img
                  src={currentTrack?.artworkUrl || '/pwa-512x512.png'}
                  alt={currentTrack ? `${currentTrack.title} cover` : 'Skytunes'}
                  referrerPolicy="no-referrer"
                  decoding="async"
                  className="h-full w-full object-cover"
                />
              </div>
            </div>

            {/* Metadata + Visualizer + Seek + Transport + 5-Button Sheet Strip */}
            <div className="flex w-full max-w-md min-w-0 flex-col justify-center gap-2 sm:gap-2.5 landscape:max-w-none landscape:gap-1.5">
              {/* Title + Artist + Favorite */}
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <h2 className="truncate font-display text-lg font-bold text-slate-900 sm:text-xl dark:text-slate-50">
                    {currentTrack ? currentTrack.title : 'Audio Deck Ready'}
                  </h2>
                  <p className="truncate text-xs text-slate-600 sm:text-sm dark:text-slate-400">
                    {currentTrack
                      ? `${currentTrack.artist}${formattedSpecs ? ` · ${formattedSpecs}` : ''}`
                      : 'Select a track from Library or Search'}
                  </p>
                  {playbackError && (
                    <p role="alert" className="truncate text-[11px] text-rose-500">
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
                    className={`flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-xl border ${
                      isFavorite
                        ? 'border-rose-500/40 bg-rose-500/15 text-rose-500'
                        : 'border-slate-300 text-slate-500 dark:border-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <Heart className={`h-5 w-5 ${isFavorite ? 'fill-current' : ''}`} />
                  </button>
                )}
              </div>

              {/* Compact Live Visualizer */}
              {!firestickMode && (
                <div className="w-full">
                  <SpectrumVisualizer
                    analyserRef={analyserRef}
                    nativeFftBinsRef={nativeFftBinsRef}
                    isPlaying={isPlaying}
                    neonColorHex={neonColorHex}
                    lowPowerBackground={lowPowerBackground}
                    style={visualizerStyle}
                    visualizerPermissionGranted={visualizerPermissionGranted}
                    visualizerPermissionStatus={visualizerPermissionStatus}
                    visualizerInitFailed={visualizerInitFailed}
                    visualizerError={visualizerError}
                    onRequestVisualizerPermission={onRequestVisualizerPermission}
                    onOpenAppSettings={onOpenAppSettings}
                    heightClassName="h-11 sm:h-14 landscape:h-9"
                  />
                </div>
              )}

              {/* Seek Bar */}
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
                <div className="mt-0.5 flex justify-between font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                  <span>{formatDuration(currentTime)}</span>
                  <button
                    type="button"
                    onClick={() => setShowRemainingTime((v) => !v)}
                    className="hover:text-slate-800 dark:hover:text-slate-200"
                  >
                    {showRemainingTime && safeDuration > 0
                      ? `-${formatDuration(Math.max(0, safeDuration - currentTime))}`
                      : formatDuration(safeDuration)}
                  </button>
                </div>
              </div>

              {/* Primary Transport Controls (>=48dp Uniform Touch Targets) */}
              <div className="flex items-center justify-between gap-1">
                <button
                  type="button"
                  onClick={onToggleShuffle}
                  aria-label={shuffleAriaLabel}
                  aria-pressed={resolvedShuffleMode !== 'off'}
                  title={shuffleTitle}
                  className={`relative flex min-h-[48px] min-w-[48px] items-center justify-center rounded-xl ${
                    resolvedShuffleMode === 'smart'
                      ? 'neon-bg font-semibold'
                      : resolvedShuffleMode === 'shuffle'
                        ? 'neon-bg-soft neon-text'
                        : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <Shuffle className="h-5 w-5" />
                  {resolvedShuffleMode === 'smart' && (
                    <Sparkles className="absolute right-2 top-2 h-2.5 w-2.5" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={onPrev}
                  aria-label="Previous track"
                  className="flex min-h-[48px] min-w-[48px] items-center justify-center rounded-xl text-slate-800 dark:text-slate-100"
                >
                  <SkipBack className="h-6 w-6 fill-current" />
                </button>

                <button
                  type="button"
                  data-testid="now-playing-toggle-play"
                  onClick={onTogglePlay}
                  disabled={!currentTrack && !canPlayInitial}
                  aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
                  className="neon-bg neon-pulse skytunes-gpu-layer flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl shadow-lg disabled:opacity-45 landscape:h-12 landscape:w-12"
                >
                  {isBuffering ? (
                    <span className="h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent" />
                  ) : isPlaying ? (
                    <Pause className="h-6 w-6 fill-current" />
                  ) : (
                    <Play className="h-6 w-6 fill-current" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={onNext}
                  aria-label="Next track"
                  className="flex min-h-[48px] min-w-[48px] items-center justify-center rounded-xl text-slate-800 dark:text-slate-100"
                >
                  <SkipForward className="h-6 w-6 fill-current" />
                </button>

                <button
                  type="button"
                  onClick={onCycleRepeat}
                  aria-label={`Repeat mode: ${repeat}`}
                  className={`flex min-h-[48px] min-w-[48px] items-center justify-center rounded-xl ${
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

              {/* 5 Uniform Quick Sheet/Modal Buttons Always Visible (Never closes Now Playing!) */}
              <div
                data-testid="now-playing-action-bar"
                className="grid grid-cols-5 gap-1.5 border-t border-slate-200/80 pt-2 dark:border-slate-800/80"
              >
                <button
                  type="button"
                  data-testid="np-action-lyrics"
                  onClick={() => onOpenLyrics?.()}
                  aria-label="Lyrics"
                  className="flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-xl text-[10px] font-semibold text-slate-600 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800/60"
                >
                  <AlignLeft className="h-4 w-4" />
                  <span>Lyrics</span>
                </button>

                <button
                  type="button"
                  data-testid="np-action-queue"
                  onClick={() => onOpenQueue?.()}
                  aria-label="Queue"
                  className="flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-xl text-[10px] font-semibold text-slate-600 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800/60"
                >
                  <ListMusic className="h-4 w-4" />
                  <span>Queue</span>
                </button>

                <button
                  type="button"
                  data-testid="np-action-eq"
                  onClick={() => setActiveSheetTab('eq')}
                  aria-label="Equalizer"
                  className={`flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-xl text-[10px] font-semibold transition-colors ${
                    settings.eqEnabled
                      ? 'neon-bg-soft neon-text'
                      : 'text-slate-600 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <Sliders className="h-4 w-4" />
                  <span>EQ</span>
                </button>

                <button
                  type="button"
                  data-testid="np-action-effects"
                  onClick={() => setActiveSheetTab('effects')}
                  aria-label="Effects and Sleep Timer"
                  className={`flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-xl text-[10px] font-semibold transition-colors ${
                    sleepTimer.mode !== 'off' ||
                    settings.bassBoostStrength > 0 ||
                    settings.virtualizerStrength > 0
                      ? 'neon-bg-soft neon-text'
                      : 'text-slate-600 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <AudioLines className="h-4 w-4" />
                  <span>{sleepLabel ? sleepLabel : 'Effects'}</span>
                </button>

                <button
                  type="button"
                  data-testid="np-action-visualizer"
                  onClick={() => setActiveSheetTab('visualizer')}
                  aria-label="Visualizer settings and permission"
                  className={`flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-xl text-[10px] font-semibold transition-colors ${
                    visualizerPermissionStatus !== 'granted'
                      ? 'border border-amber-400/50 bg-amber-500/10 text-amber-500'
                      : 'text-slate-600 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <Activity className="h-4 w-4" />
                  <span>Visual</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Slide-Over Bottom Sheet for EQ, Effects & Sleep Timer, and Visualizer */}
      <NowPlayingSheet
        openTab={activeSheetTab}
        onSelectTab={setActiveSheetTab}
        onClose={() => setActiveSheetTab(null)}
        settings={settings}
        onUpdateSettings={(patch) => onUpdateSettings?.(patch)}
        onApplyEqPreset={(id) => onApplyEqPreset?.(id)}
        detectedOutput={detectedOutput}
        spatializerStatus={spatializerStatus}
        sleepTimer={sleepTimer}
        sleepRemainingSec={sleepRemainingSec}
        onSetSleepTimer={
          onSetSleepTimer ||
          (() => {
            onOpenSleepTimer?.();
          })
        }
        visualizerPermissionStatus={visualizerPermissionStatus}
        visualizerInitFailed={visualizerInitFailed}
        visualizerError={visualizerError}
        onRequestVisualizerPermission={() => onRequestVisualizerPermission?.()}
        onOpenAppSettings={() => onOpenAppSettings?.()}
        onRecheckPermission={() => onRecheckVisualizerPermission?.()}
      />

      {/* Pre-Prompt Rationale Dialog (Always shown BEFORE system RECORD_AUDIO prompt) */}
      {visualizerPrePromptOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Visualizer Microphone Permission Explanation"
          data-testid="visualizer-preprompt-modal"
          className="fixed inset-0 z-[75] flex items-end justify-center bg-black/75 p-4 pb-safe pt-safe backdrop-blur-xs sm:items-center"
        >
          <div className="hull-panel w-full max-w-md rounded-2xl p-5 shadow-2xl">
            <div className="flex items-center gap-2.5">
              <div className="neon-bg-soft flex h-11 w-11 shrink-0 items-center justify-center rounded-xl neon-text">
                <Mic className="h-5 w-5" />
              </div>
              <div>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-50">
                  Live Waveform Permission
                </h3>
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Android AudioEffect Visualizer
                </p>
              </div>
            </div>

            <p
              data-testid="visualizer-preprompt-rationale"
              className="mt-3 text-sm leading-relaxed text-slate-700 dark:text-slate-200"
            >
              {VISUALIZER_PERMISSION_RATIONALE}.
            </p>

            {visualizerPermissionStatus === 'denied' && (
              <p className="mt-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                Permission was previously denied. You can allow it on the next Android prompt so the spectrum bars react to your music.
              </p>
            )}

            {visualizerPermissionStatus === 'permanently_denied' && (
              <p className="mt-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-300">
                Microphone permission is blocked by Android (&quot;Don&apos;t ask again&quot;). Open App Settings to enable Microphone for SkyTunes, then return here.
              </p>
            )}

            <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                data-testid="visualizer-preprompt-cancel"
                onClick={() => onDismissVisualizerPrompt?.()}
                className="min-h-[48px] rounded-xl border border-slate-300 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Not Now
              </button>

              {visualizerPermissionStatus === 'permanently_denied' ? (
                <button
                  type="button"
                  data-testid="visualizer-preprompt-settings"
                  onClick={() => onOpenAppSettings?.()}
                  className="neon-bg min-h-[48px] rounded-xl px-5 text-xs font-bold"
                >
                  Open App Settings
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="visualizer-preprompt-confirm"
                  onClick={() => onConfirmVisualizerPrompt?.()}
                  className="neon-bg min-h-[48px] rounded-xl px-5 text-xs font-bold"
                >
                  Continue &amp; Allow
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export const SpaceshipDeck = memo(SpaceshipDeckComponent);
