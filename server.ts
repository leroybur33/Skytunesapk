import express from 'express';
import type { Request, Response } from 'express';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import dotenv from 'dotenv';

const execFileAsync = promisify(execFile);
import {
  cleanTrackMetadata,
  extractDriveConfirmDownloadUrl,
  extractDriveFileId,
  extractDriveFolderInfo,
  guessAudioMimeType,
  parsePublicDriveFolderHtml,
  type ParsedPublicDriveFile,
} from './src/utils/driveParser.ts';
import {
  sanitizeAudioFilename,
  validateMediaUrl,
} from './src/utils/ytdlpParser.ts';
import {
  buildLyricsSearchFallbacks,
  parseLrcLyrics,
  pickBestLrcLibMatch,
  splitEmbeddedArtistTitle,
  type LrcLibCandidate,
} from './src/utils/lyricsParser.ts';
import {
  createDriveApiKeyPoolFromEnv,
  isQuotaOrRateLimitResponse,
} from './src/server/apiKeyPool.ts';
import {
  checkFfmpegAvailable,
  downloadAudioStreamToFile,
  getEngineState,
  inspectMediaSource,
  pickTempInputExtension,
  resolveTrackPlayableSource,
  saveEncryptedCookies,
  transcodeWithFfmpeg,
  youtubeApiKeyPool,
} from './src/server/youtubeEngine.ts';
import {
  convertTrackWithYtDlp,
  ensureYtDlpInitialized,
  getYtDlpSnapshotFast,
  inspectUrlWithYtDlp,
  triggerLazyInitAndAutoUpdate,
  updateYtDlpNow,
  verifyPlayableAudioFileOnDisk,
} from './src/server/ytDlpEngine.ts';
import {
  buildArtworkImageUrl,
} from './src/utils/artworkEngine.ts';
import {
  getServerArtworkCacheStats,
  normalizeServerArtworkSize,
  readSizedArtworkBytes,
  resolveAndCacheArtwork,
} from './src/server/artworkService.ts';
import {
  clearEncryptedServerConfig,
  getMaskedServerConfigStatus,
  isTrackAlreadyInExistingSet,
  loadEncryptedServerConfig,
  saveEncryptedServerConfig,
  testConverterServerConnection,
  tryConvertViaConfiguredServer,
  verifyAudioFileOnDisk,
  verifyIncomingConverterAuthToken,
} from './src/server/converterEndpoint.ts';
import {
  SERVER_CONSECUTIVE_FAILURE_LIMIT,
  formatSongProgressStage,
} from './src/utils/youtubeEngine.ts';
import type {
  LyricsResult,
  YtDlpBitrate,
  YtDlpBatchJob,
  YtDlpFormat,
  YtDlpTrackItem,
} from './src/types/skytunes.ts';

dotenv.config();

const driveApiKeyPool = createDriveApiKeyPoolFromEnv();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

const DEMO_DIR = path.join(os.tmpdir(), 'skytunes-demo-audio');
const JOBS_ROOT = path.join(os.tmpdir(), 'skytunes-ytdlp-jobs');

interface DemoTrackSpec {
  id: string;
  title: string;
  artist: string;
  album: string;
  durationSec: number;
  fileName: string;
  freqExpr: string;
}

const DEMO_TRACK_SPECS: DemoTrackSpec[] = [
  {
    id: 'orbiter-horizon',
    title: 'Orbiter Horizon',
    artist: 'Vega Propulsion',
    album: 'Deep Space Relay I',
    durationSec: 28,
    fileName: 'Vega Propulsion - Orbiter Horizon.mp3',
    freqExpr:
      '0.22*sin(2*PI*110*t)+0.16*sin(2*PI*164.81*t)+0.14*sin(2*PI*220*t)+0.10*sin(2*PI*329.63*t)*(0.5+0.5*sin(2*PI*0.25*t))',
  },
  {
    id: 'ion-drift',
    title: 'Ion Drift Telemetry',
    artist: 'Kepler Synth Core',
    album: 'Deep Space Relay I',
    durationSec: 26,
    fileName: 'Kepler Synth Core - Ion Drift Telemetry.mp3',
    freqExpr:
      '0.20*sin(2*PI*98*t)+0.15*sin(2*PI*146.83*t)+0.14*sin(2*PI*246.94*t)*(0.6+0.4*cos(2*PI*0.35*t))+0.08*sin(2*PI*392*t)',
  },
  {
    id: 'nebula-resonance',
    title: 'Nebula Resonance',
    artist: 'Aetheris Array',
    album: 'Orbital Chamber',
    durationSec: 30,
    fileName: 'Aetheris Array - Nebula Resonance.mp3',
    freqExpr:
      '0.22*sin(2*PI*130.81*t)+0.16*sin(2*PI*196*t)+0.12*sin(2*PI*261.63*t)+0.10*sin(2*PI*392*t)*(0.5+0.5*sin(2*PI*0.2*t))',
  },
  {
    id: 'warp-harmonics',
    title: 'Warp Harmonics',
    artist: 'Solstice Hull',
    album: 'Hyperdrive Vault',
    durationSec: 24,
    fileName: 'Solstice Hull - Warp Harmonics.mp3',
    freqExpr:
      '0.22*sin(2*PI*146.83*t)+0.15*sin(2*PI*220*t)+0.14*sin(2*PI*293.66*t)+0.11*sin(2*PI*440*t)*(0.5+0.5*cos(2*PI*0.5*t))',
  },
];

async function ensureDemoAudioFile(spec: DemoTrackSpec): Promise<string> {
  await fsp.mkdir(DEMO_DIR, { recursive: true });
  const target = path.resolve(DEMO_DIR, `${spec.id}.mp3`);
  if (!target.startsWith(DEMO_DIR + path.sep)) {
    throw new Error('Invalid demo track path');
  }
  if (fs.existsSync(target)) {
    return target;
  }

  await new Promise<void>((resolve, reject) => {
    const args = [
      '-y',
      '-f',
      'lavfi',
      '-i',
      `aevalsrc=${spec.freqExpr}:s=44100:d=${spec.durationSec}`,
      '-af',
      `afade=t=in:st=0:d=1.5,afade=t=out:st=${spec.durationSec - 2}:d=2`,
      '-c:a',
      'libmp3lame',
      '-b:a',
      '192k',
      target,
    ];
    const proc = spawn('ffmpeg', args, { shell: false });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0 && fs.existsSync(target)) {
        resolve();
      } else {
        reject(new Error(`ffmpeg exited with code ${code}`));
      }
    });
  });

  return target;
}

interface ProbedAudioSpecs {
  codec?: string;
  bitrateKbps?: number;
  sampleRateHz?: number;
  channels?: number;
  replayGainDb?: number;
  replayGainPeak?: number;
}

const audioSpecsCache = new Map<string, { mtimeMs: number; specs: ProbedAudioSpecs }>();

async function probeAudioFileSpecs(filePath: string): Promise<ProbedAudioSpecs | null> {
  try {
    const stat = await fsp.stat(filePath);
    const cached = audioSpecsCache.get(filePath);
    if (cached && cached.mtimeMs === Math.floor(stat.mtimeMs)) {
      return cached.specs;
    }

    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'quiet',
        '-print_format',
        'json',
        '-show_streams',
        '-show_format',
        '-select_streams',
        'a:0',
        filePath,
      ],
      { timeout: 3000 }
    );
    const parsed = JSON.parse(stdout) as {
      streams?: Array<{
        codec_name?: string;
        sample_rate?: string;
        channels?: number;
        bit_rate?: string;
        tags?: Record<string, string>;
      }>;
      format?: {
        bit_rate?: string;
        tags?: Record<string, string>;
      };
    };

    const stream = parsed.streams?.[0];
    const fmt = parsed.format;
    if (!stream && !fmt) return null;

    const specs: ProbedAudioSpecs = {};
    if (stream?.codec_name) {
      specs.codec = stream.codec_name.toUpperCase();
    }
    const rawBitrate = Number(stream?.bit_rate || fmt?.bit_rate || 0);
    if (Number.isFinite(rawBitrate) && rawBitrate > 0) {
      specs.bitrateKbps = Math.round(rawBitrate / 1000);
    }
    const rawSr = Number(stream?.sample_rate || 0);
    if (Number.isFinite(rawSr) && rawSr > 0) {
      specs.sampleRateHz = rawSr;
    }
    if (Number.isFinite(stream?.channels) && (stream?.channels ?? 0) > 0) {
      specs.channels = stream!.channels;
    }

    const allTags: Record<string, string> = {
      ...(fmt?.tags || {}),
      ...(stream?.tags || {}),
    };
    for (const [k, v] of Object.entries(allTags)) {
      const lower = k.toLowerCase();
      if (lower === 'replaygain_track_gain') {
        const dbMatch = String(v).match(/-?\d+(?:\.\d+)?/);
        if (dbMatch) specs.replayGainDb = Number(dbMatch[0]);
      } else if (lower === 'replaygain_track_peak') {
        const pkMatch = String(v).match(/\d+(?:\.\d+)?/);
        if (pkMatch) specs.replayGainPeak = Number(pkMatch[0]);
      }
    }

    audioSpecsCache.set(filePath, { mtimeMs: Math.floor(stat.mtimeMs), specs });
    if (audioSpecsCache.size > 250) {
      const oldest = audioSpecsCache.keys().next().value;
      if (oldest) audioSpecsCache.delete(oldest);
    }
    return specs;
  } catch {
    return null;
  }
}

// Custom Skytunes YouTube & Media Conversion Engine imported from src/server/youtubeEngine.ts

interface InternalJobRecord {
  job: YtDlpBatchJob;
  workDir: string;
  process?: ChildProcess;
  clients: Set<Response>;
  filesByIndex: Map<number, { filePath: string; fileName: string; mimeType: string }>;
  cancelled: boolean;
  paused: boolean;
  existingFileNames: Set<string>;
  options: {
    embedMetadata: boolean;
    normalizeAudio: boolean;
    accessToken?: string;
    cookies?: string;
  };
}

const activeJobs = new Map<string, InternalJobRecord>();

function broadcastJobUpdate(record: InternalJobRecord): void {
  const payload = `data: ${JSON.stringify(record.job)}\n\n`;
  for (const res of record.clients) {
    try {
      res.write(payload);
    } catch {
      record.clients.delete(res);
    }
  }
}

