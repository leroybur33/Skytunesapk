import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { YtDlpBitrate, YtDlpFormat, YtDlpTrackItem } from '../types/skytunes';
import { parseYtDlpProgressLine } from '../utils/ytdlpParser';
import { verifyAudioFileOnDisk } from './converterEndpoint';

const execFileAsync = promisify(execFile);

export const YTDLP_AUTO_UPDATE_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const BUNDLED_NODE_YTDLP_VERSION = '2026.10.26';

export interface YtDlpMetaState {
  version: string;
  lastUpdatedAt: string;
  lastUpdatedMs: number;
  lastCheckMs: number;
  lastUpdateStatus: 'bundled' | 'updated' | 'up-to-date' | 'failed' | 'auto-failed';
  lastError?: string;
}

export interface YtDlpRuntimeSnapshot {
  initialized: boolean;
  initializing: boolean;
  version: string;
  lastUpdatedAt: string;
  lastUpdatedMs: number;
  lastCheckMs: number;
  lastUpdateStatus: YtDlpMetaState['lastUpdateStatus'];
  binaryPath: string;
  initDurationMs: number;
  initError?: string;
}

export interface YtDlpUpdateOutcome {
  ok: boolean;
  updated: boolean;
  previousVersion: string;
  currentVersion: string;
  lastUpdatedAt: string;
  lastUpdatedMs: number;
  message: string;
  error?: string;
}

export interface YtDlpInspectResult {
  title: string;
  isPlaylist: boolean;
  entries: YtDlpTrackItem[];
  engine: 'yt-dlp';
  ytdlpVersion: string;
}

export interface YtDlpConvertTrackOptions {
  url: string;
  workDir: string;
  trackIndex: number;
  format: YtDlpFormat;
  bitrate: YtDlpBitrate;
  embedMetadata: boolean;
  normalizeAudio: boolean;
  cookies?: string;
  isCancelled: () => boolean;
  onChildProcess?: (proc: ChildProcess) => void;
  onProgress?: (update: {
    percent?: number;
    speed?: string;
    eta?: string;
    stage: 'downloading' | 'converting';
    rawLine: string;
  }) => void;
}

export interface YtDlpConvertTrackResult {
  filePath: string;
  actualFormat: YtDlpFormat;
  ytdlpVersion: string;
  durationSec: number;
  title?: string;
  artist?: string;
}

const MAX_PLAYLIST_ENTRIES = 350;

let initialized = false;
let initializing = false;
let initPromise: Promise<boolean> | null = null;
let initDurationMs = 0;
let initError: string | undefined;
let autoUpdateInFlight = false;
let cachedMeta: YtDlpMetaState | null = null;

function resolveYtDlpDataDir(): string {
  const base =
    process.env.SKYTUNES_DATA_DIR?.trim() || path.join(os.homedir(), '.skytunes');
  return path.join(base, 'yt-dlp');
}

function resolveManagedBinaryPath(): string {
  return path.join(resolveYtDlpDataDir(), 'yt-dlp');
}

function resolveMetaPath(): string {
  return path.join(resolveYtDlpDataDir(), 'ytdlp-meta.json');
}

function resolveBundledBinaryPath(): string {
  return path.resolve(process.cwd(), 'bin', 'yt-dlp');
}

function loadMetaSync(): YtDlpMetaState {
  if (cachedMeta) return cachedMeta;
  const metaPath = resolveMetaPath();
  try {
    if (fs.existsSync(metaPath)) {
      const raw = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Partial<YtDlpMetaState>;
      if (raw && typeof raw.version === 'string' && raw.version.trim()) {
        cachedMeta = {
          version: raw.version.trim(),
          lastUpdatedAt: typeof raw.lastUpdatedAt === 'string' ? raw.lastUpdatedAt : '',
          lastUpdatedMs: typeof raw.lastUpdatedMs === 'number' ? raw.lastUpdatedMs : 0,
          lastCheckMs: typeof raw.lastCheckMs === 'number' ? raw.lastCheckMs : 0,
          lastUpdateStatus: raw.lastUpdateStatus || 'bundled',
          lastError: raw.lastError,
        };
        return cachedMeta;
      }
    }
  } catch {
    // ignore corrupt meta file and use bundled defaults
  }
  cachedMeta = {
    version: BUNDLED_NODE_YTDLP_VERSION,
    lastUpdatedAt: '',
    lastUpdatedMs: 0,
    lastCheckMs: 0,
    lastUpdateStatus: 'bundled',
  };
  return cachedMeta;
}

