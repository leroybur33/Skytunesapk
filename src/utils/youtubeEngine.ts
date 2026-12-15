import type { YtDlpBitrate, YtDlpFormat, YtDlpTrackItem } from '../types/skytunes';

export const MAX_PLAYLIST_TRACKS = 350;

export interface YouTubePlaylistEntry {
  videoId: string;
  title: string;
  author?: string;
  durationSec?: number;
}

export interface AdaptiveAudioCandidate {
  url: string;
  mimeType: string;
  bitrate: number;
  isMp4Audio: boolean;
  isWebmOpus: boolean;
}

function readTextRuns(node: unknown): string {
  if (!node || typeof node !== 'object') return '';
  const obj = node as Record<string, unknown>;
  if (typeof obj.simpleText === 'string' && obj.simpleText.trim()) {
    return obj.simpleText.trim();
  }
  if (typeof obj.content === 'string' && obj.content.trim()) {
    return obj.content.trim();
  }
  if (Array.isArray(obj.runs)) {
    return obj.runs
      .map((r) => (r && typeof r === 'object' ? String((r as Record<string, unknown>).text || '') : ''))
      .join('')
      .trim();
  }
  return '';
}

export function parseYouTubeDurationText(text?: string): number | undefined {
  if (!text) return undefined;
  const cleaned = text.trim();
  if (!/^\d+(:\d{1,2}){1,2}$/.test(cleaned)) return undefined;
  const parts = cleaned.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n))) return undefined;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return undefined;
}