function scheduleJobCleanup(jobId: string): void {
  setTimeout(async () => {
    const rec = activeJobs.get(jobId);
    if (!rec) return;
    activeJobs.delete(jobId);
    try {
      await fsp.rm(rec.workDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  }, 30 * 60 * 1000);
}

async function findOrCreateWritableDriveFolder(
  accessToken: string,
  folderName: string
): Promise<string | undefined> {
  const safeName = folderName.replace(/['\\]/g, '').trim() || 'Skytunes Downloads';
  try {
    const q = encodeURIComponent(
      `mimeType = 'application/vnd.google-apps.folder' and trashed = false and name = '${safeName}'`
    );
    const listRes = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&pageSize=5`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (listRes.ok) {
      const data = (await listRes.json()) as { files?: Array<{ id: string }> };
      if (data.files && data.files.length > 0) {
        // Note: Only folders created by this app are writable under drive.file, so we still allow create fallback if needed.
        return data.files[0].id;
      }
    }
  } catch {
    // ignore search failure and try creating
  }
  try {
    const createRes = await fetch('https://www.googleapis.com/drive/v3/files?fields=id,name', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: safeName,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    });
    if (createRes.ok) {
      const created = (await createRes.json()) as { id?: string };
      return created.id;
    }
  } catch {
    // ignore
  }
  return undefined;
}

async function performDriveMultipartUpload(
  fileBuffer: Buffer,
  fileName: string,
  mimeType: string,
  accessToken: string,
  parentFolderId?: string
): Promise<globalThis.Response> {
  const metadata: { name: string; parents?: string[] } = { name: fileName };
  if (parentFolderId && /^[a-zA-Z0-9_-]{5,128}$/.test(parentFolderId)) {
    metadata.parents = [parentFolderId];
  }

  const boundary = `skytunes_boundary_${randomUUID().replace(/-/g, '')}`;
  const metaPart = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(
      metadata
    )}\r\n`
  );
  const mediaHeader = Buffer.from(
    `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`
  );
  const closing = Buffer.from(`\r\n--${boundary}--`);
  const body = Buffer.concat([metaPart, mediaHeader, fileBuffer, closing]);

  return fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    }
  );
}

async function uploadFileToGoogleDrive(
  filePath: string,
  fileName: string,
  mimeType: string,
  accessToken: string,
  targetFolderId?: string,
  targetFolderName?: string
): Promise<{ id: string; name: string; webViewLink: string }> {
  const fileBuffer = await fsp.readFile(filePath);
  let uploadRes = await performDriveMultipartUpload(
    fileBuffer,
    fileName,
    mimeType,
    accessToken,
    targetFolderId
  );

  // Under drive.file scope, folders created outside Skytunes (and not chosen via Google Picker) return 403/404.
  // Automatically fall back to creating/using a Skytunes-owned folder or My Drive root so upload never fails.
  if (!uploadRes.ok && targetFolderId && (uploadRes.status === 403 || uploadRes.status === 404)) {
    const fallbackFolderId = await findOrCreateWritableDriveFolder(
      accessToken,
      targetFolderName || 'Skytunes Downloads'
    );
    if (fallbackFolderId && fallbackFolderId !== targetFolderId) {
      uploadRes = await performDriveMultipartUpload(
        fileBuffer,
        fileName,
        mimeType,
        accessToken,
        fallbackFolderId
      );
    }
    if (!uploadRes.ok && (uploadRes.status === 403 || uploadRes.status === 404)) {
      uploadRes = await performDriveMultipartUpload(
        fileBuffer,
        fileName,
        mimeType,
        accessToken,
        undefined
      );
    }
  }

  if (!uploadRes.ok) {
    const errText = await uploadRes.text();
    throw new Error(`Drive upload failed (${uploadRes.status}): ${errText.slice(0, 200)}`);
  }

  const parsed = (await uploadRes.json()) as { id: string; name: string; webViewLink?: string };
  return {
    id: parsed.id,
    name: parsed.name || fileName,
    webViewLink: parsed.webViewLink || `https://drive.google.com/file/d/${parsed.id}/view`,
  };
}

function getValidatedFormats(format: unknown, bitrate: unknown): {
  fmt: YtDlpFormat;
  kbps: YtDlpBitrate;
} {
  const allowedFormats: YtDlpFormat[] = ['mp3', 'm4a', 'flac', 'opus', 'wav'];
  const allowedBitrates: YtDlpBitrate[] = ['320', '256', '192', '128'];
  const fmt = allowedFormats.includes(format as YtDlpFormat) ? (format as YtDlpFormat) : 'mp3';
  const kbps = allowedBitrates.includes(bitrate as YtDlpBitrate)
    ? (bitrate as YtDlpBitrate)
    : '320';
  return { fmt, kbps };
}

async function runConversionJob(
  record: InternalJobRecord,
  options: {
    embedMetadata: boolean;
    normalizeAudio: boolean;
    accessToken?: string;
    cookies?: string;
  },
  isResume = false
): Promise<void> {
  const { job, workDir } = record;
  await fsp.mkdir(workDir, { recursive: true });
  const allowPrivateServer = process.env.ALLOW_PRIVATE_CONVERTER_RELAY === 'true';
  const serverCfg = await loadEncryptedServerConfig();
  job.serverConfigured = Boolean(serverCfg?.serverUrl);

  try {
    if (!isResume) {
      job.status = 'resolving';
      job.currentIndex = 0;
      job.consecutiveServerFailures = 0;
      job.phoneOnlyRemainder = false;
      job.circuitBreakerNote = undefined;
      job.stageLabel = 'Resolving public media link with yt-dlp...';
      broadcastJobUpdate(record);

      if (job.items.length === 0) {
        let inspected: { title: string; isPlaylist: boolean; entries: YtDlpTrackItem[] } | null = null;
        try {
          inspected = await inspectUrlWithYtDlp(job.sourceUrl, options.cookies);
        } catch (ytInspectErr) {
          console.warn(
            `[Skytunes][converter] yt-dlp inspect failed (${ytInspectErr instanceof Error ? ytInspectErr.message : String(ytInspectErr)}), trying YTMate fallback inspect...`
          );
          try {
            inspected = await inspectMediaSource(job.sourceUrl, options.cookies);
          } catch {
            // If both inspectors fail on a single URL, still run a single track item through
            // yt-dlp -> YTMate fallback so per-song engine logging and honest errors fire cleanly.
            inspected = {
              title: 'Track 1',
              isPlaylist: false,
              entries: [
                {
                  index: 1,
                  title: 'Track 1',
                  url: job.sourceUrl,
                  status: 'queued',
                  percent: 0,
                  speed: '0 B/s',
                  eta: '--:--',
                },
              ],
            };
          }
        }
        if (record.cancelled) return;
        if (record.paused) {
          job.status = 'paused';
          job.currentSpeed = 'Paused';
          job.stageLabel = 'Paused before queue started';
          broadcastJobUpdate(record);
          return;
        }

        if (!inspected || inspected.entries.length === 0) {
          throw new Error('No playable tracks found at that URL.');
        }

        job.items = inspected.entries.map((entry) => ({
          ...entry,
          status: 'queued',
          percent: 0,
        }));
      }
    }

    job.status = 'running';
    const startIdx = Math.max(0, Math.min(job.items.length, job.currentIndex ?? 0));
    job.stageLabel = `Converting ${job.items.length} track(s) to ${job.format.toUpperCase()} ${job.bitrate}kbps`;
    broadcastJobUpdate(record);

    const hasFfmpeg = await checkFfmpegAvailable();

    // Strict sequential loop: ONE song at a time, zero overlap, zero prefetch
    let i = startIdx;
    while (i < job.items.length) {
      if (record.cancelled) break;
      if (record.paused) {
        job.currentIndex = i;
        job.status = 'paused';
        job.currentSpeed = 'Paused';
        job.stageLabel = `Paused at Song ${i + 1} of ${job.items.length}`;
        broadcastJobUpdate(record);
        return;
      }

      job.currentIndex = i;
      const item = job.items[i];
      const songNum = i + 1;
      const totalSongs = job.items.length;

      // Skip already-downloaded song in place
      const existingMatch = isTrackAlreadyInExistingSet(
        item.title,
        job.format,
        record.existingFileNames
      );
      if (existingMatch) {
        item.status = 'completed';
        item.percent = 100;
        item.speed = 'Skipped';
        item.eta = '00:00';
        item.pathUsed = 'skipped';
        item.engineUsed = 'skipped';
        item.alreadyDownloaded = true;
        item.autoSaved = true;
        item.fileName = existingMatch;
        item.actualFormat = job.format;
        item.durationMs = 1;
        job.stageLabel = formatSongProgressStage({
          songNumber: songNum,
          totalSongs,
          title: item.title,
          percent: 100,
          pathUsed: 'skipped',
        });
        const completedSum = job.items.reduce((acc, it) => acc + it.percent, 0);
        job.overallPercent = Math.round(completedSum / job.items.length);
        broadcastJobUpdate(record);
        i += 1;
        job.currentIndex = i;
        continue;
      }

      const trackStartedMs = Date.now();
      const safePrefix = `${String(item.index).padStart(3, '0')}_`;
      let pathUsed: 'server' | 'phone' = 'phone';
      let serverFailureReason: string | undefined;
      let finalFormat: YtDlpFormat = job.format;
      let finalFilePath = '';
      let resolvedAuthor: string | undefined;
      let preferredFileName = '';

      try {
        const shouldTryServer = Boolean(serverCfg?.serverUrl) && !job.phoneOnlyRemainder;

        if (shouldTryServer && serverCfg) {
          pathUsed = 'server';
          item.status = 'downloading';
          item.pathUsed = 'server';
          item.percent = 5;
          item.speed = 'Server...';
          item.eta = '--:--';
          job.stageLabel = formatSongProgressStage({
            songNumber: songNum,
            totalSongs,
            title: item.title,
            percent: 5,
            pathUsed: 'server',
          });
          broadcastJobUpdate(record);

          const serverDest = path.join(workDir, `${safePrefix}server.${job.format}`);
          const serverAttempt = await tryConvertViaConfiguredServer({
            url: item.url,
            title: item.title,
            format: job.format,
            bitrate: job.bitrate,
            destPath: serverDest,
            config: serverCfg,
            cookies: options.cookies,
            allowPrivateNetwork: allowPrivateServer,
            isCancelled: () => record.cancelled || record.paused,
            onProgress: (pct, speed) => {
              if (record.cancelled || record.paused) return;
              item.status = pct >= 70 ? 'converting' : 'downloading';
              item.pathUsed = 'server';
              item.percent = Math.min(96, Math.max(5, pct));
              item.speed = speed;
              job.currentSpeed = speed;
              job.stageLabel = formatSongProgressStage({
                songNumber: songNum,
                totalSongs,
                title: item.title,
                percent: item.percent,
                pathUsed: 'server',
              });
              const sum = job.items.reduce((acc, it) => acc + it.percent, 0);
              job.overallPercent = Math.round(sum / job.items.length);
              broadcastJobUpdate(record);
            },
          });

          if (record.cancelled) break;
          if (record.paused) {
            item.status = 'queued';
            item.percent = 0;
            item.speed = '0 B/s';
            item.eta = '--:--';
            await fsp.rm(serverDest, { force: true }).catch(() => {});
            job.currentIndex = i;
            job.status = 'paused';
            job.currentSpeed = 'Paused';
            job.stageLabel = `Paused at Song ${songNum} of ${totalSongs}`;
            broadcastJobUpdate(record);
            return;
          }

          if (serverAttempt.ok) {
            finalFilePath = serverDest;
            finalFormat = serverAttempt.actualFormat || job.format;
            preferredFileName = serverAttempt.fileName || '';
            item.engineUsed = 'server';
            job.consecutiveServerFailures = 0;
          } else {
            await fsp.rm(serverDest, { force: true }).catch(() => {});
            serverFailureReason = serverAttempt.error || 'Server conversion failed';
            const nextFails = (job.consecutiveServerFailures || 0) + 1;
            job.consecutiveServerFailures = nextFails;
            if (nextFails >= SERVER_CONSECUTIVE_FAILURE_LIMIT) {
              job.phoneOnlyRemainder = true;
              job.circuitBreakerNote =
                'Server failed 3 songs in a row — switched remaining queue to phone-only engine.';
            }
          }
        }

        // PRIMARY LOCAL ENGINE: yt-dlp + FFmpeg (Seal-style, self-updating)
        let primaryFailureReason: string | undefined;
        if (!finalFilePath) {
          pathUsed = 'phone';
          item.pathUsed = 'phone';
          if (serverFailureReason) {
            item.serverFailureReason = serverFailureReason;
          }
          item.status = 'downloading';
          item.percent = 0;
          item.speed = 'Starting yt-dlp...';
          item.eta = '--:--';
          job.stageLabel = formatSongProgressStage({
            songNumber: songNum,
            totalSongs,
            title: item.title,
            percent: 0,
            pathUsed: 'phone',
          });
          broadcastJobUpdate(record);

          try {
            const ytResult = await convertTrackWithYtDlp({
              url: item.url,
              workDir,
              trackIndex: item.index,
              format: job.format,
              bitrate: job.bitrate,
              embedMetadata: options.embedMetadata,
              normalizeAudio: options.normalizeAudio,
              cookies: options.cookies,
              isCancelled: () => record.cancelled || record.paused,
              onChildProcess: (proc) => {
                record.process = proc;
              },
              onProgress: (upd) => {
                if (record.cancelled || record.paused) return;
                if (upd.stage === 'converting') {
                  item.status = 'converting';
                  item.percent = Math.max(item.percent, 92);
                  item.speed = 'FFmpeg';
                  item.eta = '00:02';
                } else {
                  item.status = 'downloading';
                  if (typeof upd.percent === 'number') {
                    item.percent = Math.min(90, Math.round(upd.percent * 0.9 * 10) / 10);
                  }
                  if (upd.speed) {
                    item.speed = upd.speed;
                    job.currentSpeed = upd.speed;
                  }
                  if (upd.eta) {
                    item.eta = upd.eta;
                  }
                }
                job.stageLabel = formatSongProgressStage({
                  songNumber: songNum,
                  totalSongs,
                  title: item.title,
                  percent: item.percent,
                  pathUsed: 'phone',
                });
                const sum = job.items.reduce((acc, it) => acc + it.percent, 0);
                job.overallPercent = Math.round(sum / job.items.length);
                broadcastJobUpdate(record);
              },
            });

            if (record.cancelled) break;
            if (record.paused) {
              item.status = 'queued';
              item.percent = 0;
              item.speed = '0 B/s';
              item.eta = '--:--';
              await fsp.rm(ytResult.filePath, { force: true }).catch(() => {});
              job.currentIndex = i;
              job.status = 'paused';
              job.currentSpeed = 'Paused';
              job.stageLabel = `Paused at Song ${songNum} of ${totalSongs}`;
              broadcastJobUpdate(record);
              return;
            }

            finalFilePath = ytResult.filePath;
            finalFormat = ytResult.actualFormat;
            item.engineUsed = 'yt-dlp';
            item.engineVersion = ytResult.ytdlpVersion;
            if (!item.durationSec && ytResult.durationSec > 0) {
              item.durationSec = ytResult.durationSec;
            }
            console.log(
              `[Skytunes][converter] Track #${item.index} "${item.title}" converted via yt-dlp v${ytResult.ytdlpVersion} (${finalFormat}, ${ytResult.durationSec.toFixed(1)}s)`
            );
          } catch (ytErr: unknown) {
            if (record.cancelled) break;
            if (record.paused) {
              item.status = 'queued';
              item.percent = 0;
              item.speed = '0 B/s';
              item.eta = '--:--';
              job.currentIndex = i;
              job.status = 'paused';
              job.currentSpeed = 'Paused';
              job.stageLabel = `Paused at Song ${songNum} of ${totalSongs}`;
              broadcastJobUpdate(record);
              return;
            }
            primaryFailureReason =
              ytErr instanceof Error ? ytErr.message : 'yt-dlp conversion failed';
            item.primaryFailureReason = primaryFailureReason;
            console.warn(
              `[Skytunes][converter] Track #${item.index} "${item.title}" yt-dlp failed (${primaryFailureReason}); trying YTMate fallback...`
            );
          }
        }

        // AUTOMATIC FALLBACK ONLY: existing YTMate / InnerTube converter (kept intact)
        if (!finalFilePath) {
          pathUsed = 'phone';
          item.pathUsed = 'phone';
          item.status = 'downloading';
          item.percent = 0;
          item.speed = 'YTMate fallback...';
          item.eta = '--:--';
          job.stageLabel = formatSongProgressStage({
            songNumber: songNum,
            totalSongs,
            title: item.title,
            percent: 0,
            pathUsed: 'phone',
          });
          broadcastJobUpdate(record);

          let resolved;
          try {
            resolved = await resolveTrackPlayableSource(
              item.url,
              item.title,
              options.cookies,
              undefined,
              job.format
            );
          } catch (fbErr: unknown) {
            const fbMsg = fbErr instanceof Error ? fbErr.message : 'Fallback converter failed';
            throw new Error(
              primaryFailureReason
                ? `${primaryFailureReason} Fallback converter also failed (${fbMsg}).`
                : fbMsg
            );
          }
          if (record.cancelled) break;
          if (record.paused) {
            item.status = 'queued';
            item.percent = 0;
            item.speed = '0 B/s';
            job.currentIndex = i;
            job.status = 'paused';
            job.currentSpeed = 'Paused';
            job.stageLabel = `Paused at Song ${songNum} of ${totalSongs}`;
            broadcastJobUpdate(record);
            return;
          }

          resolvedAuthor = resolved.author;
          if (resolved.title && (!item.title || item.title.startsWith('Track '))) {
            item.title = resolved.title;
          }
          if (resolved.durationSec && !item.durationSec) {
            item.durationSec = resolved.durationSec;
          }

          const rawExt = pickTempInputExtension(resolved.mimeType);
          const rawInputPath = path.join(workDir, `${safePrefix}raw.${rawExt}`);

          job.stageLabel = formatSongProgressStage({
            songNumber: songNum,
            totalSongs,
            title: item.title,
            percent: 5,
            pathUsed: 'phone',
          });
          broadcastJobUpdate(record);

          await downloadAudioStreamToFile({
            streamUrl: resolved.streamUrl,
            destPath: rawInputPath,
            userAgent: resolved.userAgent,
            referer: resolved.referer,
            origin: resolved.origin,
            clientType: resolved.clientType,
            mimeType: resolved.mimeType,
            refreshStream: async ({ clientType }) => {
              if (record.cancelled || record.paused) return null;
              return resolveTrackPlayableSource(
                item.url,
                item.title,
                options.cookies,
                clientType,
                job.format
              ).catch(() => null);
            },
            isCancelled: () => record.cancelled || record.paused,
            onProgress: (dlPercent, speed, eta) => {
              if (record.cancelled || record.paused) return;
              item.status = 'downloading';
              item.pathUsed = 'phone';
              item.percent = Math.min(75, Math.round(dlPercent * 0.75));
              item.speed = speed;
              item.eta = eta;
              job.currentSpeed = speed;
              job.stageLabel = formatSongProgressStage({
                songNumber: songNum,
                totalSongs,
                title: item.title,
                percent: item.percent,
                pathUsed: 'phone',
              });
              const sum = job.items.reduce((acc, it) => acc + it.percent, 0);
              job.overallPercent = Math.round(sum / job.items.length);
              broadcastJobUpdate(record);
            },
          });

          if (record.cancelled) break;
          if (record.paused) {
            item.status = 'queued';
            item.percent = 0;
            item.speed = '0 B/s';
            await fsp.rm(rawInputPath, { force: true }).catch(() => {});
            job.currentIndex = i;
            job.status = 'paused';
            job.currentSpeed = 'Paused';
            job.stageLabel = `Paused at Song ${songNum} of ${totalSongs}`;
            broadcastJobUpdate(record);
            return;
          }

          finalFormat = job.format;
          finalFilePath = rawInputPath;

          if (hasFfmpeg) {
            finalFilePath = path.join(workDir, `${safePrefix}converted.${job.format}`);
            item.status = 'converting';
            item.percent = 78;
            item.speed = 'Converting';
            item.eta = '00:02';
            job.stageLabel = formatSongProgressStage({
              songNumber: songNum,
              totalSongs,
              title: item.title,
              percent: 78,
              pathUsed: 'phone',
            });
            broadcastJobUpdate(record);

            await transcodeWithFfmpeg({
              inputPath: rawInputPath,
              outputPath: finalFilePath,
              format: job.format,
              bitrate: job.bitrate,
              title: item.title,
              artist: resolvedAuthor,
              durationSec: item.durationSec,
              embedMetadata: options.embedMetadata,
              normalizeAudio: options.normalizeAudio,
              isCancelled: () => record.cancelled || record.paused,
              onChildProcess: (proc) => {
                record.process = proc;
              },
              onConvertProgress: (convPct) => {
                if (record.cancelled || record.paused) return;
                item.percent = Math.min(96, 76 + Math.round(convPct * 0.2));
                job.stageLabel = formatSongProgressStage({
                  songNumber: songNum,
                  totalSongs,
                  title: item.title,
                  percent: item.percent,
                  pathUsed: 'phone',
                });
                const sum = job.items.reduce((acc, it) => acc + it.percent, 0);
                job.overallPercent = Math.round(sum / job.items.length);
                broadcastJobUpdate(record);
              },
            });
            if (rawInputPath !== finalFilePath) {
              await fsp.rm(rawInputPath, { force: true }).catch(() => {});
            }
          } else if (rawExt !== job.format) {
            finalFormat = rawExt as YtDlpFormat;
            item.actualFormat = rawExt;
          }

          if (record.cancelled) break;
          if (record.paused) {
            item.status = 'queued';
            item.percent = 0;
            item.speed = '0 B/s';
            await fsp.rm(finalFilePath, { force: true }).catch(() => {});
            job.currentIndex = i;
            job.status = 'paused';
            job.currentSpeed = 'Paused';
            job.stageLabel = `Paused at Song ${songNum} of ${totalSongs}`;
            broadcastJobUpdate(record);
            return;
          }

          item.engineUsed = 'ytmate-fallback';
          item.engineVersion = getEngineState().version;
          console.log(
            `[Skytunes][converter] Track #${item.index} "${item.title}" converted via ytmate-fallback v${item.engineVersion}`
          );
        }

        // Mandatory real-audio + duration > 0 verification before exposing/saving output
        const audioCheck = await verifyPlayableAudioFileOnDisk(finalFilePath, finalFormat);
        if (!audioCheck.ok) {
          await fsp.rm(finalFilePath, { force: true }).catch(() => {});
          throw new Error(audioCheck.reason || 'Converted output failed playable audio verification');
        }
        finalFormat = audioCheck.detectedFormat || finalFormat;
        if (!item.durationSec && audioCheck.durationSec > 0) {
          item.durationSec = audioCheck.durationSec;
        }

        const cleanName = preferredFileName || sanitizeAudioFilename(item.title, finalFormat);
        const mimeType = guessAudioMimeType(cleanName);
        record.filesByIndex.set(item.index, {
          filePath: finalFilePath,
          fileName: cleanName,
          mimeType,
        });
        item.fileName = cleanName;
        item.actualFormat = finalFormat;
        item.downloadReadyUrl = `/api/converter/jobs/${job.jobId}/file/${item.index}`;
        item.pathUsed = pathUsed;
        if (serverFailureReason) {
          item.serverFailureReason = serverFailureReason;
        }

        if (job.destination === 'google-drive' && options.accessToken) {
          item.status = 'uploading';
          item.percent = 95;
          job.stageLabel = `Uploading ${cleanName} to Google Drive...`;
          broadcastJobUpdate(record);

          const uploaded = await uploadFileToGoogleDrive(
            finalFilePath,
            cleanName,
            mimeType,
            options.accessToken,
            job.targetFolderId,
            job.targetFolderName
          );
          item.driveFileId = uploaded.id;
          item.driveWebLink = uploaded.webViewLink;
          item.status = 'completed';
          item.percent = 100;
          await fsp.rm(finalFilePath, { force: true }).catch(() => {});
          record.filesByIndex.delete(item.index);
        } else {
          item.status = 'completed';
          item.percent = 100;
        }
        item.durationMs = Math.max(1, Date.now() - trackStartedMs);
        record.existingFileNames.add(cleanName.toLowerCase());
        job.stageLabel = formatSongProgressStage({
          songNumber: songNum,
          totalSongs,
          title: item.title,
          percent: 100,
          pathUsed,
        });
      } catch (err: unknown) {
        if (!record.cancelled && !record.paused) {
          item.status = 'error';
          item.pathUsed = pathUsed;
          if (!item.engineUsed) {
            item.engineUsed = 'yt-dlp';
            item.engineVersion = getYtDlpSnapshotFast().version;
          }
          item.durationMs = Math.max(1, Date.now() - trackStartedMs);
          if (serverFailureReason) {
            item.serverFailureReason = serverFailureReason;
          }
          item.error = err instanceof Error ? err.message : 'Conversion failed';
          console.error(
            `[Skytunes][converter] Track #${item.index} "${item.title}" FAILED (${item.durationMs}ms): ${item.error}`
          );
        }
      }

      const completedSum = job.items.reduce((acc, it) => acc + it.percent, 0);
      job.overallPercent = Math.round(completedSum / job.items.length);
      broadcastJobUpdate(record);
      i += 1;
      job.currentIndex = i;
    }

    if (!record.cancelled && !record.paused) {
      const anySuccess = job.items.some((it) => it.status === 'completed');
      const okCount = job.items.filter((it) => it.status === 'completed').length;
      const errCount = job.items.filter((it) => it.status === 'error').length;
      job.status = anySuccess ? 'completed' : 'error';
      job.overallPercent = 100;
      job.currentSpeed = '0 B/s';
      job.stageLabel = anySuccess
        ? `Queue complete: ${okCount}/${job.items.length} ready${errCount > 0 ? ` (${errCount} skipped/failed)` : ''}`
        : 'Queue finished with errors';
      broadcastJobUpdate(record);
    }
  } catch (err: unknown) {
    if (!record.cancelled && !record.paused) {
      job.status = 'error';
      job.error = err instanceof Error ? err.message : 'Failed to inspect source URL';
      job.stageLabel = job.error;
      broadcastJobUpdate(record);
    }
  } finally {
    record.process = undefined;
    if (record.job.status !== 'paused') {
      scheduleJobCleanup(job.jobId);
    }
  }
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', async (_req: Request, res: Response) => {
    const ffmpegAvailable = await checkFfmpegAvailable();
    const ytSnap = getYtDlpSnapshotFast();
    res.json({
      ok: true,
      converterEngine: 'yt-dlp',
      ytdlpVersion: ytSnap.version,
      ytdlpInitialized: ytSnap.initialized,
      ffmpegAvailable,
      driveFallbackKeyCount: driveApiKeyPool.size,
      youtubeFallbackKeyCount: youtubeApiKeyPool.size,
    });
  });

  const APK_RANGE_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MiB chunks stay well under Cloud Run's 32 MiB HTTP response limit
  const persistentApkReleasePath = path.join(
    process.env.SKYTUNES_DATA_DIR?.trim() || path.join(os.homedir(), '.skytunes'),
    'apk-release',
    'skytunes.apk'
  );

  const cachedApkBadgingMap = new Map<
    string,
    { key: string; versionName: string; versionCode: number }
  >();

  const inspectApkCandidate = async (
    apkPath: string,
    fallbackVersionName: string,
    fallbackVersionCode: number
  ) => {
    try {
      const stat = await fsp.stat(apkPath);
      if (!stat.isFile() || stat.size < 4096) return null;
      const mtimeMs = Math.floor(stat.mtimeMs);
      const cacheKey = `${apkPath}:${mtimeMs}:${stat.size}`;
      let versionName = fallbackVersionName;
      let versionCode = fallbackVersionCode;
      const cached = cachedApkBadgingMap.get(apkPath);
      if (cached && cached.key === cacheKey) {
        versionName = cached.versionName;
        versionCode = cached.versionCode;
      } else {
        let parsed = false;
        try {
          const sidecar = `${apkPath}.meta.json`;
          const raw = JSON.parse(await fsp.readFile(sidecar, 'utf8')) as {
            versionName?: string;
            versionCode?: number;
            sizeBytes?: number;
          };
          if (
            raw &&
            raw.sizeBytes === stat.size &&
            typeof raw.versionCode === 'number' &&
            typeof raw.versionName === 'string' &&
            raw.versionName.trim()
          ) {
            versionName = raw.versionName.trim();
            versionCode = raw.versionCode;
            parsed = true;
          }
        } catch {
          // fall through to aapt
        }
        if (!parsed) {
          try {
            const { stdout } = await execFileAsync('aapt', ['dump', 'badging', apkPath], {
              timeout: 4000,
            });
            const vcDump = stdout.match(/versionCode='(\d+)'/);
            const vnDump = stdout.match(/versionName='([^']+)'/);
            if (vcDump) versionCode = Number(vcDump[1]);
            if (vnDump) versionName = vnDump[1].trim();
          } catch {
            // If aapt isn't available at runtime, keep AndroidManifest fallback
          }
        }
        cachedApkBadgingMap.set(apkPath, { key: cacheKey, versionName, versionCode });
      }
      return {
        available: true,
        apkPath,
        versionName,
        versionCode,
        sizeBytes: stat.size,
        mtimeMs,
        updatedAt: stat.mtime.toISOString(),
      };
    } catch {
      return null;
    }
  };

  const readApkMeta = async () => {
    const workspaceApkPath = path.resolve(__dirname, 'android-dist', 'skytunes.apk');
    const manifestPath = path.resolve(__dirname, 'android-app', 'AndroidManifest.xml');
    let versionName = '1.6.10';
    let versionCode = 37;
    try {
      const manifestXml = await fsp.readFile(manifestPath, 'utf8');
      const vcMatch = manifestXml.match(/android:versionCode="(\d+)"/);
      const vnMatch = manifestXml.match(/android:versionName="([^"]+)"/);
      if (vcMatch) versionCode = Number(vcMatch[1]);
      if (vnMatch) versionName = vnMatch[1].trim();
    } catch {
      // fallback to defaults
    }

    const candidates = (
      await Promise.all([
        inspectApkCandidate(workspaceApkPath, versionName, versionCode),
        inspectApkCandidate(persistentApkReleasePath, versionName, versionCode),
      ])
    ).filter((c): c is NonNullable<typeof c> => Boolean(c));

    if (candidates.length === 0) {
      return {
        available: false,
        apkPath: workspaceApkPath,
        versionName,
        versionCode,
        sizeBytes: 0,
        mtimeMs: 0,
        updatedAt: '',
      };
    }

    // Prefer the highest versionCode (and newest mtime on ties) so workspace sync caps never downgrade the served APK
    candidates.sort((a, b) => {
      if (b.versionCode !== a.versionCode) return b.versionCode - a.versionCode;
      return b.mtimeMs - a.mtimeMs;
    });
    return candidates[0];
  };

  app.get('/api/mobile/apk-info', async (req: Request, res: Response) => {
    const meta = await readApkMeta();
    const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
    const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || '';
    const origin =
      process.env.APP_URL && !process.env.APP_URL.includes('MY_APP_URL')
        ? process.env.APP_URL.replace(/\/$/, '')
        : host
          ? `${proto}://${host}`
          : '';
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Access-Control-Allow-Origin', '*');
    const versionSuffix = `v=${meta.versionCode}&t=${meta.mtimeMs || Date.now()}`;
    res.json({
      available: meta.available,
      versionName: meta.versionName,
      versionCode: meta.versionCode,
      sizeBytes: meta.sizeBytes,
      updatedAt: meta.updatedAt,
      fileName: `Skytunes-v${meta.versionName}.apk`,
      downloadUrl: `/api/mobile/skytunes.apk?${versionSuffix}`,
      absoluteDownloadUrl: origin ? `${origin}/api/mobile/skytunes.apk?${versionSuffix}` : undefined,
      browserUrl: origin ? `${origin}/api/mobile/install?${versionSuffix}` : `/api/mobile/install?${versionSuffix}`,
      directReachable: true,
      supportsRange: true,
      recommendedChunkBytes: APK_RANGE_CHUNK_BYTES,
    });
  });

  // Download compiled, signed standalone Android application (.apk) with full RFC 7233 Byte-Range support
  const serveAndroidApk = async (req: Request, res: Response) => {
    const meta = await readApkMeta();
    if (!meta.available) {
      res.status(404).json({ error: 'Compiled Android APK is not available yet.' });
      return;
    }

    const totalSize = meta.sizeBytes;
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', `attachment; filename="Skytunes-v${meta.versionName}.apk"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('X-Skytunes-Apk-Size', String(totalSize));
    res.setHeader('ETag', `"skytunes-${meta.versionCode}-${meta.mtimeMs}"`);
    res.setHeader('Last-Modified', new Date(meta.mtimeMs || Date.now()).toUTCString());
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader(
      'Access-Control-Expose-Headers',
      'Content-Length, Content-Range, Accept-Ranges, X-Skytunes-Apk-Size, Content-Disposition'
    );

    const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range.trim() : '';
    if (rangeHeader) {
      const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader);
      if (!match) {
        res.status(416);
        res.setHeader('Content-Range', `bytes */${totalSize}`);
        res.end();
        return;
      }
      const startStr = match[1];
      const endStr = match[2];
      let start = 0;
      let end = totalSize - 1;
      if (startStr === '' && endStr !== '') {
        const suffixLen = Number.parseInt(endStr, 10);
        if (!Number.isFinite(suffixLen) || suffixLen <= 0) {
          res.status(416);
          res.setHeader('Content-Range', `bytes */${totalSize}`);
          res.end();
          return;
        }
        start = Math.max(0, totalSize - suffixLen);
      } else {
        start = Number.parseInt(startStr, 10);
        end = endStr ? Math.min(totalSize - 1, Number.parseInt(endStr, 10)) : totalSize - 1;
      }

      if (
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        start < 0 ||
        start >= totalSize ||
        end < start
      ) {
        res.status(416);
        res.setHeader('Content-Range', `bytes */${totalSize}`);
        res.end();
        return;
      }

      const chunkLength = end - start + 1;
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
      res.setHeader('Content-Length', String(chunkLength));
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      const stream = fs.createReadStream(meta.apkPath, { start, end });
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
        else res.destroy();
      });
      req.on('close', () => stream.destroy());
      stream.pipe(res);
      return;
    }

    res.setHeader('Content-Length', String(totalSize));
    if (req.method === 'HEAD') {
      res.status(200).end();
      return;
    }
    const stream = fs.createReadStream(meta.apkPath);
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
      else res.destroy();
    });
    req.on('close', () => stream.destroy());
    stream.pipe(res);
  };

  app.get('/api/mobile/skytunes.apk', serveAndroidApk);
  app.head('/api/mobile/skytunes.apk', serveAndroidApk);

  // ============================================================================
  // SkyTunes v2.0.0-native (True Native Kotlin + Jetpack Compose + Media3 APK)
  // Kept strictly separate from v1.6.11 routes above so v1.6.11 remains untouched
  // ============================================================================
  const readNativeApkMeta = async () => {
    const candidates = [
      path.resolve(os.homedir(), '.skytunes', 'native-apk-release', 'skytunes-v2.0.0-native.apk'),
      path.resolve(__dirname, 'native-dist', 'skytunes-v2.0.0-native.apk'),
    ];
    for (const apkPath of candidates) {
      try {
        const stat = await fsp.stat(apkPath);
        if (!stat.isFile() || stat.size < 1_000_000) continue;
        let versionName = '2.0.0-native';
        let versionCode = 40;
        let abi = 'arm64-v8a';
        let stack = 'Kotlin + Jetpack Compose Material 3 + Media3 ExoPlayer + SQLite + Coil + WorkManager + youtubedl-android 0.18.1';
        try {
          const raw = await fsp.readFile(`${apkPath}.meta.json`, 'utf8');
          const parsed = JSON.parse(raw);
          if (typeof parsed.versionName === 'string' && parsed.versionName) versionName = parsed.versionName;
          if (Number.isFinite(Number(parsed.versionCode))) versionCode = Number(parsed.versionCode);
          if (typeof parsed.abi === 'string' && parsed.abi) abi = parsed.abi;
          if (typeof parsed.stack === 'string' && parsed.stack) stack = parsed.stack;
        } catch {
          // Use defaults
        }
        return {
          available: true,
          apkPath,
          versionName,
          versionCode,
          sizeBytes: stat.size,
          mtimeMs: Math.floor(stat.mtimeMs),
          updatedAt: new Date(stat.mtimeMs).toISOString(),
          abi,
          stack,
          zeroWebView: true,
        };
      } catch {
        // Try next candidate
      }
    }
    return {
      available: false,
      apkPath: '',
      versionName: '2.0.0-native',
      versionCode: 40,
      sizeBytes: 0,
      mtimeMs: 0,
      updatedAt: null as string | null,
      abi: 'arm64-v8a',
      stack: '',
      zeroWebView: true,
    };
  };

  app.get('/api/mobile/native-apk-info', async (req: Request, res: Response) => {
    const meta = await readNativeApkMeta();
    const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
    const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || '';
    const origin =
      process.env.APP_URL && !process.env.APP_URL.includes('MY_APP_URL')
        ? process.env.APP_URL.replace(/\/$/, '')
        : host
          ? `${proto}://${host}`
          : '';
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    res.setHeader('Access-Control-Allow-Origin', '*');
    const versionSuffix = `v=${meta.versionCode}&t=${meta.mtimeMs || Date.now()}`;
    res.json({
      available: meta.available,
      versionName: meta.versionName,
      versionCode: meta.versionCode,
      sizeBytes: meta.sizeBytes,
      updatedAt: meta.updatedAt,
      abi: meta.abi,
      stack: meta.stack,
      zeroWebView: true,
      fileName: `SkyTunes-v${meta.versionName}.apk`,
      downloadUrl: `/api/mobile/skytunes-native.apk?${versionSuffix}`,
      absoluteDownloadUrl: origin ? `${origin}/api/mobile/skytunes-native.apk?${versionSuffix}` : undefined,
      browserUrl: origin ? `${origin}/api/mobile/install-native?${versionSuffix}` : `/api/mobile/install-native?${versionSuffix}`,
      directReachable: true,
      supportsRange: true,
      recommendedChunkBytes: APK_RANGE_CHUNK_BYTES,
    });
  });

  const serveNativeAndroidApk = async (req: Request, res: Response) => {
    const meta = await readNativeApkMeta();
    if (!meta.available) {
      res.status(404).json({ error: 'Compiled native SkyTunes v2.0.0-native APK is not available yet.' });
      return;
    }
    const totalSize = meta.sizeBytes;
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', `attachment; filename="SkyTunes-v${meta.versionName}.apk"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('X-Skytunes-Apk-Size', String(totalSize));
    res.setHeader('ETag', `"skytunes-native-${meta.versionCode}-${meta.mtimeMs}"`);
    res.setHeader('Last-Modified', new Date(meta.mtimeMs || Date.now()).toUTCString());
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader(
      'Access-Control-Expose-Headers',
      'Content-Length, Content-Range, Accept-Ranges, X-Skytunes-Apk-Size, Content-Disposition'
    );

    const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range.trim() : '';
    if (rangeHeader) {
      const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader);
      if (!match) {
        res.status(416);
        res.setHeader('Content-Range', `bytes */${totalSize}`);
        res.end();
        return;
      }
      const startStr = match[1];
      const endStr = match[2];
      let start = 0;
      let end = totalSize - 1;
      if (startStr === '' && endStr !== '') {
        const suffixLen = Number.parseInt(endStr, 10);
        if (!Number.isFinite(suffixLen) || suffixLen <= 0) {
          res.status(416);
          res.setHeader('Content-Range', `bytes */${totalSize}`);
          res.end();
          return;
        }
        start = Math.max(0, totalSize - suffixLen);
      } else {
        start = Number.parseInt(startStr, 10);
        end = endStr ? Math.min(totalSize - 1, Number.parseInt(endStr, 10)) : totalSize - 1;
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalSize || end < start) {
        res.status(416);
        res.setHeader('Content-Range', `bytes */${totalSize}`);
        res.end();
        return;
      }
      const chunkLength = end - start + 1;
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
      res.setHeader('Content-Length', String(chunkLength));
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      const stream = fs.createReadStream(meta.apkPath, { start, end });
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
        else res.destroy();
      });
      req.on('close', () => stream.destroy());
      stream.pipe(res);
      return;
    }

    res.setHeader('Content-Length', String(totalSize));
    if (req.method === 'HEAD') {
      res.status(200).end();
      return;
    }
    const stream = fs.createReadStream(meta.apkPath);
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
      else res.destroy();
    });
    req.on('close', () => stream.destroy());
    stream.pipe(res);
  };

  app.get('/api/mobile/skytunes-native.apk', serveNativeAndroidApk);
  app.head('/api/mobile/skytunes-native.apk', serveNativeAndroidApk);

  app.get('/api/mobile/install-native', async (_req: Request, res: Response) => {
    const meta = await readNativeApkMeta();
    const ver = meta.versionName;
    const code = meta.versionCode;
    const fileName = `SkyTunes-v${ver}.apk`;
    const downloadUrl = `/api/mobile/skytunes-native.apk?v=${code}&t=${meta.mtimeMs || Date.now()}`;
    const sizeMb = meta.sizeBytes > 0 ? (meta.sizeBytes / (1024 * 1024)).toFixed(2) : '0';
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Install SkyTunes v${ver}</title>
<style>
body{margin:0;background:#090B10;color:#F8FAFC;font-family:system-ui,-apple-system,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:20px}
.card{max-width:440px;width:100%;background:#111622;border:1px solid #1E293B;border-radius:18px;padding:24px}
h1{margin:0 0 8px;font-size:22px}p{color:#94A3B8;font-size:14px;line-height:1.5}
.btn{display:block;width:100%;padding:14px;border:0;border-radius:12px;background:#38BDF8;color:#04101A;font-weight:700;font-size:15px;cursor:pointer;margin-top:16px}
.bar{height:8px;background:#1E293B;border-radius:999px;overflow:hidden;margin-top:14px}.fill{height:100%;width:0%;background:#38BDF8;transition:width .2s}
.meta{font-size:12px;color:#64748B;margin-top:10px}
</style></head><body><div class="card">
<h1>SkyTunes v${ver}</h1>
<p>100% Native Kotlin + Jetpack Compose + Media3 ExoPlayer (ZERO WebView) • Build ${code} • ${sizeMb} MB (arm64-v8a)</p>
<button id="dl" class="btn">Download ${fileName}</button>
<div class="bar"><div id="fill" class="fill"></div></div>
<p id="status" class="meta">Uses resumable 8 MB chunks for reliable mobile browser download.</p>
<script>
const URL_DL = ${JSON.stringify(downloadUrl)};
const FILE_NAME = ${JSON.stringify(fileName)};
const TOTAL = ${meta.sizeBytes};
const CHUNK = 8 * 1024 * 1024;
document.getElementById('dl').onclick = async () => {
  const btn = document.getElementById('dl');
  const st = document.getElementById('status');
  const fill = document.getElementById('fill');
  btn.disabled = true;
  try {
    const parts = [];
    let offset = 0;
    while (offset < TOTAL) {
      const end = Math.min(TOTAL - 1, offset + CHUNK - 1);
      const expected = end - offset + 1;
      let buf = null;
      let lastErr = null;
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          const r = await fetch(URL_DL, {
            credentials: 'include',
            cache: 'no-store',
            headers: { Range: 'bytes=' + offset + '-' + end }
          });
          if (!r.ok && r.status !== 206) throw new Error('HTTP ' + r.status);
          const ab = await r.arrayBuffer();
          if (r.status === 206 && ab.byteLength !== expected) {
            throw new Error('Chunk size mismatch (' + ab.byteLength + '/' + expected + ')');
          }
          if (offset === 0) {
            const h = new Uint8Array(ab.slice(0, 4));
            if (h.length < 4 || h[0] !== 0x50 || h[1] !== 0x4b) {
              throw new Error('Response is not a valid APK archive');
            }
          }
          buf = ab;
          break;
        } catch (err) {
          lastErr = err;
          await new Promise((res) => setTimeout(res, 400 * attempt));
        }
      }
      if (!buf) throw lastErr || new Error('Chunk download failed');
      parts.push(buf);
      offset += buf.byteLength;
      const pct = Math.min(100, Math.round((offset / TOTAL) * 100));
      fill.style.width = pct + '%';
      st.textContent = 'Downloading... ' + pct + '% (' + (offset / 1048576).toFixed(1) + ' / ' + (TOTAL / 1048576).toFixed(1) + ' MB)';
    }
    const blob = new Blob(parts, { type: 'application/vnd.android.package-archive' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = FILE_NAME;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { a.remove(); }, 5000);
    st.textContent = 'Download complete! Open ' + FILE_NAME + ' to install on your Galaxy A16.';
  } catch (e) {
    st.textContent = 'Chunked download error (' + (e && e.message ? e.message : e) + '). Try tapping again or copy this URL into Chrome on Android.';
  } finally { btn.disabled = false; }
};
</script></div></body></html>`);
  });

  // Standalone browser APK installer page (uses 8 MiB Range chunks to stay under Cloud Run's 32 MiB response cap)
  app.get('/api/mobile/install', async (_req: Request, res: Response) => {
    const meta = await readApkMeta();
    const ver = meta.versionName;
    const code = meta.versionCode;
    const fileName = `Skytunes-v${ver}.apk`;
    const downloadUrl = `/api/mobile/skytunes.apk?v=${code}&t=${meta.mtimeMs || Date.now()}`;
    const sizeBytes = meta.sizeBytes || 0;
    const sizeMb = sizeBytes > 0 ? `${(sizeBytes / (1024 * 1024)).toFixed(2)} MB` : 'Signed APK';
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    res.send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Download Skytunes v${ver} APK</title>
  <style>
    body { margin:0; font-family: system-ui,-apple-system,sans-serif; background:#070a10; color:#e2e8f0; display:flex; min-height:100vh; align-items:center; justify-content:center; padding:20px; box-sizing:border-box; }
    .card { max-width:440px; width:100%; background:#0f172a; border:1px solid #1e293b; border-radius:20px; padding:24px; box-shadow:0 20px 50px rgba(0,0,0,.5); }
    h1 { margin:0 0 6px; font-size:20px; color:#f8fafc; font-weight:700; }
    p { margin:0 0 14px; font-size:13.5px; line-height:1.5; color:#94a3b8; }
    .badge { display:inline-block; font-family:monospace; font-size:12px; color:#38bdf8; background:rgba(6,182,212,0.12); border:1px solid rgba(6,182,212,0.25); padding:3px 8px; border-radius:6px; margin-bottom:14px; }
    .btn { display:flex; align-items:center; justify-content:center; width:100%; box-sizing:border-box; padding:14px 18px; border-radius:14px; background:#06b6d4; color:#041016; font-weight:700; font-size:15px; text-decoration:none; border:0; cursor:pointer; transition:opacity .15s; }
    .btn:hover { opacity:.9; }
    .btn:disabled { opacity:.6; cursor:not-allowed; }
    .btn-sec { margin-top:10px; background:#1e293b; color:#e2e8f0; font-weight:600; font-size:13px; }
    .btn-sec:hover { background:#334155; }
    .bar-wrap { margin-top:12px; height:8px; border-radius:999px; background:#1e293b; overflow:hidden; display:none; }
    .bar { height:100%; width:0%; background:#22d3ee; transition:width .15s ease; }
    .steps { margin-top:16px; padding:12px 14px; background:#070c16; border-radius:12px; border:1px solid #1e293b; }
    .steps h2 { margin:0 0 6px; font-size:12px; text-transform:uppercase; letter-spacing:.05em; color:#38bdf8; }
    .steps ol { margin:0; padding-left:18px; font-size:12px; color:#94a3b8; line-height:1.6; }
    #status { margin-top:12px; font-size:13px; color:#67e8f9; min-height:20px; text-align:center; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Skytunes Android Installer</h1>
    <div class="badge">Version ${ver} (Build ${code}) · ${sizeMb} · Signed Release APK</div>
    <p>Tap below to download <strong>${fileName}</strong> with verified chunked transfer (bypasses proxy size limits).</p>
    <button id="chunk-btn" class="btn" type="button">Download ${fileName}</button>
    <a id="dl-link" class="btn btn-sec" href="${downloadUrl}" download="${fileName}">Direct Single-Request Fallback</a>
    <button id="copy-btn" class="btn btn-sec" type="button">Copy Direct APK URL</button>
    <div id="bar-wrap" class="bar-wrap"><div id="bar" class="bar"></div></div>
    <div id="status"></div>
    <div class="steps">
      <h2>Installation & Update Steps:</h2>
      <ol>
        <li>Download <strong>${fileName}</strong> using the button above.</li>
        <li>Open the completed download from notification bar or Downloads.</li>
        <li>If prompted to allow installing unknown apps, tap <strong>Settings</strong> and switch on <strong>Allow from this source</strong>.</li>
        <li>Tap <strong>Install</strong> or <strong>Update</strong> to complete.</li>
      </ol>
    </div>
  </div>
  <script>
    (function () {
      var url = ${JSON.stringify(downloadUrl)};
      var file = ${JSON.stringify(fileName)};
      var totalSize = ${sizeBytes};
      var chunkBytes = ${APK_RANGE_CHUNK_BYTES};
      var status = document.getElementById('status');
      var chunkBtn = document.getElementById('chunk-btn');
      var copyBtn = document.getElementById('copy-btn');
      var barWrap = document.getElementById('bar-wrap');
      var bar = document.getElementById('bar');
      var active = false;

      async function fetchChunkWithRetry(start, end) {
        var lastErr = null;
        for (var attempt = 1; attempt <= 3; attempt++) {
          try {
            var r = await fetch(url, {
              credentials: 'include',
              cache: 'no-store',
              headers: { Range: 'bytes=' + start + '-' + end }
            });
            if (r.status !== 206 && r.status !== 200) {
              throw new Error('HTTP ' + r.status);
            }
            var buf = new Uint8Array(await r.arrayBuffer());
            var expected = end - start + 1;
            if (r.status === 206 && buf.byteLength !== expected) {
              throw new Error('Truncated chunk (' + buf.byteLength + '/' + expected + ')');
            }
            return buf;
          } catch (e) {
            lastErr = e;
            await new Promise(function (res) { setTimeout(res, 400 * attempt); });
          }
        }
        throw lastErr || new Error('Chunk transfer failed');
      }

      async function startChunkedDownload() {
        if (active) return;
        active = true;
        if (chunkBtn) chunkBtn.disabled = true;
        if (barWrap) barWrap.style.display = 'block';
        try {
          var size = totalSize;
          if (!size || size <= 0) {
            var h = await fetch(url, { method: 'HEAD', credentials: 'include', cache: 'no-store' });
            size = Number(h.headers.get('x-skytunes-apk-size') || h.headers.get('content-length') || 0);
          }
          if (!size || size <= 0) throw new Error('Could not determine APK size');
          var parts = [];
          var received = 0;
          for (var start = 0; start < size; start += chunkBytes) {
            var end = Math.min(size - 1, start + chunkBytes - 1);
            var part = await fetchChunkWithRetry(start, end);
            if (start === 0 && (part.byteLength < 2 || part[0] !== 0x50 || part[1] !== 0x4b)) {
              throw new Error('Server did not return a valid APK archive');
            }
            parts.push(part);
            received += part.byteLength;
            var pct = Math.min(100, Math.round((received / size) * 100));
            if (bar) bar.style.width = pct + '%';
            if (status) {
              status.textContent = 'Downloading ' + file + ' (' + pct + '% · ' + (received / 1048576).toFixed(1) + ' / ' + (size / 1048576).toFixed(1) + ' MB)...';
            }
          }
          if (received !== size) {
            throw new Error('Downloaded size mismatch (' + received + ' of ' + size + ' bytes)');
          }
          var blob = new Blob(parts, { type: 'application/vnd.android.package-archive' });
          var objUrl = URL.createObjectURL(blob);
          var a = document.createElement('a');
          a.href = objUrl;
          a.download = file;
          document.body.appendChild(a);
          a.click();
          setTimeout(function () { try { document.body.removeChild(a); } catch (e) {} }, 500);
          setTimeout(function () { URL.revokeObjectURL(objUrl); }, 120000);
          if (status) status.textContent = 'Verified ' + file + ' (' + (blob.size / 1048576).toFixed(2) + ' MB) saved to Downloads!';
        } catch (err) {
          if (status) status.textContent = 'Download failed: ' + (err && err.message ? err.message : String(err));
        } finally {
          active = false;
          if (chunkBtn) chunkBtn.disabled = false;
        }
      }

      if (chunkBtn) chunkBtn.addEventListener('click', startChunkedDownload);
      if (copyBtn) {
        copyBtn.addEventListener('click', function () {
          var fullUrl = window.location.origin + url;
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(fullUrl).then(function () {
              status.textContent = 'APK link copied to clipboard!';
            }).catch(function () { status.textContent = fullUrl; });
          } else {
            status.textContent = fullUrl;
          }
        });
      }
    })();
  </script>
</body>
</html>`);
  });

  // Download pre-configured Android APK Build Kit (.zip) for Bubblewrap TWA / Capacitor
  app.get('/api/mobile/android-kit.zip', async (req: Request, res: Response) => {
    const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
    const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || 'localhost:3000';
    const appOrigin = (process.env.APP_URL && !process.env.APP_URL.includes('MY_APP_URL'))
      ? process.env.APP_URL.replace(/\/$/, '')
      : `${proto}://${host}`;
    const parsedHost = new URL(appOrigin).hostname;

    const kitId = randomUUID();
    const kitDir = path.resolve(os.tmpdir(), `skytunes-android-kit-${kitId}`);
    const zipPath = path.resolve(os.tmpdir(), `skytunes-android-apk-kit-${kitId}.zip`);

    try {
      await fsp.mkdir(path.join(kitDir, 'android/app/src/main'), { recursive: true });
      await fsp.mkdir(path.join(kitDir, 'icons'), { recursive: true });

      const twaManifest = {
        packageId: 'app.skytunes.player',
        host: parsedHost,
        name: 'Skytunes',
        launcherName: 'Skytunes',
        display: 'standalone',
        themeColor: '#080B12',
        navigationColor: '#070A10',
        backgroundColor: '#070A10',
        enableNotifications: true,
        startUrl: '/',
        iconUrl: `${appOrigin}/pwa-512x512.png`,
        maskableIconUrl: `${appOrigin}/pwa-maskable-512x512.png`,
        webManifestUrl: `${appOrigin}/manifest.webmanifest`,
      };

      const capacitorConfig = {
        appId: 'app.skytunes.player',
        appName: 'Skytunes',
        webDir: 'dist',
        server: {
          url: appOrigin,
          cleartext: appOrigin.startsWith('http://'),
        },
        android: {
          backgroundColor: '#070A10',
        },
      };

      const androidManifestXml = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="app.skytunes.player">
    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.WAKE_LOCK" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK" />
    <application
        android:allowBackup="false"
        android:icon="@mipmap/ic_launcher"
        android:label="Skytunes"
        android:theme="@android:style/Theme.DeviceDefault.NoActionBar">
    </application>
</manifest>
`;

      const buildScript = `#!/usr/bin/env bash
set -euo pipefail
echo "=== Skytunes Android APK Builder ==="
echo "App Origin: ${appOrigin}"
if ! command -v npx >/dev/null 2>&1; then
  echo "Install Node.js 20+ and Java JDK 17 + Android SDK first."
  exit 1
fi
npx --yes @bubblewrap/cli init --manifest="${appOrigin}/manifest.webmanifest"
npx --yes @bubblewrap/cli build
echo "APK generated: app-release-signed.apk"
`;

      const readme = `# Skytunes Android APK Build Kit

This bundle contains pre-configured Android packaging manifests and icons for **Skytunes** pointing to:
\`${appOrigin}\`

## Option 1: Instant Android Install (No Build Tools Needed)
1. Open \`${appOrigin}\` in Chrome on your Android device.
2. Tap **Install App** in Settings (or Chrome Menu -> **Install app**).
3. Android Chrome generates and installs the native WebAPK automatically with lock-screen Media Session background audio.

## Option 2: Compile a Standalone \`.apk\` File (Bubblewrap TWA)
Requirements: Node.js 20+, JDK 17, and Android Command-Line Tools.
\`\`\`bash
chmod +x build-apk.sh
./build-apk.sh
\`\`\`

## Option 3: Compile via Capacitor + Android Studio
\`\`\`bash
npm install @capacitor/core @capacitor/cli @capacitor/android
npx cap add android
npx cap open android
# Build -> Build Bundle(s) / APK(s) -> Build APK(s)
\`\`\`
`;

      await fsp.writeFile(
        path.join(kitDir, 'twa-manifest.json'),
        JSON.stringify(twaManifest, null, 2)
      );
      await fsp.writeFile(
        path.join(kitDir, 'capacitor.config.json'),
        JSON.stringify(capacitorConfig, null, 2)
      );
      await fsp.writeFile(
        path.join(kitDir, 'android/app/src/main/AndroidManifest.xml'),
        androidManifestXml
      );
      await fsp.writeFile(path.join(kitDir, 'build-apk.sh'), buildScript, { mode: 0o755 });
      await fsp.writeFile(path.join(kitDir, 'README.md'), readme);

      for (const iconName of ['pwa-192x192.png', 'pwa-512x512.png', 'pwa-maskable-512x512.png', 'icon.svg']) {
        const srcIcon = path.resolve(__dirname, 'public', iconName);
        if (fs.existsSync(srcIcon)) {
          await fsp.copyFile(srcIcon, path.join(kitDir, 'icons', iconName));
        }
      }

      await new Promise<void>((resolve, reject) => {
        const pyScript = `
import os, sys, zipfile
root = sys.argv[1]
out_zip = sys.argv[2]
with zipfile.ZipFile(out_zip, 'w', zipfile.ZIP_DEFLATED) as zf:
    for dirpath, _, filenames in os.walk(root):
        for fn in filenames:
            full = os.path.join(dirpath, fn)
            rel = os.path.relpath(full, root)
            zf.write(full, os.path.join('skytunes-android-apk-kit', rel))
`;
        const proc = spawn('python3', ['-c', pyScript, kitDir, zipPath], { shell: false });
        proc.on('error', reject);
        proc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`zip exited ${code}`))));
      });

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="skytunes-android-apk-kit.zip"');
      const stream = fs.createReadStream(zipPath);
      stream.on('close', () => {
        void fsp.rm(kitDir, { recursive: true, force: true }).catch(() => {});
        void fsp.rm(zipPath, { force: true }).catch(() => {});
      });
      stream.pipe(res);
    } catch (err: unknown) {
      await fsp.rm(kitDir, { recursive: true, force: true }).catch(() => {});
      await fsp.rm(zipPath, { force: true }).catch(() => {});
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to package Android APK kit',
      });
    }
  });

  // Built-in Orbital Station public relay stream (real ffmpeg-generated MP3 audio)
  app.all('/api/demo-audio/:trackId', async (req: Request, res: Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
    res.setHeader(
      'Access-Control-Expose-Headers',
      'Content-Length, Content-Range, Accept-Ranges, Content-Type, X-Skytunes-Audio-Specs'
    );

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }

    const spec = DEMO_TRACK_SPECS.find((t) => t.id === req.params.trackId);
    if (!spec) {
      res.status(404).json({ error: 'Demo track not found' });
      return;
    }

    try {
      const filePath = await ensureDemoAudioFile(spec);
      const [stat, probedSpecs] = await Promise.all([
        fsp.stat(filePath),
        probeAudioFileSpecs(filePath),
      ]);
      const fileSize = stat.size;
      const isDownload = req.query.download === '1';

      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Accept-Ranges', 'bytes');
      if (probedSpecs) {
        res.setHeader('X-Skytunes-Audio-Specs', JSON.stringify(probedSpecs));
      }
      if (isDownload) {
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="${sanitizeAudioFilename(spec.fileName.replace(/\.mp3$/i, ''), 'mp3')}"`
        );
      } else {
        res.setHeader('Cache-Control', 'no-store');
      }

      const range = req.headers.range;
      if (range) {
        const match = range.match(/bytes=(\d+)-(\d*)/);
        if (match) {
          const start = Number(match[1]);
          const end = match[2] ? Math.min(Number(match[2]), fileSize - 1) : fileSize - 1;
          if (start >= fileSize || end < start) {
            res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
            return;
          }
          res.status(206);
          res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
          res.setHeader('Content-Length', String(end - start + 1));
          if (req.method === 'HEAD') {
            res.end();
            return;
          }
          fs.createReadStream(filePath, { start, end }).pipe(res);
          return;
        }
      }

      res.setHeader('Content-Length', String(fileSize));
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(filePath).pipe(res);
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Audio synthesis error' });
    }
  });

  const applyStreamCorsHeaders = (res: Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type, Authorization');
    res.setHeader(
      'Access-Control-Expose-Headers',
      'Content-Length, Content-Range, Accept-Ranges, Content-Type'
    );
  };

  interface DriveTicketEntry {
    token: string;
    expiresAt: number;
  }
  const driveStreamTickets = new Map<string, DriveTicketEntry>();

  const pruneDriveTickets = () => {
    const now = Date.now();
    for (const [k, v] of driveStreamTickets.entries()) {
      if (v.expiresAt <= now) {
        driveStreamTickets.delete(k);
      }
    }
    while (driveStreamTickets.size >= 200) {
      const oldestKey = driveStreamTickets.keys().next().value;
      if (!oldestKey) break;
      driveStreamTickets.delete(oldestKey);
    }
  };

  const fetchDriveWithRedirects = async (
    initialUrl: string,
    extraHeaders: Record<string, string>,
    method: 'GET' | 'HEAD' = 'GET'
  ): Promise<{ response: globalThis.Response; cookieHeader: string }> => {
    const cookieJar = new Map<string, string>();
    let currentUrl = initialUrl;

    const extractCookies = (headersObj: Headers) => {
      const getSetCookie = (headersObj as unknown as { getSetCookie?: () => string[] }).getSetCookie;
      const setCookies: string[] =
        typeof getSetCookie === 'function'
          ? getSetCookie.call(headersObj)
          : headersObj.get('set-cookie')
            ? [headersObj.get('set-cookie')!]
            : [];
      for (const raw of setCookies) {
        const firstPart = raw.split(';')[0]?.trim();
        if (!firstPart) continue;
        const eqIdx = firstPart.indexOf('=');
        if (eqIdx > 0) {
          cookieJar.set(firstPart.slice(0, eqIdx).trim(), firstPart.slice(eqIdx + 1).trim());
        }
      }
    };

    const buildCookieHeader = (): string =>
      Array.from(cookieJar.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');

    for (let hop = 0; hop < 7; hop++) {
      const hdrs: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        ...extraHeaders,
      };
      const cookieStr = buildCookieHeader();
      if (cookieStr) {
        hdrs.Cookie = cookieStr;
      }

      const resp = await fetch(currentUrl, {
        method,
        headers: hdrs,
        redirect: 'manual',
      });
      extractCookies(resp.headers);

      if (resp.status >= 300 && resp.status < 400) {
        const loc = resp.headers.get('location');
        await resp.body?.cancel().catch(() => {});
        if (!loc) {
          return { response: resp, cookieHeader: buildCookieHeader() };
        }
        currentUrl = new URL(loc, currentUrl).toString();
        continue;
      }

      return { response: resp, cookieHeader: buildCookieHeader() };
    }

    throw new Error('Too many redirects from Google Drive');
  };

  interface DriveUpstreamCacheEntry {
    directUrl: string;
    cookieHeader: string;
    expiresAt: number;
  }
  const driveUpstreamCache = new Map<string, DriveUpstreamCacheEntry>();

  const resolvePublicDriveUpstream = async (
    fileId: string,
    resourceKey: string | undefined,
    rangeHeader: string | undefined,
    method: 'GET' | 'HEAD'
  ): Promise<globalThis.Response | null> => {
    const baseHeaders: Record<string, string> = {};
    if (rangeHeader) {
      baseHeaders.Range = rangeHeader;
    }

    const rkSuffix = resourceKey ? `&resourcekey=${encodeURIComponent(resourceKey)}` : '';
    const cacheKey = `${fileId}:${resourceKey || ''}`;

    // Fast-path: Check cached direct stream URL (avoids Google Drive redirect quota throttling on replays)
    const cached = driveUpstreamCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      try {
        const cachedHeaders = { ...baseHeaders };
        if (cached.cookieHeader) cachedHeaders.Cookie = cached.cookieHeader;
        const { response: cachedResp } = await fetchDriveWithRedirects(
          cached.directUrl,
          cachedHeaders,
          method
        );
        const cType = (cachedResp.headers.get('content-type') || '').toLowerCase();
        if ((cachedResp.ok || cachedResp.status === 206 || cachedResp.status === 416) && !cType.includes('text/html')) {
          return cachedResp;
        }
        await cachedResp.body?.cancel().catch(() => {});
        driveUpstreamCache.delete(cacheKey);
      } catch {
        driveUpstreamCache.delete(cacheKey);
      }
    }

    const candidateUrls = [
      `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t${rkSuffix}`,
      `https://drive.google.com/uc?export=download&confirm=t&id=${encodeURIComponent(fileId)}${rkSuffix}`,
      `https://docs.google.com/uc?export=download&confirm=t&id=${encodeURIComponent(fileId)}${rkSuffix}`,
      `https://drive.google.com/u/0/uc?id=${encodeURIComponent(fileId)}&export=download&confirm=t${rkSuffix}`,
      `https://docs.google.com/uc?id=${encodeURIComponent(fileId)}&export=download${rkSuffix}`,
    ];

    for (const candidate of candidateUrls) {
      // If browser/MediaPlayer issued HEAD, still probe confirm form with GET if HTML returned
      const { response: firstResp, cookieHeader } = await fetchDriveWithRedirects(
        candidate,
        baseHeaders,
        method
      );
      const firstType = (firstResp.headers.get('content-type') || '').toLowerCase();

      if (firstResp.ok && !firstType.includes('text/html')) {
        driveUpstreamCache.set(cacheKey, {
          directUrl: firstResp.url || candidate,
          cookieHeader,
          expiresAt: Date.now() + 25 * 60 * 1000,
        });
        return firstResp;
      }

      if (firstType.includes('text/html')) {
        const html = method === 'HEAD'
          ? await (await fetchDriveWithRedirects(candidate, {}, 'GET')).response.text()
          : await firstResp.text();
        if (method === 'HEAD') {
          await firstResp.body?.cancel().catch(() => {});
        }
        const confirmUrl = extractDriveConfirmDownloadUrl(html, fileId);
        if (confirmUrl) {
          const confirmHeaders = { ...baseHeaders };
          if (cookieHeader) confirmHeaders.Cookie = cookieHeader;
          const { response: confirmed, cookieHeader: confirmedCookies } = await fetchDriveWithRedirects(
            confirmUrl,
            confirmHeaders,
            method
          );
          const confirmedType = (confirmed.headers.get('content-type') || '').toLowerCase();
          if ((confirmed.ok || confirmed.status === 206 || confirmed.status === 416) && !confirmedType.includes('text/html')) {
            driveUpstreamCache.set(cacheKey, {
              directUrl: confirmed.url || confirmUrl,
              cookieHeader: confirmedCookies || cookieHeader,
              expiresAt: Date.now() + 25 * 60 * 1000,
            });
            return confirmed;
          }
          await confirmed.body?.cancel().catch(() => {});
        }
      } else {
        if (firstResp.status === 416) {
          return firstResp;
        }
        await firstResp.body?.cancel().catch(() => {});
      }
    }

    // Fallback Tier: Rotate through configured Google Drive API v3 fallback keys if anonymous CDN hits quota/403/429
    if (driveApiKeyPool.size > 0) {
      const apiHeaders: Record<string, string> = { ...baseHeaders };
      if (resourceKey) {
        apiHeaders['X-Goog-Drive-Resource-Keys'] = `${fileId}/${resourceKey}`;
      }
      const apiAttempt = await driveApiKeyPool.runWithFallback<globalThis.Response>(async (apiKey) => {
        const apiUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          fileId
        )}?alt=media&acknowledgeAbuse=true&supportsAllDrives=true&key=${encodeURIComponent(apiKey)}`;
        const apiResp = await fetch(apiUrl, {
          method,
          headers: apiHeaders,
          redirect: 'follow',
        });
        const aType = (apiResp.headers.get('content-type') || '').toLowerCase();
        if ((apiResp.ok || apiResp.status === 206 || apiResp.status === 416) && !aType.includes('text/html')) {
          return { ok: true, value: apiResp };
        }
        const errText = await apiResp.text().catch(() => '');
        return {
          ok: false,
          status: apiResp.status,
          errorText: errText,
          rateLimited: isQuotaOrRateLimitResponse(apiResp.status, errText),
        };
      });
      if (apiAttempt.ok && apiAttempt.value) {
        return apiAttempt.value;
      }
    }

    return null;
  };

  const pipeUpstreamAudio = async (
    upstream: globalThis.Response,
    req: Request,
    res: Response,
    fileName: string,
    isDownload: boolean
  ) => {
    applyStreamCorsHeaders(res);

    const rawType = (upstream.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const resolvedType =
      rawType.startsWith('audio/') && !rawType.includes('octet-stream')
        ? rawType
        : guessAudioMimeType(fileName);

    res.status(upstream.status);
    res.setHeader('Content-Type', resolvedType);

    const contentEncoding = upstream.headers.get('content-encoding');
    const contentLength = upstream.headers.get('content-length');
    if (contentLength && !contentEncoding) {
      res.setHeader('Content-Length', contentLength);
    }

    const contentRange = upstream.headers.get('content-range');
    if (contentRange) {
      res.setHeader('Content-Range', contentRange);
    }
    res.setHeader('Accept-Ranges', upstream.headers.get('accept-ranges') || 'bytes');

    if (isDownload) {
      const extMatch = fileName.match(/\.([a-z0-9]+)$/i);
      const ext = extMatch ? extMatch[1].toLowerCase() : 'mp3';
      const safeName = sanitizeAudioFilename(fileName.replace(/\.[^.]+$/, ''), ext);
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    } else {
      res.setHeader('Cache-Control', 'no-store');
    }

    if (req.method === 'HEAD' || !upstream.body) {
      await upstream.body?.cancel().catch(() => {});
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(
      upstream.body as unknown as import('node:stream/web').ReadableStream
    );

    const cleanup = () => {
      nodeStream.destroy();
    };
    req.on('close', cleanup);

    nodeStream.on('error', () => {
      req.off('close', cleanup);
      if (!res.headersSent) res.status(502).end();
      else res.destroy();
    });
    nodeStream.on('end', () => {
      req.off('close', cleanup);
    });
    nodeStream.pipe(res);
  };

  // Issue short-lived in-memory ticket for streaming Google Picker OAuth files via Range requests
  app.post('/api/drive/stream-ticket', (req: Request, res: Response) => {
    const authHeader = req.headers.authorization;
    const token =
      authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      res.status(401).json({ error: 'Missing Drive Bearer token' });
      return;
    }
    pruneDriveTickets();
    const ticket = randomUUID();
    driveStreamTickets.set(ticket, {
      token,
      expiresAt: Date.now() + 15 * 60 * 1000,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ticket });
  });

  // Parse public Google Drive folder without requiring account sign-in
  app.post('/api/drive/public-folder', async (req: Request, res: Response) => {
    const folderUrlOrId = typeof req.body?.folderUrlOrId === 'string' ? req.body.folderUrlOrId : '';
    const customName = typeof req.body?.customName === 'string' ? req.body.customName.trim() : '';
    const folderInfo = extractDriveFolderInfo(folderUrlOrId);
    if (!folderInfo) {
      res.status(400).json({
        error: 'Enter a valid public Google Drive folder URL or Folder ID.',
      });
      return;
    }

    const { folderId, resourceKey } = folderInfo;
    const rkParam = resourceKey ? `&resourcekey=${encodeURIComponent(resourceKey)}` : '';

    try {
      const embeddedUrl = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}${rkParam}#list`;
      const headers = {
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      };

      const { response: resp } = await fetchDriveWithRedirects(embeddedUrl, headers, 'GET');
      const html = await resp.text();
      let files = parsePublicDriveFolderHtml(html);

      let folderName = customName;
      if (!folderName) {
        const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
        if (titleMatch && titleMatch[1]) {
          folderName = titleMatch[1].replace(/\s*-\s*Google Drive\s*$/i, '').trim();
        }
      }

      if (files.length === 0) {
        const fallbackUrl = resourceKey
          ? `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}?usp=sharing&resourcekey=${encodeURIComponent(resourceKey)}`
          : `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}?usp=sharing`;
        const { response: fallbackResp } = await fetchDriveWithRedirects(fallbackUrl, headers, 'GET');
        const fallbackHtml = await fallbackResp.text();
        files = parsePublicDriveFolderHtml(fallbackHtml);
        if (!folderName) {
          const tMatch = fallbackHtml.match(/<title>([^<]+)<\/title>/i);
          if (tMatch && tMatch[1]) {
            folderName = tMatch[1].replace(/\s*-\s*Google Drive\s*$/i, '').trim();
          }
        }
        if (
          files.length === 0 &&
          (fallbackResp.status === 401 ||
            fallbackResp.status === 403 ||
            fallbackHtml.includes('accounts.google.com/ServiceLogin'))
        ) {
          res.status(403).json({
            error:
              'This Google Drive folder is private. Set sharing to "Anyone with the link" to stream without signing in.',
          });
          return;
        }
      }

      if (
        files.length === 0 &&
        (resp.status === 401 || resp.status === 403 || html.includes('accounts.google.com/ServiceLogin'))
      ) {
        // Still allow API key fallback below if public listing was blocked or throttled
      }

      // If HTML scrape yielded 0 files OR hit embeddedfolderview's ~500-item display limit, query paginated Drive API v3 with key rotation
      if ((files.length === 0 || files.length >= 450) && driveApiKeyPool.size > 0) {
        const apiFolderAttempt = await driveApiKeyPool.runWithFallback<{
          folderName?: string;
          files: ParsedPublicDriveFile[];
        }>(async (apiKey) => {
          const rkHdrs: Record<string, string> = resourceKey
            ? { 'X-Goog-Drive-Resource-Keys': `${folderId}/${resourceKey}` }
            : {};

          let apiFolderName = folderName;
          if (!apiFolderName) {
            const metaRes = await fetch(
              `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
                folderId
              )}?fields=name&supportsAllDrives=true&key=${encodeURIComponent(apiKey)}`,
              { headers: rkHdrs }
            );
            if (metaRes.ok) {
              const metaJson = (await metaRes.json()) as { name?: string };
              if (metaJson.name?.trim()) apiFolderName = metaJson.name.trim();
            }
          }

          const safeId = folderId.replace(/[^a-zA-Z0-9_-]/g, '');
          const q = encodeURIComponent(
            `'${safeId}' in parents and trashed = false and (mimeType contains 'audio/' or name contains '.mp3' or name contains '.m4a' or name contains '.wav' or name contains '.flac' or name contains '.ogg' or name contains '.opus' or name contains '.aac')`
          );

          const collected: ParsedPublicDriveFile[] = [];
          const seenIds = new Set<string>();
          let pageToken: string | undefined;

          for (let page = 0; page < 50; page++) {
            const tokenParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
            const listRes = await fetch(
              `https://www.googleapis.com/drive/v3/files?q=${q}&fields=nextPageToken,files(id,name,mimeType,size)&orderBy=name&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true&key=${encodeURIComponent(
                apiKey
              )}${tokenParam}`,
              { headers: rkHdrs }
            );
            if (!listRes.ok) {
              const errText = await listRes.text().catch(() => '');
              return {
                ok: false,
                status: listRes.status,
                errorText: errText,
                rateLimited: isQuotaOrRateLimitResponse(listRes.status, errText),
              };
            }
            const listJson = (await listRes.json()) as {
              nextPageToken?: string;
              files?: Array<{ id?: string; name?: string; mimeType?: string; size?: string }>;
            };
            for (const item of listJson.files ?? []) {
              if (!item.id || !item.name || seenIds.has(item.id)) continue;
              seenIds.add(item.id);
              const { title, artist } = cleanTrackMetadata(item.name);
              const sizeNum = item.size ? Number(item.size) : 0;
              collected.push({
                fileId: item.id,
                fileName: item.name,
                title,
                artist,
                sizeLabel:
                  Number.isFinite(sizeNum) && sizeNum > 0
                    ? `${(sizeNum / (1024 * 1024)).toFixed(1)} MB`
                    : 'Drive Stream',
                mimeType: item.mimeType || guessAudioMimeType(item.name),
              });
            }
            if (!listJson.nextPageToken) break;
            pageToken = listJson.nextPageToken;
          }

          return {
            ok: true,
            value: { folderName: apiFolderName, files: collected },
          };
        });

        if (apiFolderAttempt.ok && apiFolderAttempt.value) {
          if (!folderName && apiFolderAttempt.value.folderName) {
            folderName = apiFolderAttempt.value.folderName;
          }
          if (apiFolderAttempt.value.files.length > files.length) {
            const merged = new Map<string, ParsedPublicDriveFile>();
            for (const f of apiFolderAttempt.value.files) merged.set(f.fileId, f);
            for (const f of files) {
              if (!merged.has(f.fileId)) merged.set(f.fileId, f);
            }
            files = Array.from(merged.values());
          }
        }
      }

      if (
        files.length === 0 &&
        (resp.status === 401 || resp.status === 403 || html.includes('accounts.google.com/ServiceLogin'))
      ) {
        res.status(403).json({
          error:
            'This Google Drive folder is private. Set sharing to "Anyone with the link" to stream without signing in.',
        });
        return;
      }

      res.json({
        folderId,
        folderName: folderName || `Drive Folder ${folderId.slice(0, 6)}`,
        tracks: files.map((file) => {
          const nameParam = `name=${encodeURIComponent(file.fileName)}`;
          return {
            id: `drive-${folderId}-${file.fileId}`,
            title: file.title,
            artist: file.artist,
            album: folderName || 'Drive Folder',
            durationSec: 0,
            fileName: file.fileName,
            sizeLabel: file.sizeLabel,
            mimeType: file.mimeType,
            folderId,
            folderName: folderName || `Drive Folder ${folderId.slice(0, 6)}`,
            streamUrl: `/api/drive/stream/${encodeURIComponent(file.fileId)}?${nameParam}${rkParam}`,
            downloadUrl: `/api/drive/stream/${encodeURIComponent(file.fileId)}?download=1&${nameParam}${rkParam}`,
            sourceType: 'drive-public',
          };
        }),
      });
    } catch (err: unknown) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to reach public Google Drive folder.',
      });
    }
  });

  // Stream or explicitly download a public Google Drive audio file with Range forwarding & zero local disk save
  app.all('/api/drive/stream/:fileId', async (req: Request, res: Response) => {
    if (req.method === 'OPTIONS') {
      applyStreamCorsHeaders(res);
      res.status(204).end();
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }

    const fileId = extractDriveFileId(req.params.fileId || '');
    if (!fileId) {
      res.status(400).json({ error: 'Invalid Google Drive file ID' });
      return;
    }

    const fileName =
      typeof req.query.name === 'string' && req.query.name.trim()
        ? req.query.name.trim()
        : `${fileId}.mp3`;
    const resourceKey =
      typeof req.query.resourcekey === 'string' && req.query.resourcekey.trim()
        ? req.query.resourcekey.trim()
        : undefined;
    const isDownload = req.query.download === '1';

    try {
      const upstream = await resolvePublicDriveUpstream(
        fileId,
        resourceKey,
        req.headers.range,
        req.method as 'GET' | 'HEAD'
      );
      if (!upstream) {
        applyStreamCorsHeaders(res);
        res.status(404).json({
          error: 'Audio file is unavailable or not publicly shared on Google Drive.',
        });
        return;
      }
      await pipeUpstreamAudio(upstream, req, res, fileName, isDownload);
    } catch (err: unknown) {
      applyStreamCorsHeaders(res);
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Drive streaming proxy error',
      });
    }
  });

  // Stream an authenticated Google Picker file via HTTP Range ticket (with automatic public fallback)
  app.all('/api/drive/auth-stream/:fileId', async (req: Request, res: Response) => {
    if (req.method === 'OPTIONS') {
      applyStreamCorsHeaders(res);
      res.status(204).end();
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }

    const fileId = extractDriveFileId(req.params.fileId || '');
    if (!fileId) {
      res.status(400).json({ error: 'Invalid Google Drive file ID' });
      return;
    }

    const fileName =
      typeof req.query.name === 'string' && req.query.name.trim()
        ? req.query.name.trim()
        : `${fileId}.mp3`;
    const isDownload = req.query.download === '1';
    const ticket = typeof req.query.ticket === 'string' ? req.query.ticket.trim() : '';
    const ticketEntry = ticket ? driveStreamTickets.get(ticket) : undefined;
    const token =
      ticketEntry && ticketEntry.expiresAt > Date.now()
        ? ticketEntry.token
        : undefined;

    try {
      if (token) {
        const hdrs: Record<string, string> = {
          Authorization: `Bearer ${token}`,
        };
        if (req.headers.range) {
          hdrs.Range = req.headers.range;
        }
        const upstream = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
          {
            method: req.method,
            headers: hdrs,
            redirect: 'follow',
          }
        );
        if (upstream.ok || upstream.status === 206 || upstream.status === 416) {
          await pipeUpstreamAudio(upstream, req, res, fileName, isDownload);
          return;
        }
        await upstream.body?.cancel().catch(() => {});
      }

      // Automatic fallback for files inside a picked folder when drive.file doesn't cover children directly
      const fallbackUpstream = await resolvePublicDriveUpstream(
        fileId,
        undefined,
        req.headers.range,
        req.method as 'GET' | 'HEAD'
      );
      if (fallbackUpstream) {
        await pipeUpstreamAudio(fallbackUpstream, req, res, fileName, isDownload);
        return;
      }

      applyStreamCorsHeaders(res);
      res.status(token ? 403 : 401).json({
        error: token
          ? 'Drive denied access to this file. Pick the audio file directly or share the folder publicly.'
          : 'Drive session ticket expired. Sign in again to continue streaming.',
      });
    } catch (err: unknown) {
      applyStreamCorsHeaders(res);
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Authenticated Drive stream error',
      });
    }
  });

  // Batch high-quality audio ZIP bundle jobs (Library / Folder / Playlist)
  interface BundleJobRecord {
    bundleId: string;
    workDir: string;
    zipPath: string;
    fileName: string;
    status: 'packing' | 'ready' | 'error' | 'cancelled';
    completed: number;
    failed: number;
    total: number;
    currentTitle: string;
    currentFileName: string;
    failedTracks: string[];
    error?: string;
    cancelled: boolean;
    createdAt: number;
  }

  const bundleJobs = new Map<string, BundleJobRecord>();

  const scheduleBundleCleanup = (bundleId: string) => {
    setTimeout(async () => {
      const rec = bundleJobs.get(bundleId);
      if (!rec) return;
      bundleJobs.delete(bundleId);
      await fsp.rm(rec.workDir, { recursive: true, force: true }).catch(() => {});
    }, 25 * 60 * 1000);
  };

  const resolveTrackToLocalTempFile = async (
    sourceUrl: string,
    destPath: string
  ): Promise<boolean> => {
    const trimmed = (sourceUrl || '').trim();
    if (!trimmed) return false;

    // Case 1: Built-in Orbital Station demo track
    if (trimmed.startsWith('/api/demo-audio/')) {
      const pathPart = trimmed.split('?')[0] || '';
      const trackId = decodeURIComponent(pathPart.slice('/api/demo-audio/'.length));
      const spec = DEMO_TRACK_SPECS.find((t) => t.id === trackId);
      if (!spec) return false;
      const demoFile = await ensureDemoAudioFile(spec);
      await fsp.copyFile(demoFile, destPath);
      return true;
    }

    let upstream: globalThis.Response | null = null;

    // Case 2: Public Google Drive proxy URL
    if (trimmed.startsWith('/api/drive/stream/')) {
      const parsed = new URL(trimmed, 'http://localhost');
      const rawId = decodeURIComponent(parsed.pathname.slice('/api/drive/stream/'.length));
      const fileId = extractDriveFileId(rawId);
      if (!fileId) return false;
      const resourceKey = parsed.searchParams.get('resourcekey') || undefined;
      upstream = await resolvePublicDriveUpstream(fileId, resourceKey, undefined, 'GET');
    } else if (trimmed.startsWith('/api/drive/auth-stream/')) {
      // Case 3: Authenticated Google Picker URL
      const parsed = new URL(trimmed, 'http://localhost');
      const rawId = decodeURIComponent(parsed.pathname.slice('/api/drive/auth-stream/'.length));
      const fileId = extractDriveFileId(rawId);
      if (!fileId) return false;
      const ticket = parsed.searchParams.get('ticket') || '';
      const ticketEntry = ticket ? driveStreamTickets.get(ticket) : undefined;
      const token =
        ticketEntry && ticketEntry.expiresAt > Date.now() ? ticketEntry.token : undefined;
      if (token) {
        const authResp = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
          {
            headers: { Authorization: `Bearer ${token}` },
            redirect: 'follow',
          }
        );
        if (authResp.ok) {
          upstream = authResp;
        } else {
          await authResp.body?.cancel().catch(() => {});
        }
      }
      if (!upstream) {
        upstream = await resolvePublicDriveUpstream(fileId, undefined, undefined, 'GET');
      }
    } else if (/^https?:\/\//i.test(trimmed)) {
      const check = validateMediaUrl(trimmed);
      if (!check.valid) return false;
      const directResp = await fetch(trimmed, { redirect: 'follow' });
      if (directResp.ok) {
        upstream = directResp;
      } else {
        await directResp.body?.cancel().catch(() => {});
      }
    }

    if (!upstream || !upstream.ok || !upstream.body) {
      await upstream?.body?.cancel().catch(() => {});
      return false;
    }

    const cType = (upstream.headers.get('content-type') || '').toLowerCase();
    if (cType.includes('text/html') || cType.includes('application/json')) {
      await upstream.body.cancel().catch(() => {});
      return false;
    }

    const nodeStream = Readable.fromWeb(
      upstream.body as unknown as import('node:stream/web').ReadableStream
    );
    await new Promise<void>((resolve, reject) => {
      const writeStream = fs.createWriteStream(destPath);
      nodeStream.pipe(writeStream);
      nodeStream.on('error', reject);
      writeStream.on('error', reject);
      writeStream.on('finish', resolve);
    });
    const st = await fsp.stat(destPath).catch(() => null);
    return Boolean(st && st.isFile() && st.size > 0);
  };

  app.post('/api/downloads/bundle', async (req: Request, res: Response) => {
    const rawTracks = Array.isArray(req.body?.tracks) ? req.body.tracks : [];
    const requestedFileName =
      typeof req.body?.fileName === 'string' && req.body.fileName.trim()
        ? req.body.fileName.trim()
        : 'Skytunes_Music_HQ.zip';
    const safeZipName = requestedFileName
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .replace(/\.zip$/i, '')
      .slice(0, 90) + '.zip';

    if (rawTracks.length === 0) {
      res.status(400).json({ error: 'No tracks provided for download bundle.' });
      return;
    }

    const sanitizedTracks = rawTracks
      .slice(0, 500)
      .map((item: unknown, idx: number) => {
        const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
        const title = typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim() : `Track ${idx + 1}`;
        const rawFn =
          typeof obj.fileName === 'string' && obj.fileName.trim()
            ? obj.fileName.trim()
            : `${String(idx + 1).padStart(2, '0')} - ${title}.mp3`;
        const cleanFn = rawFn.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || `track-${idx + 1}.mp3`;
        const sourceUrl = typeof obj.sourceUrl === 'string' ? obj.sourceUrl.trim() : '';
        return { title, fileName: cleanFn, sourceUrl };
      })
      .filter((t: { sourceUrl: string }) => Boolean(t.sourceUrl));

    if (sanitizedTracks.length === 0) {
      res.status(400).json({ error: 'No downloadable track URLs found.' });
      return;
    }

    const bundleId = randomUUID();
    const workDir = path.resolve(os.tmpdir(), `skytunes-bundle-${bundleId}`);
    const stagingDir = path.join(workDir, 'files');
    const zipPath = path.join(workDir, safeZipName);

    const record: BundleJobRecord = {
      bundleId,
      workDir,
      zipPath,
      fileName: safeZipName,
      status: 'packing',
      completed: 0,
      failed: 0,
      total: sanitizedTracks.length,
      currentTitle: sanitizedTracks[0].title,
      currentFileName: sanitizedTracks[0].fileName,
      failedTracks: [],
      cancelled: false,
      createdAt: Date.now(),
    };
    bundleJobs.set(bundleId, record);

    res.status(202).json({ bundleId, fileName: safeZipName, total: record.total });

    void (async () => {
      try {
        await fsp.mkdir(stagingDir, { recursive: true });
        const usedNames = new Set<string>();

        for (const item of sanitizedTracks) {
          if (record.cancelled) break;
          record.currentTitle = item.title;
          record.currentFileName = item.fileName;

          let uniqueName = item.fileName;
          const dotIdx = uniqueName.lastIndexOf('.');
          const stem = dotIdx > 0 ? uniqueName.slice(0, dotIdx) : uniqueName;
          const ext = dotIdx > 0 ? uniqueName.slice(dotIdx) : '.mp3';
          let counter = 2;
          while (usedNames.has(uniqueName.toLowerCase())) {
            uniqueName = `${stem} (${counter})${ext}`;
            counter += 1;
          }
          usedNames.add(uniqueName.toLowerCase());

          const destFile = path.resolve(stagingDir, uniqueName);
          if (!destFile.startsWith(stagingDir + path.sep)) {
            record.failed += 1;
            record.failedTracks.push(item.title);
            continue;
          }

          try {
            const ok = await resolveTrackToLocalTempFile(item.sourceUrl, destFile);
            if (ok) {
              record.completed += 1;
            } else {
              record.failed += 1;
              record.failedTracks.push(item.title);
            }
          } catch {
            record.failed += 1;
            record.failedTracks.push(item.title);
          }
        }

        if (record.cancelled) {
          record.status = 'cancelled';
          scheduleBundleCleanup(bundleId);
          return;
        }

        if (record.completed === 0) {
          record.status = 'error';
          record.error = 'None of the selected tracks could be fetched cleanly.';
          scheduleBundleCleanup(bundleId);
          return;
        }

        // Pack uncompressed ZIP_STORED so 100% original high audio quality & fast speed are preserved
        await new Promise<void>((resolve, reject) => {
          const pyZip = `
import os, sys, zipfile
src_dir = sys.argv[1]
out_zip = sys.argv[2]
with zipfile.ZipFile(out_zip, 'w', zipfile.ZIP_STORED, allowZip64=True) as zf:
    for fn in sorted(os.listdir(src_dir)):
        full = os.path.join(src_dir, fn)
        if os.path.isfile(full):
            zf.write(full, fn)
`;
          const proc = spawn('python3', ['-c', pyZip, stagingDir, zipPath], { shell: false });
          proc.on('error', reject);
          proc.on('close', (code) =>
            code === 0 ? resolve() : reject(new Error(`ZIP builder exited with ${code}`))
          );
        });

        await fsp.rm(stagingDir, { recursive: true, force: true }).catch(() => {});
        record.status = 'ready';
      } catch (err: unknown) {
        record.status = 'error';
        record.error = err instanceof Error ? err.message : 'Failed to package download bundle';
      } finally {
        scheduleBundleCleanup(bundleId);
      }
    })();
  });

  app.get('/api/downloads/bundle/:bundleId/status', (req: Request, res: Response) => {
    const rec = bundleJobs.get(req.params.bundleId || '');
    if (!rec) {
      res.status(404).json({ error: 'Download bundle not found or expired' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      bundleId: rec.bundleId,
      status: rec.status,
      completed: rec.completed,
      failed: rec.failed,
      total: rec.total,
      currentTitle: rec.currentTitle,
      currentFileName: rec.currentFileName,
      failedTracks: rec.failedTracks,
      fileName: rec.fileName,
      downloadUrl:
        rec.status === 'ready'
          ? `/api/downloads/bundle/${encodeURIComponent(rec.bundleId)}/file`
          : undefined,
      error: rec.error,
    });
  });

  app.get('/api/downloads/bundle/:bundleId/file', async (req: Request, res: Response) => {
    const rec = bundleJobs.get(req.params.bundleId || '');
    if (!rec || rec.status !== 'ready' || !fs.existsSync(rec.zipPath)) {
      res.status(404).json({ error: 'Download bundle not ready or expired' });
      return;
    }
    const stat = await fsp.stat(rec.zipPath).catch(() => null);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${rec.fileName}"`);
    if (stat) {
      res.setHeader('Content-Length', String(stat.size));
    }
    res.setHeader('Cache-Control', 'no-store');
    fs.createReadStream(rec.zipPath).pipe(res);
  });

  app.post('/api/downloads/bundle/:bundleId/cancel', async (req: Request, res: Response) => {
    const rec = bundleJobs.get(req.params.bundleId || '');
    if (!rec) {
      res.status(404).json({ error: 'Download bundle not found' });
      return;
    }
    rec.cancelled = true;
    rec.status = 'cancelled';
    await fsp.rm(rec.workDir, { recursive: true, force: true }).catch(() => {});
    res.json({ ok: true });
  });

  const converterRouter = express.Router();
  converterRouter.use((req: Request, res: Response, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Auth-Token');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    // Optional server-side auth guard when CONVERTER_AUTH_TOKEN is configured (never required by default)
    const configuredServerToken = process.env.CONVERTER_AUTH_TOKEN;
    if (
      configuredServerToken &&
      !configuredServerToken.includes('MY_CONVERTER_AUTH_TOKEN') &&
      !req.path.startsWith('/server-config')
    ) {
      const authorized = verifyIncomingConverterAuthToken(
        req.headers.authorization,
        req.headers['x-auth-token'] as string | undefined,
        configuredServerToken
      );
      if (!authorized) {
        res.status(401).json({ error: 'Unauthorized converter request (invalid auth token).' });
        return;
      }
    }
    next();
  });

  converterRouter.post('/init', async (_req: Request, res: Response) => {
    const ready = await ensureYtDlpInitialized();
    const snap = getYtDlpSnapshotFast();
    // Kick off silent 24h auto-update check in the background (never blocks response)
    triggerLazyInitAndAutoUpdate(true);
    res.json({
      ok: ready,
      initialized: snap.initialized,
      initializing: snap.initializing,
      version: snap.version,
      lastUpdatedAt: snap.lastUpdatedAt,
      lastUpdatedMs: snap.lastUpdatedMs,
      initDurationMs: snap.initDurationMs,
      error: snap.initError,
    });
  });

  converterRouter.get('/version', async (_req: Request, res: Response) => {
    const [ffmpegAvailable, srvStatus] = await Promise.all([
      checkFfmpegAvailable(),
      getMaskedServerConfigStatus(),
    ]);
    const snap = getYtDlpSnapshotFast();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      version: snap.version,
      ytdlpVersion: snap.version,
      initialized: snap.initialized,
      initializing: snap.initializing,
      latestVersion: null,
      updateAvailable: false,
      mode: 'yt-dlp',
      fallbackEngine: 'ytmate',
      ffmpegAvailable,
      canAutoUpdate: true,
      serverConfigured: srvStatus.configured,
      supportedFormats: ffmpegAvailable
        ? ['mp3', 'm4a', 'flac', 'opus', 'wav']
        : ['m4a', 'opus', 'wav'],
      updatedAt: snap.lastUpdatedAt,
      lastUpdatedAt: snap.lastUpdatedAt,
      lastUpdatedMs: snap.lastUpdatedMs,
      lastUpdateStatus: snap.lastUpdateStatus,
      note: `yt-dlp ${snap.version} + FFmpeg (YTMate fallback active)`,
    });
  });

  converterRouter.get('/server-config', async (_req: Request, res: Response) => {
    const status = await getMaskedServerConfigStatus();
    res.setHeader('Cache-Control', 'no-store');
    res.json(status);
  });

  converterRouter.post('/server-config', async (req: Request, res: Response) => {
    const serverUrl = typeof req.body?.serverUrl === 'string' ? req.body.serverUrl : '';
    const authToken = typeof req.body?.authToken === 'string' ? req.body.authToken : undefined;
    const keepExistingToken = Boolean(req.body?.keepExistingToken);
    const allowPrivateNetwork = process.env.ALLOW_PRIVATE_CONVERTER_RELAY === 'true';

    const result = await saveEncryptedServerConfig(
      { serverUrl, authToken, keepExistingToken },
      undefined,
      { allowPrivateNetwork }
    );
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Invalid server configuration', ...result.status });
      return;
    }
    res.json({ ok: true, ...result.status });
  });

  converterRouter.delete('/server-config', async (_req: Request, res: Response) => {
    await clearEncryptedServerConfig();
    res.json({
      ok: true,
      configured: false,
      serverUrl: '',
      hasAuthToken: false,
      maskedToken: '',
    });
  });

  converterRouter.post('/server-test', async (req: Request, res: Response) => {
    const stored = await loadEncryptedServerConfig();
    const rawUrl = typeof req.body?.serverUrl === 'string' ? req.body.serverUrl.trim() : '';
    const rawToken = typeof req.body?.authToken === 'string' ? req.body.authToken : undefined;
    const targetUrl = rawUrl || stored?.serverUrl || '';
    const targetToken = rawToken !== undefined && rawToken !== '' ? rawToken : stored?.authToken || '';
    const allowPrivateNetwork = process.env.ALLOW_PRIVATE_CONVERTER_RELAY === 'true';

    const testResult = await testConverterServerConnection(
      { serverUrl: targetUrl, authToken: targetToken },
      { allowPrivateNetwork }
    );
    res.status(testResult.ok ? 200 : 200).json(testResult);
  });

  converterRouter.post('/update', async (_req: Request, res: Response) => {
    const result = await updateYtDlpNow();
    res.status(result.ok ? 200 : 502).json({
      ...result,
      mode: 'yt-dlp',
    });
  });

  converterRouter.post('/inspect', async (req: Request, res: Response) => {
    const url = typeof req.body?.url === 'string' ? req.body.url : '';
    const cookies = typeof req.body?.cookies === 'string' ? req.body.cookies : undefined;
    if (cookies && cookies.trim()) {
      void saveEncryptedCookies(cookies);
    }
    const check = validateMediaUrl(url);
    if (!check.valid || !check.normalizedUrl) {
      res.status(400).json({ error: check.reason || 'Invalid URL' });
      return;
    }

    try {
      const info = await inspectUrlWithYtDlp(check.normalizedUrl, cookies);
      res.json(info);
    } catch (ytErr: unknown) {
      try {
        const fallbackInfo = await inspectMediaSource(check.normalizedUrl, cookies);
        res.json(fallbackInfo);
      } catch (fbErr: unknown) {
        res.status(422).json({
          error:
            ytErr instanceof Error
              ? ytErr.message
              : fbErr instanceof Error
                ? fbErr.message
                : 'Unable to inspect media URL.',
        });
      }
    }
  });

  converterRouter.post('/jobs', async (req: Request, res: Response) => {
    const url = typeof req.body?.url === 'string' ? req.body.url : '';
    const rawUrls = Array.isArray(req.body?.urls) ? (req.body.urls as unknown[]) : null;
    const cookies = typeof req.body?.cookies === 'string' ? req.body.cookies : undefined;
    if (cookies && cookies.trim()) {
      void saveEncryptedCookies(cookies);
    }

    let normalizedSourceUrl = '';
    const prebuiltItems: YtDlpTrackItem[] = [];

    if (rawUrls && rawUrls.length > 0) {
      for (const candidate of rawUrls.slice(0, 350)) {
        if (typeof candidate !== 'string') continue;
        const cCheck = validateMediaUrl(candidate);
        if (!cCheck.valid || !cCheck.normalizedUrl) {
          res.status(400).json({ error: cCheck.reason || 'Invalid URL in queue' });
          return;
        }
        prebuiltItems.push({
          index: prebuiltItems.length + 1,
          title: `Track ${prebuiltItems.length + 1}`,
          url: cCheck.normalizedUrl,
          status: 'queued',
          percent: 0,
          speed: '0 B/s',
          eta: '--:--',
        });
      }
      if (prebuiltItems.length === 0) {
        res.status(400).json({ error: 'Provide at least one valid URL.' });
        return;
      }
      normalizedSourceUrl = prebuiltItems[0].url;
    } else {
      const check = validateMediaUrl(url);
      if (!check.valid || !check.normalizedUrl) {
        res.status(400).json({ error: check.reason || 'Invalid URL' });
        return;
      }
      normalizedSourceUrl = check.normalizedUrl;
    }

    const { fmt, kbps } = getValidatedFormats(req.body?.format, req.body?.bitrate);
    const destination =
      req.body?.destination === 'google-drive' ? 'google-drive' : 'direct-download';
    const targetFolderId =
      typeof req.body?.targetFolderId === 'string' ? req.body.targetFolderId.trim() : undefined;
    const targetFolderName =
      typeof req.body?.targetFolderName === 'string' ? req.body.targetFolderName.trim() : undefined;
    const embedMetadata = req.body?.embedMetadata !== false;
    const normalizeAudio = Boolean(req.body?.normalizeAudio);
    const existingRaw = Array.isArray(req.body?.existingFileNames)
      ? (req.body.existingFileNames as unknown[])
      : [];
    const existingFileNames = new Set(
      existingRaw
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        .map((v) => v.trim().toLowerCase())
    );

    const authHeader = req.headers.authorization;
    const accessToken =
      authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;

    if (destination === 'google-drive' && !accessToken) {
      res.status(401).json({
        error: 'Sign in with Google Drive first to save converted files directly into your Drive folder.',
      });
      return;
    }

    const srvStatus = await getMaskedServerConfigStatus();
    const jobId = randomUUID();
    const workDir = path.resolve(JOBS_ROOT, jobId);
    const job: YtDlpBatchJob = {
      jobId,
      sourceUrl: normalizedSourceUrl,
      format: fmt,
      bitrate: kbps,
      destination,
      targetFolderId,
      targetFolderName,
      status: 'resolving',
      overallPercent: 0,
      currentSpeed: '0 B/s',
      currentIndex: 0,
      consecutiveServerFailures: 0,
      phoneOnlyRemainder: false,
      serverConfigured: srvStatus.configured,
      stageLabel: 'Initializing yt-dlp conversion engine...',
      items: prebuiltItems,
    };

    const jobOpts = { embedMetadata, normalizeAudio, accessToken, cookies };
    const record: InternalJobRecord = {
      job,
      workDir,
      clients: new Set<Response>(),
      filesByIndex: new Map(),
      cancelled: false,
      paused: false,
      existingFileNames,
      options: jobOpts,
    };
    activeJobs.set(jobId, record);

    void runConversionJob(record, jobOpts, false);

    res.status(202).json(job);
  });

  converterRouter.post(
    '/upload',
    express.raw({ type: '*/*', limit: '250mb' }),
    async (req: Request, res: Response) => {
      const fileBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (fileBuf.length < 128) {
        res.status(400).json({ error: 'Uploaded video or audio file is empty.' });
        return;
      }

      const rawName = decodeURIComponent(
        String(req.headers['x-skytunes-filename'] || req.query.filename || 'uploaded-video.mp4')
      );
      const { fmt, kbps } = getValidatedFormats(
        req.headers['x-skytunes-format'] || req.query.format,
        req.headers['x-skytunes-bitrate'] || req.query.bitrate
      );
      const destination =
        (req.headers['x-skytunes-destination'] || req.query.destination) === 'google-drive'
          ? 'google-drive'
          : 'direct-download';
      const targetFolderId = decodeURIComponent(
        String(req.headers['x-skytunes-folder-id'] || req.query.targetFolderId || '')
      ).trim() || undefined;
      const targetFolderName = decodeURIComponent(
        String(req.headers['x-skytunes-folder-name'] || req.query.targetFolderName || '')
      ).trim() || undefined;
      const embedMetadata = String(req.headers['x-skytunes-metadata'] ?? 'true') !== 'false';
      const normalizeAudio = String(req.headers['x-skytunes-normalize'] ?? 'false') === 'true';

      const authHeader = req.headers.authorization;
      const accessToken =
        authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;

      if (destination === 'google-drive' && !accessToken) {
        res.status(401).json({
          error: 'Sign in with Google Drive first or switch destination to Direct Browser Save.',
        });
        return;
      }

      const extMatch = rawName.toLowerCase().match(/\.([a-z0-9]{2,5})$/);
      const rawExt = extMatch ? extMatch[1] : 'mp4';
      const baseTitle = rawName.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_]+/g, ' ').trim() || 'Uploaded Media';

      const jobId = randomUUID();
      const workDir = path.resolve(JOBS_ROOT, jobId);
      await fsp.mkdir(workDir, { recursive: true });
      const rawInputPath = path.join(workDir, `001_upload.${rawExt}`);
      await fsp.writeFile(rawInputPath, fileBuf);

      const job: YtDlpBatchJob = {
        jobId,
        sourceUrl: `local://${rawName}`,
        format: fmt,
        bitrate: kbps,
        destination,
        targetFolderId,
        targetFolderName,
        status: 'running',
        overallPercent: 25,
        currentSpeed: 'Local File',
        stageLabel: `Converting ${baseTitle} to ${fmt.toUpperCase()} ${kbps}kbps...`,
        items: [
          {
            index: 1,
            title: baseTitle,
            url: `local://${rawName}`,
            status: 'converting',
            percent: 25,
            speed: 'Local File',
            eta: '00:02',
            pathUsed: 'phone',
          },
        ],
      };

      const record: InternalJobRecord = {
        job,
        workDir,
        clients: new Set<Response>(),
        filesByIndex: new Map(),
        cancelled: false,
        paused: false,
        existingFileNames: new Set(),
        options: { embedMetadata, normalizeAudio, accessToken },
      };
      activeJobs.set(jobId, record);

      void (async () => {
        const startedMs = Date.now();
        try {
          const item = job.items[0];
          const hasFfmpeg = await checkFfmpegAvailable();
          let finalFormat = job.format;
          let finalFilePath = rawInputPath;

          if (hasFfmpeg) {
            finalFilePath = path.join(workDir, `001_converted.${job.format}`);
            await transcodeWithFfmpeg({
              inputPath: rawInputPath,
              outputPath: finalFilePath,
              format: job.format,
              bitrate: job.bitrate,
              title: baseTitle,
              embedMetadata,
              normalizeAudio,
              isCancelled: () => record.cancelled,
              onChildProcess: (proc) => {
                record.process = proc;
              },
              onConvertProgress: (convPct) => {
                item.percent = Math.min(95, 25 + Math.round(convPct * 0.7));
                job.overallPercent = Math.round(item.percent);
                broadcastJobUpdate(record);
              },
            });
          } else if (rawExt !== job.format) {
            finalFormat = rawExt as YtDlpFormat;
            item.actualFormat = rawExt;
          }

          const audioCheck = await verifyAudioFileOnDisk(finalFilePath, finalFormat);
          if (!audioCheck.ok) {
            throw new Error(audioCheck.reason || 'Local converted output failed real-audio validation');
          }

          const cleanName = sanitizeAudioFilename(baseTitle, finalFormat);
          const mimeType = guessAudioMimeType(cleanName);
          record.filesByIndex.set(1, {
            filePath: finalFilePath,
            fileName: cleanName,
            mimeType,
          });
          item.fileName = cleanName;
          item.actualFormat = finalFormat;
          item.downloadReadyUrl = `/api/converter/jobs/${jobId}/file/1`;

          if (job.destination === 'google-drive' && accessToken) {
            item.status = 'uploading';
            item.percent = 95;
            job.stageLabel = `Uploading ${cleanName} to Google Drive...`;
            broadcastJobUpdate(record);
            const uploaded = await uploadFileToGoogleDrive(
              finalFilePath,
              cleanName,
              mimeType,
              accessToken,
              job.targetFolderId,
              job.targetFolderName
            );
            item.driveFileId = uploaded.id;
            item.driveWebLink = uploaded.webViewLink;
            await fsp.rm(finalFilePath, { force: true }).catch(() => {});
            record.filesByIndex.delete(1);
          }

          item.status = 'completed';
          item.percent = 100;
          item.pathUsed = 'phone';
          item.durationMs = Math.max(1, Date.now() - startedMs);
          job.status = 'completed';
          job.overallPercent = 100;
          job.currentSpeed = '0 B/s';
          job.stageLabel = `Conversion complete: ${cleanName} ready`;
          broadcastJobUpdate(record);
        } catch (err: unknown) {
          if (!record.cancelled) {
            const msg = err instanceof Error ? err.message : 'Local file conversion failed';
            job.items[0].status = 'error';
            job.items[0].error = msg;
            job.items[0].durationMs = Math.max(1, Date.now() - startedMs);
            job.status = 'error';
            job.error = msg;
            job.stageLabel = msg;
            broadcastJobUpdate(record);
          }
        } finally {
          record.process = undefined;
          scheduleJobCleanup(jobId);
        }
      })();

      res.status(202).json(job);
    }
  );

  converterRouter.get('/jobs/:jobId', (req: Request, res: Response) => {
    const rec = activeJobs.get(req.params.jobId || '');
    if (!rec) {
      res.status(404).json({ error: 'Conversion job not found' });
      return;
    }
    res.json(rec.job);
  });

  converterRouter.get('/jobs/:jobId/events', (req: Request, res: Response) => {
    const rec = activeJobs.get(req.params.jobId || '');
    if (!rec) {
      res.status(404).json({ error: 'Conversion job not found' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    rec.clients.add(res);
    res.write(`data: ${JSON.stringify(rec.job)}\n\n`);

    req.on('close', () => {
      rec.clients.delete(res);
    });
  });

  converterRouter.get('/jobs/:jobId/file/:index', async (req: Request, res: Response) => {
    const rec = activeJobs.get(req.params.jobId || '');
    const index = Number(req.params.index);
    if (!rec || !Number.isFinite(index)) {
      res.status(404).json({ error: 'Converted file not found' });
      return;
    }

    const entry = rec.filesByIndex.get(index);
    if (!entry || !fs.existsSync(entry.filePath)) {
      res.status(404).json({ error: 'File expired or already uploaded' });
      return;
    }

    const safeAsciiName = entry.fileName.replace(/[^\x20-\x7E]/g, '_');
    const safeUtf8Name = encodeURIComponent(entry.fileName);
    res.setHeader('Content-Type', entry.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${safeAsciiName}"; filename*=UTF-8''${safeUtf8Name}`);
    res.setHeader('Content-Length', fs.statSync(entry.filePath).size);
    fs.createReadStream(entry.filePath).pipe(res);
  });

  converterRouter.post('/jobs/:jobId/pause', (req: Request, res: Response) => {
    const rec = activeJobs.get(req.params.jobId || '');
    if (!rec) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }
    if (rec.job.status === 'completed' || rec.job.status === 'cancelled' || rec.job.status === 'error') {
      res.json(rec.job);
      return;
    }
    rec.paused = true;
    rec.job.status = 'paused';
    rec.job.currentSpeed = 'Paused';
    const curIdx = rec.job.currentIndex ?? 0;
    const total = rec.job.items.length || 1;
    rec.job.stageLabel = `Paused at Song ${Math.min(curIdx + 1, total)} of ${total}`;
    if (rec.process) {
      rec.process.kill('SIGTERM');
    }
    broadcastJobUpdate(rec);
    res.json(rec.job);
  });

  converterRouter.post('/jobs/:jobId/resume', (req: Request, res: Response) => {
    const rec = activeJobs.get(req.params.jobId || '');
    if (!rec) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }
    if (rec.cancelled) {
      res.status(409).json({ error: 'Cancelled jobs cannot be resumed' });
      return;
    }
    if (rec.job.status !== 'paused') {
      res.json(rec.job);
      return;
    }
    rec.paused = false;
    rec.job.status = 'running';
    const curIdx = rec.job.currentIndex ?? 0;
    const total = rec.job.items.length || 1;
    rec.job.stageLabel = `Resuming Song ${Math.min(curIdx + 1, total)} of ${total}...`;
    broadcastJobUpdate(rec);
    void runConversionJob(rec, rec.options, rec.job.items.length > 0);
    res.json(rec.job);
  });

  converterRouter.post('/jobs/:jobId/cancel', async (req: Request, res: Response) => {
    const rec = activeJobs.get(req.params.jobId || '');
    if (!rec) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }

    rec.cancelled = true;
    rec.paused = false;
    rec.job.status = 'cancelled';
    rec.job.stageLabel = 'Conversion cancelled';
    if (rec.process) {
      rec.process.kill('SIGTERM');
    }
    broadcastJobUpdate(rec);
    await fsp.rm(rec.workDir, { recursive: true, force: true }).catch(() => {});
    res.json({ ok: true });
  });

  app.use('/api/converter', converterRouter);
  app.use('/api/ytdlp', converterRouter);

  interface LrcLibRecord {
    id?: number;
    trackName?: string;
    artistName?: string;
    albumName?: string;
    duration?: number;
    instrumental?: boolean;
    plainLyrics?: string;
    syncedLyrics?: string;
  }
  const lyricsCache = new Map<string, { data: LyricsResult; expiresAt: number }>();

  app.get('/api/lyrics', async (req: Request, res: Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    const rawTrack = typeof req.query.track_name === 'string' ? req.query.track_name.trim() : '';
    const rawArtist = typeof req.query.artist_name === 'string' ? req.query.artist_name.trim() : '';
    const rawAlbum = typeof req.query.album_name === 'string' ? req.query.album_name.trim() : '';
    const rawQuery = typeof req.query.raw_query === 'string' ? req.query.raw_query.trim() : '';
    const rawDur = Number(req.query.duration || 0);

    if (!rawTrack && !rawQuery) {
      res.status(400).json({ error: 'track_name is required' });
      return;
    }

    const { title: cleanTrack, artist: cleanArtist } = splitEmbeddedArtistTitle(
      rawTrack || rawQuery,
      rawArtist,
      rawAlbum
    );

    const cacheKey = `${cleanTrack.toLowerCase()}::${cleanArtist.toLowerCase()}::${rawQuery.toLowerCase()}::${Math.round(rawDur || 0)}`;
    const cached = lyricsCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.data);
      return;
    }

    const headers = {
      'User-Agent': 'Skytunes/1.6.0 (https://skytunes.app)',
      Accept: 'application/json',
    };

    let matched: LrcLibCandidate | null = null;
    try {
      // Stage 1: exact /api/get when artist is known
      if (cleanArtist) {
        const getUrl = new URL('https://lrclib.net/api/get');
        getUrl.searchParams.set('track_name', cleanTrack);
        getUrl.searchParams.set('artist_name', cleanArtist);
        if (rawAlbum && !/(?:folder|drive|downloads|archive)/i.test(rawAlbum)) {
          getUrl.searchParams.set('album_name', rawAlbum);
        }
        if (Number.isFinite(rawDur) && rawDur > 5) {
          getUrl.searchParams.set('duration', String(Math.round(rawDur)));
        }
        const getResp = await fetch(getUrl.toString(), { headers });
        if (getResp.ok) {
          const exact = (await getResp.json()) as LrcLibCandidate;
          if (exact && (exact.syncedLyrics || exact.plainLyrics || exact.instrumental)) {
            matched = exact;
          }
        }
      }

      // Stage 2: progressive search queries (raw manual query -> artist+title -> title-only -> core keywords)
      if (!matched) {
        const baseQueries = buildLyricsSearchFallbacks(cleanTrack, cleanArtist);
        const queries =
          rawQuery && !baseQueries.some((q) => q.toLowerCase() === rawQuery.toLowerCase())
            ? [rawQuery, ...baseQueries]
            : baseQueries;
        const aggregated: LrcLibCandidate[] = [];
        for (const q of queries) {
          const searchUrl = new URL('https://lrclib.net/api/search');
          searchUrl.searchParams.set('q', q);
          const searchResp = await fetch(searchUrl.toString(), { headers });
          if (searchResp.ok) {
            const list = (await searchResp.json()) as LrcLibCandidate[];
            if (Array.isArray(list) && list.length > 0) {
              aggregated.push(...list);
              const candidate = pickBestLrcLibMatch(aggregated, cleanTrack, cleanArtist, rawDur);
              if (candidate) {
                matched = candidate;
                // Stop early if synced lyrics already found on a strong match
                if (candidate.syncedLyrics) break;
              }
            }
          }
        }
        if (!matched && aggregated.length > 0) {
          matched = pickBestLrcLibMatch(aggregated, cleanTrack, cleanArtist, rawDur);
        }
      }

      const syncedLines = matched?.syncedLyrics ? parseLrcLyrics(matched.syncedLyrics) : [];
      const plainLyrics = (matched?.plainLyrics || '').trim();
      const result: LyricsResult = {
        found: Boolean(matched && (syncedLines.length > 0 || plainLyrics.length > 0 || matched.instrumental)),
        trackName: matched?.trackName || cleanTrack,
        artistName: matched?.artistName || cleanArtist || 'Unknown Artist',
        syncedLines,
        plainLyrics,
        instrumental: Boolean(matched?.instrumental),
        source: 'lrclib',
      };

      lyricsCache.set(cacheKey, {
        data: result,
        expiresAt: Date.now() + 30 * 60 * 1000,
      });
      res.json(result);
    } catch {
      res.json({
        found: false,
        trackName: cleanTrack,
        artistName: cleanArtist || 'Unknown Artist',
        syncedLines: [],
        plainLyrics: '',
        source: 'lrclib',
      } satisfies LyricsResult);
    }
  });

  const resolveServerLocalAudioHeaderBytes = async (
    rawStreamUrl: string
  ): Promise<Uint8Array | null> => {
    const trimmed = (rawStreamUrl || '').trim();
    if (!trimmed) return null;
    try {
      const parsedUrl = new URL(trimmed, 'http://localhost');
      const pathPart = parsedUrl.pathname;
      if (pathPart.startsWith('/api/demo-audio/')) {
        const trackId = decodeURIComponent(pathPart.slice('/api/demo-audio/'.length));
        const spec = DEMO_TRACK_SPECS.find((t) => t.id === trackId);
        if (!spec) return null;
        const filePath = await ensureDemoAudioFile(spec);
        const fh = await fsp.open(filePath, 'r');
        try {
          const stat = await fh.stat();
          const headLen = Math.min(262144, stat.size);
          const headBuf = Buffer.alloc(headLen);
          await fh.read(headBuf, 0, headLen, 0);
          return new Uint8Array(headBuf);
        } finally {
          await fh.close();
        }
      }
      if (pathPart.startsWith('/api/drive/stream/')) {
        const fileId = extractDriveFileId(
          decodeURIComponent(pathPart.slice('/api/drive/stream/'.length))
        );
        if (!fileId) return null;
        const rk = parsedUrl.searchParams.get('resourcekey') || undefined;
        const upstream = await resolvePublicDriveUpstream(
          fileId,
          rk,
          'bytes=0-262143',
          'GET'
        );
        if (!upstream || !upstream.body) return null;
        const reader = upstream.body.getReader();
        const chunks: Uint8Array[] = [];
        let total = 0;
        while (total < 262144) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          chunks.push(value);
          total += value.byteLength;
        }
        await reader.cancel().catch(() => {});
        const merged = new Uint8Array(total);
        let offset = 0;
        for (const c of chunks) {
          merged.set(c, offset);
          offset += c.byteLength;
        }
        return merged;
      }
    } catch {
      return null;
    }
    return null;
  };

  app.get('/api/artwork/stats', (_req: Request, res: Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
    res.json(getServerArtworkCacheStats());
  });

  app.all('/api/artwork/image', async (req: Request, res: Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }
    const title = typeof req.query.title === 'string' ? req.query.title : '';
    const artist = typeof req.query.artist === 'string' ? req.query.artist : '';
    const album = typeof req.query.album === 'string' ? req.query.album : '';
    const fileName = typeof req.query.fileName === 'string' ? req.query.fileName : '';
    const streamUrl = typeof req.query.streamUrl === 'string' ? req.query.streamUrl : '';
    const requestedSize = normalizeServerArtworkSize(req.query.size);
    const thumbMode = req.query.thumb === '1' || requestedSize <= 256;

    try {
      const record = await resolveAndCacheArtwork({
        title,
        artist,
        album,
        fileName,
        streamUrl,
        thumbMode,
        localAudioResolver: resolveServerLocalAudioHeaderBytes,
      });
      const payload = await readSizedArtworkBytes(record, requestedSize);
      if (!payload || payload.bytes.length === 0) {
        res.status(500).end();
        return;
      }
      res.setHeader('Content-Type', payload.mimeType);
      res.setHeader('Content-Length', String(payload.bytes.byteLength));
      res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
      res.setHeader('X-Skytunes-Artwork-Source', record.source);
      res.setHeader('X-Skytunes-Artwork-Cached', record.cached ? '1' : '0');
      res.setHeader('X-Skytunes-Artwork-Width', String(payload.width));
      res.setHeader('X-Skytunes-Artwork-Height', String(payload.height));
      res.setHeader('X-Skytunes-Artwork-Size', String(requestedSize));
      res.setHeader('X-Skytunes-Artwork-Color', record.dominantColor);
      res.setHeader('X-Skytunes-Artwork-Key', record.hashHex);
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      res.send(Buffer.from(payload.bytes));
    } catch {
      res.status(500).json({ error: 'Failed to resolve artwork image' });
    }
  });

  app.post('/api/artwork/resolve', async (req: Request, res: Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    try {
      const rawItems = Array.isArray(req.body?.items)
        ? req.body.items
        : [req.body || {}];
      const items = rawItems.slice(0, 20);
      const results = await Promise.all(
        items.map(async (item: Record<string, unknown>) => {
          const title = typeof item?.title === 'string' ? item.title : '';
          const artist = typeof item?.artist === 'string' ? item.artist : '';
          const album = typeof item?.album === 'string' ? item.album : '';
          const fileName = typeof item?.fileName === 'string' ? item.fileName : '';
          const streamUrl = typeof item?.streamUrl === 'string' ? item.streamUrl : '';
          const trackId = typeof item?.trackId === 'string' ? item.trackId : undefined;
          const record = await resolveAndCacheArtwork({
            title,
            artist,
            album,
            fileName,
            streamUrl,
            localAudioResolver: resolveServerLocalAudioHeaderBytes,
          });
          return {
            trackId,
            title: record.title,
            artist: record.artist,
            album: record.album,
            tagSource: record.tagSource,
            source: record.source,
            width: record.width,
            height: record.height,
            dominantColor: record.dominantColor,
            cacheKey: record.cacheKey,
            hashHex: record.hashHex,
            cached: Boolean(record.cached),
            artworkUrl: buildArtworkImageUrl({
              title: record.title,
              artist: record.artist,
              album: record.album,
              fileName,
              streamUrl,
              trackId,
            }),
          };
        })
      );
      res.json(Array.isArray(req.body?.items) ? { results } : results[0]);
    } catch {
      res.status(500).json({ error: 'Artwork resolution failed' });
    }
  });

  app.get('/api/cast/network-info', (_req: Request, res: Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    const ifaces = os.networkInterfaces();
    const addresses: string[] = [];
    for (const items of Object.values(ifaces)) {
      if (!items) continue;
      for (const info of items) {
        if (info.family === 'IPv4' && !info.internal && info.address) {
          addresses.push(info.address);
        }
      }
    }
    res.json({
      port: PORT,
      addresses,
      primaryUrl: addresses[0] ? `http://${addresses[0]}:${PORT}` : `http://localhost:${PORT}`,
    });
  });

  const httpServer = http.createServer(app);

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    // HMR and WS are intentionally disabled in dev middleware mode; serve a clean
    // client runtime shim so CSS/module helpers work without failing WebSocket probes.
    app.get('/@vite/client', (_req: Request, res: Response) => {
      res.type('application/javascript');
      res.send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    prune() {},
    dispose() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) {
  return url;
}
export class ErrorOverlay {}
`);
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const shutdown = () => {
    httpServer.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.warn(`[Skytunes] Port ${PORT} already bound by an existing instance; exiting cleanly for supervisor.`);
      process.exit(0);
    } else {
      console.error('[Skytunes] Server error:', err);
      process.exit(1);
    }
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Skytunes server listening on http://0.0.0.0:${PORT}`);
  });
}

createApp().catch((err) => {
  console.error('Failed to start Skytunes server:', err);
  process.exit(1);
});
