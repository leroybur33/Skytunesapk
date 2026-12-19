import { useCallback, useEffect, useRef, useState } from 'react';
import { getDriveAccessToken } from '../services/driveAuth';
import type {
  AudioOutputStatus,
  AudioOutputTarget,
  NativeEqHardwareInfo,
  RepeatMode,
  ShuffleMode,
  SleepTimerState,
  SpatializerStatus,
  Track,
  TrackAudioSpecs,
} from '../types/skytunes';
import {
  calculateCrossfadeGains,
  calculateNormalizationGainDb,
  clampAudioFxStrength,
  clampCrossfadeSeconds,
  clampPlaybackRate,
  clampStereoBalance,
  computeAudioFxDspParams,
  computeCrossfadeSchedule,
  computeSleepTimerFadeFactor,
  computeSpatialMatrixWeights,
  dbToLinearGain,
  EQ_BANDS,
  evaluateTrackFailureSkip,
  generateSoftClipCurve,
  NORMALIZATION_HEADROOM_LINEAR,
  TRUE_PEAK_LIMITER_CEILING_DB,
} from '../utils/audioMath';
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
import { loadJsonStorage, saveJsonStorage } from '../utils/persistentStorage';
import { artworkLoader } from '../utils/artworkLoader';
import {
  AdaptiveStallTracker,
  buildAtomicMediaNotificationState,
  extractStreamHost,
  type MediaNotificationSnapshot,
} from '../utils/playbackDiagnostics';
import {
  cacheAudioTrackInBackground,
  getCachedAudioObjectUrl,
  syncNativeStreamCacheConfig,
} from '../utils/streamCache';
import {
  buildArtworkImageUrl,
  generateGradientArtworkDataUrl,
} from '../utils/artworkEngine';
import {
  handleVisualizerPrePromptConfirm,
  resolveResumePermissionTransition,
  resolveVisualizerPermissionStatus,
  type VisualizerPermissionStatus,
} from '../utils/visualizerPermission';

const PLAYBACK_PREFS_KEY = 'skytunes.playbackPrefs';

interface SavedPlaybackPrefs {
  shuffleMode?: ShuffleMode;
  repeat?: RepeatMode;
}

function loadSavedPlaybackPrefs(): { shuffleMode: ShuffleMode; repeat: RepeatMode } {
  const saved = loadJsonStorage<SavedPlaybackPrefs>(PLAYBACK_PREFS_KEY, {});
  const shuffleMode: ShuffleMode =
    saved.shuffleMode === 'shuffle' || saved.shuffleMode === 'smart' || saved.shuffleMode === 'off'
      ? saved.shuffleMode
      : 'off';
  const repeat: RepeatMode =
    saved.repeat === 'off' || saved.repeat === 'all' || saved.repeat === 'one'
      ? saved.repeat
      : 'all';
  return { shuffleMode, repeat };
}

function savePlaybackPrefs(shuffleMode: ShuffleMode, repeat: RepeatMode): void {
  saveJsonStorage<SavedPlaybackPrefs>(PLAYBACK_PREFS_KEY, { shuffleMode, repeat });
}

interface UseSkytunesAudioOptions {
  eqEnabled: boolean;
  eqGains: number[];
  eqPreampDb?: number;
  stereoBalance?: number;
  playbackRate?: number;
  crossfadeSeconds: number;
  lowPowerBackground: boolean;
  volumeNormalization?: boolean;
  bassBoostStrength?: number;
  virtualizerStrength?: number;
  spatializerEnabled?: boolean;
  headTrackingEnabled?: boolean;
  audioOutputTarget?: AudioOutputTarget;
  streamCacheEnabled?: boolean;
  streamCacheLimitMb?: number;
  allTracks?: Track[];
  initialTrack?: Track | null;
  initialQueue?: Track[];
  initialPositionSec?: number;
  onTrackStarted?: (track: Track) => void;
  onListeningTick?: (track: Track, deltaSec: number) => void;
  onFavoriteToggle?: (track: Track) => void;
  onTrackAudioSpecsDiscovered?: (trackId: string, specs: TrackAudioSpecs, durationSec?: number) => void;
  onTrackArtworkDiscovered?: (
    trackId: string,
    patch: { title?: string; artist?: string; album?: string; artworkUrl?: string }
  ) => void;
}

interface NativeSyncSnapshot {
  trackId?: string;
  queueIndex?: number;
  title?: string;
  artist?: string;
  album?: string;
  artworkUrl?: string;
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
  spatializer?: SpatializerStatus | null;
  nativeEqHardware?: NativeEqHardwareInfo | null;
  audioSpecs?: TrackAudioSpecs | null;
  visualizerPermissionGranted?: boolean;
  visualizerInitFailed?: boolean;
  visualizerError?: string;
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
  saveInstalledApkToDownloads?: () => void;
  downloadAndInstallApkUpdate?: (url: string, fileName: string) => void;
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
  pickLocalAudioFolder?: () => void;
  getNativeStreamCacheStats?: () => string;
  clearNativeStreamCache?: () => void;
  setNativeStreamCacheConfig?: (enabled: boolean, limitMb: number) => void;
  isFireTvDevice?: () => boolean;
  getAutoSaveFolder?: () => string;
  pickAutoSaveFolder?: () => void;
  clearAutoSaveFolder?: () => void;
  setDolbyConfig?: (configJson: string) => void;
  setAudioFxConfig?: (configJson: string) => void;
  hasVisualizerPermission?: () => boolean;
  getVisualizerPermissionStatus?: () => string;
  requestVisualizerPermission?: () => void;
  openAppSettings?: () => void;
  setVisualizerScreenOpen?: (open: boolean) => void;
  getAudioOutputStatus?: () => string;
  onFirstFrameReady?: () => void;
  syncThemeChrome?: (bgHex: string, isDark: boolean) => void;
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
    __skytunesNativeFft?: (bins: number[]) => void;
    __skytunesWatchdogPing?: () => WatchdogPingResult;
    __skytunesVoiceResult?: (transcript: string) => void;
    __skytunesLocalFolderPicked?: (treeUri: string) => void;
    __skytunesAutoSaveFolderPicked?: (infoJson: string) => void;
    __skytunesApkInstallStatus?: (statusJson: string) => void;
    __skytunesOutputChanged?: (outputJson: string) => void;
    __skytunesVisualizerPermChanged?: (permJson: string) => void;
    __skytunesHandleBack?: () => boolean;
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

function parseAudioOutputStatusJson(raw: string | null | undefined): AudioOutputStatus {
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<AudioOutputStatus>;
      const type =
        parsed.type === 'bluetooth' || parsed.type === 'headphones' || parsed.type === 'speaker'
          ? parsed.type
          : parsed.isBluetoothA2dp
            ? 'bluetooth'
            : parsed.isWiredHeadset
              ? 'headphones'
              : 'speaker';
      return {
        type,
        label:
          parsed.label ||
          (type === 'bluetooth'
            ? 'Bluetooth Audio Connected'
            : type === 'headphones'
              ? 'Wired Headphones / DAC'
              : 'Device Speakers'),
        isWiredHeadset: Boolean(parsed.isWiredHeadset),
        isBluetoothA2dp: Boolean(parsed.isBluetoothA2dp),
      };
    } catch {
      // ignore invalid JSON
    }
  }
  return {
    type: 'speaker',
    label: 'Device Speakers',
    isWiredHeadset: false,
    isBluetoothA2dp: false,
  };
}

