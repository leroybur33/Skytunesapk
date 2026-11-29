export interface AudioHeartbeatInput {
  expectedPlaying: boolean;
  hasTrack: boolean;
  paused: boolean;
  ended: boolean;
  readyState: number;
  currentTime: number;
  lastObservedTime: number;
  consecutiveStalls: number;
  silentTicks: number;
  audioContextState: string;
  isBuffering: boolean;
  elapsedSinceLastPingMs: number;
  waveformSilent: boolean;
  expectedIntervalMs?: number;
}

export type WatchdogActionType = 'none' | 'resume-context' | 'resume' | 'reinitiate';

export interface AudioHeartbeatDecision {
  action: WatchdogActionType;
  reason: string;
  throttled: boolean;
  resumeAtSec: number;
  nextStalls: number;
  nextSilentTicks: number;
}

/**
 * Checks an AnalyserNode byte time-domain frame (`0..255`, centered at 128)
 * to detect if the audio thread/stream has gone completely silent.
 */
export function isWaveformSilent(samples: Uint8Array | number[]): boolean {
  if (!samples || samples.length === 0) return false;
  for (let i = 0; i < samples.length; i++) {
    if (Math.abs(samples[i] - 128) > 1) {
      return false;
    }
  }
  return true;
}

/**
 * Evaluates a periodic audio watchdog ping and determines whether playback is
 * healthy, needs an AudioContext wake-up, needs an element `.play()` resume,
 * or requires full stream re-initiation at `resumeAtSec`.
 */
export function evaluateAudioHeartbeat(input: AudioHeartbeatInput): AudioHeartbeatDecision {
  const intervalMs = input.expectedIntervalMs ?? 3500;
  const safeCurrentTime =
    Number.isFinite(input.currentTime) && input.currentTime >= 0 ? input.currentTime : 0;
  const throttled = input.elapsedSinceLastPingMs > Math.max(7500, intervalMs * 2.2);

  if (!input.expectedPlaying || !input.hasTrack || input.ended) {
    return {
      action: 'none',
      reason: 'idle',
      throttled: false,
      resumeAtSec: safeCurrentTime,
      nextStalls: 0,
      nextSilentTicks: 0,
    };
  }

  const contextSuspended =
    input.audioContextState === 'suspended' || input.audioContextState === 'interrupted';

  // Case 1: The OS / browser paused an active playing audio element unexpectedly
  if (input.paused) {
    const nextStalls = input.consecutiveStalls + 1;
    if (nextStalls >= 2) {
      return {
        action: 'reinitiate',
        reason: throttled ? 'throttled-persistent-pause' : 'persistent-unexpected-pause',
        throttled,
        resumeAtSec: safeCurrentTime,
        nextStalls: 0,
        nextSilentTicks: 0,
      };
    }
    return {
      action: 'resume',
      reason: throttled ? 'background-throttled-pause' : 'unexpected-pause',
      throttled,
      resumeAtSec: safeCurrentTime,
      nextStalls,
      nextSilentTicks: input.silentTicks,
    };
  }

  // Case 2: Web Audio context got suspended while stream element thinks it's playing
  if (contextSuspended) {
    const timeAdvancing = Math.abs(safeCurrentTime - input.lastObservedTime) >= 0.08;
    if (!timeAdvancing && input.consecutiveStalls >= 1) {
      return {
        action: 'reinitiate',
        reason: 'context-suspended-and-stalled',
        throttled,
        resumeAtSec: safeCurrentTime,
        nextStalls: 0,
        nextSilentTicks: 0,
      };
    }
    return {
      action: 'resume-context',
      reason: throttled ? 'throttled-context-suspended' : 'audio-context-suspended',
      throttled,
      resumeAtSec: safeCurrentTime,
      nextStalls: timeAdvancing ? 0 : input.consecutiveStalls + 1,
      nextSilentTicks: input.silentTicks,
    };
  }

  // Case 3: Element is not paused, check whether currentTime actually advances
  const progressed = Math.abs(safeCurrentTime - input.lastObservedTime) >= 0.08;

  if (!progressed) {
    const nextStalls = input.consecutiveStalls + 1;
    if (nextStalls >= 2 || (throttled && input.readyState <= 2)) {
      return {
        action: 'reinitiate',
        reason: throttled ? 'background-thread-throttled' : 'stream-stalled',
        throttled,
        resumeAtSec: safeCurrentTime,
        nextStalls: 0,
        nextSilentTicks: 0,
      };
    }
    if (!input.isBuffering) {
      return {
        action: 'resume',
        reason: 'early-stall-nudge',
        throttled,
        resumeAtSec: safeCurrentTime,
        nextStalls,
        nextSilentTicks: input.silentTicks,
      };
    }
    return {
      action: 'none',
      reason: 'buffering-wait',
      throttled,
      resumeAtSec: safeCurrentTime,
      nextStalls,
      nextSilentTicks: input.silentTicks,
    };
  }

  // Case 4: Stream appears advancing, check if decoded audio waveform has become silent
  if (input.waveformSilent) {
    const nextSilent = input.silentTicks + 1;
    if (nextSilent >= 4) {
      return {
        action: 'reinitiate',
        reason: 'stream-silent',
        throttled,
        resumeAtSec: safeCurrentTime,
        nextStalls: 0,
        nextSilentTicks: 0,
      };
    }
    return {
      action: 'none',
      reason: 'silent-watch',
      throttled,
      resumeAtSec: safeCurrentTime,
      nextStalls: 0,
      nextSilentTicks: nextSilent,
    };
  }

  return {
    action: 'none',
    reason: 'healthy',
    throttled,
    resumeAtSec: safeCurrentTime,
    nextStalls: 0,
    nextSilentTicks: 0,
  };
}
