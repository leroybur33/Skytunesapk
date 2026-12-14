export const VISUALIZER_PERMISSION_RATIONALE =
  'SkyTunes needs microphone permission only to read the audio waveform for the visualizer — it does not record or send audio';

export type VisualizerPermissionStatus =
  | 'granted'
  | 'prompt_required'
  | 'denied'
  | 'permanently_denied'
  | 'unavailable';

export type VisualizerPrePromptAction =
  | 'request_system'
  | 'open_settings'
  | 'already_granted';

export type VisualizerUiMode =
  | 'live_fft'
  | 'decorative_fallback'
  | 'permission_needed'
  | 'idle';

export interface PermissionResolutionInput {
  isNativeAndroid: boolean;
  granted: boolean;
  askedBefore: boolean;
  shouldShowRationale: boolean;
}

export interface ResumePermissionInput {
  wasOpenOnSettings: boolean;
  prevStatus: VisualizerPermissionStatus;
  nextStatus: VisualizerPermissionStatus;
  isPlaying: boolean;
}

export interface ResumePermissionTransition {
  nextStatus: VisualizerPermissionStatus;
  shouldAutoStartVisualizer: boolean;
  resumedFromSettings: boolean;
}

export interface VisualizerRenderInput {
  isNativeAndroid: boolean;
  isPlaying: boolean;
  permissionStatus: VisualizerPermissionStatus;
  visualizerInitFailed: boolean;
  visualizerError?: string;
}

export interface VisualizerRenderState {
  mode: VisualizerUiMode;
  isDecorativeFallback: boolean;
  message: string;
}

export function resolveVisualizerPermissionStatus(
  input: PermissionResolutionInput
): VisualizerPermissionStatus {
  if (!input.isNativeAndroid) {
    return 'granted';
  }
  if (input.granted) {
    return 'granted';
  }
  if (!input.askedBefore) {
    return 'prompt_required';
  }
  if (input.shouldShowRationale) {
    return 'denied';
  }
  return 'permanently_denied';
}

export function handleVisualizerPrePromptConfirm(input: {
  isNativeAndroid: boolean;
  status: VisualizerPermissionStatus;
}): VisualizerPrePromptAction {
  if (!input.isNativeAndroid || input.status === 'granted') {
    return 'already_granted';
  }
  if (input.status === 'permanently_denied') {
    return 'open_settings';
  }
  return 'request_system';
}

export function resolveResumePermissionTransition(
  input: ResumePermissionInput
): ResumePermissionTransition {
  const resumedFromSettings =
    Boolean(input.wasOpenOnSettings) && input.nextStatus === 'granted';
  const becameGranted =
    input.prevStatus !== 'granted' && input.nextStatus === 'granted';
  const shouldAutoStartVisualizer =
    input.nextStatus === 'granted' &&
    input.isPlaying &&
    (resumedFromSettings || becameGranted || input.isPlaying);

  return {
    nextStatus: input.nextStatus,
    shouldAutoStartVisualizer,
    resumedFromSettings,
  };
}

export function resolveVisualizerSessionLifecycle(input: {
  isNativeAndroid: boolean;
  permissionStatus: VisualizerPermissionStatus;
  isPlaying: boolean;
  isVisualizerScreenOpen: boolean;
  audioSessionId: number;
}): { shouldRunVisualizer: boolean; shouldReleaseVisualizer: boolean } {
  const hasPermission =
    !input.isNativeAndroid || input.permissionStatus === 'granted';
  const validSession = !input.isNativeAndroid || input.audioSessionId > 0;
  const shouldRunVisualizer =
    hasPermission &&
    input.isPlaying &&
    input.isVisualizerScreenOpen &&
    validSession;

  return {
    shouldRunVisualizer,
    shouldReleaseVisualizer: !shouldRunVisualizer,
  };
}

export function pickValidVisualizerCaptureSize(
  minRange: number,
  maxRange: number,
  preferred = 256
): number {
  const safeMin = Math.max(1, Math.floor(Number.isFinite(minRange) ? minRange : 128));
  const safeMax = Math.max(safeMin, Math.floor(Number.isFinite(maxRange) ? maxRange : 1024));
  const target = Math.max(safeMin, Math.min(safeMax, Math.floor(preferred)));

  const validPowers: number[] = [];
  let p = 1;
  while (p <= safeMax && p <= 65536) {
    if (p >= safeMin) {
      validPowers.push(p);
    }
    p *= 2;
  }

  if (validPowers.length === 0) {
    // Fallback if hardware reported a narrow non-power-of-two range: clamp cleanly inside [safeMin, safeMax]
    return target;
  }

  // Pick largest power of two in [safeMin, safeMax] that is <= target; otherwise smallest valid power >= target
  let chosen = validPowers[0];
  for (const candidate of validPowers) {
    if (candidate <= target) {
      chosen = candidate;
    } else {
      break;
    }
  }
  return chosen;
}

export function resolveVisualizerRenderState(
  input: VisualizerRenderInput
): VisualizerRenderState {
  if (input.isNativeAndroid && input.permissionStatus !== 'granted') {
    if (input.permissionStatus === 'permanently_denied') {
      return {
        mode: 'permission_needed',
        isDecorativeFallback: false,
        message: 'Microphone permission was permanently denied. Open App Settings to allow the live visualizer.',
      };
    }
    if (input.permissionStatus === 'denied') {
      return {
        mode: 'permission_needed',
        isDecorativeFallback: false,
        message: 'Microphone permission was denied. Tap to review the explanation and allow waveform access.',
      };
    }
    return {
      mode: 'permission_needed',
      isDecorativeFallback: false,
      message: VISUALIZER_PERMISSION_RATIONALE,
    };
  }

  if (input.visualizerInitFailed) {
    return {
      mode: input.isPlaying ? 'decorative_fallback' : 'idle',
      isDecorativeFallback: Boolean(input.isPlaying),
      message:
        input.visualizerError?.trim() ||
        'Live hardware Visualizer is unavailable on this device. Showing decorative animation (not audio-reactive).',
    };
  }

  if (!input.isPlaying) {
    return {
      mode: 'idle',
      isDecorativeFallback: false,
      message: 'Start playback to inspect the live audio waveform.',
    };
  }

  return {
    mode: 'live_fft',
    isDecorativeFallback: false,
    message: 'Live audio spectrum active.',
  };
}