export function extractInitialJsonObject(html: string, marker: string): unknown | null {
  if (!html || !marker) return null;
  const idx = html.indexOf(marker);
  if (idx < 0) return null;
  const startBrace = html.indexOf('{', idx);
  if (startBrace < 0) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = startBrace; i < html.length; i++) {
    const ch = html[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(startBrace, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

export function extractPlaylistTitleFromJson(root: unknown): string | null {
  if (!root || typeof root !== 'object') return null;
  const obj = root as Record<string, unknown>;

  const meta = obj.metadata as Record<string, unknown> | undefined;
  const plMeta = meta?.playlistMetadataRenderer as Record<string, unknown> | undefined;
  if (typeof plMeta?.title === 'string' && plMeta.title.trim()) {
    return plMeta.title.trim();
  }

  const header = obj.header as Record<string, unknown> | undefined;
  const plHeader = header?.playlistHeaderRenderer as Record<string, unknown> | undefined;
  const headerTitle = readTextRuns(plHeader?.title);
  if (headerTitle) return headerTitle;

  const pageHeader = header?.pageHeaderRenderer as Record<string, unknown> | undefined;
  if (typeof pageHeader?.pageTitle === 'string' && pageHeader.pageTitle.trim()) {
    return pageHeader.pageTitle.trim();
  }

  return null;
}

export function extractPlaylistEntriesFromJson(
  root: unknown,
  maxEntries = MAX_PLAYLIST_TRACKS
): { entries: YouTubePlaylistEntry[]; continuationToken?: string } {
  const entries: YouTubePlaylistEntry[] = [];
  const seen = new Set<string>();
  let continuationToken: string | undefined;

  const pushEntry = (videoId: unknown, title: unknown, author?: unknown, durationSec?: number) => {
    if (entries.length >= maxEntries) return;
    if (typeof videoId !== 'string' || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return;
    if (seen.has(videoId)) return;
    const cleanTitle = typeof title === 'string' ? title.trim() : '';
    if (!cleanTitle || cleanTitle === '[Private video]' || cleanTitle === '[Deleted video]') return;
    seen.add(videoId);
    entries.push({
      videoId,
      title: cleanTitle,
      author: typeof author === 'string' && author.trim() ? author.trim() : undefined,
      durationSec:
        typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0
          ? Math.round(durationSec)
          : undefined,
    });
  };

  const visit = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) {
        visit(item);
      }
      return;
    }

    const obj = node as Record<string, unknown>;

    // 1. Standard YouTube WEB playlistVideoRenderer / playlistPanelVideoRenderer
    const pvr = (obj.playlistVideoRenderer || obj.playlistPanelVideoRenderer) as
      | Record<string, unknown>
      | undefined;
    if (pvr && typeof pvr === 'object') {
      const vid = pvr.videoId;
      const title = readTextRuns(pvr.title);
      const author = readTextRuns(pvr.shortBylineText) || readTextRuns(pvr.longBylineText);
      const lenSecNum = Number(pvr.lengthSeconds);
      const dur =
        Number.isFinite(lenSecNum) && lenSecNum > 0
          ? lenSecNum
          : parseYouTubeDurationText(readTextRuns(pvr.lengthText));
      pushEntry(vid, title, author, dur);
    }

    // 2. Modern YouTube lockupViewModel format
    const lockup = obj.lockupViewModel as Record<string, unknown> | undefined;
    if (lockup && typeof lockup === 'object') {
      const contentId = lockup.contentId;
      const metaVm = (lockup.metadata as Record<string, unknown> | undefined)
        ?.lockupMetadataViewModel as Record<string, unknown> | undefined;
      const lockupTitle = readTextRuns(metaVm?.title);
      pushEntry(contentId, lockupTitle);
    }

    // 3. YouTube Music musicResponsiveListItemRenderer
    const mrl = obj.musicResponsiveListItemRenderer as Record<string, unknown> | undefined;
    if (mrl && typeof mrl === 'object') {
      const playlistItemData = mrl.playlistItemData as Record<string, unknown> | undefined;
      const vid =
        playlistItemData?.videoId ||
        ((mrl.overlay as Record<string, unknown> | undefined)
          ?.musicItemThumbnailOverlayRenderer as Record<string, unknown> | undefined);
      const flexCols = Array.isArray(mrl.flexColumns) ? mrl.flexColumns : [];
      const firstText = readTextRuns(
        (flexCols[0] as Record<string, unknown> | undefined)?.musicResponsiveListItemFlexColumnRenderer &&
          ((flexCols[0] as Record<string, unknown>).musicResponsiveListItemFlexColumnRenderer as Record<string, unknown>)
            .text
      );
      if (typeof vid === 'string') {
        pushEntry(vid, firstText);
      }
    }

    // 4. Continuation token
    if (!continuationToken && obj.continuationEndpoint && typeof obj.continuationEndpoint === 'object') {
      const ce = obj.continuationEndpoint as Record<string, unknown>;
      const cmd = ce.continuationCommand as Record<string, unknown> | undefined;
      if (typeof cmd?.token === 'string' && cmd.token.trim()) {
        continuationToken = cmd.token.trim();
      }
    }

    for (const val of Object.values(obj)) {
      if (val && typeof val === 'object') {
        visit(val);
      }
    }
  };

  visit(root);
  return { entries, continuationToken };
}

export function selectBestAudioStream(streamingData: unknown): AdaptiveAudioCandidate | null {
  if (!streamingData || typeof streamingData !== 'object') return null;
  const sd = streamingData as Record<string, unknown>;
  const adaptive = Array.isArray(sd.adaptiveFormats) ? sd.adaptiveFormats : [];
  const legacy = Array.isArray(sd.formats) ? sd.formats : [];

  const toCandidate = (raw: unknown): AdaptiveAudioCandidate | null => {
    if (!raw || typeof raw !== 'object') return null;
    const item = raw as Record<string, unknown>;
    const url = typeof item.url === 'string' ? item.url.trim() : '';
    const mime = typeof item.mimeType === 'string' ? item.mimeType : '';
    if (!url || !url.startsWith('http')) return null;
    const lowerMime = mime.toLowerCase();
    const isAudio = lowerMime.startsWith('audio/');
    if (!isAudio) return null;
    const bitrate = Number(item.bitrate || item.averageBitrate || 0);
    return {
      url,
      mimeType: mime,
      bitrate: Number.isFinite(bitrate) ? bitrate : 0,
      isMp4Audio: lowerMime.includes('audio/mp4') || lowerMime.includes('mp4a'),
      isWebmOpus: lowerMime.includes('opus') || lowerMime.includes('webm'),
    };
  };

  const audioCandidates = adaptive
    .map(toCandidate)
    .filter((c): c is AdaptiveAudioCandidate => Boolean(c));

  if (audioCandidates.length > 0) {
    audioCandidates.sort((a, b) => {
      // Prefer audio/mp4 or opus at highest bitrate
      if (b.bitrate !== a.bitrate) return b.bitrate - a.bitrate;
      if (a.isMp4Audio !== b.isMp4Audio) return a.isMp4Audio ? -1 : 1;
      return 0;
    });
    return audioCandidates[0];
  }

  // Fallback to muxed audio+video stream if adaptive audio is unavailable
  for (const raw of legacy) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const url = typeof item.url === 'string' ? item.url.trim() : '';
    const mime = typeof item.mimeType === 'string' ? item.mimeType : 'video/mp4';
    if (url.startsWith('http')) {
      return {
        url,
        mimeType: mime,
        bitrate: Number(item.bitrate || 128000),
        isMp4Audio: mime.toLowerCase().includes('mp4'),
        isWebmOpus: mime.toLowerCase().includes('webm'),
      };
    }
  }

  return null;
}

