export type AppTab = 'home' | 'library' | 'search' | 'playlists' | 'extractor' | 'activity' | 'settings';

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

export type LibraryStorageScope = 'all' | 'device' | 'cloud';

export type VisualizerStyle = 'bars' | 'wave' | 'mirror';

export type AudioOutputRoute = 'speaker' | 'bluetooth' | 'headphones';

export type DetectedAudioOutputType = AudioOutputRoute;

export type AudioOutputTarget = 'auto' | AudioOutputRoute;

export interface AudioOutputStatus {
  type: DetectedAudioOutputType;
  label: string;
  isWiredHeadset: boolean;
  isBluetoothA2dp: boolean;
}

export interface AudioOutputProfile {
  eqEnabled: boolean;
  activeEqPresetId: string;
  eqGains: number[];
  eqPreampDb: number;
  bassBoostStrength: number; // 0 to 1000
  virtualizerStrength: number; // 0 to 1000
  volumeNormalization: boolean;
  spatializerEnabled: boolean;
  headTrackingEnabled: boolean;
}

export interface SpatializerStatus {
  apiAvailable: boolean;
  available: boolean;
  enabled: boolean;
  headTrackerAvailable: boolean;
  headTrackingEnabled: boolean;
  immersiveLevel: 'none' | 'other';
  reason: string;
}

export interface NativeEqHardwareInfo {
  bandCount: number;
  minDb: number;
  maxDb: number;
  centerFreqsHz: number[];
  bandLevelsDb?: number[];
}

export interface TrackAudioSpecs {
  codec?: string;
  container?: string;
  bitrateKbps?: number;
  sampleRateHz?: number;
  channels?: number;
  replayGainDb?: number;
  replayGainPeak?: number;
}

export type YtDlpFormat = 'mp3' | 'm4a' | 'flac' | 'opus' | 'wav';

export type YtDlpBitrate = '320' | '256' | '192' | '128';

export interface DriveFolderSource {
  id: string;
  name: string;
  url: string;
  localTreeUri?: string;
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
  sourceType: 'drive-public' | 'station-relay' | 'drive-picker' | 'local-folder';
  driveFileId?: string;
  addedAt?: string;
  lyricsQuery?: string;
  audioSpecs?: TrackAudioSpecs;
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
  crossfadeSeconds: number; // 0 to 12 (0 = gapless)
  streamQuality: StreamQuality;
  lowPowerBackground: boolean;
  volumeNormalization: boolean;
  streamCacheEnabled: boolean;
  streamCacheLimitMb: number; // 50 to 500 MB max
  eqEnabled: boolean;
  activeEqPresetId: string;
  eqGains: number[];
  eqPreampDb: number; // -12 to +12 dB
  stereoBalance: number; // -1 (Left) to +1 (Right)
  playbackRate: number; // 0.5 to 2.0
  visualizerStyle: VisualizerStyle;
  customEqPresets: EqPreset[];
  firestickMode: boolean;
  bassBoostStrength: number; // 0 to 1000
  virtualizerStrength: number; // 0 to 1000
  spatializerEnabled: boolean;
  headTrackingEnabled: boolean;
  perOutputMemoryEnabled: boolean;
  audioOutputTarget: AudioOutputTarget;
  perOutputProfiles: Partial<Record<AudioOutputRoute, AudioOutputProfile>>;
}

export interface StreamCacheStats {
  totalBytes: number;
  trackCount: number;
  cachedTrackIds: string[];
}

export interface BatchDownloadRequest {
  scope: 'library' | 'folder' | 'playlist';
  label: string;
  tracks: Track[];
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

export type ConversionPathUsed = 'server' | 'phone' | 'skipped';

export interface ConverterServerConfigStatus {
  configured: boolean;
  serverUrl: string;
  hasAuthToken: boolean;
  maskedToken: string;
  updatedAt?: number;
  note?: string;
}

export type ConversionEngineUsed = 'yt-dlp' | 'ytmate-fallback' | 'server' | 'skipped';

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
  pathUsed?: ConversionPathUsed;
  engineUsed?: ConversionEngineUsed;
  engineVersion?: string;
  primaryFailureReason?: string;
  durationMs?: number;
  serverFailureReason?: string;
  alreadyDownloaded?: boolean;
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
  status: 'resolving' | 'running' | 'paused' | 'completed' | 'error' | 'cancelled';
  overallPercent: number;
  currentSpeed: string;
  stageLabel: string;
  currentIndex?: number;
  consecutiveServerFailures?: number;
  phoneOnlyRemainder?: boolean;
  circuitBreakerNote?: string;
  serverConfigured?: boolean;
  items: YtDlpTrackItem[];
  error?: string;
}

export interface YtDlpEngineInfo {
  ok: boolean;
  version: string;
  ytdlpVersion?: string;
  youtubedlAndroidVersion?: string;
  initialized?: boolean;
  initializing?: boolean;
  latestVersion?: string | null;
  updateAvailable?: boolean;
  mode: 'skytunes-engine' | 'android-native' | 'remote-relay' | 'yt-dlp';
  fallbackEngine?: string;
  ffmpegAvailable: boolean;
  canAutoUpdate: boolean;
  supportedFormats: YtDlpFormat[];
  relayUrl?: string;
  serverConfigured?: boolean;
  updatedAt?: string;
  lastUpdatedAt?: string;
  lastUpdatedMs?: number;
  lastUpdateStatus?: string;
  note?: string;
}

export interface YtDlpUpdateResult {
  ok: boolean;
  updated: boolean;
  previousVersion: string;
  currentVersion: string;
  lastUpdatedAt?: string;
  lastUpdatedMs?: number;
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
