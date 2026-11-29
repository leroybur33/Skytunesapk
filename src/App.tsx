import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DownloadCloud,
  Library,
  ListMusic,
  Pause,
  Play,
  Settings,
  WifiOff,
} from 'lucide-react';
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
  Playlist,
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

  const audio = useSkytunesAudio({
    eqEnabled: settings.eqEnabled,
    eqGains: settings.eqGains,
    crossfadeSeconds: settings.crossfadeSeconds,
    lowPowerBackground: settings.lowPowerBackground,
    allTracks: tracks,
    initialTrack: initialTrackAndQueue.restoredTrack,
    initialQueue: initialTrackAndQueue.restoredQueue,
  });

  const viewStateRef = useRef(viewState);
  viewStateRef.current = viewState;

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

        const fetchedTracks: Track[] = (data.tracks || []).map(
          (t: Omit<Track, 'artworkUrl'>, idx: number) => ({
            ...t,
            artworkUrl: pickArtworkByIndex(idx),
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
          addedAt: new Date().toISOString(),
          lastSyncedAt: new Date().toISOString(),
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
      const fetchedTracks: Track[] = (data.tracks || []).map(
        (t: Omit<Track, 'artworkUrl'>, idx: number) => ({
          ...t,
          artworkUrl: pickArtworkByIndex(idx),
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
                lastSyncedAt: new Date().toISOString(),
              }
            : f
        )
      );
    } catch {
      setFolderError('Failed to refresh public Google Drive folder.');
    } finally {
      setRefreshingFolderId(null);
    }
  }, [folders]);

  const handleRemoveFolder = useCallback((folderId: string) => {
    setFolders((prev) => prev.filter((f) => f.id !== folderId));
    setTracks((prev) => prev.filter((t) => t.folderId !== folderId));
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
          };
        });
        if (mapped.length > 0) {
          newTracks.push(...mapped);
          newFolders.push({
            id: folderItem.id,
            name: folderItem.name,
            url: `https://drive.google.com/drive/folders/${folderItem.id}`,
            addedAt: new Date().toISOString(),
            lastSyncedAt: new Date().toISOString(),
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
          };
        });
        newTracks.push(...mappedFiles);
        newFolders.push({
          id: selectionFolderId,
          name: 'Google Drive Picker',
          url: 'https://drive.google.com',
          addedAt: new Date().toISOString(),
          lastSyncedAt: new Date().toISOString(),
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
          analyserRef={audio.analyserRef}
          onTogglePlay={handleHeaderAction}
          onNext={audio.nextTrack}
          onPrev={audio.prevTrack}
          onSeek={audio.seekTo}
          onVolumeChange={audio.setVolume}
          onToggleMute={audio.toggleMute}
          onToggleShuffle={audio.toggleShuffle}
          onCycleRepeat={audio.cycleRepeat}
        />

        {activeTab === 'library' && (
          <LibraryView
            folders={folders}
            tracks={tracks}
            playlists={playlists}
            currentTrackId={audio.currentTrack?.id || null}
            isPlaying={audio.isPlaying}
            refreshingFolderId={refreshingFolderId}
            folderError={folderError}
            activeFolderId={viewState.libraryFolderId}
            searchQuery={viewState.librarySearchQuery}
            onChangeFolderId={handleChangeLibraryFolder}
            onChangeSearchQuery={handleChangeLibrarySearch}
            onGoToImport={() => switchTab('extractor')}
            onRefreshFolder={handleRefreshFolder}
            onRemoveFolder={handleRemoveFolder}
            onPlayTrack={audio.playTrack}
            onSmartShuffle={audio.startSmartShuffle}
            onTogglePlay={() => void audio.togglePlayPause()}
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
            currentTrackId={audio.currentTrack?.id || null}
            selectedPlaylistId={viewState.selectedPlaylistId}
            onSelectPlaylistId={handleSelectPlaylistId}
            onCreatePlaylist={handleCreatePlaylist}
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

      {/* Mobile Fixed Bottom Thumb Navigation Bar (52px, <=15% total mobile sticky height with 56px mini player) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 left-0 right-0 z-40 border-t border-slate-200/80 bg-white/95 backdrop-blur-md pb-safe md:hidden dark:border-slate-800/80 dark:bg-[#070A10]/95"
      >
        <div className="grid h-[52px] grid-cols-4 items-center">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => switchTab(item.id)}
                className={`flex h-full min-w-[44px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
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
