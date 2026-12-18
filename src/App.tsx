import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  DownloadCloud,
  Home,
  Library,
  Pause,
  Play,
  Search,
  Settings,
  WifiOff,
} from 'lucide-react';
import { ActivityView } from './components/ActivityView';
import {
  CarModeOverlay,
  CastModal,
  LyricsModal,
  QueueModal,
  SleepTimerModal,
} from './components/DeckModals';
import { BatchDownloadModal } from './components/BatchDownloadModal';
import {
  CollectionDetailView,
  type CollectionDetailDescriptor,
} from './components/CollectionDetailView';
import { ExtractorView } from './components/ExtractorView';
import { FirestickShell } from './components/FirestickShell';
import { HomeView } from './components/HomeView';
import { LibraryView } from './components/LibraryView';
import { PlaylistsView } from './components/PlaylistsView';
import { SearchView } from './components/SearchView';
import { SettingsView } from './components/SettingsView';
import { SpaceshipDeck } from './components/SpaceshipDeck';
import { useOnlineStatus } from './hooks/usePWAInstall';
import { useSkytunesAudio } from './hooks/useSkytunesAudio';
import {
  getDriveAccessToken,
  listAudioFilesInDriveFolder,
  signInWithGoogleDrive,
} from './services/driveAuth';
import { openGooglePicker } from './services/googlePicker';
import {
  buildArtworkImageUrl,
  parseMp3Id3Tags,
} from './utils/artworkEngine';
import type {
  AppTab,
  AudioOutputRoute,
  BatchDownloadRequest,
  DriveFolderSource,
  EqPreset,
  LibrarySortMode,
  ListeningStats,
  Playlist,
  PlayHistoryEntry,
  SkytunesSettings,
  StreamCacheStats,
  Track,
  TrackAudioSpecs,
} from './types/skytunes';
import {
  computeAudioFxDspParams,
  computePulseDurationMs,
  DEFAULT_EQ_PRESETS,
  DEFAULT_SETTINGS,
  getContrastTextHex,
  hexToRgbTriplet,
  resolveEffectiveOutputTarget,
  switchOutputProfileInSettings,
} from './utils/audioMath';
import {
  cleanTrackMetadata,
  extractDriveFolderId,
  guessAudioMimeType,
  isAudioFileName,
} from './utils/driveParser';
import {
  hydrateTracksFromMetadataCache,
  loadMetadataCache,
  scheduleSaveMetadataCache,
  type CachedTrackMetadata,
} from './utils/libraryCache';
import {
  createEmptyStats,
  pushRecentSearchQuery,
} from './utils/libraryInsights';
import {
  loadJsonStorage,
  saveJsonStorage,
} from './utils/persistentStorage';
import {
  filterOutBuiltinSamples,
  mergeTrackIdsIntoPlaylist,
  normalizeSavedViewState,
  type SavedViewState,
} from './utils/playlistUtils';

import {
  applyTrackOverridesToList,
  getCachedTrackLyrics,
  saveCachedTrackLyrics,
  upsertTrackOverride,
  type CachedLyricsEntry,
  type TrackLyricsOverride,
} from './utils/lyricsParser';
import {
  clearStreamCache,
  getStreamCacheStats,
  STREAM_CACHE_UPDATED_EVENT,
  syncNativeStreamCacheConfig,
  trimStreamCacheToLimit,
} from './utils/streamCache';

const STORAGE_KEYS = {
  folders: 'skytunes.folders.v1',
  tracks: 'skytunes.tracks.v1',
  playlists: 'skytunes.playlists.v1',
  settings: 'skytunes.settings.v1',
  viewState: 'skytunes.viewState.v1',
  favorites: 'skytunes.favorites.v1',
  history: 'skytunes.history.v1',
  stats: 'skytunes.stats.v1',
  lyricsOverrides: 'skytunes.lyricsOverrides.v1',
  lyricsCache: 'skytunes.lyricsCache.v1',
};

