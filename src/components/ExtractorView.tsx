import React, { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FileAudio2,
  FolderOpen,
  FolderPlus,
  HardDriveUpload,
  KeyRound,
  Link2,
  Loader2,
  LogOut,
  RefreshCw,
  Search,
  Server,
  Share2,
  Square,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  createUserDriveFolder,
  getDriveAccessToken,
  initDriveAuth,
  listUserDriveFolders,
  signInWithGoogleDrive,
  signOutGoogleDrive,
  uploadAudioUrlToGoogleDrive,
} from '../services/driveAuth';
import { openGooglePicker } from '../services/googlePicker';
import type {
  DriveFolderItem,
  YtDlpBatchJob,
  YtDlpBitrate,
  YtDlpEngineInfo,
  YtDlpFormat,
  YtDlpTrackItem,
  YtDlpUpdateResult,
} from '../types/skytunes';
import { formatDuration } from '../utils/audioMath';
import { summarizeConversionQueue } from '../utils/youtubeEngine';
import { validateMediaUrl } from '../utils/ytdlpParser';

interface AndroidExtractorBridge {
  canNativeShare?: () => boolean;
  shareAudioUrl?: (url: string, fileName: string, mimeType: string) => void;
  saveAudioUrl?: (url: string, fileName: string, mimeType: string) => void;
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
  onOpenLibrary?: () => void;
}