export function buildFfmpegConversionArgs(opts: {
  inputPath: string;
  outputPath: string;
  format: YtDlpFormat;
  bitrateKbps: YtDlpBitrate;
  title?: string;
  artist?: string;
  embedMetadata?: boolean;
  normalizeAudio?: boolean;
}): string[] {
  const args: string[] = [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-progress',
    'pipe:1',
    '-i',
    opts.inputPath,
    '-vn',
  ];

  if (opts.normalizeAudio) {
    args.push('-af', 'loudnorm=I=-14:TP=-1.5:LRA=11');
  }

  if (opts.embedMetadata) {
    if (opts.title) {
      args.push('-metadata', `title=${opts.title}`);
    }
    if (opts.artist) {
      args.push('-metadata', `artist=${opts.artist}`);
    }
    args.push('-metadata', 'comment=Converted by Skytunes Audio Engine');
  }

  switch (opts.format) {
    case 'mp3':
      args.push('-c:a', 'libmp3lame', '-b:a', `${opts.bitrateKbps}k`, '-id3v2_version', '3');
      break;
    case 'm4a':
      args.push('-c:a', 'aac', '-b:a', `${opts.bitrateKbps}k`, '-movflags', '+faststart');
      break;
    case 'opus':
      args.push('-c:a', 'libopus', '-b:a', `${opts.bitrateKbps}k`);
      break;
    case 'flac':
      args.push('-c:a', 'flac', '-compression_level', '5');
      break;
    case 'wav':
      args.push('-c:a', 'pcm_s16le', '-ar', '44100');
      break;
    default:
      args.push('-c:a', 'libmp3lame', '-b:a', `${opts.bitrateKbps}k`);
      break;
  }

  args.push(opts.outputPath);
  return args;
}