async function saveMeta(next: YtDlpMetaState): Promise<void> {
  cachedMeta = { ...next };
  const dir = resolveYtDlpDataDir();
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(resolveMetaPath(), JSON.stringify(cachedMeta, null, 2), 'utf8');
}

/**
 * Pure helper: decides whether a 24h background yt-dlp update check is due.
 */
export function shouldRunYtDlpAutoUpdate(
  lastCheckMs: number,
  nowMs: number = Date.now(),
  intervalMs: number = YTDLP_AUTO_UPDATE_INTERVAL_MS
): boolean {
  if (!Number.isFinite(lastCheckMs) || lastCheckMs <= 0) return true;
  return nowMs - lastCheckMs >= intervalMs;
}

/**
 * Pure helper: translates raw yt-dlp stderr into clear plain-English error messages.
 */
export function humanizeYtDlpError(raw: string): string {
  const text = (raw || '').trim();
  if (!text) return 'yt-dlp could not download or convert this track.';
  const lower = text.toLowerCase();
  if (lower.includes('private video')) {
    return 'This YouTube video is private and cannot be downloaded.';
  }
  if (lower.includes('video unavailable') || lower.includes('this video is unavailable')) {
    return 'This YouTube video is unavailable or has been removed.';
  }
  if (lower.includes('age-restricted') || lower.includes('confirm your age')) {
    return 'This video is age-restricted on YouTube.';
  }
  if (lower.includes('sign in to confirm') || lower.includes('not a bot')) {
    return 'YouTube requested sign-in verification for this video (optional cookies may be needed).';
  }
  if (lower.includes('copyright') || lower.includes('blocked it')) {
    return 'This video is blocked or removed due to copyright restrictions.';
  }
  if (lower.includes('not a valid url') || lower.includes('unsupported url')) {
    return 'That link is not a valid or supported audio URL.';
  }
  if (
    lower.includes('unable to download webpage') ||
    lower.includes('getaddrinfo') ||
    lower.includes('timed out') ||
    lower.includes('enotfound')
  ) {
    return 'Network error while contacting YouTube. Check your internet connection.';
  }
  const lines = text.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const l = lines[i].trim();
    if (l.startsWith('ERROR:')) {
      return l.slice('ERROR:'.length).trim();
    }
  }
  const singleLine = text.replace(/\s+/g, ' ');
  return singleLine.length > 180 ? `${singleLine.slice(0, 180)}...` : singleLine;
}

/**
 * Fast non-blocking status read (does NOT trigger initialization or spawn Python).
 */
export function getYtDlpSnapshotFast(): YtDlpRuntimeSnapshot {
  const meta = loadMetaSync();
  const managed = resolveManagedBinaryPath();
  const activePath = fs.existsSync(managed) ? managed : resolveBundledBinaryPath();
  return {
    initialized,
    initializing,
    version: meta.version,
    lastUpdatedAt: meta.lastUpdatedAt,
    lastUpdatedMs: meta.lastUpdatedMs,
    lastCheckMs: meta.lastCheckMs,
    lastUpdateStatus: meta.lastUpdateStatus,
    binaryPath: activePath,
    initDurationMs,
    initError,
  };
}

/**
 * Reset lazy-init in-memory state (used by unit tests only).
 */
export function resetYtDlpRuntimeStateForTests(): void {
  initialized = false;
  initializing = false;
  initPromise = null;
  initDurationMs = 0;
  initError = undefined;
  cachedMeta = null;
}

async function readBinaryVersion(binPath: string): Promise<string> {
  const { stdout } = await execFileAsync('python3', [binPath, '--version'], {
    timeout: 10_000,
    maxBuffer: 64 * 1024,
  });
  const ver = stdout.trim().split(/\r?\n/)[0]?.trim() || '';
  if (!ver || !/^\d{4}\.\d{2}\.\d{2}/.test(ver)) {
    throw new Error(`Unexpected yt-dlp version output: "${ver}"`);
  }
  return ver;
}

/**
 * Lazily initializes the managed yt-dlp binary on first Convert open / inspect / conversion / update.
 * NEVER called on server boot.
 */
