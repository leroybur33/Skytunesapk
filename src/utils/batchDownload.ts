import { getDriveAccessToken, signInWithGoogleDrive } from '../services/driveAuth';
import type { Track } from '../types/skytunes';
import { getCachedTrackBlob } from './streamCache';

export type BatchDeliveryMode = 'zip' | 'files' | 'android';

export interface BatchDownloadDescriptor {
  trackId: string;
  index: number;
  title: string;
  artist: string;
  fileName: string;
  mimeType: string;
  sourceType: Track['sourceType'];
  sourceUrl: string;
  driveFileId?: string;
}

export interface BatchDownloadProgress {
  phase: 'preparing' | 'downloading' | 'packing' | 'completed' | 'error' | 'cancelled';
  completed: number;
  failed: number;
  total: number;
  currentTrackTitle: string;
  currentFileName: string;
  bundleUrl?: string;
  bundleFileName?: string;
  failedTracks: string[];
  message: string;
}

function sanitizePart(raw: string): string {
  return raw
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function inferAudioExtension(fileName: string, mimeType: string): string {
  const extMatch = (fileName || '').match(/\.([a-z0-9]{2,5})$/i);
  if (extMatch) {
    return extMatch[1].toLowerCase();
  }
  const mime = (mimeType || '').toLowerCase();
  if (mime.includes('flac')) return 'flac';
  if (mime.includes('wav')) return 'wav';
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('opus')) return 'opus';
  if (mime.includes('aac')) return 'aac';
  if (mime.includes('mp4') || mime.includes('m4a')) return 'm4a';
  return 'mp3';
}

export function buildDownloadFilename(
  track: Pick<Track, 'title' | 'artist' | 'fileName' | 'mimeType'>,
  index: number,
  usedNames?: Set<string>
): string {
  const ext = inferAudioExtension(track.fileName, track.mimeType);
  const rawTitle = sanitizePart(track.title || track.fileName.replace(/\.[^.]+$/, '') || 'Track');
  const rawArtist = sanitizePart(track.artist || '');
  const isGenericArtist =
    !rawArtist ||
    rawArtist.toLowerCase() === 'unknown artist' ||
    rawArtist.toLowerCase() === 'public drive archive';

  const prefix = String(index + 1).padStart(2, '0');
  const baseBody = isGenericArtist ? rawTitle : `${rawArtist} - ${rawTitle}`;
  const cleanBase = sanitizePart(`${prefix} - ${baseBody}`).slice(0, 140) || `${prefix} - Track`;

  let candidate = `${cleanBase}.${ext}`;
  if (usedNames) {
    let suffix = 2;
    while (usedNames.has(candidate.toLowerCase())) {
      candidate = `${cleanBase} (${suffix}).${ext}`;
      suffix += 1;
    }
    usedNames.add(candidate.toLowerCase());
  }
  return candidate;
}

export function buildSafeBundleFilename(scopeLabel: string): string {
  const cleaned = sanitizePart(scopeLabel || 'Skytunes Music')
    .replace(/\s+/g, '_')
    .slice(0, 80);
  return `${cleaned || 'Skytunes_Music'}_HQ.zip`;
}

export function resolveDirectTrackDownloadUrl(
  track: Track,
  driveAuthTicket?: string | null
): string {
  if (track.sourceType === 'drive-picker' && track.driveFileId) {
    const fileId = encodeURIComponent(track.driveFileId);
    const fileName = encodeURIComponent(track.fileName || `${track.title}.mp3`);
    if (driveAuthTicket) {
      return `/api/drive/auth-stream/${fileId}?download=1&ticket=${encodeURIComponent(driveAuthTicket)}&name=${fileName}`;
    }
    return `/api/drive/stream/${fileId}?download=1&name=${fileName}`;
  }

  if (track.downloadUrl) {
    return track.downloadUrl;
  }

  if (track.streamUrl) {
    if (track.streamUrl.startsWith('blob:') || track.streamUrl.includes('download=1')) {
      return track.streamUrl;
    }
    return `${track.streamUrl}${track.streamUrl.includes('?') ? '&' : '?'}download=1`;
  }

  return '';
}

