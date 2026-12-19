import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BatteryCharging,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  EyeOff,
  Gauge,
  KeyRound,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Server,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Smartphone,
  Trash2,
  Tv,
  Volume2,
  Cast,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { detectFirestickDevice } from '../utils/firestickMode';
import { AudioEffectsCard } from './AudioEffectsCard';
import { SettingsSelect } from './SettingsSelect';
import type {
  ApkReleaseInfo,
  AudioOutputStatus,
  ConverterServerConfigStatus,
  EqPreset,
  NativeEqHardwareInfo,
  SkytunesSettings,
  SpatializerStatus,
  StreamCacheStats,
  StreamQuality,
  ThemeMode,
  TrackAudioSpecs,
  VisualizerStyle,
  YtDlpEngineInfo,
  YtDlpUpdateResult,
} from '../types/skytunes';
import {
  DEFAULT_EQ_PRESETS,
  EQ_BANDS,
  NEON_PRESETS,
  PLAYBACK_RATES,
  applyToneTripletToGains,
  clampEqGain,
  clampPlaybackRate,
  clampStereoBalance,
  computeEqCurvePoints,
  computeEqHeadroomStatus,
  computeToneTripletFromGains,
  getEqPresetDisplayName,
  svgYToEqGain,
} from '../utils/audioMath';
import {
  formatCacheSizeMb,
  MAX_STREAM_CACHE_MB,
  MIN_STREAM_CACHE_MB,
} from '../utils/streamCache';

import type { VisualizerPermissionStatus } from '../utils/visualizerPermission';

interface SettingsViewProps {
  settings: SkytunesSettings;
  onUpdateSettings: (patch: Partial<SkytunesSettings>) => void;
  onApplyEqPreset: (preset: EqPreset) => void;
  onSaveCustomEqPreset: (name: string) => void;
  onDeleteCustomEqPreset: (id: string) => void;
  onResetSettings: () => void;
  streamCacheStats?: StreamCacheStats;
  onClearStreamCache?: () => Promise<void>;
  detectedOutput?: AudioOutputStatus;
  spatializerStatus?: SpatializerStatus;
  nativeEqHardware?: NativeEqHardwareInfo | null;
  activeTrackSpecs?: TrackAudioSpecs | null;
  visualizerPermissionGranted?: boolean;
  visualizerPermissionStatus?: VisualizerPermissionStatus;
  onRequestVisualizerPermission?: () => void;
  onOpenAppSettings?: () => void;
  onRescanAudioOutput?: () => Promise<AudioOutputStatus>;
  onOpenCast?: () => void;
  onGoToImport?: () => void;
  onOpenActivity?: () => void;
}

