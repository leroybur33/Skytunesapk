import type {
  AudioOutputProfile,
  AudioOutputRoute,
  AudioOutputTarget,
  DetectedAudioOutputType,
  EqPreset,
  NeonPreset,
  SkytunesSettings,
  TrackAudioSpecs,
} from '../types/skytunes';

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
  { id: 'flat', name: 'Flat', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { id: 'bass-boost', name: 'Bass Boost', gains: [7, 6, 4.5, 2, 0.5, 0, 0, 0, 0, 0] },
  { id: 'rock', name: 'Rock', gains: [4.5, 3.5, 1.5, -1, -2, 0, 2.5, 4, 5, 4.5] },
  { id: 'vocal-clarity', name: 'Vocal', gains: [-2, -1.5, 0, 2, 4, 4.5, 3.5, 2, 1, 0] },
  { id: 'treble', name: 'Treble', gains: [-1, -0.5, 0, 0, 0.5, 1.5, 3, 5, 6.5, 7] },
  { id: 'edm-club', name: 'EDM / Club', gains: [7.5, 6, 3.5, 0, -1.5, 0.5, 2.5, 4.5, 5.5, 4] },
  { id: 'hip-hop', name: 'Hip-Hop', gains: [6.5, 5.5, 3.5, 1, -1, -0.5, 1, 2.5, 3.5, 3] },
  { id: 'acoustic', name: 'Acoustic Studio', gains: [2.5, 2, 1, 0, 1.5, 2, 2.5, 3, 2.5, 1.5] },
  { id: 'late-night', name: 'Late Night', gains: [3, 2, 0.5, -0.5, 0, 1, 1.5, 0.5, -1, -2] },
  { id: 'podcast-voice', name: 'Spoken / Podcast', gains: [-6, -4, -1.5, 1, 3.5, 4.5, 4, 2, 0, -2] },
];

export const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2] as const;

export const NEON_PRESETS: NeonPreset[] = [
  { id: 'ion-cyan', name: 'Ion Cyan', hex: '#00F0FF' },
  { id: 'plasma-emerald', name: 'Plasma Emerald', hex: '#00FF9D' },
  { id: 'hyperion-violet', name: 'Hyperion Violet', hex: '#B84DFF' },
  { id: 'solar-amber', name: 'Solar Amber', hex: '#FFAA00' },
  { id: 'crimson-warp', name: 'Crimson Warp', hex: '#FF3366' },
];

export const DEFAULT_OUTPUT_PROFILES: Record<AudioOutputRoute, AudioOutputProfile> = {
  speaker: {
    eqEnabled: true,
    activeEqPresetId: 'flat',
    eqGains: [...DEFAULT_EQ_PRESETS[0].gains],
    eqPreampDb: 0,
    bassBoostStrength: 0,
    virtualizerStrength: 0,
    volumeNormalization: true,
    spatializerEnabled: false,
    headTrackingEnabled: false,
  },
  bluetooth: {
    eqEnabled: true,
    activeEqPresetId: 'bass-boost',
    eqGains: [...DEFAULT_EQ_PRESETS[1].gains],
    eqPreampDb: 0,
    bassBoostStrength: 350,
    virtualizerStrength: 250,
    volumeNormalization: true,
    spatializerEnabled: true,
    headTrackingEnabled: false,
  },
  headphones: {
    eqEnabled: true,
    activeEqPresetId: 'flat',
    eqGains: [...DEFAULT_EQ_PRESETS[0].gains],
    eqPreampDb: 0,
    bassBoostStrength: 200,
    virtualizerStrength: 450,
    volumeNormalization: true,
    spatializerEnabled: true,
    headTrackingEnabled: true,
  },
};

