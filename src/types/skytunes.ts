export type AppTab = 'library' | 'playlists' | 'extractor' | 'activity' | 'settings';

export type ThemeMode = 'auto' | 'dark' | 'light';

export type StreamQuality = 'lossless' | 'high' | 'balanced';

export type RepeatMode = 'off' | 'all' | 'one';

export type ShuffleMode = 'off' | 'shuffle' | 'smart';

export type LibrarySortMode =
  | 'default'
  | 'title-asc'
  | 'artist-asc'
  | 'date-added'
  | 'most-played'
  | 'duration-desc';

export type YtDlpFormat = 'mp3' | 'm4a' | 'flac' | 'opus' | 'wav';

export type YtDlpBitrate = '320' | '256' | '192' | '128';

export interface DriveFolderSource {
  id: string;
  name: string;
  url: string;
  isBuiltin?: boolean;
  isSessionOnly?: boolean;
  addedAt: string;
  trackCount: number;
  lastSyncedAt?: string;
  error?: string;
}

export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string;
  durationSec: number;
  fileName: string;
  sizeLabel: string;
  mimeType: string;
  folderId: string;
  folderName: string;
  streamUrl: string;
  downloadUrl: string;
  artworkUrl: string;
  sourceType: 'drive-public' | 'station-relay' | 'drive-picker';
  driveFileId?: string;
  addedAt?: string;
}

export interface Playlist {
  id: string;
  name: string;
  description: string;
  trackIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface EqPreset {
  id: string;
  name: string;
  gains: number[]; // 10 bands in dB (-12 to +12)
  isCustom?: boolean;
}

export interface NeonPreset {
  id: string;
  name: string;
  hex: string;
}

export interface SkytunesSettings {
  themeMode: ThemeMode;
  neonColorHex: string;
  pulseSpeed: number; // 0 to 3.0 (0 = static)
  crossfadeSeconds: number; // 0 to 12
  streamQuality: StreamQuality;
  lowPowerBackground: boolean;
  volumeNormalization: boolean;
  eqEnabled: boolean;
  activeEqPresetId: string;
  eqGains: number[];
  customEqPresets: EqPreset[];
}

export interface SleepTimerState {
  mode: 'off' | 'duration' | 'end-of-song';
  endsAtMs: number | null;
  durationMin: number | null;
  fadeOut: boolean;
}

export interface PlayHistoryEntry {
  id: string;
  trackId: string;
  title: string;
  artist: string;
  album: string;
  folderName: string;
  artworkUrl: string;
  playedAt: string;
}

export interface ListeningStats {
  totalListeningSec: number;
  trackPlayCounts: Record<string, number>;
  trackListeningSec: Record<string, number>;
  artistListeningSec: Record<string, number>;
  dailyListeningSec: Record<string, number>;
}

export interface SyncedLyricLine {
  timeSec: number;
  text: string;
}

export interface LyricsResult {
  found: boolean;
  trackName: string;
  artistName: string;
  syncedLines: SyncedLyricLine[];
  plainLyrics: string;
  instrumental?: boolean;
  source: 'lrclib';
}

export interface YtDlpTrackItem {
  index: number;
  title: string;
  url: string;
  durationSec?: number;
  status: 'queued' | 'downloading' | 'converting' | 'uploading' | 'completed' | 'error';
  percent: number;
  speed: string;
  eta: string;
  downloadReadyUrl?: string;
  driveFileId?: string;
  driveWebLink?: string;
  fileName?: string;
  actualFormat?: string;
  autoSaved?: boolean;
  error?: string;
}

export interface YtDlpBatchJob {
  jobId: string;
  sourceUrl: string;
  format: YtDlpFormat;
  bitrate: YtDlpBitrate;
  destination: 'google-drive' | 'direct-download';
  targetFolderId?: string;
  targetFolderName?: string;
  status: 'resolving' | 'running' | 'completed' | 'error' | 'cancelled';
  overallPercent: number;
  currentSpeed: string;
  stageLabel: string;
  items: YtDlpTrackItem[];
  error?: string;
}

export interface YtDlpEngineInfo {
  ok: boolean;
  version: string;
  latestVersion?: string | null;
  updateAvailable?: boolean;
  mode: 'skytunes-engine' | 'android-native' | 'remote-relay' | 'yt-dlp';
  ffmpegAvailable: boolean;
  canAutoUpdate: boolean;
  supportedFormats: YtDlpFormat[];
  relayUrl?: string;
  updatedAt?: string;
  note?: string;
}

export interface YtDlpUpdateResult {
  ok: boolean;
  updated: boolean;
  previousVersion: string;
  currentVersion: string;
  mode: 'skytunes-engine' | 'android-native' | 'remote-relay' | 'yt-dlp';
  message: string;
  error?: string;
}

export interface DriveFolderItem {
  id: string;
  name: string;
}

export interface ApkReleaseInfo {
  available: boolean;
  versionName?: string;
  versionCode?: number;
  sizeBytes?: number;
  updatedAt?: string;
  fileName?: string;
  downloadUrl?: string;
  absoluteDownloadUrl?: string;
  browserUrl?: string;
  directReachable?: boolean;
}