export async function ensureYtDlpInitialized(): Promise<boolean> {
  if (initialized) return true;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    initializing = true;
    const started = Date.now();
    try {
      const dataDir = resolveYtDlpDataDir();
      await fsp.mkdir(dataDir, { recursive: true });
      const managedPath = resolveManagedBinaryPath();
      const bundledPath = resolveBundledBinaryPath();

      if (!fs.existsSync(managedPath)) {
        if (!fs.existsSync(bundledPath)) {
          throw new Error(`Bundled yt-dlp binary missing at ${bundledPath}`);
        }
        await fsp.copyFile(bundledPath, managedPath);
        await fsp.chmod(managedPath, 0o755).catch(() => {});
      }

      const ver = await readBinaryVersion(managedPath);
      const prev = loadMetaSync();
      await saveMeta({
        ...prev,
        version: ver,
      });

      initDurationMs = Math.max(1, Date.now() - started);
      initError = undefined;
      initialized = true;
      console.log(`[Skytunes][yt-dlp] Lazy init ready in ${initDurationMs}ms (yt-dlp ${ver})`);
      return true;
    } catch (err: unknown) {
      initError = err instanceof Error ? err.message : String(err);
      console.error(`[Skytunes][yt-dlp] Lazy init failed: ${initError}`);
      return false;
    } finally {
      initializing = false;
      initPromise = null;
    }
  })();

  return initPromise;
}

/**
 * Triggers lazy init + silent 24h auto-update in the background without blocking HTTP response.
 */
export function triggerLazyInitAndAutoUpdate(openedConvertScreen = true): void {
  void (async () => {
    const ok = await ensureYtDlpInitialized();
    if (ok && openedConvertScreen) {
      await maybeAutoUpdateYtDlpInBackground();
    }
  })();
}

/**
 * Seal-style silent 24h background auto-update.
 * Never throws or pops UI errors; keeps current version on offline/GitHub failure.
 */
export async function maybeAutoUpdateYtDlpInBackground(
  forceCheck = false
): Promise<YtDlpUpdateOutcome | null> {
  const meta = loadMetaSync();
  if (!forceCheck && !shouldRunYtDlpAutoUpdate(meta.lastCheckMs, Date.now())) {
    return null;
  }
  if (autoUpdateInFlight) return null;
  autoUpdateInFlight = true;
  try {
    const res = await runYtDlpUpdateInternal(true);
    if (res.ok) {
      console.log(`[Skytunes][yt-dlp] Auto-update check: ${res.message}`);
    } else {
      console.warn(
        `[Skytunes][yt-dlp] Auto-update skipped silently (keeping ${res.currentVersion}): ${res.error}`
      );
    }
    return res;
  } finally {
    autoUpdateInFlight = false;
  }
}

/**
 * Manual "Update now" entry point (Settings row & Convert tab).
 */
export async function updateYtDlpNow(): Promise<YtDlpUpdateOutcome> {
  return runYtDlpUpdateInternal(false);
}

