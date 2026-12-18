import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ConverterServerConfigStatus, YtDlpBitrate, YtDlpFormat } from '../types/skytunes.ts';
import {
  MIN_VERIFIED_AUDIO_BYTES,
  SERVER_HTTP_CONNECT_TIMEOUT_MS,
  SERVER_STALL_TIMEOUT_MS,
  SERVER_START_TIMEOUT_MS,
  validateConverterServerEndpointUrl,
  verifyRealAudioBuffer,
} from '../utils/youtubeEngine.ts';
import { sanitizeAudioFilename } from '../utils/ytdlpParser.ts';

export interface StoredConverterServerConfig {
  serverUrl: string;
  authToken: string;
  updatedAt: number;
}

export const SERVER_OVERALL_TIMEOUT_MS = 45_000;

function getDefaultSecretsDir(): string {
  const base = process.env.SKYTUNES_DATA_DIR || path.join(os.homedir(), '.skytunes');
  return path.join(base, 'engine-secrets');
}

async function getOrCreateServerConfigKey(secretsDir: string): Promise<Buffer> {
  await fsp.mkdir(secretsDir, { recursive: true, mode: 0o700 });
  const keyPath = path.join(secretsDir, 'converter-server.key');
  try {
    const existing = await fsp.readFile(keyPath);
    if (existing.length === 32) {
      return existing;
    }
  } catch {
    // create new 256-bit key
  }
  const key = crypto.randomBytes(32);
  await fsp.writeFile(keyPath, key, { mode: 0o600 });
  return key;
}

export function sanitizeAuthHeaderToken(raw: string | undefined): string {
  return (raw || '').replace(/[\r\n]/g, '').trim();
}

export function maskAuthToken(token: string): string {
  const clean = sanitizeAuthHeaderToken(token);
  if (!clean) return '';
  if (clean.length <= 4) return '••••';
  return `••••${clean.slice(-4)}`;
}

export function verifyIncomingConverterAuthToken(
  authHeader: string | undefined,
  customTokenHeader: string | undefined,
  expectedToken: string | undefined
): boolean {
  const expected = sanitizeAuthHeaderToken(expectedToken);
  if (!expected) return true;

  let provided = '';
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    provided = sanitizeAuthHeaderToken(authHeader.slice(7));
  } else if (customTokenHeader) {
    provided = sanitizeAuthHeaderToken(customTokenHeader);
  }
  if (!provided) return false;

  const expectedDigest = crypto.createHash('sha256').update(expected, 'utf8').digest();
  const providedDigest = crypto.createHash('sha256').update(provided, 'utf8').digest();
  return crypto.timingSafeEqual(expectedDigest, providedDigest);
}

export async function clearEncryptedServerConfig(
  secretsDir = getDefaultSecretsDir()
): Promise<void> {
  const encPath = path.join(secretsDir, 'converter-server.enc');
  await fsp.rm(encPath, { force: true }).catch(() => {});
}

export async function loadEncryptedServerConfig(
  secretsDir = getDefaultSecretsDir()
): Promise<StoredConverterServerConfig | null> {
  try {
    const keyPath = path.join(secretsDir, 'converter-server.key');
    const encPath = path.join(secretsDir, 'converter-server.enc');
    const [key, rawPayload] = await Promise.all([
      fsp.readFile(keyPath),
      fsp.readFile(encPath, 'utf8'),
    ]);
    if (key.length !== 32) return null;
    const parsed = JSON.parse(rawPayload) as {
      iv?: string;
      tag?: string;
      data?: string;
      updatedAt?: number;
    };
    if (!parsed.iv || !parsed.tag || !parsed.data) return null;
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(parsed.iv, 'base64')
    );
    decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(parsed.data, 'base64')),
      decipher.final(),
    ]);
    const cfg = JSON.parse(decrypted.toString('utf8')) as Partial<StoredConverterServerConfig>;
    const url = (cfg.serverUrl || '').trim().replace(/\/+$/, '');
    if (!url) return null;
    return {
      serverUrl: url,
      authToken: sanitizeAuthHeaderToken(cfg.authToken),
      updatedAt: Number(cfg.updatedAt || parsed.updatedAt || Date.now()),
    };
  } catch {
    return null;
  }
}

