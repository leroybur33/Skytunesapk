import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { YtDlpBitrate, YtDlpFormat, YtDlpTrackItem } from '../types/skytunes.ts';
import {
  buildFfmpegConversionArgs,
  buildYtmateConvertRequestUrl,
  extractInitialJsonObject,
  extractPlaylistEntriesFromJson,
  extractPlaylistTitleFromJson,
  formatEtaSec,
  formatSpeedBps,
  formatYouTubeBotGateError,
  parseYtmateBootstrapConfig,
  selectBestAudioStream,
  type YtmateBootstrapConfig,
} from '../utils/youtubeEngine.ts';
import { extractYouTubeIds, parseCookieInput } from '../utils/ytdlpParser.ts';
import {
  createYouTubeApiKeyPoolFromEnv,
  isQuotaOrRateLimitResponse,
} from './apiKeyPool.ts';

export const ENGINE_BASE_VERSION = '3.0.0';
export const youtubeApiKeyPool = createYouTubeApiKeyPoolFromEnv();

const WEB_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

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

const DEFAULT_CLIENTS: InnertubeClientProfile[] = [
  {
    name: 'ANDROID_VR',
    clientName: 'ANDROID_VR',
    clientVersion: '1.60.19',
    clientId: '28',
    userAgent:
      'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
    osName: 'Android',
    osVersion: '12',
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
    userAgent: 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip',
    osName: 'Android',
    osVersion: '14',
    androidSdkVersion: 34,
  },
  {
    name: 'TVHTML5_SIMPLY_EMBEDDED_PLAYER',
    clientName: 'TVHTML5_SIMPLY_EMBEDDED_PLAYER',
    clientVersion: '2.0',
    clientId: '85',
    userAgent:
      'Mozilla/5.0 (SMART-TV; LINUX; Tizen 7.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/118.0.0.0 Safari/537.36 TV Safari/537.36',
    isThirdPartyEmbed: true,
  },
  {
    name: 'MWEB',
    clientName: 'MWEB',
    clientVersion: '2.20250312.01.00',
    clientId: '2',
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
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
  title: string;
  author?: string;
  durationSec?: number;
  streamUrl: string;
  mimeType: string;
  userAgent: string;
  referer?: string;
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
    const [ytmateConfigs, ytRes] = await Promise.all([
      discoverYtmateConfigs(true),
      fetch('https://www.youtube.com/sw.js_data', {
        headers: {
          'User-Agent': WEB_UA,
          'Accept-Language': 'en-US,en;q=0.9',
        },
        signal: AbortSignal.timeout(10000),
      }).catch(() => null),
    ]);

    let updated = ytmateConfigs.length > 0;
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
      if (visMatch?.[1] && visMatch[1] !== engineState.visitorData) {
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
      message: `YTMate Conversion Engine v${engineState.version} active (${mirrorList}).`,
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
    await refreshYouTubeEngineSignatures().catch(() => {});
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
  const effectiveCookie = cookieHeader || engineState.anonymousCookies;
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
    if (!res.ok) return null;
    const json = (await res.json()) as Record<string, unknown>;
    return json;
  } catch {
    return null;
  }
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
    title: resolvedTitle || oembed.title || `YouTube Track (${videoId})`,
    author: oembed.author,
    streamUrl: downloadUrl,
    mimeType: ct.startsWith('audio/') ? ct : 'audio/mpeg',
    userAgent: WEB_UA,
    referer: `${cfg.siteOrigin}/`,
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

export async function resolveYouTubeAudioSource(
  videoId: string,
  fallbackTitle?: string,
  rawCookies?: string
): Promise<ResolvedVideoSource> {
  // Primary Engine: YTMate (y2mate.nu / ytmp3.as / etacloud / gammacloud)
  const ytmateResult = await resolveViaYtmateEngine(videoId, fallbackTitle);
  if (ytmateResult) {
    return ytmateResult;
  }

  // Fallback Engine: Direct YouTube InnerTube + optional session cookies
  await ensureYouTubeSessionReady();
  const normalizedCookies = rawCookies ? parseCookieInput(rawCookies) : '';

  let bestMetaTitle = fallbackTitle?.trim() || '';
  let bestMetaAuthor: string | undefined;
  let bestMetaDuration: number | undefined;
  let lastReason = '';

  const oembedPromise = fetchYouTubeOEmbed(videoId);

  for (const profile of DEFAULT_CLIENTS) {
    const player = await queryInnerTubePlayer(videoId, profile, normalizedCookies);
    if (!player) continue;

    const details = player.videoDetails as Record<string, unknown> | undefined;
    if (details) {
      if (!bestMetaTitle && typeof details.title === 'string' && details.title.trim()) {
        bestMetaTitle = details.title.trim();
      }
      if (!bestMetaAuthor && typeof details.author === 'string' && details.author.trim()) {
        bestMetaAuthor = details.author.trim();
      }
      const len = Number(details.lengthSeconds);
      if (!bestMetaDuration && Number.isFinite(len) && len > 0) {
        bestMetaDuration = len;
      }
    }

    const playability = player.playabilityStatus as Record<string, unknown> | undefined;
    const status = typeof playability?.status === 'string' ? playability.status : '';
    const reason = typeof playability?.reason === 'string' ? playability.reason : '';

    const candidate = selectBestAudioStream(player.streamingData);
    if (candidate) {
      const oembed = await oembedPromise;
      return {
        videoId,
        title: bestMetaTitle || oembed.title || `YouTube Track (${videoId})`,
        author: bestMetaAuthor || oembed.author,
        durationSec: bestMetaDuration,
        streamUrl: candidate.url,
        mimeType: candidate.mimeType,
        userAgent: profile.userAgent,
      };
    }

    if (reason) {
      lastReason = `${profile.name}: ${status} (${reason})`;
    }
  }

  // Fallback: scrape YouTube watch HTML for ytInitialPlayerResponse
  try {
    const watchHeaders: Record<string, string> = {
      'User-Agent': WEB_UA,
      'Accept-Language': 'en-US,en;q=0.9',
    };
    const effectiveCookie = normalizedCookies || engineState.anonymousCookies;
    if (effectiveCookie) {
      watchHeaders.Cookie = effectiveCookie;
    }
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
          bestMetaTitle = bestMetaTitle || details.title.trim();
        }
        if (details && typeof details.author === 'string' && details.author.trim()) {
          bestMetaAuthor = bestMetaAuthor || details.author.trim();
        }
        const len = Number(details?.lengthSeconds);
        if (!bestMetaDuration && Number.isFinite(len) && len > 0) {
          bestMetaDuration = len;
        }
        const candidate = selectBestAudioStream(playerObj.streamingData);
        if (candidate) {
          return {
            videoId,
            title: bestMetaTitle || `YouTube Track (${videoId})`,
            author: bestMetaAuthor,
            durationSec: bestMetaDuration,
            streamUrl: candidate.url,
            mimeType: candidate.mimeType,
            userAgent: WEB_UA,
            referer: 'https://www.youtube.com/',
          };
        }
      }
    }
  } catch {
    // ignore HTML fallback error
  }

  throw new Error(formatYouTubeBotGateError(lastReason));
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
  isCancelled: () => boolean;
  onProgress: (percent: number, speed: string, eta: string) => void;
}): Promise<void> {
  const baseHeaders: Record<string, string> = {
    'User-Agent': options.userAgent,
    Accept: '*/*',
  };
  if (options.referer) {
    baseHeaders.Referer = options.referer;
  }

  const CHUNK_SIZE = 512 * 1024;
  const writeStream = fs.createWriteStream(options.destPath);
  let downloadedBytes = 0;
  let totalBytes = 0;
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

      const end = totalBytes > 0 ? Math.min(totalBytes - 1, offset + CHUNK_SIZE - 1) : offset + CHUNK_SIZE - 1;
      const reqHeaders: Record<string, string> = useRanged
        ? { ...baseHeaders, Range: `bytes=${offset}-${end}` }
        : { ...baseHeaders };

      const res = await fetch(options.streamUrl, {
        headers: reqHeaders,
        redirect: 'follow',
        signal: AbortSignal.timeout(45000),
      });

      if (res.status === 416 && downloadedBytes > 0) {
        break;
      }

      if (!res.ok || !res.body) {
        throw new Error(`Source audio CDN returned HTTP ${res.status}`);
      }

      if (res.status === 206) {
        const cr = res.headers.get('content-range') || '';
        const match = cr.match(/\/(\d+)$/);
        if (match) {
          totalBytes = Number(match[1]);
        }
      } else {
        // Server returned full 200 instead of 206 Partial Content: stream the entire body once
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
  rawCookies?: string
): Promise<ResolvedVideoSource> {
  const parsed = new URL(itemUrl);
  const { videoId } = extractYouTubeIds(parsed);
  if (videoId) {
    return resolveYouTubeAudioSource(videoId, fallbackTitle, rawCookies);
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

