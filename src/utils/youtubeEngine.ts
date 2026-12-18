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

export const SERVER_CONSECUTIVE_FAILURE_LIMIT = 3;
export const SERVER_START_TIMEOUT_MS = 10_000;
export const SERVER_STALL_TIMEOUT_MS = 12_000;
export const SERVER_HTTP_CONNECT_TIMEOUT_MS = 5_000;
export const MIN_VERIFIED_AUDIO_BYTES = 4096;

export interface AudioHeaderVerificationResult {
  ok: boolean;
  detectedFormat?: YtDlpFormat;
  reason?: string;
}

function isValidMpegFrameHeader(b0: number, b1: number, b2: number): boolean {
  if (b0 !== 0xff || (b1 & 0xe0) !== 0xe0) return false;
  const versionBits = (b1 >> 3) & 0x03; // 01 reserved
  const layerBits = (b1 >> 1) & 0x03; // 00 reserved
  const bitrateIdx = (b2 >> 4) & 0x0f; // 1111 invalid
  const sampleRateIdx = (b2 >> 2) & 0x03; // 11 reserved
  return versionBits !== 1 && layerBits !== 0 && bitrateIdx !== 0x0f && bitrateIdx !== 0 && sampleRateIdx !== 3;
}

/**
 * Verifies that downloaded/converted bytes represent a real audio file (minimum size + valid container/frame header)
 * rather than an HTML error page, JSON error payload, or truncated/corrupt stub.
 */
export function verifyRealAudioBuffer(
  bytes: Uint8Array,
  expectedFormat?: YtDlpFormat
): AudioHeaderVerificationResult {
  if (!bytes || bytes.byteLength < MIN_VERIFIED_AUDIO_BYTES) {
    return {
      ok: false,
      reason: `Audio file too small (${bytes ? bytes.byteLength : 0} bytes < ${MIN_VERIFIED_AUDIO_BYTES} byte minimum)`,
    };
  }

  const headLen = Math.min(bytes.byteLength, 512);
  let headAscii = '';
  for (let i = 0; i < headLen; i++) {
    headAscii += String.fromCharCode(bytes[i]);
  }
  const trimmedLower = headAscii.replace(/^\uFEFF/, '').trimStart().toLowerCase();
  if (
    trimmedLower.startsWith('<!doctype') ||
    trimmedLower.startsWith('<html') ||
    trimmedLower.startsWith('<head') ||
    trimmedLower.startsWith('<body') ||
    trimmedLower.startsWith('<?xml') ||
    (trimmedLower.startsWith('{') &&
      (trimmedLower.includes('"error"') || trimmedLower.includes('"message"')))
  ) {
    return {
      ok: false,
      reason: 'Server returned an HTML/XML/JSON error page instead of real audio bytes',
    };
  }

  // 1. MP3 ID3v2 header ("ID3")
  if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    return { ok: true, detectedFormat: 'mp3' };
  }

  // 2. M4A / MP4 ISO BMFF ("ftyp" at byte offset 4)
  if (
    bytes.byteLength >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    return { ok: true, detectedFormat: 'm4a' };
  }

  // 3. RIFF / WAVE
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x41 &&
    bytes[10] === 0x56 &&
    bytes[11] === 0x45
  ) {
    return { ok: true, detectedFormat: 'wav' };
  }

  // 4. FLAC ("fLaC")
  if (bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43) {
    return { ok: true, detectedFormat: 'flac' };
  }

  // 5. Ogg / Opus ("OggS")
  if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
    return { ok: true, detectedFormat: 'opus' };
  }

  // 6. WebM / Matroska EBML header (0x1A 0x45 0xDF 0xA3)
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return { ok: true, detectedFormat: 'opus' };
  }

  // 7. Raw MP3 / ADTS frame sync (without ID3v2 prefix) inside first 2048 bytes
  const scanLimit = Math.min(bytes.byteLength - 4, 2048);
  for (let i = 0; i < scanLimit; i++) {
    if (isValidMpegFrameHeader(bytes[i], bytes[i + 1], bytes[i + 2])) {
      return {
        ok: true,
        detectedFormat: expectedFormat === 'm4a' ? 'm4a' : 'mp3',
      };
    }
  }

  return {
    ok: false,
    reason: 'Unrecognized or corrupt audio header (expected MP3/M4A/WAV/FLAC/OPUS)',
  };
}