export async function saveEncryptedServerConfig(
  input: { serverUrl: string; authToken?: string; keepExistingToken?: boolean },
  secretsDir = getDefaultSecretsDir(),
  opts?: { allowPrivateNetwork?: boolean }
): Promise<{ ok: boolean; status: ConverterServerConfigStatus; error?: string }> {
  const rawUrl = (input.serverUrl || '').trim().replace(/\/+$/, '');
  if (!rawUrl) {
    await clearEncryptedServerConfig(secretsDir);
    return {
      ok: true,
      status: {
        configured: false,
        serverUrl: '',
        hasAuthToken: false,
        maskedToken: '',
      },
    };
  }

  const check = validateConverterServerEndpointUrl(rawUrl, {
    allowPrivateNetwork: opts?.allowPrivateNetwork ?? false,
  });
  if (!check.valid || !check.normalizedUrl) {
    return {
      ok: false,
      status: await getMaskedServerConfigStatus(secretsDir),
      error: check.reason || 'Invalid server converter URL.',
    };
  }

  let effToken = sanitizeAuthHeaderToken(input.authToken);
  if (input.keepExistingToken && !effToken) {
    const existing = await loadEncryptedServerConfig(secretsDir);
    if (existing?.authToken) {
      effToken = existing.authToken;
    }
  }

  const now = Date.now();
  const payloadObj: StoredConverterServerConfig = {
    serverUrl: check.normalizedUrl,
    authToken: effToken,
    updatedAt: now,
  };

  const key = await getOrCreateServerConfigKey(secretsDir);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(payloadObj), 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  const envelope = JSON.stringify({
    v: 1,
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64'),
    updatedAt: now,
  });

  await fsp.writeFile(path.join(secretsDir, 'converter-server.enc'), envelope, {
    mode: 0o600,
  });

  return {
    ok: true,
    status: {
      configured: true,
      serverUrl: payloadObj.serverUrl,
      hasAuthToken: Boolean(effToken),
      maskedToken: maskAuthToken(effToken),
      updatedAt: now,
    },
  };
}

export async function getMaskedServerConfigStatus(
  secretsDir = getDefaultSecretsDir()
): Promise<ConverterServerConfigStatus> {
  const cfg = await loadEncryptedServerConfig(secretsDir);
  if (!cfg || !cfg.serverUrl) {
    return {
      configured: false,
      serverUrl: '',
      hasAuthToken: false,
      maskedToken: '',
    };
  }
  return {
    configured: true,
    serverUrl: cfg.serverUrl,
    hasAuthToken: Boolean(cfg.authToken),
    maskedToken: maskAuthToken(cfg.authToken),
    updatedAt: cfg.updatedAt,
  };
}

function buildAuthHeaders(authToken: string): Record<string, string> {
  const clean = sanitizeAuthHeaderToken(authToken);
  if (!clean) return {};
  return {
    Authorization: `Bearer ${clean}`,
    'X-Auth-Token': clean,
  };
}

export async function verifyAudioFileOnDisk(
  filePath: string,
  expectedFormat?: YtDlpFormat
): Promise<{ ok: boolean; byteSize: number; detectedFormat?: YtDlpFormat; reason?: string }> {
  let stat: fs.Stats;
  try {
    stat = await fsp.stat(filePath);
  } catch {
    return { ok: false, byteSize: 0, reason: 'Downloaded audio file missing on disk' };
  }
  if (!stat.isFile() || stat.size < MIN_VERIFIED_AUDIO_BYTES) {
    return {
      ok: false,
      byteSize: stat.size,
      reason: `Audio file too small (${stat.size} bytes < ${MIN_VERIFIED_AUDIO_BYTES} byte minimum)`,
    };
  }

  const readLen = Math.min(stat.size, MIN_VERIFIED_AUDIO_BYTES);
  const fh = await fsp.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(readLen);
    await fh.read(buf, 0, readLen, 0);
    const check = verifyRealAudioBuffer(new Uint8Array(buf), expectedFormat);
    return {
      ok: check.ok,
      byteSize: stat.size,
      detectedFormat: check.detectedFormat,
      reason: check.reason,
    };
  } finally {
    await fh.close();
  }
}

