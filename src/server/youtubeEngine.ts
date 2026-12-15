import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { YtDlpBitrate, YtDlpFormat, YtDlpTrackItem } from '../types/skytunes.ts';
import {
  CONVERTER_CHUNK_SIZE_BYTES,
  MAX_CDN_403_RETRIES,
  buildFfmpegConversionArgs,
  buildYtmateConvertRequestUrl,
  extractInitialJsonObject,
  extractPlaylistEntriesFromJson,
  extractPlaylistTitleFromJson,
  formatEtaSec,
  formatSpeedBps,
  formatYouTubeBotGateError,
  getRetryBackoffMs,
  isStreamContainerCompatibleForResume,
  parseYtmateBootstrapConfig,
  selectBestAudioStream,
  type YtmateBootstrapConfig,
} from '../utils/youtubeEngine.ts';
import { extractYouTubeIds, parseCookieInput } from '../utils/ytdlpParser.ts';
import {
  createYouTubeApiKeyPoolFromEnv,
  isQuotaOrRateLimitResponse,
} from './apiKeyPool.ts';

export const ENGINE_BASE_VERSION = '3.1.0';
export const youtubeApiKeyPool = createYouTubeApiKeyPoolFromEnv();

const WEB_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

function getDefaultSecretsDir(): string {
  const base = process.env.SKYTUNES_DATA_DIR || path.join(os.homedir(), '.skytunes');
  return path.join(base, 'engine-secrets');
}

async function getOrCreateCookieKey(secretsDir: string): Promise<Buffer> {
  await fsp.mkdir(secretsDir, { recursive: true, mode: 0o700 });
  const keyPath = path.join(secretsDir, 'cookie.key');
  try {
    const existing = await fsp.readFile(keyPath);
    if (existing.length === 32) {
      return existing;
    }
  } catch {
    // create new key
  }
  const key = crypto.randomBytes(32);
  await fsp.writeFile(keyPath, key, { mode: 0o600 });
  return key;
}

