import React, { useMemo, useState } from 'react';
import {
  AudioLines,
  Bluetooth,
  Headphones,
  Radio,
  RefreshCw,
  Speaker,
  Volume2,
} from 'lucide-react';
import type {
  AudioOutputRoute,
  AudioOutputStatus,
  AudioOutputTarget,
  SkytunesSettings,
  SpatializerStatus,
  TrackAudioSpecs,
} from '../types/skytunes';
import {
  AUDIO_OUTPUT_TARGET_DEFS,
  clampAudioFxStrength,
  computeAudioFxDspParams,
  formatTrackAudioSpecs,
} from '../utils/audioMath';
import { SettingsSelect } from './SettingsSelect';

interface AudioEffectsCardProps {
  settings: SkytunesSettings;
  onUpdateSettings: (patch: Partial<SkytunesSettings>) => void;
  detectedOutput: AudioOutputStatus;
  spatializerStatus?: SpatializerStatus;
  activeTrackSpecs?: TrackAudioSpecs | null;
  onRescanAudioOutput?: () => Promise<AudioOutputStatus>;
}

const ROUTE_LABELS: { route: AudioOutputRoute; label: string }[] = [
  { route: 'speaker', label: 'Speaker' },
  { route: 'bluetooth', label: 'Bluetooth' },
  { route: 'headphones', label: 'Wired' },
];