export async function testConverterServerConnection(
  config: { serverUrl: string; authToken?: string },
  opts?: { allowPrivateNetwork?: boolean }
): Promise<{ ok: boolean; reachable: boolean; latencyMs: number; message: string }> {
  const check = validateConverterServerEndpointUrl(config.serverUrl, {
    allowPrivateNetwork: opts?.allowPrivateNetwork ?? false,
  });
  if (!check.valid || !check.normalizedUrl) {
    return {
      ok: false,
      reachable: false,
      latencyMs: 0,
      message: check.reason || 'Invalid server converter URL.',
    };
  }

  const base = check.normalizedUrl;
  const authHdrs = buildAuthHeaders(config.authToken || '');
  const t0 = Date.now();
  const probeUrls = base.endsWith('/api/converter')
    ? [`${base}/version`, base]
    : [`${base}/api/converter/version`, base];

  for (const probeUrl of probeUrls) {
    try {
      const resp = await fetch(probeUrl, {
        method: 'GET',
        headers: {
          ...authHdrs,
          Accept: 'application/json, */*',
        },
        signal: AbortSignal.timeout(SERVER_HTTP_CONNECT_TIMEOUT_MS),
      });
      const latencyMs = Date.now() - t0;
      if (resp.status === 401 || resp.status === 403) {
        await resp.body?.cancel().catch(() => {});
        return {
          ok: false,
          reachable: false,
          latencyMs,
          message: `Server rejected request (HTTP ${resp.status}). Check auth token.`,
        };
      }
      if (resp.ok) {
        const ct = (resp.headers.get('content-type') || '').toLowerCase();
        const text = await resp.text();
        if (ct.includes('application/json') && text.trim().startsWith('{')) {
          return {
            ok: true,
            reachable: true,
            latencyMs,
            message: `Connected to converter server (${latencyMs} ms).`,
          };
        }
        // Non-JSON root endpoint can still be a valid custom converter endpoint
        if (probeUrl === base) {
          return {
            ok: true,
            reachable: true,
            latencyMs,
            message: `Server endpoint reachable (${latencyMs} ms).`,
          };
        }
      } else {
        await resp.body?.cancel().catch(() => {});
      }
    } catch (err: unknown) {
      if (probeUrl === probeUrls[probeUrls.length - 1]) {
        const msg = err instanceof Error ? err.message : 'Connection failed';
        return {
          ok: false,
          reachable: false,
          latencyMs: Date.now() - t0,
          message: `Cannot reach server (${msg}). Will fall back to phone engine.`,
        };
      }
    }
  }

  return {
    ok: false,
    reachable: false,
    latencyMs: Date.now() - t0,
    message: 'Server did not respond cleanly. Will fall back to phone engine.',
  };
}

function classifyServerHttpFailure(status: number, bodySnippet: string): string {
  const lower = bodySnippet.toLowerCase();
  if (
    lower.includes('confirm you') ||
    lower.includes('not a bot') ||
    lower.includes('captcha') ||
    lower.includes('sign in')
  ) {
    return `Server hit YouTube bot check (HTTP ${status})`;
  }
  if (status === 401 || status === 403) {
    return `Server returned HTTP ${status} (unauthorized or blocked)`;
  }
  if (status >= 500) {
    return `Server error HTTP ${status}`;
  }
  return `Server rejected request (HTTP ${status})`;
}