export async function saveEncryptedCookies(
  rawCookies: string,
  secretsDir = getDefaultSecretsDir()
): Promise<boolean> {
  const normalized = parseCookieInput(rawCookies);
  if (!normalized) return false;
  try {
    const key = await getOrCreateCookieKey(secretsDir);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([
      cipher.update(normalized, 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    const payload = JSON.stringify({
      v: 1,
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      data: encrypted.toString('base64'),
      updatedAt: Date.now(),
    });
    await fsp.writeFile(path.join(secretsDir, 'cookies.enc'), payload, {
      mode: 0o600,
    });
    return true;
  } catch {
    return false;
  }
}

export async function loadEncryptedCookies(
  secretsDir = getDefaultSecretsDir()
): Promise<string> {
  try {
    const keyPath = path.join(secretsDir, 'cookie.key');
    const encPath = path.join(secretsDir, 'cookies.enc');
    const [key, rawPayload] = await Promise.all([
      fsp.readFile(keyPath),
      fsp.readFile(encPath, 'utf8'),
    ]);
    if (key.length !== 32) return '';
    const parsed = JSON.parse(rawPayload) as {
      iv?: string;
      tag?: string;
      data?: string;
    };
    if (!parsed.iv || !parsed.tag || !parsed.data) return '';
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
    return parseCookieInput(decrypted.toString('utf8'));
  } catch {
    return '';
  }
}

interface InnertubeClientProfile {
  name: string;
  clientName: string;
  clientVersion: string;
  clientId: string;
  userAgent: string;
  osName?: string;
  osVersion?: string;
  deviceMake?: string;
  deviceModel?: string;
  androidSdkVersion?: number;
  isThirdPartyEmbed?: boolean;
}

// Primary no-cookie InnerTube clients:
// ANDROID_VR (Quest 3) returns direct unencrypted audio adaptiveFormats without sign-in or cipher/PO-token blocking.
const DEFAULT_CLIENTS: InnertubeClientProfile[] = [
  {
    name: 'ANDROID_VR_1.61',
    clientName: 'ANDROID_VR',
    clientVersion: '1.61.48',
    clientId: '28',
    userAgent:
      'com.google.android.apps.youtube.vr.oculus/1.61.48 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
    osName: 'Android',
    osVersion: '12L',
    deviceMake: 'Oculus',
    deviceModel: 'Quest 3',
    androidSdkVersion: 32,
  },
  {
    name: 'ANDROID_VR',
    clientName: 'ANDROID_VR',
    clientVersion: '1.60.19',
    clientId: '28',
    userAgent:
      'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
    osName: 'Android',
    osVersion: '12L',
    deviceMake: 'Oculus',
    deviceModel: 'Quest 3',
    androidSdkVersion: 32,
  },
  {
    name: 'IOS',
    clientName: 'IOS',
    clientVersion: '20.10.4',
    clientId: '5',
    userAgent: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X)',
    osName: 'iPhone',
    osVersion: '18.3.2.22D82',
    deviceMake: 'Apple',
    deviceModel: 'iPhone16,2',
  },
  {
    name: 'ANDROID',
    clientName: 'ANDROID',
    clientVersion: '20.10.38',
    clientId: '3',
    userAgent: 'com.google.android.youtube/20.10.38 (Linux; U; Android 14; en_US; Pixel 8) gzip',
    osName: 'Android',
    osVersion: '14',
    androidSdkVersion: 34,
  },
];

interface EngineSignatureState {
  version: string;
  webClientVersion: string;
  visitorData: string;
  anonymousCookies: string;
  ytmateMirrors: string[];
  signatureUpdatedAt: string;
}

const engineState: EngineSignatureState = {
  version: ENGINE_BASE_VERSION,
  webClientVersion: '2.20250312.01.00',
  visitorData: '',
  anonymousCookies: '',
  ytmateMirrors: ['https://y2mate.nu/', 'https://ytmp3.as/'],
  signatureUpdatedAt: new Date().toISOString(),
};

const YTMATE_ENTRY_URLS = ['https://y2mate.nu/', 'https://ytmp3.as/'];
let ytmateConfigsCache: { configs: YtmateBootstrapConfig[]; expiresAt: number } | null = null;

export interface ResolvedVideoSource {
  videoId?: string;
  clientType?: string;
  title: string;
  author?: string;
  durationSec?: number;
  streamUrl: string;
  mimeType: string;
  userAgent: string;
  referer?: string;
  origin?: string;
}

export interface InspectedSourceResult {
  title: string;
  isPlaylist: boolean;
  entries: YtDlpTrackItem[];
}

export async function checkFfmpegAvailable(): Promise<boolean> {
  return new Promise((resolve) => {
    const proc = spawn('ffmpeg', ['-version'], { shell: false });
    proc.on('error', () => resolve(false));
    proc.on('close', (code) => resolve(code === 0));
  });
}

export function getEngineState(): EngineSignatureState {
  return { ...engineState };
}

async function fetchYtmateMirrorConfig(entryUrl: string): Promise<YtmateBootstrapConfig | null> {
  try {
    const homeRes = await fetch(entryUrl, {
      headers: {
        'User-Agent': WEB_UA,
        'Accept-Language': 'en-US,en;q=0.9',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(9000),
    });
    if (!homeRes.ok) return null;

    const finalOrigin = new URL(homeRes.url).origin;
    const html = await homeRes.text();
    const scriptMatches = Array.from(
      html.matchAll(/<script[^>]+src=['"]([^'"]+\.js(?:\?[^'"]*)?)['"]/gi)
    );

    for (const m of scriptMatches) {
      const scriptSrc = m[1];
      if (!scriptSrc || scriptSrc.includes('googletagmanager')) continue;
      const jsUrl = new URL(scriptSrc, `${finalOrigin}/`).toString();
      const jsRes = await fetch(jsUrl, {
        headers: {
          'User-Agent': WEB_UA,
          Referer: `${finalOrigin}/`,
        },
        signal: AbortSignal.timeout(9000),
      }).catch(() => null);
      if (!jsRes?.ok) continue;
      const jsText = await jsRes.text();
      const parsed = parseYtmateBootstrapConfig(html, jsText, finalOrigin);
      if (parsed) return parsed;
    }

    return null;
  } catch {
    return null;
  }
}

async function discoverYtmateConfigs(forceRefresh = false): Promise<YtmateBootstrapConfig[]> {
  if (!forceRefresh && ytmateConfigsCache && Date.now() < ytmateConfigsCache.expiresAt) {
    return ytmateConfigsCache.configs;
  }

  const settled = await Promise.all(YTMATE_ENTRY_URLS.map((u) => fetchYtmateMirrorConfig(u)));
  const found = settled.filter((c): c is YtmateBootstrapConfig => Boolean(c));

  if (found.length > 0) {
    engineState.ytmateMirrors = found.map((c) => `${c.siteOrigin} (${c.endpoint})`);
    ytmateConfigsCache = {
      configs: found,
      expiresAt: Date.now() + 15 * 60 * 1000,
    };
    return found;
  }

  // Fallback mirror parameters if HTML discovery temporarily throttles
  return [
    {
      siteOrigin: 'https://y2mate.gs',
      apiKey: 'y2mate_3bf573e166560094af6dd7eae06709db866e5b28dfb0189b8a9f254ff8119aee',
      endpoint: 'etacloud.org',
      authOrigin: 'https://eta.etacloud.org',
      workerUrl: 'https://fancy-sea-5d3d.holy-breeze-fec5.workers.dev/?m=i',
    },
  ];
}

async function fetchYouTubeVisitorData(): Promise<string> {
  try {
    const res = await fetch('https://www.youtube.com/youtubei/v1/visitor_id?prettyPrint=false', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': WEB_UA,
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'WEB',
            clientVersion: engineState.webClientVersion,
            hl: 'en',
            gl: 'US',
          },
        },
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const json = (await res.json()) as { responseContext?: { visitorData?: string } };
      const vd = json.responseContext?.visitorData?.trim();
      if (vd) return vd;
    }
  } catch {
    // ignore visitor_id fetch error
  }
  return '';
}

export async function refreshYouTubeEngineSignatures(): Promise<{
  ok: boolean;
  updated: boolean;
  previousVersion: string;
  currentVersion: string;
  message: string;
  error?: string;
}> {
  const previousVersion = engineState.version;
  try {
    const [ytmateConfigs, ytRes, apiVisitorData] = await Promise.all([
      discoverYtmateConfigs(true),
      fetch('https://www.youtube.com/sw.js_data', {
        headers: {
          'User-Agent': WEB_UA,
          'Accept-Language': 'en-US,en;q=0.9',
        },
        signal: AbortSignal.timeout(10000),
      }).catch(() => null),
      fetchYouTubeVisitorData(),
    ]);

    let updated = ytmateConfigs.length > 0;
    if (apiVisitorData && apiVisitorData !== engineState.visitorData) {
      engineState.visitorData = apiVisitorData;
      updated = true;
    }

    if (ytRes?.ok) {
      const getSetCookie = (ytRes.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
      const setCookies = typeof getSetCookie === 'function' ? getSetCookie.call(ytRes.headers) : [];
      if (setCookies.length > 0) {
        engineState.anonymousCookies = setCookies
          .map((c) => c.split(';')[0]?.trim())
          .filter(Boolean)
          .join('; ');
      }

      const rawText = await ytRes.text();
      const cleaned = rawText.replace(/^\)\]\}'\s*/, '');
      const verMatch = cleaned.match(/"INNERTUBE_CLIENT_VERSION"\s*:\s*"([^"]+)"/);
      const visMatch = cleaned.match(/"VISITOR_DATA"\s*:\s*"([^"]+)"/);

      if (verMatch?.[1] && verMatch[1] !== engineState.webClientVersion) {
        engineState.webClientVersion = verMatch[1];
        updated = true;
      }
      if (!engineState.visitorData && visMatch?.[1] && visMatch[1] !== engineState.visitorData) {
        engineState.visitorData = visMatch[1];
        updated = true;
      }
    }

    const dateTag = new Date().toISOString().slice(0, 10).replace(/-/g, '.');
    const nextVersion = `${ENGINE_BASE_VERSION}+${dateTag}`;
    if (nextVersion !== engineState.version) {
      engineState.version = nextVersion;
      updated = true;
    }
    engineState.signatureUpdatedAt = new Date().toISOString();

    const mirrorList = ytmateConfigs.map((c) => c.endpoint).join(', ') || 'etacloud.org';
    return {
      ok: true,
      updated,
      previousVersion,
      currentVersion: engineState.version,
      message: `Skytunes Engine v${engineState.version} active (ANDROID_VR + ${mirrorList}).`,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      updated: false,
      previousVersion,
      currentVersion: engineState.version,
      message:
        err instanceof Error
          ? err.message
          : 'Could not refresh YTMate conversion mirrors.',
      error:
        err instanceof Error
          ? err.message
          : 'Could not refresh YTMate conversion mirrors.',
    };
  }
}

