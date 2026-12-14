export type DpadDirection = 'up' | 'down' | 'left' | 'right';

export interface SpatialRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface SpatialCandidate {
  id: string;
  rect: SpatialRect;
}

export interface FirestickOptimizationProfile {
  mode: 'firestick' | 'standard';
  disableBackdropBlur: boolean;
  disableAmbientPulse: boolean;
  disableSpectrumRaf: boolean;
  fastRowRendering: boolean;
  overscanPaddingPx: number;
}

const FIRE_TV_UA_PATTERN = /\b(AFT[A-Z0-9]+|Amazon|Fire\s?TV|KFT[A-Z0-9]+|Silk)\b/i;

export function detectFirestickDevice(
  userAgent?: string,
  nativeBridgeResult?: boolean
): boolean {
  if (nativeBridgeResult === true) return true;
  const ua =
    userAgent ??
    (typeof navigator !== 'undefined' ? navigator.userAgent || '' : '');
  if (!ua) return false;
  if (FIRE_TV_UA_PATTERN.test(ua)) return true;
  // Secondary match: Amazon Android TV builds sometimes include FireOS + TV tokens
  if (/Android/i.test(ua) && /\bTV\b/i.test(ua) && /Amazon|AFT/i.test(ua)) {
    return true;
  }
  return false;
}

export function getFirestickOptimizationProfile(
  firestickMode: boolean
): FirestickOptimizationProfile {
  if (firestickMode) {
    return {
      mode: 'firestick',
      disableBackdropBlur: true,
      disableAmbientPulse: true,
      disableSpectrumRaf: true,
      fastRowRendering: true,
      overscanPaddingPx: 24,
    };
  }
  return {
    mode: 'standard',
    disableBackdropBlur: false,
    disableAmbientPulse: false,
    disableSpectrumRaf: false,
    fastRowRendering: false,
    overscanPaddingPx: 0,
  };
}

export function getNextDpadCandidate(
  candidates: SpatialCandidate[],
  currentId: string,
  direction: DpadDirection
): string | null {
  const current = candidates.find((c) => c.id === currentId);
  if (!current) {
    return candidates[0]?.id ?? null;
  }

  const cx = (current.rect.left + current.rect.right) / 2;
  const cy = (current.rect.top + current.rect.bottom) / 2;

  let bestId: string | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const cand of candidates) {
    if (cand.id === currentId) continue;
    const width = cand.rect.right - cand.rect.left;
    const height = cand.rect.bottom - cand.rect.top;
    if (width <= 0 || height <= 0) continue;

    const tx = (cand.rect.left + cand.rect.right) / 2;
    const ty = (cand.rect.top + cand.rect.bottom) / 2;

    const dx = tx - cx;
    const dy = ty - cy;

    let primaryDist = 0;
    let secondaryDist = 0;
    let overlapsCrossAxis = false;

    if (direction === 'right') {
      if (dx <= 4) continue;
      primaryDist = dx;
      secondaryDist = Math.abs(dy);
      overlapsCrossAxis =
        cand.rect.bottom > current.rect.top + 2 &&
        cand.rect.top < current.rect.bottom - 2;
    } else if (direction === 'left') {
      if (dx >= -4) continue;
      primaryDist = -dx;
      secondaryDist = Math.abs(dy);
      overlapsCrossAxis =
        cand.rect.bottom > current.rect.top + 2 &&
        cand.rect.top < current.rect.bottom - 2;
    } else if (direction === 'down') {
      if (dy <= 4) continue;
      primaryDist = dy;
      secondaryDist = Math.abs(dx);
      overlapsCrossAxis =
        cand.rect.right > current.rect.left + 2 &&
        cand.rect.left < current.rect.right - 2;
    } else {
      if (dy >= -4) continue;
      primaryDist = -dy;
      secondaryDist = Math.abs(dx);
      overlapsCrossAxis =
        cand.rect.right > current.rect.left + 2 &&
        cand.rect.left < current.rect.right - 2;
    }

    // Strongly favor aligned items in the same column/row over off-axis diagonal jumps
    const crossPenalty = overlapsCrossAxis ? secondaryDist * 1.15 : secondaryDist * 3.2;
    const score = primaryDist + crossPenalty;

    if (score < bestScore) {
      bestScore = score;
      bestId = cand.id;
    }
  }

  return bestId;
}

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'a[href]',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

export function collectFocusableElements(root: HTMLElement): HTMLElement[] {
  const nodes = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return nodes.filter((el) => {
    if (el.getAttribute('aria-hidden') === 'true') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
}

export function moveFocusByDirection(
  root: HTMLElement,
  current: HTMLElement | null,
  direction: DpadDirection
): HTMLElement | null {
  const elements = collectFocusableElements(root);
  if (elements.length === 0) return null;

  if (!current || !root.contains(current)) {
    const first = elements[0];
    first.focus();
    first.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    return first;
  }

  const currentIdx = elements.indexOf(current);
  if (currentIdx === -1) {
    const first = elements[0];
    first.focus();
    first.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    return first;
  }

  const candidates: SpatialCandidate[] = elements.map((el, idx) => {
    const r = el.getBoundingClientRect();
    return {
      id: String(idx),
      rect: {
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
      },
    };
  });

  const nextId = getNextDpadCandidate(candidates, String(currentIdx), direction);
  if (!nextId) return null;
  const target = elements[Number(nextId)];
  if (!target) return null;
  target.focus();
  target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  return target;
}