async function downloadStreamWithStallWatchdog(
  downloadUrl: string,
  destPath: string,
  headers: Record<string, string>,
  isCancelled: () => boolean,
  onProgress?: (percent: number, speed: string) => void
): Promise<{ ok: boolean; error?: string }> {
  const controller = new AbortController();
  let stallTimer: NodeJS.Timeout | undefined;
  const resetStall = (ms: number, reason: string) => {
    if (stallTimer) clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      controller.abort(new Error(reason));
    }, ms);
  };

  resetStall(SERVER_START_TIMEOUT_MS, `Server did not start audio transfer within ${SERVER_START_TIMEOUT_MS}ms`);

  let fh: fsp.FileHandle | null = null;
  try {
    const resp = await fetch(downloadUrl, {
      method: 'GET',
      headers,
      redirect: 'follow',
      signal: controller.signal,
    });

    if (!resp.ok) {
      const snippet = await resp.text().catch(() => '');
      return { ok: false, error: classifyServerHttpFailure(resp.status, snippet.slice(0, 240)) };
    }

    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('text/html') || ct.includes('application/json') || ct.includes('text/plain')) {
      const snippet = await resp.text().catch(() => '');
      return {
        ok: false,
        error: `Server returned ${ct.split(';')[0]} instead of audio: ${snippet.slice(0, 120)}`,
      };
    }

    if (!resp.body) {
      return { ok: false, error: 'Server returned empty download body' };
    }

    const totalBytes = Number(resp.headers.get('content-length') || 0);
    await fsp.mkdir(path.dirname(destPath), { recursive: true });
    fh = await fsp.open(destPath, 'w');

    const reader = resp.body.getReader();
    let received = 0;
    const t0 = Date.now();
    let lastEmit = 0;

    while (true) {
      if (isCancelled()) {
        controller.abort(new Error('Cancelled by user'));
        return { ok: false, error: 'Cancelled by user' };
      }
      resetStall(SERVER_STALL_TIMEOUT_MS, `Server download stalled for >${SERVER_STALL_TIMEOUT_MS}ms`);
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        await fh.write(value);
        received += value.byteLength;
        const now = Date.now();
        if (now - lastEmit >= 200) {
          lastEmit = now;
          const elapsedSec = Math.max(0.05, (now - t0) / 1000);
          const bps = received / elapsedSec;
          const speed =
            bps >= 1024 * 1024
              ? `${(bps / (1024 * 1024)).toFixed(2)}MiB/s`
              : `${(bps / 1024).toFixed(1)}KiB/s`;
          const pct =
            totalBytes > 0
              ? Math.min(98, Math.round((received / totalBytes) * 100))
              : Math.min(90, 25 + Math.round(received / 65536));
          onProgress?.(pct, speed);
        }
      }
    }

    return { ok: received > 0, error: received > 0 ? undefined : 'Server sent 0 audio bytes' };
  } catch (err: unknown) {
    const msg =
      controller.signal.reason instanceof Error
        ? controller.signal.reason.message
        : err instanceof Error
          ? err.message
          : 'Server download failed';
    return { ok: false, error: msg };
  } finally {
    if (stallTimer) clearTimeout(stallTimer);
    if (fh) await fh.close().catch(() => {});
  }
}