async function fetchYouTubeOEmbed(videoId: string): Promise<{ title?: string; author?: string }> {
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(
        `https://www.youtube.com/watch?v=${videoId}`
      )}&format=json`,
      {
        headers: { 'User-Agent': WEB_UA },
        signal: AbortSignal.timeout(8000),
      }
    );
    if (res.ok) {
      const json = (await res.json()) as { title?: string; author_name?: string };
      return {
        title: typeof json.title === 'string' ? json.title.trim() : undefined,
        author: typeof json.author_name === 'string' ? json.author_name.trim() : undefined,
      };
    }
  } catch {
    // fall through to API key pool fallback if available
  }

  if (youtubeApiKeyPool.size > 0) {
    const apiRes = await youtubeApiKeyPool.runWithFallback<{ title?: string; author?: string }>(
      async (apiKey) => {
        const url = `https://www.googleapis.com/youtube/v3/videos?part=snippet&id=${encodeURIComponent(
          videoId
        )}&key=${encodeURIComponent(apiKey)}`;
        const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          return {
            ok: false,
            status: res.status,
            errorText: errText,
            rateLimited: isQuotaOrRateLimitResponse(res.status, errText),
          };
        }
        const json = (await res.json()) as {
          items?: Array<{ snippet?: { title?: string; channelTitle?: string } }>;
        };
        const snippet = json.items?.[0]?.snippet;
        return {
          ok: true,
          value: {
            title: snippet?.title?.trim(),
            author: snippet?.channelTitle?.trim(),
          },
        };
      }
    );
    if (apiRes.ok && apiRes.value) {
      return apiRes.value;
    }
  }

  return {};
}

async function ensureYouTubeSessionReady(): Promise<void> {
  if (!engineState.visitorData) {
    const vd = await fetchYouTubeVisitorData();
    if (vd) {
      engineState.visitorData = vd;
    } else {
      await refreshYouTubeEngineSignatures().catch(() => {});
    }
  }
}

async function queryInnerTubePlayer(
  videoId: string,
  profile: InnertubeClientProfile,
  cookieHeader?: string
): Promise<Record<string, unknown> | null> {
  const clientObj: Record<string, unknown> = {
    clientName: profile.clientName,
    clientVersion: profile.clientVersion,
    hl: 'en',
    gl: 'US',
  };
  if (profile.osName) clientObj.osName = profile.osName;
  if (profile.osVersion) clientObj.osVersion = profile.osVersion;
  if (profile.deviceMake) clientObj.deviceMake = profile.deviceMake;
  if (profile.deviceModel) clientObj.deviceModel = profile.deviceModel;
  if (profile.androidSdkVersion) clientObj.androidSdkVersion = profile.androidSdkVersion;
  if (engineState.visitorData) clientObj.visitorData = engineState.visitorData;

  const contextObj: Record<string, unknown> = { client: clientObj };
  if (profile.isThirdPartyEmbed) {
    contextObj.thirdParty = {
      embedUrl: `https://www.youtube.com/watch?v=${videoId}`,
    };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': profile.userAgent,
    'X-YouTube-Client-Name': profile.clientId,
    'X-YouTube-Client-Version': profile.clientVersion,
    Origin: 'https://www.youtube.com',
    'Accept-Language': 'en-US,en;q=0.9',
  };
  if (engineState.visitorData) {
    headers['X-Goog-Visitor-Id'] = engineState.visitorData;
  }
  const effectiveCookie = cookieHeader || '';
  if (effectiveCookie) {
    headers.Cookie = effectiveCookie;
  }

  try {
    const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        videoId,
        context: contextObj,
        contentCheckOk: true,
        racyCheckOk: true,
      }),
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) {
      console.warn(`[YTMateEngine] InnerTube client=${profile.name} HTTP=${res.status}`);
      return null;
    }
    const json = (await res.json()) as Record<string, unknown>;
    return json;
  } catch (err: unknown) {
    console.warn(
      `[YTMateEngine] InnerTube client=${profile.name} error=${err instanceof Error ? err.message : 'network error'}`
    );
    return null;
  }
}

