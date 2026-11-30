import { useCallback, useEffect, useRef, useState } from 'react';
import { getDriveAccessToken } from '../services/driveAuth';
import type { RepeatMode, ShuffleMode, SleepTimerState, Track } from '../types/skytunes';
import { calculateCrossfadeGains, EQ_BANDS } from '../utils/audioMath';
import {
  evaluateAudioHeartbeat,
  isWaveformSilent,
  type WatchdogActionType,
} from '../utils/audioWatchdog';
import {
  cycleShuffleMode,
  pickInitialSmartIndex,
  pickNextShuffledIndex,
  stripSmartDiscoveryTracks,
} from '../utils/smartShuffle';

interface UseSkytunesAudioOptions {
  eqEnabled: boolean;
  eqGains: number[];
  crossfadeSeconds: number;
  lowPowerBackground: boolean;
  volumeNormalization?: boolean;
  allTracks?: Track[];
  initialTrack?: Track | null;
  initialQueue?: Track[];
  initialPositionSec?: number;
  onTrackStarted?: (track: Track) => void;
  onListeningTick?: (track: Track, deltaSec: number) => void;
  onFavoriteToggle?: (track: Track) => void;
}

interface NativeSyncSnapshot {
  trackId?: string;
  queueIndex?: number;
  title?: string;
  artist?: string;
  album?: string;
  isPlaying?: boolean;
  isBuffering?: boolean;
  isCrossfading?: boolean;
  currentTime?: number;
  duration?: number;
  volume?: number;
  isMuted?: boolean;
  shuffle?: boolean;
  shuffleMode?: ShuffleMode;
  repeat?: RepeatMode;
  playbackError?: string | null;
  sleepMode?: 'off' | 'duration' | 'end-of-song';
  sleepEndsAtMs?: number | null;
  sleepDurationMin?: number | null;
  sleepFadeOut?: boolean;
}

interface SkytunesAndroidBridgeApi {
  hasNativePlayer?: () => boolean;
  playNativeQueue?: (
    queueJson: string,
    startIndex: number,
    crossfadeSec: number,
    shuffle: boolean,
    shuffleMode: string,
    repeatMode: string,
    eqEnabled: boolean,
    eqGainsJson: string
  ) => void;
  nativeControl?: (action: string, valueMs: number) => void;
  updateNativeSettings?: (
    crossfadeSec: number,
    shuffle: boolean,
    shuffleMode: string,
    repeatMode: string,
    eqEnabled: boolean,
    eqGainsJson: string
  ) => void;
  setNormalization?: (enabled: boolean) => void;
  setSleepTimer?: (mode: string, durationMs: number, fadeOut: boolean) => void;
  updateNativeQueue?: (queueJson: string, queueIndex: number) => void;
  openCastPicker?: () => void;
  startVoiceRecognition?: () => void;
  updateWidgetFavorites?: (isFavorite: boolean) => void;
  shareInstalledApk?: () => void;
  syncPlaybackState: (
    title: string,
    artist: string,
    album: string,
    isPlaying: boolean,
    positionMs: number,
    durationMs: number,
    artworkUrl: string
  ) => void;
  isBatteryOptimizationIgnored?: () => boolean;
  requestIgnoreBatteryOptimization?: () => void;
  setStorageItem?: (key: string, value: string) => void;
  getStorageItem?: (key: string) => string | null;
  removeStorageItem?: (key: string) => void;
  requestSync?: () => void;
  canNativeShare?: () => boolean;
  shareAudioUrl?: (url: string, fileName: string, mimeType: string) => void;
  saveAudioUrl?: (url: string, fileName: string, mimeType: string) => void;
  getInstalledAppVersion?: () => string;
  openExternalUrl?: (url: string) => void;
}

export interface WatchdogPingResult {
  ok: boolean;
  action: WatchdogActionType;
  reason: string;
  throttled: boolean;
}

declare global {
  interface Window {
    SkytunesAndroidBridge?: SkytunesAndroidBridgeApi;
    __skytunesMediaAction?: (action: string, valueMs?: number) => void;
    __skytunesNativeSync?: (snapshot: NativeSyncSnapshot) => void;
    __skytunesWatchdogPing?: () => WatchdogPingResult;
    __skytunesVoiceResult?: (transcript: string) => void;
  }
}

interface AudioEngineState {
  currentTrack: Track | null;
  queue: Track[];
  queueIndex: number;
  isPlaying: boolean;
  isBuffering: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  isMuted: boolean;
  shuffle: boolean;
  shuffleMode: ShuffleMode;
  isSmartPick: boolean;
  repeat: RepeatMode;
  isCrossfading: boolean;
  playbackError: string | null;
}

function hasNativeAndroidPlayer(): boolean {
  try {
    return Boolean(window.SkytunesAndroidBridge?.hasNativePlayer?.());
  } catch {
    return false;
  }
}

