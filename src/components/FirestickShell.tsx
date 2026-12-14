import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlignLeft,
  Download,
  DownloadCloud,
  Heart,
  Library,
  ListMusic,
  ListPlus,
  Monitor,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Search,
  Settings,
  Shuffle,
  SkipBack,
  SkipForward,
  Sparkles,
  Trash2,
  Tv,
  Volume2,
  VolumeX,
  WifiOff,
} from 'lucide-react';
import type {
  AppTab,
  AudioOutputStatus,
  BatchDownloadRequest,
  DriveFolderSource,
  EqPreset,
  LibrarySortMode,
  ListeningStats,
  NativeEqHardwareInfo,
  Playlist,
  PlayHistoryEntry,
  RepeatMode,
  ShuffleMode,
  SkytunesSettings,
  SpatializerStatus,
  StreamCacheStats,
  Track,
  TrackAudioSpecs,
} from '../types/skytunes';
import { formatDuration } from '../utils/audioMath';
import { moveFocusByDirection, type DpadDirection } from '../utils/firestickMode';
import { buildSmartPlaylists, searchLibraryTracks, sortLibraryTracks } from '../utils/libraryInsights';
import { ActivityView } from './ActivityView';
import { ExtractorView } from './ExtractorView';
import { SettingsView } from './SettingsView';

interface FirestickShellProps {
  isOnline: boolean;
  activeTab: AppTab;
  folders: DriveFolderSource[];
  tracks: Track[];
  playlists: Playlist[];
  favoriteTrackIds: string[];
  history: PlayHistoryEntry[];
  stats: ListeningStats;
  historyDatesByTrack: Record<string, string[]>;
  settings: SkytunesSettings;
  streamCacheStats: StreamCacheStats;
  activeFolderId: string;
  searchQuery: string;
  sortMode: LibrarySortMode;
  selectedPlaylistId: string;
  isAddingFolder: boolean;
  isPickingDrive: boolean;
  folderError: string | null;
  currentTrack: Track | null;
  isPlaying: boolean;
  isBuffering: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  isMuted: boolean;
  shuffleMode: ShuffleMode;
  repeat: RepeatMode;
  queueCount: number;
  isCurrentFavorite: boolean;
  onSwitchTab: (tab: AppTab) => void;
  onChangeFolderId: (folderId: string) => void;
  onChangeSearchQuery: (query: string) => void;
  onSelectPlaylistId: (playlistId: string) => void;
  onPlayTrack: (track: Track, list: Track[]) => void;
  onSmartShuffle: (list: Track[]) => void;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrev: () => void;
  onSeek: (sec: number) => void;
  onVolumeChange: (vol: number) => void;
  onToggleMute: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleFavorite: (trackId: string) => void;
  onAddToQueue: (track: Track) => void;
  onAddTrackToPlaylist: (playlistId: string, trackId: string) => void;
  onRemoveTrackFromPlaylist: (playlistId: string, index: number) => void;
  onDownloadTrack: (track: Track) => void;
  onDownloadBatch: (req: BatchDownloadRequest) => void;
  onOpenQueue: () => void;
  onOpenLyrics: () => void;
  onAddPublicFolder: (urlOrId: string, customName?: string) => Promise<boolean>;
  onOpenGooglePicker: () => Promise<void>;
  onPickWebLocalFolder: (files: FileList | null) => Promise<boolean>;
  onClearHistory: () => void;
  onRemoveTrackIds: (ids: string[]) => void;
  detectedOutput?: AudioOutputStatus;
  spatializerStatus?: SpatializerStatus;
  nativeEqHardware?: NativeEqHardwareInfo | null;
  activeTrackSpecs?: TrackAudioSpecs | null;
  visualizerPermissionGranted?: boolean;
  onRequestVisualizerPermission?: () => void;
  onRescanAudioOutput?: () => Promise<AudioOutputStatus>;
  onOpenCast?: () => void;
  onUpdateSettings: (patch: Partial<SkytunesSettings>) => void;
  onApplyEqPreset: (preset: EqPreset) => void;
  onSaveCustomEqPreset: (name: string) => void;
  onDeleteCustomEqPreset: (id: string) => void;
  onResetSettings: () => void;
  onClearStreamCache: () => Promise<void>;
}