export function prepareBatchDownloadDescriptors(
  tracks: Track[],
  driveAuthTicket?: string | null
): BatchDownloadDescriptor[] {
  const seenIds = new Set<string>();
  const usedNames = new Set<string>();
  const items: BatchDownloadDescriptor[] = [];

  for (const track of tracks) {
    if (!track || seenIds.has(track.id)) continue;
    seenIds.add(track.id);
    const sourceUrl = resolveDirectTrackDownloadUrl(track, driveAuthTicket);
    if (!sourceUrl) continue;
    const idx = items.length;
    items.push({
      trackId: track.id,
      index: idx,
      title: track.title,
      artist: track.artist,
      fileName: buildDownloadFilename(track, idx, usedNames),
      mimeType: track.mimeType || 'audio/mpeg',
      sourceType: track.sourceType,
      sourceUrl,
      driveFileId: track.driveFileId,
    });
  }

  return items;
}

async function ensureDriveTicketIfNeeded(tracks: Track[]): Promise<string | null> {
  const hasPickerTrack = tracks.some((t) => t.sourceType === 'drive-picker' && t.driveFileId);
  if (!hasPickerTrack) return null;

  let token = getDriveAccessToken();
  if (!token) {
    try {
      const auth = await signInWithGoogleDrive();
      token = auth.accessToken;
    } catch {
      return null;
    }
  }
  if (!token) return null;

  try {
    const res = await fetch('/api/drive/stream-ticket', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ticket?: string };
    return data.ticket || null;
  } catch {
    return null;
  }
}

export function triggerSingleAnchorDownload(url: string, fileName: string, openInNewTab = false): void {
  const anchor = document.createElement('a');
  anchor.href = url;
  if (openInNewTab) {
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
  } else {
    anchor.download = fileName;
    anchor.rel = 'noopener';
  }
  document.body.appendChild(anchor);
  anchor.click();
  window.setTimeout(() => {
    try {
      document.body.removeChild(anchor);
    } catch {
      // ignore
    }
  }, 500);
}