export const DEFAULT_SETTINGS: SkytunesSettings = {
  themeMode: 'auto',
  neonColorHex: '#00F0FF',
  pulseSpeed: 1.0,
  crossfadeSeconds: 0, // 0 = Gapless
  streamQuality: 'lossless',
  lowPowerBackground: true,
  volumeNormalization: true,
  streamCacheEnabled: true,
  streamCacheLimitMb: 500,
  eqEnabled: true,
  activeEqPresetId: 'flat',
  eqGains: [...DEFAULT_EQ_PRESETS[0].gains],
  eqPreampDb: 0,
  stereoBalance: 0,
  playbackRate: 1,
  visualizerStyle: 'bars',
  customEqPresets: [],
  firestickMode: false,
  bassBoostStrength: 0,
  virtualizerStrength: 0,
  spatializerEnabled: false,
  headTrackingEnabled: false,
  perOutputMemoryEnabled: true,
  audioOutputTarget: 'auto',
  perOutputProfiles: {
    speaker: { ...DEFAULT_OUTPUT_PROFILES.speaker, eqGains: [...DEFAULT_OUTPUT_PROFILES.speaker.eqGains] },
    bluetooth: { ...DEFAULT_OUTPUT_PROFILES.bluetooth, eqGains: [...DEFAULT_OUTPUT_PROFILES.bluetooth.eqGains] },
    headphones: { ...DEFAULT_OUTPUT_PROFILES.headphones, eqGains: [...DEFAULT_OUTPUT_PROFILES.headphones.eqGains] },
  },
};

export function clampEqGain(db: number): number {
  if (!Number.isFinite(db)) return 0;
  return Math.max(-12, Math.min(12, Math.round(db * 2) / 2));
}

export function clampAudioFxStrength(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(1000, Math.round(val)));
}

export function clampPercent(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(100, Math.round(val)));
}

export function clampCrossfadeSeconds(seconds: number): number {
  if (!Number.isFinite(seconds)) return 0;
  return Math.max(0, Math.min(12, Math.round(seconds)));
}

export function clampStereoBalance(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(-1, Math.min(1, Math.round(val * 20) / 20));
}

export function clampPlaybackRate(rate: number): number {
  if (!Number.isFinite(rate)) return 1;
  return Math.max(0.5, Math.min(2, Math.round(rate * 100) / 100));
}

export function dbToLinearGain(db: number): number {
  const clamped = clampEqGain(db);
  return Number(Math.pow(10, clamped / 20).toFixed(4));
}

export interface EqCurvePoint {
  bandIndex: number;
  freqLabel: string;
  gainDb: number;
  x: number;
  y: number;
}

export function computeEqCurvePoints(
  gains: number[],
  width = 560,
  height = 140,
  padX = 20,
  padY = 14
): EqCurvePoint[] {
  const usableW = Math.max(1, width - padX * 2);
  const usableH = Math.max(1, height - padY * 2);
  return EQ_BANDS.map((band, idx) => {
    const gainDb = clampEqGain(gains[idx] ?? 0);
    const x = (idx / (EQ_BANDS.length - 1)) * usableW + padX;
    const normalized = (12 - gainDb) / 24;
    const y = normalized * usableH + padY;
    return {
      bandIndex: idx,
      freqLabel: band.label,
      gainDb,
      x: Number(x.toFixed(1)),
      y: Number(y.toFixed(1)),
    };
  });
}

export function svgYToEqGain(
  y: number,
  height = 140,
  padY = 14
): number {
  const usableH = Math.max(1, height - padY * 2);
  const ratio = Math.max(0, Math.min(1, (y - padY) / usableH));
  return clampEqGain(12 - ratio * 24);
}

/**
 * Interpolate 10-band EQ dB gains onto an arbitrary hardware Equalizer band layout
 * (e.g., 5-band Android Qualcomm/MediaTek DSP: 60Hz, 230Hz, 910Hz, 3.6kHz, 14kHz).
 * Uses log-frequency linear interpolation and clamps cleanly to device min/max dB range.
 */