export function useSkytunesAudio({
  eqEnabled,
  eqGains,
  crossfadeSeconds,
  lowPowerBackground,
  volumeNormalization = true,
  allTracks = [],
  initialTrack = null,
  initialQueue = [],
  initialPositionSec = 0,
  onTrackStarted,
  onListeningTick,
  onFavoriteToggle,
}: UseSkytunesAudioOptions) {
  const initialIndex =
    initialTrack && initialQueue.length > 0
      ? Math.max(
          0,
          initialQueue.findIndex((t) => t.id === initialTrack.id)
        )
      : initialTrack
        ? 0
        : -1;

  const safeInitialPos =
    typeof initialPositionSec === 'number' && Number.isFinite(initialPositionSec) && initialPositionSec > 0
      ? initialPositionSec
      : 0;

  const [state, setState] = useState<AudioEngineState>({
    currentTrack: initialTrack,
    queue: initialQueue.length > 0 ? initialQueue : initialTrack ? [initialTrack] : [],
    queueIndex: initialIndex,
    isPlaying: false,
    isBuffering: false,
    currentTime: safeInitialPos,
    duration: initialTrack?.durationSec || 0,
    volume: 0.85,
    isMuted: false,
    shuffle: false,
    shuffleMode: 'off',
    isSmartPick: false,
    repeat: 'all',
    isCrossfading: false,
    playbackError: null,
  });

  const [sleepTimer, setSleepTimerState] = useState<SleepTimerState>({
    mode: 'off',
    endsAtMs: null,
    durationMin: null,
    fadeOut: true,
  });
  const [sleepRemainingSec, setSleepRemainingSec] = useState(0);

  // Dual HTML5 audio decks for browser/PWA playback & crossfading
  const deckARef = useRef<HTMLAudioElement | null>(null);
  const deckBRef = useRef<HTMLAudioElement | null>(null);
  const activeDeckRef = useRef<'A' | 'B'>('A');
  const crossfadingRef = useRef(false);
  const crossfadeTimerRef = useRef<number | null>(null);
  const crossfadeDeadlineRef = useRef<number>(0);
  const crossfadeOutgoingRef = useRef<'A' | 'B' | null>(null);

  // Cached short-lived ticket for authenticated Google Picker streaming via HTTP Range proxy
  const streamTicketRef = useRef<{ token: string; ticket: string; expiresAt: number } | null>(null);

  // Web Audio API EQ, Volume Normalization Compressor, Sleep Fade, Master Gain & Analyzer graph
  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainARef = useRef<GainNode | null>(null);
  const gainBRef = useRef<GainNode | null>(null);
  const compressorRef = useRef<DynamicsCompressorNode | null>(null);
  const makeupGainRef = useRef<GainNode | null>(null);
  const sleepFadeGainRef = useRef<GainNode | null>(null);
  const masterGainRef = useRef<GainNode | null>(null);
  const eqFiltersRef = useRef<BiquadFilterNode[]>([]);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const graphConnectedRef = useRef(false);
  const corsRetriedByDeckRef = useRef<{ A: boolean; B: boolean }>({ A: false, B: false });
  const playAttemptIdRef = useRef(0);

  // Resume & telemetry refs
  const pendingResumeSeekRef = useRef<{ trackId: string; sec: number } | null>(
    initialTrack && safeInitialPos > 1 ? { trackId: initialTrack.id, sec: safeInitialPos } : null
  );
  const lastStartedTrackKeyRef = useRef<string>('');
  const sleepTimerRef = useRef<SleepTimerState>(sleepTimer);
  sleepTimerRef.current = sleepTimer;

  // Audio Watchdog tracking refs
  const watchdogLastTimeRef = useRef(-1);
  const watchdogStallsRef = useRef(0);
  const watchdogSilentTicksRef = useRef(0);
  const watchdogLastPingAtRef = useRef(Date.now());
  const watchdogRecoveringRef = useRef(false);
  const watchdogSampleBufRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const webRetryCountRef = useRef(0);
  const reinitiateRef = useRef<((resumeAtSec: number) => Promise<void>) | null>(null);

  // Smart Shuffle tracking refs (no-repeat cycle, history stack for Prev, discovery pool)
  const playedIdsRef = useRef<Set<string>>(new Set());
  const recentIdsRef = useRef<string[]>([]);
  const historyIdsRef = useRef<string[]>([]);
  const smartPickIdsRef = useRef<Set<string>>(new Set());
  const playedSinceDiscoveryRef = useRef(0);

  // Latest state refs for event handlers & MediaSession callbacks
  const stateRef = useRef(state);
  stateRef.current = state;
  const crossfadeSecondsRef = useRef(crossfadeSeconds);
  crossfadeSecondsRef.current = crossfadeSeconds;
  const eqEnabledRef = useRef(eqEnabled);
  eqEnabledRef.current = eqEnabled;
  const eqGainsRef = useRef(eqGains);
  eqGainsRef.current = eqGains;
  const volumeNormRef = useRef(volumeNormalization);
  volumeNormRef.current = volumeNormalization;
  const allTracksRef = useRef(allTracks);
  allTracksRef.current = allTracks;
  const onTrackStartedRef = useRef(onTrackStarted);
  onTrackStartedRef.current = onTrackStarted;
  const onListeningTickRef = useRef(onListeningTick);
  onListeningTickRef.current = onListeningTick;
  const onFavoriteToggleRef = useRef(onFavoriteToggle);
  onFavoriteToggleRef.current = onFavoriteToggle;

  const getActiveDeck = () =>
    activeDeckRef.current === 'A' ? deckARef.current : deckBRef.current;

  const getInactiveDeck = () =>
    activeDeckRef.current === 'A' ? deckBRef.current : deckARef.current;

  const getDeckGain = (deckKey: 'A' | 'B') =>
    deckKey === 'A' ? gainARef.current : gainBRef.current;

  const obtainDriveStreamTicket = useCallback(async (token: string): Promise<string | null> => {
    const cached = streamTicketRef.current;
    if (cached && cached.token === token && cached.expiresAt > Date.now() + 30_000) {
      return cached.ticket;
    }
    try {
      const res = await fetch('/api/drive/stream-ticket', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { ticket?: string };
      if (!data.ticket) return null;
      streamTicketRef.current = {
        token,
        ticket: data.ticket,
        expiresAt: Date.now() + 12 * 60 * 1000,
      };
      return data.ticket;
    } catch {
      return null;
    }
  }, []);

  const resolveTrackStreamUrl = useCallback(
    async (track: Track): Promise<string> => {
      if (track.sourceType === 'drive-picker' && track.driveFileId) {
        const fileName = encodeURIComponent(track.fileName || `${track.title}.mp3`);
        const fileId = encodeURIComponent(track.driveFileId);
        const token = getDriveAccessToken();
        if (token) {
          const ticket = await obtainDriveStreamTicket(token);
          if (ticket) {
            return `/api/drive/auth-stream/${fileId}?ticket=${encodeURIComponent(ticket)}&name=${fileName}`;
          }
        }
        return `/api/drive/stream/${fileId}?name=${fileName}`;
      }
      return track.streamUrl;
    },
    [obtainDriveStreamTicket]
  );

  const initAudioElementsIfNeeded = useCallback(() => {
    if (!deckARef.current) {
      const a = new Audio();
      a.crossOrigin = 'anonymous';
      a.preload = 'metadata';
      (a as HTMLAudioElement & { playsInline?: boolean }).playsInline = true;
      deckARef.current = a;
    }
    if (!deckBRef.current) {
      const b = new Audio();
      b.crossOrigin = 'anonymous';
      b.preload = 'metadata';
      (b as HTMLAudioElement & { playsInline?: boolean }).playsInline = true;
      deckBRef.current = b;
    }
  }, []);

  const ensureWebAudioGraph = useCallback(async () => {
    if (hasNativeAndroidPlayer()) return;
    initAudioElementsIfNeeded();

    const resumeCtx = async (ctx: AudioContext) => {
      if (ctx.state === 'suspended') {
        await Promise.race([
          ctx.resume().catch(() => {}),
          new Promise<void>((resolve) => window.setTimeout(resolve, 250)),
        ]);
      }
    };

    if (graphConnectedRef.current || !deckARef.current || !deckBRef.current) {
      if (audioCtxRef.current) {
        await resumeCtx(audioCtxRef.current);
      }
      return;
    }

    try {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;

      const ctx = new Ctx();
      audioCtxRef.current = ctx;

      ctx.addEventListener('statechange', () => {
        if (ctx.state === 'suspended' && stateRef.current.isPlaying) {
          void ctx.resume().catch(() => {});
        }
      });

      const srcA = ctx.createMediaElementSource(deckARef.current);
      const srcB = ctx.createMediaElementSource(deckBRef.current);

      const gainA = ctx.createGain();
      const gainB = ctx.createGain();
      gainA.gain.value = 1;
      gainB.gain.value = 1;
      gainARef.current = gainA;
      gainBRef.current = gainB;

      const filters: BiquadFilterNode[] = EQ_BANDS.map((band, index) => {
        const filter = ctx.createBiquadFilter();
        if (index === 0) filter.type = 'lowshelf';
        else if (index === EQ_BANDS.length - 1) filter.type = 'highshelf';
        else filter.type = 'peaking';
        filter.frequency.value = band.freq;
        filter.Q.value = 1.25;
        filter.gain.value = eqEnabledRef.current ? (eqGainsRef.current[index] ?? 0) : 0;
        return filter;
      });
      eqFiltersRef.current = filters;

      const compressor = ctx.createDynamicsCompressor();
      const normOn = volumeNormRef.current;
      compressor.threshold.value = normOn ? -18 : 0;
      compressor.knee.value = normOn ? 18 : 0;
      compressor.ratio.value = normOn ? 5 : 1;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.22;
      compressorRef.current = compressor;

      const makeupGain = ctx.createGain();
      makeupGain.gain.value = normOn ? 1.22 : 1.0;
      makeupGainRef.current = makeupGain;

      const sleepFadeGain = ctx.createGain();
      sleepFadeGain.gain.value = 1.0;
      sleepFadeGainRef.current = sleepFadeGain;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.78;
      analyserRef.current = analyser;

      const masterGain = ctx.createGain();
      masterGain.gain.value = stateRef.current.isMuted ? 0 : stateRef.current.volume;
      masterGainRef.current = masterGain;

      srcA.connect(gainA);
      srcB.connect(gainB);
      gainA.connect(filters[0]);
      gainB.connect(filters[0]);
      for (let i = 0; i < filters.length - 1; i++) {
        filters[i].connect(filters[i + 1]);
      }
      filters[filters.length - 1].connect(compressor);
      compressor.connect(makeupGain);
      makeupGain.connect(sleepFadeGain);
      sleepFadeGain.connect(analyser);
      analyser.connect(masterGain);
      masterGain.connect(ctx.destination);

      graphConnectedRef.current = true;
      await resumeCtx(ctx);
    } catch {
      // Fallback to native HTMLAudioElement playback without WebAudio interception
    }
  }, [initAudioElementsIfNeeded]);

  // Apply real-time EQ band gain updates, crossfade & volume normalization settings on both Web and Native Android engines
  useEffect(() => {
    if (hasNativeAndroidPlayer()) {
      try {
        window.SkytunesAndroidBridge?.updateNativeSettings?.(
          crossfadeSeconds,
          stateRef.current.shuffle,
          stateRef.current.shuffleMode,
          stateRef.current.repeat,
          eqEnabled,
          JSON.stringify(eqGains)
        );
        window.SkytunesAndroidBridge?.setNormalization?.(volumeNormalization);
      } catch {
        // ignore
      }
      return;
    }

    if (compressorRef.current && makeupGainRef.current && audioCtxRef.current) {
      const now = audioCtxRef.current.currentTime;
      compressorRef.current.threshold.setTargetAtTime(volumeNormalization ? -18 : 0, now, 0.04);
      compressorRef.current.ratio.setTargetAtTime(volumeNormalization ? 5 : 1, now, 0.04);
      compressorRef.current.knee.setTargetAtTime(volumeNormalization ? 18 : 0, now, 0.04);
      makeupGainRef.current.gain.setTargetAtTime(volumeNormalization ? 1.22 : 1.0, now, 0.04);
    }

    if (eqFiltersRef.current.length === 0) return;
    eqFiltersRef.current.forEach((filter, idx) => {
      const targetGain = eqEnabled ? (eqGains[idx] ?? 0) : 0;
      if (audioCtxRef.current) {
        filter.gain.setTargetAtTime(targetGain, audioCtxRef.current.currentTime, 0.03);
      } else {
        filter.gain.value = targetGain;
      }
    });
  }, [eqEnabled, eqGains, crossfadeSeconds, volumeNormalization]);

  // Listen for bidirectional state snapshots from native Android MediaPlayer PlaybackService
  useEffect(() => {
    window.__skytunesNativeSync = (snapshot: NativeSyncSnapshot) => {
      setState((prev) => {
        let matchedTrack = prev.currentTrack;
        let nextQueue = prev.queue;
        let matchedIndex = typeof snapshot.queueIndex === 'number' ? snapshot.queueIndex : prev.queueIndex;

        if (snapshot.trackId) {
          const foundInQueueIdx = prev.queue.findIndex((t) => t.id === snapshot.trackId);
          if (foundInQueueIdx >= 0) {
            matchedTrack = prev.queue[foundInQueueIdx];
            matchedIndex = foundInQueueIdx;
          } else {
            const foundInAll = allTracksRef.current.find((t) => t.id === snapshot.trackId);
            if (foundInAll) {
              matchedTrack = foundInAll;
              if (nextQueue.length === 0) {
                nextQueue = allTracksRef.current.filter((t) => t.folderId === foundInAll.folderId);
                if (nextQueue.length === 0) nextQueue = allTracksRef.current;
                const idx = nextQueue.findIndex((t) => t.id === foundInAll.id);
                if (idx >= 0) matchedIndex = idx;
              }
            } else if (snapshot.title) {
              matchedTrack = {
                id: snapshot.trackId,
                title: snapshot.title,
                artist: snapshot.artist || 'Skytunes',
                album: snapshot.album || 'Skytunes',
                durationSec: typeof snapshot.duration === 'number' ? snapshot.duration : 0,
                fileName: `${snapshot.title}.mp3`,
                sizeLabel: 'Streaming',
                mimeType: 'audio/mpeg',
                folderId: '',
                folderName: snapshot.album || 'Drive Stream',
                streamUrl: '',
                downloadUrl: '',
                artworkUrl: '/pwa-192x192.png',
                sourceType: 'drive-public',
              };
            }
          }
        }

        const nextShuffleMode: ShuffleMode =
          snapshot.shuffleMode === 'off' || snapshot.shuffleMode === 'shuffle' || snapshot.shuffleMode === 'smart'
            ? snapshot.shuffleMode
            : typeof snapshot.shuffle === 'boolean'
              ? (snapshot.shuffle ? (prev.shuffleMode === 'smart' ? 'smart' : 'shuffle') : 'off')
              : prev.shuffleMode;

        if (snapshot.sleepMode) {
          setSleepTimerState({
            mode: snapshot.sleepMode,
            endsAtMs: typeof snapshot.sleepEndsAtMs === 'number' ? snapshot.sleepEndsAtMs : null,
            durationMin: typeof snapshot.sleepDurationMin === 'number' ? snapshot.sleepDurationMin : null,
            fadeOut: snapshot.sleepFadeOut !== false,
          });
        }

        return {
          ...prev,
          currentTrack: matchedTrack,
          queue: nextQueue,
          queueIndex: matchedIndex,
          isPlaying: typeof snapshot.isPlaying === 'boolean' ? snapshot.isPlaying : prev.isPlaying,
          isBuffering: typeof snapshot.isBuffering === 'boolean' ? snapshot.isBuffering : prev.isBuffering,
          isCrossfading: typeof snapshot.isCrossfading === 'boolean' ? snapshot.isCrossfading : prev.isCrossfading,
          currentTime: typeof snapshot.currentTime === 'number' ? snapshot.currentTime : prev.currentTime,
          duration: typeof snapshot.duration === 'number' && snapshot.duration > 0 ? snapshot.duration : prev.duration,
          volume: typeof snapshot.volume === 'number' ? snapshot.volume : prev.volume,
          isMuted: typeof snapshot.isMuted === 'boolean' ? snapshot.isMuted : prev.isMuted,
          shuffle: nextShuffleMode !== 'off',
          shuffleMode: nextShuffleMode,
          isSmartPick: matchedTrack ? smartPickIdsRef.current.has(matchedTrack.id) : false,
          repeat: snapshot.repeat || prev.repeat,
          playbackError: snapshot.playbackError !== undefined ? (snapshot.playbackError || null) : prev.playbackError,
        };
      });
    };

    try {
      window.SkytunesAndroidBridge?.requestSync?.();
    } catch {
      // ignore
    }

    return () => {
      delete window.__skytunesNativeSync;
    };
  }, []);

  const finishCrossfadeCleanup = useCallback(() => {
    if (crossfadeTimerRef.current !== null) {
      window.clearInterval(crossfadeTimerRef.current);
      crossfadeTimerRef.current = null;
    }
    const outgoingKey = crossfadeOutgoingRef.current;
    if (outgoingKey) {
      const outEl = outgoingKey === 'A' ? deckARef.current : deckBRef.current;
      const outGain = getDeckGain(outgoingKey);
      if (outEl) {
        outEl.pause();
        outEl.removeAttribute('src');
      }
      if (outGain && audioCtxRef.current) {
        outGain.gain.cancelScheduledValues(audioCtxRef.current.currentTime);
        outGain.gain.setValueAtTime(1, audioCtxRef.current.currentTime);
      }
      crossfadeOutgoingRef.current = null;
    }
    crossfadeDeadlineRef.current = 0;
    if (crossfadingRef.current) {
      crossfadingRef.current = false;
      setState((prev) => (prev.isCrossfading ? { ...prev, isCrossfading: false } : prev));
    }
  }, []);

  const clearCrossfadeTimer = useCallback(() => {
    if (crossfadeTimerRef.current !== null) {
      window.clearInterval(crossfadeTimerRef.current);
      crossfadeTimerRef.current = null;
    }
    crossfadeOutgoingRef.current = null;
    crossfadeDeadlineRef.current = 0;
    crossfadingRef.current = false;
  }, []);

  const advanceQueueSelection = useCallback(
    (fromManualNext: boolean): { nextQueue: Track[]; nextIndex: number } => {
      const { queue, queueIndex, shuffleMode, repeat } = stateRef.current;
      const result = pickNextShuffledIndex({
        queue,
        currentIndex: queueIndex,
        shuffleMode,
        repeat,
        fromManualNext,
        playedIds: playedIdsRef.current,
        recentIds: recentIdsRef.current,
        allLibraryTracks: allTracksRef.current,
        playedSinceDiscovery: playedSinceDiscoveryRef.current,
      });

      if (result.resetCycle) {
        playedIdsRef.current.clear();
        if (queueIndex >= 0 && queueIndex < queue.length) {
          playedIdsRef.current.add(queue[queueIndex].id);
        }
      }

      if (result.injectedTrack) {
        smartPickIdsRef.current.add(result.injectedTrack.id);
        playedSinceDiscoveryRef.current = 0;
        const nextQueue = [...queue, result.injectedTrack];
        return { nextQueue, nextIndex: nextQueue.length - 1 };
      }

      return { nextQueue: queue, nextIndex: result.nextIndex };
    },
    []
  );

  const startTrackAtIndex = useCallback(
    async (
      nextQueue: Track[],
      index: number,
      useCrossfade: boolean,
      options?: {
        isBackNavigation?: boolean;
        resetCycle?: boolean;
        overrideShuffleMode?: ShuffleMode;
        seekToSec?: number;
      }
    ) => {
      if (index < 0 || index >= nextQueue.length) return;
      const attemptId = ++playAttemptIdRef.current;
      webRetryCountRef.current = 0;
      watchdogLastTimeRef.current = -1;
      watchdogStallsRef.current = 0;
      watchdogSilentTicksRef.current = 0;
      watchdogLastPingAtRef.current = Date.now();
      const track = nextQueue[index];
      const prevTrack = stateRef.current.currentTrack;
      const initialSeek =
        typeof options?.seekToSec === 'number' && Number.isFinite(options.seekToSec) && options.seekToSec > 0.5
          ? options.seekToSec
          : 0;
      pendingResumeSeekRef.current = null;

      if (sleepFadeGainRef.current && audioCtxRef.current && sleepTimerRef.current.mode === 'off') {
        sleepFadeGainRef.current.gain.setValueAtTime(1, audioCtxRef.current.currentTime);
      }

      if (options?.resetCycle) {
        playedIdsRef.current.clear();
        historyIdsRef.current = [];
        smartPickIdsRef.current.clear();
        playedSinceDiscoveryRef.current = 0;
      } else if (!options?.isBackNavigation && prevTrack && prevTrack.id !== track.id) {
        historyIdsRef.current.push(prevTrack.id);
        if (historyIdsRef.current.length > 60) {
          historyIdsRef.current.shift();
        }
      }

      playedIdsRef.current.add(track.id);
      recentIdsRef.current = [
        track.id,
        ...recentIdsRef.current.filter((id) => id !== track.id),
      ].slice(0, 16);
      if (!smartPickIdsRef.current.has(track.id)) {
        playedSinceDiscoveryRef.current += 1;
      }

      const activeShuffleMode = options?.overrideShuffleMode ?? stateRef.current.shuffleMode;
      const isSmartPickTrack = smartPickIdsRef.current.has(track.id);

      // Record track-started history event (deduplicate back-to-back attempts of the same attemptId)
      const startKey = `${attemptId}:${track.id}`;
      if (lastStartedTrackKeyRef.current !== startKey) {
        lastStartedTrackKeyRef.current = startKey;
        onTrackStartedRef.current?.(track);
      }

      // Native Android MediaPlayer path (runs natively in foreground PlaybackService)
      if (hasNativeAndroidPlayer() && window.SkytunesAndroidBridge?.playNativeQueue) {
        setState((prev) => ({
          ...prev,
          queue: nextQueue,
          queueIndex: index,
          currentTrack: track,
          shuffle: activeShuffleMode !== 'off',
          shuffleMode: activeShuffleMode,
          isSmartPick: isSmartPickTrack,
          isBuffering: true,
          playbackError: null,
          currentTime: initialSeek,
          duration: track.durationSec || 0,
        }));

        try {
          const resolvedTracks = await Promise.all(
            nextQueue.map(async (item) => ({
              id: item.id,
              title: item.title,
              artist: item.artist,
              album: item.album || item.folderName || 'Skytunes',
              streamUrl: await resolveTrackStreamUrl(item),
              artworkUrl: item.artworkUrl || '',
              durationSec: item.durationSec || 0,
            }))
          );
          if (attemptId !== playAttemptIdRef.current) return;

          window.SkytunesAndroidBridge.playNativeQueue(
            JSON.stringify(resolvedTracks),
            index,
            crossfadeSecondsRef.current,
            activeShuffleMode !== 'off',
            activeShuffleMode,
            stateRef.current.repeat,
            eqEnabledRef.current,
            JSON.stringify(eqGainsRef.current)
          );
          window.SkytunesAndroidBridge.setNormalization?.(volumeNormRef.current);
          if (initialSeek > 0.5) {
            window.setTimeout(() => {
              if (attemptId === playAttemptIdRef.current) {
                window.SkytunesAndroidBridge?.nativeControl?.('seek', Math.round(initialSeek * 1000));
              }
            }, 650);
          }
        } catch (err: unknown) {
          setState((prev) => ({
            ...prev,
            isPlaying: false,
            isBuffering: false,
            playbackError: err instanceof Error ? err.message : 'Unable to start native playback.',
          }));
        }
        return;
      }

      // Browser / PWA HTML5 Audio + Web Audio EQ path
      initAudioElementsIfNeeded();
      await ensureWebAudioGraph();
      if (attemptId !== playAttemptIdRef.current) return;

      const masterVol = stateRef.current.isMuted ? 0 : stateRef.current.volume;
      const currentDeckKey = activeDeckRef.current;
      const currentDeck = getActiveDeck();
      const targetDeck =
        useCrossfade && currentDeck && !currentDeck.paused ? getInactiveDeck() : currentDeck;

      if (!targetDeck) return;

      clearCrossfadeTimer();

      const shouldCrossfade = Boolean(
        useCrossfade &&
          currentDeck &&
          targetDeck !== currentDeck &&
          crossfadeSecondsRef.current > 0
      );

      if (!shouldCrossfade && currentDeck && targetDeck === currentDeck) {
        const other = getInactiveDeck();
        if (other) {
          other.pause();
          other.removeAttribute('src');
        }
      }

      const targetDeckKey: 'A' | 'B' = targetDeck === deckARef.current ? 'A' : 'B';
      corsRetriedByDeckRef.current[targetDeckKey] = false;
      targetDeck.crossOrigin = 'anonymous';

      setState((prev) => ({
        ...prev,
        queue: nextQueue,
        queueIndex: index,
        currentTrack: track,
        shuffle: activeShuffleMode !== 'off',
        shuffleMode: activeShuffleMode,
        isSmartPick: isSmartPickTrack,
        isBuffering: true,
        isCrossfading: shouldCrossfade,
        playbackError: null,
        currentTime: 0,
        duration: track.durationSec || 0,
      }));

      const resolvedSrc = await resolveTrackStreamUrl(track);
      if (attemptId !== playAttemptIdRef.current) return;

      if (!resolvedSrc) {
        clearCrossfadeTimer();
        setState((prev) => ({
          ...prev,
          isPlaying: false,
          isBuffering: false,
          isCrossfading: false,
          playbackError: 'No audio stream URL is available for this track.',
        }));
        return;
      }

      const ctx = audioCtxRef.current;
      const usingGainNodes = Boolean(graphConnectedRef.current && ctx && gainARef.current && gainBRef.current);

      targetDeck.src = resolvedSrc;
      if (initialSeek > 0.5) {
        const applyInitialSeek = () => {
          targetDeck.removeEventListener('loadedmetadata', applyInitialSeek);
          if (attemptId !== playAttemptIdRef.current) return;
          if (!Number.isFinite(targetDeck.duration) || initialSeek < targetDeck.duration - 0.5) {
            try {
              targetDeck.currentTime = initialSeek;
            } catch {
              // ignore unseekable stream
            }
          }
        };
        targetDeck.addEventListener('loadedmetadata', applyInitialSeek);
      } else {
        targetDeck.currentTime = 0;
      }

      if (usingGainNodes && ctx) {
        targetDeck.volume = 1;
        const targetGain = getDeckGain(targetDeckKey);
        if (targetGain) {
          targetGain.gain.cancelScheduledValues(ctx.currentTime);
          targetGain.gain.setValueAtTime(shouldCrossfade ? 0 : 1, ctx.currentTime);
        }
      } else {
        targetDeck.volume = shouldCrossfade ? 0 : masterVol;
      }

      const beginPlay = async () => {
        await targetDeck.play();
        if (attemptId !== playAttemptIdRef.current) return;
        if (initialSeek > 0.5 && targetDeck.currentTime < initialSeek - 1.5) {
          try {
            targetDeck.currentTime = initialSeek;
          } catch {
            // ignore
          }
        }

        if (shouldCrossfade && currentDeck) {
          activeDeckRef.current = targetDeckKey;
          crossfadingRef.current = true;
          crossfadeOutgoingRef.current = currentDeckKey;
          const fadeSec = Math.max(0.5, crossfadeSecondsRef.current);
          const fadeMs = fadeSec * 1000;
          const startedAt = performance.now();
          crossfadeDeadlineRef.current = startedAt + fadeMs;

          if (usingGainNodes && ctx) {
            const outGain = getDeckGain(currentDeckKey);
            const inGain = getDeckGain(targetDeckKey);
            const now = ctx.currentTime;
            if (outGain) {
              outGain.gain.cancelScheduledValues(now);
              outGain.gain.setValueAtTime(outGain.gain.value, now);
              outGain.gain.linearRampToValueAtTime(0, now + fadeSec);
            }
            if (inGain) {
              inGain.gain.cancelScheduledValues(now);
              inGain.gain.setValueAtTime(0, now);
              inGain.gain.linearRampToValueAtTime(1, now + fadeSec);
            }
          }

          crossfadeTimerRef.current = window.setInterval(() => {
            const elapsed = performance.now() - startedAt;
            const ratio = Math.min(1, elapsed / fadeMs);
            if (!usingGainNodes) {
              const { outgoing, incoming } = calculateCrossfadeGains(ratio, 'equal-power');
              const liveMaster = stateRef.current.isMuted ? 0 : stateRef.current.volume;
              currentDeck.volume = Math.max(0, Math.min(1, outgoing * liveMaster));
              targetDeck.volume = Math.max(0, Math.min(1, incoming * liveMaster));
            }
            if (ratio >= 1) {
              finishCrossfadeCleanup();
            }
          }, 80);
        }

        setState((prev) => ({
          ...prev,
          isPlaying: true,
          isBuffering: false,
        }));
      };

      try {
        await beginPlay();
      } catch (err: unknown) {
        if (!corsRetriedByDeckRef.current[targetDeckKey]) {
          corsRetriedByDeckRef.current[targetDeckKey] = true;
          try {
            targetDeck.removeAttribute('crossorigin');
            targetDeck.src = resolvedSrc;
            await beginPlay();
            return;
          } catch {
            // fall through to error state below
          }
        }
        clearCrossfadeTimer();
        setState((prev) => ({
          ...prev,
          isPlaying: false,
          isBuffering: false,
          isCrossfading: false,
          playbackError: err instanceof Error ? err.message : 'Unable to stream this track.',
        }));
      }
    },
    [
      clearCrossfadeTimer,
      ensureWebAudioGraph,
      finishCrossfadeCleanup,
      initAudioElementsIfNeeded,
      resolveTrackStreamUrl,
    ]
  );

  const playTrack = useCallback(
    (track: Track, list?: Track[]) => {
      const nextQueue = list && list.length > 0 ? list : [track];
      const idx = nextQueue.findIndex((t) => t.id === track.id);
      const targetIndex = idx >= 0 ? idx : 0;
      const shouldFade = Boolean(
        stateRef.current.currentTrack &&
          stateRef.current.isPlaying &&
          crossfadeSecondsRef.current > 0
      );
      void startTrackAtIndex(nextQueue, targetIndex, shouldFade, { resetCycle: true });
    },
    [startTrackAtIndex]
  );

  const startSmartShuffle = useCallback(
    (list: Track[]) => {
      if (list.length === 0) return;
      const startIndex = pickInitialSmartIndex(list, recentIdsRef.current);
      const safeIdx = startIndex >= 0 ? startIndex : 0;
      const shouldFade = Boolean(
        stateRef.current.currentTrack &&
          stateRef.current.isPlaying &&
          crossfadeSecondsRef.current > 0
      );
      void startTrackAtIndex(list, safeIdx, shouldFade, {
        resetCycle: true,
        overrideShuffleMode: 'smart',
      });
    },
    [startTrackAtIndex]
  );

  const togglePlayPause = useCallback(async () => {
    if (hasNativeAndroidPlayer() && window.SkytunesAndroidBridge?.nativeControl) {
      if (stateRef.current.currentTrack && !stateRef.current.isPlaying && stateRef.current.queue.length > 0) {
        const idx = stateRef.current.queueIndex >= 0 ? stateRef.current.queueIndex : 0;
        const resume = pendingResumeSeekRef.current;
        if (resume && resume.trackId === stateRef.current.currentTrack.id) {
          void startTrackAtIndex(stateRef.current.queue, idx, false, { seekToSec: resume.sec });
          return;
        }
      }
      if (!stateRef.current.currentTrack && stateRef.current.queue.length > 0) {
        void startTrackAtIndex(stateRef.current.queue, 0, false);
        return;
      }
      window.SkytunesAndroidBridge.nativeControl('toggle', 0);
      return;
    }

    initAudioElementsIfNeeded();
    await ensureWebAudioGraph();
    const deck = getActiveDeck();
    if (!deck) return;

    if (!stateRef.current.currentTrack && stateRef.current.queue.length > 0) {
      void startTrackAtIndex(stateRef.current.queue, 0, false);
      return;
    }

    // Restored session track whose <audio> element hasn't loaded a stream src yet
    if (stateRef.current.currentTrack && (!deck.src || deck.readyState === 0)) {
      const idx =
        stateRef.current.queueIndex >= 0
          ? stateRef.current.queueIndex
          : Math.max(0, stateRef.current.queue.findIndex((t) => t.id === stateRef.current.currentTrack?.id));
      const list = stateRef.current.queue.length > 0 ? stateRef.current.queue : [stateRef.current.currentTrack];
      const resumeSec =
        pendingResumeSeekRef.current?.trackId === stateRef.current.currentTrack.id
          ? pendingResumeSeekRef.current.sec
          : stateRef.current.currentTime;
      void startTrackAtIndex(list, idx, false, { seekToSec: resumeSec > 1 ? resumeSec : undefined });
      return;
    }

    if (deck.paused) {
      try {
        await deck.play();
        setState((prev) => ({ ...prev, isPlaying: true, playbackError: null }));
      } catch (err: unknown) {
        setState((prev) => ({
          ...prev,
          isPlaying: false,
          playbackError: err instanceof Error ? err.message : 'Playback blocked by browser.',
        }));
      }
    } else {
      deck.pause();
      finishCrossfadeCleanup();
      const other = getInactiveDeck();
      if (other && !other.paused) other.pause();
      setState((prev) => ({ ...prev, isPlaying: false, isCrossfading: false }));
    }
  }, [ensureWebAudioGraph, finishCrossfadeCleanup, initAudioElementsIfNeeded, startTrackAtIndex]);

  const nextTrack = useCallback(() => {
    if (hasNativeAndroidPlayer() && window.SkytunesAndroidBridge?.nativeControl) {
      window.SkytunesAndroidBridge.nativeControl('next', 0);
      return;
    }
    const { nextQueue, nextIndex } = advanceQueueSelection(true);
    if (nextIndex >= 0) {
      const shouldFade = crossfadeSecondsRef.current > 0 && stateRef.current.isPlaying;
      void startTrackAtIndex(nextQueue, nextIndex, shouldFade);
    }
  }, [advanceQueueSelection, startTrackAtIndex]);

  const prevTrack = useCallback(() => {
    if (hasNativeAndroidPlayer() && window.SkytunesAndroidBridge?.nativeControl) {
      window.SkytunesAndroidBridge.nativeControl('prev', 0);
      return;
    }
    const deck = getActiveDeck();
    if (deck && deck.currentTime > 3) {
      deck.currentTime = 0;
      setState((prev) => ({ ...prev, currentTime: 0 }));
      return;
    }
    const { queue, queueIndex, shuffleMode } = stateRef.current;
    if (queue.length === 0) return;

    if (shuffleMode !== 'off' && historyIdsRef.current.length > 0) {
      while (historyIdsRef.current.length > 0) {
        const prevId = historyIdsRef.current.pop();
        const foundIdx = prevId ? queue.findIndex((t) => t.id === prevId) : -1;
        if (foundIdx >= 0 && foundIdx !== queueIndex) {
          void startTrackAtIndex(queue, foundIdx, false, { isBackNavigation: true });
          return;
        }
      }
    }

    const prevIdx = queueIndex > 0 ? queueIndex - 1 : queue.length - 1;
    void startTrackAtIndex(queue, prevIdx, false, { isBackNavigation: true });
  }, [startTrackAtIndex]);

  const seekTo = useCallback((seconds: number) => {
    if (!Number.isFinite(seconds)) return;
    if (hasNativeAndroidPlayer() && window.SkytunesAndroidBridge?.nativeControl) {
      const clampedMs = Math.max(0, Math.round(seconds * 1000));
      window.SkytunesAndroidBridge.nativeControl('seek', clampedMs);
      setState((prev) => ({ ...prev, currentTime: clampedMs / 1000 }));
      return;
    }
    const deck = getActiveDeck();
    if (!deck) return;
    const clamped = Math.max(0, Math.min(seconds, deck.duration || seconds));
    deck.currentTime = clamped;
    setState((prev) => ({ ...prev, currentTime: clamped }));
  }, []);

  const setVolume = useCallback((vol: number) => {
    const clamped = Math.max(0, Math.min(1, vol));
    if (hasNativeAndroidPlayer() && window.SkytunesAndroidBridge?.nativeControl) {
      window.SkytunesAndroidBridge.nativeControl('volume', Math.round(clamped * 1000));
      setState((prev) => ({ ...prev, volume: clamped, isMuted: clamped === 0 }));
      return;
    }
    if (graphConnectedRef.current && masterGainRef.current && audioCtxRef.current) {
      masterGainRef.current.gain.setTargetAtTime(clamped, audioCtxRef.current.currentTime, 0.02);
    } else {
      const deck = getActiveDeck();
      if (deck && !crossfadingRef.current) {
        deck.volume = clamped;
      }
    }
    setState((prev) => ({ ...prev, volume: clamped, isMuted: clamped === 0 }));
  }, []);

  const toggleMute = useCallback(() => {
    if (hasNativeAndroidPlayer() && window.SkytunesAndroidBridge?.nativeControl) {
      window.SkytunesAndroidBridge.nativeControl('mute', 0);
      return;
    }
    setState((prev) => {
      const nextMuted = !prev.isMuted;
      const targetVol = nextMuted ? 0 : prev.volume;
      if (graphConnectedRef.current && masterGainRef.current && audioCtxRef.current) {
        masterGainRef.current.gain.setTargetAtTime(
          targetVol,
          audioCtxRef.current.currentTime,
          0.02
        );
      } else {
        const deck = getActiveDeck();
        if (deck && !crossfadingRef.current) {
          deck.volume = targetVol;
        }
      }
      return { ...prev, isMuted: nextMuted };
    });
  }, []);

  const applyShuffleMode = useCallback((nextMode: ShuffleMode) => {
    setState((prev) => {
      let nextQueue = prev.queue;
      let nextIndex = prev.queueIndex;
      if (nextMode !== 'smart' && smartPickIdsRef.current.size > 0) {
        const cleaned = stripSmartDiscoveryTracks(
          prev.queue,
          smartPickIdsRef.current,
          prev.currentTrack?.id || null
        );
        nextQueue = cleaned.queue;
        nextIndex = cleaned.queueIndex;
        if (prev.currentTrack && smartPickIdsRef.current.has(prev.currentTrack.id)) {
          smartPickIdsRef.current = new Set([prev.currentTrack.id]);
        } else {
          smartPickIdsRef.current.clear();
        }
      }
      return {
        ...prev,
        queue: nextQueue,
        queueIndex: nextIndex,
        shuffle: nextMode !== 'off',
        shuffleMode: nextMode,
      };
    });
  }, []);

  const toggleShuffle = useCallback(() => {
    if (hasNativeAndroidPlayer() && window.SkytunesAndroidBridge?.nativeControl) {
      window.SkytunesAndroidBridge.nativeControl('shuffle', 0);
      return;
    }
    const nextMode = cycleShuffleMode(stateRef.current.shuffleMode);
    applyShuffleMode(nextMode);
  }, [applyShuffleMode]);

  const cycleRepeat = useCallback(() => {
    if (hasNativeAndroidPlayer() && window.SkytunesAndroidBridge?.nativeControl) {
      window.SkytunesAndroidBridge.nativeControl('repeat', 0);
      return;
    }
    setState((prev) => {
      const next: RepeatMode =
        prev.repeat === 'off' ? 'all' : prev.repeat === 'all' ? 'one' : 'off';
      return { ...prev, repeat: next };
    });
  }, []);

  // Wire HTMLAudioElement timeupdate, ended, buffering, and background-safe auto-crossfade triggers (Browser/PWA)
  useEffect(() => {
    if (hasNativeAndroidPlayer()) return;

    initAudioElementsIfNeeded();
    const deckA = deckARef.current;
    const deckB = deckBRef.current;
    if (!deckA || !deckB) return;

    const handleTimeUpdate = (deckName: 'A' | 'B') => () => {
      if (activeDeckRef.current !== deckName) return;
      const deck = deckName === 'A' ? deckA : deckB;
      const dur = Number.isFinite(deck.duration) ? deck.duration : 0;
      const cur = Number.isFinite(deck.currentTime) ? deck.currentTime : 0;

      if (
        crossfadingRef.current &&
        crossfadeDeadlineRef.current > 0 &&
        performance.now() >= crossfadeDeadlineRef.current
      ) {
        finishCrossfadeCleanup();
      }

      setState((prev) => ({
        ...prev,
        currentTime: cur,
        duration: dur || prev.duration,
      }));

      const fadeSec = crossfadeSecondsRef.current;
      if (
        fadeSec > 0 &&
        dur > fadeSec + 2 &&
        cur >= dur - fadeSec &&
        !crossfadingRef.current &&
        !deck.paused
      ) {
        const { nextQueue, nextIndex } = advanceQueueSelection(false);
        if (nextIndex >= 0) {
          void startTrackAtIndex(nextQueue, nextIndex, true);
        }
      }
    };

    const handleEnded = (deckName: 'A' | 'B') => () => {
      if (activeDeckRef.current !== deckName) return;
      if (crossfadingRef.current) {
        finishCrossfadeCleanup();
      }
      if (sleepTimerRef.current.mode === 'end-of-song') {
        setSleepTimerState((prev) => ({ ...prev, mode: 'off', endsAtMs: null, durationMin: null }));
        setSleepRemainingSec(0);
        setState((prev) => ({ ...prev, isPlaying: false, currentTime: 0 }));
        return;
      }
      if (stateRef.current.repeat === 'one' && stateRef.current.currentTrack) {
        const deck = deckName === 'A' ? deckA : deckB;
        try {
          deck.currentTime = 0;
          void deck.play().catch(() => {
            void startTrackAtIndex(stateRef.current.queue, stateRef.current.queueIndex, false);
          });
          setState((prev) => ({ ...prev, isPlaying: true, currentTime: 0 }));
          return;
        } catch {
          void startTrackAtIndex(stateRef.current.queue, stateRef.current.queueIndex, false);
          return;
        }
      }
      const { nextQueue, nextIndex } = advanceQueueSelection(false);
      if (nextIndex >= 0) {
        void startTrackAtIndex(nextQueue, nextIndex, false);
      } else {
        setState((prev) => ({ ...prev, isPlaying: false, currentTime: 0 }));
      }
    };

    const handleError = (deckName: 'A' | 'B') => () => {
      if (activeDeckRef.current !== deckName) return;
      const deck = deckName === 'A' ? deckA : deckB;
      if (!corsRetriedByDeckRef.current[deckName] && deck.src) {
        corsRetriedByDeckRef.current[deckName] = true;
        deck.removeAttribute('crossorigin');
        deck.load();
        void deck.play().catch(() => {});
        return;
      }
      if (webRetryCountRef.current < 3 && stateRef.current.currentTrack) {
        webRetryCountRef.current += 1;
        const attempt = playAttemptIdRef.current;
        const resumePos = Number.isFinite(deck.currentTime) && deck.currentTime > 0
          ? deck.currentTime
          : stateRef.current.currentTime;
        const delay = 700 * webRetryCountRef.current;
        setState((prev) => ({
          ...prev,
          isBuffering: true,
          playbackError: null,
        }));
        window.setTimeout(() => {
          if (attempt === playAttemptIdRef.current && stateRef.current.currentTrack) {
            void reinitiateRef.current?.(resumePos);
          }
        }, delay);
        return;
      }
      setState((prev) => ({
        ...prev,
        isPlaying: false,
        isBuffering: false,
        playbackError: 'Unable to stream audio file. Verify the Drive folder or track is shared publicly.',
      }));
    };

    const handleCanPlay = (deckName: 'A' | 'B') => () => {
      if (activeDeckRef.current !== deckName) return;
      webRetryCountRef.current = 0;
      setState((prev) => (prev.isBuffering ? { ...prev, isBuffering: false } : prev));
    };

    const onTimeA = handleTimeUpdate('A');
    const onTimeB = handleTimeUpdate('B');
    const onEndA = handleEnded('A');
    const onEndB = handleEnded('B');
    const onErrA = handleError('A');
    const onErrB = handleError('B');
    const onPlayA = handleCanPlay('A');
    const onPlayB = handleCanPlay('B');

    deckA.addEventListener('timeupdate', onTimeA);
    deckB.addEventListener('timeupdate', onTimeB);
    deckA.addEventListener('ended', onEndA);
    deckB.addEventListener('ended', onEndB);
    deckA.addEventListener('error', onErrA);
    deckB.addEventListener('error', onErrB);
    deckA.addEventListener('canplay', onPlayA);
    deckB.addEventListener('canplay', onPlayB);

    return () => {
      deckA.removeEventListener('timeupdate', onTimeA);
      deckB.removeEventListener('timeupdate', onTimeB);
      deckA.removeEventListener('ended', onEndA);
      deckB.removeEventListener('ended', onEndB);
      deckA.removeEventListener('error', onErrA);
      deckB.removeEventListener('error', onErrB);
      deckA.removeEventListener('canplay', onPlayA);
      deckB.removeEventListener('canplay', onPlayB);
    };
  }, [advanceQueueSelection, finishCrossfadeCleanup, initAudioElementsIfNeeded, lowPowerBackground, startTrackAtIndex]);

  const reinitiateActiveStream = useCallback(
    async (resumeAtSec: number) => {
      if (watchdogRecoveringRef.current) return;
      const track = stateRef.current.currentTrack;
      const deck = getActiveDeck();
      if (!track || !deck) return;

      watchdogRecoveringRef.current = true;
      const deckKey = activeDeckRef.current;
      const attemptId = playAttemptIdRef.current;

      try {
        await ensureWebAudioGraph();
        if (attemptId !== playAttemptIdRef.current) return;

        const freshUrl = await resolveTrackStreamUrl(track);
        if (!freshUrl || attemptId !== playAttemptIdRef.current) return;

        const safeResume =
          Number.isFinite(resumeAtSec) && resumeAtSec > 0.5 ? resumeAtSec : 0;

        setState((prev) => ({
          ...prev,
          isBuffering: true,
          playbackError: null,
        }));

        await new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            deck.removeEventListener('loadedmetadata', onLoaded);
            deck.removeEventListener('canplay', onLoaded);
            resolve();
          };
          const onLoaded = () => {
            if (safeResume > 0 && (!Number.isFinite(deck.duration) || safeResume < deck.duration - 0.5)) {
              try {
                deck.currentTime = safeResume;
              } catch {
                // ignore seek error on unseekable stream
              }
            }
            finish();
          };
          deck.addEventListener('loadedmetadata', onLoaded);
          deck.addEventListener('canplay', onLoaded);
          deck.src = freshUrl;
          deck.load();
          window.setTimeout(finish, 3000);
        });

        if (attemptId !== playAttemptIdRef.current) return;

        try {
          await deck.play();
        } catch {
          if (!corsRetriedByDeckRef.current[deckKey]) {
            corsRetriedByDeckRef.current[deckKey] = true;
            deck.removeAttribute('crossorigin');
            deck.src = freshUrl;
            deck.load();
            if (safeResume > 0) {
              try {
                deck.currentTime = safeResume;
              } catch {
                // ignore
              }
            }
            await deck.play();
          }
        }

        watchdogLastTimeRef.current = deck.currentTime || safeResume;
        watchdogStallsRef.current = 0;
        watchdogSilentTicksRef.current = 0;
        setState((prev) => ({
          ...prev,
          isPlaying: true,
          isBuffering: false,
          playbackError: null,
        }));
      } catch {
        // Leave state resilient for next watchdog tick if transient network drop persists
      } finally {
        watchdogRecoveringRef.current = false;
      }
    },
    [ensureWebAudioGraph, resolveTrackStreamUrl]
  );

  reinitiateRef.current = reinitiateActiveStream;

  const pingAudioWatchdog = useCallback((): WatchdogPingResult => {
    const now = Date.now();
    const elapsedMs = Math.max(0, now - watchdogLastPingAtRef.current);
    watchdogLastPingAtRef.current = now;

    if (hasNativeAndroidPlayer()) {
      try {
        window.SkytunesAndroidBridge?.requestSync?.();
      } catch {
        // ignore native bridge ping failure
      }
      return { ok: true, action: 'none', reason: 'native-bridge-ping', throttled: false };
    }

    const deck = getActiveDeck();
    const ctx = audioCtxRef.current;
    const expectedPlaying = Boolean(stateRef.current.isPlaying && stateRef.current.currentTrack);

    let waveformSilent = false;
    const analyser = analyserRef.current;
    if (
      expectedPlaying &&
      analyser &&
      graphConnectedRef.current &&
      !stateRef.current.isMuted &&
      stateRef.current.volume > 0.05 &&
      ctx?.state === 'running'
    ) {
      if (!watchdogSampleBufRef.current || watchdogSampleBufRef.current.length !== analyser.fftSize) {
        watchdogSampleBufRef.current = new Uint8Array(new ArrayBuffer(analyser.fftSize));
      }
      analyser.getByteTimeDomainData(watchdogSampleBufRef.current);
      waveformSilent = isWaveformSilent(watchdogSampleBufRef.current);
    }

    const curTime = deck && Number.isFinite(deck.currentTime) ? deck.currentTime : 0;
    const decision = evaluateAudioHeartbeat({
      expectedPlaying,
      hasTrack: Boolean(stateRef.current.currentTrack && deck),
      paused: deck ? deck.paused : true,
      ended: deck ? deck.ended : false,
      readyState: deck ? deck.readyState : 0,
      currentTime: curTime,
      lastObservedTime: watchdogLastTimeRef.current,
      consecutiveStalls: watchdogStallsRef.current,
      silentTicks: watchdogSilentTicksRef.current,
      audioContextState: ctx ? ctx.state : 'none',
      isBuffering: stateRef.current.isBuffering,
      elapsedSinceLastPingMs: elapsedMs,
      waveformSilent,
      expectedIntervalMs: 3500,
    });

    watchdogLastTimeRef.current = curTime;
    watchdogStallsRef.current = decision.nextStalls;
    watchdogSilentTicksRef.current = decision.nextSilentTicks;

    if (decision.action === 'resume-context') {
      if (ctx && ctx.state !== 'running') {
        void ctx.resume().catch(() => {});
      }
      if (deck && deck.paused && !deck.ended) {
        void deck.play().catch(() => {});
      }
    } else if (decision.action === 'resume') {
      if (ctx && ctx.state !== 'running') {
        void ctx.resume().catch(() => {});
      }
      if (deck && !deck.ended) {
        void deck.play().catch(() => {
          void reinitiateActiveStream(decision.resumeAtSec);
        });
      }
    } else if (decision.action === 'reinitiate') {
      void reinitiateActiveStream(decision.resumeAtSec);
    }

    return {
      ok: true,
      action: decision.action,
      reason: decision.reason,
      throttled: decision.throttled,
    };
  }, [reinitiateActiveStream]);

  // Keep AudioContext & active deck alive when app moves to background
  useEffect(() => {
    if (hasNativeAndroidPlayer()) return;
    const handleVisibility = () => {
      if (!stateRef.current.isPlaying) return;
      void pingAudioWatchdog();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [pingAudioWatchdog]);

  // Wire Media Session API for iOS Lock Screen / Control Center & Chrome notifications
  useEffect(() => {
    if (hasNativeAndroidPlayer()) return;
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const track = state.currentTrack;
    if (!track) return;

    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: track.album || 'Skytunes',
        artwork: [
          {
            src: track.artworkUrl || '/pwa-512x512.png',
            sizes: '512x512',
            type: 'image/jpeg',
          },
        ],
      });
      navigator.mediaSession.playbackState = state.isPlaying ? 'playing' : 'paused';
      if (
        typeof navigator.mediaSession.setPositionState === 'function' &&
        Number.isFinite(state.duration) &&
        state.duration > 0
      ) {
        navigator.mediaSession.setPositionState({
          duration: state.duration,
          playbackRate: state.isPlaying ? 1.0 : 0.0,
          position: Math.max(0, Math.min(state.currentTime, state.duration)),
        });
      }
    } catch {
      // ignore unsupported MediaMetadata fields
    }
  }, [state.currentTrack, state.isPlaying, state.duration]);

  // Legacy Web-to-Android state sync (when native player bridge isn't used)
  const lastBridgeSyncAtRef = useRef(0);
  useEffect(() => {
    if (hasNativeAndroidPlayer()) return;
    const bridge = window.SkytunesAndroidBridge;
    const track = state.currentTrack;
    if (!bridge || !track) return;

    const now = performance.now();
    if (now - lastBridgeSyncAtRef.current < 900) return;
    lastBridgeSyncAtRef.current = now;

    try {
      bridge.syncPlaybackState(
        track.title,
        track.artist,
        track.album || track.folderName || 'Skytunes',
        state.isPlaying,
        Math.round((state.currentTime || 0) * 1000),
        Math.round((state.duration || 0) * 1000),
        track.artworkUrl || ''
      );
    } catch {
      // ignore
    }
  }, [state.currentTrack, state.isPlaying, state.duration, Math.floor(state.currentTime)]);

  // Legacy Web action listener fallback
  useEffect(() => {
    window.__skytunesMediaAction = (action: string, valueMs?: number) => {
      if (hasNativeAndroidPlayer() && window.SkytunesAndroidBridge?.nativeControl) {
        window.SkytunesAndroidBridge.nativeControl(action, valueMs || 0);
        return;
      }
      const deck = getActiveDeck();
      if (action === 'play') {
        if (!stateRef.current.currentTrack && stateRef.current.queue.length > 0) {
          void startTrackAtIndex(stateRef.current.queue, 0, false);
        } else if (deck && deck.paused) {
          void togglePlayPause();
        }
      } else if (action === 'pause') {
        if (deck && !deck.paused) {
          void togglePlayPause();
        }
      } else if (action === 'toggle') {
        void togglePlayPause();
      } else if (action === 'next') {
        nextTrack();
      } else if (action === 'prev') {
        prevTrack();
      } else if (action === 'seek' && typeof valueMs === 'number') {
        seekTo(valueMs / 1000);
      } else if (action === 'favorite') {
        const track = stateRef.current.currentTrack;
        if (track) onFavoriteToggleRef.current?.(track);
      }
    };

    return () => {
      delete window.__skytunesMediaAction;
    };
  }, [nextTrack, prevTrack, seekTo, startTrackAtIndex, togglePlayPause]);

  useEffect(() => {
    if (hasNativeAndroidPlayer()) return;
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.setActionHandler('play', () => {
        if (!stateRef.current.isPlaying) void togglePlayPause();
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        if (stateRef.current.isPlaying) void togglePlayPause();
      });
      navigator.mediaSession.setActionHandler('stop', () => {
        if (stateRef.current.isPlaying) void togglePlayPause();
      });
      navigator.mediaSession.setActionHandler('previoustrack', prevTrack);
      navigator.mediaSession.setActionHandler('nexttrack', nextTrack);
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime === 'number') seekTo(details.seekTime);
      });
      navigator.mediaSession.setActionHandler('seekbackward', (details) => {
        seekTo(stateRef.current.currentTime - (details.seekOffset || 10));
      });
      navigator.mediaSession.setActionHandler('seekforward', (details) => {
        seekTo(stateRef.current.currentTime + (details.seekOffset || 10));
      });
    } catch {
      // ignore unsupported action handlers
    }
  }, [nextTrack, prevTrack, seekTo, togglePlayPause]);

  // Listening time tracker (records 5-second listening increments for Stats page)
  useEffect(() => {
    if (!state.isPlaying || !state.currentTrack) return;
    const timer = window.setInterval(() => {
      const current = stateRef.current.currentTrack;
      if (stateRef.current.isPlaying && current) {
        onListeningTickRef.current?.(current, 5);
      }
    }, 5000);
    return () => window.clearInterval(timer);
  }, [state.isPlaying, state.currentTrack?.id]);

  // Sync queue edits cleanly to Native Android PlaybackService
  const syncQueueToNative = useCallback(
    async (nextQueue: Track[], nextIndex: number) => {
      if (!hasNativeAndroidPlayer() || !window.SkytunesAndroidBridge?.updateNativeQueue) return;
      try {
        const resolved = await Promise.all(
          nextQueue.map(async (item) => ({
            id: item.id,
            title: item.title,
            artist: item.artist,
            album: item.album || item.folderName || 'Skytunes',
            streamUrl: await resolveTrackStreamUrl(item),
            artworkUrl: item.artworkUrl || '',
            durationSec: item.durationSec || 0,
          }))
        );
        window.SkytunesAndroidBridge.updateNativeQueue(JSON.stringify(resolved), nextIndex);
      } catch {
        // ignore native queue sync error
      }
    },
    [resolveTrackStreamUrl]
  );

  // Queue Manipulation API (Play Next, Add to Queue, Reorder, Remove, Clear Upcoming, Jump)
  const playNextInQueue = useCallback(
    (track: Track) => {
      const { queue, queueIndex, currentTrack } = stateRef.current;
      if (!currentTrack || queue.length === 0) {
        playTrack(track, [track]);
        return;
      }
      const nextQueue = [...queue];
      // Remove any later duplicate so Play Next places this track cleanly next
      const dupAfterIdx = nextQueue.findIndex((t, i) => i > queueIndex && t.id === track.id);
      if (dupAfterIdx > queueIndex) {
        nextQueue.splice(dupAfterIdx, 1);
      }
      const insertAt = Math.min(nextQueue.length, Math.max(0, queueIndex + 1));
      nextQueue.splice(insertAt, 0, track);
      setState((prev) => ({ ...prev, queue: nextQueue }));
      void syncQueueToNative(nextQueue, queueIndex);
    },
    [playTrack, syncQueueToNative]
  );

  const addToQueue = useCallback(
    (track: Track) => {
      const { queue, queueIndex, currentTrack } = stateRef.current;
      if (!currentTrack || queue.length === 0) {
        playTrack(track, [track]);
        return;
      }
      if (queue.some((t) => t.id === track.id)) return;
      const nextQueue = [...queue, track];
      setState((prev) => ({ ...prev, queue: nextQueue }));
      void syncQueueToNative(nextQueue, queueIndex);
    },
    [playTrack, syncQueueToNative]
  );

  const reorderQueue = useCallback(
    (fromIndex: number, toIndex: number) => {
      const { queue, queueIndex } = stateRef.current;
      if (
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= queue.length ||
        toIndex >= queue.length ||
        fromIndex === toIndex
      ) {
        return;
      }
      const currentId = queue[queueIndex]?.id ?? null;
      const nextQueue = [...queue];
      const [moved] = nextQueue.splice(fromIndex, 1);
      nextQueue.splice(toIndex, 0, moved);
      const nextIdx = currentId ? nextQueue.findIndex((t) => t.id === currentId) : queueIndex;
      const finalIdx = nextIdx >= 0 ? nextIdx : queueIndex;
      setState((prev) => ({ ...prev, queue: nextQueue, queueIndex: finalIdx }));
      void syncQueueToNative(nextQueue, finalIdx);
    },
    [syncQueueToNative]
  );

  const removeFromQueue = useCallback(
    (removeIndex: number) => {
      const { queue, queueIndex } = stateRef.current;
      if (removeIndex < 0 || removeIndex >= queue.length) return;
      if (queue.length === 1) {
        setState((prev) => ({ ...prev, queue: [], queueIndex: -1 }));
        void syncQueueToNative([], -1);
        return;
      }
      const nextQueue = queue.filter((_, idx) => idx !== removeIndex);
      if (removeIndex === queueIndex) {
        const nextIdx = Math.min(removeIndex, nextQueue.length - 1);
        void startTrackAtIndex(nextQueue, nextIdx, false);
        return;
      }
      const nextIdx = removeIndex < queueIndex ? Math.max(0, queueIndex - 1) : queueIndex;
      setState((prev) => ({ ...prev, queue: nextQueue, queueIndex: nextIdx }));
      void syncQueueToNative(nextQueue, nextIdx);
    },
    [startTrackAtIndex, syncQueueToNative]
  );

  const clearUpcomingQueue = useCallback(() => {
    const { queue, queueIndex } = stateRef.current;
    if (queueIndex < 0 || queueIndex >= queue.length - 1) return;
    const nextQueue = queue.slice(0, queueIndex + 1);
    setState((prev) => ({ ...prev, queue: nextQueue }));
    void syncQueueToNative(nextQueue, queueIndex);
  }, [syncQueueToNative]);

  const jumpToQueueIndex = useCallback(
    (index: number) => {
      const { queue } = stateRef.current;
      if (index < 0 || index >= queue.length) return;
      void startTrackAtIndex(queue, index, stateRef.current.isPlaying && crossfadeSecondsRef.current > 0);
    },
    [startTrackAtIndex]
  );

  // Sleep Timer Controls (10/15/30/60 min countdown + fade out + end-of-song)
  const setSleepTimer = useCallback(
    (mode: SleepTimerState['mode'], durationMin: number | null = null, fadeOut = true) => {
      if (mode === 'duration' && (!durationMin || durationMin <= 0)) return;
      const endsAtMs = mode === 'duration' && durationMin ? Date.now() + durationMin * 60_000 : null;
      const nextState: SleepTimerState = {
        mode,
        endsAtMs,
        durationMin: mode === 'duration' ? durationMin : null,
        fadeOut,
      };
      setSleepTimerState(nextState);
      setSleepRemainingSec(mode === 'duration' && durationMin ? durationMin * 60 : 0);

      if (sleepFadeGainRef.current && audioCtxRef.current) {
        sleepFadeGainRef.current.gain.setTargetAtTime(1.0, audioCtxRef.current.currentTime, 0.05);
      }
      if (hasNativeAndroidPlayer()) {
        try {
          const durationMs = mode === 'duration' && durationMin ? durationMin * 60_000 : 0;
          window.SkytunesAndroidBridge?.setSleepTimer?.(mode, durationMs, fadeOut);
        } catch {
          // ignore
        }
      }
    },
    []
  );

  useEffect(() => {
    if (sleepTimer.mode !== 'duration' || !sleepTimer.endsAtMs) {
      if (sleepTimer.mode === 'off') setSleepRemainingSec(0);
      return;
    }

    const tick = () => {
      const ends = sleepTimer.endsAtMs;
      if (!ends) return;
      const remMs = ends - Date.now();
      const remSec = Math.max(0, Math.ceil(remMs / 1000));
      setSleepRemainingSec(remSec);

      if (hasNativeAndroidPlayer()) {
        // Android PlaybackService handles countdown + native player volume fade
        return;
      }

      // 15-second gentle logarithmic fade out before sleep stop
      if (sleepTimer.fadeOut && remMs > 0 && remMs <= 15_000 && stateRef.current.isPlaying) {
        const factor = Math.max(0.04, remMs / 15_000);
        if (sleepFadeGainRef.current && audioCtxRef.current) {
          sleepFadeGainRef.current.gain.setTargetAtTime(factor, audioCtxRef.current.currentTime, 0.15);
        } else {
          const deck = getActiveDeck();
          if (deck && !crossfadingRef.current) {
            const master = stateRef.current.isMuted ? 0 : stateRef.current.volume;
            deck.volume = master * factor;
          }
        }
      }

      if (remMs <= 0) {
        const deck = getActiveDeck();
        if (deck && !deck.paused) deck.pause();
        const other = getInactiveDeck();
        if (other && !other.paused) other.pause();
        finishCrossfadeCleanup();
        if (sleepFadeGainRef.current && audioCtxRef.current) {
          sleepFadeGainRef.current.gain.setValueAtTime(1.0, audioCtxRef.current.currentTime);
        } else if (deck) {
          deck.volume = stateRef.current.isMuted ? 0 : stateRef.current.volume;
        }
        setState((prev) => ({ ...prev, isPlaying: false, isCrossfading: false }));
        setSleepTimerState((prev) => ({ ...prev, mode: 'off', endsAtMs: null, durationMin: null }));
        setSleepRemainingSec(0);
      }
    };

    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [finishCrossfadeCleanup, sleepTimer.endsAtMs, sleepTimer.fadeOut, sleepTimer.mode]);

  return {
    ...state,
    analyserRef,
    deckARef,
    deckBRef,
    activeDeckRef,
    sleepTimer,
    sleepRemainingSec,
    setSleepTimer,
    playTrack,
    startSmartShuffle,
    togglePlayPause,
    nextTrack,
    prevTrack,
    seekTo,
    setVolume,
    toggleMute,
    toggleShuffle,
    setShuffleMode: applyShuffleMode,
    cycleRepeat,
    pingAudioWatchdog,
    playNextInQueue,
    addToQueue,
    reorderQueue,
    removeFromQueue,
    clearUpcomingQueue,
    jumpToQueueIndex,
    resolveTrackStreamUrl,
  };
}
