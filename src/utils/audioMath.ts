import type { EqPreset, NeonPreset, SkytunesSettings } from '../types/skytunes';

export const EQ_BANDS = [
  { freq: 32, label: '32' },
  { freq: 64, label: '64' },
  { freq: 125, label: '125' },
  { freq: 250, label: '250' },
  { freq: 500, label: '500' },
  { freq: 1000, label: '1K' },
  { freq: 2000, label: '2K' },
  { freq: 4000, label: '4K' },
  { freq: 8000, label: '8K' },
  { freq: 16000, label: '16K' },
] as const;

export const DEFAULT_EQ_PRESETS: EqPreset[] = [
  { id: 'flat', name: 'Flat Reference', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { id: 'bass-boost', name: 'Bass Boost', gains: [7, 6, 4.5, 2, 0.5, 0, 0, 0, 0, 0] },
  { id: 'rock', name: 'Rock', gains: [4.5, 3.5, 1.5, -1, -2, 0, 2.5, 4, 5, 4.5] },
  { id: 'hip-hop', name: 'Hip-Hop', gains: [6.5, 5.5, 3.5, 1, -1, -0.5, 1, 2.5, 3.5, 3] },
  { id: 'vocal-clarity', name: 'Vocal Clarity', gains: [-2, -1.5, 0, 2, 4, 4.5, 3.5, 2, 1, 0] },
  { id: 'alien-sub', name: 'Alien Sub-Bass', gains: [6.5, 5.5, 3.5, 1.5, 0, 0, 1, 2, 3, 2.5] },
  { id: 'hyperdrive', name: 'Hyperdrive', gains: [4.5, 3.5, 1.5, -1, -1.5, 1, 3, 4.5, 5, 4] },
  { id: 'nebula-warmth', name: 'Nebula Warmth', gains: [3.5, 4, 3, 1.5, 0.5, -0.5, -1, -1.5, -2, -2.5] },
  { id: 'cockpit-crisp', name: 'Cockpit Crisp', gains: [2, 1.5, 0, -0.5, 0, 1.5, 3, 4.5, 5.5, 5] },
];

export const NEON_PRESETS: NeonPreset[] = [
  { id: 'ion-cyan', name: 'Ion Cyan', hex: '#00F0FF' },
  { id: 'plasma-emerald', name: 'Plasma Emerald', hex: '#00FF9D' },
  { id: 'hyperion-violet', name: 'Hyperion Violet', hex: '#B84DFF' },
  { id: 'solar-amber', name: 'Solar Amber', hex: '#FFAA00' },
  { id: 'crimson-warp', name: 'Crimson Warp', hex: '#FF3366' },
];

export const DEFAULT_SETTINGS: SkytunesSettings = {
  themeMode: 'auto',
  neonColorHex: '#00F0FF',
  pulseSpeed: 1.0,
  crossfadeSeconds: 4,
  streamQuality: 'lossless',
  lowPowerBackground: true,
  volumeNormalization: true,
  eqEnabled: true,
  activeEqPresetId: 'bass-boost',
  eqGains: [...DEFAULT_EQ_PRESETS[1].gains],
  customEqPresets: [],
};

export function clampEqGain(db: number): number {
  if (!Number.isFinite(db)) return 0;
  return Math.max(-12, Math.min(12, Math.round(db * 2) / 2));
}

const BASS_INDICES = [0, 1, 2];
const MIDS_INDICES = [3, 4, 5, 6];
const TREBLE_INDICES = [7, 8, 9];

export function computeToneTripletFromGains(gains: number[]): {
  bass: number;
  mids: number;
  treble: number;
} {
  const avg = (indices: number[]) => {
    const sum = indices.reduce((acc, i) => acc + (gains[i] ?? 0), 0);
    return clampEqGain(sum / indices.length);
  };
  return {
    bass: avg(BASS_INDICES),
    mids: avg(MIDS_INDICES),
    treble: avg(TREBLE_INDICES),
  };
}

export function applyToneTripletToGains(
  gains: number[],
  band: 'bass' | 'mids' | 'treble',
  targetDb: number
): number[] {
  const next = Array.from({ length: 10 }, (_, idx) => clampEqGain(gains[idx] ?? 0));
  const indices =
    band === 'bass' ? BASS_INDICES : band === 'mids' ? MIDS_INDICES : TREBLE_INDICES;
  const currentAvg =
    indices.reduce((acc, i) => acc + next[i], 0) / Math.max(1, indices.length);
  const delta = targetDb - currentAvg;
  for (const idx of indices) {
    next[idx] = clampEqGain(next[idx] + delta);
  }
  return next;
}

export function calculateCrossfadeGains(
  progressRatio: number,
  curve: 'equal-power' | 'linear' = 'equal-power'
): { outgoing: number; incoming: number } {
  const t = Math.max(0, Math.min(1, progressRatio));
  if (curve === 'linear') {
    return {
      outgoing: Number((1 - t).toFixed(4)),
      incoming: Number(t.toFixed(4)),
    };
  }
  const outgoing = Math.cos((t * Math.PI) / 2);
  const incoming = Math.sin((t * Math.PI) / 2);
  return {
    outgoing: Number(outgoing.toFixed(4)),
    incoming: Number(incoming.toFixed(4)),
  };
}

export function hexToRgbTriplet(hex: string): string {
  const clean = hex.replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    return '0 240 255';
  }
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `${r} ${g} ${b}`;
}

export function getContrastTextHex(bgHex: string): string {
  const clean = bgHex.replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    return '#020617';
  }
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const r = toLinear(parseInt(clean.slice(0, 2), 16));
  const g = toLinear(parseInt(clean.slice(2, 4), 16));
  const b = toLinear(parseInt(clean.slice(4, 6), 16));
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.36 ? '#020617' : '#F8FAFC';
}

export function computePulseDurationMs(speedMultiplier: number): number {
  if (!Number.isFinite(speedMultiplier) || speedMultiplier <= 0) {
    return 0;
  }
  const clamped = Math.max(0.25, Math.min(3.0, speedMultiplier));
  return Math.round(3000 / clamped);
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '0:00';
  }
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
