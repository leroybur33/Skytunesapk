import { cleanTrackMetadata } from './driveParser';
import {
  cleanLyricsArtistName,
  cleanLyricsTrackTitle,
  splitEmbeddedArtistTitle,
} from './lyricsParser';

export interface EmbeddedCoverArt {
  mimeType: string;
  data: Uint8Array;
  width: number;
  height: number;
}

export interface ParsedTrackTags {
  title: string;
  artist: string;
  album: string;
  source: 'id3v2' | 'id3v1' | 'filename';
  embeddedCover?: EmbeddedCoverArt;
}

export interface ArtworkPalette {
  id: string;
  primaryHex: string;
  secondaryHex: string;
  accentHex: string;
  textHex: string;
}

export const MIN_COVER_DIMENSION_PX = 600;

const ARTWORK_PALETTES: ArtworkPalette[] = [
  { id: 'indigo-coral', primaryHex: '#1E1B4B', secondaryHex: '#E11D48', accentHex: '#FDA4AF', textHex: '#FFFFFF' },
  { id: 'emerald-cyan', primaryHex: '#064E3B', secondaryHex: '#0284C7', accentHex: '#67E8F9', textHex: '#FFFFFF' },
  { id: 'violet-amber', primaryHex: '#3B0764', secondaryHex: '#D97706', accentHex: '#FCD34D', textHex: '#FFFFFF' },
  { id: 'midnight-magenta', primaryHex: '#0F172A', secondaryHex: '#C026D3', accentHex: '#F0ABFC', textHex: '#FFFFFF' },
  { id: 'crimson-gold', primaryHex: '#7F1D1D', secondaryHex: '#EA580C', accentHex: '#FDBA74', textHex: '#FFFFFF' },
  { id: 'teal-indigo', primaryHex: '#134E4A', secondaryHex: '#4338CA', accentHex: '#A5B4FC', textHex: '#FFFFFF' },
  { id: 'cobalt-rose', primaryHex: '#1E3A8A', secondaryHex: '#DB2777', accentHex: '#F9A8D4', textHex: '#FFFFFF' },
  { id: 'obsidian-lime', primaryHex: '#111827', secondaryHex: '#0D9488', accentHex: '#5EEAD4', textHex: '#FFFFFF' },
  { id: 'plum-sky', primaryHex: '#581C87', secondaryHex: '#2563EB', accentHex: '#93C5FD', textHex: '#FFFFFF' },
  { id: 'ruby-violet', primaryHex: '#881337', secondaryHex: '#6D28D9', accentHex: '#C4B5FD', textHex: '#FFFFFF' },
];

export function fnv1aHashHex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= (ch + (i & 0xff));
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export function normalizeArtworkKey(
  rawArtist: string,
  rawTitle: string,
  fallbackFileName?: string
): {
  cacheKey: string;
  hashHex: string;
  cleanArtist: string;
  cleanTitle: string;
} {
  let titleInput = (rawTitle || '').trim();
  let artistInput = (rawArtist || '').trim();
  if ((!titleInput || !artistInput) && fallbackFileName) {
    const fromFile = cleanTrackMetadata(fallbackFileName);
    if (!titleInput) titleInput = fromFile.title;
    if (!artistInput) artistInput = fromFile.artist;
  }
  const split = splitEmbeddedArtistTitle(titleInput, artistInput);
  const cleanTitle = cleanLyricsTrackTitle(split.title || titleInput || 'Untitled Track');
  const cleanArtist = cleanLyricsArtistName(split.artist || artistInput);

  const normTitle = cleanTitle
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const normArtist = cleanArtist
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const cacheKey = `${normArtist}::${normTitle || 'untitled'}`;
  const hashHex = fnv1aHashHex(cacheKey);
  return {
    cacheKey,
    hashHex,
    cleanArtist: cleanArtist || 'Unknown Artist',
    cleanTitle: cleanTitle || 'Untitled Track',
  };
}

export function isGenericUntaggedQuery(artist: string, title: string): boolean {
  const cleanA = cleanLyricsArtistName(artist);
  const cleanT = (title || '')
    .toLowerCase()
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim();
  if (!cleanT) return true;
  if (
    !cleanA &&
    /^(?:track\s*\d*|song\s*\d*|audio\s*\d*|recording\s*\d*|untitled(?:\s+track|\s+mix)?(?:\s*\d*)?|voice\s*\d*|clip\s*\d*|\d+)$/i.test(
      cleanT
    )
  ) {
    return true;
  }
  return false;
}