async function resolveViaTubeApi(
  videoId: string,
  fallbackTitle?: string,
  requestedFormat?: string
): Promise<ResolvedVideoSource | null> {
  const oembedPromise = fetchYouTubeOEmbed(videoId);
  const fmt = requestedFormat?.toLowerCase() === 'mp4' ? 'mp4' : 'mp3';
  let apiKey = '66d0abdc85f3b52ac9df11d95ebce90a';

  try {
    const pageRes = await fetch('https://tubeapi.org/', {
      headers: { 'User-Agent': WEB_UA },
      signal: AbortSignal.timeout(5000),
    });
    if (pageRes.ok) {
      const html = await pageRes.text();
      const m = html.match(/apiKey\s*=\s*['"]([a-f0-9]{20,})['"]/);
      if (m && m[1]) {
        apiKey = m[1];
      }
    }
  } catch {
    // use default apiKey
  }

  const worker1 = 'https://royal-forest-deb8.holy-breeze-fec5.workers.dev';
  const worker2 = 'https://hidden-sun-3c87.holy-breeze-fec5.workers.dev';
  let resolvedTitle = fallbackTitle?.trim() || '';

  // 1. Worker 1 (royal-forest-deb8)
  try {
    const initRes = await fetch(
      `${worker1}/?v=${encodeURIComponent(videoId)}&f=${fmt}&e=i&api_key=${encodeURIComponent(apiKey)}&_=${Date.now()}`,
      {
        headers: {
          'User-Agent': WEB_UA,
          Referer: 'https://tubeapi.org/',
          Origin: 'https://tubeapi.org',
        },
        signal: AbortSignal.timeout(10000),
      }
    );
    if (initRes.ok) {
      const initJson = (await initRes.json()) as {
        statusUrl?: string;
        title?: string;
        duration?: number;
        error?: string;
      };
      if (initJson.title && initJson.title.trim()) {
        resolvedTitle = initJson.title.trim();
      }
      if (initJson.statusUrl) {
        let downloadUrl = '';
        for (let i = 0; i < 28; i++) {
          const pollTarget = Buffer.from(initJson.statusUrl).toString('base64');
          const pollRes = await fetch(
            `${worker1}/?u=${encodeURIComponent(pollTarget)}&e=p&api_key=${encodeURIComponent(apiKey)}&_=${Date.now()}`,
            {
              headers: {
                'User-Agent': WEB_UA,
                Referer: 'https://tubeapi.org/',
                Origin: 'https://tubeapi.org',
              },
              signal: AbortSignal.timeout(10000),
            }
          );
          if (pollRes.ok) {
            const pollJson = (await pollRes.json()) as {
              status?: string;
              downloadUrl?: string;
              title?: string;
            };
            if (pollJson.title && pollJson.title.trim()) {
              resolvedTitle = pollJson.title.trim();
            }
            if (pollJson.status === 'completed' && pollJson.downloadUrl) {
              const b64Dl = Buffer.from(pollJson.downloadUrl).toString('base64');
              downloadUrl = `${worker1}/?u=${encodeURIComponent(b64Dl)}&e=d&r=y2mate.gs&api_key=${encodeURIComponent(apiKey)}&_=${Date.now()}`;
              break;
            }
            if (pollJson.status === 'fail') break;
          }
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }

        if (downloadUrl) {
          const probe = await fetch(downloadUrl, {
            headers: {
              'User-Agent': WEB_UA,
              Referer: 'https://tubeapi.org/',
              Range: 'bytes=0-511',
            },
            signal: AbortSignal.timeout(10000),
          }).catch(() => null);

          if (probe && (probe.ok || probe.status === 206)) {
            const ct = probe.headers.get('content-type')?.split(';')[0]?.trim() || 'audio/mpeg';
            const oembed = await oembedPromise;
            console.info(`[YTMateEngine] Resolved video=${videoId} via TubeAPI Worker 1`);
            return {
              videoId,
              clientType: 'TUBEAPI:worker1',
              title: resolvedTitle || oembed.title || `YouTube Track (${videoId})`,
              author: oembed.author,
              streamUrl: downloadUrl,
              mimeType: ct.startsWith('audio/') ? ct : 'audio/mpeg',
              userAgent: WEB_UA,
              referer: 'https://tubeapi.org/',
              origin: 'https://tubeapi.org',
            };
          }
        }
      }
    }
  } catch (err) {
    console.warn(`[YTMateEngine] TubeAPI Worker 1 warning: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 2. Worker 2 (hidden-sun-3c87)
  try {
    const res2 = await fetch(
      `${worker2}/?e=i&v=${encodeURIComponent(videoId)}&api_key=${encodeURIComponent(apiKey)}&_=${Date.now()}`,
      {
        headers: {
          'User-Agent': WEB_UA,
          Referer: 'https://tubeapi.org/',
          Origin: 'https://tubeapi.org',
        },
        signal: AbortSignal.timeout(10000),
      }
    );
    if (res2.ok) {
      const json2 = (await res2.json()) as {
        link?: string;
        title?: string;
        status?: string;
      };
      if (json2.title && json2.title.trim()) {
        resolvedTitle = json2.title.trim();
      }
      if (json2.link && (!json2.status || json2.status === 'ok')) {
        const b64Link = Buffer.from(json2.link).toString('base64');
        const downloadUrl2 = `${worker2}/?e=d&u=${encodeURIComponent(b64Link)}&r=y2mate.gs&api_key=${encodeURIComponent(apiKey)}&_=${Date.now()}`;
        const probe2 = await fetch(downloadUrl2, {
          headers: {
            'User-Agent': WEB_UA,
            Referer: 'https://tubeapi.org/',
            Range: 'bytes=0-511',
          },
          signal: AbortSignal.timeout(10000),
        }).catch(() => null);

        if (probe2 && (probe2.ok || probe2.status === 206)) {
          const ct = probe2.headers.get('content-type')?.split(';')[0]?.trim() || 'audio/mpeg';
          const oembed = await oembedPromise;
          console.info(`[YTMateEngine] Resolved video=${videoId} via TubeAPI Worker 2`);
          return {
            videoId,
            clientType: 'TUBEAPI:worker2',
            title: resolvedTitle || oembed.title || `YouTube Track (${videoId})`,
            author: oembed.author,
            streamUrl: downloadUrl2,
            mimeType: ct.startsWith('audio/') ? ct : 'audio/mpeg',
            userAgent: WEB_UA,
            referer: 'https://tubeapi.org/',
            origin: 'https://tubeapi.org',
          };
        }
      }
    }
  } catch (err) {
    console.warn(`[YTMateEngine] TubeAPI Worker 2 warning: ${err instanceof Error ? err.message : String(err)}`);
  }

  return null;
}

async function resolveViaYtmateMirror(
  cfg: YtmateBootstrapConfig,
  videoId: string,
  oembedPromise: Promise<{ title?: string; author?: string }>,
  fallbackTitle?: string
): Promise<ResolvedVideoSource | null> {
  const reqHeaders: Record<string, string> = {
    'User-Agent': WEB_UA,
    Referer: `${cfg.siteOrigin}/`,
    Origin: cfg.siteOrigin,
    Accept: 'application/json, text/plain, */*',
  };

  let progressUrl = '';
  let downloadUrl = '';
  let resolvedTitle = fallbackTitle?.trim() || '';

  try {
    const authRes = await fetch(
      `${cfg.authOrigin}/api/v1/auth?api_key=${encodeURIComponent(cfg.apiKey)}&_=${Date.now()}`,
      { headers: reqHeaders, signal: AbortSignal.timeout(10000) }
    );
    if (authRes.ok) {
      const authJson = (await authRes.json()) as { err?: number; error?: number; key?: string };
      if (authJson.key && !authJson.err && !authJson.error) {
        const initRes = await fetch(`${cfg.authOrigin}/api/v1/init?_=${Date.now()}`, {
          headers: {
            ...reqHeaders,
            Authorization: `Bearer ${authJson.key}`,
          },
          signal: AbortSignal.timeout(10000),
        });
        if (initRes.ok) {
          const initJson = (await initRes.json()) as { convertURL?: string; error?: string | number };
          if (initJson.convertURL && (!initJson.error || String(initJson.error) === '0')) {
            let nextConvUrl = buildYtmateConvertRequestUrl(initJson.convertURL, videoId, 'mp3');
            for (let hop = 0; hop < 3; hop++) {
              const convRes = await fetch(nextConvUrl, {
                headers: reqHeaders,
                signal: AbortSignal.timeout(15000),
              });
              if (!convRes.ok) break;
              const convJson = (await convRes.json()) as {
                error?: number | string;
                redirect?: number;
                redirectURL?: string;
                progressURL?: string;
                downloadURL?: string;
                title?: string;
              };
              if (Number(convJson.error || 0) > 0) break;
              if (convJson.title && convJson.title.trim()) {
                resolvedTitle = convJson.title.trim();
              }
              if (convJson.redirect === 1 && convJson.redirectURL) {
                nextConvUrl = buildYtmateConvertRequestUrl(convJson.redirectURL, videoId, 'mp3');
                continue;
              }
              progressUrl = convJson.progressURL || '';
              downloadUrl = convJson.downloadURL || '';
              break;
            }
          }
        }
      }
    }
  } catch {
    // Fall through to worker fallback if available
  }

  // Worker fallback (YTMate internal backup worker)
  if (!downloadUrl && cfg.workerUrl) {
    try {
      const sep = cfg.workerUrl.includes('?') ? '&' : '?';
      const wRes = await fetch(
        `${cfg.workerUrl}${sep}k=${encodeURIComponent(cfg.apiKey)}&v=${encodeURIComponent(videoId)}&f=mp3&_=${Date.now()}`,
        { headers: reqHeaders, signal: AbortSignal.timeout(15000) }
      );
      if (wRes.ok) {
        const wJson = (await wRes.json()) as {
          error?: number;
          progressURL?: string;
          downloadURL?: string;
          title?: string;
        };
        if (!wJson.error || Number(wJson.error) === 0) {
          progressUrl = wJson.progressURL || '';
          downloadUrl = wJson.downloadURL || '';
          if (wJson.title && wJson.title.trim()) {
            resolvedTitle = wJson.title.trim();
          }
        }
      }
    } catch {
      // ignore worker error
    }
  }

  if (!downloadUrl) return null;

  // Poll conversion progress until complete (progress >= 3)
  if (progressUrl) {
    for (let attempt = 0; attempt < 28; attempt++) {
      try {
        const sep = progressUrl.includes('?') ? '&' : '?';
        const pRes = await fetch(`${progressUrl}${sep}_=${Date.now()}`, {
          headers: reqHeaders,
          signal: AbortSignal.timeout(10000),
        });
        if (!pRes.ok) break;
        const pJson = (await pRes.json()) as {
          progress?: number;
          error?: number;
          title?: string;
        };
        if (pJson.title && pJson.title.trim()) {
          resolvedTitle = pJson.title.trim();
        }
        if (Number(pJson.error || 0) > 0) return null;
        if (Number(pJson.progress || 0) >= 3) break;
      } catch {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
  }

  // Verify download stream is reachable before returning
  const probeRes = await fetch(downloadUrl, {
    headers: {
      'User-Agent': WEB_UA,
      Referer: `${cfg.siteOrigin}/`,
      Origin: cfg.siteOrigin,
      Range: 'bytes=0-511',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(12000),
  }).catch(() => null);

  if (!probeRes || (!probeRes.ok && probeRes.status !== 206)) {
    return null;
  }

  const ct = probeRes.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() || 'audio/mpeg';
  const oembed = await oembedPromise;

  return {
    videoId,
    clientType: `YTMATE:${cfg.endpoint}`,
    title: resolvedTitle || oembed.title || `YouTube Track (${videoId})`,
    author: oembed.author,
    streamUrl: downloadUrl,
    mimeType: ct.startsWith('audio/') ? ct : 'audio/mpeg',
    userAgent: WEB_UA,
    referer: `${cfg.siteOrigin}/`,
    origin: cfg.siteOrigin,
  };
}

async function resolveViaYtmateEngine(
  videoId: string,
  fallbackTitle?: string
): Promise<ResolvedVideoSource | null> {
  const oembedPromise = fetchYouTubeOEmbed(videoId);
  let configs = await discoverYtmateConfigs(false);

  for (const cfg of configs) {
    const resolved = await resolveViaYtmateMirror(cfg, videoId, oembedPromise, fallbackTitle);
    if (resolved) return resolved;
  }

  // Force refresh mirror keys once if cached keys expired early
  configs = await discoverYtmateConfigs(true);
  for (const cfg of configs) {
    const resolved = await resolveViaYtmateMirror(cfg, videoId, oembedPromise, fallbackTitle);
    if (resolved) return resolved;
  }

  return null;
}

async function tryInnerTubeClients(
  videoId: string,
  clients: InnertubeClientProfile[],
  cookieHeader: string,
  oembedPromise: Promise<{ title?: string; author?: string }>,
  stateMeta: { title: string; author?: string; durationSec?: number; lastReason: string }
): Promise<ResolvedVideoSource | null> {
  for (const profile of clients) {
    const player = await queryInnerTubePlayer(videoId, profile, cookieHeader);
    if (!player) continue;

    const details = player.videoDetails as Record<string, unknown> | undefined;
    if (details) {
      if (!stateMeta.title && typeof details.title === 'string' && details.title.trim()) {
        stateMeta.title = details.title.trim();
      }
      if (!stateMeta.author && typeof details.author === 'string' && details.author.trim()) {
        stateMeta.author = details.author.trim();
      }
      const len = Number(details.lengthSeconds);
      if (!stateMeta.durationSec && Number.isFinite(len) && len > 0) {
        stateMeta.durationSec = len;
      }
    }

    const playability = player.playabilityStatus as Record<string, unknown> | undefined;
    const status = typeof playability?.status === 'string' ? playability.status : '';
    const reason = typeof playability?.reason === 'string' ? playability.reason : '';

    const candidate = selectBestAudioStream(player.streamingData);
    if (candidate) {
      const oembed = await oembedPromise;
      console.info(
        `[YTMateEngine] Resolved video=${videoId} via clientType=${profile.name} mime=${candidate.mimeType} auth=${Boolean(cookieHeader)}`
      );
      return {
        videoId,
        clientType: profile.name,
        title: stateMeta.title || oembed.title || `YouTube Track (${videoId})`,
        author: stateMeta.author || oembed.author,
        durationSec: stateMeta.durationSec,
        streamUrl: candidate.url,
        mimeType: candidate.mimeType,
        userAgent: profile.userAgent,
      };
    }

    if (status || reason) {
      stateMeta.lastReason = `${profile.name}: ${status}${reason ? ` (${reason})` : ''}`;
      console.warn(`[YTMateEngine] ${stateMeta.lastReason}`);
    }
  }
  return null;
}

export async function resolveYouTubeAudioSource(
  videoId: string,
  fallbackTitle?: string,
  rawCookies?: string,
  preferredClientType?: string,
  requestedFormat?: string
): Promise<ResolvedVideoSource> {
  await ensureYouTubeSessionReady();
  const explicitCookies = rawCookies ? parseCookieInput(rawCookies) : '';
  if (explicitCookies) {
    void saveEncryptedCookies(explicitCookies);
  }

  const stateMeta = {
    title: fallbackTitle?.trim() || '',
    author: undefined as string | undefined,
    durationSec: undefined as number | undefined,
    lastReason: '',
  };
  const oembedPromise = fetchYouTubeOEmbed(videoId);

  // 1. Primary path: TubeAPI / YTMate cloud converter engine (handles bot-guards and PO tokens with NO cookies)
  const tubeApiMatch = await resolveViaTubeApi(
    videoId,
    stateMeta.title || fallbackTitle,
    requestedFormat
  );
  if (tubeApiMatch) {
    return tubeApiMatch;
  }

  const ytmateResult = await resolveViaYtmateEngine(videoId, stateMeta.title || fallbackTitle);
  if (ytmateResult) {
    return ytmateResult;
  }

  const orderedClients = preferredClientType
    ? [
        ...DEFAULT_CLIENTS.filter((c) => c.name === preferredClientType),
        ...DEFAULT_CLIENTS.filter((c) => c.name !== preferredClientType),
      ]
    : DEFAULT_CLIENTS;

  // 2. Secondary path: Direct YouTube InnerTube with NO cookies
  const noCookieMatch = await tryInnerTubeClients(
    videoId,
    orderedClients,
    '',
    oembedPromise,
    stateMeta
  );
  if (noCookieMatch) {
    return noCookieMatch;
  }

  // 3. Optional Cookie Fallback ONLY (age-restricted / members / bot-gated)
  const fallbackCookies = explicitCookies || (await loadEncryptedCookies());
  if (fallbackCookies) {
    const cookieMatch = await tryInnerTubeClients(
      videoId,
      orderedClients,
      fallbackCookies,
      oembedPromise,
      stateMeta
    );
    if (cookieMatch) {
      return cookieMatch;
    }

    // Watch HTML with optional cookies
    try {
      const watchHeaders: Record<string, string> = {
        'User-Agent': WEB_UA,
        'Accept-Language': 'en-US,en;q=0.9',
        Cookie: fallbackCookies,
      };
      const htmlRes = await fetch(
        `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&bpctr=9999999999&has_verified=1`,
        {
          headers: watchHeaders,
          signal: AbortSignal.timeout(12000),
        }
      );
      if (htmlRes.ok) {
        const html = await htmlRes.text();
        const playerObj = extractInitialJsonObject(html, 'var ytInitialPlayerResponse =') as
          | Record<string, unknown>
          | null;
        if (playerObj) {
          const details = playerObj.videoDetails as Record<string, unknown> | undefined;
          if (details && typeof details.title === 'string' && details.title.trim()) {
            stateMeta.title = stateMeta.title || details.title.trim();
          }
          if (details && typeof details.author === 'string' && details.author.trim()) {
            stateMeta.author = stateMeta.author || details.author.trim();
          }
          const len = Number(details?.lengthSeconds);
          if (!stateMeta.durationSec && Number.isFinite(len) && len > 0) {
            stateMeta.durationSec = len;
          }
          const candidate = selectBestAudioStream(playerObj.streamingData);
          if (candidate) {
            return {
              videoId,
              clientType: 'WEB_HTML_COOKIES',
              title: stateMeta.title || `YouTube Track (${videoId})`,
              author: stateMeta.author,
              durationSec: stateMeta.durationSec,
              streamUrl: candidate.url,
              mimeType: candidate.mimeType,
              userAgent: WEB_UA,
              referer: 'https://www.youtube.com/',
              origin: 'https://www.youtube.com',
            };
          }
        }
      }
    } catch {
      // ignore HTML fallback error
    }
  }

  throw new Error(formatYouTubeBotGateError(stateMeta.lastReason));
}

const MAX_PLAYLIST_TRACKS = 350;
const MAX_PLAYLIST_CONTINUATION_PAGES = 10;

async function fetchPlaylistContinuationPage(
  continuationToken: string,
  remainingSlots: number
) {
  const contRes = await fetch('https://www.youtube.com/youtubei/v1/browse?prettyPrint=false', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': WEB_UA,
      'X-YouTube-Client-Name': '1',
      'X-YouTube-Client-Version': engineState.webClientVersion,
    },
    body: JSON.stringify({
      continuation: continuationToken,
      context: {
        client: {
          clientName: 'WEB',
          clientVersion: engineState.webClientVersion,
          hl: 'en',
          gl: 'US',
        },
      },
    }),
    signal: AbortSignal.timeout(10000),
  });
  if (!contRes.ok) return null;
  const contJson = (await contRes.json()) as unknown;
  return extractPlaylistEntriesFromJson(contJson, remainingSlots);
}

async function resolvePublicPlaylist(playlistId: string): Promise<InspectedSourceResult> {
  let playlistTitle = 'YouTube Playlist';
  const collected: YtDlpTrackItem[] = [];
  const seen = new Set<string>();

  const appendEntries = (list: ReturnType<typeof extractPlaylistEntriesFromJson>['entries']) => {
    for (const entry of list) {
      if (collected.length >= MAX_PLAYLIST_TRACKS) break;
      if (seen.has(entry.videoId)) continue;
      seen.add(entry.videoId);
      collected.push({
        index: collected.length + 1,
        title: entry.title,
        url: `https://www.youtube.com/watch?v=${entry.videoId}`,
        durationSec: entry.durationSec,
        status: 'queued',
        percent: 0,
        speed: '0 B/s',
        eta: '--:--',
      });
    }
  };

  // Primary: InnerTube browse endpoint (supports up to 350 tracks across continuation pages)
  try {
    const res = await fetch('https://www.youtube.com/youtubei/v1/browse?prettyPrint=false', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': WEB_UA,
        'X-YouTube-Client-Name': '1',
        'X-YouTube-Client-Version': engineState.webClientVersion,
      },
      body: JSON.stringify({
        browseId: playlistId.startsWith('VL') ? playlistId : `VL${playlistId}`,
        context: {
          client: {
            clientName: 'WEB',
            clientVersion: engineState.webClientVersion,
            hl: 'en',
            gl: 'US',
          },
        },
      }),
      signal: AbortSignal.timeout(12000),
    });

    if (res.ok) {
      const json = (await res.json()) as unknown;
      const t = extractPlaylistTitleFromJson(json);
      if (t) playlistTitle = t;
      const firstPage = extractPlaylistEntriesFromJson(json, MAX_PLAYLIST_TRACKS);
      appendEntries(firstPage.entries);

      let nextCont = firstPage.continuationToken;
      for (
        let page = 0;
        page < MAX_PLAYLIST_CONTINUATION_PAGES &&
        nextCont &&
        collected.length < MAX_PLAYLIST_TRACKS;
        page++
      ) {
        const contParsed = await fetchPlaylistContinuationPage(
          nextCont,
          MAX_PLAYLIST_TRACKS - collected.length
        );
        if (!contParsed) break;
        appendEntries(contParsed.entries);
        nextCont = contParsed.continuationToken;
      }
    }
  } catch {
    // fall through to HTML fallback
  }

  // Fallback: public playlist web page ytInitialData (+ continuations up to 350 tracks)
  if (collected.length === 0) {
    const htmlRes = await fetch(
      `https://www.youtube.com/playlist?list=${encodeURIComponent(playlistId)}&hl=en`,
      {
        headers: { 'User-Agent': WEB_UA, 'Accept-Language': 'en-US,en;q=0.9' },
        signal: AbortSignal.timeout(12000),
      }
    );
    if (htmlRes.ok) {
      const html = await htmlRes.text();
      const initialData = extractInitialJsonObject(html, 'var ytInitialData =');
      if (initialData) {
        const t = extractPlaylistTitleFromJson(initialData);
        if (t) playlistTitle = t;
        const parsed = extractPlaylistEntriesFromJson(initialData, MAX_PLAYLIST_TRACKS);
        appendEntries(parsed.entries);

        let nextCont = parsed.continuationToken;
        for (
          let page = 0;
          page < MAX_PLAYLIST_CONTINUATION_PAGES &&
          nextCont &&
          collected.length < MAX_PLAYLIST_TRACKS;
          page++
        ) {
          const contParsed = await fetchPlaylistContinuationPage(
            nextCont,
            MAX_PLAYLIST_TRACKS - collected.length
          ).catch(() => null);
          if (!contParsed) break;
          appendEntries(contParsed.entries);
          nextCont = contParsed.continuationToken;
        }
      }
    }
  }

  // Tertiary Fallback: YouTube Data API v3 using rotating fallback API keys when InnerTube/HTML throttles
  if (collected.length === 0 && youtubeApiKeyPool.size > 0) {
    const apiPlaylistRes = await youtubeApiKeyPool.runWithFallback<{
      title: string;
      entries: Array<{ videoId: string; title: string }>;
    }>(async (apiKey) => {
      let apiTitle = playlistTitle;
      const metaRes = await fetch(
        `https://www.googleapis.com/youtube/v3/playlists?part=snippet&id=${encodeURIComponent(
          playlistId
        )}&key=${encodeURIComponent(apiKey)}`,
        { signal: AbortSignal.timeout(8000) }
      );
      if (metaRes.ok) {
        const metaJson = (await metaRes.json()) as {
          items?: Array<{ snippet?: { title?: string } }>;
        };
        const t = metaJson.items?.[0]?.snippet?.title?.trim();
        if (t) apiTitle = t;
      } else if (metaRes.status === 403 || metaRes.status === 429 || metaRes.status === 400) {
        const errText = await metaRes.text().catch(() => '');
        if (isQuotaOrRateLimitResponse(metaRes.status, errText)) {
          return { ok: false, status: metaRes.status, errorText: errText, rateLimited: true };
        }
      }

      const apiEntries: Array<{ videoId: string; title: string }> = [];
      let nextPageToken: string | undefined;
      for (let page = 0; page < 8 && apiEntries.length < MAX_PLAYLIST_TRACKS; page++) {
        const pageParam = nextPageToken
          ? `&pageToken=${encodeURIComponent(nextPageToken)}`
          : '';
        const listRes = await fetch(
          `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails&maxResults=50&playlistId=${encodeURIComponent(
            playlistId
          )}&key=${encodeURIComponent(apiKey)}${pageParam}`,
          { signal: AbortSignal.timeout(10000) }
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
          items?: Array<{
            snippet?: { title?: string; resourceId?: { videoId?: string } };
            contentDetails?: { videoId?: string };
          }>;
        };
        for (const item of listJson.items ?? []) {
          const vid =
            item.contentDetails?.videoId || item.snippet?.resourceId?.videoId || '';
          const title = item.snippet?.title?.trim() || '';
          if (!vid || title === 'Deleted video' || title === 'Private video') continue;
          apiEntries.push({
            videoId: vid,
            title: title || `YouTube Track (${vid})`,
          });
          if (apiEntries.length >= MAX_PLAYLIST_TRACKS) break;
        }
        if (!listJson.nextPageToken) break;
        nextPageToken = listJson.nextPageToken;
      }

      return { ok: true, value: { title: apiTitle, entries: apiEntries } };
    });

    if (apiPlaylistRes.ok && apiPlaylistRes.value) {
      if (apiPlaylistRes.value.title) playlistTitle = apiPlaylistRes.value.title;
      appendEntries(
        apiPlaylistRes.value.entries.map((entry) => ({
          videoId: entry.videoId,
          title: entry.title,
        }))
      );
    }
  }

  if (collected.length === 0) {
    throw new Error(
      'Playlist is private, empty, or contains no public tracks. Ensure the playlist visibility is set to Public or Unlisted.'
    );
  }

  return {
    title: playlistTitle,
    isPlaylist: true,
    entries: collected,
  };
}