export const AudioEffectsCard: React.FC<AudioEffectsCardProps> = ({
  settings,
  onUpdateSettings,
  detectedOutput,
  spatializerStatus,
  activeTrackSpecs,
  onRescanAudioOutput,
}) => {
  const [rescanningOutput, setRescanningOutput] = useState(false);

  const dspParams = useMemo(
    () => computeAudioFxDspParams(settings, detectedOutput.type),
    [settings, detectedOutput.type]
  );

  const activeOutputDef = useMemo(
    () =>
      AUDIO_OUTPUT_TARGET_DEFS.find((t) => t.id === settings.audioOutputTarget) ??
      AUDIO_OUTPUT_TARGET_DEFS[0],
    [settings.audioOutputTarget]
  );

  const formattedSourceSpecs = useMemo(
    () => formatTrackAudioSpecs(activeTrackSpecs),
    [activeTrackSpecs]
  );

  const handleRescanOutput = async () => {
    if (!onRescanAudioOutput) return;
    setRescanningOutput(true);
    try {
      await onRescanAudioOutput();
    } finally {
      setRescanningOutput(false);
    }
  };

  const bassPct = Math.round((clampAudioFxStrength(settings.bassBoostStrength) / 1000) * 100);
  const virtPct = Math.round((clampAudioFxStrength(settings.virtualizerStrength) / 1000) * 100);

  const hardwareSpatialSupported = Boolean(
    spatializerStatus?.apiAvailable && spatializerStatus?.available
  );

  return (
    <section
      data-testid="audio-effects-section"
      className="hull-panel rounded-2xl p-5 sm:p-6"
    >
      {/* Header & Active Route / Real Source Specs */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 font-display text-lg font-bold text-slate-900 dark:text-slate-50 sm:text-xl">
            <AudioLines className="h-5 w-5 shrink-0 neon-text" />
            <span>Audio Effects, Spatializer & Output Memory</span>
          </h2>
          <p
            data-testid="audiofx-active-summary"
            className="mt-1 font-mono text-xs font-medium text-slate-500 tabular-nums dark:text-slate-400"
          >
            {dspParams.summaryLabel}
          </p>
          {formattedSourceSpecs && (
            <p
              data-testid="active-source-specs"
              className="mt-1 font-mono text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Active Stream: {formattedSourceSpecs} (direct path, no forced transcode)
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2 self-start">
          <span
            data-testid="detected-output-readout"
            className="flex items-center gap-1.5 font-mono text-xs text-slate-600 dark:text-slate-300"
          >
            {detectedOutput.type === 'bluetooth' ? (
              <Bluetooth className="h-4 w-4 shrink-0 neon-text" />
            ) : detectedOutput.type === 'headphones' ? (
              <Headphones className="h-4 w-4 shrink-0 neon-text" />
            ) : (
              <Speaker className="h-4 w-4 shrink-0 neon-text" />
            )}
            <span>Detected: {detectedOutput.label}</span>
          </span>
          {onRescanAudioOutput && (
            <button
              type="button"
              onClick={handleRescanOutput}
              disabled={rescanningOutput}
              aria-label="Re-scan connected audio output"
              title="Re-scan connected Bluetooth / Headphone output"
              className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${rescanningOutput ? 'animate-spin' : ''}`} />
            </button>
          )}
        </div>
      </div>

      {/* Android Spatializer API (Shown & enabled ONLY when hardware actually supports it) */}
      <div className="mt-5 border-t border-slate-200/80 pt-4 dark:border-slate-800/80">
        {hardwareSpatialSupported ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <SettingsSelect
              id="spatializer-enabled-select"
              data-testid="spatializer-enabled-select"
              label={
                <>
                  <Radio className="h-3.5 w-3.5 neon-text" />
                  <span>Android Spatializer (Hardware)</span>
                </>
              }
              valueBadge={settings.spatializerEnabled ? 'On' : 'Off'}
              value={settings.spatializerEnabled ? 'on' : 'off'}
              onChange={(e) =>
                onUpdateSettings({ spatializerEnabled: e.target.value === 'on' })
              }
              hint={spatializerStatus?.reason || 'Hardware multi-channel spatialization active.'}
            >
              <option value="on">Enabled — Hardware Spatializer</option>
              <option value="off">Off — Standard stereo rendering</option>
            </SettingsSelect>

            {spatializerStatus?.headTrackerAvailable ? (
              <SettingsSelect
                id="head-tracking-select"
                data-testid="head-tracking-select"
                label="Head-Tracked Spatial Audio"
                valueBadge={settings.headTrackingEnabled ? 'On' : 'Off'}
                disabled={!settings.spatializerEnabled}
                value={settings.headTrackingEnabled ? 'on' : 'off'}
                onChange={(e) =>
                  onUpdateSettings({ headTrackingEnabled: e.target.value === 'on' })
                }
                hint="Uses compatible headset IMU sensors for head-tracked staging."
              >
                <option value="on">Enabled — Track head movement</option>
                <option value="off">Off — Stationary spatial soundstage</option>
              </SettingsSelect>
            ) : (
              <div
                data-testid="spatializer-headtracker-note"
                className="flex flex-col justify-center rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950/50 dark:text-slate-300"
              >
                <p className="font-semibold text-slate-800 dark:text-slate-100">
                  Head Tracking Not Supported
                </p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  Your Android device supports spatial audio, but your connected output or device does not expose a head tracker sensor.
                </p>
              </div>
            )}
          </div>
        ) : (
          <div
            data-testid="spatializer-status-note"
            className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-3 text-xs dark:border-slate-800 dark:bg-slate-950/50"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
                <Radio className="h-3.5 w-3.5 text-slate-500" />
                <span>Android Spatializer (API 33+)</span>
              </span>
              <span className="font-mono text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                Unavailable
              </span>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
              {spatializerStatus?.reason ||
                'Android hardware Spatializer requires Android 13+ (API 33) with a supported audio HAL and compatible output. Head-tracked spatial audio toggle is hidden because this runtime does not expose hardware Spatializer.'}
            </p>
          </div>
        )}
      </div>

      {/* Real BassBoost & Virtualizer Hardware/WebDSP Sliders */}
      <div className="mt-4 grid grid-cols-1 gap-4 border-t border-slate-200/80 pt-4 sm:grid-cols-2 dark:border-slate-800/80">
        <div className="flex flex-col gap-1.5 rounded-xl border border-slate-200/80 bg-slate-50/60 p-3.5 dark:border-slate-800/80 dark:bg-slate-950/40">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="bass-boost-slider"
              className="text-xs font-bold text-slate-800 dark:text-slate-100"
            >
              BassBoost (audiofx.BassBoost)
            </label>
            <div className="flex items-center gap-2">
              <span
                data-testid="bass-boost-value"
                className="font-mono text-xs font-bold neon-text tabular-nums"
              >
                {bassPct}%
              </span>
              {settings.bassBoostStrength > 0 && (
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ bassBoostStrength: 0 })}
                  className="text-[11px] font-semibold text-slate-500 underline hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100"
                >
                  Off
                </button>
              )}
            </div>
          </div>
          <input
            id="bass-boost-slider"
            data-testid="bass-boost-slider"
            type="range"
            min={0}
            max={1000}
            step={25}
            value={clampAudioFxStrength(settings.bassBoostStrength)}
            onChange={(e) =>
              onUpdateSettings({
                bassBoostStrength: clampAudioFxStrength(Number(e.target.value)),
              })
            }
            className="skytunes-range w-full"
          />
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Drives Android&apos;s native BassBoost (0–1000 strength) on the playback audio session, or a 65 Hz low-shelf filter in browser playback.
          </p>
        </div>

        <div className="flex flex-col gap-1.5 rounded-xl border border-slate-200/80 bg-slate-50/60 p-3.5 dark:border-slate-800/80 dark:bg-slate-950/40">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="virtualizer-slider"
              className="text-xs font-bold text-slate-800 dark:text-slate-100"
            >
              Virtualizer (audiofx.Virtualizer)
            </label>
            <div className="flex items-center gap-2">
              <span
                data-testid="virtualizer-value"
                className="font-mono text-xs font-bold neon-text tabular-nums"
              >
                {virtPct}%
              </span>
              {settings.virtualizerStrength > 0 && (
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ virtualizerStrength: 0 })}
                  className="text-[11px] font-semibold text-slate-500 underline hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100"
                >
                  Off
                </button>
              )}
            </div>
          </div>
          <input
            id="virtualizer-slider"
            data-testid="virtualizer-slider"
            type="range"
            min={0}
            max={1000}
            step={25}
            value={clampAudioFxStrength(settings.virtualizerStrength)}
            onChange={(e) =>
              onUpdateSettings({
                virtualizerStrength: clampAudioFxStrength(Number(e.target.value)),
              })
            }
            className="skytunes-range w-full"
          />
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Drives Android&apos;s native Virtualizer (0–1000 strength) or M/S stereo width + gentle headphone crossfeed in browser playback.
          </p>
        </div>
      </div>

      {/* Volume Normalization & Per-Output Settings Memory */}
      <div className="mt-4 grid grid-cols-1 gap-4 border-t border-slate-200/80 pt-4 lg:grid-cols-3 dark:border-slate-800/80">
        <SettingsSelect
          id="volume-norm-effects-select"
          data-testid="volume-norm-effects-select"
          label={
            <>
              <Volume2 className="h-3.5 w-3.5 neon-text" />
              <span>Volume Normalization</span>
            </>
          }
          valueBadge={settings.volumeNormalization ? 'Active' : 'Off'}
          value={settings.volumeNormalization ? 'on' : 'off'}
          onChange={(e) =>
            onUpdateSettings({ volumeNormalization: e.target.value === 'on' })
          }
          hint="Uses ReplayGain tags when present + Android LoudnessEnhancer / safety limiter."
        >
          <option value="on">Enabled — Level volume across songs</option>
          <option value="off">Off — Original track dynamics</option>
        </SettingsSelect>

        <SettingsSelect
          id="per-output-memory-select"
          data-testid="per-output-memory-select"
          label="Per-Output Profile Memory"
          valueBadge={settings.perOutputMemoryEnabled ? 'Per Device' : 'Global'}
          value={settings.perOutputMemoryEnabled ? 'on' : 'off'}
          onChange={(e) =>
            onUpdateSettings({ perOutputMemoryEnabled: e.target.value === 'on' })
          }
          hint="Saves separate EQ, BassBoost, and Virtualizer profiles per output."
        >
          <option value="on">Remember Speaker / Bluetooth / Wired separately</option>
          <option value="off">Use one shared profile everywhere</option>
        </SettingsSelect>

        <SettingsSelect
          id="audio-output-target-select"
          data-testid="audio-output-target-select"
          label="Output Profile Routing"
          valueBadge={activeOutputDef.name}
          value={settings.audioOutputTarget}
          onChange={(e) =>
            onUpdateSettings({
              audioOutputTarget: e.target.value as AudioOutputTarget,
            })
          }
          hint={activeOutputDef.hint}
        >
          {AUDIO_OUTPUT_TARGET_DEFS.map((target) => (
            <option key={target.id} value={target.id}>
              {target.name}
            </option>
          ))}
        </SettingsSelect>
      </div>

      {/* Stored Per-Output Profiles Snapshot */}
      {settings.perOutputMemoryEnabled && (
        <div
          data-testid="per-output-profiles-summary"
          className="mt-4 grid grid-cols-1 gap-2 border-t border-slate-200/70 pt-3.5 sm:grid-cols-3 dark:border-slate-800/70"
        >
          {ROUTE_LABELS.map(({ route, label }) => {
            const isCurrent = dspParams.effectiveOutput === route;
            const prof = isCurrent
              ? settings
              : settings.perOutputProfiles?.[route];
            const bPct = prof
              ? Math.round((clampAudioFxStrength(prof.bassBoostStrength) / 1000) * 100)
              : 0;
            const vPct = prof
              ? Math.round((clampAudioFxStrength(prof.virtualizerStrength) / 1000) * 100)
              : 0;
            const eqLabel = prof?.eqEnabled ? prof.activeEqPresetId : 'bypassed';

            return (
              <div
                key={route}
                className={`rounded-xl border px-3 py-2 text-xs ${
                  isCurrent
                    ? 'neon-border-active bg-slate-900/5 dark:bg-white/5'
                    : 'border-slate-200/80 dark:border-slate-800/80'
                }`}
              >
                <div className="flex items-center justify-between font-semibold text-slate-800 dark:text-slate-100">
                  <span>{label} Profile</span>
                  {isCurrent && (
                    <span className="font-mono text-[10px] uppercase neon-text">Active</span>
                  )}
                </div>
                <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  EQ {eqLabel} · Bass {bPct}% · Virt {vPct}%
                </p>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
