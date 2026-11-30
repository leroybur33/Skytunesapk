import type { SyncedLyricLine } from '../types/skytunes';

const TIMESTAMP_TAG_RE = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

export function parseLrcLyrics(lrcText: string): SyncedLyricLine[] {
  if (!lrcText || typeof lrcText !== 'string') return [];
  const parsed: SyncedLyricLine[] = [];
  const rawLines = lrcText.split(/\r?\n/);

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const times: number[] = [];
    TIMESTAMP_TAG_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = TIMESTAMP_TAG_RE.exec(trimmed)) !== null) {
      const mins = Number(match[1]);
      const secs = Number(match[2]);
      const fracRaw = match[3] || '0';
      const frac =
        fracRaw.length === 3
          ? Number(fracRaw) / 1000
          : fracRaw.length === 2
            ? Number(fracRaw) / 100
            : Number(fracRaw) / 10;
      if (Number.isFinite(mins) && Number.isFinite(secs) && Number.isFinite(frac)) {
        times.push(mins * 60 + secs + frac);
      }
    }

    if (times.length === 0) continue;
    const text = trimmed.replace(TIMESTAMP_TAG_RE, '').trim();
    if (!text) continue;

    for (const timeSec of times) {
      parsed.push({ timeSec: Number(timeSec.toFixed(3)), text });
    }
  }

  parsed.sort((a, b) => a.timeSec - b.timeSec);
  return parsed;
}

export function findActiveLyricIndex(
  lines: SyncedLyricLine[],
  currentTimeSec: number
): number {
  if (!lines || lines.length === 0 || !Number.isFinite(currentTimeSec)) return -1;
  const t = currentTimeSec + 0.12;
  if (t < lines[0].timeSec) return -1;

  let lo = 0;
  let hi = lines.length - 1;
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].timeSec <= t) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}