function shouldTreatUrlAsPlaylist(parsed: URL, playlistId?: string, videoId?: string): boolean {
  if (!playlistId) return false;
  if (!videoId) return true;
  if (parsed.pathname.includes('/playlist')) return true;
  // Auto-generated mixes like RD... with a watch v= are normally single song context unless /playlist
  if (playlistId.startsWith('RD') || playlistId.startsWith('LL') || playlistId.startsWith('WL')) {
    return false;
  }
  return true;
}

export async function inspectMediaSource(
  rawNormalizedUrl: string,
  rawCookies?: string
): Promise<InspectedSourceResult> {
  const parsed = new URL(rawNormalizedUrl);
  const { videoId, playlistId } = extractYouTubeIds(parsed);

  if (shouldTreatUrlAsPlaylist(parsed, playlistId, videoId) && playlistId) {
    return resolvePublicPlaylist(playlistId);
  }

  if (videoId) {
    const oembed = await fetchYouTubeOEmbed(videoId);
    if (oembed.title) {
      return {
        title: oembed.title,
        isPlaylist: false,
        entries: [
          {
            index: 1,
            title: oembed.title,
            url: `https://www.youtube.com/watch?v=${videoId}`,
            status: 'queued',
            percent: 0,
            speed: '0 B/s',
            eta: '--:--',
          },
        ],
      };
    }

    const resolved = await resolveYouTubeAudioSource(videoId, undefined, rawCookies);
    return {
      title: resolved.title,
      isPlaylist: false,
      entries: [
        {
          index: 1,
          title: resolved.title,
          url: `https://www.youtube.com/watch?v=${videoId}`,
          durationSec: resolved.durationSec,
          status: 'queued',
          percent: 0,
          speed: '0 B/s',
          eta: '--:--',
        },
      ],
    };
  }

  // Generic direct audio or video URL fallback (supports MP3/M4A/WAV/FLAC/OGG/OPUS/MP4/WEBM/MOV/MKV)
  const headRes = await fetch(rawNormalizedUrl, {
    method: 'HEAD',
    redirect: 'follow',
    headers: { 'User-Agent': WEB_UA },
    signal: AbortSignal.timeout(10000),
  }).catch(() => null);

  if (headRes && !headRes.ok && headRes.status !== 405) {
    throw new Error(`Media URL returned HTTP ${headRes.status}`);
  }

  const fileSlug = decodeURIComponent(parsed.pathname.split('/').pop() || 'Remote Media Track')
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim();

  return {
    title: fileSlug || 'Remote Audio Track',
    isPlaylist: false,
    entries: [
      {
        index: 1,
        title: fileSlug || 'Remote Audio Track',
        url: rawNormalizedUrl,
        status: 'queued',
        percent: 0,
        speed: '0 B/s',
        eta: '--:--',
      },
    ],
  };
}

