import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  DownloadCloud,
  Library,
  ListMusic,
  Pause,
  Play,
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
import { ExtractorView } from './components/ExtractorView';
import { LibraryView } from './components/LibraryView';
import { PlaylistsView } from './components/PlaylistsView';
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
import { pickArtworkByIndex } from './services/seedLibrary';
import type {
  AppTab,
  DriveFolderSource,
  EqPreset,
  LibrarySortMode,
  ListeningStats,
  Playlist,
  PlayHistoryEntry,
  SkytunesSettings,
  Track,
} from './types/skytunes';
import {
  computePulseDurationMs,
  DEFAULT_SETTINGS,
  getContrastTextHex,
  hexToRgbTriplet,
} from './utils/audioMath';
import {
  cleanTrackMetadata,
  extractDriveFolderId,
  guessAudioMimeType,
  isAudioFileName,
} from './utils/driveParser';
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

const STORAGE_KEYS = {
  folders: 'skytunes.folders.v1',
  tracks: 'skytunes.tracks.v1',
  playlists: 'skytunes.playlists.v1',
  settings: 'skytunes.settings.v1',
  viewState: 'skytunes.viewState.v1',
  favorites: 'skytunes.favorites.v1',
  history: 'skytunes.history.v1',
  stats: 'skytunes.stats.v1',
};