export function useSkytunesAudio({
  eqEnabled,
  eqGains,
  eqPreampDb = 0,
  stereoBalance = 0,
  playbackRate = 1,
  crossfadeSeconds,
  lowPowerBackground,
  volumeNormalization = false,
  bassBoostStrength = 0,
  virtualizerStrength = 0,
  spatializerEnabled = false,
  headTrackingEnabled = false,
  audioOutputTarget = 'auto',
  streamCacheEnabled = true,
  streamCacheLimitMb = 500,
  allTracks = [],
  initialTrack = null,
  initialQueue = [],
  initialPositionSec = 0,
  onTrackStarted,
  onListeningTick,
  onFavoriteToggle,
  onTrackAudioSpecsDiscovered,
  onTrackArtworkDiscovered,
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

  const initialPrefs = loadSavedPlaybackPrefs();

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
    shuffle: initialPrefs.shuffleMode !== 'off',
    shuffleMode: initialPrefs.shuffleMode,
    isSmartPick: false,
    repeat: initialPrefs.repeat,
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

  const [detectedOutput, setDetectedOutput] = useState<AudioOutputStatus>(() => {
    try {
      return parseAudioOutputStatusJson(window.SkytunesAndroidBridge?.getAudioOutputStatus?.());
    } catch {
      return parseAudioOutputStatusJson(null);
    }
  });

  const [spatializerStatus, setSpatializerStatus] = useState<SpatializerStatus>(() => ({
    apiAvailable: false,
    available: false,
    enabled: false,
    headTrackerAvailable: false,
    headTrackingEnabled: false,
    immersiveLevel: 'none',
    reason: hasNativeAndroidPlayer()
      ? 'Checking Android Spatializer capability...'
      : 'Android Spatializer API is only available inside the Android APK on Android 13 (API 33) or newer hardware.',
  }));
  const [nativeEqHardware, setNativeEqHardware] = useState<NativeEqHardwareInfo | null>(null);
  const [activeTrackSpecs, setActiveTrackSpecs] = useState<TrackAudioSpecs | null>(
    () => initialTrack?.audioSpecs ?? null
  );
  const readNativeVisualizerPermStatus = useCallback((): VisualizerPermissionStatus => {
    const isNative = hasNativeAndroidPlayer();
    if (!isNative) return 'granted';
    try {
      const raw = window.SkytunesAndroidBridge?.getVisualizerPermissionStatus?.();
      if (raw) {
        const parsed = JSON.parse(raw) as {
          granted?: boolean;
          askedBefore?: boolean;
          shouldShowRationale?: boolean;
        };
        return resolveVisualizerPermissionStatus({
          isNativeAndroid: true,
          granted: Boolean(parsed.granted),
          askedBefore: Boolean(parsed.askedBefore),
          shouldShowRationale: Boolean(parsed.shouldShowRationale),
        });
      }
      const fallbackGranted = Boolean(window.SkytunesAndroidBridge?.hasVisualizerPermission?.());
      return resolveVisualizerPermissionStatus({
        isNativeAndroid: true,
        granted: fallbackGranted,
        askedBefore: false,
        shouldShowRationale: false,
      });
    } catch {
      return 'prompt_required';
    }
  }, []);

  const [visualizerPermissionStatus, setVisualizerPermissionStatus] =
    useState<VisualizerPermissionStatus>(() => readNativeVisualizerPermStatus());
  const visualizerPermissionGranted = visualizerPermissionStatus === 'granted';
  const [visualizerPrePromptOpen, setVisualizerPrePromptOpen] = useState(false);
  const [visualizerInitFailed, setVisualizerInitFailed] = useState(false);
  const [visualizerError, setVisualizerError] = useState('');
  const pendingSettingsReturnRef = useRef(false);
  const visualizerScreenOpenRef = useRef(false);
  const visualizerPermStatusRef = useRef<VisualizerPermissionStatus>(visualizerPermissionStatus);
  useEffect(() => {
    visualizerPermStatusRef.current = visualizerPermissionStatus;
  }, [visualizerPermissionStatus]);

  // Dual HTML5 audio decks for browser/PWA playback & crossfading / gapless preloading
  const deckARef = useRef<HTMLAudioElement | null>(null);
  const deckBRef = useRef<HTMLAudioElement | null>(null);
  const activeDeckRef = useRef<'A' | 'B'>('A');
  const crossfadingRef = useRef(false);
  const crossfadeTimerRef = useRef<number | null>(null);
  const crossfadeDeadlineRef = useRef<number>(0);
  const crossfadeOutgoingRef = useRef<'A' | 'B' | null>(null);
  const gaplessPreloadedRef = useRef<{ trackId: string; src: string; deckKey: 'A' | 'B' } | null>(null);
  const consecutiveFailuresRef = useRef(0);
  const nativeFftBinsRef = useRef<Uint8Array | null>(null);

  // Cached short-lived ticket for authenticated Google Picker streaming via HTTP Range proxy
  const streamTicketRef = useRef<{ token: string; ticket: string; expiresAt: number } | null>(null);

  // Web Audio API EQ, BassBoost/Virtualizer AudioFX, Volume Normalization, Sleep Fade, Master Gain & Analyzer graph
  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainARef = useRef<GainNode | null>(null);
  const gainBRef = useRef<GainNode | null>(null);
  const preampGainRef = useRef<GainNode | null>(null);
  const headroomGainRef = useRef<GainNode | null>(null);
  const bassBoostFilterRef = useRef<BiquadFilterNode | null>(null);
  const spatialLLGainRef = useRef<GainNode | null>(null);
  const spatialLRGainRef = useRef<GainNode | null>(null);
  const spatialRLGainRef = useRef<GainNode | null>(null);
  const spatialRRGainRef = useRef<GainNode | null>(null);
  const crossfeedDelayLRef = useRef<DelayNode | null>(null);
  const crossfeedDelayRRef = useRef<DelayNode | null>(null);
  const crossfeedGainLRef = useRef<GainNode | null>(null);
  const crossfeedGainRRef = useRef<GainNode | null>(null);
  const compressorRef = useRef<DynamicsCompressorNode | null>(null);
  const makeupGainRef = useRef<GainNode | null>(null);
  const safetyLimiterRef = useRef<DynamicsCompressorNode | null>(null);
  const softClipperRef = useRef<WaveShaperNode | null>(null);
  const sleepFadeGainRef = useRef<GainNode | null>(null);
  const pannerRef = useRef<StereoPannerNode | null>(null);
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
  const lastUiTimeUpdateAtRef = useRef(0);
  const lastEmittedTimeRef = useRef(-1);

  // Smart Shuffle tracking refs (no-repeat cycle, history stack for Prev, discovery pool)
  const playedIdsRef = useRef<Set<string>>(new Set());
  const recentIdsRef = useRef<string[]>([]);
  const historyIdsRef = useRef<string[]>([]);
  const smartPickIdsRef = useRef<Set<string>>(new Set());
  const playedSinceDiscoveryRef = useRef(0);

  // Latest state refs for event handlers & MediaSession callbacks
  const stateRef = useRef(state);
  stateRef.current = state;
  const crossfadeSecondsRef = useRef(clampCrossfadeSeconds(crossfadeSeconds));
  crossfadeSecondsRef.current = clampCrossfadeSeconds(crossfadeSeconds);
  const eqEnabledRef = useRef(eqEnabled);
  eqEnabledRef.current = eqEnabled;
  const eqGainsRef = useRef(eqGains);
  eqGainsRef.current = eqGains;
  const eqPreampDbRef = useRef(eqPreampDb);
  eqPreampDbRef.current = eqPreampDb;
  const stereoBalanceRef = useRef(stereoBalance);
  stereoBalanceRef.current = stereoBalance;
  const playbackRateRef = useRef(clampPlaybackRate(playbackRate));
  playbackRateRef.current = clampPlaybackRate(playbackRate);
  const volumeNormRef = useRef(volumeNormalization);
  volumeNormRef.current = volumeNormalization;
  const audioFxParamsRef = useRef(
    computeAudioFxDspParams(
      {
        bassBoostStrength,
        virtualizerStrength,
        volumeNormalization,
        spatializerEnabled,
        headTrackingEnabled,
        audioOutputTarget,
        stereoBalance,
      },
      detectedOutput.type
    )
  );
  audioFxParamsRef.current = computeAudioFxDspParams(
    {
      bassBoostStrength,
      virtualizerStrength,
      volumeNormalization,
      spatializerEnabled,
      headTrackingEnabled,
      audioOutputTarget,
      stereoBalance,
    },
    detectedOutput.type
  );
  const streamCacheEnabledRef = useRef(streamCacheEnabled);
  streamCacheEnabledRef.current = streamCacheEnabled;
  const streamCacheLimitMbRef = useRef(streamCacheLimitMb);
  streamCacheLimitMbRef.current = streamCacheLimitMb;
  const allTracksRef = useRef(allTracks);
  allTracksRef.current = allTracks;
  const onTrackStartedRef = useRef(onTrackStarted);
  onTrackStartedRef.current = onTrackStarted;
  const onListeningTickRef = useRef(onListeningTick);
  onListeningTickRef.current = onListeningTick;
  const onFavoriteToggleRef = useRef(onFavoriteToggle);
  onFavoriteToggleRef.current = onFavoriteToggle;
  const onTrackAudioSpecsDiscoveredRef = useRef(onTrackAudioSpecsDiscovered);
  onTrackAudioSpecsDiscoveredRef.current = onTrackAudioSpecsDiscovered;
  const onTrackArtworkDiscoveredRef = useRef(onTrackArtworkDiscovered);
  onTrackArtworkDiscoveredRef.current = onTrackArtworkDiscovered;

  const rescanAudioOutput = useCallback(async () => {
    try {
      const nativeRaw = window.SkytunesAndroidBridge?.getAudioOutputStatus?.();
      if (nativeRaw) {
        const next = parseAudioOutputStatusJson(nativeRaw);
        setDetectedOutput(next);
        return next;
      }
    } catch {
      // fallback to browser enumerateDevices
    }
    try {
      if (typeof navigator !== 'undefined' && navigator.mediaDevices?.enumerateDevices) {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const outputs = devices.filter((d) => d.kind === 'audiooutput');
        const labels = outputs.map((d) => d.label || '').filter(Boolean);
        const joined = labels.join(' | ').toLowerCase();
        if (/bluetooth|airpods|galaxy buds|bose|sony wh|sony wf|jbl|beats|a2dp|wireless/.test(joined)) {
          const next: AudioOutputStatus = {
            type: 'bluetooth',
            label: labels[0] || 'Bluetooth Audio Connected',
            isWiredHeadset: false,
            isBluetoothA2dp: true,
          };
          setDetectedOutput(next);
          return next;
        }
        if (/headphone|headset|earphone|earbud|usb|dac|aux/.test(joined)) {
          const next: AudioOutputStatus = {
            type: 'headphones',
            label: labels[0] || 'Headphones / Wired DAC',
            isWiredHeadset: true,
            isBluetoothA2dp: false,
          };
          setDetectedOutput(next);
          return next;
        }
      }
    } catch {
      // browser blocked enumerateDevices
    }
    const fallback = parseAudioOutputStatusJson(null);
    setDetectedOutput(fallback);
    return fallback;
  }, []);

  useEffect(() => {
    window.__skytunesOutputChanged = (outputJson: string) => {
      setDetectedOutput(parseAudioOutputStatusJson(outputJson));
    };
    void rescanAudioOutput();
    const mediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    const onDeviceChange = () => {
      void rescanAudioOutput();
    };
    mediaDevices?.addEventListener?.('devicechange', onDeviceChange);
    return () => {
      mediaDevices?.removeEventListener?.('devicechange', onDeviceChange);
      if (window.__skytunesOutputChanged) {
        delete window.__skytunesOutputChanged;
      }
    };
  }, [rescanAudioOutput]);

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
      if (
        streamCacheEnabledRef.current &&
        !hasNativeAndroidPlayer() &&
        track.sourceType !== 'local-folder'
      ) {
        const cachedObjectUrl = await getCachedAudioObjectUrl(track.id);
        if (cachedObjectUrl) {
          return cachedObjectUrl;
        }
      }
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

  useEffect(() => {
    if (hasNativeAndroidPlayer()) {
      syncNativeStreamCacheConfig(streamCacheEnabled, streamCacheLimitMb);
    }
  }, [streamCacheEnabled, streamCacheLimitMb]);

  const initAudioElementsIfNeeded = useCallback(() => {
    const rate = playbackRateRef.current;
    if (!deckARef.current) {
      const a = new Audio();
      a.crossOrigin = 'anonymous';
      a.preload = 'metadata';
      a.playbackRate = rate;
      (a as HTMLAudioElement & { playsInline?: boolean; preservesPitch?: boolean }).playsInline = true;
      (a as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
      deckARef.current = a;
    }
    if (!deckBRef.current) {
      const b = new Audio();
      b.crossOrigin = 'anonymous';
      b.preload = 'metadata';
      b.playbackRate = rate;
      (b as HTMLAudioElement & { playsInline?: boolean; preservesPitch?: boolean }).playsInline = true;
      (b as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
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

      let ctx: AudioContext;
      try {
        ctx = new Ctx({ latencyHint: 'playback' });
      } catch {
        ctx = new Ctx();
      }
      audioCtxRef.current = ctx;

      ctx.addEventListener('statechange', () => {
        if (ctx.state === 'suspended' && stateRef.current.isPlaying) {
          void ctx.resume().catch(() => {});
        }
      });

      const fx = audioFxParamsRef.current;

      const srcA = ctx.createMediaElementSource(deckARef.current);
      const srcB = ctx.createMediaElementSource(deckBRef.current);

      const gainA = ctx.createGain();
      const gainB = ctx.createGain();
      gainA.gain.value = 1;
      gainB.gain.value = 1;
      gainARef.current = gainA;
      gainBRef.current = gainB;

      const preampGain = ctx.createGain();
      preampGain.gain.value = eqEnabledRef.current ? dbToLinearGain(eqPreampDbRef.current) : 1;
      preampGainRef.current = preampGain;

      // Requirement 2: Dedicated -6 dB headroom stage before EQ/bass boost/effects
      const headroomGain = ctx.createGain();
      headroomGain.gain.value = volumeNormRef.current ? NORMALIZATION_HEADROOM_LINEAR : 1.0;
      headroomGainRef.current = headroomGain;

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

      // BassBoost Low-Shelf Filter (matches Android BassBoost slider when in browser/PWA mode)
      const bassBoostFilter = ctx.createBiquadFilter();
      bassBoostFilter.type = 'lowshelf';
      bassBoostFilter.frequency.value = 75;
      bassBoostFilter.gain.value = Number.isFinite(fx.subBassDb) ? fx.subBassDb : 0;
      bassBoostFilterRef.current = bassBoostFilter;

      // Requirement 4: Tune compressor to sane broadcast values (-14 dB threshold, 2.5:1 ratio, 10 dB knee)
      // Requirement 3: 8 ms attack and 200 ms release for smooth transparent leveling without pumping or transient crackle
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = volumeNormRef.current ? -14.0 : -0.5;
      compressor.knee.value = volumeNormRef.current ? 10.0 : 0.0;
      compressor.ratio.value = volumeNormRef.current ? 2.5 : 1.0;
      compressor.attack.value = 0.008; // 8 ms smooth attack (no transient crackle)
      compressor.release.value = 0.20; // 200 ms smooth release (no pumping)
      compressorRef.current = compressor;

      const trackNorm = calculateNormalizationGainDb({
        enabled: Boolean(volumeNormRef.current),
        trackGainDb: stateRef.current.currentTrack?.audioSpecs?.replayGainDb,
        trackPeak: stateRef.current.currentTrack?.audioSpecs?.replayGainPeak,
        preampDb: eqPreampDbRef.current,
      });
      // Requirement 2: Cap makeup gain at +6 dB max (linear <= 1.9953)
      const initMakeup = volumeNormRef.current
        ? Math.max(0.25, Math.min(1.9953, trackNorm.linearGain))
        : 1.0;

      const makeupGain = ctx.createGain();
      makeupGain.gain.value = initMakeup;
      makeupGain.channelCountMode = 'explicit';
      makeupGain.channelCount = 2;
      makeupGain.channelInterpretation = 'speakers';
      makeupGainRef.current = makeupGain;

      // Virtualizer M/S stereo width + headphone crossfeed delay matrix
      const splitter = ctx.createChannelSplitter(2);
      const merger = ctx.createChannelMerger(2);
      const { directW, crossW } = computeSpatialMatrixWeights(fx.stereoWidth);

      const spatialLLGain = ctx.createGain();
      const spatialLRGain = ctx.createGain();
      const spatialRLGain = ctx.createGain();
      const spatialRRGain = ctx.createGain();
      spatialLLGain.gain.value = directW;
      spatialLRGain.gain.value = crossW;
      spatialRLGain.gain.value = crossW;
      spatialRRGain.gain.value = directW;
      spatialLLGainRef.current = spatialLLGain;
      spatialLRGainRef.current = spatialLRGain;
      spatialRLGainRef.current = spatialRLGain;
      spatialRRGainRef.current = spatialRRGain;

      const crossfeedDelayL = ctx.createDelay(0.05);
      const crossfeedDelayR = ctx.createDelay(0.05);
      crossfeedDelayL.delayTime.value = 0.00045;
      crossfeedDelayR.delayTime.value = 0.00045;
      crossfeedDelayLRef.current = crossfeedDelayL;
      crossfeedDelayRRef.current = crossfeedDelayR;

      const crossfeedGainL = ctx.createGain();
      const crossfeedGainR = ctx.createGain();
      const initCrossGain = Math.max(
        0,
        Math.min(0.22, Number.isFinite(fx.crossfeedGain) ? fx.crossfeedGain : 0)
      );
      crossfeedGainL.gain.value = initCrossGain;
      crossfeedGainR.gain.value = initCrossGain;
      crossfeedGainLRef.current = crossfeedGainL;
      crossfeedGainRRef.current = crossfeedGainR;

      // Requirement 1: True-peak limiter after normalization (ceiling -1 dB) with soft clipping
      const safetyLimiter = ctx.createDynamicsCompressor();
      safetyLimiter.threshold.value = TRUE_PEAK_LIMITER_CEILING_DB; // -1.0 dBFS
      safetyLimiter.knee.value = 2.0;
      safetyLimiter.ratio.value = 20.0; // Brickwall limiting ratio
      safetyLimiter.attack.value = 0.001; // 1 ms fast peak catch
      safetyLimiter.release.value = 0.060; // 60 ms smooth recovery
      safetyLimiterRef.current = safetyLimiter;

      // Soft-clipping WaveShaperNode prevents output from ever exceeding 0 dBFS
      const softClipper = ctx.createWaveShaper();
      softClipper.curve = generateSoftClipCurve(4096, TRUE_PEAK_LIMITER_CEILING_DB, -3.0) as unknown as Float32Array<ArrayBuffer>;
      softClipper.oversample = '4x';
      softClipperRef.current = softClipper;

      const sleepFadeGain = ctx.createGain();
      sleepFadeGain.gain.value = 1.0;
      sleepFadeGainRef.current = sleepFadeGain;

      const panner =
        typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
      if (panner) {
        panner.pan.value = clampStereoBalance(stereoBalanceRef.current);
      }
      pannerRef.current = panner;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.78;
      analyserRef.current = analyser;

      const masterGain = ctx.createGain();
      masterGain.gain.value = stateRef.current.isMuted ? 0 : stateRef.current.volume;
      masterGainRef.current = masterGain;

      srcA.connect(gainA);
      srcB.connect(gainB);
      gainA.connect(preampGain);
      gainB.connect(preampGain);
      // Requirement 2: -6 dB headroom stage before EQ/bass boost/effects
      preampGain.connect(headroomGain);
      headroomGain.connect(filters[0]);
      for (let i = 0; i < filters.length - 1; i++) {
        filters[i].connect(filters[i + 1]);
      }
      filters[filters.length - 1].connect(bassBoostFilter);
      bassBoostFilter.connect(compressor);
      compressor.connect(makeupGain);

      // M/S Spatializer + Crossfeed matrix
      makeupGain.connect(splitter);
      splitter.connect(spatialLLGain, 0);
      splitter.connect(spatialLRGain, 1);
      splitter.connect(spatialRLGain, 0);
      splitter.connect(spatialRRGain, 1);
      spatialLLGain.connect(merger, 0, 0);
      spatialLRGain.connect(merger, 0, 0);
      spatialRLGain.connect(merger, 0, 1);
      spatialRRGain.connect(merger, 0, 1);

      splitter.connect(crossfeedDelayL, 0);
      splitter.connect(crossfeedDelayR, 1);
      crossfeedDelayL.connect(crossfeedGainL);
      crossfeedDelayR.connect(crossfeedGainR);
      crossfeedGainL.connect(merger, 0, 1); // L -> R crossfeed
      crossfeedGainR.connect(merger, 0, 0); // R -> L crossfeed

      // Requirement 1: True-peak limiter + soft clipper
      merger.connect(safetyLimiter);
      safetyLimiter.connect(softClipper);
      softClipper.connect(sleepFadeGain);
      if (panner) {
        sleepFadeGain.connect(panner);
        panner.connect(analyser);
      } else {
        sleepFadeGain.connect(analyser);
      }
      analyser.connect(masterGain);
      masterGain.connect(ctx.destination);

      graphConnectedRef.current = true;
      await resumeCtx(ctx);
    } catch (err) {
      console.warn('[Skytunes WebAudio] Falling back to native audio deck:', err);
    }
  }, [initAudioElementsIfNeeded]);

  // Apply real-time EQ band gains, preamp, stereo balance, BassBoost/Virtualizer, Spatializer & Normalization
  useEffect(() => {
    const targetRate = clampPlaybackRate(playbackRate);
    const fx = computeAudioFxDspParams(
      {
        bassBoostStrength,
        virtualizerStrength,
        volumeNormalization,
        spatializerEnabled,
        headTrackingEnabled,
        audioOutputTarget,
        stereoBalance,
      },
      detectedOutput.type
    );
    audioFxParamsRef.current = fx;

    const currentSpecs = state.currentTrack?.audioSpecs ?? activeTrackSpecs;
    const normCalc = calculateNormalizationGainDb({
      enabled: Boolean(volumeNormalization),
      trackGainDb: currentSpecs?.replayGainDb,
      trackPeak: currentSpecs?.replayGainPeak,
      preampDb: eqPreampDb,
    });

    if (!hasNativeAndroidPlayer()) {
      for (const deck of [deckARef.current, deckBRef.current]) {
        if (deck) {
          deck.playbackRate = targetRate;
          (deck as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
        }
      }
    }

    if (hasNativeAndroidPlayer()) {
      try {
        window.SkytunesAndroidBridge?.updateNativeSettings?.(
          clampCrossfadeSeconds(crossfadeSeconds),
          stateRef.current.shuffle,
          '',
          '',
          eqEnabled,
          JSON.stringify(eqGains)
        );
        window.SkytunesAndroidBridge?.setNormalization?.(volumeNormalization);
        const fxJson = JSON.stringify({
          bassBoostStrength: fx.bassBoostStrength,
          virtualizerStrength: fx.virtualizerStrength,
          loudnessTargetMb: normCalc.loudnessEnhancerMb,
          spatializerEnabled: fx.spatializerEnabled,
          headTrackingEnabled: fx.headTrackingEnabled,
          eqPreampDb,
          stereoBalance,
        });
        window.SkytunesAndroidBridge?.setAudioFxConfig?.(fxJson);
        window.SkytunesAndroidBridge?.setDolbyConfig?.(fxJson);
      } catch {
        // ignore
      }
      return;
    }

    if (audioCtxRef.current) {
      const now = audioCtxRef.current.currentTime;
      if (preampGainRef.current) {
        preampGainRef.current.gain.setTargetAtTime(
          eqEnabled ? dbToLinearGain(eqPreampDb) : 1,
          now,
          0.04
        );
      }
      if (headroomGainRef.current) {
        // Requirement 2: Dedicated -6 dB headroom stage before EQ/bass boost/effects
        const targetHeadroom = volumeNormalization ? NORMALIZATION_HEADROOM_LINEAR : 1.0;
        headroomGainRef.current.gain.setTargetAtTime(targetHeadroom, now, 0.04);
      }
      if (bassBoostFilterRef.current) {
        bassBoostFilterRef.current.gain.setTargetAtTime(
          Number.isFinite(fx.subBassDb) ? fx.subBassDb : 0,
          now,
          0.035
        );
      }
      const { directW, crossW } = computeSpatialMatrixWeights(fx.stereoWidth);
      if (
        spatialLLGainRef.current &&
        spatialLRGainRef.current &&
        spatialRLGainRef.current &&
        spatialRRGainRef.current
      ) {
        spatialLLGainRef.current.gain.setTargetAtTime(directW, now, 0.04);
        spatialLRGainRef.current.gain.setTargetAtTime(crossW, now, 0.04);
        spatialRLGainRef.current.gain.setTargetAtTime(crossW, now, 0.04);
        spatialRRGainRef.current.gain.setTargetAtTime(directW, now, 0.04);
      }
      if (
        crossfeedDelayLRef.current &&
        crossfeedDelayRRef.current &&
        crossfeedGainLRef.current &&
        crossfeedGainRRef.current
      ) {
        const safeCrossGain = Math.max(
          0,
          Math.min(0.22, Number.isFinite(fx.crossfeedGain) ? fx.crossfeedGain : 0)
        );
        crossfeedDelayLRef.current.delayTime.setTargetAtTime(0.00045, now, 0.03);
        crossfeedDelayRRef.current.delayTime.setTargetAtTime(0.00045, now, 0.03);
        crossfeedGainLRef.current.gain.setTargetAtTime(safeCrossGain, now, 0.04);
        crossfeedGainRRef.current.gain.setTargetAtTime(safeCrossGain, now, 0.04);
      }
      if (pannerRef.current) {
        pannerRef.current.pan.setTargetAtTime(clampStereoBalance(stereoBalance), now, 0.03);
      }
      if (compressorRef.current && makeupGainRef.current) {
        // Requirement 4: Tune compressor threshold, ratio, knee to sane broadcast values
        const safeThreshold = volumeNormalization ? -14.0 : -0.5;
        const safeRatio = volumeNormalization ? 2.5 : 1.0;
        const safeKnee = volumeNormalization ? 10.0 : 0.0;
        // Requirement 2: Cap normalization boost at +6 dB max (linear <= 1.9953)
        // Requirement 3: Smooth attack/release transitions without transient crackle
        const safeMakeup = volumeNormalization
          ? Math.max(0.25, Math.min(1.9953, normCalc.linearGain))
          : 1.0;
        compressorRef.current.threshold.setTargetAtTime(safeThreshold, now, 0.04);
        compressorRef.current.ratio.setTargetAtTime(safeRatio, now, 0.04);
        compressorRef.current.knee.setTargetAtTime(safeKnee, now, 0.04);
        makeupGainRef.current.gain.setTargetAtTime(safeMakeup, now, 0.04);
      }
      if (safetyLimiterRef.current) {
        // Requirement 1: True-peak limiter ceiling -1 dB
        safetyLimiterRef.current.threshold.setTargetAtTime(TRUE_PEAK_LIMITER_CEILING_DB, now, 0.04);
      }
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
  }, [
    eqEnabled,
    eqGains,
    eqPreampDb,
    stereoBalance,
    playbackRate,
    crossfadeSeconds,
    volumeNormalization,
    bassBoostStrength,
    virtualizerStrength,
    spatializerEnabled,
    headTrackingEnabled,
    audioOutputTarget,
    detectedOutput.type,
    activeTrackSpecs,
    state.currentTrack?.audioSpecs,
  ]);

  // Listen for bidirectional state snapshots & real FFT bytes from native Android PlaybackService
  useEffect(() => {
    window.__skytunesNativeFft = (bins: number[]) => {
      if (!Array.isArray(bins) || bins.length === 0) return;
      if (!nativeFftBinsRef.current || nativeFftBinsRef.current.length !== bins.length) {
        nativeFftBinsRef.current = new Uint8Array(bins.length);
      }
      for (let i = 0; i < bins.length; i++) {
        const v = Number(bins[i]);
        nativeFftBinsRef.current[i] = Number.isFinite(v) ? Math.max(0, Math.min(255, v)) : 0;
      }
    };

    window.__skytunesNativeSync = (snapshot: NativeSyncSnapshot) => {
      if (snapshot.spatializer) {
        setSpatializerStatus(snapshot.spatializer);
      }
      if (snapshot.nativeEqHardware) {
        setNativeEqHardware(snapshot.nativeEqHardware);
      }
      if (typeof snapshot.visualizerPermissionGranted === 'boolean') {
        if (snapshot.visualizerPermissionGranted) {
          setVisualizerPermissionStatus('granted');
          setVisualizerPrePromptOpen(false);
        } else if (hasNativeAndroidPlayer()) {
          const fresh = readNativeVisualizerPermStatus();
          setVisualizerPermissionStatus(fresh);
        }
      }
      if (typeof snapshot.visualizerInitFailed === 'boolean') {
        setVisualizerInitFailed(snapshot.visualizerInitFailed);
      }
      if (typeof snapshot.visualizerError === 'string') {
        setVisualizerError(snapshot.visualizerError);
      }
      if (snapshot.audioSpecs) {
        setActiveTrackSpecs(snapshot.audioSpecs);
        if (snapshot.trackId) {
          onTrackAudioSpecsDiscoveredRef.current?.(
            snapshot.trackId,
            snapshot.audioSpecs,
            typeof snapshot.duration === 'number' && snapshot.duration > 0 ? snapshot.duration : undefined
          );
        }
      }

      if (snapshot.trackId && snapshot.artworkUrl) {
        onTrackArtworkDiscoveredRef.current?.(snapshot.trackId, {
          artworkUrl: snapshot.artworkUrl,
          title: snapshot.title || undefined,
          artist: snapshot.artist || undefined,
          album: snapshot.album || undefined,
        });
      }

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
                artworkUrl:
                  snapshot.artworkUrl ||
                  buildArtworkImageUrl({
                    trackId: snapshot.trackId,
                    title: snapshot.title,
                    artist: snapshot.artist || 'Unknown Artist',
                    album: snapshot.album || '',
                  }),
                sourceType: 'drive-public',
              };
            }
          }
        }

        if (matchedTrack && snapshot.trackId === matchedTrack.id) {
          const patchedArt =
            snapshot.artworkUrl && snapshot.artworkUrl !== matchedTrack.artworkUrl
              ? snapshot.artworkUrl
              : matchedTrack.artworkUrl;
          const patchedTitle =
            snapshot.title &&
            snapshot.title !== 'Skytunes Audio Deck' &&
            snapshot.title !== matchedTrack.title
              ? snapshot.title
              : matchedTrack.title;
          const patchedArtist =
            snapshot.artist &&
            snapshot.artist !== 'Unknown Artist' &&
            snapshot.artist !== 'Public Drive Relay' &&
            snapshot.artist !== matchedTrack.artist
              ? snapshot.artist
              : matchedTrack.artist;
          const patchedAlbum =
            snapshot.album && snapshot.album !== 'Skytunes' && snapshot.album !== matchedTrack.album
              ? snapshot.album
              : matchedTrack.album;

          if (
            patchedArt !== matchedTrack.artworkUrl ||
            patchedTitle !== matchedTrack.title ||
            patchedArtist !== matchedTrack.artist ||
            patchedAlbum !== matchedTrack.album
          ) {
            matchedTrack = {
              ...matchedTrack,
              artworkUrl: patchedArt,
              title: patchedTitle,
              artist: patchedArtist,
              album: patchedAlbum,
            };
            nextQueue = nextQueue.map((item) =>
              item.id === matchedTrack!.id ? matchedTrack! : item
            );
          }
        }

        const nextShuffleMode: ShuffleMode =
          snapshot.shuffleMode === 'off' || snapshot.shuffleMode === 'shuffle' || snapshot.shuffleMode === 'smart'
            ? snapshot.shuffleMode
            : typeof snapshot.shuffle === 'boolean'
              ? (snapshot.shuffle ? (prev.shuffleMode === 'smart' ? 'smart' : 'shuffle') : 'off')
              : prev.shuffleMode;

        const nextRepeat: RepeatMode = snapshot.repeat || prev.repeat;
        if (snapshot.trackId || nextShuffleMode !== 'off') {
          savePlaybackPrefs(nextShuffleMode, nextRepeat);
        }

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
          repeat: nextRepeat,
          playbackError: snapshot.playbackError !== undefined ? (snapshot.playbackError || null) : prev.playbackError,
        };
      });
    };

    window.__skytunesVisualizerPermChanged = (permJson: string) => {
      try {
        const parsed = JSON.parse(permJson) as {
          granted?: boolean;
          askedBefore?: boolean;
          shouldShowRationale?: boolean;
        };
        const nextStatus = resolveVisualizerPermissionStatus({
          isNativeAndroid: hasNativeAndroidPlayer(),
          granted: Boolean(parsed.granted),
          askedBefore: Boolean(parsed.askedBefore),
          shouldShowRationale: Boolean(parsed.shouldShowRationale),
        });
        const transition = resolveResumePermissionTransition({
          wasOpenOnSettings: pendingSettingsReturnRef.current,
          prevStatus: visualizerPermStatusRef.current,
          nextStatus,
          isPlaying: stateRef.current.isPlaying,
        });
        pendingSettingsReturnRef.current = false;
        setVisualizerPermissionStatus(transition.nextStatus);
        if (transition.nextStatus === 'granted') {
          setVisualizerPrePromptOpen(false);
          if (visualizerScreenOpenRef.current) {
            window.SkytunesAndroidBridge?.setVisualizerScreenOpen?.(true);
          }
        }
      } catch {
        // ignore
      }
    };

    const requestNativeSync = () => {
      try {
        const nextStatus = readNativeVisualizerPermStatus();
        const transition = resolveResumePermissionTransition({
          wasOpenOnSettings: pendingSettingsReturnRef.current,
          prevStatus: visualizerPermStatusRef.current,
          nextStatus,
          isPlaying: stateRef.current.isPlaying,
        });
        pendingSettingsReturnRef.current = false;
        setVisualizerPermissionStatus(transition.nextStatus);
        if (transition.nextStatus === 'granted' && visualizerScreenOpenRef.current) {
          window.SkytunesAndroidBridge?.setVisualizerScreenOpen?.(true);
        }
        window.SkytunesAndroidBridge?.requestSync?.();
      } catch {
        // ignore
      }
    };

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        requestNativeSync();
      }
    };

    requestNativeSync();
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', requestNativeSync);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', requestNativeSync);
      delete window.__skytunesNativeSync;
      delete window.__skytunesNativeFft;
      delete window.__skytunesVisualizerPermChanged;
    };
  }, [readNativeVisualizerPermStatus]);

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
        gaplessDeckKey?: 'A' | 'B';
      }
    ) => {
      if (index < 0 || index >= nextQueue.length) return;
      const attemptId = ++playAttemptIdRef.current;
      webRetryCountRef.current = 0;
      watchdogLastTimeRef.current = -1;
      watchdogStallsRef.current = 0;
      watchdogSilentTicksRef.current = 0;
      watchdogLastPingAtRef.current = Date.now();
      lastUiTimeUpdateAtRef.current = 0;
      lastEmittedTimeRef.current = -1;
      const track = nextQueue[index];
      const prevTrack = stateRef.current.currentTrack;
      const initialSeek =
        typeof options?.seekToSec === 'number' && Number.isFinite(options.seekToSec) && options.seekToSec > 0.5
          ? options.seekToSec
          : 0;
      pendingResumeSeekRef.current = null;
      setActiveTrackSpecs(track.audioSpecs ?? null);

      if (sleepFadeGainRef.current && audioCtxRef.current && sleepTimerRef.current.mode === 'off') {
        sleepFadeGainRef.current.gain.setValueAtTime(1, audioCtxRef.current.currentTime);
      }

      if (options?.resetCycle) {
        playedIdsRef.current.clear();
        historyIdsRef.current = [];
        smartPickIdsRef.current.clear();
        playedSinceDiscoveryRef.current = 0;
        consecutiveFailuresRef.current = 0;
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
          const liveFx = audioFxParamsRef.current;
          const normCalc = calculateNormalizationGainDb({
            enabled: Boolean(volumeNormRef.current),
            trackGainDb: track.audioSpecs?.replayGainDb,
            trackPeak: track.audioSpecs?.replayGainPeak,
            preampDb: eqPreampDbRef.current,
          });
          const fxPayload = JSON.stringify({
            bassBoostStrength: liveFx.bassBoostStrength,
            virtualizerStrength: liveFx.virtualizerStrength,
            loudnessTargetMb: normCalc.loudnessEnhancerMb,
            spatializerEnabled: liveFx.spatializerEnabled,
            headTrackingEnabled: liveFx.headTrackingEnabled,
            eqPreampDb: eqPreampDbRef.current,
            stereoBalance: stereoBalanceRef.current,
          });
          window.SkytunesAndroidBridge.setAudioFxConfig?.(fxPayload);
          window.SkytunesAndroidBridge.setDolbyConfig?.(fxPayload);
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
      const preloadedMatch =
        options?.gaplessDeckKey &&
        gaplessPreloadedRef.current &&
        gaplessPreloadedRef.current.trackId === track.id &&
        gaplessPreloadedRef.current.deckKey === options.gaplessDeckKey
          ? gaplessPreloadedRef.current
          : null;

      const targetDeck = preloadedMatch
        ? preloadedMatch.deckKey === 'A'
          ? deckARef.current
          : deckBRef.current
        : useCrossfade && currentDeck && !currentDeck.paused
          ? getInactiveDeck()
          : currentDeck;

      if (!targetDeck) return;

      clearCrossfadeTimer();

      const shouldCrossfade = Boolean(
        !preloadedMatch &&
          useCrossfade &&
          currentDeck &&
          targetDeck !== currentDeck &&
          crossfadeSecondsRef.current > 0
      );

      if (!shouldCrossfade && !preloadedMatch && currentDeck && targetDeck === currentDeck) {
        const other = getInactiveDeck();
        if (other) {
          other.pause();
          other.removeAttribute('src');
        }
        gaplessPreloadedRef.current = null;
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
        isBuffering: !preloadedMatch,
        isCrossfading: shouldCrossfade,
        playbackError: null,
        currentTime: 0,
        duration: track.durationSec || 0,
      }));

      const resolvedSrc = preloadedMatch?.src || (await resolveTrackStreamUrl(track));
      if (attemptId !== playAttemptIdRef.current) return;

      if (!resolvedSrc) {
        clearCrossfadeTimer();
        gaplessPreloadedRef.current = null;
        const skipDecision = evaluateTrackFailureSkip({
          queueLength: nextQueue.length,
          currentIndex: index,
          consecutiveFailures: consecutiveFailuresRef.current,
          trackTitle: track.title,
        });
        consecutiveFailuresRef.current = skipDecision.shouldSkip ? skipDecision.nextConsecutiveFailures : 0;
        setState((prev) => ({
          ...prev,
          isPlaying: false,
          isBuffering: false,
          isCrossfading: false,
          playbackError: skipDecision.statusMessage,
        }));
        if (skipDecision.shouldSkip && skipDecision.nextIndex >= 0) {
          window.setTimeout(() => {
            if (attemptId === playAttemptIdRef.current) {
              void startTrackAtIndex(nextQueue, skipDecision.nextIndex, false);
            }
          }, 180);
        }
        return;
      }

      // Probe genuine server-side audio metadata header when streaming local /api/* audio
      if (resolvedSrc.startsWith('/api/')) {
        void fetch(resolvedSrc, { method: 'HEAD' })
          .then((res) => {
            const rawSpecs = res.headers.get('X-Skytunes-Audio-Specs');
            if (!rawSpecs || attemptId !== playAttemptIdRef.current) return;
            const parsed = JSON.parse(rawSpecs) as TrackAudioSpecs & { durationSec?: number };
            if (parsed && (parsed.codec || parsed.sampleRateHz || parsed.bitrateKbps)) {
              const cleanSpecs: TrackAudioSpecs = {
                codec: parsed.codec,
                bitrateKbps: parsed.bitrateKbps,
                sampleRateHz: parsed.sampleRateHz,
                channels: parsed.channels,
                container: parsed.container,
                replayGainDb: parsed.replayGainDb,
                replayGainPeak: parsed.replayGainPeak,
              };
              setActiveTrackSpecs(cleanSpecs);
              onTrackAudioSpecsDiscoveredRef.current?.(track.id, cleanSpecs, parsed.durationSec);
            }
          })
          .catch(() => {
            // Non-fatal: header may not exist for all sources
          });
      }

      const ctx = audioCtxRef.current;
      const usingGainNodes = Boolean(graphConnectedRef.current && ctx && gainARef.current && gainBRef.current);

      targetDeck.playbackRate = playbackRateRef.current;
      (targetDeck as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;

      if (preloadedMatch) {
        activeDeckRef.current = targetDeckKey;
        gaplessPreloadedRef.current = null;
        if (currentDeck && currentDeck !== targetDeck) {
          currentDeck.pause();
          currentDeck.removeAttribute('src');
        }
        try {
          targetDeck.currentTime = 0;
        } catch {
          // ignore
        }
      } else {
        gaplessPreloadedRef.current = null;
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
        consecutiveFailuresRef.current = 0;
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
          playbackError: null,
        }));

        if (
          streamCacheEnabledRef.current &&
          !hasNativeAndroidPlayer() &&
          resolvedSrc &&
          !resolvedSrc.startsWith('blob:') &&
          track.sourceType !== 'local-folder'
        ) {
          void cacheAudioTrackInBackground(track, resolvedSrc, streamCacheLimitMbRef.current);
        }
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
            // fall through to corrupt/missing skip evaluation
          }
        }
        clearCrossfadeTimer();
        const skipDecision = evaluateTrackFailureSkip({
          queueLength: nextQueue.length,
          currentIndex: index,
          consecutiveFailures: consecutiveFailuresRef.current,
          trackTitle: track.title,
        });
        consecutiveFailuresRef.current = skipDecision.shouldSkip ? skipDecision.nextConsecutiveFailures : 0;
        const message =
          skipDecision.shouldSkip || !(err instanceof Error)
            ? skipDecision.statusMessage
            : err.message;
        setState((prev) => ({
          ...prev,
          isPlaying: false,
          isBuffering: false,
          isCrossfading: false,
          playbackError: message,
        }));
        if (skipDecision.shouldSkip && skipDecision.nextIndex >= 0) {
          window.setTimeout(() => {
            if (attemptId === playAttemptIdRef.current) {
              void startTrackAtIndex(nextQueue, skipDecision.nextIndex, false);
            }
          }, 180);
        }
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
      savePlaybackPrefs('smart', stateRef.current.repeat);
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
      lastUiTimeUpdateAtRef.current = 0;
      lastEmittedTimeRef.current = Number.isFinite(deck.currentTime) ? deck.currentTime : 0;
      setState((prev) => ({
        ...prev,
        isPlaying: false,
        isCrossfading: false,
        currentTime: Number.isFinite(deck.currentTime) ? deck.currentTime : prev.currentTime,
      }));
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
      lastUiTimeUpdateAtRef.current = 0;
      lastEmittedTimeRef.current = clampedMs / 1000;
      setState((prev) => ({ ...prev, currentTime: clampedMs / 1000 }));
      return;
    }
    const deck = getActiveDeck();
    if (!deck) return;
    const clamped = Math.max(0, Math.min(seconds, deck.duration || seconds));
    deck.currentTime = clamped;
    lastUiTimeUpdateAtRef.current = 0;
    lastEmittedTimeRef.current = clamped;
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
    savePlaybackPrefs(nextMode, stateRef.current.repeat);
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
    const nextMode = cycleShuffleMode(stateRef.current.shuffleMode);
    savePlaybackPrefs(nextMode, stateRef.current.repeat);
    if (hasNativeAndroidPlayer() && window.SkytunesAndroidBridge?.nativeControl) {
      window.SkytunesAndroidBridge.nativeControl('shuffle', 0);
      setState((prev) => ({
        ...prev,
        shuffle: nextMode !== 'off',
        shuffleMode: nextMode,
      }));
      return;
    }
    applyShuffleMode(nextMode);
  }, [applyShuffleMode]);

  const cycleRepeat = useCallback(() => {
    const nextRepeat: RepeatMode =
      stateRef.current.repeat === 'off' ? 'all' : stateRef.current.repeat === 'all' ? 'one' : 'off';
    savePlaybackPrefs(stateRef.current.shuffleMode, nextRepeat);
    if (hasNativeAndroidPlayer() && window.SkytunesAndroidBridge?.nativeControl) {
      window.SkytunesAndroidBridge.nativeControl('repeat', 0);
      setState((prev) => ({ ...prev, repeat: nextRepeat }));
      return;
    }
    setState((prev) => ({ ...prev, repeat: nextRepeat }));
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

      const now = performance.now();
      const prevDuration = stateRef.current.duration;
      const durChanged = dur > 0 && Math.abs(dur - prevDuration) >= 0.5;
      const nearEnd = dur > 0 && dur - cur <= crossfadeSecondsRef.current + 0.5;
      const elapsed = now - lastUiTimeUpdateAtRef.current;
      const movedEnough = Math.abs(cur - lastEmittedTimeRef.current) >= 0.05;
      if (durChanged || nearEnd || lastUiTimeUpdateAtRef.current === 0 || (elapsed >= 240 && movedEnough)) {
        lastUiTimeUpdateAtRef.current = now;
        lastEmittedTimeRef.current = cur;
        setState((prev) => ({
          ...prev,
          currentTime: cur,
          duration: dur || prev.duration,
        }));
      }

      const schedule = computeCrossfadeSchedule(crossfadeSecondsRef.current, dur);
      if (schedule.mode === 'gapless') {
        if (
          dur > 3 &&
          cur >= dur - schedule.preloadLeadSec &&
          !crossfadingRef.current &&
          !deck.paused &&
          stateRef.current.repeat !== 'one'
        ) {
          const { nextQueue, nextIndex } = advanceQueueSelection(false);
          const upcoming = nextIndex >= 0 ? nextQueue[nextIndex] : null;
          const inactive = getInactiveDeck();
          const inactiveKey: 'A' | 'B' = activeDeckRef.current === 'A' ? 'B' : 'A';
          if (
            upcoming &&
            inactive &&
            gaplessPreloadedRef.current?.trackId !== upcoming.id
          ) {
            gaplessPreloadedRef.current = { trackId: upcoming.id, src: '', deckKey: inactiveKey };
            void resolveTrackStreamUrl(upcoming).then((url) => {
              if (!url || activeDeckRef.current === inactiveKey) return;
              if (gaplessPreloadedRef.current?.trackId !== upcoming.id) return;
              gaplessPreloadedRef.current = { trackId: upcoming.id, src: url, deckKey: inactiveKey };
              inactive.pause();
              inactive.crossOrigin = 'anonymous';
              inactive.preload = 'auto';
              inactive.src = url;
              inactive.load();
            });
          }
        }
      } else if (
        dur > schedule.effectiveSeconds + 2 &&
        cur >= dur - schedule.triggerAtRemainingSec &&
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
        const nextTrackItem = nextQueue[nextIndex];
        const preloaded =
          crossfadeSecondsRef.current === 0 &&
          gaplessPreloadedRef.current &&
          gaplessPreloadedRef.current.trackId === nextTrackItem?.id &&
          gaplessPreloadedRef.current.src
            ? gaplessPreloadedRef.current.deckKey
            : undefined;
        void startTrackAtIndex(nextQueue, nextIndex, false, { gaplessDeckKey: preloaded });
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
      if (webRetryCountRef.current < 2 && stateRef.current.currentTrack) {
        webRetryCountRef.current += 1;
        const attempt = playAttemptIdRef.current;
        const resumePos = Number.isFinite(deck.currentTime) && deck.currentTime > 0
          ? deck.currentTime
          : stateRef.current.currentTime;
        const delay = 600 * webRetryCountRef.current;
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
      const skipDecision = evaluateTrackFailureSkip({
        queueLength: stateRef.current.queue.length,
        currentIndex: stateRef.current.queueIndex,
        consecutiveFailures: consecutiveFailuresRef.current,
        trackTitle: stateRef.current.currentTrack?.title,
      });
      consecutiveFailuresRef.current = skipDecision.shouldSkip ? skipDecision.nextConsecutiveFailures : 0;
      const attempt = playAttemptIdRef.current;
      setState((prev) => ({
        ...prev,
        isPlaying: false,
        isBuffering: false,
        isCrossfading: false,
        playbackError: skipDecision.statusMessage,
      }));
      if (skipDecision.shouldSkip && skipDecision.nextIndex >= 0) {
        const snapshotQueue = stateRef.current.queue;
        window.setTimeout(() => {
          if (attempt === playAttemptIdRef.current) {
            void startTrackAtIndex(snapshotQueue, skipDecision.nextIndex, false);
          }
        }, 200);
      }
    };

    const handleCanPlay = (deckName: 'A' | 'B') => () => {
      if (activeDeckRef.current !== deckName) return;
      webRetryCountRef.current = 0;
      consecutiveFailuresRef.current = 0;
      const track = stateRef.current.currentTrack;
      if (track) {
        stallTrackerRef.current.recordStallRecovery(track.id);
      }
      setState((prev) => (prev.isBuffering ? { ...prev, isBuffering: false } : prev));
    };

    const handleWaitingOrStalled = (deckName: 'A' | 'B') => () => {
      if (activeDeckRef.current !== deckName) return;
      const track = stateRef.current.currentTrack;
      if (!track || !stateRef.current.isPlaying) return;
      const deck = deckName === 'A' ? deckA : deckB;
      let bufferedAhead = 0;
      try {
        if (deck.buffered.length > 0) {
          bufferedAhead = Math.max(0, deck.buffered.end(deck.buffered.length - 1) - deck.currentTime);
        }
      } catch {
        // ignore
      }
      const conn = (navigator as Navigator & { connection?: { effectiveType?: string; type?: string } }).connection;
      const netType = conn?.type || conn?.effectiveType || (navigator.onLine ? 'online' : 'offline');
      stallTrackerRef.current.recordStallStart({
        trackId: track.id,
        host: extractStreamHost(track.streamUrl || ''),
        bufferAheadSec: bufferedAhead,
        networkType: netType,
      });
      setState((prev) => (!prev.isBuffering ? { ...prev, isBuffering: true } : prev));
    };

    const onTimeA = handleTimeUpdate('A');
    const onTimeB = handleTimeUpdate('B');
    const onEndA = handleEnded('A');
    const onEndB = handleEnded('B');
    const onErrA = handleError('A');
    const onErrB = handleError('B');
    const onPlayA = handleCanPlay('A');
    const onPlayB = handleCanPlay('B');
    const onWaitA = handleWaitingOrStalled('A');
    const onWaitB = handleWaitingOrStalled('B');

    deckA.addEventListener('timeupdate', onTimeA);
    deckB.addEventListener('timeupdate', onTimeB);
    deckA.addEventListener('ended', onEndA);
    deckB.addEventListener('ended', onEndB);
    deckA.addEventListener('error', onErrA);
    deckB.addEventListener('error', onErrB);
    deckA.addEventListener('canplay', onPlayA);
    deckB.addEventListener('canplay', onPlayB);
    deckA.addEventListener('playing', onPlayA);
    deckB.addEventListener('playing', onPlayB);
    deckA.addEventListener('waiting', onWaitA);
    deckB.addEventListener('waiting', onWaitB);
    deckA.addEventListener('stalled', onWaitA);
    deckB.addEventListener('stalled', onWaitB);

    return () => {
      deckA.removeEventListener('timeupdate', onTimeA);
      deckB.removeEventListener('timeupdate', onTimeB);
      deckA.removeEventListener('ended', onEndA);
      deckB.removeEventListener('ended', onEndB);
      deckA.removeEventListener('error', onErrA);
      deckB.removeEventListener('error', onErrB);
      deckA.removeEventListener('canplay', onPlayA);
      deckB.removeEventListener('canplay', onPlayB);
      deckA.removeEventListener('playing', onPlayA);
      deckB.removeEventListener('playing', onPlayB);
      deckA.removeEventListener('waiting', onWaitA);
      deckB.removeEventListener('waiting', onWaitB);
      deckA.removeEventListener('stalled', onWaitA);
      deckB.removeEventListener('stalled', onWaitB);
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

  // Keep currentTrack and queue artwork/metadata synced with library updates
  useEffect(() => {
    if (!allTracks || allTracks.length === 0) return;
    const byId = new Map(allTracks.map((t) => [t.id, t]));
    setState((prev) => {
      const curUpdated = prev.currentTrack ? byId.get(prev.currentTrack.id) : undefined;
      let changed = false;
      const nextCurrent =
        curUpdated &&
        (curUpdated.artworkUrl !== prev.currentTrack?.artworkUrl ||
          curUpdated.title !== prev.currentTrack?.title ||
          curUpdated.artist !== prev.currentTrack?.artist)
          ? {
              ...prev.currentTrack!,
              artworkUrl: curUpdated.artworkUrl,
              title: curUpdated.title,
              artist: curUpdated.artist,
              album: curUpdated.album,
            }
          : prev.currentTrack;
      if (nextCurrent !== prev.currentTrack) changed = true;

      const nextQueue = prev.queue.map((q) => {
        const libMatch = byId.get(q.id);
        if (
          libMatch &&
          (libMatch.artworkUrl !== q.artworkUrl ||
            libMatch.title !== q.title ||
            libMatch.artist !== q.artist)
        ) {
          changed = true;
          return {
            ...q,
            artworkUrl: libMatch.artworkUrl,
            title: libMatch.title,
            artist: libMatch.artist,
            album: libMatch.album,
          };
        }
        return q;
      });
      return changed ? { ...prev, currentTrack: nextCurrent, queue: nextQueue } : prev;
    });
  }, [allTracks]);

  // Resolve ID3 tags + high-res cached cover metadata on track change (Web/PWA)
  const resolvedArtworkTrackIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (hasNativeAndroidPlayer()) return;
    const track = state.currentTrack;
    if (!track || resolvedArtworkTrackIdsRef.current.has(track.id)) return;
    resolvedArtworkTrackIdsRef.current.add(track.id);

    let cancelled = false;
    fetch('/api/artwork/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        trackId: track.id,
        title: track.title,
        artist: track.artist,
        album: track.album,
        fileName: track.fileName,
        streamUrl: track.streamUrl.startsWith('blob:') ? '' : track.streamUrl,
      }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { title?: string; artist?: string; album?: string; artworkUrl?: string } | null) => {
        if (cancelled || !data || !data.artworkUrl) return;
        const keepBlob = track.artworkUrl.startsWith('blob:') ? track.artworkUrl : data.artworkUrl;
        onTrackArtworkDiscoveredRef.current?.(track.id, {
          title: data.title || track.title,
          artist: data.artist || track.artist,
          album: data.album || track.album,
          artworkUrl: keepBlob,
        });
      })
      .catch(() => {
        // Fallback already handled via deterministic /api/artwork/image or gradient SVG
      });
    return () => {
      cancelled = true;
    };
  }, [state.currentTrack?.id]);

  // Adaptive stall tracker & artwork-prefetch yield while buffering
  const stallTrackerRef = useRef<AdaptiveStallTracker>(new AdaptiveStallTracker());
  const prevMediaSnapshotRef = useRef<MediaNotificationSnapshot | null>(null);
  const lastMediaPosSyncMsRef = useRef<number>(0);

  useEffect(() => {
    artworkLoader.setPrefetchPaused(state.isBuffering);
    return () => {
      artworkLoader.setPrefetchPaused(false);
    };
  }, [state.isBuffering]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    (window as unknown as { __skytunesPlaybackStats?: () => { history: ReturnType<AdaptiveStallTracker['getHistory']>; hostProfile: ReturnType<AdaptiveStallTracker['getProfileForHost']> } }).__skytunesPlaybackStats =
      () => ({
        history: stallTrackerRef.current.getHistory(),
        hostProfile: stallTrackerRef.current.getProfileForHost(
          extractStreamHost(stateRef.current.currentTrack?.streamUrl || '')
        ),
      });
    return () => {
      delete (window as unknown as { __skytunesPlaybackStats?: unknown }).__skytunesPlaybackStats;
    };
  }, []);

  // Wire Media Session API metadata atomically on track / artwork change (never leaves previous song art)
  useEffect(() => {
    if (hasNativeAndroidPlayer()) return;
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const track = state.currentTrack;
    if (!track) {
      try {
        navigator.mediaSession.metadata = null;
        navigator.mediaSession.playbackState = 'none';
      } catch {
        // ignore
      }
      prevMediaSnapshotRef.current = null;
      return;
    }

    try {
      const placeholderArt = generateGradientArtworkDataUrl(track.title, track.artist);
      const rawArtUrl =
        track.artworkUrl ||
        buildArtworkImageUrl({
          trackId: track.id,
          title: track.title,
          artist: track.artist,
          album: track.album,
          fileName: track.fileName,
          streamUrl: track.streamUrl,
          size: 256,
        });

      const { snapshot } = buildAtomicMediaNotificationState(prevMediaSnapshotRef.current, {
        trackId: track.id,
        title: track.title,
        artist: track.artist,
        album: track.album || 'Skytunes',
        artworkUrl: rawArtUrl || '',
        artworkReady: Boolean(rawArtUrl),
        placeholderArtworkUrl: placeholderArt,
        isPlaying: stateRef.current.isPlaying,
        isBuffering: stateRef.current.isBuffering,
        positionSec: stateRef.current.currentTime,
        durationSec: stateRef.current.duration,
        playbackRate,
      });
      prevMediaSnapshotRef.current = snapshot;

      let absoluteArtUrl = snapshot.artworkUrl;
      if (absoluteArtUrl.startsWith('/') && typeof window !== 'undefined') {
        absoluteArtUrl = `${window.location.origin}${absoluteArtUrl}`;
      }

      navigator.mediaSession.metadata = new MediaMetadata({
        title: snapshot.title,
        artist: snapshot.artist,
        album: snapshot.album,
        artwork: [
          {
            src: absoluteArtUrl,
            sizes: '256x256',
            type: absoluteArtUrl.startsWith('data:image/svg+xml') ? 'image/svg+xml' : 'image/jpeg',
          },
        ],
      });
    } catch {
      // ignore unsupported MediaMetadata fields
    }
  }, [
    state.currentTrack?.id,
    state.currentTrack?.title,
    state.currentTrack?.artist,
    state.currentTrack?.album,
    state.currentTrack?.artworkUrl,
    playbackRate,
  ]);

  // Keep Media Session playbackState & positionState tightly synced (~1s ticks, seeks, play/pause, buffering)
  useEffect(() => {
    if (hasNativeAndroidPlayer()) return;
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const track = state.currentTrack;
    if (!track) return;

    const nowMs = Date.now();
    const isMajorTransition = !state.isPlaying || state.isBuffering;
    if (!isMajorTransition && nowMs - lastMediaPosSyncMsRef.current < 850) {
      return;
    }
    lastMediaPosSyncMsRef.current = nowMs;

    try {
      navigator.mediaSession.playbackState = state.isPlaying ? 'playing' : 'paused';
      if (
        typeof navigator.mediaSession.setPositionState === 'function' &&
        Number.isFinite(state.duration) &&
        state.duration > 0
      ) {
        const clampedPos = Math.max(0, Math.min(state.currentTime || 0, state.duration));
        const effectiveRate = state.isPlaying && !state.isBuffering ? Math.max(0.25, playbackRate || 1) : 0;
        navigator.mediaSession.setPositionState({
          duration: state.duration,
          playbackRate: effectiveRate,
          position: clampedPos,
        });
      }
    } catch {
      // ignore unsupported MediaSession setPositionState fields
    }
  }, [
    state.currentTrack?.id,
    state.isPlaying,
    state.isBuffering,
    state.duration,
    Math.floor(state.currentTime || 0),
    playbackRate,
  ]);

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
        track.artworkUrl || buildArtworkImageUrl(track)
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

  const shuffleUpcomingQueue = useCallback(() => {
    const { queue, queueIndex } = stateRef.current;
    const headCount = Math.max(0, queueIndex + 1);
    if (queue.length - headCount <= 1) return;
    const head = queue.slice(0, headCount);
    const upcoming = [...queue.slice(headCount)];
    for (let i = upcoming.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [upcoming[i], upcoming[j]] = [upcoming[j], upcoming[i]];
    }
    const nextQueue = [...head, ...upcoming];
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

  const updateTrackMetadata = useCallback(
    (trackId: string, patch: Partial<Track>) => {
      const { queue, queueIndex, currentTrack } = stateRef.current;
      let changed = false;
      const nextQueue = queue.map((item) => {
        if (item.id !== trackId) return item;
        changed = true;
        return { ...item, ...patch };
      });
      const nextCurrent =
        currentTrack && currentTrack.id === trackId
          ? { ...currentTrack, ...patch }
          : currentTrack;
      if (!changed && nextCurrent === currentTrack) return;
      setState((prev) => ({
        ...prev,
        queue: nextQueue,
        currentTrack: nextCurrent,
      }));
      if (changed) {
        void syncQueueToNative(nextQueue, queueIndex);
      }
    },
    [syncQueueToNative]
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
      const nowMs = Date.now();
      const remMs = ends - nowMs;
      const remSec = Math.max(0, Math.ceil(remMs / 1000));
      setSleepRemainingSec(remSec);

      if (hasNativeAndroidPlayer()) {
        // Android PlaybackService handles countdown + native player volume fade
        return;
      }

      // 15-second gentle fade out before sleep stop
      if (sleepTimer.fadeOut && remMs > 0 && remMs <= 15_000 && stateRef.current.isPlaying) {
        const factor = Math.max(0.04, computeSleepTimerFadeFactor(remMs, 15_000, sleepTimer.fadeOut));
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

  const recheckVisualizerPermission = useCallback(() => {
    const nextStatus = readNativeVisualizerPermStatus();
    const transition = resolveResumePermissionTransition({
      wasOpenOnSettings: pendingSettingsReturnRef.current,
      prevStatus: visualizerPermStatusRef.current,
      nextStatus,
      isPlaying: stateRef.current.isPlaying,
    });
    pendingSettingsReturnRef.current = false;
    setVisualizerPermissionStatus(transition.nextStatus);
    if (transition.nextStatus === 'granted') {
      setVisualizerPrePromptOpen(false);
      if (visualizerScreenOpenRef.current) {
        window.SkytunesAndroidBridge?.setVisualizerScreenOpen?.(true);
      }
      window.SkytunesAndroidBridge?.requestSync?.();
    }
    return transition.nextStatus;
  }, [readNativeVisualizerPermStatus]);

  const openVisualizerPermissionFlow = useCallback(() => {
    const fresh = recheckVisualizerPermission();
    if (fresh === 'granted') {
      window.SkytunesAndroidBridge?.setVisualizerScreenOpen?.(true);
      return;
    }
    setVisualizerPrePromptOpen(true);
  }, [recheckVisualizerPermission]);

  const confirmVisualizerSystemPrompt = useCallback(() => {
    const action = handleVisualizerPrePromptConfirm({
      isNativeAndroid: hasNativeAndroidPlayer(),
      status: visualizerPermStatusRef.current,
    });
    setVisualizerPrePromptOpen(false);
    if (action === 'already_granted') {
      window.SkytunesAndroidBridge?.setVisualizerScreenOpen?.(true);
      return;
    }
    if (action === 'open_settings') {
      pendingSettingsReturnRef.current = true;
      window.SkytunesAndroidBridge?.openAppSettings?.();
      return;
    }
    try {
      window.SkytunesAndroidBridge?.requestVisualizerPermission?.();
      window.setTimeout(() => {
        recheckVisualizerPermission();
      }, 450);
    } catch {
      // ignore
    }
  }, [recheckVisualizerPermission]);

  const dismissVisualizerPrePrompt = useCallback(() => {
    setVisualizerPrePromptOpen(false);
  }, []);

  const openAppSettingsForVisualizer = useCallback(() => {
    setVisualizerPrePromptOpen(false);
    pendingSettingsReturnRef.current = true;
    try {
      window.SkytunesAndroidBridge?.openAppSettings?.();
    } catch {
      // ignore
    }
  }, []);

  const setVisualizerScreenOpen = useCallback(
    (open: boolean) => {
      visualizerScreenOpenRef.current = open;
      if (open) {
        recheckVisualizerPermission();
      }
      try {
        window.SkytunesAndroidBridge?.setVisualizerScreenOpen?.(open);
      } catch {
        // ignore
      }
    },
    [recheckVisualizerPermission]
  );

  const requestNativeVisualizerPermission = useCallback(() => {
    openVisualizerPermissionFlow();
  }, [openVisualizerPermissionFlow]);

  return {
    ...state,
    analyserRef,
    nativeFftBinsRef,
    deckARef,
    deckBRef,
    activeDeckRef,
    sleepTimer,
    sleepRemainingSec,
    detectedOutput,
    spatializerStatus,
    nativeEqHardware,
    activeTrackSpecs,
    visualizerPermissionGranted,
    visualizerPermissionStatus,
    visualizerPrePromptOpen,
    visualizerInitFailed,
    visualizerError,
    requestNativeVisualizerPermission,
    openVisualizerPermissionFlow,
    confirmVisualizerSystemPrompt,
    dismissVisualizerPrePrompt,
    openAppSettingsForVisualizer,
    recheckVisualizerPermission,
    setVisualizerScreenOpen,
    rescanAudioOutput,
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
    shuffleUpcomingQueue,
    jumpToQueueIndex,
    updateTrackMetadata,
    resolveTrackStreamUrl,
  };
}