async function runYtDlpUpdateInternal(isSilentAuto: boolean): Promise<YtDlpUpdateOutcome> {
  const okInit = await ensureYtDlpInitialized();
  const currentMeta = loadMetaSync();
  const prevVersion = currentMeta.version;

  if (!okInit) {
    return {
      ok: false,
      updated: false,
      previousVersion: prevVersion,
      currentVersion: prevVersion,
      lastUpdatedAt: currentMeta.lastUpdatedAt,
      lastUpdatedMs: currentMeta.lastUpdatedMs,
      message: 'yt-dlp engine failed to initialize.',
      error: initError || 'yt-dlp initialization failed',
    };
  }

  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const managedPath = resolveManagedBinaryPath();

  try {
    const releaseResp = await fetch(
      'https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest',
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'Skytunes/1.6.11',
        },
        signal: AbortSignal.timeout(15_000),
      }
    );
    if (!releaseResp.ok) {
      throw new Error(`GitHub releases returned HTTP ${releaseResp.status}`);
    }
    const releaseData = (await releaseResp.json()) as {
      tag_name?: string;
      assets?: Array<{ name?: string; browser_download_url?: string }>;
    };

    const latestTag = (releaseData.tag_name || '').trim();
    const asset = (releaseData.assets || []).find(
      (a) => a.name === 'yt-dlp' && typeof a.browser_download_url === 'string'
    );

    if (latestTag && latestTag === prevVersion) {
      const updatedMs = currentMeta.lastUpdatedMs || now;
      const updatedIso = currentMeta.lastUpdatedAt || nowIso;
      await saveMeta({
        ...currentMeta,
        version: prevVersion,
        lastCheckMs: now,
        lastUpdatedMs: updatedMs,
        lastUpdatedAt: updatedIso,
        lastUpdateStatus: 'up-to-date',
        lastError: undefined,
      });
      return {
        ok: true,
        updated: false,
        previousVersion: prevVersion,
        currentVersion: prevVersion,
        lastUpdatedAt: updatedIso,
        lastUpdatedMs: updatedMs,
        message: `yt-dlp ${prevVersion} is already up to date.`,
      };
    }

    if (!asset?.browser_download_url || !asset.browser_download_url.startsWith('https://')) {
      throw new Error('Could not locate official yt-dlp release asset on GitHub.');
    }

    const dlResp = await fetch(asset.browser_download_url, {
      headers: { 'User-Agent': 'Skytunes/1.6.11' },
      signal: AbortSignal.timeout(45_000),
    });
    if (!dlResp.ok) {
      throw new Error(`Failed downloading yt-dlp asset (HTTP ${dlResp.status})`);
    }
    const bytes = Buffer.from(await dlResp.arrayBuffer());
    if (bytes.byteLength < 500_000) {
      throw new Error('Downloaded yt-dlp binary was unexpectedly small.');
    }

    const tmpPath = `${managedPath}.tmp.${now}`;
    await fsp.writeFile(tmpPath, bytes, { mode: 0o755 });
    try {
      const verifiedVer = await readBinaryVersion(tmpPath);
      await fsp.rename(tmpPath, managedPath);
      await fsp.chmod(managedPath, 0o755).catch(() => {});

      const didUpdate = verifiedVer !== prevVersion;
      await saveMeta({
        version: verifiedVer,
        lastUpdatedAt: nowIso,
        lastUpdatedMs: now,
        lastCheckMs: now,
        lastUpdateStatus: didUpdate ? 'updated' : 'up-to-date',
        lastError: undefined,
      });

      return {
        ok: true,
        updated: didUpdate,
        previousVersion: prevVersion,
        currentVersion: verifiedVer,
        lastUpdatedAt: nowIso,
        lastUpdatedMs: now,
        message: didUpdate
          ? `Updated yt-dlp from ${prevVersion} to ${verifiedVer}.`
          : `yt-dlp ${verifiedVer} is already up to date.`,
      };
    } catch (verifyErr) {
      await fsp.rm(tmpPath, { force: true }).catch(() => {});
      throw verifyErr;
    }
  } catch (err: unknown) {
    const reason = err instanceof Error ? err.message : 'Unable to reach GitHub releases.';
    await saveMeta({
      ...currentMeta,
      lastCheckMs: now,
      lastUpdateStatus: isSilentAuto ? 'auto-failed' : 'failed',
      lastError: reason,
    });
    return {
      ok: false,
      updated: false,
      previousVersion: prevVersion,
      currentVersion: prevVersion,
      lastUpdatedAt: currentMeta.lastUpdatedAt,
      lastUpdatedMs: currentMeta.lastUpdatedMs,
      message: `Update failed (kept yt-dlp ${prevVersion}).`,
      error: reason,
    };
  }
}

/**
 * Probes an audio file using ffprobe to verify playable duration > 0 seconds.
 */
