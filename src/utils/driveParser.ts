export interface ParsedPublicDriveFile {
  fileId: string;
  fileName: string;
  title: string;
  artist: string;
  sizeLabel: string;
  mimeType: string;
}

export interface ParsedDriveFolderRef {
  folderId: string;
  resourceKey?: string;
}

const AUDIO_EXTENSION_RE = /\.(mp3|m4a|wav|flac|ogg|aac|opus|webm)$/i;
const DRIVE_ID_RE = /^[a-zA-Z0-9_-]{10,128}$/;
const BARE_DRIVE_ID_RE = /^[a-zA-Z0-9_-]{18,128}$/;

export function isAudioFileName(name: string): boolean {
  return AUDIO_EXTENSION_RE.test(name.trim());
}

export function extractDriveFolderInfo(input: string): ParsedDriveFolderRef | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  if (BARE_DRIVE_ID_RE.test(trimmed)) {
    return { folderId: trimmed };
  }

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (host !== 'drive.google.com' && host !== 'docs.google.com') {
      return null;
    }

    const resourceKey = parsed.searchParams.get('resourcekey')?.trim() || undefined;

    // Match /drive/folders/<id> or /drive/u/0/folders/<id>
    const folderMatch = parsed.pathname.match(/\/folders\/([a-zA-Z0-9_-]{10,128})/);
    if (folderMatch) {
      return { folderId: folderMatch[1], resourceKey };
    }

    // Match ?id=<id> (e.g. embeddedfolderview?id=... or open?id=...)
    const idParam = parsed.searchParams.get('id');
    if (idParam && DRIVE_ID_RE.test(idParam)) {
      return { folderId: idParam, resourceKey };
    }
  } catch {
    return null;
  }

  return null;
}

export function extractDriveFolderId(input: string): string | null {
  return extractDriveFolderInfo(input)?.folderId ?? null;
}

export function extractDriveFileId(input: string): string | null {
  const trimmed = input.trim();
  if (DRIVE_ID_RE.test(trimmed)) {
    return trimmed;
  }
  return null;
}

const TITLE_NOISE_BRACKETS_RE =
  /\s*[\[(](?:[^\]\)]*(?:official|audio|video|lyric|lyrics|visualizer|hd|hq|4k|explicit|clean|remaster(?:ed)?|kbps|mp3|m4a|flac|public\s+drive|drive\s+folder|y2mate|ytmate)[^\]\)]*)[\])]/gi;
const DRIVE_BOILERPLATE_RE =
  /\b(?:public\s+drive\s+(?:folder|archive)|google\s+drive\s*(?:picker|folder|archive)?|drive\s+(?:stream|archive)|y2mate\.com|ytmate)\b/gi;

export function cleanTrackMetadata(fileName: string): { title: string; artist: string } {
  const withoutExt = fileName.replace(AUDIO_EXTENSION_RE, '').trim();
  const normalized = withoutExt
    .replace(/_/g, ' ')
    .replace(TITLE_NOISE_BRACKETS_RE, '')
    .replace(DRIVE_BOILERPLATE_RE, ' ')
    .replace(/^\d{1,2}\s*[.)_-]+\s+(?=\S)/, '')
    .replace(/\s*-\s*\d{2,3}\s*kbps\b/gi, '')
    .replace(/^[\s\-_|]+|[\s\-_|]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  const dashIdx = normalized.indexOf(' - ');
  if (dashIdx > 0 && dashIdx < normalized.length - 3) {
    const artistPart = normalized.slice(0, dashIdx).trim();
    const titlePart = normalized.slice(dashIdx + 3).trim();
    return {
      artist: artistPart || 'Unknown Artist',
      title: titlePart || normalized || 'Untitled Track',
    };
  }
  return {
    artist: 'Unknown Artist',
    title: normalized || 'Untitled Track',
  };
}

