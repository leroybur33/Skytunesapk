import React, { memo, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileAudio2,
  FolderCheck,
  FolderOpen,
  FolderPlus,
  HardDrive,
  HardDriveUpload,
  KeyRound,
  Link2,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  Share2,
  Square,
  X,
} from 'lucide-react';
import type {
  YtDlpBatchJob,
  YtDlpBitrate,
  YtDlpEngineInfo,
  YtDlpFormat,
  YtDlpTrackItem,
  YtDlpUpdateResult,
} from '../types/skytunes';
import { formatDuration } from '../utils/audioMath';
import {
  AutoSaveDestinationInfo,
  clearWebAutoSaveDirectory,
  pickWebAutoSaveDirectory,
  readCurrentAutoSaveInfo,
  writeUrlToWebCustomDirectory,
} from '../utils/autoSaveStorage';
import { summarizeConversionQueue } from '../utils/youtubeEngine';
import { validateMediaUrl } from '../utils/ytdlpParser';

interface AndroidExtractorBridge {
  canNativeShare?: () => boolean;
  shareAudioUrl?: (url: string, fileName: string, mimeType: string) => void;
  saveAudioUrl?: (url: string, fileName: string, mimeType: string) => void;
  pickLocalAudioFolder?: () => void;
  pickAutoSaveFolder?: () => void;
  getAutoSaveFolder?: () => string;
  clearAutoSaveFolder?: () => void;
}

function getAndroidBridge(): AndroidExtractorBridge | undefined {
  return (window as unknown as { SkytunesAndroidBridge?: AndroidExtractorBridge })
    .SkytunesAndroidBridge;
}

function guessMimeForFileName(fileName?: string): string {
  const lower = (fileName || '').toLowerCase();
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.m4a') || lower.endsWith('.aac')) return 'audio/mp4';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.flac')) return 'audio/flac';
  if (lower.endsWith('.opus') || lower.endsWith('.ogg')) return 'audio/ogg';
  if (lower.endsWith('.webm')) return 'audio/webm';
  return 'audio/mp4';
}

interface ExtractorViewProps {
  foldersCount?: number;
  tracksCount?: number;
  isAddingFolder?: boolean;
  isPickingDrive?: boolean;
  folderError?: string | null;
  onAddPublicFolder?: (folderUrlOrId: string, customName?: string) => Promise<boolean>;
  onOpenGooglePicker?: () => Promise<void>;
  onPickWebLocalFolder?: (files: FileList | null) => Promise<boolean>;
  onOpenLibrary?: () => void;
  onOpenServerSettings?: () => void;
}