export function mapEqBandsToHardware(
  gains10: number[],
  centerFreqsHz: number[],
  minDb = -15,
  maxDb = 15,
  preampDb = 0
): number[] {
  if (!Array.isArray(centerFreqsHz) || centerFreqsHz.length === 0) {
    return [];
  }
  const safeGains = Array.from({ length: EQ_BANDS.length }, (_, i) => clampEqGain(gains10[i] ?? 0));
  const safePreamp = clampEqGain(preampDb);
  const bandLogs = EQ_BANDS.map((b) => Math.log2(b.freq));

  return centerFreqsHz.map((rawHz) => {
    const hz = Math.max(20, Math.min(20000, Number(rawHz) || 1000));
    const logHz = Math.log2(hz);

    let interpolated = 0;
    if (logHz <= bandLogs[0]) {
      interpolated = safeGains[0];
    } else if (logHz >= bandLogs[bandLogs.length - 1]) {
      interpolated = safeGains[safeGains.length - 1];
    } else {
      for (let i = 0; i < bandLogs.length - 1; i++) {
        if (logHz >= bandLogs[i] && logHz <= bandLogs[i + 1]) {
          const span = bandLogs[i + 1] - bandLogs[i];
          const t = span > 0 ? (logHz - bandLogs[i]) / span : 0;
          interpolated = safeGains[i] * (1 - t) + safeGains[i + 1] * t;
          break;
        }
      }
    }

    const combined = interpolated + safePreamp;
    return Number(Math.max(minDb, Math.min(maxDb, combined)).toFixed(2));
  });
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

export interface CrossfadeSchedule {
  mode: 'gapless' | 'crossfade';
  effectiveSeconds: number;
  triggerAtRemainingSec: number;
  preloadLeadSec: number;
}

export function computeCrossfadeSchedule(
  requestedSec: number,
  trackDurationSec: number
): CrossfadeSchedule {
  const clamped = clampCrossfadeSeconds(requestedSec);
  const dur = Number.isFinite(trackDurationSec) ? Math.max(0, trackDurationSec) : 0;

  if (clamped === 0 || (dur > 0 && dur <= clamped + 2)) {
    return {
      mode: 'gapless',
      effectiveSeconds: 0,
      triggerAtRemainingSec: 0,
      preloadLeadSec: dur > 0 ? Math.min(5, Math.max(1, dur * 0.25)) : 4,
    };
  }

  return {
    mode: 'crossfade',
    effectiveSeconds: clamped,
    triggerAtRemainingSec: clamped,
    preloadLeadSec: Math.min(dur * 0.5, clamped + 4),
  };
}

export const NORMALIZATION_MAX_BOOST_DB = 6.0;
export const NORMALIZATION_HEADROOM_DB = -6.0;
export const NORMALIZATION_HEADROOM_LINEAR = 0.501187; // 10^(-6/20)
export const TRUE_PEAK_LIMITER_CEILING_DB = -1.0;
export const TRUE_PEAK_LIMITER_CEILING_LINEAR = 0.891251; // 10^(-1/20)
export const SANE_LOUDNESS_ENHANCER_MB = 180; // Sane tuned LoudnessEnhancer target (+1.8 dB)
export const MAX_LOUDNESS_ENHANCER_MB = 600; // Capped at +6.0 dB max

export interface NormalizationGainResult {
  appliedGainDb: number;
  linearGain: number;
  loudnessEnhancerMb: number;
  limiterCeilingDb: number;
  clippedLimited: boolean;
  headroomDb: number;
  headroomLinear: number;
}

/**
 * Studio soft-clipping transfer function with true-peak ceiling (-1.0 dBFS / 0.89125).
 * Below knee (-3.0 dBFS / 0.7079), function is strictly 100% linear (zero distortion).
 * Between knee and ceiling, uses continuous C1 hyperbolic tangent curve.
 * Output mathematically NEVER exceeds ceilingDb (and never exceeds 0 dBFS / 1.0).
 */
export function softClipSample(
  sample: number,
  ceilingDb = TRUE_PEAK_LIMITER_CEILING_DB,
  kneeDb = -3.0
): number {
  if (!Number.isFinite(sample)) return 0;
  const ceiling = Math.pow(10, ceilingDb / 20); // ~0.89125 for -1 dB
  const knee = Math.pow(10, kneeDb / 20);       // ~0.70795 for -3 dB
  const abs = Math.abs(sample);
  if (abs <= knee) {
    return sample;
  }
  const diff = ceiling - knee;
  const saturated = knee + diff * Math.tanh((abs - knee) / diff);
  return (sample < 0 ? -1 : 1) * Math.min(ceiling, saturated);
}

/**
 * Generates an anti-aliased soft-clipping curve table for Web Audio WaveShaperNode.
 * Output samples are strictly bounded to [-ceiling, ceiling] where ceiling = 10^(ceilingDb / 20) <= 0.89125 (-1 dBFS).
 */
export function generateSoftClipCurve(
  sampleCount = 4096,
  ceilingDb = TRUE_PEAK_LIMITER_CEILING_DB,
  kneeDb = -3.0
): Float32Array {
  const curve = new Float32Array(sampleCount);
  const half = (sampleCount - 1) / 2;
  for (let i = 0; i < sampleCount; i++) {
    const x = (i - half) / half; // ranges from -1.0 to +1.0
    curve[i] = Math.abs(x) < 1e-9 ? 0 : softClipSample(x, ceilingDb, kneeDb);
  }
  return curve;
}

/**
 * ReplayGain-style normalization gain calculation with true-peak safety ceiling and -6 dB headroom stage.
 * Uses track ReplayGain tags when present, capped at +6 dB max boost with -6 dB headroom before EQ/effects.
 */
export function calculateNormalizationGainDb(input: {
  enabled: boolean;
  trackGainDb?: number;
  trackPeak?: number;
  measuredIntegratedLufs?: number;
  targetLufs?: number;
  preampDb?: number;
  maxBoostDb?: number;
  maxCutDb?: number;
}): NormalizationGainResult {
  if (!input.enabled) {
    return {
      appliedGainDb: 0,
      linearGain: 1,
      loudnessEnhancerMb: 0,
      limiterCeilingDb: 0,
      clippedLimited: false,
      headroomDb: 0,
      headroomLinear: 1.0,
    };
  }

  const targetLufs = Number.isFinite(input.targetLufs) ? Number(input.targetLufs) : -14;
  // Requirement 2: Cap normalization boost at +6 dB max
  const maxBoostDb = Number.isFinite(input.maxBoostDb)
    ? Math.min(NORMALIZATION_MAX_BOOST_DB, Math.max(0, Number(input.maxBoostDb)))
    : NORMALIZATION_MAX_BOOST_DB;
  const maxCutDb = Number.isFinite(input.maxCutDb) ? Math.min(0, Number(input.maxCutDb)) : -12.0;
  const preampDb = clampEqGain(input.preampDb ?? 0);

  // Requirement 4: Tune target gain to sane values, not max (+1.8 dB default conservative boost instead of +3 to +8 dB)
  let desiredDb = 1.8;
  if (Number.isFinite(input.trackGainDb)) {
    desiredDb = Number(input.trackGainDb) + preampDb;
  } else if (Number.isFinite(input.measuredIntegratedLufs)) {
    desiredDb = targetLufs - Number(input.measuredIntegratedLufs) + preampDb;
  } else {
    desiredDb = 1.8 + preampDb * 0.3;
  }

  let boundedDb = Math.max(maxCutDb, Math.min(maxBoostDb, desiredDb));
  let clippedLimited = false;

  if (Number.isFinite(input.trackPeak) && Number(input.trackPeak) > 0) {
    const peak = Number(input.trackPeak);
    const maxSafeDbBeforeClip = -20 * Math.log10(peak) - 0.5; // keep safety margin
    if (boundedDb > maxSafeDbBeforeClip) {
      boundedDb = Math.max(maxCutDb, Math.min(maxBoostDb, maxSafeDbBeforeClip));
      clippedLimited = true;
    }
  }

  const appliedGainDb = Number(boundedDb.toFixed(2));
  const linearGain = Number(Math.pow(10, appliedGainDb / 20).toFixed(4));
  // Requirement 2 & 4: Cap LoudnessEnhancer target gain at +6 dB max (600 mB) and tune to sane values
  const loudnessEnhancerMb = Math.max(
    0,
    Math.min(MAX_LOUDNESS_ENHANCER_MB, Math.round(Math.max(0, appliedGainDb) * 100))
  );

  return {
    appliedGainDb,
    linearGain,
    loudnessEnhancerMb,
    limiterCeilingDb: TRUE_PEAK_LIMITER_CEILING_DB,
    clippedLimited,
    headroomDb: NORMALIZATION_HEADROOM_DB,
    headroomLinear: NORMALIZATION_HEADROOM_LINEAR,
  };
}

export function dbGainToLoudnessEnhancerMb(gainDb: number, maxMb = MAX_LOUDNESS_ENHANCER_MB): number {
  if (!Number.isFinite(gainDb) || gainDb <= 0) return 0;
  return Math.max(0, Math.min(maxMb, Math.round(gainDb * 100)));
}

export function computeSleepTimerFadeFactor(
  remainingMs: number,
  fadeWindowMs = 15000,
  fadeOutEnabled = true
): number {
  if (!fadeOutEnabled) return 1;
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return 0;
  if (fadeWindowMs <= 0 || remainingMs >= fadeWindowMs) return 1;
  return Number(Math.max(0, Math.min(1, remainingMs / fadeWindowMs)).toFixed(4));
}

export function computeRemainingSleepSec(endsAtMs: number | null, nowMs: number): number | null {
  if (endsAtMs == null || !Number.isFinite(endsAtMs)) return null;
  const rem = Math.ceil((endsAtMs - nowMs) / 1000);
  return Math.max(0, rem);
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

export function formatTotalRuntime(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) {
    return '';
  }
  const minsTotal = Math.round(totalSeconds / 60);
  if (minsTotal < 60) {
    return `${Math.max(1, minsTotal)}m`;
  }
  const hrs = Math.floor(minsTotal / 60);
  const mins = minsTotal % 60;
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
}

export interface EqHeadroomStatus {
  peakBandDb: number;
  combinedPeakDb: number;
  recommendedPreampDb: number;
  isClippingRisk: boolean;
  summaryText: string;
}

export function computeEqHeadroomStatus(
  eqEnabled: boolean,
  gains: number[],
  preampDb: number
): EqHeadroomStatus {
  if (!eqEnabled) {
    return {
      peakBandDb: 0,
      combinedPeakDb: 0,
      recommendedPreampDb: 0,
      isClippingRisk: false,
      summaryText: 'Bypassed · Flat signal',
    };
  }
  const clampedGains = Array.from({ length: EQ_BANDS.length }, (_, i) => clampEqGain(gains[i] ?? 0));
  const clampedPreamp = clampEqGain(preampDb);
  const peakBandDb = Math.max(0, ...clampedGains);
  const minBandDb = Math.min(0, ...clampedGains);
  const combinedPeakDb = Number((peakBandDb + clampedPreamp).toFixed(1));
  const recommendedPreampDb = clampEqGain(-peakBandDb * 0.65);
  const isClippingRisk = combinedPeakDb > 9;
  const maxAbs = Math.max(Math.abs(peakBandDb), Math.abs(minBandDb));

  let summaryText = 'Flat curve';
  if (maxAbs > 0) {
    const bassAvg = clampEqGain((clampedGains[0] + clampedGains[1] + clampedGains[2]) / 3);
    const trebleAvg = clampEqGain((clampedGains[7] + clampedGains[8] + clampedGains[9]) / 3);
    const parts: string[] = [];
    if (Math.abs(bassAvg) >= 1) parts.push(`Bass ${bassAvg > 0 ? `+${bassAvg}` : bassAvg} dB`);
    if (Math.abs(trebleAvg) >= 1) parts.push(`Treble ${trebleAvg > 0 ? `+${trebleAvg}` : trebleAvg} dB`);
    if (parts.length === 0) parts.push(`Peak ${peakBandDb > 0 ? `+${peakBandDb}` : minBandDb} dB`);
    if (clampedPreamp !== 0) parts.push(`Preamp ${clampedPreamp > 0 ? `+${clampedPreamp}` : clampedPreamp} dB`);
    summaryText = parts.join(' · ');
  } else if (clampedPreamp !== 0) {
    summaryText = `Preamp ${clampedPreamp > 0 ? `+${clampedPreamp}` : clampedPreamp} dB`;
  }

  return {
    peakBandDb,
    combinedPeakDb,
    recommendedPreampDb,
    isClippingRisk,
    summaryText,
  };
}

export function getEqPresetDisplayName(
  activePresetId: string,
  presets: EqPreset[]
): string {
  const match = presets.find((p) => p.id === activePresetId);
  return match ? match.name : 'Custom Curve';
}

export interface AudioOutputTargetDef {
  id: AudioOutputTarget;
  name: string;
  hint: string;
}

export const AUDIO_OUTPUT_TARGET_DEFS: AudioOutputTargetDef[] = [
  { id: 'auto', name: 'Auto Detect', hint: 'Automatically switches profile based on connected output' },
  { id: 'headphones', name: 'Wired Headphones', hint: 'Profile remembered for wired headsets & DACs' },
  { id: 'bluetooth', name: 'Bluetooth Audio', hint: 'Profile remembered for Bluetooth headphones & speakers' },
  { id: 'speaker', name: 'Device Speaker', hint: 'Profile remembered for built-in device speakers' },
];

export function resolveEffectiveOutputTarget(
  target: AudioOutputTarget,
  detected: DetectedAudioOutputType = 'speaker'
): DetectedAudioOutputType {
  if (target === 'headphones' || target === 'bluetooth' || target === 'speaker') {
    return target;
  }
  return detected;
}

export interface ComputedAudioFxDspParams {
  effectiveOutput: DetectedAudioOutputType;
  bassBoostStrength: number; // 0..1000
  virtualizerStrength: number; // 0..1000
  subBassDb: number; // 0..6 dB for Web Audio lowshelf
  stereoWidth: number; // 1.0..1.65 for Web Audio M/S matrix
  crossfeedGain: number;
  levelerThresholdDb: number;
  levelerRatio: number;
  levelerKneeDb: number;
  headroomDb: number;
  headroomLinear: number;
  makeupGain: number;
  loudnessTargetMb: number; // 0..600 for Android LoudnessEnhancer
  spatializerEnabled: boolean;
  headTrackingEnabled: boolean;
  stereoBalance: number;
  summaryLabel: string;
}

export function computeAudioFxDspParams(
  settings: Pick<
    SkytunesSettings,
    | 'bassBoostStrength'
    | 'virtualizerStrength'
    | 'volumeNormalization'
    | 'spatializerEnabled'
    | 'headTrackingEnabled'
    | 'audioOutputTarget'
    | 'stereoBalance'
  >,
  detectedOutput: DetectedAudioOutputType = 'speaker'
): ComputedAudioFxDspParams {
  const effectiveOutput = resolveEffectiveOutputTarget(settings.audioOutputTarget, detectedOutput);
  const bassBoostStrength = clampAudioFxStrength(settings.bassBoostStrength);
  const virtualizerStrength = clampAudioFxStrength(settings.virtualizerStrength);
  const bassFrac = bassBoostStrength / 1000;
  const virtFrac = virtualizerStrength / 1000;

  const subBassDb = Number((bassFrac * 6.0).toFixed(2));
  const stereoWidth = Number((1.0 + virtFrac * 0.55).toFixed(3));
  const crossfeedGain =
    effectiveOutput === 'speaker'
      ? Number((virtFrac * 0.04).toFixed(3))
      : Number((virtFrac * 0.14).toFixed(3));

  const norm = calculateNormalizationGainDb({ enabled: Boolean(settings.volumeNormalization) });

  const outputLabel =
    effectiveOutput === 'bluetooth'
      ? 'Bluetooth'
      : effectiveOutput === 'headphones'
        ? 'Wired'
        : 'Speaker';

  const activeParts: string[] = [outputLabel];
  if (bassBoostStrength > 0) activeParts.push(`Bass ${Math.round(bassFrac * 100)}%`);
  if (virtualizerStrength > 0) activeParts.push(`Virtualizer ${Math.round(virtFrac * 100)}%`);
  if (settings.volumeNormalization) activeParts.push('Normalized');

  return {
    effectiveOutput,
    bassBoostStrength,
    virtualizerStrength,
    subBassDb,
    stereoWidth,
    crossfeedGain,
    // Requirement 4: Tune compressor threshold, ratio, knee to sane broadcast values
    levelerThresholdDb: settings.volumeNormalization ? -14.0 : 0,
    levelerRatio: settings.volumeNormalization ? 2.5 : 1.0,
    levelerKneeDb: settings.volumeNormalization ? 10.0 : 0,
    headroomDb: settings.volumeNormalization ? NORMALIZATION_HEADROOM_DB : 0,
    headroomLinear: settings.volumeNormalization ? NORMALIZATION_HEADROOM_LINEAR : 1.0,
    // Requirement 2: Cap makeup gain at +6 dB max (1.9953 linear)
    makeupGain: settings.volumeNormalization ? Math.min(1.9953, norm.linearGain) : 1.0,
    // Requirement 2 & 4: Cap LoudnessEnhancer target gain at 600 mB max and tune to sane values
    loudnessTargetMb: norm.loudnessEnhancerMb,
    spatializerEnabled: Boolean(settings.spatializerEnabled),
    headTrackingEnabled: Boolean(settings.headTrackingEnabled),
    stereoBalance: clampStereoBalance(settings.stereoBalance),
    summaryLabel: activeParts.join(' · '),
  };
}

export function extractOutputProfileFromSettings(settings: SkytunesSettings): AudioOutputProfile {
  return {
    eqEnabled: settings.eqEnabled,
    activeEqPresetId: settings.activeEqPresetId,
    eqGains: [...settings.eqGains],
    eqPreampDb: settings.eqPreampDb,
    bassBoostStrength: clampAudioFxStrength(settings.bassBoostStrength),
    virtualizerStrength: clampAudioFxStrength(settings.virtualizerStrength),
    volumeNormalization: settings.volumeNormalization,
    spatializerEnabled: settings.spatializerEnabled,
    headTrackingEnabled: settings.headTrackingEnabled,
  };
}

export function switchOutputProfileInSettings(
  current: SkytunesSettings,
  previousRoute: AudioOutputRoute,
  nextRoute: AudioOutputRoute
): SkytunesSettings {
  const savedPrevious = extractOutputProfileFromSettings(current);
  const existingProfiles = current.perOutputProfiles || {};
  const nextProfile = existingProfiles[nextRoute] || DEFAULT_OUTPUT_PROFILES[nextRoute];

  return {
    ...current,
    eqEnabled: nextProfile.eqEnabled,
    activeEqPresetId: nextProfile.activeEqPresetId,
    eqGains: [...nextProfile.eqGains],
    eqPreampDb: nextProfile.eqPreampDb,
    bassBoostStrength: clampAudioFxStrength(nextProfile.bassBoostStrength),
    virtualizerStrength: clampAudioFxStrength(nextProfile.virtualizerStrength),
    volumeNormalization: nextProfile.volumeNormalization,
    spatializerEnabled: nextProfile.spatializerEnabled,
    headTrackingEnabled: nextProfile.headTrackingEnabled,
    perOutputProfiles: {
      ...existingProfiles,
      [previousRoute]: savedPrevious,
    },
  };
}

export function computeSpatialMatrixWeights(stereoWidth: number): {
  directW: number;
  crossW: number;
} {
  const w = Number.isFinite(stereoWidth)
    ? Math.max(1.0, Math.min(1.55, stereoWidth))
    : 1.0;
  return {
    directW: Number((0.5 * (1 + w)).toFixed(4)),
    crossW: Number((0.5 * (1 - w)).toFixed(4)),
  };
}

export function formatTrackAudioSpecs(specs?: TrackAudioSpecs | null, mimeType?: string): string {
  const parts: string[] = [];
  if (specs?.codec) {
    parts.push(specs.codec.toUpperCase());
  } else if (mimeType) {
    const clean = mimeType.split('/')[1]?.replace('mpeg', 'MP3').replace('mp4', 'AAC/M4A').replace('x-', '');
    if (clean) parts.push(clean.toUpperCase());
  }
  if (specs?.bitrateKbps && specs.bitrateKbps > 0) {
    parts.push(`${Math.round(specs.bitrateKbps)} kbps`);
  }
  if (specs?.sampleRateHz && specs.sampleRateHz > 0) {
    const khz = specs.sampleRateHz / 1000;
    parts.push(`${Number.isInteger(khz) ? khz : khz.toFixed(1)} kHz`);
  }
  if (specs?.channels && specs.channels > 0) {
    parts.push(specs.channels === 1 ? 'Mono' : specs.channels === 2 ? 'Stereo' : `${specs.channels}ch`);
  }
  return parts.join(' · ');
}

export interface FailureSkipDecision {
  shouldSkip: boolean;
  nextConsecutiveFailures: number;
  nextIndex: number;
  statusMessage: string;
}

export function evaluateTrackFailureSkip(input: {
  queueLength: number;
  currentIndex: number;
  consecutiveFailures: number;
  maxConsecutiveFailures?: number;
  trackTitle?: string;
}): FailureSkipDecision {
  const maxFailures = Math.max(
    1,
    Math.min(input.queueLength || 1, input.maxConsecutiveFailures ?? 5)
  );
  const nextFailures = input.consecutiveFailures + 1;
  const label = input.trackTitle?.trim() || 'Track';

  if (input.queueLength <= 1 || nextFailures >= maxFailures) {
    return {
      shouldSkip: false,
      nextConsecutiveFailures: nextFailures,
      nextIndex: -1,
      statusMessage: `Playback stopped: "${label}" failed or is missing (${nextFailures} consecutive errors).`,
    };
  }

  const nextIndex = (Math.max(0, input.currentIndex) + 1) % input.queueLength;
  return {
    shouldSkip: true,
    nextConsecutiveFailures: nextFailures,
    nextIndex,
    statusMessage: `Skipped unavailable or corrupt track: "${label}"`,
  };
}