export function guessAudioMimeType(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.m4a') || lower.endsWith('.aac')) return 'audio/mp4';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.flac')) return 'audio/flac';
  if (lower.endsWith('.ogg')) return 'audio/ogg';
  if (lower.endsWith('.opus')) return 'audio/opus';
  if (lower.endsWith('.webm')) return 'audio/webm';
  return 'audio/mpeg';
}

function mimeToDefaultExt(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('mp4') || lower.includes('m4a') || lower.includes('aac')) return 'm4a';
  if (lower.includes('flac')) return 'flac';
  if (lower.includes('wav')) return 'wav';
  if (lower.includes('ogg')) return 'ogg';
  if (lower.includes('opus')) return 'opus';
  if (lower.includes('webm')) return 'webm';
  return 'mp3';
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'");
}

/**
 * Parses Google Drive's public embeddedfolderview HTML or full folder view HTML
 * to extract audio files without requiring user sign-in.
 */
export function parsePublicDriveFolderHtml(html: string): ParsedPublicDriveFile[] {
  const seen = new Set<string>();
  const results: ParsedPublicDriveFile[] = [];

  const pushEntry = (fileId: string, rawName: string, hintMime?: string) => {
    if (!fileId || seen.has(fileId)) return;
    const cleanedName = decodeHtmlEntities(rawName.trim());
    if (!cleanedName) return;
    const hasAudioExt = isAudioFileName(cleanedName);
    const effectiveFileName = hasAudioExt
      ? cleanedName
      : `${cleanedName}.${mimeToDefaultExt(hintMime || 'audio/mpeg')}`;
    seen.add(fileId);
    const { title, artist } = cleanTrackMetadata(effectiveFileName);
    results.push({
      fileId,
      fileName: effectiveFileName,
      title,
      artist,
      sizeLabel: 'Drive Stream',
      mimeType: hintMime || guessAudioMimeType(effectiveFileName),
    });
  };

  // Pattern 1: embeddedfolderview entry blocks
  // <div class="flip-entry" id="entry-<FILE_ID>"> ... <img ... icon_10_audio ...> ... <div class="flip-entry-title">Song.mp3</div>
  const entrySegments = html.split(/<div[^>]+id=["']entry-([a-zA-Z0-9_-]{10,128})["']/i);
  for (let i = 1; i + 1 < entrySegments.length; i += 2) {
    const fileId = entrySegments[i];
    const segment = entrySegments[i + 1].slice(0, 2200);
    const titleMatch = segment.match(/class=["']flip-entry-title["'][^>]*>([^<]+)<\/div>/i);
    if (!titleMatch) continue;
    const rawTitle = decodeHtmlEntities(titleMatch[1].trim());
    const isFolder = /\/folders\//i.test(segment) || /icon_10_folder/i.test(segment);
    if (isFolder) continue;
    const isAudioIcon = /icon_10_audio|icon_\d+_audio|alt=["']Audio["']/i.test(segment);
    if (isAudioFileName(rawTitle) || isAudioIcon) {
      pushEntry(fileId, rawTitle);
    }
  }

  // Fallback Pattern 1b if markup had different class wrapping
  if (results.length === 0) {
    const entryBlockRe =
      /id=["']entry-([a-zA-Z0-9_-]{10,128})["'][\s\S]*?class=["']flip-entry-title["'][^>]*>([^<]+)<\/div>/gi;
    let match: RegExpExecArray | null;
    while ((match = entryBlockRe.exec(html)) !== null) {
      const fileName = decodeHtmlEntities(match[2].trim());
      if (isAudioFileName(fileName)) {
        pushEntry(match[1], fileName);
      }
    }
  }

  // Pattern 2: generic file links like /file/d/<FILE_ID>/view ... title or inner text
  if (results.length === 0) {
    const linkRe =
      /\/file\/d\/([a-zA-Z0-9_-]{10,128})\/[^"']*["'][^>]*>([^<]{2,180})</gi;
    let match: RegExpExecArray | null;
    while ((match = linkRe.exec(html)) !== null) {
      const fileName = decodeHtmlEntities(match[2].trim());
      if (isAudioFileName(fileName)) {
        pushEntry(match[1], fileName);
      }
    }
  }

  // Pattern 3: Drive folder HTML embedded JSON (_DRIVE_ivd / AF_initDataCallback)
  // Google escapes quotes as &quot;, \x22, \u0022, or \" inside script tags.
  if (results.length === 0) {
    const unescaped = html
      .replace(/&quot;/g, '"')
      .replace(/\\x22/g, '"')
      .replace(/\\u0022/g, '"')
      .replace(/\\"/g, '"');

    const jsonTupleRe =
      /"([a-zA-Z0-9_-]{15,64})"\s*,\s*(?:null|\[[^\]]*\])\s*,\s*"([^"]+\.(?:mp3|m4a|wav|flac|ogg|aac|opus|webm))"/gi;
    let match: RegExpExecArray | null;
    while ((match = jsonTupleRe.exec(unescaped)) !== null) {
      pushEntry(match[1], match[2]);
    }

    const mimeTupleRe =
      /"([a-zA-Z0-9_-]{15,64})"\s*,\s*(?:null|\[[^\]]*\])\s*,\s*"([^"]{1,180})"\s*,\s*"(audio\/(?:mpeg|mp3|mp4|x-m4a|wav|x-wav|flac|ogg|aac|opus|webm))"/gi;
    while ((match = mimeTupleRe.exec(unescaped)) !== null) {
      pushEntry(match[1], match[2], match[3]);
    }
  }

  return results;
}

/**
 * Extracts Google Drive's large-file / virus-scan confirmation download URL
 * from HTML interstitial responses (`drive.usercontent.google.com` or `drive.google.com`).
 */
export function extractDriveConfirmDownloadUrl(html: string, fileId: string): string | null {
  const formMatch = html.match(/<form[^>]+id=["']download-form["'][^>]*action=["']([^"']+)["'][^>]*>([\s\S]*?)<\/form>/i)
    || html.match(/<form[^>]+action=["']([^"']*download[^"']*)["'][^>]*>([\s\S]*?)<\/form>/i);

  if (formMatch) {
    const actionUrl = decodeHtmlEntities(formMatch[1]);
    const formBody = formMatch[2];
    const params = new URLSearchParams();
    const inputRe = /<input[^>]+>/gi;
    let inputMatch: RegExpExecArray | null;
    while ((inputMatch = inputRe.exec(formBody)) !== null) {
      const tag = inputMatch[0];
      const nameMatch = tag.match(/name=["']([^"']+)["']/i);
      const valMatch = tag.match(/value=["']([^"']*)["']/i);
      if (nameMatch && valMatch) {
        params.set(decodeHtmlEntities(nameMatch[1]), decodeHtmlEntities(valMatch[1]));
      }
    }
    if (!params.has('id')) params.set('id', fileId);
    if (!params.has('export')) params.set('export', 'download');
    if (!params.has('confirm')) params.set('confirm', 't');
    try {
      const target = new URL(actionUrl, 'https://drive.usercontent.google.com/download');
      for (const [k, v] of params.entries()) {
        target.searchParams.set(k, v);
      }
      return target.toString();
    } catch {
      // fall through to regex extraction
    }
  }

  const confirmMatch = html.match(/name=["']confirm["'][^>]*value=["']([^"']+)["']/i)
    || html.match(/confirm=([a-zA-Z0-9_-]+)/i);
  const uuidMatch = html.match(/name=["']uuid["'][^>]*value=["']([^"']+)["']/i)
    || html.match(/uuid=([a-zA-Z0-9_-]+)/i);

  if (confirmMatch) {
    const target = new URL('https://drive.usercontent.google.com/download');
    target.searchParams.set('id', fileId);
    target.searchParams.set('export', 'download');
    target.searchParams.set('confirm', decodeHtmlEntities(confirmMatch[1]));
    if (uuidMatch) {
      target.searchParams.set('uuid', decodeHtmlEntities(uuidMatch[1]));
    }
    return target.toString();
  }

  return null;
}