export async function downloadAudioStreamToFile(options: {
  streamUrl: string;
  destPath: string;
  userAgent: string;
  referer?: string;
  origin?: string;
  clientType?: string;
  mimeType?: string;
  chunkSizeBytes?: number;
  max403Retries?: number;
  refreshStream?: (ctx: {
    clientType: string;
    mimeType: string;
    bytesReceived: number;
    chunkNumber: number;
  }) => Promise<ResolvedVideoSource | null>;
  isCancelled: () => boolean;
  onProgress: (percent: number, speed: string, eta: string) => void;
}): Promise<{ bytesReceived: number; chunksCompleted: number; retriesUsed: number; clientType: string }> {
  let currentUrl = options.streamUrl;
  let currentUa = options.userAgent;
  let currentReferer = options.referer;
  let currentOrigin = options.origin;
  let currentClientType = options.clientType || 'DIRECT';
  let currentMimeType = options.mimeType || 'audio/mp4';

  const buildHeaders = (rangeHeader?: string): Record<string, string> => {
    const hdrs: Record<string, string> = {
      'User-Agent': currentUa,
      Accept: '*/*',
    };
    if (currentReferer) hdrs.Referer = currentReferer;
    if (currentOrigin && !currentUrl.includes('googlevideo.com')) hdrs.Origin = currentOrigin;
    if (rangeHeader) hdrs.Range = rangeHeader;
    return hdrs;
  };

  const CHUNK_SIZE = Math.max(
    1024 * 1024,
    Math.min(4 * 1024 * 1024, options.chunkSizeBytes || CONVERTER_CHUNK_SIZE_BYTES)
  );
  const maxRetries = options.max403Retries ?? MAX_CDN_403_RETRIES;

  let writeStream = fs.createWriteStream(options.destPath);
  let downloadedBytes = 0;
  let totalBytes = 0;
  let chunkNumber = 0;
  let retriesUsed = 0;
  const startedAt = Date.now();
  let lastEmitAt = 0;

  const emitProgress = (force = false) => {
    const now = Date.now();
    if (!force && now - lastEmitAt < 180) return;
    lastEmitAt = now;
    const elapsedSec = Math.max(0.08, (now - startedAt) / 1000);
    const bps = downloadedBytes / elapsedSec;
    const pct =
      totalBytes > 0
        ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100))
        : Math.min(90, Math.round(downloadedBytes / 65536));
    const eta =
      totalBytes > 0 && bps > 0
        ? formatEtaSec((totalBytes - downloadedBytes) / bps)
        : '--:--';
    options.onProgress(pct, formatSpeedBps(bps), eta);
  };

  try {
    let offset = 0;
    let useRanged = true;

    while (true) {
      if (options.isCancelled()) {
        throw new Error('Cancelled by user');
      }

      const end =
        totalBytes > 0
          ? Math.min(totalBytes - 1, offset + CHUNK_SIZE - 1)
          : offset + CHUNK_SIZE - 1;
      const reqHeaders = buildHeaders(useRanged ? `bytes=${offset}-${end}` : undefined);

      const res = await fetch(currentUrl, {
        headers: reqHeaders,
        redirect: 'follow',
        signal: AbortSignal.timeout(45000),
      });

      if (res.status === 416 && downloadedBytes > 0) {
        break;
      }

      if ((res.status === 403 || res.status === 410 || res.status === 503) && options.refreshStream && retriesUsed < maxRetries) {
        const attemptIdx = retriesUsed;
        retriesUsed++;
        console.warn(
          `[YTMateEngine] CDN failure clientType=${currentClientType} status=${res.status} bytesReceived=${downloadedBytes} chunk=${chunkNumber} retry=${retriesUsed}/${maxRetries}`
        );
        await new Promise((resolve) => setTimeout(resolve, getRetryBackoffMs(attemptIdx)));
        if (options.isCancelled()) {
          throw new Error('Cancelled by user');
        }
        const refreshed = await options.refreshStream({
          clientType: currentClientType,
          mimeType: currentMimeType,
          bytesReceived: downloadedBytes,
          chunkNumber,
        }).catch(() => null);

        const refreshOk = Boolean(refreshed && refreshed.streamUrl);
        console.info(
          `[YTMateEngine] URL refresh urlRefreshSuccess=${refreshOk} prevClient=${currentClientType} nextClient=${refreshed?.clientType || 'none'} resumeFromByte=${downloadedBytes}`
        );

        if (refreshed && refreshed.streamUrl) {
          const sameContainer = isStreamContainerCompatibleForResume(
            currentMimeType,
            refreshed.mimeType
          );
          currentUrl = refreshed.streamUrl;
          currentUa = refreshed.userAgent;
          currentReferer = refreshed.referer;
          currentOrigin = refreshed.origin;
          currentClientType = refreshed.clientType || currentClientType;

          if (!sameContainer && downloadedBytes > 0) {
            // Different container returned on fallback client: restart cleanly from byte 0
            currentMimeType = refreshed.mimeType;
            await new Promise<void>((resolve) => writeStream.end(resolve));
            writeStream = fs.createWriteStream(options.destPath);
            downloadedBytes = 0;
            offset = 0;
            totalBytes = 0;
          }
          useRanged = true;
          continue;
        }
      }

      if (!res.ok || !res.body) {
        console.error(
          `[YTMateEngine] Download aborted clientType=${currentClientType} status=${res.status} bytesReceived=${downloadedBytes} chunk=${chunkNumber} urlRefreshSuccess=false`
        );
        throw new Error(`Audio CDN returned HTTP ${res.status} (client=${currentClientType}, bytes=${downloadedBytes}, chunk=${chunkNumber})`);
      }

      if (res.status === 206) {
        const cr = res.headers.get('content-range') || '';
        const match = cr.match(/\/(\d+)$/);
        if (match) {
          totalBytes = Number(match[1]);
        }
      } else {
        useRanged = false;
        const cl = Number(res.headers.get('content-length') || 0);
        if (cl > 0) totalBytes = cl;
      }

      const reader = res.body.getReader();
      let chunkReceived = 0;
      while (true) {
        if (options.isCancelled()) {
          await reader.cancel().catch(() => {});
          throw new Error('Cancelled by user');
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          if (!writeStream.write(Buffer.from(value))) {
            await new Promise<void>((resolve) => writeStream.once('drain', resolve));
          }
          downloadedBytes += value.byteLength;
          chunkReceived += value.byteLength;
          offset += value.byteLength;
          emitProgress(false);
        }
      }

      chunkNumber++;
      emitProgress(true);
      if (!useRanged || chunkReceived === 0) break;
      if (totalBytes > 0 && offset >= totalBytes) break;
    }
  } finally {
    await new Promise<void>((resolve) => writeStream.end(resolve));
  }

  if (downloadedBytes < 1024) {
    throw new Error('Downloaded audio stream was empty or incomplete.');
  }

  options.onProgress(100, '0 B/s', '00:00');
  return {
    bytesReceived: downloadedBytes,
    chunksCompleted: chunkNumber,
    retriesUsed,
    clientType: currentClientType,
  };
}