export async function probeAudioDurationSec(filePath: string): Promise<number | null> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        filePath,
      ],
      { timeout: 10_000, maxBuffer: 64 * 1024 }
    );
    const val = Number.parseFloat(stdout.trim());
    if (Number.isFinite(val) && val > 0) {
      return val;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Verifies an audio file exists, is non-empty, passes audio header checks, AND has ffprobe duration > 0.
 */
export async function verifyPlayableAudioFileOnDisk(
  filePath: string,
  expectedFormat?: YtDlpFormat
): Promise<{ ok: boolean; durationSec: number; detectedFormat?: YtDlpFormat; reason?: string }> {
  const headerCheck = await verifyAudioFileOnDisk(filePath, expectedFormat);
  if (!headerCheck.ok) {
    return { ok: false, durationSec: 0, reason: headerCheck.reason };
  }
  const dur = await probeAudioDurationSec(filePath);
  if (dur === null || dur <= 0) {
    return {
      ok: false,
      durationSec: 0,
      reason: 'Converted audio file failed playback verification (duration is 0s or unreadable).',
    };
  }
  return {
    ok: true,
    durationSec: dur,
    detectedFormat: headerCheck.detectedFormat || expectedFormat,
  };
}

async function writeTempCookieFileIfNetscape(
  cookiesRaw: string | undefined,
  dir: string
): Promise<string | null> {
  if (!cookiesRaw || !cookiesRaw.trim()) return null;
  if (!cookiesRaw.includes('\t') && !cookiesRaw.includes('# Netscape')) return null;
  const p = path.join(dir, `cookies_${Date.now()}.txt`);
  await fsp.writeFile(p, cookiesRaw, { encoding: 'utf8', mode: 0o600 });
  return p;
}

/**
 * Inspects a single YouTube video or playlist URL using yt-dlp (--flat-playlist --dump-single-json)
 * while preserving exact playlist order.
 */
export async function inspectUrlWithYtDlp(
  url: string,
  cookies?: string
): Promise<YtDlpInspectResult> {
  const ready = await ensureYtDlpInitialized();
  if (!ready) {
    throw new Error(initError || 'yt-dlp engine failed to initialize');
  }
  const binPath = resolveManagedBinaryPath();
  const ver = loadMetaSync().version;
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'skytunes-inspect-'));
  let cookieFile: string | null = null;

  try {
    const args: string[] = [
      binPath,
      '--js-runtimes',
      'node',
      '--dump-single-json',
      '--flat-playlist',
      '--no-warnings',
      '--skip-download',
      '--playlist-end',
      String(MAX_PLAYLIST_ENTRIES),
      '--socket-timeout',
      '15',
    ];
    if (cookies && cookies.trim()) {
      cookieFile = await writeTempCookieFileIfNetscape(cookies, tmpDir);
      if (cookieFile) {
        args.push('--cookies', cookieFile);
      } else {
        args.push('--add-header', `Cookie:${cookies.trim()}`);
      }
    }
    args.push('--', url);

    const { stdout } = await execFileAsync('python3', args, {
      timeout: 35_000,
      maxBuffer: 12 * 1024 * 1024,
    });
    const jsonStart = stdout.indexOf('{');
    if (jsonStart < 0) {
      throw new Error('yt-dlp returned empty metadata.');
    }
    const raw = JSON.parse(stdout.slice(jsonStart)) as {
      title?: string;
      id?: string;
      webpage_url?: string;
      duration?: number;
      entries?: Array<{
        id?: string;
        title?: string;
        url?: string;
        webpage_url?: string;
        duration?: number;
      } | null>;
    };

    const rawEntries = Array.isArray(raw.entries) ? raw.entries : null;
    const isPlaylist = Boolean(rawEntries && rawEntries.length > 0);
    const entries: YtDlpTrackItem[] = [];

    if (rawEntries && rawEntries.length > 0) {
      for (const e of rawEntries) {
        if (!e) continue;
        const id = (e.id || '').trim();
        let entryUrl = (e.webpage_url || e.url || '').trim();
        if (!entryUrl && id) {
          entryUrl = `https://www.youtube.com/watch?v=${id}`;
        } else if (entryUrl && !entryUrl.startsWith('http') && id) {
          entryUrl = `https://www.youtube.com/watch?v=${id}`;
        }
        if (!entryUrl) continue;
        const rawTitle = (e.title || '').trim();
        const title =
          !rawTitle || rawTitle === '[Deleted video]' || rawTitle === '[Private video]'
            ? `Track ${entries.length + 1}`
            : rawTitle;
        entries.push({
          index: entries.length + 1,
          title,
          url: entryUrl,
          durationSec: typeof e.duration === 'number' && e.duration > 0 ? e.duration : undefined,
          status: 'queued',
          percent: 0,
          speed: '0 B/s',
          eta: '--:--',
        });
        if (entries.length >= MAX_PLAYLIST_ENTRIES) break;
      }
    } else {
      const webpage =
        (raw.webpage_url || '').trim() ||
        (raw.id ? `https://www.youtube.com/watch?v=${raw.id}` : url);
      entries.push({
        index: 1,
        title: (raw.title || 'Extracted Track').trim(),
        url: webpage,
        durationSec: typeof raw.duration === 'number' && raw.duration > 0 ? raw.duration : undefined,
        status: 'queued',
        percent: 0,
        speed: '0 B/s',
        eta: '--:--',
      });
    }

    if (entries.length === 0) {
      throw new Error('No playable tracks found at that URL.');
    }

    return {
      title: (raw.title || (isPlaylist ? 'YouTube Playlist' : entries[0].title)).trim(),
      isPlaylist,
      entries,
      engine: 'yt-dlp',
      ytdlpVersion: ver,
    };
  } catch (err: unknown) {
    const rawMsg =
      (err as { stderr?: string })?.stderr ||
      (err instanceof Error ? err.message : String(err));
    throw new Error(humanizeYtDlpError(rawMsg));
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

function supportsEmbeddedThumbnail(fmt: YtDlpFormat): boolean {
  return fmt === 'mp3' || fmt === 'm4a' || fmt === 'opus' || fmt === 'flac';
}

async function findConvertedAudioFile(
  dir: string,
  expectedFormat: YtDlpFormat
): Promise<string | null> {
  const entries = await fsp.readdir(dir).catch(() => [] as string[]);
  const audioCandidates: string[] = [];
  for (const name of entries) {
    const full = path.join(dir, name);
    const stat = await fsp.stat(full).catch(() => null);
    if (!stat || !stat.isFile() || stat.size < 1024) continue;
    const lower = name.toLowerCase();
    if (
      lower.endsWith('.jpg') ||
      lower.endsWith('.jpeg') ||
      lower.endsWith('.png') ||
      lower.endsWith('.webp') ||
      lower.endsWith('.part') ||
      lower.endsWith('.ytdl') ||
      lower.endsWith('.json') ||
      lower.endsWith('.txt')
    ) {
      continue;
    }
    if (lower.endsWith(`.${expectedFormat}`)) {
      return full;
    }
    if (/\.(mp3|m4a|opus|ogg|flac|wav|webm|aac)$/.test(lower)) {
      audioCandidates.push(full);
    }
  }
  return audioCandidates[0] || null;
}

/**
 * Converts a single track via managed yt-dlp + FFmpeg with real progress streaming,
 * low CPU priority (nice), optional metadata/thumbnail embedding, and ffprobe verification.
 */
export async function convertTrackWithYtDlp(
  opts: YtDlpConvertTrackOptions
): Promise<YtDlpConvertTrackResult> {
  const ready = await ensureYtDlpInitialized();
  if (!ready) {
    throw new Error(initError || 'yt-dlp engine failed to initialize');
  }

  const binPath = resolveManagedBinaryPath();
  const ytdlpVersion = loadMetaSync().version;
  const trackDir = path.join(opts.workDir, `ytdlp_${String(opts.trackIndex).padStart(3, '0')}`);

  const thumbAttempts =
    opts.embedMetadata && supportsEmbeddedThumbnail(opts.format) ? [true, false] : [false];
  let lastError: Error | null = null;

  for (let attempt = 0; attempt < thumbAttempts.length; attempt += 1) {
    const tryThumb = thumbAttempts[attempt];
    await fsp.rm(trackDir, { recursive: true, force: true }).catch(() => {});
    await fsp.mkdir(trackDir, { recursive: true });
    let cookieFile: string | null = null;

    try {
      const outTemplate = path.join(
        trackDir,
        `${String(opts.trackIndex).padStart(3, '0')}_audio.%(ext)s`
      );
      const args: string[] = [
        binPath,
        '--js-runtimes',
        'node',
        '--no-playlist',
        '--newline',
        '--no-warnings',
        '--no-part',
        '--retries',
        '2',
        '--fragment-retries',
        '2',
        '--socket-timeout',
        '20',
        '-x',
        '--audio-format',
        opts.format,
        '--audio-quality',
        opts.format === 'flac' || opts.format === 'wav' ? '0' : `${opts.bitrate}K`,
      ];

      if (opts.embedMetadata) {
        args.push('--embed-metadata');
        if (tryThumb) {
          args.push('--embed-thumbnail', '--convert-thumbnails', 'jpg');
        }
      }
      if (opts.normalizeAudio) {
        args.push('--postprocessor-args', 'ExtractAudio:-af loudnorm=I=-14:TP=-1.5:LRA=11');
      }
      if (opts.cookies && opts.cookies.trim()) {
        cookieFile = await writeTempCookieFileIfNetscape(opts.cookies, trackDir);
        if (cookieFile) {
          args.push('--cookies', cookieFile);
        } else {
          args.push('--add-header', `Cookie:${opts.cookies.trim()}`);
        }
      }

      args.push('-o', outTemplate, '--', opts.url);

      // Run at lower scheduling priority (nice -n 10) so audio playback always stays smooth
      const useNice = fs.existsSync('/usr/bin/nice');
      const spawnCmd = useNice ? '/usr/bin/nice' : 'python3';
      const spawnArgs = useNice ? ['-n', '10', 'python3', ...args] : args;

      await new Promise<void>((resolve, reject) => {
        const child = spawn(spawnCmd, spawnArgs, {
          shell: false,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        opts.onChildProcess?.(child);

        let stderrBuf = '';
        let stdoutRemainder = '';

        const handleLine = (line: string) => {
          if (opts.isCancelled()) return;
          const parsed = parseYtDlpProgressLine(line);
          if (parsed) {
            opts.onProgress?.({
              percent: parsed.percent,
              speed: parsed.speed,
              eta: parsed.eta,
              stage: parsed.stage === 'converting' ? 'converting' : 'downloading',
              rawLine: line,
            });
          } else if (/\[(ExtractAudio|Metadata|EmbedThumbnail|ffmpeg)\]/i.test(line)) {
            opts.onProgress?.({
              stage: 'converting',
              rawLine: line,
            });
          }
        };

        child.stdout?.on('data', (chunk: Buffer) => {
          stdoutRemainder += chunk.toString('utf8');
          const parts = stdoutRemainder.split(/\r?\n/);
          stdoutRemainder = parts.pop() || '';
          for (const line of parts) handleLine(line);
        });

        child.stderr?.on('data', (chunk: Buffer) => {
          const text = chunk.toString('utf8');
          stderrBuf += text;
          if (stderrBuf.length > 16_384) {
            stderrBuf = stderrBuf.slice(-16_384);
          }
        });

        child.on('error', (err) => reject(err));
        child.on('close', (code) => {
          if (stdoutRemainder.trim()) handleLine(stdoutRemainder);
          if (opts.isCancelled()) {
            reject(new Error('Cancelled or paused by user'));
            return;
          }
          if (code === 0) {
            resolve();
          } else {
            reject(new Error(stderrBuf.trim() || `yt-dlp exited with code ${code}`));
          }
        });
      });

      const foundFile = await findConvertedAudioFile(trackDir, opts.format);
      if (!foundFile) {
        throw new Error('yt-dlp completed without producing an audio file.');
      }

      const verified = await verifyPlayableAudioFileOnDisk(foundFile, opts.format);
      if (!verified.ok) {
        await fsp.rm(foundFile, { force: true }).catch(() => {});
        throw new Error(verified.reason || 'Audio file failed playable verification.');
      }

      const extMatch = path.extname(foundFile).replace(/^\./, '').toLowerCase() as YtDlpFormat;
      const actualFormat = verified.detectedFormat || extMatch || opts.format;
      const finalDest = path.join(
        opts.workDir,
        `${String(opts.trackIndex).padStart(3, '0')}_ytdlp.${actualFormat}`
      );
      await fsp.rename(foundFile, finalDest);
      await fsp.rm(trackDir, { recursive: true, force: true }).catch(() => {});

      return {
        filePath: finalDest,
        actualFormat,
        ytdlpVersion,
        durationSec: verified.durationSec,
      };
    } catch (err: unknown) {
      if (cookieFile) {
        await fsp.rm(cookieFile, { force: true }).catch(() => {});
      }
      if (opts.isCancelled()) {
        throw err;
      }
      const rawMsg = err instanceof Error ? err.message : String(err);
      lastError = new Error(humanizeYtDlpError(rawMsg));
      const lower = rawMsg.toLowerCase();
      if (
        attempt + 1 < thumbAttempts.length &&
        (lower.includes('thumbnail') ||
          lower.includes('mutagen') ||
          lower.includes('atomicparsley') ||
          lower.includes('postprocess'))
      ) {
        console.warn(
          `[Skytunes][yt-dlp] Thumbnail embed failed for track #${opts.trackIndex}; retrying without thumbnail`
        );
        continue;
      }
      break;
    }
  }

  await fsp.rm(trackDir, { recursive: true, force: true }).catch(() => {});
  throw lastError || new Error('yt-dlp could not convert this track.');
}