export function formatSpeedBps(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0 B/s';
  if (bytesPerSec >= 1024 * 1024) {
    return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MiB/s`;
  }
  if (bytesPerSec >= 1024) {
    return `${(bytesPerSec / 1024).toFixed(1)} KiB/s`;
  }
  return `${Math.round(bytesPerSec)} B/s`;
}

export function formatEtaSec(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '--:--';
  const total = Math.max(0, Math.round(seconds));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function isYouTubeBotGateReason(reason: string): boolean {
  const lower = reason.toLowerCase();
  return (
    lower.includes('login_required') ||
    lower.includes('not a bot') ||
    lower.includes('confirm you') ||
    lower.includes('signin')
  );
}

export function formatYouTubeBotGateError(reason: string): string {
  if (isYouTubeBotGateReason(reason)) {
    return 'YouTube requires verification on cloud server IPs ("Sign in to confirm you\'re not a bot"). Paste optional YouTube session cookies below, upload a local video/audio file directly to convert to MP3, or run extraction inside the Skytunes Android APK on your device network.';
  }
  return reason
    ? `Unable to extract playable audio stream (${reason}).`
    : 'This YouTube track could not be resolved as a public audio stream.';
}

export interface YtmateBootstrapConfig {
  siteOrigin: string;
  apiKey: string;
  endpoint: string;
  authOrigin: string;
  workerUrl?: string;
}

export function decodeYtmateReversedKey(encoded: string): string {
  const cleaned = encoded.trim();
  if (!cleaned) return '';
  try {
    const reversed = cleaned.split('').reverse().join('');
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(reversed, 'base64').toString('utf8').trim();
    }
    return atob(reversed).trim();
  } catch {
    return '';
  }
}

export function decodeBase64Utf8(encoded: string): string {
  const cleaned = encoded.trim();
  if (!cleaned) return '';
  try {
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(cleaned, 'base64').toString('utf8').trim();
    }
    return atob(cleaned).trim();
  } catch {
    return '';
  }
}

export const CONVERTER_CHUNK_SIZE_BYTES = 2 * 1024 * 1024; // 2 MiB within 1-4 MB range
export const MAX_CDN_403_RETRIES = 3;

export function getRetryBackoffMs(attemptIndex: number): number {
  const clamped = Math.max(0, Math.min(4, Math.floor(attemptIndex)));
  return 1000 * Math.pow(2, clamped);
}

export function isStreamContainerCompatibleForResume(
  previousMime: string,
  nextMime: string
): boolean {
  const norm = (m: string) => m.split(';')[0].trim().toLowerCase();
  const a = norm(previousMime);
  const b = norm(nextMime);
  if (!a || !b) return false;
  if (a === b) return true;
  const isMp4 = (s: string) => s.includes('audio/mp4') || s.includes('mp4a');
  const isWebm = (s: string) => s.includes('webm') || s.includes('opus');
  const isMp3 = (s: string) => s.includes('mpeg') || s.includes('mp3');
  if (isMp4(a) && isMp4(b)) return true;
  if (isWebm(a) && isWebm(b)) return true;
  if (isMp3(a) && isMp3(b)) return true;
  return false;
}

export function parseYtmateBootstrapConfig(
  html: string,
  js: string,
  siteOrigin: string
): YtmateBootstrapConfig | null {
  const legacyKeyMatch = html.match(/decodeKey\(\s*['"]([^'"]+)['"]\s*\)/i);
  const reversedAtobMatch = html.match(
    /apiKey\s*=\s*atob\(\s*['"]([^'"]+)['"]\.split\(\s*['"]{2}\s*\)\.reverse\(\)\.join\(\s*['"]{2}\s*\)\s*\)/i
  );
  const encodedKey = legacyKeyMatch?.[1] || reversedAtobMatch?.[1] || '';
  const apiKey = encodedKey ? decodeYtmateReversedKey(encodedKey) : '';
  if (!apiKey) return null;

  const endpointMatch = js.match(/endpoint\s*=\s*atob\(\s*['"]([^'"]+)['"]\s*\)/i);
  const endpoint = endpointMatch?.[1] ? decodeBase64Utf8(endpointMatch[1]) : 'etacloud.org';
  if (!endpoint || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(endpoint)) return null;

  const prefixMatch = js.match(/['"]https:\/\/([a-z0-9-]+)\.\s*['"]\s*\+\s*endpoint\s*\+\s*['"]\/api\/v1\/auth/i);
  const prefix = prefixMatch?.[1] || 'eta';
  const authOrigin = `https://${prefix}.${endpoint}`;

  let workerUrl: string | undefined;
  const workerB64Matches = js.matchAll(/atob\(\s*['"]([A-Za-z0-9+/=]{16,})['"]\s*\)/g);
  for (const m of workerB64Matches) {
    const decoded = decodeBase64Utf8(m[1]);
    if (decoded.startsWith('https://') && decoded.includes('?')) {
      workerUrl = decoded;
      break;
    }
  }

  return {
    siteOrigin: siteOrigin.replace(/\/+$/, ''),
    apiKey,
    endpoint,
    authOrigin,
    workerUrl,
  };
}

export function buildYtmateConvertRequestUrl(
  baseOrRedirectUrl: string,
  videoId: string,
  format: 'mp3' | 'mp4' = 'mp3',
  timestampMs = Date.now()
): string {
  const cleanBase = baseOrRedirectUrl.split('&v=')[0];
  const sep = cleanBase.includes('?') ? '&' : '?';
  return `${cleanBase}${sep}v=${encodeURIComponent(videoId)}&f=${format}&_=${timestampMs}`;
}

export interface ConversionQueueSummary {
  totalCount: number;
  completedCount: number;
  errorCount: number;
  autoSavedCount: number;
  activeItem: YtDlpTrackItem | null;
  lastCompletedItem: YtDlpTrackItem | null;
}

export function summarizeConversionQueue(items: YtDlpTrackItem[]): ConversionQueueSummary {
  const totalCount = items.length;
  let completedCount = 0;
  let errorCount = 0;
  let autoSavedCount = 0;
  let activeInFlight: YtDlpTrackItem | null = null;
  let firstQueued: YtDlpTrackItem | null = null;
  let lastCompletedItem: YtDlpTrackItem | null = null;
  let lastErrorItem: YtDlpTrackItem | null = null;

  for (const item of items) {
    if (item.status === 'completed') {
      completedCount++;
      if (item.autoSaved) autoSavedCount++;
      lastCompletedItem = item;
    } else if (item.status === 'error') {
      errorCount++;
      lastErrorItem = item;
    } else if (
      item.status === 'downloading' ||
      item.status === 'converting' ||
      item.status === 'uploading'
    ) {
      if (!activeInFlight) activeInFlight = item;
    } else if (item.status === 'queued') {
      if (!firstQueued) firstQueued = item;
    }
  }

  const activeItem =
    activeInFlight ||
    firstQueued ||
    lastCompletedItem ||
    lastErrorItem ||
    (items.length > 0 ? items[items.length - 1] : null);

  return {
    totalCount,
    completedCount,
    errorCount,
    autoSavedCount,
    activeItem,
    lastCompletedItem,
  };
}