export async function transcodeWithFfmpeg(options: {
  inputPath: string;
  outputPath: string;
  format: YtDlpFormat;
  bitrate: YtDlpBitrate;
  title: string;
  artist?: string;
  durationSec?: number;
  embedMetadata: boolean;
  normalizeAudio: boolean;
  isCancelled: () => boolean;
  onChildProcess: (proc: ChildProcess | undefined) => void;
  onConvertProgress: (percent: number) => void;
}): Promise<void> {
  const args = buildFfmpegConversionArgs({
    inputPath: options.inputPath,
    outputPath: options.outputPath,
    format: options.format,
    bitrateKbps: options.bitrate,
    title: options.title,
    artist: options.artist,
    embedMetadata: options.embedMetadata,
    normalizeAudio: options.normalizeAudio,
  });

  await new Promise<void>((resolve, reject) => {
    const proc = spawn('ffmpeg', args, { shell: false });
    options.onChildProcess(proc);

    let stderr = '';
    let lineBuf = '';
    const totalUs = (options.durationSec || 0) * 1_000_000;

    proc.stdout.on('data', (chunk: Buffer) => {
      lineBuf += chunk.toString('utf8');
      const lines = lineBuf.split(/\r?\n/);
      lineBuf = lines.pop() ?? '';
      for (const line of lines) {
        if (options.isCancelled()) {
          proc.kill('SIGTERM');
          return;
        }
        const match = line.match(/^out_time_us=(\d+)/);
        if (match && totalUs > 0) {
          const outUs = Number(match[1]);
          const pct = Math.min(99, Math.max(10, Math.round((outUs / totalUs) * 100)));
          options.onConvertProgress(pct);
        }
      }
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });

    proc.on('error', (err) => {
      options.onChildProcess(undefined);
      reject(err);
    });

    proc.on('close', (code) => {
      options.onChildProcess(undefined);
      if (options.isCancelled()) {
        reject(new Error('Job cancelled'));
        return;
      }
      if (code === 0 && fs.existsSync(options.outputPath)) {
        resolve();
      } else {
        reject(
          new Error(stderr.trim().slice(-240) || `FFmpeg conversion exited with code ${code}`)
        );
      }
    });
  });

  await fsp.rm(options.inputPath, { force: true }).catch(() => {});
}