export default function App() {
  const isOnline = useOnlineStatus();

  const [initialLibrary] = useState(() => {
    const rawFolders = loadJsonStorage<DriveFolderSource[]>(STORAGE_KEYS.folders, []);
    const rawTracks = loadJsonStorage<Track[]>(STORAGE_KEYS.tracks, []);
    const rawPlaylists = loadJsonStorage<Playlist[]>(STORAGE_KEYS.playlists, []);
    const savedOverrides = loadJsonStorage<Record<string, TrackLyricsOverride>>(
      STORAGE_KEYS.lyricsOverrides,
      {}
    );
    const metaCache = loadMetadataCache();
    const cleaned = filterOutBuiltinSamples(rawFolders, rawTracks, rawPlaylists);
    const hydratedTracks = hydrateTracksFromMetadataCache(
      applyTrackOverridesToList(cleaned.tracks, savedOverrides),
      metaCache
    );
    const overriddenTracks = hydratedTracks.map((t) => {
      const needsUpgrade =
        !t.artworkUrl ||
        t.artworkUrl.startsWith('/src/assets/images/') ||
        t.artworkUrl.startsWith('/pwa-');
      if (!needsUpgrade) return t;
      return {
        ...t,
        artworkUrl: buildArtworkImageUrl({
          trackId: t.id,
          title: t.title,
          artist: t.artist,
          album: t.album,
          fileName: t.fileName,
          streamUrl: t.streamUrl,
        }),
      };
    });
    const rawView = loadJsonStorage<Partial<SavedViewState>>(STORAGE_KEYS.viewState, {});
    const normalizedView = normalizeSavedViewState(
      rawView,
      cleaned.folders,
      cleaned.playlists
    );
    return {
      ...cleaned,
      tracks: overriddenTracks,
      lyricsOverrides: savedOverrides,
      metaCache,
      viewState: normalizedView,
    };
  });

  const metaCacheRef = useRef<Map<string, CachedTrackMetadata>>(initialLibrary.metaCache);

  const [settings, setSettings] = useState<SkytunesSettings>(() => {
    const rawSaved = loadJsonStorage<Partial<SkytunesSettings>>(STORAGE_KEYS.settings, {});
    const {
      dolbyMode: _legacyMode,
      dolbyProfile: _legacyProfile,
      dolbyOutputTarget: _legacyOut,
      dolbySpatialStrength: _legacySpat,
      dolbyBassEnhancer: _legacyBass,
      dolbyDialogueEnhancer: _legacyDiag,
      dolbyHiResBtUpscale: _legacyUpscale,
      dolbyVolumeLeveler: _legacyLeveler,
      ...rest
    } = rawSaved as Partial<SkytunesSettings> & Record<string, unknown>;
    void _legacyMode;
    void _legacyProfile;
    void _legacyOut;
    void _legacySpat;
    void _legacyBass;
    void _legacyDiag;
    void _legacyUpscale;
    void _legacyLeveler;
    return {
      ...DEFAULT_SETTINGS,
      ...rest,
      perOutputProfiles: {
        ...DEFAULT_SETTINGS.perOutputProfiles,
        ...(rest.perOutputProfiles || {}),
      },
    };
  });

  const [folders, setFolders] = useState<DriveFolderSource[]>(initialLibrary.folders);
  const [tracks, setTracks] = useState<Track[]>(initialLibrary.tracks);
  const [playlists, setPlaylists] = useState<Playlist[]>(initialLibrary.playlists);
  const [viewState, setViewState] = useState<SavedViewState>(initialLibrary.viewState);
  const [favoriteTrackIds, setFavoriteTrackIds] = useState<string[]>(() =>
    loadJsonStorage<string[]>(STORAGE_KEYS.favorites, [])
  );
  const [history, setHistory] = useState<PlayHistoryEntry[]>(() =>
    loadJsonStorage<PlayHistoryEntry[]>(STORAGE_KEYS.history, [])
  );
  const [stats, setStats] = useState<ListeningStats>(() => ({
    ...createEmptyStats(),
    ...loadJsonStorage<Partial<ListeningStats>>(STORAGE_KEYS.stats, {}),
  }));
  const [lyricsOverrides, setLyricsOverrides] = useState<Record<string, TrackLyricsOverride>>(
    initialLibrary.lyricsOverrides
  );
  const [lyricsCache, setLyricsCache] = useState<Record<string, CachedLyricsEntry>>(() =>
    loadJsonStorage<Record<string, CachedLyricsEntry>>(STORAGE_KEYS.lyricsCache, {})
  );
  const lyricsOverridesRef = useRef(lyricsOverrides);
  lyricsOverridesRef.current = lyricsOverrides;

  const [queueModalOpen, setQueueModalOpen] = useState(false);
  const [lyricsModalOpen, setLyricsModalOpen] = useState(false);
  const [sleepModalOpen, setSleepModalOpen] = useState(false);
  const [castModalOpen, setCastModalOpen] = useState(false);
  const [carModeOpen, setCarModeOpen] = useState(false);
  const [nowPlayingOpen, setNowPlayingOpen] = useState(false);
  const [activeCollection, setActiveCollection] =
    useState<CollectionDetailDescriptor | null>(null);
  const [streamCacheStats, setStreamCacheStats] = useState<StreamCacheStats>(() =>
    getStreamCacheStats()
  );
  const [batchDownloadRequest, setBatchDownloadRequest] =
    useState<BatchDownloadRequest | null>(null);

  const activeTab = viewState.activeTab;
  const favoriteSet = useMemo(() => new Set(favoriteTrackIds), [favoriteTrackIds]);

  const [isAddingFolder, setIsAddingFolder] = useState(false);
  const [isPickingDrive, setIsPickingDrive] = useState(false);
  const [refreshingFolderId, setRefreshingFolderId] = useState<string | null>(null);
  const [folderError, setFolderError] = useState<string | null>(null);

  const initialTrackAndQueue = useMemo(() => {
    const byId = new Map(initialLibrary.tracks.map((t) => [t.id, t]));
    const restoredQueue = initialLibrary.viewState.lastQueueTrackIds
      .map((id) => byId.get(id))
      .filter((t): t is Track => Boolean(t));
    const restoredTrack = initialLibrary.viewState.lastTrackId
      ? byId.get(initialLibrary.viewState.lastTrackId) || null
      : null;
    return { restoredTrack, restoredQueue };
  }, [initialLibrary]);

  const handleToggleFavorite = useCallback((trackId: string) => {
    setFavoriteTrackIds((prev) =>
      prev.includes(trackId) ? prev.filter((id) => id !== trackId) : [trackId, ...prev]
    );
  }, []);

  const handleTrackStarted = useCallback((track: Track) => {
    const nowIso = new Date().toISOString();
    const entry: PlayHistoryEntry = {
      id: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      trackId: track.id,
      title: track.title,
      artist: track.artist,
      album: track.album || '',
      folderName: track.folderName || '',
      artworkUrl: track.artworkUrl || '',
      playedAt: nowIso,
    };
    setHistory((prev) => [entry, ...prev].slice(0, 120));
    setStats((prev) => ({
      ...prev,
      trackPlayCounts: {
        ...prev.trackPlayCounts,
        [track.id]: (prev.trackPlayCounts[track.id] || 0) + 1,
      },
    }));
  }, []);

  const handleListeningTick = useCallback((track: Track, deltaSec: number) => {
    if (!Number.isFinite(deltaSec) || deltaSec <= 0) return;
    const dayKey = new Date().toISOString().slice(0, 10);
    setStats((prev) => ({
      ...prev,
      totalListeningSec: prev.totalListeningSec + deltaSec,
      trackListeningSec: {
        ...prev.trackListeningSec,
        [track.id]: (prev.trackListeningSec[track.id] || 0) + deltaSec,
      },
      artistListeningSec: {
        ...prev.artistListeningSec,
        [track.artist || 'Unknown Artist']:
          (prev.artistListeningSec[track.artist || 'Unknown Artist'] || 0) + deltaSec,
      },
      dailyListeningSec: {
        ...prev.dailyListeningSec,
        [dayKey]: (prev.dailyListeningSec[dayKey] || 0) + deltaSec,
      },
    }));
  }, []);

  const handleTrackAudioSpecsDiscovered = useCallback(
    (trackId: string, specs: TrackAudioSpecs, durationSec?: number) => {
      const existing = metaCacheRef.current.get(trackId);
      metaCacheRef.current.set(trackId, {
        ...existing,
        id: trackId,
        audioSpecs: specs,
        durationSec:
          typeof durationSec === 'number' && durationSec > 0
            ? durationSec
            : existing?.durationSec,
        updatedAtMs: Date.now(),
      });
      scheduleSaveMetadataCache(metaCacheRef.current);

      setTracks((prev) => {
        let changed = false;
        const next = prev.map((t) => {
          if (t.id !== trackId) return t;
          const nextDur =
            (!t.durationSec || t.durationSec <= 0) && durationSec && durationSec > 0
              ? durationSec
              : t.durationSec;
          const sameSpecs =
            t.audioSpecs?.codec === specs.codec &&
            t.audioSpecs?.bitrateKbps === specs.bitrateKbps &&
            t.audioSpecs?.sampleRateHz === specs.sampleRateHz &&
            t.audioSpecs?.channels === specs.channels;
          if (sameSpecs && nextDur === t.durationSec) return t;
          changed = true;
          return { ...t, audioSpecs: specs, durationSec: nextDur };
        });
        return changed ? next : prev;
      });
    },
    []
  );

  const handleTrackArtworkDiscovered = useCallback(
    (
      trackId: string,
      patch: { title?: string; artist?: string; album?: string; artworkUrl?: string }
    ) => {
      const existing = metaCacheRef.current.get(trackId);
      if (patch.artworkUrl) {
        metaCacheRef.current.set(trackId, {
          ...existing,
          id: trackId,
          artworkUrl: patch.artworkUrl,
          updatedAtMs: Date.now(),
        });
        scheduleSaveMetadataCache(metaCacheRef.current);
      }

      setTracks((prev) => {
        let changed = false;
        const next = prev.map((t) => {
          if (t.id !== trackId) return t;
          const nextArt = patch.artworkUrl || t.artworkUrl;
          const nextTitle =
            patch.title && patch.title !== 'Skytunes Audio Deck' ? patch.title : t.title;
          const nextArtist =
            patch.artist &&
            patch.artist !== 'Unknown Artist' &&
            patch.artist !== 'Public Drive Relay'
              ? patch.artist
              : t.artist;
          const nextAlbum =
            patch.album && patch.album !== 'Skytunes' ? patch.album : t.album;
          if (
            nextArt === t.artworkUrl &&
            nextTitle === t.title &&
            nextArtist === t.artist &&
            nextAlbum === t.album
          ) {
            return t;
          }
          changed = true;
          return {
            ...t,
            artworkUrl: nextArt,
            title: nextTitle,
            artist: nextArtist,
            album: nextAlbum,
          };
        });
        return changed ? next : prev;
      });
    },
    []
  );

  const audio = useSkytunesAudio({
    eqEnabled: settings.eqEnabled,
    eqGains: settings.eqGains,
    eqPreampDb: settings.eqPreampDb,
    stereoBalance: settings.stereoBalance,
    playbackRate: settings.playbackRate,
    crossfadeSeconds: settings.crossfadeSeconds,
    lowPowerBackground: settings.lowPowerBackground,
    volumeNormalization: settings.volumeNormalization,
    bassBoostStrength: settings.bassBoostStrength,
    virtualizerStrength: settings.virtualizerStrength,
    spatializerEnabled: settings.spatializerEnabled,
    headTrackingEnabled: settings.headTrackingEnabled,
    audioOutputTarget: settings.audioOutputTarget,
    streamCacheEnabled: settings.streamCacheEnabled,
    streamCacheLimitMb: settings.streamCacheLimitMb,
    allTracks: tracks,
    initialTrack: initialTrackAndQueue.restoredTrack,
    initialQueue: initialTrackAndQueue.restoredQueue,
    initialPositionSec: initialLibrary.viewState.lastPositionSec,
    onTrackStarted: handleTrackStarted,
    onListeningTick: handleListeningTick,
    onFavoriteToggle: (t) => handleToggleFavorite(t.id),
    onTrackAudioSpecsDiscovered: handleTrackAudioSpecsDiscovered,
    onTrackArtworkDiscovered: handleTrackArtworkDiscovered,
  });

  const effectiveOutputRoute: AudioOutputRoute = useMemo(
    () => resolveEffectiveOutputTarget(settings.audioOutputTarget, audio.detectedOutput.type),
    [settings.audioOutputTarget, audio.detectedOutput.type]
  );

  const prevOutputRouteRef = useRef<AudioOutputRoute>(effectiveOutputRoute);
  useEffect(() => {
    const prevRoute = prevOutputRouteRef.current;
    if (prevRoute === effectiveOutputRoute) return;
    prevOutputRouteRef.current = effectiveOutputRoute;
    setSettings((prev) => {
      if (!prev.perOutputMemoryEnabled) return prev;
      return switchOutputProfileInSettings(prev, prevRoute, effectiveOutputRoute);
    });
  }, [effectiveOutputRoute]);

  const audioFxSummary = useMemo(
    () => computeAudioFxDspParams(settings, audio.detectedOutput.type).summaryLabel,
    [settings, audio.detectedOutput.type]
  );

  useEffect(() => {
    const refreshCache = () => {
      setStreamCacheStats(getStreamCacheStats());
    };
    const onCacheEvent = (ev: Event) => {
      const custom = ev as CustomEvent<StreamCacheStats>;
      if (custom?.detail && typeof custom.detail.totalBytes === 'number') {
        setStreamCacheStats(custom.detail);
      } else {
        refreshCache();
      }
    };
    window.addEventListener(STREAM_CACHE_UPDATED_EVENT, onCacheEvent);
    window.addEventListener('focus', refreshCache);
    refreshCache();
    return () => {
      window.removeEventListener(STREAM_CACHE_UPDATED_EVENT, onCacheEvent);
      window.removeEventListener('focus', refreshCache);
    };
  }, []);

  useEffect(() => {
    syncNativeStreamCacheConfig(settings.streamCacheEnabled, settings.streamCacheLimitMb);
    void trimStreamCacheToLimit(settings.streamCacheLimitMb).then((nextStats) => {
      setStreamCacheStats(nextStats);
    });
  }, [settings.streamCacheEnabled, settings.streamCacheLimitMb]);

  const handleClearStreamCache = useCallback(async () => {
    const cleared = await clearStreamCache();
    setStreamCacheStats(cleared);
  }, []);

  const viewStateRef = useRef(viewState);
  viewStateRef.current = viewState;
  const currentTimeRef = useRef(audio.currentTime);
  currentTimeRef.current = audio.currentTime;

  // Main layout heartbeat / watchdog: periodically pings the audio element and
  // re-initiates playback if the stream becomes silent or background-throttled.
  const runAudioWatchdog = useCallback(() => {
    return audio.pingAudioWatchdog();
  }, [audio.pingAudioWatchdog]);

  useEffect(() => {
    window.__skytunesWatchdogPing = runAudioWatchdog;
    const intervalId = window.setInterval(() => {
      runAudioWatchdog();
    }, 3500);

    const handleWakePing = () => {
      runAudioWatchdog();
    };

    document.addEventListener('visibilitychange', handleWakePing);
    window.addEventListener('focus', handleWakePing);
    window.addEventListener('pageshow', handleWakePing);
    window.addEventListener('online', handleWakePing);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleWakePing);
      window.removeEventListener('focus', handleWakePing);
      window.removeEventListener('pageshow', handleWakePing);
      window.removeEventListener('online', handleWakePing);
      if (window.__skytunesWatchdogPing === runAudioWatchdog) {
        delete window.__skytunesWatchdogPing;
      }
    };
  }, [runAudioWatchdog]);

  // Persist all user metadata, mounted folders, tracks, playlists, and browsing spot
  useEffect(() => {
    saveJsonStorage(STORAGE_KEYS.settings, settings);
  }, [settings]);

  useEffect(() => {
    saveJsonStorage(STORAGE_KEYS.folders, folders);
  }, [folders]);

  useEffect(() => {
    saveJsonStorage(STORAGE_KEYS.tracks, tracks);
  }, [tracks]);

  useEffect(() => {
    saveJsonStorage(STORAGE_KEYS.playlists, playlists);
  }, [playlists]);

  useEffect(() => {
    saveJsonStorage(STORAGE_KEYS.viewState, viewState);
  }, [viewState]);

  useEffect(() => {
    saveJsonStorage(STORAGE_KEYS.favorites, favoriteTrackIds);
  }, [favoriteTrackIds]);

  useEffect(() => {
    saveJsonStorage(STORAGE_KEYS.history, history);
  }, [history]);

  useEffect(() => {
    saveJsonStorage(STORAGE_KEYS.stats, stats);
  }, [stats]);

  useEffect(() => {
    saveJsonStorage(STORAGE_KEYS.lyricsOverrides, lyricsOverrides);
  }, [lyricsOverrides]);

  useEffect(() => {
    saveJsonStorage(STORAGE_KEYS.lyricsCache, lyricsCache);
  }, [lyricsCache]);

  const isCurrentFavorite = Boolean(
    audio.currentTrack && favoriteTrackIds.includes(audio.currentTrack.id)
  );

  // Sync favorite status to native Android MediaSession & Widget
  useEffect(() => {
    window.SkytunesAndroidBridge?.updateWidgetFavorites?.(isCurrentFavorite);
  }, [isCurrentFavorite, audio.currentTrack?.id]);

  // Keep last played track & queue synced to viewState so returning after Android activity kill restores deck
  useEffect(() => {
    const trackId = audio.currentTrack?.id || null;
    const queueIds = audio.queue.map((t) => t.id);
    setViewState((prev) => {
      const sameTrack = prev.lastTrackId === trackId;
      const sameQueue =
        prev.lastQueueTrackIds.length === queueIds.length &&
        prev.lastQueueTrackIds.every((id, i) => id === queueIds[i]);
      if (sameTrack && sameQueue) return prev;
      return {
        ...prev,
        lastTrackId: trackId,
        lastQueueTrackIds: queueIds,
      };
    });
  }, [audio.currentTrack?.id, audio.queue]);

  // Persist Resume Where You Left Off timestamp (throttled + on pause/hide)
  const lastSavedPosTimeRef = useRef<number>(0);
  useEffect(() => {
    const now = Date.now();
    const rounded = Math.max(0, Math.floor(audio.currentTime || 0));
    const shouldSave =
      !audio.isPlaying || now - lastSavedPosTimeRef.current >= 2500;
    if (!shouldSave) return;
    lastSavedPosTimeRef.current = now;
    setViewState((prev) =>
      Math.abs(prev.lastPositionSec - rounded) < 1
        ? prev
        : { ...prev, lastPositionSec: rounded }
    );
  }, [audio.currentTime, audio.isPlaying]);

  useEffect(() => {
    const flushPosition = () => {
      const rounded = Math.max(0, Math.floor(currentTimeRef.current || 0));
      const next: SavedViewState = {
        ...viewStateRef.current,
        lastPositionSec: rounded,
      };
      saveJsonStorage(STORAGE_KEYS.viewState, next);
    };
    const onVis = () => {
      if (document.visibilityState === 'hidden') flushPosition();
    };
    window.addEventListener('pagehide', flushPosition);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('pagehide', flushPosition);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  // Restore saved scroll spot on initial mount (returning from other apps or relaunching)
  const didInitialScrollRestoreRef = useRef(false);
  useEffect(() => {
    if (didInitialScrollRestoreRef.current) return;
    didInitialScrollRestoreRef.current = true;
    const targetY =
      viewStateRef.current.activeTab === 'library'
        ? viewStateRef.current.libraryScrollY
        : viewStateRef.current.activeTab === 'playlists'
          ? viewStateRef.current.playlistsScrollY
          : 0;
    if (targetY > 0) {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          window.scrollTo({ top: targetY, behavior: 'auto' });
        });
      });
    }
  }, []);

  // Continuously track scroll spot per tab & flush immediately before leaving/switching apps
  useEffect(() => {
    let scrollTimer: number | null = null;

    const captureCurrentScroll = () => {
      const y = Math.max(0, Math.round(window.scrollY || 0));
      const tab = viewStateRef.current.activeTab;
      if (tab !== 'library' && tab !== 'playlists') return;

      setViewState((prev) => {
        if (tab === 'library' && prev.libraryScrollY === y) return prev;
        if (tab === 'playlists' && prev.playlistsScrollY === y) return prev;
        const next: SavedViewState =
          tab === 'library'
            ? { ...prev, libraryScrollY: y }
            : { ...prev, playlistsScrollY: y };
        saveJsonStorage(STORAGE_KEYS.viewState, next);
        return next;
      });
    };

    const handleScroll = () => {
      if (scrollTimer !== null) window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(captureCurrentScroll, 120);
    };

    const handleVisibilityOrHide = () => {
      if (document.visibilityState === 'hidden') {
        captureCurrentScroll();
      } else if (document.visibilityState === 'visible') {
        const tab = viewStateRef.current.activeTab;
        const savedY =
          tab === 'library'
            ? viewStateRef.current.libraryScrollY
            : tab === 'playlists'
              ? viewStateRef.current.playlistsScrollY
              : 0;
        if (savedY > 20 && (window.scrollY || 0) === 0) {
          window.requestAnimationFrame(() => {
            window.scrollTo({ top: savedY, behavior: 'auto' });
          });
        }
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('pagehide', captureCurrentScroll);
    document.addEventListener('visibilitychange', handleVisibilityOrHide);
    return () => {
      if (scrollTimer !== null) window.clearTimeout(scrollTimer);
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('pagehide', captureCurrentScroll);
      document.removeEventListener('visibilitychange', handleVisibilityOrHide);
    };
  }, []);

  const switchTab = useCallback((nextTab: AppTab) => {
    const currentY = Math.max(0, Math.round(window.scrollY || 0));
    const currentTab = viewStateRef.current.activeTab;
    const nextScrollY =
      nextTab === 'library'
        ? viewStateRef.current.libraryScrollY
        : nextTab === 'playlists'
          ? viewStateRef.current.playlistsScrollY
          : 0;

    setActiveCollection(null);
    setViewState((prev) => {
      const withSavedScroll: SavedViewState =
        currentTab === 'library'
          ? { ...prev, libraryScrollY: currentY, activeTab: nextTab }
          : currentTab === 'playlists'
            ? { ...prev, playlistsScrollY: currentY, activeTab: nextTab }
            : { ...prev, activeTab: nextTab };
      return withSavedScroll;
    });

    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        window.scrollTo({ top: nextScrollY, behavior: 'auto' });
      });
    });
  }, []);

  const handleChangeLibraryFolder = useCallback((folderId: string) => {
    setViewState((prev) => ({
      ...prev,
      libraryFolderId: folderId,
      libraryScrollY: prev.libraryFolderId === folderId ? prev.libraryScrollY : 0,
    }));
  }, []);

  const handleChangeLibrarySearch = useCallback((query: string) => {
    setViewState((prev) => ({
      ...prev,
      librarySearchQuery: query,
    }));
  }, []);

  const handleCommitSearch = useCallback((query: string) => {
    setViewState((prev) => ({
      ...prev,
      recentSearches: pushRecentSearchQuery(prev.recentSearches, query),
    }));
  }, []);

  const handleClearRecentSearches = useCallback(() => {
    setViewState((prev) => ({
      ...prev,
      recentSearches: [],
    }));
  }, []);

  const handleChangeSortMode = useCallback((mode: LibrarySortMode) => {
    setViewState((prev) => ({
      ...prev,
      librarySortMode: mode,
    }));
  }, []);

  const handleSelectPlaylistId = useCallback((playlistId: string) => {
    setViewState((prev) => ({
      ...prev,
      selectedPlaylistId: playlistId,
      playlistsScrollY: prev.selectedPlaylistId === playlistId ? prev.playlistsScrollY : 0,
    }));
  }, []);

  // Signal native Android activity that first interactive UI frame has painted so splash overlay fades cleanly with zero white flash
  useEffect(() => {
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        window.SkytunesAndroidBridge?.onFirstFrameReady?.();
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, []);

  // Apply Dark / Light / System Auto theme cleanly via .dark class on <html> and sync Android window chrome
  // Firestick 4K Plus 10-foot cinema mode always runs in high-contrast dark obsidian mode
  useEffect(() => {
    const root = document.documentElement;
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');

    const applyTheme = () => {
      const shouldBeDark =
        settings.firestickMode ||
        settings.themeMode === 'dark' ||
        (settings.themeMode === 'auto' && mediaQuery.matches);
      const bgHex = shouldBeDark ? '#090B10' : '#F5F7FA';
      root.classList.toggle('dark', shouldBeDark);
      root.style.backgroundColor = bgHex;
      root.style.colorScheme = shouldBeDark ? 'dark' : 'light';
      if (document.body) {
        document.body.style.backgroundColor = bgHex;
      }
      const themeMeta = document.querySelector('meta[name="theme-color"]');
      if (themeMeta) {
        themeMeta.setAttribute('content', bgHex);
      }
      window.SkytunesAndroidBridge?.syncThemeChrome?.(bgHex, shouldBeDark);
    };

    applyTheme();
    if (settings.themeMode === 'auto' && !settings.firestickMode) {
      mediaQuery.addEventListener('change', applyTheme);
      return () => mediaQuery.removeEventListener('change', applyTheme);
    }
  }, [settings.themeMode, settings.firestickMode]);

  // Apply dynamic neon color, animation pulse speed, and Firestick TV mode CSS variables
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.uiMode = settings.firestickMode ? 'firestick' : 'standard';
    root.style.setProperty('--neon-hex', settings.neonColorHex);
    root.style.setProperty('--neon-rgb', hexToRgbTriplet(settings.neonColorHex));
    root.style.setProperty('--neon-on-bg', getContrastTextHex(settings.neonColorHex));
    const pulseMs = computePulseDurationMs(settings.pulseSpeed);
    if (pulseMs === 0 || settings.firestickMode) {
      root.style.setProperty('--pulse-duration', '3s');
      root.style.setProperty('--pulse-play-state', 'paused');
    } else {
      root.style.setProperty('--pulse-duration', `${pulseMs}ms`);
      root.style.setProperty('--pulse-play-state', 'running');
    }
  }, [settings.neonColorHex, settings.pulseSpeed, settings.firestickMode]);

  const handleUpdateSettings = useCallback((patch: Partial<SkytunesSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleApplyEqPreset = useCallback((preset: EqPreset) => {
    setSettings((prev) => ({
      ...prev,
      activeEqPresetId: preset.id,
      eqGains: [...preset.gains],
      eqEnabled: true,
    }));
  }, []);

  const handleApplyEqPresetById = useCallback(
    (presetId: string) => {
      const preset = [...DEFAULT_EQ_PRESETS, ...settings.customEqPresets].find(
        (p) => p.id === presetId
      );
      if (preset) {
        handleApplyEqPreset(preset);
      }
    },
    [handleApplyEqPreset, settings.customEqPresets]
  );

  const handleSaveCustomEqPreset = useCallback((name: string) => {
    setSettings((prev) => {
      const id = `custom-${Date.now()}`;
      const nextPreset: EqPreset = {
        id,
        name,
        gains: [...prev.eqGains],
        isCustom: true,
      };
      return {
        ...prev,
        activeEqPresetId: id,
        customEqPresets: [...prev.customEqPresets, nextPreset],
      };
    });
  }, []);

  const handleDeleteCustomEqPreset = useCallback((id: string) => {
    setSettings((prev) => ({
      ...prev,
      customEqPresets: prev.customEqPresets.filter((p) => p.id !== id),
      activeEqPresetId:
        prev.activeEqPresetId === id ? 'custom-unsaved' : prev.activeEqPresetId,
    }));
  }, []);

  const handleResetSettings = useCallback(() => {
    setSettings(DEFAULT_SETTINGS);
  }, []);

  const handleAddPublicFolder = useCallback(
    async (folderUrlOrId: string, customName?: string): Promise<boolean> => {
      const folderId = extractDriveFolderId(folderUrlOrId);
      if (!folderId) {
        setFolderError('Enter a valid public Google Drive folder link or Folder ID.');
        return false;
      }

      setFolderError(null);
      setIsAddingFolder(true);
      try {
        const res = await fetch('/api/drive/public-folder', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ folderUrlOrId, customName }),
        });
        const data = await res.json();
        if (!res.ok) {
          setFolderError(data.error || 'Could not load public Google Drive folder.');
          return false;
        }

        const stamp = new Date().toISOString();
        const fetchedTracks: Track[] = (data.tracks || []).map(
          (t: Omit<Track, 'artworkUrl'> & { artworkUrl?: string }) => ({
            ...t,
            artworkUrl:
              t.artworkUrl ||
              buildArtworkImageUrl({
                trackId: t.id,
                title: t.title,
                artist: t.artist,
                album: t.album,
                fileName: t.fileName,
                streamUrl: t.streamUrl,
              }),
            addedAt: t.addedAt || stamp,
          })
        );

        if (fetchedTracks.length === 0) {
          setFolderError(
            'Folder is reachable, but no MP3 or supported audio files were found inside.'
          );
          return false;
        }

        const resolvedFolderUrl = folderUrlOrId.trim().startsWith('http')
          ? folderUrlOrId.trim()
          : `https://drive.google.com/drive/folders/${data.folderId}`;
        const newFolder: DriveFolderSource = {
          id: data.folderId,
          name: data.folderName,
          url: resolvedFolderUrl,
          addedAt: stamp,
          lastSyncedAt: stamp,
          trackCount: fetchedTracks.length,
        };

        setFolders((prev) => {
          const rest = prev.filter((f) => f.id !== newFolder.id);
          return [...rest, newFolder];
        });
        const overriddenFetched = hydrateTracksFromMetadataCache(
          applyTrackOverridesToList(fetchedTracks, lyricsOverridesRef.current),
          metaCacheRef.current
        );
        for (const item of overriddenFetched) {
          if (item.durationSec > 0 || item.artworkUrl) {
            const prevEntry = metaCacheRef.current.get(item.id);
            metaCacheRef.current.set(item.id, {
              ...prevEntry,
              id: item.id,
              durationSec: item.durationSec > 0 ? item.durationSec : prevEntry?.durationSec,
              artworkUrl: item.artworkUrl || prevEntry?.artworkUrl,
              audioSpecs: item.audioSpecs || prevEntry?.audioSpecs,
              updatedAtMs: Date.now(),
            });
          }
        }
        scheduleSaveMetadataCache(metaCacheRef.current);
        setTracks((prev) => {
          const rest = prev.filter((t) => t.folderId !== newFolder.id);
          return [...rest, ...overriddenFetched];
        });
        return true;
      } catch {
        setFolderError('Network error while scanning Google Drive folder.');
        return false;
      } finally {
        setIsAddingFolder(false);
      }
    },
    []
  );

  const handleMountAndroidFolder = useCallback(async (treeUri: string): Promise<boolean> => {
    const trimmed = treeUri.trim();
    if (!trimmed) return false;
    setFolderError(null);
    setIsAddingFolder(true);
    try {
      const res = await fetch(
        `/api/local-folder/scan?treeUri=${encodeURIComponent(trimmed)}`,
        { cache: 'no-store' }
      );
      const data = await res.json();
      if (!res.ok) {
        setFolderError(data.error || 'Could not scan the selected device or cloud folder.');
        return false;
      }

      const stamp = new Date().toISOString();
      const fetchedTracks: Track[] = (data.tracks || []).map(
        (t: Omit<Track, 'artworkUrl'> & { artworkUrl?: string }) => ({
          ...t,
          artworkUrl:
            t.artworkUrl ||
            buildArtworkImageUrl({
              trackId: t.id,
              title: t.title,
              artist: t.artist,
              album: t.album,
              fileName: t.fileName,
              streamUrl: t.streamUrl,
            }),
          addedAt: t.addedAt || stamp,
        })
      );

      if (fetchedTracks.length === 0) {
        setFolderError(
          'No supported audio files (MP3, M4A, FLAC, WAV, OGG, OPUS) were found in that folder.'
        );
        return false;
      }

      const newFolder: DriveFolderSource = {
        id: data.folderId,
        name: data.folderName || 'Device / Cloud Folder',
        url: trimmed,
        localTreeUri: trimmed,
        addedAt: stamp,
        lastSyncedAt: stamp,
        trackCount: fetchedTracks.length,
      };

      setFolders((prev) => [...prev.filter((f) => f.id !== newFolder.id), newFolder]);
      const hydrated = hydrateTracksFromMetadataCache(
        applyTrackOverridesToList(fetchedTracks, lyricsOverridesRef.current),
        metaCacheRef.current
      );
      setTracks((prev) => [
        ...prev.filter((t) => t.folderId !== newFolder.id),
        ...hydrated,
      ]);
      return true;
    } catch {
      setFolderError('Unable to scan the selected device or cloud folder.');
      return false;
    } finally {
      setIsAddingFolder(false);
      setIsPickingDrive(false);
    }
  }, []);

  useEffect(() => {
    window.__skytunesLocalFolderPicked = (treeUri: string) => {
      if (!treeUri) {
        setIsPickingDrive(false);
        return;
      }
      void handleMountAndroidFolder(treeUri);
    };
    return () => {
      delete window.__skytunesLocalFolderPicked;
    };
  }, [handleMountAndroidFolder]);

  const handlePickWebLocalFolder = useCallback(
    async (files: FileList | null): Promise<boolean> => {
      if (!files || files.length === 0) return false;
      setFolderError(null);
      setIsAddingFolder(true);
      try {
        const audioFiles = Array.from(files).filter(
          (file) => file.type.startsWith('audio/') || isAudioFileName(file.name)
        );
        if (audioFiles.length === 0) {
          setFolderError(
            'No supported audio files (MP3, M4A, FLAC, WAV, OGG, OPUS) were found in that folder.'
          );
          return false;
        }

        const relPath = (audioFiles[0] as File & { webkitRelativePath?: string }).webkitRelativePath || '';
        const folderName = relPath.includes('/')
          ? relPath.split('/')[0] || 'Local Folder'
          : 'Local Music Folder';
        const folderId = `web-local-${Date.now()}`;
        const stamp = new Date().toISOString();

        const mappedTracks: Track[] = await Promise.all(
          audioFiles.map(async (file, idx) => {
            const trackId = `${folderId}-${idx}-${file.name}`;
            const objUrl = URL.createObjectURL(file);
            let parsedTitle = '';
            let parsedArtist = '';
            let parsedAlbum = folderName;
            let embeddedArtUrl = '';
            try {
              const headBuf = new Uint8Array(
                await file.slice(0, Math.min(262144, file.size)).arrayBuffer()
              );
              let tagBytes = headBuf;
              if (file.size > 128 && headBuf.length < file.size) {
                const tailBuf = new Uint8Array(
                  await file.slice(Math.max(0, file.size - 128), file.size).arrayBuffer()
                );
                const merged = new Uint8Array(headBuf.length + tailBuf.length);
                merged.set(headBuf, 0);
                merged.set(tailBuf, headBuf.length);
                tagBytes = merged;
              }
              const parsed = parseMp3Id3Tags(tagBytes, file.name);
              parsedTitle = parsed.title;
              parsedArtist = parsed.artist;
              if (parsed.album) parsedAlbum = parsed.album;
              if (
                parsed.embeddedCover &&
                parsed.embeddedCover.width >= 600 &&
                parsed.embeddedCover.height >= 600
              ) {
                const rawCopy = new Uint8Array(parsed.embeddedCover.data);
                embeddedArtUrl = URL.createObjectURL(
                  new Blob([rawCopy.buffer], { type: parsed.embeddedCover.mimeType })
                );
              }
            } catch {
              // fallback to filename metadata
            }
            const fallbackMeta = cleanTrackMetadata(file.name);
            const finalTitle = parsedTitle || fallbackMeta.title;
            const finalArtist =
              parsedArtist && parsedArtist !== 'Public Drive Archive'
                ? parsedArtist
                : fallbackMeta.artist === 'Public Drive Archive'
                  ? 'Unknown Artist'
                  : fallbackMeta.artist;
            return {
              id: trackId,
              title: finalTitle,
              artist: finalArtist,
              album: parsedAlbum,
              durationSec: 0,
              fileName: file.name,
              sizeLabel:
                file.size > 0
                  ? `${(file.size / (1024 * 1024)).toFixed(1)} MB`
                  : 'Local File',
              mimeType: file.type || guessAudioMimeType(file.name),
              folderId,
              folderName,
              streamUrl: objUrl,
              downloadUrl: objUrl,
              artworkUrl:
                embeddedArtUrl ||
                buildArtworkImageUrl({
                  trackId,
                  title: finalTitle,
                  artist: finalArtist,
                  album: parsedAlbum,
                  fileName: file.name,
                }),
              sourceType: 'local-folder',
              addedAt: stamp,
            };
          })
        );

        const newFolder: DriveFolderSource = {
          id: folderId,
          name: folderName,
          url: `local://${folderName}`,
          isSessionOnly: true,
          addedAt: stamp,
          lastSyncedAt: stamp,
          trackCount: mappedTracks.length,
        };

        setFolders((prev) => [...prev, newFolder]);
        setTracks((prev) => [...prev, ...mappedTracks]);
        return true;
      } finally {
        setIsAddingFolder(false);
      }
    },
    []
  );

  const handleRefreshFolder = useCallback(async (folderId: string) => {
    setRefreshingFolderId(folderId);
    setFolderError(null);
    try {
      const existing = folders.find((f) => f.id === folderId);
      if (existing?.isSessionOnly) {
        setFolderError(
          'Browser-picked folders stay mounted for this session — re-pick the folder in Import to refresh.'
        );
        return;
      }

      const localUri = existing?.localTreeUri || (existing?.url?.startsWith('content://') ? existing.url : '');
      const res = localUri
        ? await fetch(`/api/local-folder/scan?treeUri=${encodeURIComponent(localUri)}`, {
            cache: 'no-store',
          })
        : await fetch('/api/drive/public-folder', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              folderUrlOrId: existing?.url || folderId,
              customName: existing?.name,
            }),
          });
      const data = await res.json();
      if (!res.ok) {
        setFolderError(data.error || 'Failed to refresh folder.');
        return;
      }
      const existingAddedMap = new Map(
        tracks.filter((t) => t.folderId === folderId && t.addedAt).map((t) => [t.id, t.addedAt!])
      );
      const nowStamp = new Date().toISOString();
      const fetchedTracks: Track[] = (data.tracks || []).map(
        (t: Omit<Track, 'artworkUrl'> & { artworkUrl?: string }) => ({
          ...t,
          artworkUrl:
            t.artworkUrl ||
            buildArtworkImageUrl({
              trackId: t.id,
              title: t.title,
              artist: t.artist,
              album: t.album,
              fileName: t.fileName,
              streamUrl: t.streamUrl,
            }),
          addedAt: existingAddedMap.get(t.id) || t.addedAt || nowStamp,
        })
      );
      const refreshed = hydrateTracksFromMetadataCache(
        applyTrackOverridesToList(fetchedTracks, lyricsOverridesRef.current),
        metaCacheRef.current
      );
      setTracks((prev) => [
        ...prev.filter((t) => t.folderId !== folderId),
        ...refreshed,
      ]);
      setFolders((prev) =>
        prev.map((f) =>
          f.id === folderId
            ? {
                ...f,
                trackCount: fetchedTracks.length,
                lastSyncedAt: nowStamp,
              }
            : f
        )
      );
    } catch {
      setFolderError('Failed to refresh folder.');
    } finally {
      setRefreshingFolderId(null);
    }
  }, [folders, tracks]);

  const handleRemoveFolder = useCallback((folderId: string) => {
    setFolders((prev) => prev.filter((f) => f.id !== folderId));
    setTracks((prev) => prev.filter((t) => t.folderId !== folderId));
  }, []);

  const handleRemoveTrackIds = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    const removeSet = new Set(ids);
    setTracks((prev) => prev.filter((t) => !removeSet.has(t.id)));
    setFavoriteTrackIds((prev) => prev.filter((id) => !removeSet.has(id)));
    setPlaylists((prev) =>
      prev.map((pl) => ({
        ...pl,
        trackIds: pl.trackIds.filter((id) => !removeSet.has(id)),
      }))
    );
  }, []);

  const handleClearHistory = useCallback(() => {
    setHistory([]);
  }, []);

  const handleOpenGooglePicker = useCallback(async () => {
    setFolderError(null);
    setIsPickingDrive(true);
    // On Android APK (including sideloaded devices), use Android's native SAF folder/cloud picker
    // (works with Google Drive, OneDrive, Dropbox, SD Card, Downloads with zero OAuth lock-in).
    if (window.SkytunesAndroidBridge?.pickLocalAudioFolder) {
      try {
        window.SkytunesAndroidBridge.pickLocalAudioFolder();
      } catch {
        setIsPickingDrive(false);
        setFolderError('Unable to open device/cloud folder picker.');
      }
      return;
    }

    try {
      let token = getDriveAccessToken();
      if (!token) {
        const authResult = await signInWithGoogleDrive();
        token = authResult.accessToken;
      }

      const picked = await openGooglePicker({ accessToken: token, mode: 'audio' });
      if (picked.length === 0) return;

      const pickedFolders = picked.filter(
        (item) => item.mimeType === 'application/vnd.google-apps.folder'
      );
      const pickedAudioFiles = picked.filter(
        (item) =>
          item.mimeType !== 'application/vnd.google-apps.folder' &&
          (item.mimeType.startsWith('audio/') || isAudioFileName(item.name))
      );

      const newFolders: DriveFolderSource[] = [];
      const newTracks: Track[] = [];
      const formatSizeLabel = (bytes?: number | string): string => {
        const num = typeof bytes === 'string' ? Number(bytes) : bytes;
        if (!num || !Number.isFinite(num) || num <= 0) return 'Drive Picker';
        return `${(num / (1024 * 1024)).toFixed(1)} MB`;
      };

      const nowIso = new Date().toISOString();
      for (const folderItem of pickedFolders) {
        const files = await listAudioFilesInDriveFolder(token, folderItem.id);
        const mapped: Track[] = files.map((file) => {
          const { title, artist } = cleanTrackMetadata(file.name);
          const trackId = `picker-${file.id}`;
          return {
            id: trackId,
            title,
            artist,
            album: folderItem.name,
            durationSec: 0,
            fileName: file.name,
            sizeLabel: formatSizeLabel(file.size),
            mimeType: file.mimeType || guessAudioMimeType(file.name),
            folderId: folderItem.id,
            folderName: folderItem.name,
            streamUrl: '',
            downloadUrl: `https://drive.google.com/uc?export=download&id=${encodeURIComponent(file.id)}`,
            artworkUrl: buildArtworkImageUrl({
              trackId,
              title,
              artist,
              album: folderItem.name,
              fileName: file.name,
            }),
            sourceType: 'drive-picker',
            driveFileId: file.id,
            addedAt: nowIso,
          };
        });
        if (mapped.length > 0) {
          newTracks.push(...mapped);
          newFolders.push({
            id: folderItem.id,
            name: folderItem.name,
            url: `https://drive.google.com/drive/folders/${folderItem.id}`,
            addedAt: nowIso,
            lastSyncedAt: nowIso,
            trackCount: mapped.length,
          });
        }
      }

      if (pickedAudioFiles.length > 0) {
        const selectionFolderId = 'google-picker-selection';
        const mappedFiles: Track[] = pickedAudioFiles.map((file) => {
          const { title, artist } = cleanTrackMetadata(file.name);
          const trackId = `picker-${file.id}`;
          return {
            id: trackId,
            title,
            artist,
            album: 'Google Drive Picker',
            durationSec: 0,
            fileName: file.name,
            sizeLabel: formatSizeLabel(file.sizeBytes),
            mimeType: file.mimeType || guessAudioMimeType(file.name),
            folderId: selectionFolderId,
            folderName: 'Google Drive Picker',
            streamUrl: '',
            downloadUrl: `https://drive.google.com/uc?export=download&id=${encodeURIComponent(file.id)}`,
            artworkUrl: buildArtworkImageUrl({
              trackId,
              title,
              artist,
              album: 'Google Drive Picker',
              fileName: file.name,
            }),
            sourceType: 'drive-picker',
            driveFileId: file.id,
            addedAt: nowIso,
          };
        });
        newTracks.push(...mappedFiles);
        newFolders.push({
          id: selectionFolderId,
          name: 'Google Drive Picker',
          url: 'https://drive.google.com',
          addedAt: nowIso,
          lastSyncedAt: nowIso,
          trackCount: mappedFiles.length,
        });
      }

      if (newTracks.length === 0) {
        setFolderError('No audio files were found in the selected Google Picker items.');
        return;
      }

      setFolders((prev) => {
        const next = [...prev];
        for (const nf of newFolders) {
          const idx = next.findIndex((f) => f.id === nf.id);
          if (idx >= 0) next[idx] = nf;
          else next.push(nf);
        }
        return next;
      });
      setTracks((prev) => {
        const byId = new Map(prev.map((t) => [t.id, t]));
        for (const nt of applyTrackOverridesToList(newTracks, lyricsOverridesRef.current)) {
          byId.set(nt.id, nt);
        }
        return Array.from(byId.values());
      });
    } catch (err: unknown) {
      const rawMsg =
        err instanceof Error ? err.message : 'Unable to pick files from Google Drive.';
      setFolderError(
        `${rawMsg} — Tip: Share any Drive folder as "Anyone with the link" or use Device / Cloud Folder so any user can mount it.`
      );
    } finally {
      setIsPickingDrive(false);
    }
  }, []);

  const handleDownloadTrack = useCallback(async (track: Track) => {
    if (track.sourceType !== 'drive-picker' || !track.driveFileId) return;
    try {
      let token = getDriveAccessToken();
      if (!token) {
        const authResult = await signInWithGoogleDrive();
        token = authResult.accessToken;
      }
      const res = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(track.driveFileId)}?alt=media`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!res.ok) {
        throw new Error(`Drive download failed (${res.status})`);
      }
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = blobUrl;
      anchor.download = track.fileName || `${track.title}.mp3`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
    } catch (err: unknown) {
      setFolderError(
        err instanceof Error ? err.message : 'Failed to download selected Google Drive track.'
      );
    }
  }, []);

  // Playlist Management Handlers
  const handleCreatePlaylist = useCallback((name: string, description: string): string => {
    const id = `pl-${Date.now()}`;
    const now = new Date().toISOString();
    const next: Playlist = {
      id,
      name,
      description,
      trackIds: [],
      createdAt: now,
      updatedAt: now,
    };
    setPlaylists((prev) => [next, ...prev]);
    return id;
  }, []);

  const handleRenamePlaylist = useCallback((id: string, name: string) => {
    setPlaylists((prev) =>
      prev.map((pl) =>
        pl.id === id ? { ...pl, name, updatedAt: new Date().toISOString() } : pl
      )
    );
  }, []);

  const handleDeletePlaylist = useCallback((id: string) => {
    setPlaylists((prev) => prev.filter((pl) => pl.id !== id));
  }, []);

  const handleAddTrackToPlaylist = useCallback((playlistId: string, trackId: string) => {
    setPlaylists((prev) =>
      prev.map((pl) =>
        pl.id === playlistId
          ? {
              ...pl,
              trackIds: [...pl.trackIds, trackId],
              updatedAt: new Date().toISOString(),
            }
          : pl
      )
    );
  }, []);

  const handleAddTracksToPlaylist = useCallback(
    (playlistId: string, trackIds: string[]): number => {
      if (trackIds.length === 0) return 0;
      const target = playlists.find((p) => p.id === playlistId);
      if (!target) return 0;
      const { nextTrackIds, addedCount } = mergeTrackIdsIntoPlaylist(
        target.trackIds,
        trackIds
      );
      if (addedCount === 0) return 0;
      setPlaylists((prev) =>
        prev.map((pl) =>
          pl.id === playlistId
            ? {
                ...pl,
                trackIds: nextTrackIds,
                updatedAt: new Date().toISOString(),
              }
            : pl
        )
      );
      return addedCount;
    },
    [playlists]
  );

  const handleCreatePlaylistWithTracks = useCallback(
    (name: string, description: string, trackIds: string[]): string => {
      const id = `pl-${Date.now()}`;
      const now = new Date().toISOString();
      const { nextTrackIds } = mergeTrackIdsIntoPlaylist([], trackIds);
      const next: Playlist = {
        id,
        name,
        description,
        trackIds: nextTrackIds,
        createdAt: now,
        updatedAt: now,
      };
      setPlaylists((prev) => [next, ...prev]);
      setViewState((prev) => ({
        ...prev,
        selectedPlaylistId: id,
      }));
      return id;
    },
    []
  );

  const handleRemoveTrackFromPlaylist = useCallback(
    (playlistId: string, index: number) => {
      setPlaylists((prev) =>
        prev.map((pl) => {
          if (pl.id !== playlistId) return pl;
          const nextIds = [...pl.trackIds];
          nextIds.splice(index, 1);
          return { ...pl, trackIds: nextIds, updatedAt: new Date().toISOString() };
        })
      );
    },
    []
  );

  const handleMoveTrackInPlaylist = useCallback(
    (playlistId: string, fromIndex: number, toIndex: number) => {
      setPlaylists((prev) =>
        prev.map((pl) => {
          if (pl.id !== playlistId) return pl;
          if (toIndex < 0 || toIndex >= pl.trackIds.length) return pl;
          const nextIds = [...pl.trackIds];
          const [moved] = nextIds.splice(fromIndex, 1);
          nextIds.splice(toIndex, 0, moved);
          return { ...pl, trackIds: nextIds, updatedAt: new Date().toISOString() };
        })
      );
    },
    []
  );

  const historyDatesByTrack = useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const h of history) {
      if (!map[h.trackId]) map[h.trackId] = [];
      map[h.trackId].push(h.playedAt);
    }
    return map;
  }, [history]);

  const handleVoiceCommand = useCallback(
    (transcript: string): string => {
      const clean = transcript.trim().toLowerCase();
      if (!clean) return 'No command heard.';

      if (clean.startsWith('play ')) {
        const query = clean.replace(/^play\s+/, '').trim();
        if (query === 'music' || query === 'anything' || query === 'all') {
          if (tracks.length > 0) {
            audio.startSmartShuffle(tracks);
            return 'Started Smart Shuffle across your library.';
          }
          return 'No tracks in library yet.';
        }
        const match = tracks.find(
          (t) =>
            t.title.toLowerCase().includes(query) ||
            t.artist.toLowerCase().includes(query)
        );
        if (match) {
          audio.playTrack(match, tracks);
          return `Playing "${match.title}" by ${match.artist}.`;
        }
        return `Could not find "${query}" in your library.`;
      }

      if (clean.includes('next') || clean.includes('skip')) {
        void audio.nextTrack();
        return 'Skipped to next track.';
      }
      if (clean.includes('prev') || clean.includes('back')) {
        void audio.prevTrack();
        return 'Went back to previous track.';
      }
      if (clean.includes('pause') || clean.includes('stop')) {
        if (audio.isPlaying) void audio.togglePlayPause();
        return 'Playback paused.';
      }
      if (clean === 'play' || clean.includes('resume')) {
        if (!audio.isPlaying) {
          if (audio.currentTrack) void audio.togglePlayPause();
          else if (tracks.length > 0) audio.playTrack(tracks[0], tracks);
        }
        return 'Resumed playback.';
      }
      if (clean.includes('shuffle')) {
        audio.toggleShuffle();
        return 'Toggled shuffle mode.';
      }
      if (clean.includes('like') || clean.includes('favorite') || clean.includes('heart')) {
        if (audio.currentTrack) {
          handleToggleFavorite(audio.currentTrack.id);
          return `Updated favorite status for "${audio.currentTrack.title}".`;
        }
        return 'No active track to favorite.';
      }
      return `Heard "${transcript}" — try "Play [song]", "Next", "Pause", "Shuffle", or "Like".`;
    },
    [audio, handleToggleFavorite, tracks]
  );

  const handleUpdateTrackMetadata = useCallback(
    (targetTrack: Track, update: { title: string; artist: string }) => {
      const cleanTitle = update.title.trim() || targetTrack.title;
      const cleanArtist = update.artist.trim() || targetTrack.artist;
      const patch: Partial<Track> = { title: cleanTitle, artist: cleanArtist };

      setLyricsOverrides((prev) => {
        const next = upsertTrackOverride(prev, targetTrack, {
          title: cleanTitle,
          artist: cleanArtist,
          lyricsQuery: `${cleanTitle} ${cleanArtist}`.trim(),
          updatedAt: new Date().toISOString(),
        });
        saveJsonStorage(STORAGE_KEYS.lyricsOverrides, next);
        return next;
      });

      setTracks((prev) =>
        prev.map((t) => (t.id === targetTrack.id ? { ...t, ...patch } : t))
      );
      audio.updateTrackMetadata(targetTrack.id, patch);
    },
    [audio]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (settings.firestickMode) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.code === 'Space') {
        if (target?.tagName === 'BUTTON' || target?.tagName === 'A') return;
        e.preventDefault();
        if (audio.currentTrack) {
          void audio.togglePlayPause();
        } else if (tracks.length > 0) {
          audio.playTrack(tracks[0], tracks);
        }
      } else if (e.code === 'ArrowRight' && audio.currentTrack) {
        e.preventDefault();
        audio.seekTo(audio.currentTime + 5);
      } else if (e.code === 'ArrowLeft' && audio.currentTrack) {
        e.preventDefault();
        audio.seekTo(Math.max(0, audio.currentTime - 5));
      } else if (e.code === 'ArrowUp') {
        e.preventDefault();
        audio.setVolume(Math.min(1, audio.volume + 0.05));
      } else if (e.code === 'ArrowDown') {
        e.preventDefault();
        audio.setVolume(Math.max(0, audio.volume - 0.05));
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        audio.toggleMute();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [audio, settings.firestickMode, tracks]);

  const handleHeaderAction = useCallback(() => {
    if (audio.currentTrack) {
      void audio.togglePlayPause();
    } else if (tracks.length > 0) {
      audio.playTrack(tracks[0], tracks);
    } else {
      switchTab('extractor');
    }
  }, [audio, switchTab, tracks]);

  const handleToggleCurrentFavorite = useCallback(() => {
    if (audio.currentTrack) {
      handleToggleFavorite(audio.currentTrack.id);
    }
  }, [audio.currentTrack, handleToggleFavorite]);

  const handleTogglePlayBridge = useCallback(() => {
    void audio.togglePlayPause();
  }, [audio]);

  const handlePlayTracksList = useCallback(
    (list: Track[], startIndex = 0, shuffle = false) => {
      if (list.length === 0) return;
      if (shuffle) {
        audio.startSmartShuffle(list);
        return;
      }
      const safeIndex = Math.max(0, Math.min(startIndex, list.length - 1));
      audio.playTrack(list[safeIndex], list);
    },
    [audio]
  );

  const handleDownloadCollection = useCallback((label: string, list: Track[]) => {
    if (list.length === 0) return;
    setBatchDownloadRequest({
      scope: 'playlist',
      label,
      tracks: list,
    });
  }, []);

  const liveActiveCollection = useMemo<CollectionDetailDescriptor | null>(() => {
    if (!activeCollection) return null;
    if (activeCollection.kind === 'playlist' && activeCollection.playlistId) {
      const pl = playlists.find((p) => p.id === activeCollection.playlistId);
      if (!pl) return null;
      const byId = new Map(tracks.map((t) => [t.id, t]));
      const plTracks = pl.trackIds
        .map((id) => byId.get(id))
        .filter((t): t is Track => Boolean(t));
      return {
        ...activeCollection,
        title: pl.name,
        subtitle: pl.description || `${plTracks.length} songs`,
        tracks: plTracks,
        artworkUrls: plTracks.slice(0, 4).map((t) => t.artworkUrl).filter(Boolean),
      };
    }
    return activeCollection;
  }, [activeCollection, playlists, tracks]);

  // Android hardware back button handler: dismiss overlays, Now Playing, and collection details cleanly
  useEffect(() => {
    const handleBack = (): boolean => {
      if (carModeOpen) {
        setCarModeOpen(false);
        return true;
      }
      if (batchDownloadRequest) {
        setBatchDownloadRequest(null);
        return true;
      }
      if (queueModalOpen) {
        setQueueModalOpen(false);
        return true;
      }
      if (lyricsModalOpen) {
        setLyricsModalOpen(false);
        return true;
      }
      if (sleepModalOpen) {
        setSleepModalOpen(false);
        return true;
      }
      if (castModalOpen) {
        setCastModalOpen(false);
        return true;
      }
      if (nowPlayingOpen) {
        setNowPlayingOpen(false);
        return true;
      }
      if (activeCollection) {
        setActiveCollection(null);
        return true;
      }
      if (viewStateRef.current.activeTab !== 'home') {
        switchTab('home');
        return true;
      }
      return false;
    };
    window.__skytunesHandleBack = handleBack;
    return () => {
      if (window.__skytunesHandleBack === handleBack) {
        delete window.__skytunesHandleBack;
      }
    };
  }, [
    activeCollection,
    batchDownloadRequest,
    carModeOpen,
    castModalOpen,
    lyricsModalOpen,
    nowPlayingOpen,
    queueModalOpen,
    sleepModalOpen,
    switchTab,
  ]);

  const handleGoToImport = useCallback(() => switchTab('extractor'), [switchTab]);
  const handleGoToSettings = useCallback(() => switchTab('settings'), [switchTab]);
  const handleOpenDuplicates = useCallback(() => switchTab('activity'), [switchTab]);
  const handleOpenLibrary = useCallback(() => switchTab('library'), [switchTab]);
  const handleOpenPlaylistsManager = useCallback(() => switchTab('playlists'), [switchTab]);
  const handleOpenQueue = useCallback(() => setQueueModalOpen(true), []);
  const handleOpenLyrics = useCallback(() => setLyricsModalOpen(true), []);
  const handleOpenSleepTimer = useCallback(() => setSleepModalOpen(true), []);
  const handleOpenCast = useCallback(() => setCastModalOpen(true), []);
  const handleOpenCarMode = useCallback(() => setCarModeOpen(true), []);
  const handleCloseBatchDownload = useCallback(() => setBatchDownloadRequest(null), []);
  const handleCloseQueue = useCallback(() => setQueueModalOpen(false), []);
  const handleCloseLyrics = useCallback(() => setLyricsModalOpen(false), []);
  const handleCloseSleep = useCallback(() => setSleepModalOpen(false), []);
  const handleCloseCast = useCallback(() => setCastModalOpen(false), []);
  const handleCloseCarMode = useCallback(() => setCarModeOpen(false), []);

  const navItems = useMemo<
    { id: AppTab; label: string; icon: React.ComponentType<{ className?: string }> }[]
  >(
    () => [
      { id: 'home', label: 'Home', icon: Home },
      { id: 'search', label: 'Search', icon: Search },
      { id: 'library', label: 'Library', icon: Library },
      { id: 'extractor', label: 'Convert', icon: DownloadCloud },
      { id: 'activity', label: 'Activity', icon: Activity },
      { id: 'settings', label: 'Settings', icon: Settings },
    ],
    []
  );

  const mobileNavItems = useMemo<
    { id: AppTab; label: string; icon: React.ComponentType<{ className?: string }> }[]
  >(
    () => [
      { id: 'home', label: 'Home', icon: Home },
      { id: 'search', label: 'Search', icon: Search },
      { id: 'library', label: 'Library', icon: Library },
      { id: 'extractor', label: 'Convert', icon: DownloadCloud },
      { id: 'settings', label: 'Settings', icon: Settings },
    ],
    []
  );

  return (
    <div className="hull-surface min-h-screen text-slate-900 transition-colors dark:text-slate-100">
      {settings.firestickMode ? (
        <FirestickShell
          isOnline={isOnline}
          activeTab={activeTab}
          folders={folders}
          tracks={tracks}
          playlists={playlists}
          favoriteTrackIds={favoriteTrackIds}
          history={history}
          stats={stats}
          historyDatesByTrack={historyDatesByTrack}
          settings={settings}
          streamCacheStats={streamCacheStats}
          activeFolderId={viewState.libraryFolderId}
          searchQuery={viewState.librarySearchQuery}
          sortMode={viewState.librarySortMode}
          selectedPlaylistId={viewState.selectedPlaylistId}
          isAddingFolder={isAddingFolder}
          isPickingDrive={isPickingDrive}
          folderError={folderError}
          currentTrack={audio.currentTrack}
          isPlaying={audio.isPlaying}
          isBuffering={audio.isBuffering}
          currentTime={audio.currentTime}
          duration={audio.duration}
          volume={audio.volume}
          isMuted={audio.isMuted}
          shuffleMode={audio.shuffleMode}
          repeat={audio.repeat}
          queueCount={audio.queue.length}
          isCurrentFavorite={isCurrentFavorite}
          onSwitchTab={switchTab}
          onChangeFolderId={handleChangeLibraryFolder}
          onChangeSearchQuery={handleChangeLibrarySearch}
          onSelectPlaylistId={handleSelectPlaylistId}
          onPlayTrack={audio.playTrack}
          onSmartShuffle={audio.startSmartShuffle}
          onTogglePlay={handleHeaderAction}
          onNext={audio.nextTrack}
          onPrev={audio.prevTrack}
          onSeek={audio.seekTo}
          onVolumeChange={audio.setVolume}
          onToggleMute={audio.toggleMute}
          onToggleShuffle={audio.toggleShuffle}
          onCycleRepeat={audio.cycleRepeat}
          onToggleFavorite={handleToggleFavorite}
          onAddToQueue={audio.addToQueue}
          onAddTrackToPlaylist={handleAddTrackToPlaylist}
          onRemoveTrackFromPlaylist={handleRemoveTrackFromPlaylist}
          onDownloadTrack={handleDownloadTrack}
          onDownloadBatch={setBatchDownloadRequest}
          onOpenQueue={() => setQueueModalOpen(true)}
          onOpenLyrics={() => setLyricsModalOpen(true)}
          onAddPublicFolder={handleAddPublicFolder}
          onOpenGooglePicker={handleOpenGooglePicker}
          onPickWebLocalFolder={handlePickWebLocalFolder}
          onClearHistory={handleClearHistory}
          onRemoveTrackIds={handleRemoveTrackIds}
          detectedOutput={audio.detectedOutput}
          spatializerStatus={audio.spatializerStatus}
          nativeEqHardware={audio.nativeEqHardware}
          activeTrackSpecs={audio.activeTrackSpecs}
          visualizerPermissionGranted={audio.visualizerPermissionGranted}
          onRequestVisualizerPermission={audio.requestNativeVisualizerPermission}
          onRescanAudioOutput={audio.rescanAudioOutput}
          onOpenCast={handleOpenCast}
          onUpdateSettings={handleUpdateSettings}
          onApplyEqPreset={handleApplyEqPreset}
          onSaveCustomEqPreset={handleSaveCustomEqPreset}
          onDeleteCustomEqPreset={handleDeleteCustomEqPreset}
          onResetSettings={handleResetSettings}
          onClearStreamCache={handleClearStreamCache}
        />
      ) : (
        <>
          {/* Top Navigation Bar */}
          <header className="skytunes-gpu-layer pt-safe relative z-30 border-b border-slate-200/80 bg-white/95 md:sticky md:top-0 dark:border-white/[0.06] dark:bg-[#090B10]/95">
            <div className="px-safe mx-auto flex h-[54px] max-w-7xl items-center justify-between gap-4 px-4 sm:gap-8 sm:px-6 md:h-16">
              {/* Zone 1: Single-line Brand Wordmark */}
              <a
                href="#top"
                onClick={(e) => {
                  e.preventDefault();
                  switchTab('home');
                }}
                className="flex shrink-0 items-center gap-2.5 whitespace-nowrap font-display text-lg font-extrabold tracking-tight text-slate-900 dark:text-white"
              >
                <img
                  src="/pwa-192x192.png"
                  alt="SkyTunes icon"
                  className="h-7 w-7 rounded-lg object-cover ring-1 ring-white/15"
                />
                <span>SkyTunes</span>
              </a>

              {/* Zone 2: Clean Single-Line Navigation Links (Desktop) */}
              <nav
                role="tablist"
                aria-label="Primary navigation"
                className="hidden items-center gap-6 md:flex"
              >
                {navItems.map((item) => {
                  const active =
                    !liveActiveCollection &&
                    (activeTab === item.id ||
                      (item.id === 'library' && activeTab === 'playlists'));
                  return (
                    <button
                      key={item.id}
                      role="tab"
                      type="button"
                      aria-selected={active}
                      onClick={() => switchTab(item.id)}
                      className={`relative shrink-0 whitespace-nowrap py-2 text-sm font-semibold transition-colors ${
                        active
                          ? 'neon-text'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                      }`}
                    >
                      {item.label}
                      {active && (
                        <span className="neon-bg absolute inset-x-0 -bottom-[1px] h-0.5 rounded-full" />
                      )}
                    </button>
                  );
                })}
              </nav>

              {/* Zone 3: 1 Primary Action */}
              <button
                type="button"
                onClick={handleHeaderAction}
                className="neon-bg flex min-h-[38px] shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-4 text-xs font-bold shadow-md transition-transform active:scale-95"
              >
                {audio.isPlaying ? (
                  <>
                    <Pause className="h-3.5 w-3.5 fill-current" />
                    <span>Pause</span>
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5 fill-current" />
                    <span>
                      {audio.currentTrack
                        ? 'Resume'
                        : tracks.length > 0
                          ? 'Play All'
                          : 'Add Music'}
                    </span>
                  </>
                )}
              </button>
            </div>
          </header>

          {!isOnline && (
            <div
              role="status"
              className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-center text-xs font-medium text-amber-600 dark:text-amber-300"
            >
              <span className="inline-flex items-center gap-1.5">
                <WifiOff className="h-3.5 w-3.5" />
                Offline — Local device tracks and cached audio remain playable.
              </span>
            </div>
          )}

          {/* Main Content Workspace */}
          <main
            className={`px-safe mx-auto flex w-full max-w-7xl flex-col gap-5 px-4 pt-4 sm:px-6 md:pt-6 ${
              audio.currentTrack ? 'pb-40 md:pb-28' : 'pb-24 md:pb-12'
            }`}
          >
            {liveActiveCollection ? (
              <CollectionDetailView
                collection={liveActiveCollection}
                currentTrackId={audio.currentTrack?.id || null}
                isPlaying={audio.isPlaying}
                favorites={favoriteSet}
                playlists={playlists}
                onBack={() => setActiveCollection(null)}
                onPlayTracks={handlePlayTracksList}
                onToggleFavorite={handleToggleFavorite}
                onPlayNext={audio.playNextInQueue}
                onAddToQueue={audio.addToQueue}
                onAddToPlaylist={handleAddTrackToPlaylist}
                onDownloadTrack={handleDownloadTrack}
                onDownloadCollection={handleDownloadCollection}
                onRemoveTrackFromCollection={
                  liveActiveCollection.kind === 'playlist' && liveActiveCollection.playlistId
                    ? (trackId) => {
                        const pl = playlists.find(
                          (p) => p.id === liveActiveCollection.playlistId
                        );
                        if (!pl) return;
                        const idx = pl.trackIds.indexOf(trackId);
                        if (idx >= 0) {
                          handleRemoveTrackFromPlaylist(pl.id, idx);
                        }
                      }
                    : undefined
                }
                onDeleteCollection={
                  liveActiveCollection.kind === 'playlist' && liveActiveCollection.playlistId
                    ? () => {
                        handleDeletePlaylist(liveActiveCollection.playlistId!);
                        setActiveCollection(null);
                      }
                    : undefined
                }
                onAddTracksClick={
                  liveActiveCollection.kind === 'playlist' && liveActiveCollection.playlistId
                    ? () => {
                        handleSelectPlaylistId(liveActiveCollection.playlistId!);
                        setActiveCollection(null);
                        switchTab('playlists');
                      }
                    : undefined
                }
              />
            ) : (
              <>
                {activeTab === 'home' && (
                  <HomeView
                    tracks={tracks}
                    folders={folders}
                    playlists={playlists}
                    favorites={favoriteSet}
                    history={history}
                    stats={stats}
                    currentTrack={audio.currentTrack}
                    isPlaying={audio.isPlaying}
                    onPlayTracks={handlePlayTracksList}
                    onTogglePlay={handleHeaderAction}
                    onOpenNowPlaying={() => setNowPlayingOpen(true)}
                    onOpenCollection={setActiveCollection}
                    onNavigateTab={(tab) => switchTab(tab)}
                  />
                )}

                {activeTab === 'library' && (
                  <LibraryView
                    folders={folders}
                    tracks={tracks}
                    playlists={playlists}
                    favorites={favoriteSet}
                    stats={stats}
                    currentTrackId={audio.currentTrack?.id || null}
                    isPlaying={audio.isPlaying}
                    selectedFolderId={viewState.libraryFolderId}
                    searchQuery={viewState.librarySearchQuery}
                    sortMode={viewState.librarySortMode}
                    onSelectFolder={handleChangeLibraryFolder}
                    onSearchQueryChange={handleChangeLibrarySearch}
                    onSortModeChange={handleChangeSortMode}
                    onPlayTracks={handlePlayTracksList}
                    onToggleFavorite={handleToggleFavorite}
                    onPlayNext={audio.playNextInQueue}
                    onAddToQueue={audio.addToQueue}
                    onAddToPlaylist={handleAddTrackToPlaylist}
                    onCreatePlaylist={handleCreatePlaylist}
                    onDeletePlaylist={handleDeletePlaylist}
                    onRefreshFolder={handleRefreshFolder}
                    onRemoveFolder={handleRemoveFolder}
                    onDownloadTrack={handleDownloadTrack}
                    onDownloadCollection={handleDownloadCollection}
                    onOpenCollection={setActiveCollection}
                    onGoToImport={handleGoToImport}
                    onOpenPlaylistsManager={handleOpenPlaylistsManager}
                  />
                )}

                {activeTab === 'search' && (
                  <SearchView
                    tracks={tracks}
                    playlists={playlists}
                    favorites={favoriteSet}
                    currentTrackId={audio.currentTrack?.id || null}
                    isPlaying={audio.isPlaying}
                    recentSearches={viewState.recentSearches}
                    onRecordRecentSearch={handleCommitSearch}
                    onClearRecentSearches={handleClearRecentSearches}
                    onPlayTrack={audio.playTrack}
                    onToggleFavorite={handleToggleFavorite}
                    onOpenCollection={setActiveCollection}
                    onGoToImport={handleGoToImport}
                  />
                )}

                {activeTab === 'playlists' && (
                  <PlaylistsView
                    playlists={playlists}
                    folders={folders}
                    tracks={tracks}
                    favoriteTrackIds={favoriteTrackIds}
                    playCounts={stats.trackPlayCounts}
                    historyDatesByTrack={historyDatesByTrack}
                    currentTrackId={audio.currentTrack?.id || null}
                    selectedPlaylistId={viewState.selectedPlaylistId}
                    onSelectPlaylistId={handleSelectPlaylistId}
                    onCreatePlaylist={handleCreatePlaylist}
                    onCreatePlaylistWithTracks={handleCreatePlaylistWithTracks}
                    onRenamePlaylist={handleRenamePlaylist}
                    onDeletePlaylist={handleDeletePlaylist}
                    onAddTrackToPlaylist={handleAddTrackToPlaylist}
                    onAddTracksToPlaylist={handleAddTracksToPlaylist}
                    onRemoveTrackFromPlaylist={handleRemoveTrackFromPlaylist}
                    onMoveTrackInPlaylist={handleMoveTrackInPlaylist}
                    onPlayTrack={audio.playTrack}
                    onSmartShuffle={audio.startSmartShuffle}
                    onDownloadBatch={setBatchDownloadRequest}
                  />
                )}

                {activeTab === 'extractor' && (
                  <ExtractorView
                    foldersCount={folders.length}
                    tracksCount={tracks.length}
                    isAddingFolder={isAddingFolder}
                    isPickingDrive={isPickingDrive}
                    folderError={folderError}
                    onAddPublicFolder={handleAddPublicFolder}
                    onOpenGooglePicker={handleOpenGooglePicker}
                    onPickWebLocalFolder={handlePickWebLocalFolder}
                    onOpenLibrary={handleOpenLibrary}
                    onOpenServerSettings={handleGoToSettings}
                  />
                )}

                {activeTab === 'activity' && (
                  <ActivityView
                    tracks={tracks}
                    favoriteTrackIds={favoriteTrackIds}
                    history={history}
                    stats={stats}
                    onPlayTrack={audio.playTrack}
                    onClearHistory={handleClearHistory}
                    onRemoveTrackIds={handleRemoveTrackIds}
                  />
                )}

                {activeTab === 'settings' && (
                  <SettingsView
                    settings={settings}
                    onUpdateSettings={handleUpdateSettings}
                    onApplyEqPreset={handleApplyEqPreset}
                    onSaveCustomEqPreset={handleSaveCustomEqPreset}
                    onDeleteCustomEqPreset={handleDeleteCustomEqPreset}
                    onResetSettings={handleResetSettings}
                    streamCacheStats={streamCacheStats}
                    onClearStreamCache={handleClearStreamCache}
                    detectedOutput={audio.detectedOutput}
                    spatializerStatus={audio.spatializerStatus}
                    nativeEqHardware={audio.nativeEqHardware}
                    activeTrackSpecs={audio.activeTrackSpecs}
                    visualizerPermissionGranted={audio.visualizerPermissionGranted}
                    visualizerPermissionStatus={audio.visualizerPermissionStatus}
                    onRequestVisualizerPermission={audio.openVisualizerPermissionFlow}
                    onOpenAppSettings={audio.openAppSettingsForVisualizer}
                    onRescanAudioOutput={audio.rescanAudioOutput}
                    onOpenCast={handleOpenCast}
                    onGoToImport={handleGoToImport}
                    onOpenActivity={handleOpenDuplicates}
                  />
                )}
              </>
            )}
          </main>

          {/* Persistent Mini-Player & Full-Screen Now Playing */}
          <SpaceshipDeck
            currentTrack={audio.currentTrack}
            isPlaying={audio.isPlaying}
            isBuffering={audio.isBuffering}
            currentTime={audio.currentTime}
            duration={audio.duration}
            volume={audio.volume}
            isMuted={audio.isMuted}
            shuffle={audio.shuffle}
            shuffleMode={audio.shuffleMode}
            repeat={audio.repeat}
            playbackError={audio.playbackError}
            analyserRef={audio.analyserRef}
            nativeFftBinsRef={audio.nativeFftBinsRef}
            visualizerPermissionGranted={audio.visualizerPermissionGranted}
            visualizerPermissionStatus={audio.visualizerPermissionStatus}
            visualizerInitFailed={audio.visualizerInitFailed}
            visualizerError={audio.visualizerError}
            onRequestVisualizerPermission={audio.openVisualizerPermissionFlow}
            onOpenAppSettings={audio.openAppSettingsForVisualizer}
            onRecheckPermission={audio.recheckVisualizerPermission}
            onVisualizerOpenChange={audio.setVisualizerScreenOpen}
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            onApplyEqPreset={handleApplyEqPresetById}
            detectedOutput={audio.detectedOutput}
            spatializerStatus={audio.spatializerStatus}
            activeTrackSpecs={audio.activeTrackSpecs}
            isFavorite={isCurrentFavorite}
            queueCount={audio.queue.length}
            sleepTimer={audio.sleepTimer}
            sleepRemainingSec={audio.sleepRemainingSec}
            onSetSleepTimer={audio.setSleepTimer}
            nowPlayingOpen={nowPlayingOpen}
            onNowPlayingOpenChange={setNowPlayingOpen}
            onTogglePlay={handleHeaderAction}
            onNext={audio.nextTrack}
            onPrev={audio.prevTrack}
            onSeek={audio.seekTo}
            onVolumeChange={audio.setVolume}
            onToggleMute={audio.toggleMute}
            onToggleShuffle={audio.toggleShuffle}
            onCycleRepeat={audio.cycleRepeat}
            onToggleFavorite={handleToggleCurrentFavorite}
            onOpenQueue={handleOpenQueue}
            onOpenLyrics={handleOpenLyrics}
            onOpenSleepTimer={handleOpenSleepTimer}
            onOpenCast={handleOpenCast}
            onOpenCarMode={handleOpenCarMode}
          />
        </>
      )}

      <BatchDownloadModal
        request={batchDownloadRequest}
        isAndroidApk={Boolean(window.SkytunesAndroidBridge?.hasNativePlayer?.())}
        onClose={handleCloseBatchDownload}
      />

      <QueueModal
        open={queueModalOpen}
        onClose={handleCloseQueue}
        queue={audio.queue}
        queueIndex={audio.queueIndex}
        onJumpToIndex={audio.jumpToQueueIndex}
        onReorderQueue={audio.reorderQueue}
        onRemoveFromQueue={audio.removeFromQueue}
        onClearUpcoming={audio.clearUpcomingQueue}
        onShuffleUpcoming={audio.shuffleUpcomingQueue}
        onSaveQueueAsPlaylist={(name) => {
          const ids = audio.queue.map((t) => t.id);
          const id = handleCreatePlaylistWithTracks(name, 'Saved from Up Next queue', ids);
          handleSelectPlaylistId(id);
        }}
      />

      <LyricsModal
        open={lyricsModalOpen}
        onClose={handleCloseLyrics}
        track={audio.currentTrack}
        currentTime={audio.currentTime}
        onSeek={audio.seekTo}
        cachedLyrics={
          audio.currentTrack
            ? getCachedTrackLyrics(lyricsCache, audio.currentTrack)
            : null
        }
        onSaveTrackLyricsMeta={(targetTrack, update) => {
          const patch: Partial<Track> = {};
          if (update.artist?.trim()) patch.artist = update.artist.trim();
          if (update.title?.trim()) patch.title = update.title.trim();
          if (update.lyricsQuery?.trim()) patch.lyricsQuery = update.lyricsQuery.trim();

          const updatedTrack: Track = { ...targetTrack, ...patch };

          if (Object.keys(patch).length > 0) {
            setLyricsOverrides((prev) =>
              upsertTrackOverride(prev, targetTrack, {
                artist: updatedTrack.artist,
                ...(patch.title ? { title: patch.title } : {}),
                lyricsQuery: updatedTrack.lyricsQuery || `${updatedTrack.title} ${updatedTrack.artist}`.trim(),
                updatedAt: new Date().toISOString(),
              })
            );
            setTracks((prev) =>
              prev.map((t) => (t.id === targetTrack.id ? { ...t, ...patch } : t))
            );
            audio.updateTrackMetadata(targetTrack.id, patch);
          }

          if (update.resolvedLyrics?.found) {
            setLyricsCache((prev) =>
              saveCachedTrackLyrics(prev, updatedTrack, update.resolvedLyrics!)
            );
          }
        }}
      />

      <SleepTimerModal
        open={sleepModalOpen}
        onClose={handleCloseSleep}
        sleepTimer={audio.sleepTimer}
        sleepRemainingSec={audio.sleepRemainingSec}
        onSetSleepTimer={audio.setSleepTimer}
      />

      <CastModal
        open={castModalOpen}
        onClose={handleCloseCast}
        currentTrack={audio.currentTrack}
        activeDeckRef={audio.activeDeckRef.current === 'B' ? audio.deckBRef : audio.deckARef}
        resolveTrackStreamUrl={audio.resolveTrackStreamUrl}
      />

      <CarModeOverlay
        open={carModeOpen}
        onClose={handleCloseCarMode}
        currentTrack={audio.currentTrack}
        isPlaying={audio.isPlaying}
        isFavorite={isCurrentFavorite}
        shuffleMode={audio.shuffleMode}
        repeat={audio.repeat}
        currentTime={audio.currentTime}
        duration={audio.duration}
        onTogglePlay={handleHeaderAction}
        onNext={audio.nextTrack}
        onPrev={audio.prevTrack}
        onToggleFavorite={handleToggleCurrentFavorite}
        onToggleShuffle={audio.toggleShuffle}
        onCycleRepeat={audio.cycleRepeat}
        onVoiceCommand={handleVoiceCommand}
      />

      {/* Mobile Fixed Bottom Navigation Bar (5 primary sections: Home, Search, Library, Convert, Settings) */}
      {!settings.firestickMode && (
        <nav
          aria-label="Mobile navigation"
          className="skytunes-gpu-layer fixed bottom-0 left-0 right-0 z-40 border-t border-slate-200/80 bg-white/95 pb-safe md:hidden dark:border-white/[0.08] dark:bg-[#090B10]/95"
        >
          <div className="grid h-[60px] grid-cols-5 items-center pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
            {mobileNavItems.map((item) => {
              const Icon = item.icon;
              const active =
                !liveActiveCollection &&
                (activeTab === item.id ||
                  (item.id === 'library' && activeTab === 'playlists'));
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`mobile-nav-${item.id}`}
                  onClick={() => switchTab(item.id)}
                  className={`flex h-full min-h-[48px] min-w-[48px] flex-col items-center justify-center gap-0.5 text-[10px] font-semibold transition-colors ${
                    active
                      ? 'neon-text'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <Icon className="h-5 w-5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}
