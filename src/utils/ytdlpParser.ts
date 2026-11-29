export interface YtDlpProgressUpdate {
  percent?: number;
  speed?: string;
  eta?: string;
  stage?: 'downloading' | 'converting' | 'completed';
  playlistIndex?: number;
  playlistTotal?: number;
  destinationFile?: string;
}

export interface MediaUrlValidation {
  valid: boolean;
  reason?: string;
  isPlaylist?: boolean;
  normalizedUrl?: string;
  videoId?: string;
  playlistId?: string;
}

const PRIVATE_IP_RE =
  /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+|169\.254\.\d+\.\d+|0\.0\.0\.0|\[::1\]|::1)$/i;

const BARE_DOMAIN_RE = /^(?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be|soundcloud\.com|bandcamp\.com)\//i;

export function extractMediaUrlCandidate(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return '';
  // Handle Android share-sheet text like: "Song Title https://youtu.be/abc123?si=xyz"
  const embedded = trimmed.match(/https?:\/\/[^\s"'<>]+/i);
  if (embedded) {
    return embedded[0];
  }
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed) && BARE_DOMAIN_RE.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

export function extractYouTubeIds(parsed: URL): { videoId?: string; playlistId?: string } {
  const host = parsed.hostname.toLowerCase();
  let videoId: string | undefined;
  let playlistId: string | undefined;

  const listParam = parsed.searchParams.get('list');
  if (listParam && /^[a-zA-Z0-9_-]{8,128}$/.test(listParam)) {
    playlistId = listParam;
  }

  if (host === 'youtu.be' || host.endsWith('.youtu.be')) {
    const seg = parsed.pathname.replace(/^\/+/, '').split('/')[0];
    if (seg && /^[a-zA-Z0-9_-]{11}$/.test(seg)) {
      videoId = seg;
    }
  } else if (host.includes('youtube.com')) {
    const vParam = parsed.searchParams.get('v');
    if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) {
      videoId = vParam;
    } else {
      const pathMatch = parsed.pathname.match(/^\/(?:shorts|embed|live|v)\/([a-zA-Z0-9_-]{11})(?:\/|$)/);
      if (pathMatch) {
        videoId = pathMatch[1];
      }
    }
  }

  return { videoId, playlistId };
}

export function validateMediaUrl(rawUrl: string): MediaUrlValidation {
  const candidate = extractMediaUrlCandidate(rawUrl);
  if (!candidate) {
    return { valid: false, reason: 'Enter a YouTube song, playlist, or audio source URL.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { valid: false, reason: 'Invalid URL format. Include https:// at the beginning.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, reason: 'Only http:// and https:// URLs are supported.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (PRIVATE_IP_RE.test(host) || host.endsWith('.local') || host.endsWith('.internal')) {
    return { valid: false, reason: 'Local and private network addresses are not permitted.' };
  }

  const { videoId, playlistId } = extractYouTubeIds(parsed);
  const isPlaylist =
    Boolean(playlistId) ||
    parsed.searchParams.has('list') ||
    parsed.pathname.includes('/playlist') ||
    parsed.pathname.includes('/sets/');

  return {
    valid: true,
    isPlaylist,
    normalizedUrl: parsed.toString(),
    videoId,
    playlistId,
  };
}

export function parseYtDlpProgressLine(line: string): YtDlpProgressUpdate | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  // Playlist item marker: [download] Downloading item 2 of 8
  const itemMatch = trimmed.match(/\[download\]\s+Downloading item\s+(\d+)\s+of\s+(\d+)/i);
  if (itemMatch) {
    return {
      playlistIndex: Number(itemMatch[1]),
      playlistTotal: Number(itemMatch[2]),
      stage: 'downloading',
    };
  }

  // Standard download progress:
  // [download]  45.2% of ~  12.34MiB at    3.45MiB/s ETA 00:02
  const dlMatch = trimmed.match(
    /\[download\]\s+(\d+(?:\.\d+)?)%\s+of\s+~?\s*[\d.]+\w+\s+at\s+([\d.]+\s*\w+\/s|Unknown B\/s)(?:\s+ETA\s+([\d:]+|Unknown))?/i
  );
  if (dlMatch) {
    return {
      percent: Math.min(100, Math.max(0, Number(dlMatch[1]))),
      speed: dlMatch[2].replace(/\s+/g, ''),
      eta: dlMatch[3] || '--:--',
      stage: 'downloading',
    };
  }

  // Already downloaded 100%
  if (/\[download\]\s+100%/i.test(trimmed)) {
    return {
      percent: 100,
      speed: '0B/s',
      eta: '00:00',
      stage: 'downloading',
    };
  }

  // FFmpeg conversion stage
  const extractMatch = trimmed.match(/\[ExtractAudio\]\s+Destination:\s+(.+)/i);
  if (extractMatch) {
    return {
      stage: 'converting',
      percent: 100,
      destinationFile: extractMatch[1].trim(),
    };
  }

  if (/\[(ExtractAudio|ffmpeg|Metadata|EmbedThumbnail)\]/i.test(trimmed)) {
    return {
      stage: 'converting',
    };
  }

  return null;
}

export function sanitizeAudioFilename(title: string, ext: string): string {
  const clean = title
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/^\.+/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  const base = clean || 'skytunes-track';
  return `${base}.${ext}`;
}

export function parseCookieInput(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return '';

  const pairs = new Map<string, string>();
  const lines = trimmed.split(/\r?\n/);

  let parsedAnyNetscape = false;
  for (const line of lines) {
    const cleanLine = line.trim();
    if (!cleanLine) continue;
    if (cleanLine.startsWith('# Netscape HTTP Cookie File')) {
      parsedAnyNetscape = true;
      continue;
    }
    if (cleanLine.startsWith('#') && !cleanLine.startsWith('#HttpOnly_')) continue;

    const normalizedLine = cleanLine.startsWith('#HttpOnly_')
      ? cleanLine.slice('#HttpOnly_'.length)
      : cleanLine;
    const cols = normalizedLine.split('\t');
    if (cols.length >= 7) {
      parsedAnyNetscape = true;
      const domain = cols[0].trim().toLowerCase();
      const name = cols[5].trim();
      const value = cols.slice(6).join('\t').trim();
      if (
        name &&
        value &&
        (domain.includes('youtube.com') || domain.includes('google.com') || domain.includes('youtu.be'))
      ) {
        pairs.set(name, value);
      }
    }
  }

  if (!parsedAnyNetscape) {
    const rawHeader = trimmed.replace(/^cookie:\s*/i, '');
    for (const part of rawHeader.split(';')) {
      const segment = part.trim();
      if (!segment) continue;
      const eq = segment.indexOf('=');
      if (eq <= 0) continue;
      const name = segment.slice(0, eq).trim();
      const value = segment.slice(eq + 1).trim();
      if (name && value && !/[\r\n]/.test(name) && !/[\r\n]/.test(value)) {
        pairs.set(name, value);
      }
    }
  }

  return Array.from(pairs.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