export async function resolveTrackPlayableSource(
  itemUrl: string,
  fallbackTitle: string,
  rawCookies?: string,
  preferredClientType?: string,
  requestedFormat?: string
): Promise<ResolvedVideoSource> {
  const parsed = new URL(itemUrl);
  const { videoId } = extractYouTubeIds(parsed);
  if (videoId) {
    return resolveYouTubeAudioSource(videoId, fallbackTitle, rawCookies, preferredClientType, requestedFormat);
  }
  // Probe headers briefly for direct video/audio URL MIME so FFmpeg receives clean container extension
  let detectedMime = 'audio/mpeg';
  const headRes = await fetch(itemUrl, {
    method: 'HEAD',
    redirect: 'follow',
    headers: { 'User-Agent': WEB_UA },
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  const ct = headRes?.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  if (ct && (ct.startsWith('audio/') || ct.startsWith('video/'))) {
    detectedMime = ct;
  } else {
    const extMatch = parsed.pathname.toLowerCase().match(/\.([a-z0-9]{2,5})$/);
    if (extMatch) {
      const ext = extMatch[1];
      if (ext === 'mp4' || ext === 'm4v' || ext === 'mov') detectedMime = 'video/mp4';
      else if (ext === 'mkv') detectedMime = 'video/x-matroska';
      else if (ext === 'webm') detectedMime = 'video/webm';
      else if (ext === 'm4a' || ext === 'aac') detectedMime = 'audio/mp4';
      else if (ext === 'wav') detectedMime = 'audio/wav';
      else if (ext === 'flac') detectedMime = 'audio/flac';
      else if (ext === 'ogg' || ext === 'opus') detectedMime = 'audio/ogg';
    }
  }
  return {
    title: fallbackTitle,
    streamUrl: itemUrl,
    mimeType: detectedMime,
    userAgent: WEB_UA,
  };
}

export function pickTempInputExtension(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('webm') || lower.includes('opus')) return 'webm';
  if (lower.includes('matroska') || lower.includes('mkv')) return 'mkv';
  if (lower.includes('quicktime') || lower.includes('mov')) return 'mov';
  if (lower.includes('avi')) return 'avi';
  if (lower.includes('video/mp4')) return 'mp4';
  if (lower.includes('mp4') || lower.includes('m4a') || lower.includes('mp4a')) return 'm4a';
  if (lower.includes('ogg')) return 'ogg';
  if (lower.includes('flac')) return 'flac';
  if (lower.includes('wav')) return 'wav';
  return 'mp3';
}