function normalizeComparisonTokens(text: string): string[] {
  return cleanLyricsTrackTitle(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 0);
}

export function scoreArtworkCandidate(
  candidateTitle: string,
  candidateArtist: string,
  queryTitle: string,
  queryArtist: string
): number {
  const reqTitleTokens = normalizeComparisonTokens(queryTitle);
  const candTitleTokens = normalizeComparisonTokens(candidateTitle);
  if (reqTitleTokens.length === 0 || candTitleTokens.length === 0) return -1;

  const reqTitleJoined = reqTitleTokens.join(' ');
  const candTitleJoined = candTitleTokens.join(' ');

  let titleScore = 0;
  if (reqTitleJoined === candTitleJoined) {
    titleScore = 60;
  } else {
    const reqSet = new Set(reqTitleTokens);
    const candSet = new Set(candTitleTokens);
    let overlap = 0;
    for (const tok of reqSet) {
      if (candSet.has(tok)) overlap++;
    }
    const recall = overlap / reqSet.size;
    const precision = overlap / candSet.size;
    if (recall < 0.75 || precision < 0.5) {
      return -1;
    }
    titleScore = Math.round((recall * 30) + (precision * 20));
  }

  const cleanReqArtist = cleanLyricsArtistName(queryArtist);
  const cleanCandArtist = cleanLyricsArtistName(candidateArtist);
  let artistScore = 0;
  if (cleanReqArtist) {
    if (!cleanCandArtist) return -1;
    const reqATokens = normalizeComparisonTokens(cleanReqArtist);
    const candATokens = normalizeComparisonTokens(cleanCandArtist);
    const reqAJoined = reqATokens.join(' ');
    const candAJoined = candATokens.join(' ');
    if (reqAJoined === candAJoined) {
      artistScore = 40;
    } else if (reqAJoined && candAJoined && (candAJoined.includes(reqAJoined) || reqAJoined.includes(candAJoined))) {
      artistScore = 30;
    } else {
      const reqASet = new Set(reqATokens);
      const candASet = new Set(candATokens);
      let aOverlap = 0;
      for (const tok of reqASet) {
        if (candASet.has(tok)) aOverlap++;
      }
      if (aOverlap === 0 || aOverlap / reqASet.size < 0.5) {
        return -1;
      }
      artistScore = Math.round((aOverlap / reqASet.size) * 26);
    }
  } else {
    // No artist known: require nearly exact title match of meaningful length
    if (titleScore < 55 || reqTitleJoined.length < 4) return -1;
    artistScore = 10;
  }

  return titleScore + artistScore;
}

export function upscaleItunesArtworkUrl(rawUrl: string, targetPx = 600): string {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const size = Math.max(600, Math.round(targetPx));
  return rawUrl.trim().replace(/\/\d+x\d+(?:bb|bf|sr)?\.(jpg|jpeg|png|webp)$/i, `/${size}x${size}bb.$1`);
}

export function readImageDimensions(
  bytes: Uint8Array
): { width: number; height: number; mimeType: string } | null {
  if (!bytes || bytes.length < 24) return null;

  // PNG signature: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    const width =
      ((bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19]) >>> 0;
    const height =
      ((bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23]) >>> 0;
    if (width > 0 && height > 0) {
      return { width, height, mimeType: 'image/png' };
    }
    return null;
  }

  // JPEG signature: FF D8
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 8 < bytes.length) {
      if (bytes[i] !== 0xff) {
        i++;
        continue;
      }
      while (i < bytes.length && bytes[i] === 0xff) i++;
      if (i >= bytes.length) break;
      const marker = bytes[i++];
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        continue;
      }
      if (i + 1 >= bytes.length) break;
      const segLen = (bytes[i] << 8) | bytes[i + 1];
      if (segLen < 2 || i + segLen > bytes.length) break;
      // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && i + 6 < bytes.length) {
        const height = (bytes[i + 3] << 8) | bytes[i + 4];
        const width = (bytes[i + 5] << 8) | bytes[i + 6];
        if (width > 0 && height > 0) {
          return { width, height, mimeType: 'image/jpeg' };
        }
      }
      i += segLen;
    }
    return null;
  }

  // WebP: RIFF....WEBP
  if (
    bytes.length >= 30 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    const tag = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
    if (tag === 'VP8X' && bytes.length >= 30) {
      const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      return { width, height, mimeType: 'image/webp' };
    }
    if (tag === 'VP8 ' && bytes.length >= 30) {
      const width = (bytes[26] | (bytes[27] << 8)) & 0x3fff;
      const height = (bytes[28] | (bytes[29] << 8)) & 0x3fff;
      if (width > 0 && height > 0) return { width, height, mimeType: 'image/webp' };
    }
  }

  return null;
}