const SettingsViewComponent: React.FC<SettingsViewProps> = ({
  settings,
  onUpdateSettings,
  onApplyEqPreset,
  onSaveCustomEqPreset,
  onDeleteCustomEqPreset,
  onResetSettings,
  streamCacheStats = { totalBytes: 0, trackCount: 0, cachedTrackIds: [] },
  onClearStreamCache,
  detectedOutput = {
    type: 'speaker',
    label: 'Device Speakers',
    isWiredHeadset: false,
    isBluetoothA2dp: false,
  },
  spatializerStatus,
  nativeEqHardware,
  activeTrackSpecs,
  visualizerPermissionGranted = false,
  visualizerPermissionStatus,
  onRequestVisualizerPermission,
  onOpenAppSettings,
  onRescanAudioOutput,
  onOpenCast,
  onGoToImport,
  onOpenActivity,
}) => {
  const [presetName, setPresetName] = useState('');
  const [presetError, setPresetError] = useState<string | null>(null);
  const [showIOSModal, setShowIOSModal] = useState(false);
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  const [isBatteryIgnored, setIsBatteryIgnored] = useState<boolean>(() => {
    try {
      return Boolean(window.SkytunesAndroidBridge?.isBatteryOptimizationIgnored?.());
    } catch {
      return false;
    }
  });
  const [batteryNotice, setBatteryNotice] = useState<string | null>(null);

  const [installedApkInfo] = useState<{ versionName: string; versionCode: number } | null>(() => {
    try {
      const raw = window.SkytunesAndroidBridge?.getInstalledAppVersion?.();
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { versionName?: string; versionCode?: number };
      if (!parsed.versionName) return null;
      return {
        versionName: parsed.versionName,
        versionCode: Number(parsed.versionCode || 0),
      };
    } catch {
      return null;
    }
  });
  const [latestApkInfo, setLatestApkInfo] = useState<ApkReleaseInfo | null>(null);
  const [nativeApkInfo, setNativeApkInfo] = useState<(ApkReleaseInfo & { abi?: string; zeroWebView?: boolean }) | null>(null);
  const [isDownloadingNativeApk, setIsDownloadingNativeApk] = useState(false);
  const [nativeDownloadPct, setNativeDownloadPct] = useState<number | null>(null);
  const [nativeApkNotice, setNativeApkNotice] = useState<string | null>(null);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [isDownloadingApk, setIsDownloadingApk] = useState(false);
  const [apkNotice, setApkNotice] = useState<string | null>(null);
  const [downloadProgressPct, setDownloadProgressPct] = useState<number | null>(null);
  const [showDownloadFallback, setShowDownloadFallback] = useState(false);
  const [showAdvancedEq, setShowAdvancedEq] = useState(false);
  const [showAudioDetails, setShowAudioDetails] = useState(false);
  const [showAppearanceDetails, setShowAppearanceDetails] = useState(false);
  const [settingsCategory, setSettingsCategory] = useState<
    'all' | 'effects' | 'eq' | 'playback' | 'changelog'
  >('all');

  const isEmbeddedIframe = useMemo(() => {
    try {
      return typeof window !== 'undefined' && window.self !== window.top;
    } catch {
      return true;
    }
  }, []);

  const fireTvDetected = useMemo(() => {
    try {
      const nativeTv = Boolean(window.SkytunesAndroidBridge?.isFireTvDevice?.());
      return detectFirestickDevice(undefined, nativeTv);
    } catch {
      return detectFirestickDevice();
    }
  }, []);

  const effectiveVersionName = latestApkInfo?.versionName || installedApkInfo?.versionName || '1.6.11';
  const effectiveVersionCode = latestApkInfo?.versionCode ?? installedApkInfo?.versionCode ?? 38;
  const [clearingCache, setClearingCache] = useState(false);

  // yt-dlp engine version & manual update state (read-only on Settings open; never blocks startup)
  const [ytDlpInfo, setYtDlpInfo] = useState<YtDlpEngineInfo | null>(null);
  const [isUpdatingYtDlp, setIsUpdatingYtDlp] = useState(false);
  const [ytDlpNotice, setYtDlpNotice] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  // Server-First Converter Endpoint state (encrypted on-device, never baked into APK)
  const [serverConfig, setServerConfig] = useState<ConverterServerConfigStatus>({
    configured: false,
    serverUrl: '',
    hasAuthToken: false,
    maskedToken: '',
  });
  const [serverUrlDraft, setServerUrlDraft] = useState('');
  const [serverTokenDraft, setServerTokenDraft] = useState('');
  const [showServerToken, setShowServerToken] = useState(false);
  const [isSavingServerCfg, setIsSavingServerCfg] = useState(false);
  const [isTestingServerCfg, setIsTestingServerCfg] = useState(false);
  const [serverCfgNotice, setServerCfgNotice] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const effectiveFileName =
    latestApkInfo?.fileName || `Skytunes-v${effectiveVersionName}.apk`;
  const directApkHref =
    latestApkInfo?.downloadUrl || `/api/mobile/skytunes.apk?v=${effectiveVersionCode}`;
  const absoluteApkHref =
    latestApkInfo?.absoluteDownloadUrl ||
    (typeof window !== 'undefined'
      ? `${window.location.origin}${directApkHref}`
      : directApkHref);
  const installPageHref = `/api/mobile/install?v=${effectiveVersionCode}&t=${latestApkInfo?.updatedAt ? encodeURIComponent(latestApkInfo.updatedAt) : effectiveVersionCode}`;

  const fetchLatestApkInfo = useCallback(async (manualCheck = false): Promise<ApkReleaseInfo | null> => {
    if (manualCheck) {
      setIsCheckingUpdate(true);
    }
    try {
      const res = await fetch(`/api/mobile/apk-info?t=${Date.now()}`, {
        cache: 'no-store',
      });
      if (!res.ok) {
        if (manualCheck) {
          setApkNotice('Could not reach the release server right now. You can still share or back up your installed APK.');
        }
        return null;
      }
      const data = (await res.json()) as ApkReleaseInfo;
      setLatestApkInfo(data);
      if (manualCheck) {
        if (installedApkInfo && data.versionCode && data.versionCode > installedApkInfo.versionCode) {
          setApkNotice(`Update available: Skytunes v${data.versionName} (build ${data.versionCode}) is ready to install.`);
        } else if (installedApkInfo && data.versionCode) {
          setApkNotice(`You are up to date on Skytunes v${installedApkInfo.versionName} (build ${installedApkInfo.versionCode}).`);
        } else if (data.versionName) {
          setApkNotice(`Latest release verified: Skytunes v${data.versionName} (build ${data.versionCode}).`);
        }
      }
      return data;
    } catch {
      if (manualCheck) {
        setApkNotice('Update check failed — verify internet connection and try again.');
      }
      return null;
    } finally {
      if (manualCheck) {
        setIsCheckingUpdate(false);
      }
    }
  }, [installedApkInfo]);

  useEffect(() => {
    void fetchLatestApkInfo(false);
    void (async () => {
      try {
        const res = await fetch(`/api/mobile/native-apk-info?t=${Date.now()}`, { cache: 'no-store' });
        if (res.ok) {
          const data = (await res.json()) as ApkReleaseInfo & { abi?: string; zeroWebView?: boolean };
          if (data.available) setNativeApkInfo(data);
        }
      } catch {
        // ignore
      }
    })();
  }, [fetchLatestApkInfo]);

  const handleDownloadNativeApk = async () => {
    if (isDownloadingNativeApk) return;
    setIsDownloadingNativeApk(true);
    setNativeDownloadPct(0);
    setNativeApkNotice('Connecting to release server for SkyTunes v2.0.0-native.apk...');
    try {
      const infoRes = await fetch(`/api/mobile/native-apk-info?t=${Date.now()}`, {
        credentials: 'include',
        cache: 'no-store',
      });
      if (!infoRes.ok) throw new Error(`HTTP ${infoRes.status}`);
      const info = (await infoRes.json()) as ApkReleaseInfo & { abi?: string; recommendedChunkBytes?: number };
      if (!info.available || !info.sizeBytes) {
        throw new Error('Native APK not available on server.');
      }
      setNativeApkInfo(info);
      const totalSize = info.sizeBytes;
      const chunkBytes = Math.min(Math.max(info.recommendedChunkBytes || 8 * 1024 * 1024, 1024 * 1024), 12 * 1024 * 1024);
      const dlUrl = info.downloadUrl || `/api/mobile/skytunes-native.apk?v=${info.versionCode}`;
      const fileName = info.fileName || `SkyTunes-v${info.versionName}.apk`;
      const totalMb = (totalSize / (1024 * 1024)).toFixed(2);
      const chunks: Uint8Array[] = [];
      let received = 0;

      for (let start = 0; start < totalSize; start += chunkBytes) {
        const end = Math.min(totalSize - 1, start + chunkBytes - 1);
        const expectedLen = end - start + 1;
        let part: Uint8Array | null = null;
        let lastErr: unknown = null;
        for (let attempt = 1; attempt <= 3; attempt += 1) {
          try {
            const chunkRes = await fetch(dlUrl, {
              credentials: 'include',
              cache: 'no-store',
              headers: { Range: `bytes=${start}-${end}` },
            });
            if (chunkRes.status !== 206 && chunkRes.status !== 200) {
              throw new Error(`HTTP ${chunkRes.status}`);
            }
            const bytes = new Uint8Array(await chunkRes.arrayBuffer());
            if (chunkRes.status === 206 && bytes.byteLength !== expectedLen) {
              throw new Error(`Truncated chunk (${bytes.byteLength}/${expectedLen})`);
            }
            if (start === 0 && (bytes.byteLength < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b)) {
              throw new Error('Invalid APK archive header');
            }
            part = bytes;
            break;
          } catch (err) {
            lastErr = err;
            await new Promise((r) => setTimeout(r, 400 * attempt));
          }
        }
        if (!part) throw lastErr instanceof Error ? lastErr : new Error('Chunk download failed');
        chunks.push(part);
        received += part.byteLength;
        const pct = Math.min(99, Math.round((received / totalSize) * 100));
        setNativeDownloadPct(pct);
        setNativeApkNotice(
          `Downloading ${fileName}: ${pct}% (${(received / (1024 * 1024)).toFixed(1)} / ${totalMb} MB)...`
        );
      }

      setNativeDownloadPct(100);
      const blob = new Blob(chunks as BlobPart[], { type: 'application/vnd.android.package-archive' });
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = fileName;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        try {
          document.body.removeChild(a);
          URL.revokeObjectURL(objUrl);
        } catch {
          // ignore
        }
      }, 10000);
      setNativeApkNotice(`Saved ${fileName} (${totalMb} MB). Open it on your Galaxy A16 to install.`);
    } catch (err) {
      setNativeApkNotice(
        `Direct download failed (${err instanceof Error ? err.message : 'network error'}). Tap "Open Native Installer Tab" or copy the link below.`
      );
    } finally {
      setIsDownloadingNativeApk(false);
    }
  };

  const handleCopyNativeApkLink = async () => {
    const url =
      nativeApkInfo?.browserUrl ||
      (typeof window !== 'undefined'
        ? `${window.location.origin}/api/mobile/install-native`
        : '/api/mobile/install-native');
    try {
      await navigator.clipboard.writeText(url);
      setNativeApkNotice(`Copied native installer link (${url}). Paste into Chrome on your Galaxy A16.`);
    } catch {
      setNativeApkNotice(`Installer URL: ${url}`);
    }
  };

  const loadServerConfigStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/converter/server-config', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as ConverterServerConfigStatus;
      setServerConfig(data);
      setServerUrlDraft(data.serverUrl || '');
    } catch {
      // ignore if offline
    }
  }, []);

  useEffect(() => {
    void loadServerConfigStatus();
  }, [loadServerConfigStatus]);

  const loadYtDlpInfo = useCallback(async () => {
    try {
      const res = await fetch('/api/converter/version', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as YtDlpEngineInfo;
      setYtDlpInfo(data);
    } catch {
      // ignore if offline
    }
  }, []);

  useEffect(() => {
    void loadYtDlpInfo();
  }, [loadYtDlpInfo]);

  const handleUpdateYtDlpNow = async () => {
    setIsUpdatingYtDlp(true);
    setYtDlpNotice(null);
    try {
      const res = await fetch('/api/converter/update', { method: 'POST' });
      const data = (await res.json()) as YtDlpUpdateResult;
      if (res.ok && data.ok) {
        setYtDlpNotice({
          ok: true,
          message: data.message || `yt-dlp ${data.currentVersion} is up to date.`,
        });
        await loadYtDlpInfo();
      } else {
        setYtDlpNotice({
          ok: false,
          message:
            data.error ||
            data.message ||
            `Update failed (kept yt-dlp ${data.currentVersion || ytDlpInfo?.version || 'current'}).`,
        });
      }
    } catch {
      setYtDlpNotice({
        ok: false,
        message: 'Could not check for yt-dlp update (network error). Kept current version.',
      });
    } finally {
      setIsUpdatingYtDlp(false);
    }
  };

  const ytDlpLastUpdatedLabel = useMemo(() => {
    const raw = ytDlpInfo?.lastUpdatedAt || ytDlpInfo?.updatedAt || '';
    if (!raw) return 'Bundled (not yet updated)';
    const dt = new Date(raw);
    if (Number.isNaN(dt.getTime())) return raw;
    return dt.toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  }, [ytDlpInfo?.lastUpdatedAt, ytDlpInfo?.updatedAt]);

  const handleSaveServerConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingServerCfg(true);
    setServerCfgNotice(null);
    try {
      const res = await fetch('/api/converter/server-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serverUrl: serverUrlDraft.trim(),
          authToken: serverTokenDraft.trim() || undefined,
          keepExistingToken: serverTokenDraft.trim() === '' && serverConfig.hasAuthToken,
        }),
      });
      const data = (await res.json()) as ConverterServerConfigStatus & {
        ok?: boolean;
        error?: string;
      };
      if (!res.ok) {
        setServerCfgNotice({
          ok: false,
          message: data.error || 'Could not save converter server endpoint.',
        });
      } else {
        setServerConfig({
          configured: Boolean(data.configured),
          serverUrl: data.serverUrl || '',
          hasAuthToken: Boolean(data.hasAuthToken),
          maskedToken: data.maskedToken || '',
        });
        setServerTokenDraft('');
        setServerCfgNotice({
          ok: true,
          message: data.configured
            ? 'Converter server endpoint encrypted and saved on-device. Queue will try server first with automatic phone fallback.'
            : 'Cleared server endpoint — conversions will run on-phone.',
        });
      }
    } catch {
      setServerCfgNotice({
        ok: false,
        message: 'Failed to save converter server configuration.',
      });
    } finally {
      setIsSavingServerCfg(false);
    }
  };

  const handleTestServerConfig = async () => {
    setIsTestingServerCfg(true);
    setServerCfgNotice(null);
    try {
      const res = await fetch('/api/converter/server-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serverUrl: serverUrlDraft.trim() || undefined,
          authToken: serverTokenDraft.trim() || undefined,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        message?: string;
        latencyMs?: number;
      };
      setServerCfgNotice({
        ok: Boolean(data.ok),
        message:
          data.message ||
          (data.ok
            ? `Connected directly (${data.latencyMs || 0} ms).`
            : 'Converter server unreachable.'),
      });
    } catch {
      setServerCfgNotice({
        ok: false,
        message: 'Connection test failed — check server URL and internet access.',
      });
    } finally {
      setIsTestingServerCfg(false);
    }
  };

  const handleClearServerConfig = async () => {
    setIsSavingServerCfg(true);
    setServerCfgNotice(null);
    try {
      await fetch('/api/converter/server-config', { method: 'DELETE' });
      setServerConfig({
        configured: false,
        serverUrl: '',
        hasAuthToken: false,
        maskedToken: '',
      });
      setServerUrlDraft('');
      setServerTokenDraft('');
      setServerCfgNotice({
        ok: true,
        message: 'Server endpoint cleared — conversions will run directly on your device.',
      });
    } catch {
      setServerCfgNotice({
        ok: false,
        message: 'Could not clear server endpoint.',
      });
    } finally {
      setIsSavingServerCfg(false);
    }
  };

  useEffect(() => {
    window.__skytunesApkInstallStatus = (statusJson: string) => {
      try {
        const parsed = JSON.parse(statusJson) as { state?: string; message?: string };
        if (parsed.state === 'downloading') {
          setIsDownloadingApk(true);
        } else {
          setIsDownloadingApk(false);
        }
        if (parsed.message) {
          setApkNotice(parsed.message);
        }
      } catch {
        setIsDownloadingApk(false);
      }
    };
    return () => {
      if (window.__skytunesApkInstallStatus) {
        delete window.__skytunesApkInstallStatus;
      }
    };
  }, []);

  const isRunningAndroidApk = Boolean(
    installedApkInfo || window.SkytunesAndroidBridge?.openExternalUrl
  );

  const hasNewerApk = Boolean(
    installedApkInfo &&
      latestApkInfo?.versionCode &&
      latestApkInfo.versionCode > installedApkInfo.versionCode
  );

  const apkSizeLabel = useMemo(() => {
    if (!latestApkInfo?.sizeBytes || latestApkInfo.sizeBytes <= 0) return null;
    return `${(latestApkInfo.sizeBytes / (1024 * 1024)).toFixed(2)} MB`;
  }, [latestApkInfo?.sizeBytes]);

  const handleNativeApkLinkClick = () => {
    setShowDownloadFallback(true);
    setApkNotice(
      isEmbeddedIframe
        ? `Opening Skytunes v${effectiveVersionName} installer and streaming download...`
        : `Downloading Skytunes v${effectiveVersionName} (${apkSizeLabel || 'signed APK'})...`
    );
    void fetchLatestApkInfo(false);
    if (isEmbeddedIframe) {
      void handleBlobDownloadApk();
    }
  };

  const handleAndroidBridgeApkDownload = async () => {
    setApkNotice(null);
    const refreshed = await fetchLatestApkInfo(false);
    const latestCode = refreshed?.versionCode ?? latestApkInfo?.versionCode ?? effectiveVersionCode;
    const latestName = refreshed?.versionName ?? latestApkInfo?.versionName ?? effectiveVersionName;
    const latestFile = refreshed?.fileName ?? `Skytunes-v${latestName}.apk`;
    const directTarget =
      refreshed?.absoluteDownloadUrl ||
      latestApkInfo?.absoluteDownloadUrl ||
      refreshed?.downloadUrl ||
      latestApkInfo?.downloadUrl ||
      absoluteApkHref;

    if (window.SkytunesAndroidBridge?.downloadAndInstallApkUpdate) {
      setIsDownloadingApk(true);
      setApkNotice(`Downloading latest Skytunes v${latestName} (build ${latestCode}) and launching Android Package Installer...`);
      window.SkytunesAndroidBridge.downloadAndInstallApkUpdate(directTarget, latestFile);
      return;
    }

    if (window.SkytunesAndroidBridge?.openExternalUrl) {
      const externalTarget =
        refreshed?.browserUrl ||
        latestApkInfo?.browserUrl ||
        refreshed?.absoluteDownloadUrl ||
        latestApkInfo?.absoluteDownloadUrl ||
        absoluteApkHref;
      window.SkytunesAndroidBridge.openExternalUrl(externalTarget);
      setApkNotice(
        `Opening latest Skytunes v${latestName} APK in your browser to install...`
      );
      return;
    }
    if (window.SkytunesAndroidBridge?.saveInstalledApkToDownloads) {
      window.SkytunesAndroidBridge.saveInstalledApkToDownloads();
      setApkNotice(
        `Saving ${latestFile} directly to your Android Downloads folder...`
      );
      return;
    }
  };

  const fetchApkBlobWithProgress = async (): Promise<Blob> => {
    const refreshed = await fetchLatestApkInfo(false);
    const baseHref = refreshed?.downloadUrl || directApkHref;
    const url = `${baseHref}${baseHref.includes('?') ? '&' : '?'}_t=${Date.now()}`;
    const CHUNK_BYTES = 8 * 1024 * 1024; // 8 MiB stays safely below Cloud Run's 32 MiB response limit

    // Probe total size & Range support via HEAD first
    let totalSize = refreshed?.sizeBytes || latestApkInfo?.sizeBytes || 0;
    let supportsRange = false;
    try {
      const headRes = await fetch(url, {
        method: 'HEAD',
        credentials: 'include',
        cache: 'no-store',
      });
      if (headRes.ok) {
        const headerSize = Number(
          headRes.headers.get('x-skytunes-apk-size') ||
            headRes.headers.get('content-length') ||
            0
        );
        if (headerSize > 0) totalSize = headerSize;
        const acceptRanges = (headRes.headers.get('accept-ranges') || '').toLowerCase();
        supportsRange = acceptRanges.includes('bytes');
      }
    } catch {
      // fall back to known sizeBytes or direct stream
    }

    // Use verified 8 MiB HTTP Range chunks whenever Range is supported (or file > 16 MiB)
    if (totalSize > 0 && (supportsRange || totalSize > 16 * 1024 * 1024)) {
      const chunks: Uint8Array[] = [];
      let received = 0;
      const totalMb = (totalSize / (1024 * 1024)).toFixed(1);

      for (let start = 0; start < totalSize; start += CHUNK_BYTES) {
        const end = Math.min(totalSize - 1, start + CHUNK_BYTES - 1);
        const expectedLen = end - start + 1;
        let part: Uint8Array | null = null;
        let lastErr: unknown = null;

        for (let attempt = 1; attempt <= 3; attempt += 1) {
          try {
            const chunkRes = await fetch(url, {
              credentials: 'include',
              cache: 'no-store',
              headers: { Range: `bytes=${start}-${end}` },
            });
            if (chunkRes.status !== 206 && chunkRes.status !== 200) {
              throw new Error(`HTTP ${chunkRes.status} on byte range ${start}-${end}`);
            }
            const bytes = new Uint8Array(await chunkRes.arrayBuffer());
            if (chunkRes.status === 206 && bytes.byteLength !== expectedLen) {
              throw new Error(
                `Truncated APK chunk (${bytes.byteLength}/${expectedLen} bytes)`
              );
            }
            if (chunkRes.status === 200) {
              // Server ignored Range and sent full file
              if (bytes.byteLength < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
                throw new Error('Server did not return a valid Android APK archive');
              }
              setDownloadProgressPct(100);
              return new Blob([bytes], {
                type: 'application/vnd.android.package-archive',
              });
            }
            part = bytes;
            break;
          } catch (err) {
            lastErr = err;
            await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
          }
        }

        if (!part) {
          throw lastErr instanceof Error
            ? lastErr
            : new Error('APK chunk download failed');
        }
        if (start === 0 && (part.byteLength < 4 || part[0] !== 0x50 || part[1] !== 0x4b)) {
          throw new Error('Downloaded file is not a valid Android APK package');
        }
        chunks.push(part);
        received += part.byteLength;
        const pct = Math.min(99, Math.round((received / totalSize) * 100));
        setDownloadProgressPct(pct);
        setApkNotice(
          `Downloading ${refreshed?.fileName || effectiveFileName}: ${pct}% (${(received / (1024 * 1024)).toFixed(1)} / ${totalMb} MB)...`
        );
      }

      if (received !== totalSize) {
        throw new Error(`APK size mismatch (${received} of ${totalSize} bytes received)`);
      }
      setDownloadProgressPct(100);
      return new Blob(chunks as BlobPart[], {
        type: 'application/vnd.android.package-archive',
      });
    }

    // Fallback single-stream fetch for small APKs when Range is unavailable
    const res = await fetch(url, {
      credentials: 'include',
      cache: 'no-store',
    });
    if (!res.ok) {
      throw new Error(`Server returned HTTP ${res.status}`);
    }
    const contentLength = Number(res.headers.get('content-length') || 0);
    if (!res.body || typeof res.body.getReader !== 'function') {
      const blob = await res.blob();
      setDownloadProgressPct(100);
      return blob;
    }
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.byteLength;
        if (contentLength > 0) {
          setDownloadProgressPct(Math.min(99, Math.round((received / contentLength) * 100)));
        }
      }
    }
    setDownloadProgressPct(100);
    return new Blob(chunks as BlobPart[], { type: 'application/vnd.android.package-archive' });
  };

  const handleBlobDownloadApk = async () => {
    if (isDownloadingApk) return;
    setShowDownloadFallback(true);
    setIsDownloadingApk(true);
    setDownloadProgressPct(0);
    setApkNotice(`Starting verified download of ${effectiveFileName}...`);
    try {
      const blob = await fetchApkBlobWithProgress();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = effectiveFileName;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        try {
          document.body.removeChild(a);
        } catch {
          // ignore
        }
      }, 500);
      setTimeout(() => {
        URL.revokeObjectURL(objUrl);
      }, 120_000);
      setApkNotice(
        `Verified ${effectiveFileName} (${(blob.size / (1024 * 1024)).toFixed(2)} MB) saved to Downloads. If your browser blocked the automatic save, tap "Open Installer Tab" below.`
      );
    } catch (err: unknown) {
      setApkNotice(
        err instanceof Error
          ? `APK download failed (${err.message}). Try "Open Installer Tab" or "Copy APK Link" below.`
          : 'APK download failed. Try "Open Installer Tab" or "Copy APK Link" below.'
      );
    } finally {
      setIsDownloadingApk(false);
      setDownloadProgressPct(null);
    }
  };

  const handleShareApkFileOrCopy = async () => {
    setShowDownloadFallback(true);
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(absoluteApkHref);
        setApkNotice(
          `Copied direct APK link (${effectiveFileName}). Paste it into Chrome's address bar on Android to download & install.`
        );
        return;
      }
    } catch {
      // fallback to text display
    }
    setApkNotice(`Direct APK link: ${absoluteApkHref}`);
  };

  const handleRequestUnrestrictedBattery = () => {
    try {
      if (window.SkytunesAndroidBridge?.requestIgnoreBatteryOptimization) {
        window.SkytunesAndroidBridge.requestIgnoreBatteryOptimization();
        setBatteryNotice('Opened system battery dialog. Select "Allow" or "Unrestricted".');
        setTimeout(() => {
          setIsBatteryIgnored(Boolean(window.SkytunesAndroidBridge?.isBatteryOptimizationIgnored?.()));
        }, 1500);
      } else {
        setBatteryNotice(
          'On Samsung & Android devices: Open Settings > Apps > Skytunes > Battery > Choose "Unrestricted" so playback never dies in the background.'
        );
      }
    } catch {
      setBatteryNotice(
        'On Samsung & Android devices: Open Settings > Apps > Skytunes > Battery > Choose "Unrestricted".'
      );
    }
  };

  const [draggingBandIdx, setDraggingBandIdx] = useState<number | null>(null);
  const [hoveredBandIdx, setHoveredBandIdx] = useState<number | null>(null);
  const eqSvgRef = useRef<SVGSVGElement | null>(null);

  const allPresets = useMemo(
    () => [...DEFAULT_EQ_PRESETS, ...settings.customEqPresets],
    [settings.customEqPresets]
  );

  const activePresetName = useMemo(
    () => getEqPresetDisplayName(settings.activeEqPresetId, allPresets),
    [allPresets, settings.activeEqPresetId]
  );

  const headroomStatus = useMemo(
    () => computeEqHeadroomStatus(settings.eqEnabled, settings.eqGains, settings.eqPreampDb),
    [settings.eqEnabled, settings.eqGains, settings.eqPreampDb]
  );

  const eqSvgPoints = useMemo(
    () => computeEqCurvePoints(settings.eqGains, 560, 156, 28, 18),
    [settings.eqGains]
  );

  const eqPolylineString = useMemo(
    () => eqSvgPoints.map((p) => `${p.x},${p.y}`).join(' '),
    [eqSvgPoints]
  );

  const eqAreaPoints = useMemo(() => {
    if (eqSvgPoints.length === 0) return '';
    const first = eqSvgPoints[0];
    const last = eqSvgPoints[eqSvgPoints.length - 1];
    const zeroY = 78;
    return `${first.x},${zeroY} ${eqPolylineString} ${last.x},${zeroY}`;
  }, [eqPolylineString, eqSvgPoints]);

  const handleSavePreset = (e: React.FormEvent) => {
    e.preventDefault();
    if (!presetName.trim()) {
      setPresetError('Enter a preset name.');
      return;
    }
    setPresetError(null);
    onSaveCustomEqPreset(presetName.trim());
    setPresetName('');
  };

  const toneTriplet = useMemo(
    () => computeToneTripletFromGains(settings.eqGains),
    [settings.eqGains]
  );

  const handleToneSliderChange = (band: 'bass' | 'mids' | 'treble', value: number) => {
    const nextGains = applyToneTripletToGains(settings.eqGains, band, value);
    onUpdateSettings({
      eqGains: nextGains,
      activeEqPresetId: 'custom-unsaved',
    });
  };

  const handleEqSliderChange = (index: number, value: number) => {
    const nextGains = [...settings.eqGains];
    nextGains[index] = clampEqGain(value);
    onUpdateSettings({
      eqGains: nextGains,
      activeEqPresetId: 'custom-unsaved',
    });
  };

  const handleResetFlatEq = () => {
    onUpdateSettings({
      eqGains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      eqPreampDb: 0,
      stereoBalance: 0,
      activeEqPresetId: 'flat',
    });
  };

  const updateBandFromSvgClientY = useCallback(
    (bandIdx: number, clientY: number) => {
      if (!settings.eqEnabled || !eqSvgRef.current) return;
      const rect = eqSvgRef.current.getBoundingClientRect();
      if (rect.height <= 0) return;
      const svgY = ((clientY - rect.top) / rect.height) * 156;
      const nextDb = svgYToEqGain(svgY, 156, 18);
      const nextGains = [...settings.eqGains];
      nextGains[bandIdx] = nextDb;
      onUpdateSettings({
        eqGains: nextGains,
        activeEqPresetId: 'custom-unsaved',
      });
    },
    [onUpdateSettings, settings.eqEnabled, settings.eqGains]
  );

  const handleShareApkForSideload = async () => {
    setApkNotice(null);
    setShowDownloadFallback(true);
    if (window.SkytunesAndroidBridge?.shareInstalledApk) {
      window.SkytunesAndroidBridge.shareInstalledApk();
      setApkNotice('Opened Android Share sheet with your Skytunes APK installer.');
      return;
    }
    const ver = effectiveVersionName;
    const shareUrl =
      latestApkInfo?.browserUrl ||
      latestApkInfo?.absoluteDownloadUrl ||
      absoluteApkHref;
    try {
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share({
          title: `Skytunes v${ver} Android APK`,
          text: 'Install Skytunes Android APK — stream any public Google Drive music folder or convert playlists with no sign-in required.',
          url: shareUrl,
        });
        setApkNotice('Shared APK download link.');
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(shareUrl);
        setApkNotice('Copied direct sideload APK link to clipboard — send it to anyone to install!');
        return;
      }
    } catch {
      // user cancelled or clipboard blocked
    }
    setApkNotice(`Share this link with friends to sideload Skytunes: ${shareUrl}`);
  };

  const activePresetObj = useMemo(
    () => allPresets.find((p) => p.id === settings.activeEqPresetId) ?? null,
    [allPresets, settings.activeEqPresetId]
  );

  const selectedNeonPreset = useMemo(
    () =>
      NEON_PRESETS.find(
        (p) => p.hex.toLowerCase() === settings.neonColorHex.toLowerCase()
      ) ?? null,
    [settings.neonColorHex]
  );

  const crossfadeOptions = useMemo(() => {
    const base = Array.from({ length: 13 }, (_, s) => s);
    const cur = Math.max(0, Math.min(12, Math.round(settings.crossfadeSeconds)));
    return base.includes(cur) ? base : [...base, cur].sort((a, b) => a - b);
  }, [settings.crossfadeSeconds]);

  const cacheLimitOptions = useMemo(() => {
    const base = [50, 100, 150, 200, 250, 300, 350, 400, 450, 500];
    const cur = Math.max(
      MIN_STREAM_CACHE_MB,
      Math.min(MAX_STREAM_CACHE_MB, Math.round(settings.streamCacheLimitMb))
    );
    return base.includes(cur) ? base : [...base, cur].sort((a, b) => a - b);
  }, [settings.streamCacheLimitMb]);

  const pulseSpeedOptions = useMemo(() => {
    const base = Array.from({ length: 13 }, (_, idx) => Number((idx * 0.25).toFixed(2)));
    const cur = Number(Math.max(0, Math.min(3, settings.pulseSpeed)).toFixed(2));
    return base.some((v) => Math.abs(v - cur) < 0.01)
      ? base
      : [...base, cur].sort((a, b) => a - b);
  }, [settings.pulseSpeed]);

  const playbackRateOptions = useMemo(() => {
    const base: number[] = [...PLAYBACK_RATES];
    const cur = clampPlaybackRate(settings.playbackRate);
    return base.some((v) => Math.abs(v - cur) < 0.01)
      ? base
      : [...base, cur].sort((a, b) => a - b);
  }, [settings.playbackRate]);

  return (
    <div className="flex flex-col gap-5">
      {/* Organized Settings Section Filter Header */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-display text-xl font-bold text-slate-900 dark:text-slate-50 sm:text-2xl">
            Audio & Device Settings
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Hardware audio effects, multi-band equalizer, gapless crossfade, theme picker, and APK updates
          </p>
        </div>

        <SettingsSelect
          id="settings-category-select"
          data-testid="settings-category-select"
          aria-label="Settings section"
          containerClassName="w-full sm:w-64"
          value={settingsCategory}
          onChange={(e) =>
            setSettingsCategory(
              e.target.value as 'all' | 'effects' | 'eq' | 'playback' | 'changelog'
            )
          }
        >
          <option value="all">Section: All Settings</option>
          <option value="effects">Section: Audio Effects & Spatializer</option>
          <option value="eq">Section: Multi-Band Equalizer</option>
          <option value="playback">Section: Gapless, Theme & APK</option>
          <option value="changelog">Section: Honest Audio Engine Notes</option>
        </SettingsSelect>
      </div>

      {/* 1. Hardware Audio Effects, Spatializer & Per-Output Memory */}
      {(settingsCategory === 'all' || settingsCategory === 'effects') && (
        <AudioEffectsCard
          settings={settings}
          onUpdateSettings={onUpdateSettings}
          detectedOutput={detectedOutput}
          spatializerStatus={spatializerStatus}
          activeTrackSpecs={activeTrackSpecs}
          onRescanAudioOutput={onRescanAudioOutput}
        />
      )}

      {/* 2. Multi-Band Equalizer Console */}
      {(settingsCategory === 'all' || settingsCategory === 'eq') && (
      <section data-testid="studio-eq-section" className="hull-panel rounded-2xl p-5 sm:p-6">
        <div className="min-w-0">
          <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-50">
            Multi-Band Equalizer
          </h2>
          <p
            data-testid="eq-compact-summary"
            className="mt-1 font-mono text-xs text-slate-600 tabular-nums dark:text-slate-400"
          >
            {activePresetName} · {headroomStatus.summaryText}
          </p>
          <p
            data-testid="eq-hardware-info"
            className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400"
          >
            {nativeEqHardware && nativeEqHardware.bandCount > 0
              ? `Android Hardware Equalizer: ${nativeEqHardware.bandCount} bands (${nativeEqHardware.centerFreqsHz
                  .map((hz) => (hz >= 1000 ? `${(hz / 1000).toFixed(1).replace(/\.0$/, '')}k` : `${hz}`))
                  .join(' / ')} Hz) · Range ${nativeEqHardware.minDb} to +${nativeEqHardware.maxDb} dB`
              : 'Web Audio DSP: 10-band peaking EQ (32 Hz – 16 kHz) with soft peak guard limiter'}
          </p>
        </div>

        {/* Always-Visible Equalizer Status & Preset Drop-Downs */}
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <SettingsSelect
            id="eq-enabled-select"
            data-testid="eq-enabled-select"
            label={
              <>
                <Sliders className="h-3.5 w-3.5 neon-text" />
                <span>Equalizer Status</span>
              </>
            }
            valueBadge={settings.eqEnabled ? 'Active' : 'Bypassed'}
            value={settings.eqEnabled ? 'on' : 'off'}
            onChange={(e) =>
              onUpdateSettings({ eqEnabled: e.target.value === 'on' })
            }
            hint="Toggle between your active 10-band EQ curve and flat bypass."
          >
            <option value="on">Equalizer Active — Apply tone curve</option>
            <option value="off">Bypassed (Flat) — Direct unprocessed curve</option>
          </SettingsSelect>

          <SettingsSelect
            id="eq-preset-select"
            data-testid="eq-preset-select"
            label="Equalizer Preset"
            valueBadge={activePresetName}
            value={activePresetObj ? activePresetObj.id : 'custom-unsaved'}
            onChange={(e) => {
              const chosen = allPresets.find((p) => p.id === e.target.value);
              if (chosen) {
                onApplyEqPreset(chosen);
              }
            }}
            hint={
              activePresetObj?.isCustom
                ? 'Custom saved EQ curve. Tap the trash icon to remove this preset.'
                : 'Choose a studio contour or open Advanced EQ to sculpt your own.'
            }
            trailingSlot={
              activePresetObj?.isCustom ? (
                <button
                  type="button"
                  data-testid="delete-custom-eq-preset-btn"
                  onClick={() => onDeleteCustomEqPreset(activePresetObj.id)}
                  aria-label={`Delete custom preset ${activePresetObj.name}`}
                  title={`Delete ${activePresetObj.name}`}
                  className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-slate-300 text-slate-500 transition-colors hover:border-rose-400 hover:text-rose-500 dark:border-slate-700 dark:text-slate-400 dark:hover:text-rose-400"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              ) : undefined
            }
          >
            {!activePresetObj && (
              <option value="custom-unsaved" disabled>
                Custom Curve (Unsaved)
              </option>
            )}
            <optgroup label="Studio & Space Presets">
              {DEFAULT_EQ_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.name}
                </option>
              ))}
            </optgroup>
            {settings.customEqPresets.length > 0 && (
              <optgroup label="Custom Presets">
                {settings.customEqPresets.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.name}
                  </option>
                ))}
              </optgroup>
            )}
          </SettingsSelect>
        </div>

        {/* Show / Hide Advanced EQ Toggle Bar */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 pt-3.5 dark:border-slate-800/80">
          <button
            type="button"
            data-testid="toggle-advanced-eq-btn"
            aria-expanded={showAdvancedEq}
            onClick={() => setShowAdvancedEq((v) => !v)}
            className="flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 bg-white/70 px-4 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900/70 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <Sliders className="h-4 w-4 neon-text" />
            <span>
              {showAdvancedEq ? 'Hide Advanced EQ Settings' : 'Show Advanced EQ Settings'}
            </span>
            {showAdvancedEq ? (
              <ChevronUp className="h-4 w-4 text-slate-500" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-500" />
            )}
          </button>

          {showAdvancedEq && (
            <div className="flex flex-wrap items-center gap-2">
              {headroomStatus.isClippingRisk && (
                <button
                  type="button"
                  data-testid="eq-auto-trim-btn"
                  onClick={() =>
                    onUpdateSettings({ eqPreampDb: headroomStatus.recommendedPreampDb })
                  }
                  className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 text-xs font-semibold text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
                >
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    Auto-Trim Preamp ({headroomStatus.recommendedPreampDb} dB)
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={handleResetFlatEq}
                data-testid="eq-reset-flat-btn"
                className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset Flat</span>
              </button>
            </div>
          )}
        </div>

        {/* Collapsible Advanced EQ Suite */}
        {showAdvancedEq && (
          <div data-testid="advanced-eq-panel" className="mt-4">
            {/* Interactive Draggable SVG Frequency Response Curve */}
            <div className="rounded-xl border border-slate-200 bg-slate-950/5 p-3 dark:border-slate-800 dark:bg-black/45">
              <div className="mb-1.5 flex items-center justify-between text-[11px]">
                <span className="font-mono text-slate-500 dark:text-slate-400">
                  FREQUENCY RESPONSE CURVE (DRAG NODES VERTICAL)
                </span>
                <span className="font-mono font-semibold neon-text tabular-nums">
                  {(() => {
                    const focusIdx = draggingBandIdx ?? hoveredBandIdx;
                    if (focusIdx !== null && eqSvgPoints[focusIdx]) {
                      const pt = eqSvgPoints[focusIdx];
                      return `${pt.freqLabel} Hz · ${pt.gainDb > 0 ? `+${pt.gainDb}` : pt.gainDb} dB`;
                    }
                    return `Preamp ${settings.eqPreampDb > 0 ? `+${settings.eqPreampDb}` : settings.eqPreampDb} dB · Soft Peak Limiter On`;
                  })()}
                </span>
              </div>

              <svg
                ref={eqSvgRef}
                data-testid="eq-interactive-svg"
                viewBox="0 0 560 156"
                className={`h-36 w-full select-none touch-none ${
                  settings.eqEnabled ? 'cursor-crosshair' : 'opacity-50'
                }`}
                aria-label="Interactive equalizer frequency response curve"
                onPointerMove={(e) => {
                  if (draggingBandIdx !== null) {
                    updateBandFromSvgClientY(draggingBandIdx, e.clientY);
                  }
                }}
                onPointerUp={() => setDraggingBandIdx(null)}
                onPointerCancel={() => setDraggingBandIdx(null)}
              >
                <defs>
                  <linearGradient id="skytunes-eq-fill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={settings.neonColorHex} stopOpacity="0.28" />
                    <stop offset="100%" stopColor={settings.neonColorHex} stopOpacity="0.02" />
                  </linearGradient>
                </defs>

                {[
                  { y: 18, label: '+12' },
                  { y: 48, label: '+6' },
                  { y: 78, label: '0 dB', center: true },
                  { y: 108, label: '-6' },
                  { y: 138, label: '-12' },
                ].map((grid) => (
                  <g key={grid.label}>
                    <line
                      x1="28"
                      y1={grid.y}
                      x2="544"
                      y2={grid.y}
                      stroke="currentColor"
                      strokeDasharray={grid.center ? '4 4' : '2 4'}
                      className={grid.center ? 'text-slate-400/50' : 'text-slate-400/20'}
                    />
                    <text
                      x="2"
                      y={grid.y + 3}
                      fontSize="9"
                      fontFamily="monospace"
                      fill="currentColor"
                      className="text-slate-400/75"
                    >
                      {grid.label}
                    </text>
                  </g>
                ))}

                {eqAreaPoints && (
                  <polygon
                    points={eqAreaPoints}
                    fill="url(#skytunes-eq-fill)"
                    opacity={settings.eqEnabled ? 1 : 0.25}
                  />
                )}

                <polyline
                  fill="none"
                  stroke={settings.neonColorHex}
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={eqPolylineString}
                  opacity={settings.eqEnabled ? 1 : 0.35}
                />

                {eqSvgPoints.map((pt) => {
                  const active = draggingBandIdx === pt.bandIndex || hoveredBandIdx === pt.bandIndex;
                  return (
                    <g
                      key={pt.bandIndex}
                      onPointerDown={(e) => {
                        if (!settings.eqEnabled) return;
                        e.stopPropagation();
                        (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
                        setDraggingBandIdx(pt.bandIndex);
                        updateBandFromSvgClientY(pt.bandIndex, e.clientY);
                      }}
                      onPointerEnter={() => setHoveredBandIdx(pt.bandIndex)}
                      onPointerLeave={() =>
                        setHoveredBandIdx((prev) => (prev === pt.bandIndex ? null : prev))
                      }
                      className={settings.eqEnabled ? 'cursor-ns-resize' : ''}
                    >
                      <circle cx={pt.x} cy={pt.y} r="18" fill="transparent" />
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r={active ? 7 : 5}
                        fill="#080b12"
                        stroke={settings.neonColorHex}
                        strokeWidth={active ? 3 : 2.2}
                      />
                      <text
                        x={pt.x}
                        y="153"
                        textAnchor="middle"
                        fontSize="9"
                        fontFamily="monospace"
                        fill="currentColor"
                        className={active ? 'text-cyan-400 font-bold' : 'text-slate-400'}
                      >
                        {pt.freqLabel}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            {/* Preamp Gain & L/R Stereo Stage Balance */}
            <div className="mt-4 grid grid-cols-1 gap-3 border-t border-slate-200/80 pt-3.5 sm:grid-cols-2 dark:border-slate-800/80">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="eq-preamp-slider"
                    className="text-xs font-semibold text-slate-800 dark:text-slate-100"
                  >
                    Master EQ Preamp Gain
                  </label>
                  <span
                    data-testid="eq-preamp-value"
                    className="font-mono text-xs font-bold neon-text tabular-nums"
                  >
                    {settings.eqPreampDb > 0 ? `+${settings.eqPreampDb}` : settings.eqPreampDb} dB
                  </span>
                </div>
                <input
                  id="eq-preamp-slider"
                  data-testid="eq-preamp-slider"
                  type="range"
                  min={-12}
                  max={12}
                  step={0.5}
                  value={settings.eqPreampDb}
                  disabled={!settings.eqEnabled}
                  onChange={(e) =>
                    onUpdateSettings({ eqPreampDb: clampEqGain(Number(e.target.value)) })
                  }
                  className="skytunes-range w-full accent-cyan-400"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="stereo-balance-slider"
                    className="text-xs font-semibold text-slate-800 dark:text-slate-100"
                  >
                    Stereo L / R Balance
                  </label>
                  <div className="flex items-center gap-2">
                    <span
                      data-testid="stereo-balance-value"
                      className="font-mono text-xs font-bold neon-text tabular-nums"
                    >
                      {Math.abs(settings.stereoBalance) < 0.03
                        ? 'Center'
                        : settings.stereoBalance < 0
                          ? `L ${Math.round(Math.abs(settings.stereoBalance) * 100)}%`
                          : `R ${Math.round(settings.stereoBalance * 100)}%`}
                    </span>
                    {Math.abs(settings.stereoBalance) >= 0.03 && (
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ stereoBalance: 0 })}
                        className="text-[11px] font-semibold text-slate-500 underline hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100"
                      >
                        Center
                      </button>
                    )}
                  </div>
                </div>
                <input
                  id="stereo-balance-slider"
                  data-testid="stereo-balance-slider"
                  type="range"
                  min={-1}
                  max={1}
                  step={0.05}
                  value={settings.stereoBalance}
                  onChange={(e) =>
                    onUpdateSettings({ stereoBalance: clampStereoBalance(Number(e.target.value)) })
                  }
                  className="skytunes-range w-full accent-cyan-400"
                />
              </div>
            </div>

            {/* Quick Tone Sliders: Bass / Mids / Treble */}
            <div className="mt-3 grid grid-cols-1 gap-3 border-t border-slate-200/80 pt-3.5 sm:grid-cols-3 dark:border-slate-800/80">
              {(
                [
                  { id: 'bass', label: 'Bass', sub: '32–125 Hz', value: toneTriplet.bass },
                  { id: 'mids', label: 'Mids', sub: '250 Hz–2 kHz', value: toneTriplet.mids },
                  { id: 'treble', label: 'Treble', sub: '4–16 kHz', value: toneTriplet.treble },
                ] as const
              ).map((tone) => (
                <div key={tone.id} className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor={`tone-${tone.id}`}
                      className="text-xs font-semibold text-slate-800 dark:text-slate-100"
                    >
                      {tone.label}{' '}
                      <span className="font-normal text-slate-400">({tone.sub})</span>
                    </label>
                    <span className="font-mono text-xs font-bold neon-text tabular-nums">
                      {tone.value > 0 ? `+${tone.value}` : tone.value} dB
                    </span>
                  </div>
                  <input
                    id={`tone-${tone.id}`}
                    type="range"
                    min={-12}
                    max={12}
                    step={0.5}
                    value={tone.value}
                    disabled={!settings.eqEnabled}
                    onChange={(e) => handleToneSliderChange(tone.id, Number(e.target.value))}
                    className="skytunes-range w-full accent-cyan-400"
                  />
                </div>
              ))}
            </div>

            {/* 10 Band Precision Fader Cards (Tap freq label to zero, +/- 0.5 dB steppers) */}
            <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-5 lg:grid-cols-10">
              {EQ_BANDS.map((band, idx) => {
                const gain = settings.eqGains[idx] ?? 0;
                return (
                  <div
                    key={band.freq}
                    className="flex flex-col items-center gap-1.5 rounded-xl border border-slate-200/80 bg-slate-50/60 p-2 dark:border-slate-800/80 dark:bg-slate-950/40"
                  >
                    <div className="flex w-full items-center justify-between gap-1">
                      <button
                        type="button"
                        disabled={!settings.eqEnabled || gain === 0}
                        onClick={() => handleEqSliderChange(idx, 0)}
                        title={`Reset ${band.label} Hz to 0 dB`}
                        className="font-mono text-[11px] font-semibold text-slate-600 hover:text-cyan-500 disabled:hover:text-slate-600 dark:text-slate-300"
                      >
                        {band.label}
                      </button>
                      <span className="font-mono text-[11px] font-bold neon-text tabular-nums">
                        {gain > 0 ? `+${gain}` : gain}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-12}
                      max={12}
                      step={0.5}
                      value={gain}
                      disabled={!settings.eqEnabled}
                      onChange={(e) => handleEqSliderChange(idx, Number(e.target.value))}
                      aria-label={`Equalizer band ${band.label} hertz`}
                      className="skytunes-range w-full accent-cyan-400"
                    />
                    <div className="flex w-full items-center justify-between gap-1">
                      <button
                        type="button"
                        disabled={!settings.eqEnabled || gain <= -12}
                        onClick={() => handleEqSliderChange(idx, gain - 0.5)}
                        aria-label={`Decrease ${band.label} Hz`}
                        className="flex min-h-[34px] flex-1 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-200/70 disabled:opacity-35 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
                      >
                        <Minus className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={!settings.eqEnabled || gain >= 12}
                        onClick={() => handleEqSliderChange(idx, gain + 0.5)}
                        aria-label={`Increase ${band.label} Hz`}
                        className="flex min-h-[34px] flex-1 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-200/70 disabled:opacity-35 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Save Custom Preset */}
            <form
              onSubmit={handleSavePreset}
              className="mt-4 flex flex-col gap-2.5 border-t border-slate-200/80 pt-4 sm:flex-row sm:items-center dark:border-slate-800/80"
            >
              <div className="flex-1">
                <label htmlFor="custom-eq-name" className="sr-only">
                  Custom equalizer preset name
                </label>
                <input
                  id="custom-eq-name"
                  type="text"
                  value={presetName}
                  onChange={(e) => setPresetName(e.target.value)}
                  placeholder="Save current curve as custom preset..."
                  className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
                />
              </div>
              <button
                type="submit"
                className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-300 px-4 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <Plus className="h-4 w-4" />
                <span>Save Custom Preset</span>
              </button>
            </form>
            {presetError && (
              <p role="alert" className="mt-2 text-xs text-rose-500">
                {presetError}
              </p>
            )}
          </div>
        )}
      </section>
      )}

      {/* 3. Playback, Cache, Device Mode & Android APK */}
      {(settingsCategory === 'all' || settingsCategory === 'playback') && (
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="hull-panel rounded-2xl p-5 sm:p-6">
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-50">
            Crossfade & Audio Cache
          </h2>

          <div className="mt-4 flex flex-col gap-4">
            <SettingsSelect
              id="crossfade-select"
              data-testid="crossfade-select"
              label="Gapless & Track Crossfade"
              valueBadge={
                settings.crossfadeSeconds === 0
                  ? 'Gapless (0s)'
                  : `${settings.crossfadeSeconds}s`
              }
              value={settings.crossfadeSeconds}
              onChange={(e) =>
                onUpdateSettings({ crossfadeSeconds: Number(e.target.value) })
              }
              hint="0s uses native gapless queuing (setNextMediaPlayer / preloaded audio); 1–12s blends tracks with an equal-power curve."
            >
              {crossfadeOptions.map((sec) => (
                <option key={sec} value={sec}>
                  {sec === 0
                    ? '0s — Gapless transition (recommended)'
                    : `${sec} second${sec === 1 ? '' : 's'} — Equal-power crossfade`}
                </option>
              ))}
            </SettingsSelect>

            {/* Compact 500 MB LRU Stream Cache Row */}
            <div className="flex flex-col gap-3 border-t border-slate-200/80 pt-4 dark:border-slate-800/80">
              <SettingsSelect
                id="stream-cache-select"
                data-testid="stream-cache-select"
                label={
                  <>
                    <ShieldCheck className="h-4 w-4 neon-text shrink-0" />
                    <span>Stream Cache (Up to {MAX_STREAM_CACHE_MB} MB)</span>
                  </>
                }
                valueBadge={settings.streamCacheEnabled ? 'Enabled' : 'Off'}
                value={settings.streamCacheEnabled ? 'on' : 'off'}
                onChange={(e) =>
                  onUpdateSettings({
                    streamCacheEnabled: e.target.value === 'on',
                  })
                }
                trailingSlot={
                  onClearStreamCache ? (
                    <button
                      type="button"
                      disabled={clearingCache || streamCacheStats.totalBytes === 0}
                      onClick={() => {
                        setClearingCache(true);
                        void onClearStreamCache().finally(() => setClearingCache(false));
                      }}
                      data-testid="clear-stream-cache-btn"
                      className="min-h-[44px] shrink-0 rounded-xl border border-slate-300 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-200/70 disabled:opacity-45 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      {clearingCache ? 'Clearing...' : 'Clear'}
                    </button>
                  ) : undefined
                }
                hint={
                  <span data-testid="settings-cache-usage">
                    {formatCacheSizeMb(streamCacheStats.totalBytes)} /{' '}
                    {settings.streamCacheLimitMb} MB used ·{' '}
                    {streamCacheStats.trackCount}{' '}
                    {streamCacheStats.trackCount === 1 ? 'song' : 'songs'} cached
                  </span>
                }
              >
                <option value="on">Enabled — Cache streamed audio locally</option>
                <option value="off">Off — Stream without local caching</option>
              </SettingsSelect>

              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                <div
                  className="neon-bg skytunes-gpu-layer h-full w-full origin-left will-change-transform transition-transform duration-300"
                  style={{
                    transform: `scaleX(${Math.min(
                      1,
                      Math.max(
                        0,
                        streamCacheStats.totalBytes /
                          (Math.max(MIN_STREAM_CACHE_MB, settings.streamCacheLimitMb) * 1024 * 1024)
                      )
                    )})`,
                  }}
                />
              </div>

              <SettingsSelect
                id="stream-cache-limit-select"
                data-testid="stream-cache-limit-select"
                label="Cache Storage Limit"
                valueBadge={`${settings.streamCacheLimitMb} MB`}
                disabled={!settings.streamCacheEnabled}
                value={settings.streamCacheLimitMb}
                onChange={(e) =>
                  onUpdateSettings({
                    streamCacheLimitMb: Number(e.target.value),
                  })
                }
                hint="Maximum disk space reserved for instant offline/repeat playback."
              >
                {cacheLimitOptions.map((mb) => (
                  <option key={mb} value={mb}>
                    {mb} MB{mb === MAX_STREAM_CACHE_MB ? ' (Maximum)' : ''}
                  </option>
                ))}
              </SettingsSelect>
            </div>

            {/* Collapsible Disclosure: Streaming Fidelity, Normalization & Battery Guard */}
            <div className="border-t border-slate-200/80 pt-3 dark:border-slate-800/80">
              <button
                type="button"
                data-testid="toggle-audio-details-btn"
                aria-expanded={showAudioDetails}
                onClick={() => setShowAudioDetails((v) => !v)}
                className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl px-2 py-2 text-left transition-colors hover:bg-slate-100/70 dark:hover:bg-slate-800/40"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    Fidelity, Normalization & Battery Options
                  </p>
                  <p className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {settings.streamQuality === 'lossless'
                      ? 'High 320k'
                      : settings.streamQuality === 'high'
                        ? 'Mid 256k'
                        : 'Save 128k'}{' '}
                    · Norm {settings.volumeNormalization ? 'On' : 'Off'} · Low-Power{' '}
                    {settings.lowPowerBackground ? 'On' : 'Off'}
                  </p>
                </div>
                {showAudioDetails ? (
                  <ChevronUp className="h-4 w-4 shrink-0 text-slate-500" />
                ) : (
                  <ChevronDown className="h-4 w-4 shrink-0 text-slate-500" />
                )}
              </button>

              {showAudioDetails && (
                <div className="mt-3 flex flex-col gap-4 border-t border-slate-200/60 pt-3 dark:border-slate-800/60">
                  <SettingsSelect
                    id="stream-quality-select"
                    data-testid="stream-quality-select"
                    label="Streaming Audio Fidelity"
                    valueBadge={
                      settings.streamQuality === 'lossless'
                        ? '320k'
                        : settings.streamQuality === 'high'
                          ? '256k'
                          : '128k'
                    }
                    value={settings.streamQuality}
                    onChange={(e) =>
                      onUpdateSettings({
                        streamQuality: e.target.value as StreamQuality,
                      })
                    }
                    hint="Higher bitrates preserve crisp studio transients and deep bass."
                  >
                    <option value="lossless">High 320 kbps — Maximum clarity</option>
                    <option value="high">Balanced 256 kbps — Smooth everyday quality</option>
                    <option value="balanced">Data Saver 128 kbps — Lower bandwidth</option>
                  </SettingsSelect>

                  <SettingsSelect
                    id="volume-norm-select"
                    data-testid="volume-norm-select"
                    label={
                      <>
                        <Volume2 className="h-4 w-4 neon-text" />
                        <span>Volume Normalization</span>
                      </>
                    }
                    valueBadge={settings.volumeNormalization ? 'Enabled' : 'Disabled'}
                    value={settings.volumeNormalization ? 'on' : 'off'}
                    onChange={(e) =>
                      onUpdateSettings({
                        volumeNormalization: e.target.value === 'on',
                      })
                    }
                    hint="Keeps quiet and loud songs balanced automatically."
                  >
                    <option value="on">Enabled — Keep loudness consistent</option>
                    <option value="off">Disabled — Original track loudness</option>
                  </SettingsSelect>

                  <SettingsSelect
                    id="low-power-select"
                    data-testid="low-power-select"
                    label={
                      <>
                        <BatteryCharging className="h-4 w-4 neon-text" />
                        <span>Lightweight Background Mode</span>
                      </>
                    }
                    valueBadge={settings.lowPowerBackground ? 'Enabled' : 'Disabled'}
                    value={settings.lowPowerBackground ? 'on' : 'off'}
                    onChange={(e) =>
                      onUpdateSettings({
                        lowPowerBackground: e.target.value === 'on',
                      })
                    }
                    hint="Suspends spectrum animation while backgrounded or screen off."
                  >
                    <option value="on">Enabled — Conserve battery when hidden</option>
                    <option value="off">Disabled — Keep full visual cadence</option>
                  </SettingsSelect>

                  <div className="flex flex-col gap-2 border-t border-slate-200/60 pt-3 dark:border-slate-800/60">
                    <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                      <div className="flex items-start gap-2">
                        <BatteryCharging className="mt-0.5 h-4 w-4 neon-text shrink-0" />
                        <div>
                          <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                            Unrestricted Background Playback (Android)
                          </p>
                          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                            Prevents Samsung/Android battery savers from stopping playback.
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={handleRequestUnrestrictedBattery}
                        className="neon-bg min-h-[38px] rounded-xl px-3.5 text-xs font-semibold whitespace-nowrap shrink-0"
                      >
                        {isBatteryIgnored ? 'Unrestricted (Active)' : 'Exempt from Sleep'}
                      </button>
                    </div>

                    {batteryNotice && (
                      <p className="rounded-lg border border-cyan-500/30 bg-cyan-500/10 p-2 text-[11px] text-cyan-800 dark:text-cyan-200">
                        {batteryNotice}
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Device Mode, Console Appearance & Play-Unlocked Android APK Updater */}
        <section className="hull-panel rounded-2xl p-5 sm:p-6">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-50">
              Device, Display & Android App
            </h2>
            <button
              type="button"
              onClick={onResetSettings}
              className="flex min-h-[38px] items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset Defaults</span>
            </button>
          </div>

          <div className="mt-4 flex flex-col gap-4">
            {/* Firestick 4K Plus / TV Interface Drop-Down */}
            <div
              data-testid="firestick-mode-card"
              className="border-b border-slate-200/80 pb-4 dark:border-slate-800/80"
            >
              <SettingsSelect
                id="firestick-mode-select"
                data-testid="firestick-mode-select"
                label={
                  <>
                    <Tv className="h-4 w-4 shrink-0 neon-text" />
                    <span>Firestick 4K Plus Mode</span>
                    {fireTvDetected && (
                      <span className="neon-text text-[11px] font-semibold">
                        · TV Hardware Detected
                      </span>
                    )}
                  </>
                }
                valueBadge={settings.firestickMode ? 'TV Mode' : 'Standard'}
                value={settings.firestickMode ? 'firestick' : 'standard'}
                onChange={(e) =>
                  onUpdateSettings({
                    firestickMode: e.target.value === 'firestick',
                  })
                }
                hint="10-foot D-pad TV layout with lightweight rendering for streaming sticks."
              >
                <option value="standard">Desktop & Mobile Layout</option>
                <option value="firestick">Firestick 4K Plus (10-ft TV Layout)</option>
              </SettingsSelect>
            </div>

            {/* Wireless Audio / Smart TV Cast Row */}
            {onOpenCast && (
              <div className="flex flex-col justify-between gap-3 border-b border-slate-200/80 pb-4 sm:flex-row sm:items-center dark:border-slate-800/80">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                    <Cast className="h-4 w-4 shrink-0 neon-text" />
                    <span>Cast to TV or Wireless Speaker</span>
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    Stream music to Chromecast, Smart TVs, or local wireless audio devices.
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="settings-cast-btn"
                  onClick={onOpenCast}
                  className="flex min-h-[38px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-slate-300 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <Cast className="h-3.5 w-3.5 shrink-0" />
                  <span>Open Cast Menu</span>
                </button>
              </div>
            )}

            {/* Prominent Theme & Accent Color Picker */}
            <div className="flex flex-col gap-3 border-b border-slate-200/80 pb-4 dark:border-slate-800/80">
              <SettingsSelect
                id="theme-mode-select"
                data-testid="theme-mode-select"
                label="Theme Mode (Dark / Light / Auto)"
                valueBadge={
                  settings.themeMode === 'auto'
                    ? 'Auto'
                    : settings.themeMode === 'dark'
                      ? 'Dark'
                      : 'Light'
                }
                value={settings.themeMode}
                onChange={(e) =>
                  onUpdateSettings({
                    themeMode: e.target.value as ThemeMode,
                  })
                }
              >
                <option value="auto">System Auto — Follow device theme</option>
                <option value="dark">Dark Obsidian — Cockpit night mode</option>
                <option value="light">Light Day — Crisp daylight contrast</option>
              </SettingsSelect>

              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    Accent Color Picker
                  </span>
                  <span className="font-mono text-xs font-semibold neon-text tabular-nums">
                    {selectedNeonPreset ? selectedNeonPreset.name : 'Custom'} ·{' '}
                    {settings.neonColorHex.toUpperCase()}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {NEON_PRESETS.map((preset) => {
                    const active =
                      preset.hex.toLowerCase() === settings.neonColorHex.toLowerCase();
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        data-testid={`accent-swatch-${preset.id}`}
                        aria-label={`Select ${preset.name} accent color`}
                        aria-pressed={active}
                        onClick={() => onUpdateSettings({ neonColorHex: preset.hex })}
                        className={`flex min-h-[38px] items-center gap-2 rounded-xl border px-3 text-xs font-semibold transition-all ${
                          active
                            ? 'neon-border-active bg-slate-900/5 text-slate-900 dark:bg-white/10 dark:text-white'
                            : 'border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className="h-3.5 w-3.5 rounded-full border border-black/20"
                          style={{ backgroundColor: preset.hex }}
                        />
                        <span>{preset.name}</span>
                      </button>
                    );
                  })}

                  <label
                    title="Pick any custom accent color"
                    className="flex min-h-[38px] cursor-pointer items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-900"
                  >
                    <input
                      type="color"
                      data-testid="custom-accent-color-input"
                      value={settings.neonColorHex}
                      onChange={(e) =>
                        onUpdateSettings({ neonColorHex: e.target.value })
                      }
                      aria-label="Custom accent color picker"
                      className="h-4 w-4 cursor-pointer border-0 bg-transparent p-0"
                    />
                    <span>Custom</span>
                  </label>
                </div>
              </div>
            </div>

            {/* Collapsible Visualizer Style, Pulse & Speed Disclosure */}
            <div>
              <button
                type="button"
                data-testid="toggle-appearance-details-btn"
                aria-expanded={showAppearanceDetails}
                onClick={() => setShowAppearanceDetails((v) => !v)}
                className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl px-2 py-2 text-left transition-colors hover:bg-slate-100/70 dark:hover:bg-slate-800/40"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    Visualizer Style & Playback Speed
                  </p>
                  <p className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {settings.visualizerStyle} · {settings.playbackRate}x speed
                  </p>
                </div>
                {showAppearanceDetails ? (
                  <ChevronUp className="h-4 w-4 shrink-0 text-slate-500" />
                ) : (
                  <ChevronDown className="h-4 w-4 shrink-0 text-slate-500" />
                )}
              </button>

              {showAppearanceDetails && (
                <div className="mt-3 flex flex-col gap-4 border-t border-slate-200/60 pt-3 dark:border-slate-800/60">
                  {(onRequestVisualizerPermission || onOpenAppSettings) && isRunningAndroidApk && (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-950/40">
                      <span className="text-slate-700 dark:text-slate-300">
                        Android Audio Session FFT Visualizer:{' '}
                        <strong>
                          {visualizerPermissionGranted
                            ? 'Granted'
                            : visualizerPermissionStatus === 'permanently_denied'
                              ? 'Permanently Denied'
                              : 'Permission Needed'}
                        </strong>
                      </span>
                      {!visualizerPermissionGranted &&
                        (visualizerPermissionStatus === 'permanently_denied' && onOpenAppSettings ? (
                          <button
                            type="button"
                            onClick={onOpenAppSettings}
                            className="neon-bg min-h-[40px] rounded-lg px-3 text-xs font-semibold"
                          >
                            Open App Settings
                          </button>
                        ) : onRequestVisualizerPermission ? (
                          <button
                            type="button"
                            onClick={onRequestVisualizerPermission}
                            className="neon-bg min-h-[40px] rounded-lg px-3 text-xs font-semibold"
                          >
                            Grant Permission
                          </button>
                        ) : null)}
                    </div>
                  )}

                  {(onGoToImport || onOpenActivity) && (
                    <div className="grid grid-cols-2 gap-2 md:hidden">
                      {onGoToImport && (
                        <button
                          type="button"
                          onClick={onGoToImport}
                          className="flex min-h-[48px] items-center justify-center rounded-xl border border-slate-300 text-xs font-semibold text-slate-800 dark:border-slate-700 dark:text-slate-100"
                        >
                          Import &amp; Mount
                        </button>
                      )}
                      {onOpenActivity && (
                        <button
                          type="button"
                          onClick={onOpenActivity}
                          className="flex min-h-[48px] items-center justify-center rounded-xl border border-slate-300 text-xs font-semibold text-slate-800 dark:border-slate-700 dark:text-slate-100"
                        >
                          Activity &amp; Stats
                        </button>
                      )}
                    </div>
                  )}

                  <SettingsSelect
                    id="pulse-speed-select"
                    data-testid="pulse-speed-select"
                    label="Accent Pulse Cadence"
                    valueBadge={
                      settings.pulseSpeed === 0
                        ? 'Static'
                        : `${settings.pulseSpeed.toFixed(2).replace(/\.?0+$/, '')}x`
                    }
                    value={Number(
                      Math.max(0, Math.min(3, settings.pulseSpeed)).toFixed(2)
                    )}
                    onChange={(e) =>
                      onUpdateSettings({ pulseSpeed: Number(e.target.value) })
                    }
                  >
                    {pulseSpeedOptions.map((spd) => (
                      <option key={spd} value={spd}>
                        {spd === 0
                          ? 'Static (Off)'
                          : `${spd.toFixed(2).replace(/\.?0+$/, '')}x Pulse${spd === 1 ? ' (Default)' : ''}`}
                      </option>
                    ))}
                  </SettingsSelect>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <SettingsSelect
                      id="visualizer-style-select"
                      data-testid="visualizer-style-select"
                      label={
                        <>
                          <Activity className="h-3.5 w-3.5 neon-text" />
                          <span>Live FFT Style</span>
                        </>
                      }
                      value={settings.visualizerStyle}
                      onChange={(e) =>
                        onUpdateSettings({
                          visualizerStyle: e.target.value as VisualizerStyle,
                        })
                      }
                    >
                      <option value="bars">Frequency Bars (FFT)</option>
                      <option value="wave">Oscilloscope Wave</option>
                      <option value="mirror">Symmetrical Mirror (FFT)</option>
                    </SettingsSelect>

                    <SettingsSelect
                      id="playback-rate-select"
                      data-testid="playback-rate-select"
                      label={
                        <>
                          <Gauge className="h-3.5 w-3.5 neon-text" />
                          <span>Playback Speed</span>
                        </>
                      }
                      valueBadge={`${clampPlaybackRate(settings.playbackRate)}x`}
                      value={clampPlaybackRate(settings.playbackRate)}
                      onChange={(e) =>
                        onUpdateSettings({
                          playbackRate: clampPlaybackRate(Number(e.target.value)),
                        })
                      }
                    >
                      {playbackRateOptions.map((rate) => (
                        <option key={rate} value={rate}>
                          {rate === 1 ? '1x (Normal Speed)' : `${rate}x Speed`}
                        </option>
                      ))}
                    </SettingsSelect>
                  </div>
                </div>
              )}
            </div>

            {/* yt-dlp engine version & manual self-update row */}
            <div
              data-testid="settings-ytdlp-engine-row"
              className="border-t border-slate-200/80 pt-4 dark:border-slate-800/80"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    yt-dlp engine
                  </p>
                  <p
                    data-testid="settings-ytdlp-version-readout"
                    className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400"
                  >
                    {ytDlpInfo?.version ? `v${ytDlpInfo.version}` : 'Loading...'} · Last updated:{' '}
                    {ytDlpLastUpdatedLabel}
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="settings-ytdlp-update-btn"
                  disabled={isUpdatingYtDlp}
                  onClick={() => void handleUpdateYtDlpNow()}
                  className="flex min-h-[38px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-slate-300 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-55 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${isUpdatingYtDlp ? 'animate-spin' : ''}`} />
                  <span>{isUpdatingYtDlp ? 'Updating...' : 'Update now'}</span>
                </button>
              </div>
              {ytDlpNotice && (
                <p
                  role="status"
                  data-testid="settings-ytdlp-update-status"
                  className={`mt-2 rounded-xl border px-3 py-2 text-xs font-medium ${
                    ytDlpNotice.ok
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {ytDlpNotice.message}
                </p>
              )}
            </div>

            {/* SkyTunes v2.0.0-native True Native Kotlin/Compose/Media3 APK (Separate from v1.6.11) */}
            {nativeApkInfo?.available && (
              <div
                data-testid="native-apk-section"
                className="border-t border-cyan-500/30 bg-cyan-500/5 rounded-xl p-3.5 mt-3"
              >
                <div className="flex flex-col gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-2.5 gap-y-1">
                      <p className="flex items-center gap-1.5 text-sm font-semibold text-slate-800 dark:text-slate-100">
                        <Smartphone className="h-4 w-4 neon-text shrink-0" />
                        <span>SkyTunes v{nativeApkInfo.versionName} (100% Native APK)</span>
                      </p>
                      <span
                        data-testid="native-apk-version-readout"
                        className="font-mono text-xs font-medium text-cyan-700 tabular-nums dark:text-cyan-300"
                      >
                        {`Build ${nativeApkInfo.versionCode ?? 40} · ${((nativeApkInfo.sizeBytes ?? 0) / (1024 * 1024)).toFixed(2)} MB · ${nativeApkInfo.abi || 'arm64-v8a'}`}
                      </span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                      True native Kotlin + Jetpack Compose Material 3 + Media3 ExoPlayer + SQLite + Coil + youtubedl-android 0.18.1 (ZERO WebView). Built for Samsung Galaxy A16 alongside untouched v1.6.11.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleDownloadNativeApk()}
                      disabled={isDownloadingNativeApk}
                      data-testid="download-native-apk-btn"
                      className="neon-bg flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-70 whitespace-nowrap shrink-0"
                    >
                      <Download className="h-4 w-4" />
                      <span>
                        {isDownloadingNativeApk
                          ? `Downloading Native APK ${nativeDownloadPct ?? 0}%...`
                          : `Download SkyTunes v${nativeApkInfo.versionName}.apk`}
                      </span>
                    </button>

                    <a
                      href={nativeApkInfo.browserUrl || '/api/mobile/install-native'}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="open-native-installer-tab-link"
                      className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap no-underline"
                    >
                      <Download className="h-3.5 w-3.5 neon-text" />
                      <span>Open Native Installer Tab</span>
                    </a>

                    <button
                      type="button"
                      onClick={() => void handleCopyNativeApkLink()}
                      data-testid="copy-native-apk-link-btn"
                      className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      <span>Copy Native Link</span>
                    </button>
                  </div>

                  {nativeApkNotice && (
                    <p
                      role="status"
                      data-testid="native-apk-download-status"
                      className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-800 dark:text-cyan-200"
                    >
                      {nativeApkNotice}
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Cross-Platform Android APK Auto-Updater & Play-Unlocked Installer */}
            <div data-testid="mobile-apk-section" className="border-t border-slate-200/80 pt-4 dark:border-slate-800/80">
              <div className="flex flex-col gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-2.5 gap-y-1">
                    <p className="flex items-center gap-1.5 text-sm font-semibold text-slate-800 dark:text-slate-100">
                      <Smartphone className="h-4 w-4 neon-text shrink-0" />
                      <span>Skytunes Android APK & Auto-Updater</span>
                    </p>
                    <span
                      data-testid="apk-version-readout"
                      className="font-mono text-xs font-medium text-slate-500 tabular-nums dark:text-slate-400"
                    >
                      {installedApkInfo ? `Installed v${installedApkInfo.versionName} (${installedApkInfo.versionCode})` : ''}
                      {installedApkInfo ? ' · ' : ''}
                      {`Latest v${effectiveVersionName} (${effectiveVersionCode})`}
                      {apkSizeLabel ? ` · ${apkSizeLabel}` : ''}
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                    {isRunningAndroidApk
                      ? hasNewerApk
                        ? `Update v${latestApkInfo?.versionName} is ready — tap Install Update for one-click Android package installation, or share with friends to sideload.`
                        : 'Play-unlocked standalone Android APK — save to Downloads or share directly to sideload onto any other Android device.'
                      : isInstalled
                        ? 'Running as an installed standalone cross-platform app. Download the signed APK below for Android devices.'
                        : 'Play-unlocked signed Android release APK — seamless download & sideload installation across Android 6 through Android 15+.'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {isRunningAndroidApk ? (
                    <button
                      type="button"
                      disabled={isDownloadingApk}
                      onClick={() => void handleAndroidBridgeApkDownload()}
                      data-testid="download-apk-btn"
                      className="neon-bg flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-60 whitespace-nowrap shrink-0"
                    >
                      <Download className="h-4 w-4" />
                      <span>
                        {isDownloadingApk
                          ? 'Installing Update...'
                          : hasNewerApk && latestApkInfo?.versionName
                            ? `Install Update v${latestApkInfo.versionName}`
                            : `Download Skytunes v${effectiveVersionName}.apk`}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleBlobDownloadApk()}
                      disabled={isDownloadingApk}
                      data-testid="download-apk-btn"
                      className="neon-bg flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-70 whitespace-nowrap shrink-0"
                    >
                      <Download className="h-4 w-4" />
                      <span>
                        {isDownloadingApk
                          ? `Downloading ${downloadProgressPct ?? 0}%...`
                          : `Download Skytunes v${effectiveVersionName}.apk`}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void fetchLatestApkInfo(true)}
                    disabled={isCheckingUpdate}
                    data-testid="check-apk-updates-btn"
                    className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-55 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    {isCheckingUpdate ? (
                      <RefreshCw className="h-4 w-4 animate-spin neon-text" />
                    ) : !isRunningAndroidApk || !hasNewerApk ? (
                      <CheckCircle2 className="h-4 w-4 neon-text" />
                    ) : (
                      <RefreshCw className="h-4 w-4 neon-text" />
                    )}
                    <span>{isCheckingUpdate ? 'Checking...' : 'Check Updates'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleShareApkForSideload()}
                    data-testid="share-apk-btn"
                    className="flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <Share2 className="h-4 w-4" />
                    <span>Share APK for Sideload</span>
                  </button>

                  {!isInstalled && !isRunningAndroidApk && isInstallable && (
                    <button
                      type="button"
                      onClick={() => void install()}
                      className="flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                    >
                      <Smartphone className="h-4 w-4" />
                      <span>Install Web App</span>
                    </button>
                  )}

                  {!isInstalled && !isRunningAndroidApk && !isInstallable && (
                    <button
                      type="button"
                      onClick={() => setShowIOSModal(true)}
                      className="flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                    >
                      <Smartphone className="h-4 w-4" />
                      <span>{isIOS ? 'Install on iOS' : 'Mobile Setup Guide'}</span>
                    </button>
                  )}
                </div>
              </div>

              {!isRunningAndroidApk && (isEmbeddedIframe || showDownloadFallback) && (
                <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200/80 bg-slate-100/70 p-2.5 text-[11px] dark:border-slate-800 dark:bg-slate-950/60">
                  <a
                    href={installPageHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="open-installer-tab-link"
                    className="flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap no-underline"
                  >
                    <Download className="h-3.5 w-3.5 neon-text" />
                    <span>Open Installer Tab</span>
                  </a>

                  <button
                    type="button"
                    onClick={() => void handleShareApkFileOrCopy()}
                    data-testid="copy-apk-link-btn"
                    className="flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <span>Copy APK Link</span>
                  </button>
                </div>
              )}

              {apkNotice && (
                <p
                  role="status"
                  data-testid="apk-download-status"
                  className="mt-2.5 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-800 dark:text-cyan-200"
                >
                  {apkNotice}
                </p>
              )}
            </div>
          </div>
        </section>

        {/* Server-First Converter Endpoint (Encrypted on-device, direct internet — no VPN required) */}
        <section
          data-testid="converter-server-settings"
          className="hull-panel rounded-2xl p-5 sm:p-6 lg:col-span-2"
        >
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
            <div>
              <h2 className="flex items-center gap-2 font-display text-lg font-bold text-slate-900 dark:text-slate-50">
                <Server className="h-4 w-4 neon-text shrink-0" />
                <span>Server-First Converter Endpoint</span>
              </h2>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                Optional remote converter URL contacted directly over normal home/mobile internet (no VPN assumed). Any server error, timeout, or invalid audio falls back to your phone&apos;s built-in engine automatically.
              </p>
            </div>
            <span
              data-testid="converter-server-status-badge"
              className={`inline-flex shrink-0 items-center rounded-lg border px-2.5 py-1 font-mono text-[11px] font-semibold ${
                serverConfig.configured
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-300 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
              }`}
            >
              {serverConfig.configured ? 'Server-First + Phone Fallback' : 'Phone-Only Mode'}
            </span>
          </div>

          <form onSubmit={handleSaveServerConfig} className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label
                htmlFor="converter-server-url-input"
                className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Converter Server URL (http:// or https://)
              </label>
              <input
                id="converter-server-url-input"
                data-testid="converter-server-url-input"
                type="url"
                inputMode="url"
                value={serverUrlDraft}
                onChange={(e) => setServerUrlDraft(e.target.value)}
                placeholder="https://your-converter-server.example.com"
                className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="converter-server-token-input"
                className="mb-1.5 flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                <span className="flex items-center gap-1.5">
                  <KeyRound className="h-3.5 w-3.5 neon-text" />
                  <span>Auth Token (Optional · Encrypted on-device)</span>
                </span>
                {serverConfig.hasAuthToken && (
                  <span className="font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                    Stored: {serverConfig.maskedToken}
                  </span>
                )}
              </label>
              <div className="relative">
                <input
                  id="converter-server-token-input"
                  data-testid="converter-server-token-input"
                  type={showServerToken ? 'text' : 'password'}
                  value={serverTokenDraft}
                  onChange={(e) => setServerTokenDraft(e.target.value)}
                  placeholder={
                    serverConfig.hasAuthToken
                      ? 'Leave blank to keep stored encrypted token'
                      : 'Optional Bearer / X-Auth-Token'
                  }
                  autoComplete="off"
                  className="h-11 w-full rounded-xl border border-slate-300 bg-white pl-3.5 pr-11 text-sm text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => setShowServerToken((v) => !v)}
                  aria-label={showServerToken ? 'Hide auth token' : 'Show auth token'}
                  className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                >
                  {showServerToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 md:col-span-2">
              <button
                type="submit"
                disabled={isSavingServerCfg}
                data-testid="save-converter-server-btn"
                className="neon-bg flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                <span>{isSavingServerCfg ? 'Encrypting & Saving...' : 'Save Endpoint'}</span>
              </button>

              <button
                type="button"
                disabled={isTestingServerCfg || (!serverUrlDraft.trim() && !serverConfig.configured)}
                onClick={() => void handleTestServerConfig()}
                data-testid="test-converter-server-btn"
                className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-45 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isTestingServerCfg ? 'animate-spin' : ''}`} />
                <span>{isTestingServerCfg ? 'Testing...' : 'Test Connection'}</span>
              </button>

              {(serverConfig.configured || serverUrlDraft.trim()) && (
                <button
                  type="button"
                  disabled={isSavingServerCfg}
                  onClick={() => void handleClearServerConfig()}
                  data-testid="clear-converter-server-btn"
                  className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-rose-500/35 px-3.5 text-xs font-semibold text-rose-600 hover:bg-rose-500/10 disabled:opacity-45 dark:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Clear</span>
                </button>
              )}
            </div>
          </form>

          {serverCfgNotice && (
            <p
              role="status"
              data-testid="converter-server-status-msg"
              className={`mt-3 rounded-xl border px-3 py-2 text-xs font-medium ${
                serverCfgNotice.ok
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400'
              }`}
            >
              {serverCfgNotice.message}
            </p>
          )}
        </section>
      </div>
      )}

      {/* Honest Audio Engine & Changelog Disclosure */}
      {(settingsCategory === 'all' || settingsCategory === 'changelog') && (
        <section
          data-testid="honest-audio-changelog-section"
          className="hull-panel rounded-2xl p-5 sm:p-6"
        >
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-50">
            Audio Engine Transparency &amp; v1.6.9 Notes
          </h2>
          <div className="mt-3 grid grid-cols-1 gap-3 text-xs leading-relaxed text-slate-600 md:grid-cols-3 dark:text-slate-300">
            <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-950/40">
              <p className="font-bold text-slate-800 dark:text-slate-100">
                Zero-Flash Dark Startup &amp; 60 fps Lists
              </p>
              <p className="mt-1">
                Native Android splash theme (<code>SkytunesTheme.Splash</code>), dark{' '}
                <code>WebView</code> overlay until first JS paint, synchronous pre-paint dark boot,
                windowed track virtualization, and CSS artwork gradients replace heavy blurs.
              </p>
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-950/40">
              <p className="font-bold text-slate-800 dark:text-slate-100">
                Normalization OFF by Default &amp; Visualizer Honesty
              </p>
              <p className="mt-1">
                Volume normalization defaults to <strong>OFF</strong> across all outputs so tracks
                play with original dynamics unless you enable it. If hardware <code>Visualizer</code>{' '}
                FFT is unavailable on a device, a clearly labeled decorative fallback appears.
              </p>
            </div>
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-3.5 dark:border-rose-500/20">
              <p className="font-bold text-slate-800 dark:text-slate-100">
                Why Dolby Atmos Is Excluded
              </p>
              <p className="mt-1">
                Dolby Atmos is <strong>NOT</strong> included in SkyTunes. True Dolby Atmos requires
                proprietary Dolby licensing, OEM/chipset certification, and Atmos-encoded source
                audio. Only real Android AudioFX &amp; Web Audio DSP controls are exposed.
              </p>
            </div>
          </div>
        </section>
      )}

      {showIOSModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="mobile-install-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
        >
          <div className="hull-panel w-full max-w-md rounded-2xl p-6 shadow-2xl">
            <h3
              id="mobile-install-title"
              className="font-display text-lg font-bold text-slate-900 dark:text-slate-50"
            >
              Install Skytunes on Android & iOS
            </h3>
            <div className="mt-3 space-y-2.5 text-sm text-slate-600 dark:text-slate-300">
              <p>
                <strong>Android Standalone App (Skytunes.apk):</strong> Tap <strong>Download Skytunes.apk</strong>, open the downloaded file on Android, and allow app installs from your browser when prompted. Runs as its own standalone Android app with a native background playback service and bundled UI.
              </p>
              <p>
                <strong>iPhone & iPad (Safari):</strong> Tap the Share button in Safari, then choose <strong>Add to Home Screen</strong>.
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Streams cleanly with up to 500 MB LRU cache and one-tap Library, Folder, and Playlist high-quality downloads. Need the project packaging templates?{' '}
                <a
                  href="/api/mobile/android-kit.zip"
                  download="skytunes-android-apk-kit.zip"
                  className="font-medium neon-text underline"
                >
                  Download Source Kit (.zip)
                </a>
                .
              </p>
            </div>
            <div className="mt-5 flex flex-col gap-2 sm:flex-row">
              {isRunningAndroidApk ? (
                <button
                  type="button"
                  onClick={() => void handleAndroidBridgeApkDownload()}
                  className="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <Download className="h-4 w-4" />
                  <span>Save Latest APK</span>
                </button>
              ) : (
                <a
                  href={isEmbeddedIframe ? installPageHref : directApkHref}
                  target={isEmbeddedIframe ? '_blank' : undefined}
                  rel={isEmbeddedIframe ? 'noopener noreferrer' : undefined}
                  download={isEmbeddedIframe ? undefined : effectiveFileName}
                  onClick={handleNativeApkLinkClick}
                  className="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap no-underline"
                >
                  <Download className="h-4 w-4" />
                  <span>Download Latest APK</span>
                </a>
              )}
              <button
                type="button"
                onClick={() => setShowIOSModal(false)}
                className="neon-bg h-11 flex-1 rounded-xl text-sm font-semibold"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export const SettingsView = memo(SettingsViewComponent);