export default function App() {
  const isOnline = useOnlineStatus();

  const [initialLibrary] = useState(() => {
    const rawFolders = loadJsonStorage<DriveFolderSource[]>(STORAGE_KEYS.folders, []);
    const rawTracks = loadJsonStorage<Track[]>(STORAGE_KEYS.tracks, []);
    const rawPlaylists = loadJsonStorage<Playlist[]>(STORAGE_KEYS.playlists, []);
    const cleaned = filterOutBuiltinSamples(rawFolders, rawTracks, rawPlaylists);
    const rawView = loadJsonStorage<Partial<SavedViewState>>(STORAGE_KEYS.viewState, {});
    const normalizedView = normalizeSavedViewState(
      rawView,
      cleaned.folders,
      cleaned.playlists
    );
    return {
      ...cleaned,
      viewState: normalizedView,
    };
  });

  const [settings, setSettings] = useState<SkytunesSettings>(() => ({
    ...DEFAULT_SETTINGS,
    ...loadJsonStorage<Partial<SkytunesSettings>>(STORAGE_KEYS.settings, {}),
  }));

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

  const [queueModalOpen, setQueueModalOpen] = useState(false);
  const [lyricsModalOpen, setLyricsModalOpen] = useState(false);
  const [sleepModalOpen, setSleepModalOpen] = useState(false);
  const [castModalOpen, setCastModalOpen] = useState(false);
  const [carModeOpen, setCarModeOpen] = useState(false);

  const activeTab = viewState.activeTab;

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

  const audio = useSkytunesAudio({
    eqEnabled: settings.eqEnabled,
    eqGains: settings.eqGains,
    crossfadeSeconds: settings.crossfadeSeconds,
    lowPowerBackground: settings.lowPowerBackground,
    volumeNormalization: settings.volumeNormalization,
    allTracks: tracks,
    initialTrack: initialTrackAndQueue.restoredTrack,
    initialQueue: initialTrackAndQueue.restoredQueue,
    initialPositionSec: initialLibrary.viewState.lastPositionSec,
    onTrackStarted: handleTrackStarted,
    onListeningTick: handleListeningTick,
    onFavoriteToggle: (t) => handleToggleFavorite(t.id),
  });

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

  // Apply Dark / Light / System Auto theme cleanly via .dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');

    const applyTheme = () => {
      const shouldBeDark =
        settings.themeMode === 'dark' ||
        (settings.themeMode === 'auto' && mediaQuery.matches);
      root.classList.toggle('dark', shouldBeDark);
      const themeMeta = document.querySelector('meta[name="theme-color"]');
      if (themeMeta) {
        themeMeta.setAttribute('content', shouldBeDark ? '#080B12' : '#F8FAFC');
      }
    };

    applyTheme();
    if (settings.themeMode === 'auto') {
      mediaQuery.addEventListener('change', applyTheme);
      return () => mediaQuery.removeEventListener('change', applyTheme);
    }
  }, [settings.themeMode]);

  // Apply dynamic neon color & animation pulse speed CSS variables
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--neon-hex', settings.neonColorHex);
    root.style.setProperty('--neon-rgb', hexToRgbTriplet(settings.neonColorHex));
    root.style.setProperty('--neon-on-bg', getContrastTextHex(settings.neonColorHex));
    const pulseMs = computePulseDurationMs(settings.pulseSpeed);
    if (pulseMs === 0) {
      root.style.setProperty('--pulse-duration', '3s');
      root.style.setProperty('--pulse-play-state', 'paused');
    } else {
      root.style.setProperty('--pulse-duration', `${pulseMs}ms`);
      root.style.setProperty('--pulse-play-state', 'running');
    }
  }, [settings.neonColorHex, settings.pulseSpeed]);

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
          (t: Omit<Track, 'artworkUrl'>, idx: number) => ({
            ...t,
            artworkUrl: pickArtworkByIndex(idx),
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
        setTracks((prev) => {
          const rest = prev.filter((t) => t.folderId !== newFolder.id);
          return [...rest, ...fetchedTracks];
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

  const handleRefreshFolder = useCallback(async (folderId: string) => {
    setRefreshingFolderId(folderId);
    setFolderError(null);
    try {
      const existing = folders.find((f) => f.id === folderId);
      const res = await fetch('/api/drive/public-folder', {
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
        (t: Omit<Track, 'artworkUrl'>, idx: number) => ({
          ...t,
          artworkUrl: pickArtworkByIndex(idx),
          addedAt: existingAddedMap.get(t.id) || t.addedAt || nowStamp,
        })
      );
      setTracks((prev) => [
        ...prev.filter((t) => t.folderId !== folderId),
        ...fetchedTracks,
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
      setFolderError('Failed to refresh public Google Drive folder.');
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
        const mapped: Track[] = files.map((file, idx) => {
          const { title, artist } = cleanTrackMetadata(file.name);
          return {
            id: `picker-${file.id}`,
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
            artworkUrl: pickArtworkByIndex(idx),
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
        const mappedFiles: Track[] = pickedAudioFiles.map((file, idx) => {
          const { title, artist } = cleanTrackMetadata(file.name);
          return {
            id: `picker-${file.id}`,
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
            artworkUrl: pickArtworkByIndex(idx),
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
        for (const nt of newTracks) {
          byId.set(nt.id, nt);
        }
        return Array.from(byId.values());
      });
    } catch (err: unknown) {
      setFolderError(
        err instanceof Error ? err.message : 'Unable to pick files from Google Drive.'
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

  const handleHeaderAction = () => {
    if (audio.currentTrack) {
      void audio.togglePlayPause();
    } else if (tracks.length > 0) {
      audio.playTrack(tracks[0], tracks);
    } else {
      switchTab('extractor');
    }
  };

  const navItems: { id: AppTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'library', label: 'Library', icon: Library },
    { id: 'playlists', label: 'Playlists', icon: ListMusic },
    { id: 'extractor', label: 'Import', icon: DownloadCloud },
    { id: 'activity', label: 'Activity', icon: Activity },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  return (
    <div className="hull-surface min-h-screen text-slate-900 transition-colors dark:text-slate-100">
      {/* 3-Zone Top Bar Contract */}
      <header className="relative z-30 border-b border-slate-200/80 bg-white/85 backdrop-blur-md md:sticky md:top-0 dark:border-slate-800/80 dark:bg-[#070A10]/85">
        <div className="mx-auto flex h-[52px] max-w-7xl items-center justify-between gap-8 px-4 sm:px-6 md:h-16">
          {/* Zone 1: Single-line Brand Wordmark */}
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              switchTab('library');
            }}
            className="flex items-center gap-2.5 font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 dark:text-slate-50"
          >
            <img
              src="/pwa-192x192.png"
              alt="Skytunes icon"
              className="h-7 w-7 rounded-lg object-cover ring-1 ring-cyan-400/50"
            />
            <span>Skytunes</span>
          </a>

          {/* Zone 2: Clean Single-Line Navigation Links (Desktop) */}
          <nav
            role="tablist"
            aria-label="Primary navigation"
            className="hidden items-center gap-6 md:flex"
          >
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  role="tab"
                  type="button"
                  aria-selected={active}
                  onClick={() => switchTab(item.id)}
                  className={`relative py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'neon-text'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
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
            className="neon-bg flex min-h-[40px] items-center gap-2 rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90 whitespace-nowrap shrink-0"
          >
            {audio.isPlaying ? (
              <>
                <Pause className="h-3.5 w-3.5 fill-current" />
                <span>Pause Deck</span>
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>
                  {audio.currentTrack
                    ? 'Resume Deck'
                    : tracks.length > 0
                      ? 'Play All'
                      : 'Add Folder'}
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
            Offline — Reconnect to stream public Google Drive audio or run URL conversions.
          </span>
        </div>
      )}

      {/* Main Content Workspace */}
      <main className="mx-auto flex w-full max-w-7xl flex-col gap-5 px-4 pb-36 pt-4 sm:px-6 md:gap-6 md:pb-12 md:pt-6">
        <SpaceshipDeck
          currentTrack={audio.currentTrack}
          isPlaying={audio.isPlaying}
          isBuffering={audio.isBuffering}
          isCrossfading={audio.isCrossfading}
          currentTime={audio.currentTime}
          duration={audio.duration}
          volume={audio.volume}
          isMuted={audio.isMuted}
          shuffle={audio.shuffle}
          shuffleMode={audio.shuffleMode}
          isSmartPick={audio.isSmartPick}
          repeat={audio.repeat}
          playbackError={audio.playbackError}
          neonColorHex={settings.neonColorHex}
          pulseSpeed={settings.pulseSpeed}
          lowPowerBackground={settings.lowPowerBackground}
          canPlayInitial={tracks.length > 0}
          isFavorite={isCurrentFavorite}
          queueCount={audio.queue.length}
          sleepTimer={audio.sleepTimer}
          sleepRemainingSec={audio.sleepRemainingSec}
          analyserRef={audio.analyserRef}
          onTogglePlay={handleHeaderAction}
          onNext={audio.nextTrack}
          onPrev={audio.prevTrack}
          onSeek={audio.seekTo}
          onVolumeChange={audio.setVolume}
          onToggleMute={audio.toggleMute}
          onToggleShuffle={audio.toggleShuffle}
          onCycleRepeat={audio.cycleRepeat}
          onToggleFavorite={() => {
            if (audio.currentTrack) handleToggleFavorite(audio.currentTrack.id);
          }}
          onOpenQueue={() => setQueueModalOpen(true)}
          onOpenLyrics={() => setLyricsModalOpen(true)}
          onOpenSleepTimer={() => setSleepModalOpen(true)}
          onOpenCast={() => setCastModalOpen(true)}
          onOpenCarMode={() => setCarModeOpen(true)}
        />

        {activeTab === 'library' && (
          <LibraryView
            folders={folders}
            tracks={tracks}
            playlists={playlists}
            favoriteTrackIds={favoriteTrackIds}
            playCounts={stats.trackPlayCounts}
            recentSearches={viewState.recentSearches}
            sortMode={viewState.librarySortMode}
            currentTrackId={audio.currentTrack?.id || null}
            isPlaying={audio.isPlaying}
            refreshingFolderId={refreshingFolderId}
            folderError={folderError}
            activeFolderId={viewState.libraryFolderId}
            searchQuery={viewState.librarySearchQuery}
            onChangeFolderId={handleChangeLibraryFolder}
            onChangeSearchQuery={handleChangeLibrarySearch}
            onCommitSearch={handleCommitSearch}
            onClearRecentSearches={handleClearRecentSearches}
            onChangeSortMode={handleChangeSortMode}
            onGoToImport={() => switchTab('extractor')}
            onOpenDuplicates={() => switchTab('activity')}
            onRefreshFolder={handleRefreshFolder}
            onRemoveFolder={handleRemoveFolder}
            onPlayTrack={audio.playTrack}
            onSmartShuffle={audio.startSmartShuffle}
            onTogglePlay={() => void audio.togglePlayPause()}
            onToggleFavorite={handleToggleFavorite}
            onPlayNext={audio.playNextInQueue}
            onAddToQueue={audio.addToQueue}
            onAddTrackToPlaylist={handleAddTrackToPlaylist}
            onAddTracksToPlaylist={handleAddTracksToPlaylist}
            onCreatePlaylistWithTracks={handleCreatePlaylistWithTracks}
            onDownloadTrack={handleDownloadTrack}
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
            onOpenLibrary={() => switchTab('library')}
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
          />
        )}
      </main>

      <QueueModal
        open={queueModalOpen}
        onClose={() => setQueueModalOpen(false)}
        queue={audio.queue}
        queueIndex={audio.queueIndex}
        onJumpToIndex={audio.jumpToQueueIndex}
        onReorderQueue={audio.reorderQueue}
        onRemoveFromQueue={audio.removeFromQueue}
        onClearUpcoming={audio.clearUpcomingQueue}
        onSaveQueueAsPlaylist={(name) => {
          const ids = audio.queue.map((t) => t.id);
          const id = handleCreatePlaylistWithTracks(name, 'Saved from Up Next queue', ids);
          handleSelectPlaylistId(id);
        }}
      />

      <LyricsModal
        open={lyricsModalOpen}
        onClose={() => setLyricsModalOpen(false)}
        track={audio.currentTrack}
        currentTime={audio.currentTime}
        onSeek={audio.seekTo}
      />

      <SleepTimerModal
        open={sleepModalOpen}
        onClose={() => setSleepModalOpen(false)}
        sleepTimer={audio.sleepTimer}
        sleepRemainingSec={audio.sleepRemainingSec}
        onSetSleepTimer={audio.setSleepTimer}
      />

      <CastModal
        open={castModalOpen}
        onClose={() => setCastModalOpen(false)}
        currentTrack={audio.currentTrack}
        activeDeckRef={audio.activeDeckRef.current === 'B' ? audio.deckBRef : audio.deckARef}
        resolveTrackStreamUrl={audio.resolveTrackStreamUrl}
      />

      <CarModeOverlay
        open={carModeOpen}
        onClose={() => setCarModeOpen(false)}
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
        onToggleFavorite={() => {
          if (audio.currentTrack) handleToggleFavorite(audio.currentTrack.id);
        }}
        onToggleShuffle={audio.toggleShuffle}
        onCycleRepeat={audio.cycleRepeat}
        onVoiceCommand={handleVoiceCommand}
      />

      {/* Mobile Fixed Bottom Thumb Navigation Bar (52px, <=15% total mobile sticky height with 56px mini player) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 left-0 right-0 z-40 border-t border-slate-200/80 bg-white/95 backdrop-blur-md pb-safe md:hidden dark:border-slate-800/80 dark:bg-[#070A10]/95"
      >
        <div className="grid h-[52px] grid-cols-5 items-center">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => switchTab(item.id)}
                className={`flex h-full min-w-[44px] flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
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
    </div>
  );
}