const TV_NAV_ITEMS: {
  id: AppTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'library', label: 'Library', icon: Library },
  { id: 'playlists', label: 'Playlists', icon: ListMusic },
  { id: 'extractor', label: 'Import', icon: DownloadCloud },
  { id: 'activity', label: 'Activity', icon: Activity },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export const FirestickShell: React.FC<FirestickShellProps> = ({
  isOnline,
  activeTab,
  folders,
  tracks,
  playlists,
  favoriteTrackIds,
  history,
  stats,
  historyDatesByTrack,
  settings,
  streamCacheStats,
  activeFolderId,
  searchQuery,
  sortMode,
  selectedPlaylistId,
  isAddingFolder,
  isPickingDrive,
  folderError,
  currentTrack,
  isPlaying,
  isBuffering,
  currentTime,
  duration,
  volume,
  isMuted,
  shuffleMode,
  repeat,
  queueCount,
  isCurrentFavorite,
  onSwitchTab,
  onChangeFolderId,
  onChangeSearchQuery,
  onSelectPlaylistId,
  onPlayTrack,
  onSmartShuffle,
  onTogglePlay,
  onNext,
  onPrev,
  onSeek,
  onVolumeChange,
  onToggleMute,
  onToggleShuffle,
  onCycleRepeat,
  onToggleFavorite,
  onAddToQueue,
  onAddTrackToPlaylist,
  onRemoveTrackFromPlaylist,
  onDownloadTrack,
  onDownloadBatch,
  onOpenQueue,
  onOpenLyrics,
  onAddPublicFolder,
  onOpenGooglePicker,
  onPickWebLocalFolder,
  onClearHistory,
  onRemoveTrackIds,
  detectedOutput,
  spatializerStatus,
  nativeEqHardware,
  activeTrackSpecs,
  visualizerPermissionGranted,
  onRequestVisualizerPermission,
  onRescanAudioOutput,
  onOpenCast,
  onUpdateSettings,
  onApplyEqPreset,
  onSaveCustomEqPreset,
  onDeleteCustomEqPreset,
  onResetSettings,
  onClearStreamCache,
}) => {
  const shellRef = useRef<HTMLDivElement | null>(null);
  const [playlistPickerTrack, setPlaylistPickerTrack] = useState<Track | null>(null);

  const visibleTracks = useMemo(() => {
    const searched = searchLibraryTracks(tracks, searchQuery, activeFolderId);
    return sortLibraryTracks(searched, sortMode, stats.trackPlayCounts);
  }, [tracks, searchQuery, activeFolderId, sortMode, stats.trackPlayCounts]);

  const smartPlaylists = useMemo(
    () =>
      buildSmartPlaylists({
        tracks,
        favoriteTrackIds,
        playCounts: stats.trackPlayCounts,
        historyDatesByTrack,
      }),
    [tracks, favoriteTrackIds, stats.trackPlayCounts, historyDatesByTrack]
  );

  const trackById = useMemo(() => new Map(tracks.map((t) => [t.id, t])), [tracks]);

  const activeSmart = smartPlaylists.find((s) => s.id === selectedPlaylistId) || null;
  const activeUserPlaylist =
    playlists.find((p) => p.id === selectedPlaylistId) ||
    (!activeSmart && playlists.length > 0 ? playlists[0] : null);

  const activePlaylistName = activeSmart
    ? activeSmart.name
    : activeUserPlaylist?.name || 'Select a Playlist';

  const activePlaylistTracks = useMemo(() => {
    if (activeSmart) return activeSmart.tracks;
    if (!activeUserPlaylist) return [];
    return activeUserPlaylist.trackIds
      .map((id) => trackById.get(id))
      .filter((t): t is Track => Boolean(t));
  }, [activeSmart, activeUserPlaylist, trackById]);

  const cachedSet = useMemo(
    () => new Set(streamCacheStats.cachedTrackIds || []),
    [streamCacheStats.cachedTrackIds]
  );

  // Fire TV D-pad Arrow keys & hardware media keys
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'MediaPlayPause') {
        e.preventDefault();
        onTogglePlay();
        return;
      }
      if (e.key === 'MediaTrackNext') {
        e.preventDefault();
        onNext();
        return;
      }
      if (e.key === 'MediaTrackPrevious') {
        e.preventDefault();
        onPrev();
        return;
      }

      const dirMap: Record<string, DpadDirection | undefined> = {
        ArrowUp: 'up',
        ArrowDown: 'down',
        ArrowLeft: 'left',
        ArrowRight: 'right',
      };
      const dir = dirMap[e.key];
      if (!dir || !shellRef.current) return;

      const active = document.activeElement as HTMLElement | null;
      if (active) {
        const tag = active.tagName;
        if (
          tag === 'INPUT' &&
          (active as HTMLInputElement).type === 'range' &&
          (dir === 'left' || dir === 'right')
        ) {
          return;
        }
        if (
          (tag === 'INPUT' && (active as HTMLInputElement).type !== 'range') ||
          tag === 'TEXTAREA'
        ) {
          if (dir === 'left' || dir === 'right') return;
        }
      }

      e.preventDefault();
      moveFocusByDirection(shellRef.current, active, dir);
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onTogglePlay, onNext, onPrev]);

  const safeDuration = duration > 0 ? duration : 0;
  const activeFolderObj =
    activeFolderId === 'all' ? null : folders.find((f) => f.id === activeFolderId) || null;

  return (
    <div
      ref={shellRef}
      data-testid="firestick-tv-shell"
      className="min-h-screen bg-[#070B14] p-4 text-slate-50 lg:p-6"
    >
      <div className="mx-auto flex max-w-[1600px] flex-col gap-4 lg:flex-row lg:gap-5">
        {/* Left 10-Foot TV Navigation Rail */}
        <aside
          data-testid="firestick-nav-rail"
          className="flex shrink-0 flex-col justify-between gap-4 rounded-2xl border border-slate-800 bg-[#0F172A] p-4 lg:w-60"
        >
          <div>
            <div className="flex items-center gap-3 border-b border-slate-800 pb-4">
              <img
                src="/pwa-192x192.png"
                alt="Skytunes icon"
                className="h-9 w-9 rounded-lg object-cover ring-1 ring-cyan-400/50"
              />
              <div className="min-w-0">
                <div className="font-display text-lg font-bold tracking-tight text-slate-50">
                  Skytunes
                </div>
                <div className="flex items-center gap-1 text-xs font-semibold neon-text">
                  <Tv className="h-3.5 w-3.5 shrink-0" />
                  <span>Firestick 4K Plus</span>
                </div>
              </div>
            </div>

            <nav
              aria-label="Firestick TV navigation"
              className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5 lg:flex lg:flex-col"
            >
              {TV_NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`firestick-nav-${item.id}`}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => onSwitchTab(item.id)}
                    className={`flex min-h-[48px] items-center gap-3 rounded-xl px-4 text-left text-sm font-semibold transition-colors ${
                      active
                        ? 'neon-bg'
                        : 'border border-slate-800 bg-[#131D33] text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="h-5 w-5 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>

          <button
            type="button"
            data-testid="firestick-exit-btn"
            onClick={() => onUpdateSettings({ firestickMode: false })}
            className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-slate-700 bg-[#131D33] px-3 text-xs font-semibold text-slate-200 hover:bg-slate-800"
          >
            <Monitor className="h-4 w-4 shrink-0" />
            <span>Standard Mobile / Desktop</span>
          </button>
        </aside>

        {/* Right TV Deck + Content Stage */}
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          {!isOnline && (
            <div
              role="status"
              className="flex items-center justify-center gap-2 rounded-xl border border-amber-500/40 bg-amber-950/50 px-4 py-2 text-xs font-semibold text-amber-200"
            >
              <WifiOff className="h-4 w-4 shrink-0" />
              <span>Offline Mode Active — Cached & Saved Songs Ready</span>
            </div>
          )}

          {/* Lightweight Top TV Deck (Zero Canvas / Zero Blur) */}
          <section
            data-testid="firestick-tv-deck"
            aria-label="Firestick Audio Deck"
            className="rounded-2xl border border-slate-800 bg-[#0F172A] p-4"
          >
            <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
              <div className="flex min-w-0 items-center gap-3.5">
                <img
                  src={currentTrack?.artworkUrl || '/pwa-192x192.png'}
                  alt={currentTrack ? `${currentTrack.title} cover` : 'Skytunes cover'}
                  className="h-14 w-14 shrink-0 rounded-xl bg-slate-900 object-cover ring-1 ring-slate-700"
                />
                <div className="min-w-0">
                  <div className="truncate font-display text-lg font-bold text-slate-50">
                    {currentTrack ? currentTrack.title : 'Ready to Play on Firestick'}
                  </div>
                  <div className="truncate text-sm text-slate-300">
                    {currentTrack
                      ? `${currentTrack.artist} • ${currentTrack.folderName || 'Library'}`
                      : 'Select any song below with your Fire TV remote'}
                  </div>
                </div>
              </div>

              {/* Large D-pad Transport Controls */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={onToggleShuffle}
                  aria-label={`Shuffle: ${shuffleMode}`}
                  className={`flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border text-xs font-semibold ${
                    shuffleMode === 'smart'
                      ? 'neon-bg border-transparent'
                      : shuffleMode === 'shuffle'
                        ? 'border-cyan-400/50 bg-[#16223B] neon-text'
                        : 'border-slate-700 bg-[#131D33] text-slate-300'
                  }`}
                >
                  {shuffleMode === 'smart' ? (
                    <Sparkles className="h-4 w-4" />
                  ) : (
                    <Shuffle className="h-4 w-4" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={onPrev}
                  aria-label="Previous track"
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-700 bg-[#131D33] text-slate-100 hover:bg-slate-800"
                >
                  <SkipBack className="h-5 w-5" />
                </button>

                <button
                  type="button"
                  onClick={onTogglePlay}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                  className="neon-bg flex min-h-[44px] min-w-[60px] items-center justify-center rounded-xl px-4 font-bold"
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
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-700 bg-[#131D33] text-slate-100 hover:bg-slate-800"
                >
                  <SkipForward className="h-5 w-5" />
                </button>

                <button
                  type="button"
                  onClick={onCycleRepeat}
                  aria-label={`Repeat: ${repeat}`}
                  className={`flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border ${
                    repeat !== 'off'
                      ? 'border-cyan-400/50 bg-[#16223B] neon-text'
                      : 'border-slate-700 bg-[#131D33] text-slate-300'
                  }`}
                >
                  {repeat === 'one' ? (
                    <Repeat1 className="h-4 w-4" />
                  ) : (
                    <Repeat className="h-4 w-4" />
                  )}
                </button>

                {currentTrack && (
                  <button
                    type="button"
                    onClick={() => onToggleFavorite(currentTrack.id)}
                    aria-label="Toggle favorite"
                    className={`flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border ${
                      isCurrentFavorite
                        ? 'border-rose-500/50 bg-rose-950/50 text-rose-400'
                        : 'border-slate-700 bg-[#131D33] text-slate-300'
                    }`}
                  >
                    <Heart className={`h-4 w-4 ${isCurrentFavorite ? 'fill-current' : ''}`} />
                  </button>
                )}

                <button
                  type="button"
                  onClick={onOpenLyrics}
                  aria-label="Lyrics"
                  className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-700 bg-[#131D33] px-3 text-xs font-semibold text-slate-200 hover:bg-slate-800"
                >
                  <AlignLeft className="h-4 w-4" />
                  <span>Lyrics</span>
                </button>

                <button
                  type="button"
                  onClick={onOpenQueue}
                  aria-label="Queue"
                  className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-700 bg-[#131D33] px-3 text-xs font-semibold text-slate-200 hover:bg-slate-800"
                >
                  <ListMusic className="h-4 w-4" />
                  <span>Queue ({queueCount})</span>
                </button>

                <button
                  type="button"
                  onClick={onToggleMute}
                  aria-label={isMuted ? 'Unmute' : 'Mute'}
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-700 bg-[#131D33] text-slate-200 hover:bg-slate-800"
                >
                  {isMuted || volume === 0 ? (
                    <VolumeX className="h-4 w-4" />
                  ) : (
                    <Volume2 className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            {/* Seek Timeline */}
            <div className="mt-3 flex items-center gap-3">
              <span className="w-12 text-right font-mono text-xs text-slate-300 tabular-nums">
                {formatDuration(currentTime)}
              </span>
              <input
                type="range"
                min={0}
                max={safeDuration || 100}
                value={safeDuration > 0 ? Math.min(currentTime, safeDuration) : 0}
                disabled={!currentTrack || safeDuration === 0}
                onChange={(e) => onSeek(Number(e.target.value))}
                aria-label="Track progress"
                className="skytunes-range flex-1"
              />
              <span className="w-12 font-mono text-xs text-slate-300 tabular-nums">
                {formatDuration(safeDuration)}
              </span>
              <div className="hidden items-center gap-2 sm:flex">
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={isMuted ? 0 : volume}
                  onChange={(e) => onVolumeChange(Number(e.target.value))}
                  aria-label="Volume"
                  className="skytunes-range w-24"
                />
              </div>
            </div>
          </section>

          {/* Tab Stage */}
          {activeTab === 'library' && (
            <section className="flex flex-col gap-3 rounded-2xl border border-slate-800 bg-[#0F172A] p-4">
              {/* Toolbar: Search + Quick Actions */}
              <div className="flex flex-wrap items-center gap-3">
                <div className="relative min-w-[220px] flex-1">
                  <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => onChangeSearchQuery(e.target.value)}
                    placeholder="Filter songs or artists..."
                    className="min-h-[46px] w-full rounded-xl border border-slate-700 bg-[#070B14] pl-10 pr-4 text-sm text-slate-100 placeholder:text-slate-500"
                  />
                </div>

                {visibleTracks.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onSmartShuffle(visibleTracks)}
                    className="neon-bg flex min-h-[46px] items-center gap-2 rounded-xl px-4 text-sm font-semibold"
                  >
                    <Sparkles className="h-4 w-4" />
                    <span>Smart Shuffle</span>
                  </button>
                )}

                {activeFolderObj && visibleTracks.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      onDownloadBatch({
                        scope: 'folder',
                        label: activeFolderObj.name,
                        tracks: visibleTracks,
                      })
                    }
                    className="flex min-h-[46px] items-center gap-2 rounded-xl border border-slate-700 bg-[#131D33] px-4 text-sm font-semibold text-slate-100 hover:bg-slate-800"
                  >
                    <Download className="h-4 w-4" />
                    <span>Save Folder</span>
                  </button>
                )}

                {tracks.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      onDownloadBatch({
                        scope: 'library',
                        label: 'Full Library',
                        tracks,
                      })
                    }
                    className="flex min-h-[46px] items-center gap-2 rounded-xl border border-slate-700 bg-[#131D33] px-4 text-sm font-semibold text-slate-100 hover:bg-slate-800"
                  >
                    <Download className="h-4 w-4" />
                    <span>Save All ({tracks.length})</span>
                  </button>
                )}
              </div>

              {/* Folder Filter Strip */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onChangeFolderId('all')}
                  className={`min-h-[42px] rounded-xl px-4 text-xs font-semibold ${
                    activeFolderId === 'all'
                      ? 'neon-bg'
                      : 'border border-slate-700 bg-[#131D33] text-slate-200'
                  }`}
                >
                  All Songs ({tracks.length})
                </button>
                {folders.map((folder) => (
                  <button
                    key={folder.id}
                    type="button"
                    onClick={() => onChangeFolderId(folder.id)}
                    className={`min-h-[42px] rounded-xl px-4 text-xs font-semibold ${
                      activeFolderId === folder.id
                        ? 'neon-bg'
                        : 'border border-slate-700 bg-[#131D33] text-slate-200'
                    }`}
                  >
                    {folder.name} ({folder.trackCount})
                  </button>
                ))}
              </div>

              {/* Optional Quick Playlist Add Strip */}
              {playlistPickerTrack && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-500/40 bg-[#131D33] px-4 py-3">
                  <div className="text-sm font-semibold text-slate-100">
                    Add &ldquo;{playlistPickerTrack.title}&rdquo; to playlist:
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {playlists.map((pl) => (
                      <button
                        key={pl.id}
                        type="button"
                        onClick={() => {
                          onAddTrackToPlaylist(pl.id, playlistPickerTrack.id);
                          setPlaylistPickerTrack(null);
                        }}
                        className="neon-bg min-h-[40px] rounded-lg px-3 text-xs font-semibold"
                      >
                        + {pl.name}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        onAddToQueue(playlistPickerTrack);
                        setPlaylistPickerTrack(null);
                      }}
                      className="min-h-[40px] rounded-lg border border-slate-600 bg-slate-800 px-3 text-xs font-semibold text-slate-100"
                    >
                      + Up Next Queue
                    </button>
                    <button
                      type="button"
                      onClick={() => setPlaylistPickerTrack(null)}
                      className="min-h-[40px] rounded-lg border border-slate-700 px-3 text-xs text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* Bounded Scrollable TV Song List Box */}
              <div
                data-testid="firestick-track-list"
                className="skytunes-scroll h-[calc(100vh-330px)] min-h-[280px] max-h-[540px] overflow-y-auto rounded-xl border border-slate-800 bg-[#070B14] p-2"
              >
                {visibleTracks.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
                    <p className="text-base font-medium text-slate-300">
                      {tracks.length === 0
                        ? 'No tracks mounted yet.'
                        : 'No songs matched your current search.'}
                    </p>
                    {tracks.length === 0 && (
                      <button
                        type="button"
                        onClick={() => onSwitchTab('extractor')}
                        className="neon-bg min-h-[46px] rounded-xl px-5 text-sm font-semibold"
                      >
                        Go to Import Tab
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    {visibleTracks.map((track, idx) => {
                      const active = currentTrack?.id === track.id;
                      const isFav = favoriteTrackIds.includes(track.id);
                      const isCached = cachedSet.has(track.id);
                      return (
                        <div
                          key={track.id}
                          className={`skytunes-fast-row flex items-center justify-between gap-3 rounded-xl border px-3 py-2 ${
                            active
                              ? 'border-cyan-400/60 bg-[#142038]'
                              : 'border-slate-800/90 bg-[#0F172A]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => onPlayTrack(track, visibleTracks)}
                            className="flex min-h-[48px] min-w-0 flex-1 items-center gap-3 text-left"
                          >
                            <span className="w-7 shrink-0 text-center font-mono text-xs text-slate-400 tabular-nums">
                              {idx + 1}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-base font-semibold text-slate-50">
                                {track.title}
                              </div>
                              <div className="truncate text-xs text-slate-300">
                                {track.artist} • {track.folderName}
                                {isCached ? ' • Cached' : ''}
                              </div>
                            </div>
                          </button>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <span className="hidden w-12 text-right font-mono text-xs text-slate-400 tabular-nums sm:inline">
                              {track.durationSec > 0
                                ? formatDuration(track.durationSec)
                                : '--:--'}
                            </span>
                            <button
                              type="button"
                              aria-label={`Favorite ${track.title}`}
                              onClick={() => onToggleFavorite(track.id)}
                              className={`flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border ${
                                isFav
                                  ? 'border-rose-500/50 bg-rose-950/50 text-rose-400'
                                  : 'border-slate-700 bg-[#131D33] text-slate-300'
                              }`}
                            >
                              <Heart className={`h-4 w-4 ${isFav ? 'fill-current' : ''}`} />
                            </button>
                            <button
                              type="button"
                              aria-label={`Add ${track.title} to playlist or queue`}
                              onClick={() => setPlaylistPickerTrack(track)}
                              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-700 bg-[#131D33] text-slate-200 hover:bg-slate-800"
                            >
                              <ListPlus className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Save ${track.title}`}
                              onClick={() => onDownloadTrack(track)}
                              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-700 bg-[#131D33] text-slate-200 hover:bg-slate-800"
                            >
                              <Download className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
          )}

          {activeTab === 'playlists' && (
            <section className="grid gap-4 rounded-2xl border border-slate-800 bg-[#0F172A] p-4 lg:grid-cols-[280px_1fr]">
              {/* Left Playlist Picker Box */}
              <div className="skytunes-scroll flex max-h-[540px] flex-col gap-2 overflow-y-auto rounded-xl border border-slate-800 bg-[#070B14] p-2.5">
                <div className="px-2 py-1 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Smart & Saved Playlists
                </div>
                {smartPlaylists.map((sp) => {
                  const selected = selectedPlaylistId === sp.id;
                  return (
                    <button
                      key={sp.id}
                      type="button"
                      onClick={() => onSelectPlaylistId(sp.id)}
                      className={`flex min-h-[48px] items-center justify-between rounded-xl px-3.5 text-left text-sm font-semibold ${
                        selected
                          ? 'neon-bg'
                          : 'border border-slate-800 bg-[#0F172A] text-slate-200'
                      }`}
                    >
                      <span className="truncate">{sp.name}</span>
                      <span className="ml-2 font-mono text-xs tabular-nums">
                        {sp.tracks.length}
                      </span>
                    </button>
                  );
                })}
                {playlists.map((pl) => {
                  const selected = activeUserPlaylist?.id === pl.id && !activeSmart;
                  return (
                    <button
                      key={pl.id}
                      type="button"
                      onClick={() => onSelectPlaylistId(pl.id)}
                      className={`flex min-h-[48px] items-center justify-between rounded-xl px-3.5 text-left text-sm font-semibold ${
                        selected
                          ? 'neon-bg'
                          : 'border border-slate-800 bg-[#0F172A] text-slate-200'
                      }`}
                    >
                      <span className="truncate">{pl.name}</span>
                      <span className="ml-2 font-mono text-xs tabular-nums">
                        {pl.trackIds.length}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Right Playlist Tracks Box */}
              <div className="flex min-w-0 flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-lg font-bold text-slate-50">
                      {activePlaylistName}
                    </h2>
                    <p className="text-xs text-slate-400">
                      {activePlaylistTracks.length} songs ready on Firestick
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {activePlaylistTracks.length > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            onPlayTrack(activePlaylistTracks[0], activePlaylistTracks)
                          }
                          className="neon-bg flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-xs font-semibold"
                        >
                          <Play className="h-4 w-4 fill-current" />
                          <span>Play All</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onSmartShuffle(activePlaylistTracks)}
                          className="flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-700 bg-[#131D33] px-4 text-xs font-semibold text-slate-100"
                        >
                          <Sparkles className="h-4 w-4" />
                          <span>Shuffle</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onDownloadBatch({
                              scope: 'playlist',
                              label: activePlaylistName,
                              tracks: activePlaylistTracks,
                            })
                          }
                          className="flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-700 bg-[#131D33] px-4 text-xs font-semibold text-slate-100"
                        >
                          <Download className="h-4 w-4" />
                          <span>Save Offline</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div
                  data-testid="firestick-playlist-tracks"
                  className="skytunes-scroll h-[calc(100vh-330px)] min-h-[260px] max-h-[480px] overflow-y-auto rounded-xl border border-slate-800 bg-[#070B14] p-2"
                >
                  {activePlaylistTracks.length === 0 ? (
                    <div className="flex h-full items-center justify-center p-6 text-sm text-slate-400">
                      This playlist has no songs yet.
                    </div>
                  ) : (
                    <div className="flex flex-col gap-1.5">
                      {activePlaylistTracks.map((track, idx) => {
                        const active = currentTrack?.id === track.id;
                        return (
                          <div
                            key={`${track.id}-${idx}`}
                            className={`skytunes-fast-row flex items-center justify-between gap-3 rounded-xl border px-3 py-2 ${
                              active
                                ? 'border-cyan-400/60 bg-[#142038]'
                                : 'border-slate-800/90 bg-[#0F172A]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => onPlayTrack(track, activePlaylistTracks)}
                              className="flex min-h-[48px] min-w-0 flex-1 items-center gap-3 text-left"
                            >
                              <span className="w-7 shrink-0 text-center font-mono text-xs text-slate-400 tabular-nums">
                                {idx + 1}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="truncate text-base font-semibold text-slate-50">
                                  {track.title}
                                </div>
                                <div className="truncate text-xs text-slate-300">
                                  {track.artist}
                                </div>
                              </div>
                            </button>
                            {!activeSmart && activeUserPlaylist && (
                              <button
                                type="button"
                                aria-label={`Remove ${track.title} from playlist`}
                                onClick={() =>
                                  onRemoveTrackFromPlaylist(activeUserPlaylist.id, idx)
                                }
                                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-700 bg-[#131D33] text-slate-300 hover:text-rose-400"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}

          {activeTab === 'extractor' && (
            <div className="skytunes-scroll max-h-[calc(100vh-200px)] overflow-y-auto pr-1">
              <ExtractorView
                foldersCount={folders.length}
                tracksCount={tracks.length}
                isAddingFolder={isAddingFolder}
                isPickingDrive={isPickingDrive}
                folderError={folderError}
                onAddPublicFolder={onAddPublicFolder}
                onOpenGooglePicker={onOpenGooglePicker}
                onPickWebLocalFolder={onPickWebLocalFolder}
                onOpenLibrary={() => onSwitchTab('library')}
              />
            </div>
          )}

          {activeTab === 'activity' && (
            <div className="skytunes-scroll max-h-[calc(100vh-200px)] overflow-y-auto pr-1">
              <ActivityView
                tracks={tracks}
                favoriteTrackIds={favoriteTrackIds}
                history={history}
                stats={stats}
                onPlayTrack={onPlayTrack}
                onClearHistory={onClearHistory}
                onRemoveTrackIds={onRemoveTrackIds}
              />
            </div>
          )}

          {activeTab === 'settings' && (
            <div className="skytunes-scroll max-h-[calc(100vh-200px)] overflow-y-auto pr-1">
              <SettingsView
                settings={settings}
                onUpdateSettings={onUpdateSettings}
                onApplyEqPreset={onApplyEqPreset}
                onSaveCustomEqPreset={onSaveCustomEqPreset}
                onDeleteCustomEqPreset={onDeleteCustomEqPreset}
                onResetSettings={onResetSettings}
                streamCacheStats={streamCacheStats}
                onClearStreamCache={onClearStreamCache}
                detectedOutput={detectedOutput}
                spatializerStatus={spatializerStatus}
                nativeEqHardware={nativeEqHardware}
                activeTrackSpecs={activeTrackSpecs}
                visualizerPermissionGranted={visualizerPermissionGranted}
                onRequestVisualizerPermission={onRequestVisualizerPermission}
                onRescanAudioOutput={onRescanAudioOutput}
                onOpenCast={onOpenCast}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