export async function tryConvertViaConfiguredServer(opts: {
  url: string;
  title: string;
  format: YtDlpFormat;
  bitrate: YtDlpBitrate;
  destPath: string;
  config: StoredConverterServerConfig;
  cookies?: string;
  isCancelled: () => boolean;
  allowPrivateNetwork?: boolean;
  onProgress?: (percent: number, speed: string) => void;
}): Promise<{
  ok: boolean;
  fileName?: string;
  actualFormat?: YtDlpFormat;
  byteSize?: number;
  error?: string;
}> {
  const urlCheck = validateConverterServerEndpointUrl(opts.config.serverUrl, {
    allowPrivateNetwork: opts.allowPrivateNetwork ?? false,
  });
  if (!urlCheck.valid || !urlCheck.normalizedUrl) {
    return { ok: false, error: urlCheck.reason || 'Invalid server endpoint URL' };
  }

  const base = urlCheck.normalizedUrl;
  const authHdrs = buildAuthHeaders(opts.config.authToken);
  const startMs = Date.now();
  const baseApiRoot = base.endsWith('/api/converter') ? base : `${base}/api/converter`;

  // Stage 1: Try SkyTunes converter API (/api/converter/jobs)
  let triedJobsEndpoint = false;
  try {
    triedJobsEndpoint = true;
    const submitResp = await fetch(`${baseApiRoot}/jobs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHdrs,
      },
      body: JSON.stringify({
        url: opts.url,
        format: opts.format,
        bitrate: opts.bitrate,
        destination: 'direct-download',
        embedMetadata: true,
        normalizeAudio: false,
        cookies: opts.cookies || undefined,
      }),
      signal: AbortSignal.timeout(SERVER_START_TIMEOUT_MS),
    });

    if (submitResp.status === 404) {
      // Fall through to Mode B (direct Utunes-style POST endpoint)
      await submitResp.body?.cancel().catch(() => {});
    } else if (!submitResp.ok) {
      const errText = await submitResp.text().catch(() => '');
      return { ok: false, error: classifyServerHttpFailure(submitResp.status, errText.slice(0, 240)) };
    } else {
      const ct = (submitResp.headers.get('content-type') || '').toLowerCase();
      if (ct.startsWith('audio/') || ct.includes('octet-stream')) {
        // Rare: direct binary stream from POST
        const buf = Buffer.from(await submitResp.arrayBuffer());
        await fsp.mkdir(path.dirname(opts.destPath), { recursive: true });
        await fsp.writeFile(opts.destPath, buf);
        const verified = await verifyAudioFileOnDisk(opts.destPath, opts.format);
        if (!verified.ok) {
          await fsp.rm(opts.destPath, { force: true }).catch(() => {});
          return { ok: false, error: verified.reason || 'Corrupt server audio output' };
        }
        const fmt = verified.detectedFormat || opts.format;
        return {
          ok: true,
          byteSize: verified.byteSize,
          actualFormat: fmt,
          fileName: sanitizeAudioFilename(opts.title, fmt),
        };
      }

      const jobData = (await submitResp.json().catch(() => null)) as {
        jobId?: string;
        error?: string;
        items?: Array<{
          status?: string;
          percent?: number;
          speed?: string;
          downloadReadyUrl?: string;
          fileName?: string;
          actualFormat?: string;
          error?: string;
        }>;
      } | null;

      if (!jobData || !jobData.jobId) {
        return {
          ok: false,
          error: jobData?.error || 'Server converter did not return a job ID',
        };
      }

      let lastActivityMs = Date.now();
      let lastPct = -1;
      let readyDownloadUrl = '';
      let remoteFileName = '';
      let remoteFormat: YtDlpFormat = opts.format;

      while (true) {
        if (opts.isCancelled()) {
          await fetch(`${baseApiRoot}/jobs/${encodeURIComponent(jobData.jobId)}/cancel`, {
            method: 'POST',
            headers: authHdrs,
          }).catch(() => {});
          return { ok: false, error: 'Cancelled by user' };
        }
        if (Date.now() - startMs > SERVER_OVERALL_TIMEOUT_MS) {
          return { ok: false, error: `Server conversion exceeded ${Math.round(SERVER_OVERALL_TIMEOUT_MS / 1000)}s limit` };
        }
        if (Date.now() - lastActivityMs > SERVER_STALL_TIMEOUT_MS) {
          return { ok: false, error: `Server conversion stalled for >${Math.round(SERVER_STALL_TIMEOUT_MS / 1000)}s` };
        }

        await new Promise((r) => setTimeout(r, 350));

        const pollResp = await fetch(
          `${baseApiRoot}/jobs/${encodeURIComponent(jobData.jobId)}`,
          {
            method: 'GET',
            headers: authHdrs,
            signal: AbortSignal.timeout(SERVER_HTTP_CONNECT_TIMEOUT_MS),
          }
        );
        if (!pollResp.ok) {
          const snippet = await pollResp.text().catch(() => '');
          return { ok: false, error: classifyServerHttpFailure(pollResp.status, snippet.slice(0, 200)) };
        }
        const pollJson = (await pollResp.json()) as {
          status?: string;
          error?: string;
          overallPercent?: number;
          currentSpeed?: string;
          items?: Array<{
            status?: string;
            percent?: number;
            speed?: string;
            downloadReadyUrl?: string;
            fileName?: string;
            actualFormat?: string;
            error?: string;
          }>;
        };

        const firstItem = pollJson.items?.[0];
        const pct = Number(firstItem?.percent ?? pollJson.overallPercent ?? 0);
        if (pct > lastPct || (firstItem?.status && firstItem.status !== 'queued')) {
          lastPct = pct;
          lastActivityMs = Date.now();
          opts.onProgress?.(Math.min(75, Math.max(5, Math.round(pct * 0.75))), firstItem?.speed || pollJson.currentSpeed || 'Server');
        }

        if (firstItem?.status === 'error' || pollJson.status === 'error') {
          return {
            ok: false,
            error: firstItem?.error || pollJson.error || 'Server conversion failed',
          };
        }

        if (firstItem?.status === 'completed' || pollJson.status === 'completed') {
          if (firstItem?.downloadReadyUrl) {
            readyDownloadUrl = firstItem.downloadReadyUrl.startsWith('http')
              ? firstItem.downloadReadyUrl
              : new URL(firstItem.downloadReadyUrl, `${base}/`).toString();
            remoteFileName = firstItem.fileName || '';
            if (firstItem.actualFormat) {
              remoteFormat = firstItem.actualFormat as YtDlpFormat;
            }
            break;
          }
          return { ok: false, error: 'Server completed without a download URL' };
        }
      }

      const dlTargetCheck = validateConverterServerEndpointUrl(readyDownloadUrl, {
        allowPrivateNetwork: opts.allowPrivateNetwork ?? false,
      });
      if (!dlTargetCheck.valid || !dlTargetCheck.normalizedUrl) {
        return { ok: false, error: dlTargetCheck.reason || 'Invalid server download URL' };
      }

      const dlRes = await downloadStreamWithStallWatchdog(
        dlTargetCheck.normalizedUrl,
        opts.destPath,
        authHdrs,
        opts.isCancelled,
        (dlPct, speed) => opts.onProgress?.(75 + Math.round(dlPct * 0.25), speed)
      );
      if (!dlRes.ok) {
        await fsp.rm(opts.destPath, { force: true }).catch(() => {});
        return { ok: false, error: dlRes.error || 'Failed to download converted audio from server' };
      }

      const verified = await verifyAudioFileOnDisk(opts.destPath, remoteFormat);
      if (!verified.ok) {
        await fsp.rm(opts.destPath, { force: true }).catch(() => {});
        return { ok: false, error: verified.reason || 'Server file failed audio verification' };
      }
      const effFmt = verified.detectedFormat || remoteFormat;
      return {
        ok: true,
        byteSize: verified.byteSize,
        actualFormat: effFmt,
        fileName: remoteFileName || sanitizeAudioFilename(opts.title, effFmt),
      };
    }
  } catch (err: unknown) {
    if (!triedJobsEndpoint || !base.endsWith('/api/converter')) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Server converter request failed',
      };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Server converter unreachable',
    };
  }

  // Stage 2 (Mode B): Direct Utunes-style POST endpoint returning binary audio or { downloadUrl }
  try {
    const directResp = await fetch(base, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHdrs,
      },
      body: JSON.stringify({
        url: opts.url,
        format: opts.format,
        bitrate: opts.bitrate,
      }),
      signal: AbortSignal.timeout(SERVER_START_TIMEOUT_MS),
    });

    if (!directResp.ok) {
      const errText = await directResp.text().catch(() => '');
      return { ok: false, error: classifyServerHttpFailure(directResp.status, errText.slice(0, 240)) };
    }

    const ct = (directResp.headers.get('content-type') || '').toLowerCase();
    if (ct.startsWith('audio/') || ct.includes('octet-stream')) {
      if (!directResp.body) {
        return { ok: false, error: 'Server returned empty audio stream' };
      }
      await fsp.mkdir(path.dirname(opts.destPath), { recursive: true });
      const fh = await fsp.open(opts.destPath, 'w');
      try {
        const reader = directResp.body.getReader();
        while (true) {
          if (opts.isCancelled()) {
            return { ok: false, error: 'Cancelled by user' };
          }
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) await fh.write(value);
        }
      } finally {
        await fh.close().catch(() => {});
      }
      const verified = await verifyAudioFileOnDisk(opts.destPath, opts.format);
      if (!verified.ok) {
        await fsp.rm(opts.destPath, { force: true }).catch(() => {});
        return { ok: false, error: verified.reason || 'Server binary stream is not valid audio' };
      }
      const effFmt = verified.detectedFormat || opts.format;
      return {
        ok: true,
        byteSize: verified.byteSize,
        actualFormat: effFmt,
        fileName: sanitizeAudioFilename(opts.title, effFmt),
      };
    }

    if (ct.includes('application/json')) {
      const json = (await directResp.json().catch(() => null)) as {
        downloadUrl?: string;
        downloadURL?: string;
        fileName?: string;
        error?: string;
      } | null;
      const dlUrlRaw = json?.downloadUrl || json?.downloadURL || '';
      if (!dlUrlRaw) {
        return { ok: false, error: json?.error || 'Direct server response missing downloadUrl' };
      }
      const resolvedUrl = dlUrlRaw.startsWith('http') ? dlUrlRaw : new URL(dlUrlRaw, `${base}/`).toString();
      const dlCheck = validateConverterServerEndpointUrl(resolvedUrl, {
        allowPrivateNetwork: opts.allowPrivateNetwork ?? false,
      });
      if (!dlCheck.valid || !dlCheck.normalizedUrl) {
        return { ok: false, error: dlCheck.reason || 'Invalid direct download URL' };
      }
      const dlRes = await downloadStreamWithStallWatchdog(
        dlCheck.normalizedUrl,
        opts.destPath,
        authHdrs,
        opts.isCancelled,
        opts.onProgress
      );
      if (!dlRes.ok) {
        await fsp.rm(opts.destPath, { force: true }).catch(() => {});
        return { ok: false, error: dlRes.error || 'Failed to download from server' };
      }
      const verified = await verifyAudioFileOnDisk(opts.destPath, opts.format);
      if (!verified.ok) {
        await fsp.rm(opts.destPath, { force: true }).catch(() => {});
        return { ok: false, error: verified.reason || 'Server file failed audio verification' };
      }
      const effFmt = verified.detectedFormat || opts.format;
      return {
        ok: true,
        byteSize: verified.byteSize,
        actualFormat: effFmt,
        fileName: json?.fileName || sanitizeAudioFilename(opts.title, effFmt),
      };
    }

    return { ok: false, error: `Unsupported server response type (${ct || 'unknown'})` };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Direct server conversion failed',
    };
  }
}

export function isTrackAlreadyInExistingSet(
  title: string,
  expectedFormat: YtDlpFormat,
  existingNames: Set<string>
): string | null {
  if (!existingNames || existingNames.size === 0) return null;
  const candidateFmts: YtDlpFormat[] = [expectedFormat, 'mp3', 'm4a', 'opus', 'wav', 'flac'];
  for (const fmt of candidateFmts) {
    const fileName = sanitizeAudioFilename(title, fmt);
    if (existingNames.has(fileName.toLowerCase())) {
      return fileName;
    }
  }
  return null;
}