function undoUnsynchronization(bytes: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < bytes.length; i++) {
    out.push(bytes[i]);
    if (bytes[i] === 0xff && i + 1 < bytes.length && bytes[i + 1] === 0x00) {
      i++;
    }
  }
  return new Uint8Array(out);
}

function decodeLatin1(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0) break;
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

function decodeId3TextBytes(encodingByte: number, payload: Uint8Array): string {
  if (!payload || payload.length === 0) return '';
  try {
    if (encodingByte === 0) {
      const zero = payload.indexOf(0);
      const slice = zero >= 0 ? payload.subarray(0, zero) : payload;
      return new TextDecoder('iso-8859-1').decode(slice).replace(/\0/g, '').trim();
    }
    if (encodingByte === 3) {
      const zero = payload.indexOf(0);
      const slice = zero >= 0 ? payload.subarray(0, zero) : payload;
      return new TextDecoder('utf-8').decode(slice).replace(/\0/g, '').trim();
    }
    if (encodingByte === 1 || encodingByte === 2) {
      // UTF-16 with or without BOM
      let isLittleEndian = false;
      let start = 0;
      if (payload.length >= 2) {
        if (payload[0] === 0xff && payload[1] === 0xfe) {
          isLittleEndian = true;
          start = 2;
        } else if (payload[0] === 0xfe && payload[1] === 0xff) {
          isLittleEndian = false;
          start = 2;
        }
      }
      let end = payload.length - ((payload.length - start) % 2);
      for (let i = start; i + 1 < end; i += 2) {
        if (payload[i] === 0 && payload[i + 1] === 0) {
          end = i;
          break;
        }
      }
      const decoder = new TextDecoder(isLittleEndian ? 'utf-16le' : 'utf-16be');
      return decoder.decode(payload.subarray(start, end)).replace(/\0/g, '').trim();
    }
  } catch {
    return decodeLatin1(payload).trim();
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(payload).replace(/\0/g, '').trim();
}

function parseApicFrame(frameData: Uint8Array, isId3v22: boolean): EmbeddedCoverArt | undefined {
  if (!frameData || frameData.length < 8) return undefined;
  const encoding = frameData[0];
  let offset = 1;
  let mimeType = 'image/jpeg';

  if (isId3v22) {
    if (offset + 3 > frameData.length) return undefined;
    const fmt = String.fromCharCode(
      frameData[offset],
      frameData[offset + 1],
      frameData[offset + 2]
    ).toUpperCase();
    offset += 3;
    mimeType = fmt === 'PNG' ? 'image/png' : 'image/jpeg';
  } else {
    let endMime = offset;
    while (endMime < frameData.length && frameData[endMime] !== 0) endMime++;
    const rawMime = decodeLatin1(frameData.subarray(offset, endMime)).trim().toLowerCase();
    if (rawMime.includes('png')) mimeType = 'image/png';
    else if (rawMime.includes('webp')) mimeType = 'image/webp';
    else if (rawMime.includes('jpeg') || rawMime.includes('jpg')) mimeType = 'image/jpeg';
    offset = Math.min(frameData.length, endMime + 1);
  }

  if (offset >= frameData.length) return undefined;
  // Picture type byte
  offset += 1;
  if (offset >= frameData.length) return undefined;

  // Description terminated by null (1 byte for enc 0/3, 2 bytes for enc 1/2)
  if (encoding === 1 || encoding === 2) {
    while (offset + 1 < frameData.length) {
      if (frameData[offset] === 0 && frameData[offset + 1] === 0) {
        offset += 2;
        break;
      }
      offset += 2;
    }
  } else {
    while (offset < frameData.length && frameData[offset] !== 0) offset++;
    if (offset < frameData.length) offset++;
  }

  if (offset >= frameData.length) return undefined;
  const imgBytes = frameData.subarray(offset);
  if (imgBytes.length < 32) return undefined;
  const dims = readImageDimensions(imgBytes);
  if (!dims) return undefined;
  return {
    mimeType: dims.mimeType || mimeType,
    data: imgBytes,
    width: dims.width,
    height: dims.height,
  };
}

export function parseMp3Id3Tags(bytes: Uint8Array, fallbackFileName?: string): ParsedTrackTags {
  let title = '';
  let artist = '';
  let album = '';
  let source: 'id3v2' | 'id3v1' | 'filename' = 'filename';
  let embeddedCover: EmbeddedCoverArt | undefined;

  if (
    bytes &&
    bytes.length >= 10 &&
    bytes[0] === 0x49 &&
    bytes[1] === 0x44 &&
    bytes[2] === 0x33
  ) {
    const versionMajor = bytes[3];
    const flags = bytes[5];
    const synchUnsync = (flags & 0x80) !== 0;
    const hasExtHeader = (flags & 0x40) !== 0;
    const tagSize =
      ((bytes[6] & 0x7f) << 21) |
      ((bytes[7] & 0x7f) << 14) |
      ((bytes[8] & 0x7f) << 7) |
      (bytes[9] & 0x7f);

    const endOffset = Math.min(bytes.length, 10 + tagSize);
    let body = bytes.subarray(10, endOffset);
    if (synchUnsync && versionMajor < 4) {
      body = undoUnsynchronization(body);
    }

    let pos = 0;
    if (hasExtHeader && body.length >= 4 && versionMajor >= 3) {
      const extSize =
        versionMajor === 4
          ? ((body[0] & 0x7f) << 21) |
            ((body[1] & 0x7f) << 14) |
            ((body[2] & 0x7f) << 7) |
            (body[3] & 0x7f)
          : (body[0] << 24) | (body[1] << 16) | (body[2] << 8) | body[3];
      if (versionMajor === 3) {
        pos = Math.min(body.length, 4 + Math.max(0, extSize));
      } else {
        pos = Math.min(body.length, Math.max(4, extSize));
      }
    }

    const headerLen = versionMajor === 2 ? 6 : 10;
    while (pos + headerLen <= body.length) {
      if (body[pos] === 0) break;
      let frameId = '';
      let frameSize = 0;
      let frameFlags = 0;

      if (versionMajor === 2) {
        frameId = String.fromCharCode(body[pos], body[pos + 1], body[pos + 2]);
        frameSize = (body[pos + 3] << 16) | (body[pos + 4] << 8) | body[pos + 5];
        pos += 6;
      } else {
        frameId = String.fromCharCode(body[pos], body[pos + 1], body[pos + 2], body[pos + 3]);
        if (versionMajor === 4) {
          frameSize =
            ((body[pos + 4] & 0x7f) << 21) |
            ((body[pos + 5] & 0x7f) << 14) |
            ((body[pos + 6] & 0x7f) << 7) |
            (body[pos + 7] & 0x7f);
        } else {
          frameSize =
            ((body[pos + 4] << 24) |
              (body[pos + 5] << 16) |
              (body[pos + 6] << 8) |
              body[pos + 7]) >>>
            0;
        }
        frameFlags = (body[pos + 8] << 8) | body[pos + 9];
        pos += 10;
      }

      if (!/^[A-Z0-9]{3,4}$/.test(frameId) || frameSize <= 0 || pos + frameSize > body.length) {
        break;
      }

      let framePayload = body.subarray(pos, pos + frameSize);
      pos += frameSize;

      // In ID3v2.4 per-frame unsynchronisation flag is bit 1 of low flags byte (0x0002)
      // and data length indicator is bit 0 (0x0001)
      if (versionMajor === 4) {
        if ((frameFlags & 0x0001) !== 0 && framePayload.length > 4) {
          framePayload = framePayload.subarray(4);
        }
        if ((frameFlags & 0x0002) !== 0) {
          framePayload = undoUnsynchronization(framePayload);
        }
      }

      if ((frameId === 'TIT2' || frameId === 'TT2') && framePayload.length > 1) {
        const val = decodeId3TextBytes(framePayload[0], framePayload.subarray(1));
        if (val) {
          title = val;
          source = 'id3v2';
        }
      } else if ((frameId === 'TPE1' || frameId === 'TP1') && framePayload.length > 1) {
        const val = decodeId3TextBytes(framePayload[0], framePayload.subarray(1));
        if (val) {
          artist = val;
          source = 'id3v2';
        }
      } else if ((frameId === 'TPE2' || frameId === 'TP2') && !artist && framePayload.length > 1) {
        const val = decodeId3TextBytes(framePayload[0], framePayload.subarray(1));
        if (val) {
          artist = val;
          source = 'id3v2';
        }
      } else if ((frameId === 'TALB' || frameId === 'TAL') && framePayload.length > 1) {
        const val = decodeId3TextBytes(framePayload[0], framePayload.subarray(1));
        if (val) {
          album = val;
        }
      } else if ((frameId === 'APIC' || frameId === 'PIC') && !embeddedCover) {
        embeddedCover = parseApicFrame(framePayload, versionMajor === 2);
      }
    }
  }

  // Fallback to ID3v1 (last 128 bytes "TAG")
  if ((!title || !artist) && bytes && bytes.length >= 128) {
    const start = bytes.length - 128;
    if (bytes[start] === 0x54 && bytes[start + 1] === 0x41 && bytes[start + 2] === 0x47) {
      const v1Title = decodeLatin1(bytes.subarray(start + 3, start + 33)).trim();
      const v1Artist = decodeLatin1(bytes.subarray(start + 33, start + 63)).trim();
      const v1Album = decodeLatin1(bytes.subarray(start + 63, start + 93)).trim();
      if (!title && v1Title) {
        title = v1Title;
        if (source === 'filename') source = 'id3v1';
      }
      if (!artist && v1Artist) {
        artist = v1Artist;
        if (source === 'filename') source = 'id3v1';
      }
      if (!album && v1Album) album = v1Album;
    }
  }

  // Filename fallback for missing title or artist
  if (fallbackFileName && (!title || !cleanLyricsArtistName(artist))) {
    const fromName = cleanTrackMetadata(fallbackFileName);
    if (!title) title = fromName.title;
    if (!cleanLyricsArtistName(artist)) {
      const cleanedFileArtist = cleanLyricsArtistName(fromName.artist);
      if (cleanedFileArtist) artist = cleanedFileArtist;
    }
  }

  const split = splitEmbeddedArtistTitle(title || 'Untitled Track', artist, album);
  return {
    title: split.title || title || 'Untitled Track',
    artist: split.artist || 'Unknown Artist',
    album: album || '',
    source,
    embeddedCover,
  };
}

export function pickArtworkPalette(artist: string, title: string): ArtworkPalette {
  const { hashHex } = normalizeArtworkKey(artist, title);
  const idx = parseInt(hashHex.slice(0, 8), 16) % ARTWORK_PALETTES.length;
  return ARTWORK_PALETTES[idx];
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function wrapTextLines(text: string, maxCharsPerLine: number, maxLines: number): string[] {
  const cleaned = (text || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return ['Untitled'];
  const words = cleaned.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharsPerLine) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        if (lines.length >= maxLines) break;
        current = word.slice(0, maxCharsPerLine);
      } else {
        lines.push(word.slice(0, maxCharsPerLine));
        if (lines.length >= maxLines) break;
      }
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  if (lines.length === maxLines) {
    const last = lines[maxLines - 1];
    if (words.join(' ').length > lines.join(' ').length && last.length > 3) {
      lines[maxLines - 1] = `${last.slice(0, Math.max(1, maxCharsPerLine - 1))}…`;
    }
  }
  return lines;
}

export function generateGradientArtworkSvg(
  rawTitle: string,
  rawArtist: string,
  size = MIN_COVER_DIMENSION_PX
): string {
  const safeSize = Math.max(MIN_COVER_DIMENSION_PX, Math.round(size));
  const title = (rawTitle || 'Untitled Track').trim() || 'Untitled Track';
  const artist = (rawArtist || 'Unknown Artist').trim() || 'Unknown Artist';
  const palette = pickArtworkPalette(artist, title);

  const initials = `${title.charAt(0)}${artist.charAt(0)}`.toUpperCase().replace(/[^A-Z0-9]/g, '') || 'ST';
  const titleLines = wrapTextLines(title, 18, 2);
  const artistLines = wrapTextLines(artist, 24, 1);

  const s = safeSize / 600;
  const cx = Math.round(450 * s);
  const cy = Math.round(150 * s);
  const rOuter = Math.round(210 * s);
  const rInner = Math.round(135 * s);
  const padX = Math.round(48 * s);
  const titleBaseY = titleLines.length > 1 ? Math.round(375 * s) : Math.round(418 * s);
  const titleLineStep = Math.round(58 * s);
  const artistY = Math.round(495 * s);

  const titleSvg = titleLines
    .map(
      (line, idx) =>
        `<text x="${padX}" y="${titleBaseY + idx * titleLineStep}" fill="${palette.textHex}" font-family="Noto Sans, sans-serif" font-size="${Math.round(46 * s)}" font-weight="bold">${escapeXml(line)}</text>`
    )
    .join('');

  const artistSvg = artistLines
    .map(
      (line) =>
        `<text x="${padX}" y="${artistY}" fill="${palette.accentHex}" font-family="Noto Sans, sans-serif" font-size="${Math.round(28 * s)}" font-weight="600">${escapeXml(line)}</text>`
    )
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${safeSize}" height="${safeSize}" viewBox="0 0 ${safeSize} ${safeSize}">
  <defs>
    <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${palette.primaryHex}" />
      <stop offset="100%" stop-color="${palette.secondaryHex}" />
    </linearGradient>
    <radialGradient id="glowGrad" cx="78%" cy="22%" r="60%">
      <stop offset="0%" stop-color="${palette.accentHex}" stop-opacity="0.35" />
      <stop offset="100%" stop-color="${palette.secondaryHex}" stop-opacity="0" />
    </radialGradient>
    <linearGradient id="scrimGrad" x1="0%" y1="40%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#000000" stop-opacity="0" />
      <stop offset="100%" stop-color="#000000" stop-opacity="0.58" />
    </linearGradient>
  </defs>
  <rect width="${safeSize}" height="${safeSize}" fill="url(#bgGrad)" />
  <rect width="${safeSize}" height="${safeSize}" fill="url(#glowGrad)" />
  <circle cx="${cx}" cy="${cy}" r="${rOuter}" fill="none" stroke="#FFFFFF" stroke-opacity="0.14" stroke-width="${Math.max(2, Math.round(3 * s))}" />
  <circle cx="${cx}" cy="${cy}" r="${rInner}" fill="none" stroke="${palette.accentHex}" stroke-opacity="0.28" stroke-width="${Math.max(2, Math.round(4 * s))}" />
  <rect width="${safeSize}" height="${safeSize}" fill="url(#scrimGrad)" />
  <rect x="${padX}" y="${Math.round(48 * s)}" width="${Math.round(88 * s)}" height="${Math.round(88 * s)}" rx="${Math.round(22 * s)}" fill="#000000" fill-opacity="0.28" stroke="#FFFFFF" stroke-opacity="0.22" stroke-width="${Math.max(1, Math.round(2 * s))}" />
  <text x="${Math.round(92 * s)}" y="${Math.round(106 * s)}" text-anchor="middle" fill="#FFFFFF" font-family="Noto Sans, sans-serif" font-size="${Math.round(36 * s)}" font-weight="bold">${escapeXml(initials)}</text>
  <rect x="${padX}" y="${Math.round(308 * s)}" width="${Math.round(56 * s)}" height="${Math.round(6 * s)}" rx="${Math.round(3 * s)}" fill="${palette.accentHex}" />
  ${titleSvg}
  ${artistSvg}
</svg>`;
}

export function generateGradientArtworkDataUrl(
  title: string,
  artist: string,
  size = MIN_COVER_DIMENSION_PX
): string {
  const svg = generateGradientArtworkSvg(title, artist, size);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function buildArtworkImageUrl(params: {
  title?: string;
  artist?: string;
  album?: string;
  fileName?: string;
  streamUrl?: string;
  trackId?: string;
  size?: 128 | 256 | 600;
}): string {
  const q = new URLSearchParams();
  if (params.title) q.set('title', params.title);
  if (params.artist) q.set('artist', params.artist);
  if (params.album) q.set('album', params.album);
  if (params.fileName) q.set('fileName', params.fileName);
  if (params.streamUrl && !params.streamUrl.startsWith('blob:')) {
    q.set('streamUrl', params.streamUrl);
  }
  if (params.trackId) q.set('trackId', params.trackId);
  if (params.size) {
    q.set('size', String(params.size));
    if (params.size <= 256) {
      q.set('thumb', '1');
    }
  }
  return `/api/artwork/image?${q.toString()}`;
}