export const ExtractorView: React.FC<ExtractorViewProps> = ({
  foldersCount = 0,
  tracksCount = 0,
  isAddingFolder = false,
  isPickingDrive = false,
  folderError = null,
  onAddPublicFolder,
  onOpenGooglePicker,
  onOpenLibrary,
}) => {
  const [driveFolderInput, setDriveFolderInput] = useState('');
  const [driveFolderLabel, setDriveFolderLabel] = useState('');
  const [driveMountSuccess, setDriveMountSuccess] = useState<string | null>(null);

  const [urlInput, setUrlInput] = useState('');
  const [format, setFormat] = useState<YtDlpFormat>('mp3');
  const [bitrate, setBitrate] = useState<YtDlpBitrate>('320');
  const [embedMetadata, setEmbedMetadata] = useState(true);
  const [normalizeAudio, setNormalizeAudio] = useState(false);
  const [destination, setDestination] = useState<'google-drive' | 'direct-download'>(
    'direct-download'
  );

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

  // Google Drive Auth state (access token held in memory via driveAuth service)
  const [driveUser, setDriveUser] = useState<User | null>(null);
  const [driveFolders, setDriveFolders] = useState<DriveFolderItem[]>([]);
  const [selectedFolderId, setSelectedFolderId] = useState<string>('');
  const [newFolderName, setNewFolderName] = useState('');
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  const [isPickingFolder, setIsPickingFolder] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [uploadingItemIdx, setUploadingItemIdx] = useState<number | null>(null);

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
  const eventSourceRef = useRef<EventSource | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const autoSavedKeysRef = useRef<Set<string>>(new Set());

  const androidBridge = getAndroidBridge();
  const isAndroidNative = Boolean(androidBridge?.canNativeShare?.());

  const loadEngineVersion = async () => {
    try {
      const res = await fetch('/api/converter/version', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as YtDlpEngineInfo;
      setEngineInfo(data);
      if (data.relayUrl !== undefined) {
        setRelayInput(data.relayUrl || '');
      }
      if (data.mode === 'android-native') {
        setFormat((prev) => (prev === 'mp3' ? 'm4a' : prev));
      }
    } catch {
      // ignore initial version probe failure
    }
  };

  useEffect(() => {
    void loadEngineVersion();
    const unsub = initDriveAuth(
      (user, token) => {
        setDriveUser(user);
        setDestination('google-drive');
        void loadFolders(token);
      },
      () => {
        setDriveUser(null);
        setDriveFolders([]);
      }
    );
    return () => {
      unsub();
      eventSourceRef.current?.close();
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
      }
    };
  }, []);

  const stopJobWatchers = () => {
    eventSourceRef.current?.close();
    eventSourceRef.current = null;
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  // Auto-save every converted track directly to Downloads/Skytunes (native) or browser downloads (web)
  useEffect(() => {
    if (!activeJob || activeJob.destination !== 'direct-download') return;

    const newlyCompleted = activeJob.items.filter((item) => {
      if (item.status !== 'completed' || !item.downloadReadyUrl) return false;
      const key = `${activeJob.jobId}:${item.index}`;
      return !autoSavedKeysRef.current.has(key);
    });

    if (newlyCompleted.length === 0) return;

    const bridge = getAndroidBridge();
    newlyCompleted.forEach((item, offsetIdx) => {
      const key = `${activeJob.jobId}:${item.index}`;
      autoSavedKeysRef.current.add(key);

      if (item.autoSaved) {
        // Already saved natively to Downloads/Skytunes by background engine
        return;
      }

      const itemName =
        item.fileName ||
        `skytunes-track-${item.index}.${(item.actualFormat || activeJob.format || 'mp3').toLowerCase()}`;
      const itemMime = guessMimeForFileName(itemName);
      const readyUrl = item.downloadReadyUrl!;

      if (bridge?.saveAudioUrl) {
        bridge.saveAudioUrl(readyUrl, itemName, itemMime);
      } else {
        window.setTimeout(() => {
          const anchor = document.createElement('a');
          anchor.href = readyUrl;
          anchor.download = itemName;
          anchor.style.display = 'none';
          document.body.appendChild(anchor);
          anchor.click();
          document.body.removeChild(anchor);
        }, offsetIdx * 220);
      }
    });

    const jobSavedCount = activeJob.items.filter(
      (it) =>
        it.status === 'completed' &&
        (it.autoSaved || autoSavedKeysRef.current.has(`${activeJob.jobId}:${it.index}`))
    ).length;
    setAutoSavedCountState(jobSavedCount);
  }, [activeJob]);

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

  const loadFolders = async (token: string) => {
    try {
      const folders = await listUserDriveFolders(token);
      setDriveFolders(folders);
      if (folders.length > 0 && !selectedFolderId) {
        setSelectedFolderId(folders[0].id);
      }
    } catch (err: unknown) {
      setAuthError(err instanceof Error ? err.message : 'Could not list Drive folders');
    }
  };

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    try {
      const { user, accessToken } = await signInWithGoogleDrive();
      setDriveUser(user);
      setDestination('google-drive');
      await loadFolders(accessToken);
    } catch (err: unknown) {
      setAuthError(err instanceof Error ? err.message : 'Google sign-in failed');
    }
  };

  const handleGoogleSignOut = async () => {
    await signOutGoogleDrive();
    setDriveUser(null);
    setDriveFolders([]);
    setSelectedFolderId('');
    setDestination('direct-download');
  };

  const handleCreateDriveFolder = async () => {
    const token = getDriveAccessToken();
    if (!token || !newFolderName.trim()) return;
    setIsCreatingFolder(true);
    setAuthError(null);
    try {
      const folder = await createUserDriveFolder(token, newFolderName.trim());
      setDriveFolders((prev) => [folder, ...prev]);
      setSelectedFolderId(folder.id);
      setNewFolderName('');
    } catch (err: unknown) {
      setAuthError(err instanceof Error ? err.message : 'Could not create folder');
    } finally {
      setIsCreatingFolder(false);
    }
  };

  const handlePickDriveFolder = async () => {
    setAuthError(null);
    setIsPickingFolder(true);
    try {
      let token = getDriveAccessToken();
      if (!token) {
        const authResult = await signInWithGoogleDrive();
        setDriveUser(authResult.user);
        setDestination('google-drive');
        token = authResult.accessToken;
        void loadFolders(token);
      }
      const picked = await openGooglePicker({ accessToken: token, mode: 'folders' });
      if (picked.length > 0) {
        const chosen = picked[0];
        setDriveFolders((prev) => [
          { id: chosen.id, name: chosen.name },
          ...prev.filter((f) => f.id !== chosen.id),
        ]);
        setSelectedFolderId(chosen.id);
      }
    } catch (err: unknown) {
      setAuthError(err instanceof Error ? err.message : 'Google Picker failed');
    } finally {
      setIsPickingFolder(false);
    }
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
    setAutoSavedCountState(0);
    setActiveJob(jobData);

    const handleUpdatedJob = (updated: YtDlpBatchJob) => {
      setActiveJob(updated);
      if (
        updated.status === 'completed' ||
        updated.status === 'error' ||
        updated.status === 'cancelled'
      ) {
        stopJobWatchers();
        const errText = updated.error || updated.items.find((it) => it.error)?.error || '';
        if (errText.toLowerCase().includes('cookie') || errText.toLowerCase().includes('bot')) {
          setShowCookiesPanel(true);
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
    const token = getDriveAccessToken();
    if (destination === 'google-drive' && !token) {
      setInputError('Sign in with Google Drive first or switch destination to Direct Browser Save.');
      return;
    }

    const selectedFolder = driveFolders.find((f) => f.id === selectedFolderId);

    // Path A: Convert uploaded local video or audio file directly to MP3/M4A/FLAC/WAV/OPUS
    if (selectedLocalFile) {
      setInputError(null);
      stopJobWatchers();
      try {
        const headers: Record<string, string> = {
          'Content-Type': selectedLocalFile.type || 'application/octet-stream',
          'x-skytunes-filename': encodeURIComponent(selectedLocalFile.name),
          'x-skytunes-format': format,
          'x-skytunes-bitrate': bitrate,
          'x-skytunes-destination': destination,
          'x-skytunes-metadata': String(embedMetadata),
          'x-skytunes-normalize': String(normalizeAudio),
        };
        if (destination === 'google-drive' && token) {
          headers.Authorization = `Bearer ${token}`;
          if (selectedFolderId) headers['x-skytunes-folder-id'] = encodeURIComponent(selectedFolderId);
          if (selectedFolder?.name) {
            headers['x-skytunes-folder-name'] = encodeURIComponent(selectedFolder.name);
          }
        }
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

    // Path B: Extract & convert YouTube song, playlist, or direct media URL
    const check = validateMediaUrl(urlInput);
    if (!check.valid || !check.normalizedUrl) {
      setInputError(check.reason || 'Enter a valid YouTube URL or choose a local video/audio file.');
      return;
    }
    setUrlInput(check.normalizedUrl);

    setInputError(null);
    stopJobWatchers();

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (destination === 'google-drive' && token) {
        headers.Authorization = `Bearer ${token}`;
      }

      const res = await fetch('/api/converter/jobs', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          url: check.normalizedUrl,
          format,
          bitrate,
          destination,
          targetFolderId: destination === 'google-drive' ? selectedFolderId : undefined,
          targetFolderName: destination === 'google-drive' ? selectedFolder?.name : undefined,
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

  const handleCancelJob = async () => {
    if (!activeJob) return;
    await fetch(`/api/converter/jobs/${encodeURIComponent(activeJob.jobId)}/cancel`, {
      method: 'POST',
    }).catch(() => {});
    stopJobWatchers();
  };

  const handleManualUploadItemToDrive = async (item: YtDlpTrackItem) => {
    if (!item.downloadReadyUrl) return;
    setAuthError(null);
    setUploadingItemIdx(item.index);
    try {
      let token = getDriveAccessToken();
      if (!token) {
        const authResult = await signInWithGoogleDrive();
        setDriveUser(authResult.user);
        token = authResult.accessToken;
        void loadFolders(token);
      }
      const selectedFolder = driveFolders.find((f) => f.id === selectedFolderId);
      const fileName = item.fileName || `skytunes-track-${item.index}.m4a`;
      const uploaded = await uploadAudioUrlToGoogleDrive({
        sourceUrl: item.downloadReadyUrl,
        fileName,
        mimeType: guessMimeForFileName(fileName),
        accessToken: token,
        targetFolderId: selectedFolderId || undefined,
        targetFolderName: selectedFolder?.name,
      });
      setActiveJob((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((it) =>
                it.index === item.index
                  ? {
                      ...it,
                      status: 'completed',
                      driveFileId: uploaded.id,
                      driveWebLink: uploaded.webViewLink,
                      error: undefined,
                    }
                  : it
              ),
            }
          : prev
      );
    } catch (err: unknown) {
      setAuthError(err instanceof Error ? err.message : 'Google Drive upload failed');
    } finally {
      setUploadingItemIdx(null);
    }
  };

  const effectiveFormatLabel = (item: YtDlpTrackItem, fallbackFormat: string) =>
    (item.actualFormat || fallbackFormat).toUpperCase();

  const queueSummary = activeJob ? summarizeConversionQueue(activeJob.items) : null;

  return (
    <div className="flex flex-col gap-6">
      {/* Mount Public Google Drive Folder Setup (Grouped in Import Tab) */}
      {onAddPublicFolder && (
        <section className="hull-panel rounded-2xl p-5">
          <div className="flex flex-col justify-between gap-4 xl:flex-row xl:items-end">
            <div className="max-w-lg">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
                  Mount Public Google Drive Folder
                </h1>
                {tracksCount > 0 && (
                  <span className="rounded-md border border-slate-300 bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                    {foldersCount} {foldersCount === 1 ? 'folder' : 'folders'} · {tracksCount} tracks
                  </span>
                )}
              </div>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                Paste public Google Drive folder links or pick audio via Google Picker to stream directly in your Library without caching files on your device.
              </p>
            </div>

            <form
              onSubmit={handleSubmitPublicDriveFolder}
              className="flex flex-1 flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center xl:justify-end"
            >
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
                  <span>{isAddingFolder ? 'Scanning...' : 'Mount Folder'}</span>
                </button>
                {onOpenGooglePicker && (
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
                    <span>{isPickingDrive ? 'Picking...' : 'Google Picker'}</span>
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
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-50">
                YouTube & Media Audio Converter
              </h2>
              {engineInfo && (
                <span className="rounded-md border border-slate-300 bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                  v{engineInfo.version}
                  {engineInfo.mode === 'android-native'
                    ? ' · YTMate Android Engine'
                    : engineInfo.mode === 'remote-relay'
                      ? ' · Server Relay'
                      : engineInfo.ffmpegAvailable
                        ? ' · YTMate Engine · FFmpeg'
                        : ' · YTMate Engine'}
                </span>
              )}
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Paste any public YouTube song or playlist URL (up to 350 tracks) or pick a local file. Tracks convert sequentially and auto-save straight to Downloads/Skytunes or Google Drive.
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
                  MP3 {engineInfo?.mode === 'android-native' ? '(YTMate Native MP3)' : '(Universal High Compatibility)'}
                </option>
                <option value="wav">WAV (Uncompressed PCM)</option>
                <option value="opus">OPUS (Efficient Web Stream)</option>
                <option value="flac">
                  FLAC {engineInfo?.mode === 'android-native' ? '(Auto M4A on Device)' : '(Lossless Archive)'}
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

          {/* Destination: Google Drive Folder or Direct Save */}
          <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Save Destination
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Upload converted files straight into a Google Drive folder of your choice or save directly to your device.
                </p>
              </div>

              <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-900">
                <button
                  type="button"
                  onClick={() => setDestination('google-drive')}
                  className={`min-h-[38px] rounded-lg px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    destination === 'google-drive'
                      ? 'neon-bg font-semibold'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Google Drive Folder
                </button>
                <button
                  type="button"
                  onClick={() => setDestination('direct-download')}
                  className={`min-h-[38px] rounded-lg px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    destination === 'direct-download'
                      ? 'neon-bg font-semibold'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {isAndroidNative ? 'Direct Device Save' : 'Direct Browser Save'}
                </button>
              </div>
            </div>

            {destination === 'google-drive' && (
              <div className="mt-4 border-t border-slate-200/80 pt-4 dark:border-slate-800/80">
                {!driveUser ? (
                  <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      Connect your Google account to browse or choose any Google Drive folder with Google Picker.
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handlePickDriveFolder()}
                        disabled={isPickingFolder}
                        className="flex h-11 items-center gap-2 rounded-xl border border-slate-300 px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                      >
                        {isPickingFolder ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <FolderOpen className="h-4 w-4 neon-text" />
                        )}
                        <span>Google Picker</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleGoogleSignIn()}
                        className="flex h-11 items-center gap-2.5 rounded-xl border border-slate-300 bg-white px-4 text-sm font-medium text-slate-800 shadow-sm transition hover:bg-slate-50 whitespace-nowrap shrink-0"
                      >
                        <svg className="h-4 w-4" viewBox="0 0 48 48" aria-hidden="true">
                          <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                          <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                          <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                          <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                        </svg>
                        <span>Sign in with Google</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Signed in as {driveUser.email || driveUser.displayName}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleGoogleSignOut()}
                        className="flex min-h-[36px] items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-rose-500"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        <span>Sign out</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      <div>
                        <label
                          htmlFor="drive-dest-folder"
                          className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400"
                        >
                          Target Google Drive Folder
                        </label>
                        <div className="flex gap-2">
                          <select
                            id="drive-dest-folder"
                            value={selectedFolderId}
                            onChange={(e) => setSelectedFolderId(e.target.value)}
                            className="h-11 min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
                          >
                            <option value="">My Drive (Root)</option>
                            {driveFolders.map((f) => (
                              <option key={f.id} value={f.id}>
                                {f.name}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => void handlePickDriveFolder()}
                            disabled={isPickingFolder}
                            aria-label="Choose folder with Google Picker"
                            className="flex h-11 items-center gap-1.5 rounded-xl border border-slate-300 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                          >
                            {isPickingFolder ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <FolderOpen className="h-4 w-4 neon-text" />
                            )}
                            <span>Google Picker</span>
                          </button>
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="new-drive-folder"
                          className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400"
                        >
                          Create New Drive Folder
                        </label>
                        <div className="flex min-w-0 gap-2">
                          <input
                            id="new-drive-folder"
                            type="text"
                            value={newFolderName}
                            onChange={(e) => setNewFolderName(e.target.value)}
                            placeholder="e.g. Skytunes Synthwave"
                            className="h-11 min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
                          />
                          <button
                            type="button"
                            disabled={isCreatingFolder || !newFolderName.trim()}
                            onClick={() => void handleCreateDriveFolder()}
                            className="flex h-11 items-center gap-1.5 rounded-xl border border-slate-300 px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-45 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                          >
                            <FolderPlus className="h-4 w-4" />
                            <span>Create</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {authError && (
                  <p role="alert" className="mt-2 text-xs text-rose-500">
                    {authError}
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              className="neon-bg flex h-12 w-full sm:w-auto items-center justify-center gap-2 rounded-xl px-6 text-sm font-semibold transition-opacity hover:opacity-90 whitespace-nowrap shrink-0"
            >
              <HardDriveUpload className="h-4 w-4" />
              <span>
                {selectedLocalFile
                  ? destination === 'google-drive'
                    ? `Convert File (${format.toUpperCase()}) & Save to Drive`
                    : `Convert File to ${format.toUpperCase()}`
                  : destination === 'google-drive'
                    ? 'Convert Batch & Save to Drive'
                    : 'Convert & Download Audio'}
              </span>
            </button>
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
          <div className="max-h-60 divide-y divide-slate-200/70 overflow-y-auto dark:divide-slate-800/70">
            {previewInfo.entries.map((entry) => (
              <div key={entry.index} className="flex items-center justify-between gap-3 py-2 text-xs">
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

            <div className="flex items-center gap-4">
              <div className="text-right font-mono">
                <p className="text-sm font-semibold neon-text" data-testid="ytdlp-live-speed">
                  {activeJob.currentSpeed}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {activeJob.overallPercent}% overall
                </p>
              </div>

              {(activeJob.status === 'resolving' || activeJob.status === 'running') && (
                <button
                  type="button"
                  onClick={() => void handleCancelJob()}
                  className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-rose-500/40 px-3 text-xs font-medium text-rose-500 hover:bg-rose-500/10"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  <span>Cancel</span>
                </button>
              )}
            </div>
          </div>

          {/* Overall Progress Bar */}
          <div className="mt-4 h-3 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
            <div
              className="neon-bg h-full transition-all duration-200"
              style={{ width: `${Math.max(4, activeJob.overallPercent)}%` }}
            />
          </div>

          {activeJob.error && (
            <p role="alert" className="mt-3 text-sm text-rose-500">
              {activeJob.error}
            </p>
          )}

          {/* Single Active Track Row (displays one track at a time in order through playlist) */}
          {activeJob.items.length > 0 && queueSummary?.activeItem && (() => {
            const item = queueSummary.activeItem;
            const isPlaylistBatch = queueSummary.totalCount > 1;
            const fmtBadge = effectiveFormatLabel(item, activeJob.format);
            const driveLink =
              item.driveWebLink ||
              (item.driveFileId
                ? `https://drive.google.com/file/d/${item.driveFileId}/view`
                : undefined);
            const itemName =
              item.fileName || `skytunes-track-${item.index}.${fmtBadge.toLowerCase()}`;
            const itemMime = guessMimeForFileName(itemName);
            const effectiveSavedCount = Math.max(
              autoSavedCountState,
              queueSummary.autoSavedCount
            );

            return (
              <div className="mt-4 flex flex-col gap-3" data-testid="conversion-active-track">
                {isPlaylistBatch && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900/50">
                    <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                      Track {item.index} of {queueSummary.totalCount}
                    </span>
                    <span className="text-slate-600 dark:text-slate-400">
                      {queueSummary.completedCount} converted
                      {activeJob.destination === 'direct-download' && effectiveSavedCount > 0
                        ? ` · ${effectiveSavedCount} auto-saved to Downloads/Skytunes`
                        : ''}
                      {queueSummary.errorCount > 0 ? ` · ${queueSummary.errorCount} failed` : ''}
                    </span>
                  </div>
                )}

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
                      className={`h-full transition-all duration-150 ${
                        item.status === 'error' ? 'bg-rose-500' : 'neon-bg'
                      }`}
                      style={{ width: `${item.percent}%` }}
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-slate-500 dark:text-slate-400">
                      {item.status === 'queued' && 'Queued'}
                      {item.status === 'downloading' && 'Downloading audio stream'}
                      {item.status === 'converting' &&
                        `Converting (${fmtBadge} ${activeJob.bitrate}kbps)`}
                      {item.status === 'uploading' && 'Uploading to Google Drive'}
                      {item.status === 'completed' &&
                        (activeJob.destination === 'direct-download'
                          ? `Saved to Downloads/Skytunes (${fmtBadge})`
                          : `Ready (${fmtBadge})`)}
                      {item.status === 'error' && (item.error || 'Failed')}
                    </span>

                    <div className="flex flex-wrap items-center gap-2">
                      {item.status === 'completed' && driveLink && (
                        <a
                          href={driveLink}
                          target="_blank"
                          rel="noreferrer"
                          className="flex min-h-[36px] items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-medium text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>View in Drive</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}

                      {item.downloadReadyUrl && !driveLink && (
                        <button
                          type="button"
                          disabled={uploadingItemIdx === item.index}
                          onClick={() => void handleManualUploadItemToDrive(item)}
                          className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 px-2.5 py-1 font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800"
                        >
                          {uploadingItemIdx === item.index ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <UploadCloud className="h-3.5 w-3.5 neon-text" />
                          )}
                          <span>Save to Drive</span>
                        </button>
                      )}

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