export async function runBatchAudioDownload(options: {
  scopeLabel: string;
  tracks: Track[];
  mode: BatchDeliveryMode;
  isEmbeddedIframe?: boolean;
  signal: AbortSignal;
  onProgress: (progress: BatchDownloadProgress) => void;
}): Promise<BatchDownloadProgress> {
  const { scopeLabel, tracks, mode, isEmbeddedIframe = false, signal, onProgress } = options;
  const total = tracks.length;

  onProgress({
    phase: 'preparing',
    completed: 0,
    failed: 0,
    total,
    currentTrackTitle: tracks[0]?.title || '',
    currentFileName: '',
    failedTracks: [],
    message: `Preparing ${total} high-quality audio ${total === 1 ? 'track' : 'tracks'}...`,
  });

  const ticket = await ensureDriveTicketIfNeeded(tracks);
  if (signal.aborted) {
    const cancelled: BatchDownloadProgress = {
      phase: 'cancelled',
      completed: 0,
      failed: 0,
      total,
      currentTrackTitle: '',
      currentFileName: '',
      failedTracks: [],
      message: 'Download cancelled.',
    };
    onProgress(cancelled);
    return cancelled;
  }

  const descriptors = prepareBatchDownloadDescriptors(tracks, ticket);
  if (descriptors.length === 0) {
    const errState: BatchDownloadProgress = {
      phase: 'error',
      completed: 0,
      failed: total,
      total,
      currentTrackTitle: '',
      currentFileName: '',
      failedTracks: tracks.map((t) => t.title),
      message: 'No downloadable tracks found in this selection.',
    };
    onProgress(errState);
    return errState;
  }

  // Mode 1: Native Android APK sequential direct save into Downloads/Skytunes/
  if (mode === 'android') {
    let completed = 0;
    let failed = 0;
    const failedTracks: string[] = [];

    for (const item of descriptors) {
      if (signal.aborted) {
        const cancelled: BatchDownloadProgress = {
          phase: 'cancelled',
          completed,
          failed,
          total: descriptors.length,
          currentTrackTitle: item.title,
          currentFileName: item.fileName,
          failedTracks,
          message: `Cancelled after saving ${completed} tracks to Downloads/Skytunes.`,
        };
        onProgress(cancelled);
        return cancelled;
      }

      onProgress({
        phase: 'downloading',
        completed,
        failed,
        total: descriptors.length,
        currentTrackTitle: item.title,
        currentFileName: item.fileName,
        failedTracks,
        message: `Saving ${completed + 1}/${descriptors.length}: ${item.title}`,
      });

      try {
        const res = await fetch('/api/native-downloads/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: item.sourceUrl,
            fileName: item.fileName,
            mimeType: item.mimeType,
          }),
          signal,
        });
        if (res.ok) {
          completed += 1;
        } else if (res.status === 404 && window.SkytunesAndroidBridge?.saveAudioUrl) {
          window.SkytunesAndroidBridge.saveAudioUrl(item.sourceUrl, item.fileName, item.mimeType);
          completed += 1;
          await new Promise((r) => window.setTimeout(r, 450));
        } else {
          failed += 1;
          failedTracks.push(item.title);
        }
      } catch {
        if (signal.aborted) break;
        if (window.SkytunesAndroidBridge?.saveAudioUrl) {
          window.SkytunesAndroidBridge.saveAudioUrl(item.sourceUrl, item.fileName, item.mimeType);
          completed += 1;
          await new Promise((r) => window.setTimeout(r, 450));
        } else {
          failed += 1;
          failedTracks.push(item.title);
        }
      }
    }

    const finalAndroid: BatchDownloadProgress = {
      phase: completed > 0 ? 'completed' : 'error',
      completed,
      failed,
      total: descriptors.length,
      currentTrackTitle: '',
      currentFileName: '',
      failedTracks,
      message:
        completed > 0
          ? `Saved ${completed} high-quality ${completed === 1 ? 'song' : 'songs'} to Downloads/Skytunes.${failed > 0 ? ` (${failed} unavailable)` : ''}`
          : 'Could not save tracks to Downloads/Skytunes.',
    };
    onProgress(finalAndroid);
    return finalAndroid;
  }

  // Mode 2: Server-packed High-Quality Uncompressed ZIP Bundle (for non-blob tracks)
  const serverPackable = descriptors.filter((d) => !d.sourceUrl.startsWith('blob:'));
  if (mode === 'zip' && serverPackable.length > 0) {
    const bundleFileName = buildSafeBundleFilename(scopeLabel);
    let activeBundleId: string | null = null;
    const onAbort = () => {
      if (activeBundleId) {
        void fetch(`/api/downloads/bundle/${encodeURIComponent(activeBundleId)}/cancel`, {
          method: 'POST',
        }).catch(() => {});
      }
    };
    signal.addEventListener('abort', onAbort, { once: true });

    try {
      const startRes = await fetch('/api/downloads/bundle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bundleName: scopeLabel,
          fileName: bundleFileName,
          tracks: serverPackable.map((item) => ({
            title: item.title,
            artist: item.artist,
            fileName: item.fileName,
            sourceUrl: item.sourceUrl,
          })),
        }),
        signal,
      });
      if (!startRes.ok) {
        throw new Error(`Bundle server returned HTTP ${startRes.status}`);
      }
      const started = (await startRes.json()) as { bundleId?: string };
      if (!started.bundleId) {
        throw new Error('Bundle job ID missing');
      }
      activeBundleId = started.bundleId;

      while (!signal.aborted) {
        const statusRes = await fetch(
          `/api/downloads/bundle/${encodeURIComponent(activeBundleId)}/status`,
          { cache: 'no-store', signal }
        );
        if (!statusRes.ok) {
          throw new Error(`Bundle status HTTP ${statusRes.status}`);
        }
        const statusData = (await statusRes.json()) as {
          status: 'packing' | 'ready' | 'error' | 'cancelled';
          completed: number;
          failed: number;
          total: number;
          currentTitle: string;
          currentFileName: string;
          failedTracks: string[];
          downloadUrl?: string;
          fileName?: string;
          error?: string;
        };

        if (statusData.status === 'ready' && statusData.downloadUrl) {
          const finalUrl = statusData.downloadUrl;
          const finalName = statusData.fileName || bundleFileName;
          triggerSingleAnchorDownload(finalUrl, finalName, isEmbeddedIframe);

          const doneState: BatchDownloadProgress = {
            phase: 'completed',
            completed: statusData.completed,
            failed: statusData.failed,
            total: statusData.total,
            currentTrackTitle: '',
            currentFileName: finalName,
            bundleUrl: finalUrl,
            bundleFileName: finalName,
            failedTracks: statusData.failedTracks || [],
            message: `High-quality ZIP ready (${statusData.completed}/${statusData.total} tracks packed).${statusData.failed > 0 ? ` ${statusData.failed} unavailable.` : ''}`,
          };
          onProgress(doneState);
          return doneState;
        }

        if (statusData.status === 'error') {
          throw new Error(statusData.error || 'Could not build high-quality ZIP bundle.');
        }

        if (statusData.status === 'cancelled') {
          const cancelled: BatchDownloadProgress = {
            phase: 'cancelled',
            completed: statusData.completed,
            failed: statusData.failed,
            total: statusData.total,
            currentTrackTitle: '',
            currentFileName: '',
            failedTracks: statusData.failedTracks || [],
            message: 'ZIP bundle download cancelled.',
          };
          onProgress(cancelled);
          return cancelled;
        }

        onProgress({
          phase: 'packing',
          completed: statusData.completed,
          failed: statusData.failed,
          total: statusData.total,
          currentTrackTitle: statusData.currentTitle || '',
          currentFileName: statusData.currentFileName || '',
          failedTracks: statusData.failedTracks || [],
          message: `Packing track ${Math.min(statusData.total, statusData.completed + statusData.failed + 1)}/${statusData.total}: ${statusData.currentTitle || '...'}`,
        });

        await new Promise((resolve) => window.setTimeout(resolve, 450));
      }
    } catch (err: unknown) {
      if (signal.aborted) {
        const cancelled: BatchDownloadProgress = {
          phase: 'cancelled',
          completed: 0,
          failed: 0,
          total: serverPackable.length,
          currentTrackTitle: '',
          currentFileName: '',
          failedTracks: [],
          message: 'Download cancelled.',
        };
        onProgress(cancelled);
        return cancelled;
      }
      const errState: BatchDownloadProgress = {
        phase: 'error',
        completed: 0,
        failed: serverPackable.length,
        total: serverPackable.length,
        currentTrackTitle: '',
        currentFileName: '',
        failedTracks: serverPackable.map((s) => s.title),
        message: err instanceof Error ? err.message : 'ZIP download failed.',
      };
      onProgress(errState);
      return errState;
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }

  // Mode 3: Individual High-Quality Files (sequential cached-Blob / direct audio saves)
  let completed = 0;
  let failed = 0;
  const failedTracks: string[] = [];

  for (const item of descriptors) {
    if (signal.aborted) {
      const cancelled: BatchDownloadProgress = {
        phase: 'cancelled',
        completed,
        failed,
        total: descriptors.length,
        currentTrackTitle: item.title,
        currentFileName: item.fileName,
        failedTracks,
        message: `Cancelled after downloading ${completed}/${descriptors.length} tracks.`,
      };
      onProgress(cancelled);
      return cancelled;
    }

    onProgress({
      phase: 'downloading',
      completed,
      failed,
      total: descriptors.length,
      currentTrackTitle: item.title,
      currentFileName: item.fileName,
      failedTracks,
      message: `Saving ${completed + 1}/${descriptors.length}: ${item.title}`,
    });

    try {
      // Reuse 500 MB cached audio blob instantly if already cached
      const cached = await getCachedTrackBlob(item.trackId);
      let audioBlob: Blob | null = cached?.blob || null;

      if (!audioBlob && (descriptors.length <= 25 || item.sourceUrl.startsWith('blob:'))) {
        const resp = await fetch(item.sourceUrl, { signal });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        audioBlob = await resp.blob();
      }

      if (audioBlob) {
        const objUrl = URL.createObjectURL(audioBlob);
        triggerSingleAnchorDownload(objUrl, item.fileName, false);
        window.setTimeout(() => URL.revokeObjectURL(objUrl), 60_000);
        completed += 1;
        await new Promise((r) => window.setTimeout(r, 220));
      } else {
        triggerSingleAnchorDownload(item.sourceUrl, item.fileName, isEmbeddedIframe);
        completed += 1;
        await new Promise((r) => window.setTimeout(r, 320));
      }
    } catch {
      if (signal.aborted) break;
      failed += 1;
      failedTracks.push(item.title);
    }
  }

  const finalFiles: BatchDownloadProgress = {
    phase: completed > 0 ? 'completed' : 'error',
    completed,
    failed,
    total: descriptors.length,
    currentTrackTitle: '',
    currentFileName: '',
    failedTracks,
    message:
      completed > 0
        ? `Saved ${completed} high-quality audio ${completed === 1 ? 'file' : 'files'} to your device.${failed > 0 ? ` (${failed} skipped)` : ''}`
        : 'Unable to save audio files.',
  };
  onProgress(finalFiles);
  return finalFiles;
}