const ExtractorViewComponent: React.FC<ExtractorViewProps> = ({
  foldersCount = 0,
  tracksCount = 0,
  isAddingFolder = false,
  isPickingDrive = false,
  folderError = null,
  onAddPublicFolder,
  onOpenGooglePicker,
  onPickWebLocalFolder,
  onOpenLibrary,
  onOpenServerSettings,
}) => {
  const [driveFolderInput, setDriveFolderInput] = useState('');
  const [driveFolderLabel, setDriveFolderLabel] = useState('');
  const [driveMountSuccess, setDriveMountSuccess] = useState<string | null>(null);
  const webFolderInputRef = useRef<HTMLInputElement | null>(null);

  const [urlInput, setUrlInput] = useState('');
  const [format, setFormat] = useState<YtDlpFormat>('mp3');
  const [bitrate, setBitrate] = useState<YtDlpBitrate>('320');
  const [embedMetadata, setEmbedMetadata] = useState(true);
  const [normalizeAudio, setNormalizeAudio] = useState(false);

  // Engine version & auto-update state
  const [engineInfo, setEngineInfo] = useState<YtDlpEngineInfo | null>(null);
  const [isUpdatingEngine, setIsUpdatingEngine] = useState(false);
  const [updateFeedback, setUpdateFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [showRelayConfig, setShowRelayConfig] = useState(false);
  const [relayInput, setRelayInput] = useState('');
  const [isSavingRelay, setIsSavingRelay] = useState(false);

  // Local video/audio file upload & optional YouTube session cookies (in-memory only)
  const [selectedLocalFile, setSelectedLocalFile] = useState<File | null>(null);
  const [showCookiesPanel, setShowCookiesPanel] = useState(false);
  const [cookiesInput, setCookiesInput] = useState('');
  const localFileInputRef = useRef<HTMLInputElement | null>(null);

  // URL Preview & Active Batch Job
  const [isInspecting, setIsInspecting] = useState(false);
  const [previewInfo, setPreviewInfo] = useState<{
    title: string;
    isPlaylist: boolean;
    entries: YtDlpTrackItem[];
  } | null>(null);
  const [inputError, setInputError] = useState<string | null>(null);
  const [activeJob, setActiveJob] = useState<YtDlpBatchJob | null>(null);
  const [autoSavedCountState, setAutoSavedCountState] = useState(0);
  const [autoSaveInfo, setAutoSaveInfo] = useState<AutoSaveDestinationInfo>({
    mode: 'web-downloads',
    isCustom: false,
    label: 'Downloads Folder',
    canPickFolder: true,
  });
  const [folderPickerNotice, setFolderPickerNotice] = useState<string | null>(null);
  const eventSourceRef = useRef<EventSource | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const autoSavedKeysRef = useRef<Set<string>>(new Set());

  const androidBridge = getAndroidBridge();
  const isAndroidNative = Boolean(
    androidBridge?.canNativeShare?.() || androidBridge?.pickLocalAudioFolder
  );

  const loadEngineVersion = async () => {
    try {
      const res = await fetch('/api/converter/version', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as YtDlpEngineInfo;
      setEngineInfo(data);
      if (data.relayUrl !== undefined) {
        setRelayInput(data.relayUrl || '');
      }
      if (data.mode === 'android-native' && !data.ffmpegAvailable) {
        setFormat((prev) => (prev === 'mp3' ? 'm4a' : prev));
      }
    } catch {
      // ignore initial version probe failure
    }
  };

  const refreshAutoSave = async () => {
    try {
      const info = await readCurrentAutoSaveInfo();
      setAutoSaveInfo(info);
    } catch {
      // ignore read error
    }
  };

  useEffect(() => {
    // Lazy-init yt-dlp + background 24h auto-update check ONLY when user opens Convert/Downloads
    void fetch('/api/converter/init', { method: 'POST', cache: 'no-store' })
      .catch(() => {})
      .finally(() => {
        void loadEngineVersion();
      });
    void refreshAutoSave();

    const onFolderCallback = () => {
      void refreshAutoSave();
    };
    (window as unknown as { __skytunesAutoSaveFolderPicked?: () => void }).__skytunesAutoSaveFolderPicked =
      onFolderCallback;

    return () => {
      eventSourceRef.current?.close();
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
      }
      if (
        (window as unknown as { __skytunesAutoSaveFolderPicked?: () => void })
          .__skytunesAutoSaveFolderPicked === onFolderCallback
      ) {
        delete (window as unknown as { __skytunesAutoSaveFolderPicked?: () => void })
          .__skytunesAutoSaveFolderPicked;
      }
    };
  }, []);

  const handlePickAutoSaveFolder = async () => {
    setFolderPickerNotice(null);
    const bridge = getAndroidBridge();
    if (bridge?.pickAutoSaveFolder) {
      bridge.pickAutoSaveFolder();
      return;
    }
    const res = await pickWebAutoSaveDirectory();
    if (res.ok) {
      const refreshed = await readCurrentAutoSaveInfo();
      setAutoSaveInfo(refreshed);
      setFolderPickerNotice(`Auto-save destination set to "${res.folderName || 'Selected Folder'}"`);
    } else if (res.error) {
      setFolderPickerNotice(res.error);
    }
  };

  const handleResetAutoSaveFolder = async () => {
    setFolderPickerNotice(null);
    const bridge = getAndroidBridge();
    if (bridge?.clearAutoSaveFolder) {
      bridge.clearAutoSaveFolder();
    }
    await clearWebAutoSaveDirectory();
    const refreshed = await readCurrentAutoSaveInfo();
    setAutoSaveInfo(refreshed);
    setFolderPickerNotice('Reset destination to standard Downloads.');
  };

  const stopJobWatchers = () => {
    eventSourceRef.current?.close();
    eventSourceRef.current = null;
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  // Auto-save every converted track directly to Downloads/Skytunes (Android) or browser Downloads (Web)
  // Runs reliably for single URLs, playlist URLs (up to 350 tracks), and local files.
  useEffect(() => {
    if (!activeJob) return;

    const newlyCompleted = activeJob.items.filter((item) => {
      if (item.status !== 'completed') return false;
      if (!item.autoSaved && !item.downloadReadyUrl) return false;
      const key = `${activeJob.jobId}:${item.index}`;
      return !autoSavedKeysRef.current.has(key);
    });

    if (newlyCompleted.length > 0) {
      const bridge = getAndroidBridge();
      newlyCompleted.forEach((item, offsetIdx) => {
        const key = `${activeJob.jobId}:${item.index}`;
        autoSavedKeysRef.current.add(key);

        if (item.autoSaved) {
          // Already saved natively to custom folder or Downloads/Skytunes by Android engine
          return;
        }
        if (!item.downloadReadyUrl) return;

        const itemName =
          item.fileName ||
          `skytunes-track-${item.index}.${(item.actualFormat || activeJob.format || 'mp3').toLowerCase()}`;
        const itemMime = guessMimeForFileName(itemName);
        const readyUrl = item.downloadReadyUrl;

        if (bridge?.saveAudioUrl) {
          bridge.saveAudioUrl(readyUrl, itemName, itemMime);
        } else if (autoSaveInfo.mode === 'web-custom-folder') {
          void writeUrlToWebCustomDirectory(readyUrl, itemName).then((res) => {
            if (res.saved) return;
            // Fallback to standard anchor download if direct handle write fails
            window.setTimeout(() => {
              const anchor = document.createElement('a');
              anchor.href = readyUrl;
              anchor.download = itemName;
              anchor.rel = 'noopener';
              anchor.style.display = 'none';
              document.body.appendChild(anchor);
              anchor.click();
              window.setTimeout(() => {
                try {
                  document.body.removeChild(anchor);
                } catch {
                  // ignore cleanup error
                }
              }, 300);
            }, offsetIdx * 220);
          });
        } else {
          window.setTimeout(() => {
            const anchor = document.createElement('a');
            anchor.href = readyUrl;
            anchor.download = itemName;
            anchor.rel = 'noopener';
            anchor.style.display = 'none';
            document.body.appendChild(anchor);
            anchor.click();
            window.setTimeout(() => {
              try {
                document.body.removeChild(anchor);
              } catch {
                // ignore cleanup error
              }
            }, 300);
          }, offsetIdx * 220);
        }
      });
    }

    const jobSavedCount = activeJob.items.filter(
      (it) =>
        it.status === 'completed' &&
        (it.autoSaved || autoSavedKeysRef.current.has(`${activeJob.jobId}:${it.index}`))
    ).length;
    setAutoSavedCountState(jobSavedCount);
  }, [activeJob, autoSaveInfo.mode]);

  const handleSubmitPublicDriveFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onAddPublicFolder) return;
    setDriveMountSuccess(null);
    const ok = await onAddPublicFolder(driveFolderInput, driveFolderLabel);
    if (ok) {
      const mountedName = driveFolderLabel.trim() || 'Google Drive folder';
      setDriveFolderInput('');
      setDriveFolderLabel('');
      setDriveMountSuccess(`Mounted ${mountedName} into your Library.`);
    }
  };

  const handleUpdateYtDlp = async () => {
    setIsUpdatingEngine(true);
    setUpdateFeedback(null);
    try {
      const res = await fetch('/api/converter/update', { method: 'POST' });
      const data = (await res.json()) as YtDlpUpdateResult;
      if (res.ok && data.ok) {
        setUpdateFeedback({
          ok: true,
          message: data.message || `Skytunes Engine v${data.currentVersion} ready`,
        });
        await loadEngineVersion();
      } else {
        setUpdateFeedback({
          ok: false,
          message: data.error || data.message || 'Could not update converter engine.',
        });
      }
    } catch {
      setUpdateFeedback({
        ok: false,
        message: 'Network error while updating converter engine.',
      });
    } finally {
      setIsUpdatingEngine(false);
    }
  };

  const handleSaveRelayUrl = async () => {
    setIsSavingRelay(true);
    setUpdateFeedback(null);
    try {
      const res = await fetch('/api/converter/relay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ relayUrl: relayInput.trim() }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        relayUrl?: string;
        reachable?: boolean;
        error?: string;
      };
      if (!res.ok) {
        setUpdateFeedback({ ok: false, message: data.error || 'Invalid relay URL.' });
      } else {
        await loadEngineVersion();
        setUpdateFeedback({
          ok: true,
          message: data.relayUrl
            ? data.reachable
              ? 'Connected to external FFmpeg Server Relay.'
              : 'Saved relay URL (currently unreachable; using On-Device Android Engine).'
            : 'Switched back to On-Device Android Engine.',
        });
      }
    } catch {
      setUpdateFeedback({ ok: false, message: 'Failed to save relay URL.' });
    } finally {
      setIsSavingRelay(false);
    }
  };

  const handlePickDeviceOrCloudFolder = async () => {
    setDriveMountSuccess(null);
    if (isAndroidNative && onOpenGooglePicker) {
      await onOpenGooglePicker();
      return;
    }
    webFolderInputRef.current?.click();
  };

  const handleInspect = async () => {
    const check = validateMediaUrl(urlInput);
    if (!check.valid || !check.normalizedUrl) {
      setInputError(check.reason || 'Enter a valid URL.');
      return;
    }
    setUrlInput(check.normalizedUrl);
    setInputError(null);
    setIsInspecting(true);
    try {
      const res = await fetch('/api/converter/inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: check.normalizedUrl,
          cookies: cookiesInput.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const msg = data.error || 'Inspection failed.';
        setInputError(msg);
        if (String(msg).toLowerCase().includes('cookie') || String(msg).toLowerCase().includes('bot')) {
          setShowCookiesPanel(true);
        }
      } else {
        setPreviewInfo(data);
      }
    } catch {
      setInputError('Network error while inspecting URL.');
    } finally {
      setIsInspecting(false);
    }
  };

  const attachJobWatchers = (jobData: YtDlpBatchJob) => {
    setActiveJob(jobData);

    const handleUpdatedJob = (updated: YtDlpBatchJob) => {
      setActiveJob(updated);
      if (
        updated.status === 'completed' ||
        updated.status === 'error' ||
        updated.status === 'cancelled' ||
        updated.status === 'paused'
      ) {
        stopJobWatchers();
        if (updated.status === 'error') {
          const errText = updated.error || updated.items.find((it) => it.error)?.error || '';
          if (errText.toLowerCase().includes('cookie') || errText.toLowerCase().includes('bot')) {
            setShowCookiesPanel(true);
          }
        }
      }
    };

    const es = new EventSource(`/api/converter/jobs/${encodeURIComponent(jobData.jobId)}/events`);
    eventSourceRef.current = es;
    es.onmessage = (evt) => {
      try {
        const updated = JSON.parse(evt.data) as YtDlpBatchJob;
        handleUpdatedJob(updated);
      } catch {
        // ignore malformed SSE chunk
      }
    };

    // Polling fallback guarantees live updates even if WebView throttles SSE
    pollTimerRef.current = window.setInterval(async () => {
      try {
        const pollRes = await fetch(`/api/converter/jobs/${encodeURIComponent(jobData.jobId)}`, {
          cache: 'no-store',
        });
        if (!pollRes.ok) return;
        const pollJob = (await pollRes.json()) as YtDlpBatchJob;
        handleUpdatedJob(pollJob);
      } catch {
        // ignore transient poll failure
      }
    }, 1200);
  };

  const handleStartExtraction = async (e: React.FormEvent) => {
    e.preventDefault();

    // Path A: Convert uploaded local video or audio file and auto-save locally
    if (selectedLocalFile) {
      setInputError(null);
      stopJobWatchers();
      try {
        const headers: Record<string, string> = {
          'Content-Type': selectedLocalFile.type || 'application/octet-stream',
          'x-skytunes-filename': encodeURIComponent(selectedLocalFile.name),
          'x-skytunes-format': format,
          'x-skytunes-bitrate': bitrate,
          'x-skytunes-destination': 'direct-download',
          'x-skytunes-metadata': String(embedMetadata),
          'x-skytunes-normalize': String(normalizeAudio),
        };
        const res = await fetch('/api/converter/upload', {
          method: 'POST',
          headers,
          body: selectedLocalFile,
        });
        const jobData = (await res.json()) as YtDlpBatchJob & { error?: string };
        if (!res.ok) {
          setInputError(jobData.error || 'Failed to convert local media file.');
          return;
        }
        attachJobWatchers(jobData);
      } catch {
        setInputError('Unable to upload video or audio file for conversion.');
      }
      return;
    }

    // Path B: Extract & convert YouTube song, playlist, or direct media URL and auto-save locally
    const check = validateMediaUrl(urlInput);
    if (!check.valid || !check.normalizedUrl) {
      setInputError(check.reason || 'Enter a valid YouTube URL or choose a local video/audio file.');
      return;
    }
    setUrlInput(check.normalizedUrl);

    setInputError(null);
    stopJobWatchers();

    try {
      const res = await fetch('/api/converter/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: check.normalizedUrl,
          format,
          bitrate,
          destination: 'direct-download',
          embedMetadata,
          normalizeAudio,
          cookies: cookiesInput.trim() || undefined,
        }),
      });
      const jobData = (await res.json()) as YtDlpBatchJob & { error?: string };
      if (!res.ok) {
        setInputError(jobData.error || 'Failed to launch conversion.');
        return;
      }

      attachJobWatchers(jobData);
    } catch {
      setInputError('Unable to start audio conversion job.');
    }
  };

  const handlePauseJob = async () => {
    if (!activeJob) return;
    try {
      const res = await fetch(`/api/converter/jobs/${encodeURIComponent(activeJob.jobId)}/pause`, {
        method: 'POST',
      });
      if (res.ok) {
        const pausedJob = (await res.json()) as YtDlpBatchJob;
        stopJobWatchers();
        setActiveJob(pausedJob);
      }
    } catch {
      // ignore pause request error
    }
  };

  const handleResumeJob = async () => {
    if (!activeJob) return;
    try {
      const res = await fetch(`/api/converter/jobs/${encodeURIComponent(activeJob.jobId)}/resume`, {
        method: 'POST',
      });
      if (res.ok) {
        const resumedJob = (await res.json()) as YtDlpBatchJob;
        attachJobWatchers(resumedJob);
      }
    } catch {
      // ignore resume request error
    }
  };

  const handleCancelJob = async () => {
    if (!activeJob) return;
    await fetch(`/api/converter/jobs/${encodeURIComponent(activeJob.jobId)}/cancel`, {
      method: 'POST',
    }).catch(() => {});
    stopJobWatchers();
  };

  const effectiveFormatLabel = (item: YtDlpTrackItem, fallbackFormat: string) =>
    (item.actualFormat || fallbackFormat).toUpperCase();

  const queueSummary = activeJob ? summarizeConversionQueue(activeJob.items) : null;

  return (
    <div className="flex flex-col gap-6">
      {/* Mount Cloud or Local Folder Setup (Works on every device & sideloaded APK with zero lock-in) */}
      {onAddPublicFolder && (
        <section className="hull-panel rounded-2xl p-5">
          <div className="flex flex-col justify-between gap-4 xl:flex-row xl:items-end">
            <div className="max-w-lg">
              <div className="flex flex-wrap items-baseline gap-2.5">
                <h1 className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
                  Mount Cloud or Local Folder
                </h1>
                {tracksCount > 0 && (
                  <span className="font-mono text-xs font-medium text-slate-500 tabular-nums dark:text-slate-400">
                    {foldersCount} {foldersCount === 1 ? 'folder' : 'folders'} · {tracksCount} tracks
                  </span>
                )}
              </div>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                Anyone can paste a public Google Drive folder link (&ldquo;Anyone with the link&rdquo;, zero login) or pick a device/cloud folder via Android or browser storage.
              </p>
            </div>

            <form
              onSubmit={handleSubmitPublicDriveFolder}
              className="flex flex-1 flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center xl:justify-end"
            >
              <input
                ref={webFolderInputRef}
                type="file"
                multiple
                accept="audio/*,.mp3,.m4a,.wav,.flac,.ogg,.opus,.aac"
                className="hidden"
                {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
                onChange={async (e) => {
                  const files = e.target.files;
                  if (files && files.length > 0 && onPickWebLocalFolder) {
                    const ok = await onPickWebLocalFolder(files);
                    if (ok) {
                      setDriveMountSuccess('Mounted selected folder into your Library.');
                    }
                  }
                  e.target.value = '';
                }}
              />
              <div className="min-w-[220px] flex-1">
                <label htmlFor="drive-folder-url" className="sr-only">
                  Public Google Drive folder URL or ID
                </label>
                <input
                  id="drive-folder-url"
                  type="text"
                  value={driveFolderInput}
                  onChange={(e) => setDriveFolderInput(e.target.value)}
                  placeholder="https://drive.google.com/drive/folders/..."
                  className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
                />
              </div>
              <div className="sm:w-36">
                <label htmlFor="drive-folder-label" className="sr-only">
                  Optional folder label
                </label>
                <input
                  id="drive-folder-label"
                  type="text"
                  value={driveFolderLabel}
                  onChange={(e) => setDriveFolderLabel(e.target.value)}
                  placeholder="Label (optional)"
                  className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  disabled={isAddingFolder}
                  className="neon-bg flex h-11 min-w-[44px] items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <FolderPlus className="h-4 w-4" />
                  <span>{isAddingFolder ? 'Scanning...' : 'Mount Drive Link'}</span>
                </button>
                {(isAndroidNative || onPickWebLocalFolder) && (
                  <button
                    type="button"
                    disabled={isAddingFolder || isPickingDrive}
                    onClick={() => void handlePickDeviceOrCloudFolder()}
                    data-testid="pick-local-cloud-folder-btn"
                    aria-label="Pick a local device or synced cloud folder"
                    className="flex h-11 min-w-[44px] items-center justify-center gap-2 rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    {isPickingDrive || isAddingFolder ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <HardDrive className="h-4 w-4 neon-text" />
                    )}
                    <span>{isPickingDrive ? 'Picking...' : 'Device / Cloud Folder'}</span>
                  </button>
                )}
                {!isAndroidNative && onOpenGooglePicker && (
                  <button
                    type="button"
                    disabled={isPickingDrive}
                    onClick={() => void onOpenGooglePicker()}
                    aria-label="Open Google Picker to select Drive audio or folders"
                    className="flex h-11 min-w-[44px] items-center justify-center gap-2 rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    {isPickingDrive ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <FolderOpen className="h-4 w-4 neon-text" />
                    )}
                    <span>Google Picker</span>
                  </button>
                )}
              </div>
            </form>
          </div>

          {folderError && (
            <p role="alert" className="mt-3 text-sm text-rose-500">
              {folderError}
            </p>
          )}

          {driveMountSuccess && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-700 dark:text-emerald-300">
              <span className="font-medium">{driveMountSuccess}</span>
              {onOpenLibrary && (
                <button
                  type="button"
                  onClick={onOpenLibrary}
                  className="font-semibold underline hover:opacity-80"
                >
                  Open Library
                </button>
              )}
            </div>
          )}
        </section>
      )}

      {/* Main Audio URL & Playlist Converter Configuration */}
      <section className="hull-panel rounded-2xl p-5">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-baseline gap-2.5">
              <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-50">
                YouTube & Media Audio Converter
              </h2>
              {engineInfo && (
                <span className="font-mono text-xs font-medium text-slate-500 tabular-nums dark:text-slate-400">
                  {engineInfo.mode === 'yt-dlp' ? `yt-dlp ${engineInfo.version}` : `v${engineInfo.version}`}
                  {engineInfo.serverConfigured
                    ? ' · Server-First + yt-dlp Fallback'
                    : engineInfo.mode === 'yt-dlp'
                      ? engineInfo.ffmpegAvailable
                        ? ' · FFmpeg · YTMate Fallback'
                        : ' · YTMate Fallback'
                      : engineInfo.mode === 'android-native'
                        ? ' · On-Phone Engine'
                        : engineInfo.ffmpegAvailable
                          ? ' · YTMate Engine · FFmpeg'
                          : ' · YTMate Engine'}
                </span>
              )}
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Paste any public YouTube song URL, playlist URL (up to 350 tracks), or pick a local file. Converted audio auto-saves straight to {isAndroidNative ? 'Downloads/Skytunes on your device' : 'your Downloads folder'}.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleUpdateYtDlp()}
              disabled={isUpdatingEngine}
              data-testid="ytdlp-auto-update-btn"
              className="flex min-h-[44px] items-center gap-2 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3.5 text-xs font-semibold text-cyan-700 transition hover:bg-cyan-500/20 disabled:opacity-50 dark:text-cyan-300 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-4 w-4 ${isUpdatingEngine ? 'animate-spin' : ''}`} />
              <span>{isUpdatingEngine ? 'Updating Engine...' : 'Update Engine'}</span>
            </button>

            {onOpenServerSettings && (
              <button
                type="button"
                onClick={onOpenServerSettings}
                data-testid="extractor-server-settings-btn"
                className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <Server className="h-3.5 w-3.5" />
                <span>Server Endpoint</span>
              </button>
            )}

            {isAndroidNative && (
              <button
                type="button"
                onClick={() => setShowRelayConfig((v) => !v)}
                className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <Server className="h-3.5 w-3.5" />
                <span>Relay</span>
              </button>
            )}
          </div>
        </div>

        {updateFeedback && (
          <p
            role="status"
            data-testid="ytdlp-update-status"
            className={`mt-3 rounded-xl border px-3 py-2 text-xs font-medium ${
              updateFeedback.ok
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400'
            }`}
          >
            {updateFeedback.message}
          </p>
        )}

        {showRelayConfig && isAndroidNative && (
          <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/50">
            <label
              htmlFor="ytdlp-relay-url"
              className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              Optional Desktop / Self-Hosted Skytunes Relay URL (for FFmpeg MP3/FLAC)
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id="ytdlp-relay-url"
                type="text"
                inputMode="url"
                value={relayInput}
                onChange={(e) => setRelayInput(e.target.value)}
                placeholder="Leave empty for built-in On-Device Android extractor (e.g. http://192.168.1.50:3000)"
                className="h-10 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
              />
              <button
                type="button"
                disabled={isSavingRelay}
                onClick={() => void handleSaveRelayUrl()}
                className="flex h-10 items-center justify-center rounded-xl border border-slate-300 px-4 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                {isSavingRelay ? 'Saving...' : 'Save Relay'}
              </button>
            </div>
          </div>
        )}

        <form onSubmit={handleStartExtraction} className="mt-5 flex flex-col gap-5">
          <div>
            <label
              htmlFor="ytdlp-source-url"
              className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              YouTube Song, Playlist, Media URL — or Local Video/Audio File
            </label>
            <div className="flex flex-col gap-2.5 sm:flex-row">
              <div className="relative min-w-0 flex-1">
                <Link2 className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="ytdlp-source-url"
                  type="text"
                  inputMode="url"
                  value={urlInput}
                  onChange={(e) => {
                    setUrlInput(e.target.value);
                    if (selectedLocalFile) setSelectedLocalFile(null);
                  }}
                  placeholder="https://www.youtube.com/playlist?list=... or https://youtu.be/..."
                  className="h-11 w-full rounded-xl border border-slate-300 bg-white pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <input
                  ref={localFileInputRef}
                  type="file"
                  accept="video/*,audio/*,.mp4,.mkv,.webm,.mov,.m4v,.avi,.3gp,.mp3,.m4a,.wav,.flac,.ogg,.opus"
                  className="hidden"
                  onChange={(e) => {
                    const picked = e.target.files?.[0] || null;
                    setSelectedLocalFile(picked);
                    setInputError(null);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => localFileInputRef.current?.click()}
                  data-testid="converter-local-file-btn"
                  className="flex h-11 min-w-[44px] items-center justify-center gap-2 rounded-xl border border-slate-300 px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <FileAudio2 className="h-4 w-4 neon-text" />
                  <span>Select Video/Audio</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleInspect()}
                  disabled={isInspecting || Boolean(selectedLocalFile)}
                  className="flex h-11 min-w-[44px] items-center justify-center gap-2 rounded-xl border border-slate-300 px-4 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  {isInspecting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Search className="h-4 w-4" />
                  )}
                  <span>Preview Tracks</span>
                </button>
              </div>
            </div>

            {selectedLocalFile && (
              <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3.5 py-2 text-xs text-slate-800 dark:text-slate-100">
                <span className="truncate font-medium">
                  Local file selected: {selectedLocalFile.name} (
                  {(selectedLocalFile.size / (1024 * 1024)).toFixed(2)} MB)
                </span>
                <button
                  type="button"
                  aria-label="Clear selected local file"
                  onClick={() => setSelectedLocalFile(null)}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            <div className="mt-2 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowCookiesPanel((v) => !v)}
                className="flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-cyan-500 dark:text-slate-400"
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>
                  {showCookiesPanel
                    ? 'Hide YouTube Session Cookies'
                    : 'Optional: YouTube Session Cookies (for bot-gated links)'}
                </span>
              </button>
            </div>

            {showCookiesPanel && (
              <div className="mt-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/50">
                <label
                  htmlFor="ytdlp-session-cookies"
                  className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Optional YouTube Cookies (Netscape cookies.txt or Cookie header — held in memory only for this conversion)
                </label>
                <textarea
                  id="ytdlp-session-cookies"
                  rows={2}
                  value={cookiesInput}
                  onChange={(e) => setCookiesInput(e.target.value)}
                  placeholder="Paste Netscape cookies.txt content or Cookie header if cloud server hits YouTube bot verification..."
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
                />
              </div>
            )}

            {inputError && (
              <p role="alert" className="mt-2 text-sm text-rose-500">
                {inputError}
              </p>
            )}
          </div>

          {/* Conversion Options Grid */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div>
              <label
                htmlFor="ytdlp-format"
                className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Output Audio Format
              </label>
              <select
                id="ytdlp-format"
                value={format}
                onChange={(e) => setFormat(e.target.value as YtDlpFormat)}
                className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
              >
                <option value="m4a">M4A / AAC (Fast Native Android & Universal)</option>
                <option value="mp3">
                  MP3 {engineInfo?.mode === 'android-native' && !engineInfo?.ffmpegAvailable ? '(YTMate Native MP3)' : '(Universal High Compatibility)'}
                </option>
                <option value="wav">WAV (Uncompressed PCM)</option>
                <option value="opus">OPUS (Efficient Web Stream)</option>
                <option value="flac">
                  FLAC {engineInfo?.mode === 'android-native' && !engineInfo?.ffmpegAvailable ? '(Auto M4A on Device)' : '(Lossless Archive)'}
                </option>
              </select>
            </div>

            <div>
              <label
                htmlFor="ytdlp-bitrate"
                className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Bitrate & Fidelity
              </label>
              <select
                id="ytdlp-bitrate"
                value={bitrate}
                onChange={(e) => setBitrate(e.target.value as YtDlpBitrate)}
                className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
              >
                <option value="320">320 kbps · Studio High Quality</option>
                <option value="256">256 kbps · Transparent High</option>
                <option value="192">192 kbps · Standard Stream</option>
                <option value="128">128 kbps · Compact Bandwidth</option>
              </select>
            </div>

            <div className="flex flex-col justify-end gap-2">
              <label className="flex min-h-[24px] cursor-pointer items-center gap-2.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={embedMetadata}
                  onChange={(e) => setEmbedMetadata(e.target.checked)}
                  className="h-4 w-4 rounded accent-cyan-400"
                />
                <span>Embed ID3 track metadata</span>
              </label>
              <label className="flex min-h-[24px] cursor-pointer items-center gap-2.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={normalizeAudio}
                  onChange={(e) => setNormalizeAudio(e.target.checked)}
                  className="h-4 w-4 rounded accent-cyan-400"
                />
                <span>Normalize loudness (FFmpeg loudnorm)</span>
              </label>
            </div>
          </div>

          {engineInfo?.note && engineInfo.mode === 'android-native' && (
            <p className="text-xs text-slate-500 dark:text-slate-400">{engineInfo.note}</p>
          )}

          {/* Save Destination: Custom Auto-Save Folder */}
          <div
            data-testid="ytmate-local-save-banner"
            className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:flex-row sm:items-center dark:border-slate-800 dark:bg-slate-900/40"
          >
            <div className="flex items-start gap-2.5">
              <FolderCheck className="mt-0.5 h-4 w-4 shrink-0 neon-text" />
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Auto-Save Destination:
                  </h2>
                  <span
                    data-testid="autosave-location-label"
                    className="font-mono text-xs font-semibold neon-text"
                  >
                    {autoSaveInfo.label}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {autoSaveInfo.isCustom
                    ? 'Converted audio tracks automatically save straight into your selected custom folder.'
                    : isAndroidNative
                      ? 'Converted audio tracks automatically save straight to Downloads/Skytunes on your device storage.'
                      : 'Converted audio tracks automatically save to your Downloads folder. You can choose any custom folder.'}
                </p>
                {folderPickerNotice && (
                  <p className="mt-1 text-xs text-cyan-600 dark:text-cyan-400">
                    {folderPickerNotice}
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="choose-autosave-folder-btn"
                onClick={() => void handlePickAutoSaveFolder()}
                className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white/80 px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <FolderOpen className="h-4 w-4" />
                <span>{autoSaveInfo.isCustom ? 'Change Save Folder' : 'Choose Save Folder'}</span>
              </button>

              {autoSaveInfo.isCustom && (
                <button
                  type="button"
                  data-testid="reset-autosave-folder-btn"
                  onClick={() => void handleResetAutoSaveFolder()}
                  className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 px-3 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-400 dark:hover:bg-slate-800"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Reset to Downloads</span>
                </button>
              )}

              <button
                type="submit"
                className="neon-bg flex h-12 w-full sm:w-auto items-center justify-center gap-2 rounded-xl px-6 text-sm font-semibold transition-opacity hover:opacity-90 whitespace-nowrap shrink-0"
              >
                <HardDriveUpload className="h-4 w-4" />
                <span>
                  {selectedLocalFile
                    ? `Convert & Auto-Save ${format.toUpperCase()}`
                    : 'Convert & Auto-Save Audio'}
                </span>
              </button>
            </div>
          </div>
        </form>
      </section>

      {/* URL Inspection Preview */}
      {previewInfo && (
        <section className="hull-panel rounded-2xl p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-50">
                {previewInfo.title}
              </h2>
              <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                {previewInfo.isPlaylist ? 'Playlist Batch' : 'Single Source'} ·{' '}
                {previewInfo.entries.length} track(s) detected
              </p>
            </div>
          </div>
          <div className="skytunes-scroll max-h-60 divide-y divide-slate-200/70 overflow-y-auto dark:divide-slate-800/70">
            {previewInfo.entries.map((entry) => (
              <div key={entry.index} className="skytunes-fast-row flex items-center justify-between gap-3 py-2 text-xs">
                <span className="truncate text-slate-800 dark:text-slate-200">
                  {String(entry.index).padStart(2, '0')}. {entry.title}
                </span>
                <span className="font-mono text-slate-500 dark:text-slate-400">
                  {entry.durationSec ? formatDuration(entry.durationSec) : '--:--'}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Live Progress Bar & Download Speed Telemetry */}
      {activeJob && (
        <section
          aria-label="Conversion progress"
          className="hull-panel neon-border-active rounded-2xl p-5"
        >
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-50">
                Conversion Queue
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                {activeJob.stageLabel}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="mr-1 text-right font-mono">
                <p className="text-sm font-semibold neon-text" data-testid="ytdlp-live-speed">
                  {activeJob.currentSpeed}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {activeJob.overallPercent}% overall
                </p>
              </div>

              {(activeJob.status === 'resolving' || activeJob.status === 'running') && (
                <>
                  <button
                    type="button"
                    data-testid="queue-pause-btn"
                    onClick={() => void handlePauseJob()}
                    className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-amber-500/40 px-3 text-xs font-medium text-amber-600 hover:bg-amber-500/10 dark:text-amber-300"
                  >
                    <Pause className="h-3.5 w-3.5" />
                    <span>Pause</span>
                  </button>
                  <button
                    type="button"
                    data-testid="queue-cancel-btn"
                    onClick={() => void handleCancelJob()}
                    className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-rose-500/40 px-3 text-xs font-medium text-rose-500 hover:bg-rose-500/10"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                    <span>Cancel</span>
                  </button>
                </>
              )}

              {activeJob.status === 'paused' && (
                <>
                  <button
                    type="button"
                    data-testid="queue-resume-btn"
                    onClick={() => void handleResumeJob()}
                    className="neon-bg flex min-h-[40px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    <span>
                      Resume Song {Math.min((activeJob.currentIndex ?? 0) + 1, Math.max(1, activeJob.items.length))} of {Math.max(1, activeJob.items.length)}
                    </span>
                  </button>
                  <button
                    type="button"
                    data-testid="queue-cancel-btn"
                    onClick={() => void handleCancelJob()}
                    className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-rose-500/40 px-3 text-xs font-medium text-rose-500 hover:bg-rose-500/10"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                    <span>Cancel</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Overall Progress Bar */}
          <div className="mt-4 h-3 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
            <div
              className="neon-bg h-full w-full origin-left will-change-transform transition-transform duration-200"
              style={{ transform: `scaleX(${Math.max(0.04, activeJob.overallPercent / 100)})` }}
            />
          </div>

          {activeJob.circuitBreakerNote && (
            <p
              role="status"
              data-testid="queue-circuit-breaker-note"
              className="mt-3 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-700 dark:text-amber-300"
            >
              {activeJob.circuitBreakerNote}
            </p>
          )}

          {activeJob.error && (
            <p role="alert" className="mt-3 text-sm text-rose-500">
              {activeJob.error}
            </p>
          )}

          {/* Single Active Track Row (Strict One-at-a-Time Sequential Order) */}
          {activeJob.items.length > 0 && queueSummary?.activeItem && (() => {
            const item = queueSummary.activeItem;
            const isPlaylistBatch = queueSummary.totalCount > 1;
            const fmtBadge = effectiveFormatLabel(item, activeJob.format);
            const itemName =
              item.fileName || `skytunes-track-${item.index}.${fmtBadge.toLowerCase()}`;
            const itemMime = guessMimeForFileName(itemName);
            const effectiveSavedCount = Math.max(
              autoSavedCountState,
              queueSummary.autoSavedCount
            );
            const saveLocationLabel = autoSaveInfo.label;
            const activePathLabel =
              item.pathUsed === 'server'
                ? 'Server'
                : item.pathUsed === 'skipped'
                  ? 'Skipped'
                  : 'Phone';
            const processedItems = activeJob.items.filter(
              (it) => it.status === 'completed' || it.status === 'error'
            );

            return (
              <div className="mt-4 flex flex-col gap-3" data-testid="conversion-active-track">
                <div
                  data-testid="conversion-queue-summary"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900/50"
                >
                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                    Song {item.index} of {queueSummary.totalCount} · {Math.round(item.percent)}% · {activePathLabel}
                  </span>
                  <span className="font-mono text-slate-600 dark:text-slate-400">
                    {queueSummary.serverCount} server · {queueSummary.phoneCount} phone · {queueSummary.skippedCount} skipped
                    {effectiveSavedCount > 0 ? ` · ${effectiveSavedCount} saved (${saveLocationLabel})` : ''}
                    {queueSummary.errorCount > 0 ? ` · ${queueSummary.errorCount} failed` : ''}
                  </span>
                </div>

                <div className="flex flex-col gap-2 py-1">
                  <div className="flex items-center justify-between gap-3">
                    <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                      {String(item.index).padStart(2, '0')}. {item.title}
                    </p>
                    <div className="flex items-center gap-3 font-mono text-xs shrink-0">
                      <span className="text-slate-500 dark:text-slate-400">
                        {item.speed} · ETA {item.eta}
                      </span>
                      <span className="font-semibold neon-text">
                        {Math.round(item.percent)}%
                      </span>
                    </div>
                  </div>

                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                    <div
                      className={`h-full w-full origin-left will-change-transform transition-transform duration-150 ${
                        item.status === 'error' ? 'bg-rose-500' : 'neon-bg'
                      }`}
                      style={{ transform: `scaleX(${Math.max(0, Math.min(1, item.percent / 100))})` }}
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-slate-500 dark:text-slate-400">
                      {item.status === 'queued' && (activeJob.status === 'paused' ? 'Paused — queued at exact index' : 'Queued')}
                      {item.status === 'downloading' && `Downloading via ${activePathLabel}`}
                      {item.status === 'converting' &&
                        `Verifying & packaging via ${activePathLabel} (${fmtBadge} ${activeJob.bitrate}kbps)`}
                      {item.status === 'uploading' && `Saving (${fmtBadge})`}
                      {item.status === 'completed' &&
                        (item.alreadyDownloaded
                          ? `Already downloaded — skipped (${item.fileName || item.title})`
                          : `Saved via ${activePathLabel} to ${saveLocationLabel} (${fmtBadge})`)}
                      {item.status === 'error' && (item.error || 'Failed')}
                    </span>

                    <div className="flex flex-wrap items-center gap-2">
                      {item.downloadReadyUrl && isAndroidNative && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              androidBridge?.saveAudioUrl?.(
                                item.downloadReadyUrl!,
                                itemName,
                                itemMime
                              )
                            }
                            className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 px-2.5 py-1 font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>Save {fmtBadge}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              androidBridge?.shareAudioUrl?.(
                                item.downloadReadyUrl!,
                                itemName,
                                itemMime
                              )
                            }
                            className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 px-2.5 py-1 font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800"
                          >
                            <Share2 className="h-3.5 w-3.5" />
                            <span>Send to App</span>
                          </button>
                        </>
                      )}

                      {item.downloadReadyUrl && !isAndroidNative && (
                        <a
                          href={item.downloadReadyUrl}
                          download={itemName}
                          className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 px-2.5 py-1 font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>Save {fmtBadge}</span>
                        </a>
                      )}
                    </div>
                  </div>
                </div>

                {processedItems.length > 0 && (
                  <div
                    data-testid="conversion-queue-log"
                    className="skytunes-scroll max-h-44 divide-y divide-slate-200/70 overflow-y-auto border-t border-slate-200/70 pt-2 dark:divide-slate-800/70 dark:border-slate-800/70"
                  >
                    {processedItems.map((doneItem) => {
                      const pathTag =
                        doneItem.engineUsed === 'yt-dlp'
                          ? `yt-dlp${doneItem.engineVersion ? ` ${doneItem.engineVersion}` : ''}`
                          : doneItem.engineUsed === 'ytmate-fallback'
                            ? 'YTMate fallback'
                            : doneItem.pathUsed === 'server'
                              ? 'Server'
                              : doneItem.pathUsed === 'skipped'
                                ? 'Skipped'
                                : 'Phone';
                      const timeText =
                        typeof doneItem.durationMs === 'number' && doneItem.durationMs > 0
                          ? `${(doneItem.durationMs / 1000).toFixed(2)}s`
                          : '--';
                      return (
                        <div
                          key={doneItem.index}
                          className="flex items-center justify-between gap-3 py-1.5 text-xs"
                        >
                          <span className="min-w-0 truncate text-slate-700 dark:text-slate-300">
                            {String(doneItem.index).padStart(2, '0')}. {doneItem.title}
                            {doneItem.primaryFailureReason && doneItem.engineUsed === 'ytmate-fallback'
                              ? ` (yt-dlp fallback: ${doneItem.primaryFailureReason})`
                              : doneItem.serverFailureReason && doneItem.pathUsed === 'phone'
                                ? ` (fallback: ${doneItem.serverFailureReason})`
                                : ''}
                            {doneItem.status === 'error' && doneItem.error
                              ? ` — Error: ${doneItem.error}`
                              : ''}
                          </span>
                          <span
                            className={`shrink-0 font-mono font-semibold ${
                              doneItem.status === 'error'
                                ? 'text-rose-500'
                                : doneItem.pathUsed === 'server'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : doneItem.pathUsed === 'skipped'
                                    ? 'text-slate-500 dark:text-slate-400'
                                    : 'neon-text'
                            }`}
                          >
                            {doneItem.status === 'error' ? 'Failed' : pathTag} · {timeText}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}

                {isPlaylistBatch &&
                  queueSummary.lastCompletedItem &&
                  queueSummary.lastCompletedItem.index !== item.index && (
                    <p className="truncate border-t border-slate-200/70 pt-2 text-xs text-slate-500 dark:border-slate-800/70 dark:text-slate-400">
                      Last saved: #{queueSummary.lastCompletedItem.index}{' '}
                      {queueSummary.lastCompletedItem.fileName ||
                        queueSummary.lastCompletedItem.title}
                    </p>
                  )}
              </div>
            );
          })()}
        </section>
      )}
    </div>
  );
};

export const ExtractorView = memo(ExtractorViewComponent);

