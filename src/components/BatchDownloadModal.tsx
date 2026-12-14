import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileArchive,
  FolderDown,
  Loader2,
  Smartphone,
  X,
} from 'lucide-react';
import type { BatchDownloadRequest } from '../types/skytunes';
import {
  type BatchDeliveryMode,
  type BatchDownloadProgress,
  runBatchAudioDownload,
} from '../utils/batchDownload';

interface BatchDownloadModalProps {
  request: BatchDownloadRequest | null;
  isAndroidApk: boolean;
  onClose: () => void;
}

export const BatchDownloadModal: React.FC<BatchDownloadModalProps> = ({
  request,
  isAndroidApk,
  onClose,
}) => {
  const isEmbeddedIframe = useMemo(() => {
    try {
      return typeof window !== 'undefined' && window.self !== window.top;
    } catch {
      return true;
    }
  }, []);

  const defaultMode: BatchDeliveryMode = isAndroidApk ? 'android' : 'zip';
  const [selectedMode, setSelectedMode] = useState<BatchDeliveryMode>(defaultMode);
  const [progress, setProgress] = useState<BatchDownloadProgress | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const activeRunIdRef = useRef(0);

  const startDownloadRun = (modeToUse: BatchDeliveryMode) => {
    if (!request || request.tracks.length === 0) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const runId = ++activeRunIdRef.current;

    void runBatchAudioDownload({
      scopeLabel: request.label,
      tracks: request.tracks,
      mode: modeToUse,
      isEmbeddedIframe,
      signal: controller.signal,
      onProgress: (next) => {
        if (runId === activeRunIdRef.current) {
          setProgress(next);
        }
      },
    });
  };

  useEffect(() => {
    if (!request) {
      abortRef.current?.abort();
      setProgress(null);
      return;
    }
    const mode: BatchDeliveryMode = isAndroidApk ? 'android' : 'zip';
    setSelectedMode(mode);
    startDownloadRun(mode);

    return () => {
      abortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  if (!request) return null;

  const total = progress?.total || request.tracks.length;
  const doneCount = (progress?.completed || 0) + (progress?.failed || 0);
  const pct = total > 0 ? Math.min(100, Math.round((doneCount / total) * 100)) : 0;
  const isBusy =
    progress?.phase === 'preparing' ||
    progress?.phase === 'downloading' ||
    progress?.phase === 'packing';

  const scopeTitle =
    request.scope === 'library'
      ? 'Entire Library Download'
      : request.scope === 'folder'
        ? 'Folder Download'
        : 'Playlist Download';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="batch-download-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div className="hull-panel w-full max-w-lg rounded-2xl p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-mono text-[11px] font-semibold uppercase tracking-wider neon-text">
              {scopeTitle} · High Audio Quality
            </p>
            <h3
              id="batch-download-title"
              className="mt-1 font-display text-lg font-bold text-slate-900 dark:text-slate-50"
            >
              {request.label} ({request.tracks.length}{' '}
              {request.tracks.length === 1 ? 'track' : 'tracks'})
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Saves original high-quality audio files directly to your device. Cached songs complete instantly.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              abortRef.current?.abort();
              onClose();
            }}
            aria-label="Close download manager"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Delivery Mode Selector */}
        <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {isAndroidApk && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                setSelectedMode('android');
                startDownloadRun('android');
              }}
              className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-3 text-xs font-semibold transition-colors disabled:opacity-50 ${
                selectedMode === 'android'
                  ? 'neon-bg border-transparent'
                  : 'border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              <Smartphone className="h-4 w-4 shrink-0" />
              <span>Android Downloads Folder</span>
            </button>
          )}

          <button
            type="button"
            disabled={isBusy}
            onClick={() => {
              setSelectedMode('zip');
              startDownloadRun('zip');
            }}
            data-testid="batch-mode-zip-btn"
            className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-3 text-xs font-semibold transition-colors disabled:opacity-50 ${
              selectedMode === 'zip'
                ? 'neon-bg border-transparent'
                : 'border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            <FileArchive className="h-4 w-4 shrink-0" />
            <span>High-Quality ZIP Bundle</span>
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => {
              setSelectedMode('files');
              startDownloadRun('files');
            }}
            data-testid="batch-mode-files-btn"
            className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-3 text-xs font-semibold transition-colors disabled:opacity-50 ${
              selectedMode === 'files'
                ? 'neon-bg border-transparent'
                : 'border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            <FolderDown className="h-4 w-4 shrink-0" />
            <span>Individual Audio Files</span>
          </button>
        </div>

        {/* Live Progress Panel */}
        <div
          data-testid="batch-download-status"
          className="mt-4 rounded-xl border border-slate-200/80 bg-slate-50/80 p-4 dark:border-slate-800/80 dark:bg-slate-950/60"
        >
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-100">
              {isBusy ? (
                <Loader2 className="h-4 w-4 animate-spin neon-text" />
              ) : progress?.phase === 'completed' ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
              ) : (
                <Download className="h-4 w-4 neon-text" />
              )}
              <span className="truncate">
                {progress?.message || 'Starting high-quality download...'}
              </span>
            </span>
            <span className="font-mono font-semibold neon-text tabular-nums shrink-0">
              {doneCount}/{total} ({pct}%)
            </span>
          </div>

          <div className="mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
            <div
              className="neon-bg skytunes-gpu-layer h-full w-full origin-left will-change-transform transition-transform duration-300"
              style={{ transform: `scaleX(${Math.min(1, Math.max(0, pct / 100))})` }}
            />
          </div>

          {progress?.currentTrackTitle && isBusy && (
            <p className="mt-2 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
              Active file: {progress.currentFileName || progress.currentTrackTitle}
            </p>
          )}

          {progress?.failedTracks && progress.failedTracks.length > 0 && (
            <p className="mt-2 text-[11px] text-amber-600 dark:text-amber-300">
              Skipped unavailable: {progress.failedTracks.slice(0, 3).join(', ')}
              {progress.failedTracks.length > 3
                ? ` +${progress.failedTracks.length - 3} more`
                : ''}
            </p>
          )}
        </div>

        {/* Action Footer */}
        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          {progress?.bundleUrl && progress.phase === 'completed' && (
            <a
              href={progress.bundleUrl}
              download={progress.bundleFileName || 'Skytunes_HQ.zip'}
              target={isEmbeddedIframe ? '_blank' : undefined}
              rel={isEmbeddedIframe ? 'noopener noreferrer' : undefined}
              data-testid="batch-zip-direct-link"
              className="neon-bg flex min-h-[42px] items-center gap-2 rounded-xl px-4 text-xs font-semibold no-underline"
            >
              <Download className="h-4 w-4" />
              <span>Save {progress.bundleFileName || 'Bundle (.zip)'}</span>
            </a>
          )}

          {isBusy ? (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="min-h-[42px] rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 text-xs font-semibold text-rose-600 hover:opacity-90 dark:text-rose-300"
            >
              Cancel Download
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] rounded-xl border border-slate-300 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              Done
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