export function isPrivateOrMetadataIpHost(hostRaw: string): boolean {
  const host = hostRaw.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::' ||
    host === '::1' ||
    host === 'metadata.google.internal' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  if (host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
    return true;
  }
  return false;
}

export function validateConverterServerEndpointUrl(
  rawUrl: string,
  opts?: { allowPrivateNetwork?: boolean }
): { valid: boolean; normalizedUrl?: string; reason?: string } {
  const trimmed = (rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    return { valid: true, normalizedUrl: '' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: 'Enter a valid http:// or https:// converter server URL.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, reason: 'Converter server URL must start with https:// or http://.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (host === '169.254.169.254' || host === 'metadata.google.internal') {
    return { valid: false, reason: 'Metadata host addresses are not allowed.' };
  }
  if (!opts?.allowPrivateNetwork && isPrivateOrMetadataIpHost(host)) {
    return {
      valid: false,
      reason: 'Cloud server cannot proxy to loopback or private network addresses.',
    };
  }
  return { valid: true, normalizedUrl: parsed.toString().replace(/\/+$/, '') };
}

export function formatSongProgressStage(opts: {
  songNumber: number;
  totalSongs: number;
  title: string;
  percent: number;
  pathUsed?: 'server' | 'phone' | 'skipped';
}): string {
  const num = Math.max(1, Math.round(opts.songNumber));
  const total = Math.max(num, Math.round(opts.totalSongs));
  const pct = Math.max(0, Math.min(100, Math.round(opts.percent)));
  const pathLabel =
    opts.pathUsed === 'server'
      ? 'Server'
      : opts.pathUsed === 'skipped'
        ? 'Skipped'
        : 'Phone';
  return `Song ${num} of ${total} · ${opts.title} · ${pct}% · ${pathLabel}`;
}

export interface ConversionQueueSummary {
  totalCount: number;
  completedCount: number;
  errorCount: number;
  autoSavedCount: number;
  skippedCount: number;
  serverCount: number;
  phoneCount: number;
  activeItem: YtDlpTrackItem | null;
  lastCompletedItem: YtDlpTrackItem | null;
}

export function summarizeConversionQueue(items: YtDlpTrackItem[]): ConversionQueueSummary {
  const totalCount = items.length;
  let completedCount = 0;
  let errorCount = 0;
  let autoSavedCount = 0;
  let skippedCount = 0;
  let serverCount = 0;
  let phoneCount = 0;
  let activeInFlight: YtDlpTrackItem | null = null;
  let firstQueued: YtDlpTrackItem | null = null;
  let lastCompletedItem: YtDlpTrackItem | null = null;
  let lastErrorItem: YtDlpTrackItem | null = null;

  for (const item of items) {
    if (item.pathUsed === 'skipped' || item.alreadyDownloaded) {
      skippedCount++;
    } else if (item.pathUsed === 'server' && item.status === 'completed') {
      serverCount++;
    } else if (item.pathUsed === 'phone' && item.status === 'completed') {
      phoneCount++;
    }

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
    skippedCount,
    serverCount,
    phoneCount,
    activeItem,
    lastCompletedItem,
  };
}

export interface SequentialTrackAttemptResult {
  ok: boolean;
  fileName?: string;
  actualFormat?: YtDlpFormat;
  audioBytes?: Uint8Array;
  alreadyDownloaded?: boolean;
  error?: string;
}

export interface SequentialQueueRunResult {
  status: 'completed' | 'paused' | 'cancelled' | 'error';
  pausedAtIndex: number;
  phoneOnlyRemainder: boolean;
  consecutiveServerFailures: number;
  circuitBreakerNote?: string;
  items: YtDlpTrackItem[];
  log: Array<{
    index: number;
    title: string;
    pathUsed: 'server' | 'phone' | 'skipped';
    durationMs: number;
    status: 'completed' | 'error';
    startedAtMs: number;
    finishedAtMs: number;
    serverFailureReason?: string;
    error?: string;
  }>;
}

/**
 * Pure sequential conversion orchestrator (strictly one song at a time, zero overlap, zero prefetch).
 * Shared by unit/integration tests and runtime queue verification.
 */
export async function executeSequentialServerFirstQueue(opts: {
  items: YtDlpTrackItem[];
  startIndex?: number;
  serverConfigured: boolean;
  consecutiveServerFailures?: number;
  phoneOnlyRemainder?: boolean;
  expectedFormat?: YtDlpFormat;
  isAlreadyDownloaded: (item: YtDlpTrackItem) => Promise<boolean> | boolean;
  convertViaServer: (item: YtDlpTrackItem) => Promise<SequentialTrackAttemptResult>;
  convertViaPhone: (item: YtDlpTrackItem) => Promise<SequentialTrackAttemptResult>;
  isPaused?: () => boolean;
  isCancelled?: () => boolean;
  onProgress?: (item: YtDlpTrackItem, stage: string, index: number) => void;
}): Promise<SequentialQueueRunResult> {
  const items = opts.items.map((it) => ({ ...it }));
  let index = Math.max(0, Math.min(items.length, opts.startIndex ?? 0));
  let consecutiveServerFailures = opts.consecutiveServerFailures ?? 0;
  let phoneOnlyRemainder = Boolean(opts.phoneOnlyRemainder);
  let circuitBreakerNote: string | undefined = phoneOnlyRemainder
    ? 'Server failed 3 songs in a row — using phone-only engine for remaining tracks.'
    : undefined;
  const log: SequentialQueueRunResult['log'] = [];

  while (index < items.length) {
    if (opts.isCancelled?.()) {
      return {
        status: 'cancelled',
        pausedAtIndex: index,
        phoneOnlyRemainder,
        consecutiveServerFailures,
        circuitBreakerNote,
        items,
        log,
      };
    }
    if (opts.isPaused?.()) {
      return {
        status: 'paused',
        pausedAtIndex: index,
        phoneOnlyRemainder,
        consecutiveServerFailures,
        circuitBreakerNote,
        items,
        log,
      };
    }

    const item = items[index];
    const startedAtMs = Date.now();
    let pathUsed: 'server' | 'phone' | 'skipped' = 'phone';
    let serverFailureReason: string | undefined;

    if (await opts.isAlreadyDownloaded(item)) {
      pathUsed = 'skipped';
      item.status = 'completed';
      item.percent = 100;
      item.pathUsed = 'skipped';
      item.alreadyDownloaded = true;
      item.autoSaved = true;
      const finishedAtMs = Date.now();
      item.durationMs = Math.max(1, finishedAtMs - startedAtMs);
      opts.onProgress?.(
        item,
        formatSongProgressStage({
          songNumber: index + 1,
          totalSongs: items.length,
          title: item.title,
          percent: 100,
          pathUsed: 'skipped',
        }),
        index
      );
      log.push({
        index: item.index,
        title: item.title,
        pathUsed: 'skipped',
        durationMs: item.durationMs,
        status: 'completed',
        startedAtMs,
        finishedAtMs,
      });
      index++;
      continue;
    }

    let resolvedResult: SequentialTrackAttemptResult | null = null;
    const canTryServer = opts.serverConfigured && !phoneOnlyRemainder;

    if (canTryServer) {
      pathUsed = 'server';
      item.status = 'downloading';
      item.pathUsed = 'server';
      item.percent = 10;
      opts.onProgress?.(
        item,
        formatSongProgressStage({
          songNumber: index + 1,
          totalSongs: items.length,
          title: item.title,
          percent: 10,
          pathUsed: 'server',
        }),
        index
      );

      const serverRes = await opts.convertViaServer(item);
      if (opts.isCancelled?.() || opts.isPaused?.()) {
        item.status = 'queued';
        item.percent = 0;
        return {
          status: opts.isCancelled?.() ? 'cancelled' : 'paused',
          pausedAtIndex: index,
          phoneOnlyRemainder,
          consecutiveServerFailures,
          circuitBreakerNote,
          items,
          log,
        };
      }

      if (serverRes.ok && serverRes.audioBytes) {
        const headerCheck = verifyRealAudioBuffer(
          serverRes.audioBytes,
          serverRes.actualFormat || opts.expectedFormat
        );
        if (headerCheck.ok) {
          resolvedResult = {
            ...serverRes,
            actualFormat: headerCheck.detectedFormat || serverRes.actualFormat,
          };
          consecutiveServerFailures = 0;
        } else {
          serverFailureReason = headerCheck.reason || 'Corrupt server audio output';
        }
      } else {
        serverFailureReason = serverRes.error || 'Server conversion failed';
      }

      if (!resolvedResult) {
        consecutiveServerFailures++;
        if (consecutiveServerFailures >= SERVER_CONSECUTIVE_FAILURE_LIMIT) {
          phoneOnlyRemainder = true;
          circuitBreakerNote =
            'Server failed 3 tracks in a row — switched remaining queue to phone-only engine.';
        }
      }
    }

    if (!resolvedResult) {
      pathUsed = 'phone';
      item.status = 'downloading';
      item.pathUsed = 'phone';
      item.serverFailureReason = serverFailureReason;
      item.percent = 20;
      opts.onProgress?.(
        item,
        formatSongProgressStage({
          songNumber: index + 1,
          totalSongs: items.length,
          title: item.title,
          percent: 20,
          pathUsed: 'phone',
        }),
        index
      );

      const phoneRes = await opts.convertViaPhone(item);
      if (opts.isCancelled?.() || opts.isPaused?.()) {
        item.status = 'queued';
        item.percent = 0;
        return {
          status: opts.isCancelled?.() ? 'cancelled' : 'paused',
          pausedAtIndex: index,
          phoneOnlyRemainder,
          consecutiveServerFailures,
          circuitBreakerNote,
          items,
          log,
        };
      }

      if (phoneRes.ok && phoneRes.audioBytes) {
        const headerCheck = verifyRealAudioBuffer(
          phoneRes.audioBytes,
          phoneRes.actualFormat || opts.expectedFormat
        );
        if (headerCheck.ok) {
          resolvedResult = {
            ...phoneRes,
            actualFormat: headerCheck.detectedFormat || phoneRes.actualFormat,
          };
        } else {
          resolvedResult = {
            ok: false,
            error: headerCheck.reason || 'Corrupt fallback audio output',
          };
        }
      } else {
        resolvedResult = phoneRes;
      }
    }

    const finishedAtMs = Date.now();
    item.durationMs = Math.max(1, finishedAtMs - startedAtMs);
    item.pathUsed = pathUsed;
    if (serverFailureReason) {
      item.serverFailureReason = serverFailureReason;
    }

    if (resolvedResult?.ok) {
      item.status = 'completed';
      item.percent = 100;
      item.fileName = resolvedResult.fileName || item.fileName;
      item.actualFormat = resolvedResult.actualFormat || item.actualFormat;
      item.autoSaved = true;
      opts.onProgress?.(
        item,
        formatSongProgressStage({
          songNumber: index + 1,
          totalSongs: items.length,
          title: item.title,
          percent: 100,
          pathUsed,
        }),
        index
      );
      log.push({
        index: item.index,
        title: item.title,
        pathUsed,
        durationMs: item.durationMs,
        status: 'completed',
        startedAtMs,
        finishedAtMs,
        serverFailureReason,
      });
    } else {
      item.status = 'error';
      item.error = resolvedResult?.error || 'Conversion failed';
      log.push({
        index: item.index,
        title: item.title,
        pathUsed,
        durationMs: item.durationMs,
        status: 'error',
        startedAtMs,
        finishedAtMs,
        serverFailureReason,
        error: item.error,
      });
    }

    index++;
  }

  const anyCompleted = items.some((it) => it.status === 'completed');
  return {
    status: anyCompleted ? 'completed' : 'error',
    pausedAtIndex: index,
    phoneOnlyRemainder,
    consecutiveServerFailures,
    circuitBreakerNote,
    items,
    log,
  };
}

