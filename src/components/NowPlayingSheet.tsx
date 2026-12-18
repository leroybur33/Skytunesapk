import React, { useMemo } from 'react';
import {
  Activity,
  AudioLines,
  Moon,
  RefreshCw,
  RotateCcw,
  Sliders,
  X,
} from 'lucide-react';
import type {
  AudioOutputStatus,
  SkytunesSettings,
  SleepTimerState,
  SpatializerStatus,
  VisualizerStyle,
} from '../types/skytunes';
import {
  applyToneTripletToGains,
  clampAudioFxStrength,
  clampEqGain,
  computeToneTripletFromGains,
  DEFAULT_EQ_PRESETS,
  EQ_BANDS,
} from '../utils/audioMath';
import {
  VISUALIZER_PERMISSION_RATIONALE,
  type VisualizerPermissionStatus,
} from '../utils/visualizerPermission';
import { SettingsSelect } from './SettingsSelect';
import { SpectrumVisualizer } from './SpectrumVisualizer';

export type NowPlayingSheetTab = 'eq' | 'effects' | 'visualizer';

interface NowPlayingSheetProps {
  openTab: NowPlayingSheetTab | null;
  onSelectTab: (tab: NowPlayingSheetTab) => void;
  onClose: () => void;
  settings: SkytunesSettings;
  onUpdateSettings: (patch: Partial<SkytunesSettings>) => void;
  onApplyEqPreset: (presetId: string) => void;
  detectedOutput?: AudioOutputStatus;
  spatializerStatus?: SpatializerStatus;
  sleepTimer?: SleepTimerState;
  sleepRemainingSec?: number;
  onSetSleepTimer?: (
    mode: SleepTimerState['mode'],
    durationMin?: number | null,
    fadeOut?: boolean
  ) => void;
  visualizerPermissionStatus: VisualizerPermissionStatus;
  visualizerPermissionGranted?: boolean;
  visualizerInitFailed: boolean;
  visualizerError: string;
  analyserRef?: React.RefObject<AnalyserNode | null>;
  nativeFftBinsRef?: React.RefObject<Uint8Array | null>;
  isPlaying?: boolean;
  onRequestVisualizerPermission: () => void;
  onOpenAppSettings: () => void;
  onRecheckPermission: () => void;
}

export const NowPlayingSheet: React.FC<NowPlayingSheetProps> = ({
  openTab,
  onSelectTab,
  onClose,
  settings,
  onUpdateSettings,
  onApplyEqPreset,
  detectedOutput,
  spatializerStatus,
  sleepTimer = { mode: 'off', endsAtMs: null, durationMin: null, fadeOut: true },
  sleepRemainingSec = 0,
  onSetSleepTimer,
  visualizerPermissionStatus,
  visualizerPermissionGranted = false,
  visualizerInitFailed,
  visualizerError,
  analyserRef,
  nativeFftBinsRef,
  isPlaying = false,
  onRequestVisualizerPermission,
  onOpenAppSettings,
  onRecheckPermission,
}) => {
  const allPresets = useMemo(
    () => [...DEFAULT_EQ_PRESETS, ...(settings.customEqPresets || [])],
    [settings.customEqPresets]
  );

  const toneTriplet = useMemo(
    () => computeToneTripletFromGains(settings.eqGains),
    [settings.eqGains]
  );

  const isNativeAndroid =
    typeof window !== 'undefined' &&
    Boolean(window.SkytunesAndroidBridge?.hasNativePlayer?.());

  if (!openTab) return null;

  const bassPct = Math.round((clampAudioFxStrength(settings.bassBoostStrength) / 1000) * 100);
  const virtPct = Math.round((clampAudioFxStrength(settings.virtualizerStrength) / 1000) * 100);
  const hardwareSpatialSupported = Boolean(
    spatializerStatus?.apiAvailable && spatializerStatus?.available
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Player Audio Controls Sheet"
      data-testid="now-playing-sheet"
      onClick={onClose}
      className="fixed inset-0 z-[55] flex items-end justify-center bg-black/65 pt-safe px-safe backdrop-blur-xs sm:items-center sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="hull-panel skytunes-gpu-layer flex max-h-[82dvh] w-full max-w-lg flex-col rounded-t-2xl pb-safe shadow-2xl sm:rounded-2xl"
      >
        {/* Drag Indicator + Tab Switcher + 48dp Close */}
        <div className="flex flex-col gap-2 border-b border-slate-200/80 px-4 pt-2.5 pb-3 dark:border-slate-800/80">
          <div
            aria-hidden="true"
            className="mx-auto h-1 w-10 rounded-full bg-slate-300 dark:bg-slate-700 sm:hidden"
          />
          <div className="flex items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="Now Playing Controls"
              className="grid flex-1 grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-900"
            >
              {(
                [
                  { id: 'eq', label: 'EQ', icon: Sliders },
                  { id: 'effects', label: 'Effects', icon: AudioLines },
                  { id: 'visualizer', label: 'Visualizer', icon: Activity },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = openTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-testid={`sheet-tab-${tab.id}`}
                    onClick={() => onSelectTab(tab.id)}
                    className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition-colors ${
                      active
                        ? 'neon-bg shadow-xs'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              data-testid="sheet-close-btn"
              onClick={onClose}
              aria-label="Close controls sheet"
              className="flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Sheet Body */}
        <div className="skytunes-scroll flex-1 space-y-4 overflow-y-auto p-4">
          {openTab === 'eq' && (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <SettingsSelect
                  id="sheet-eq-power"
                  data-testid="sheet-eq-power"
                  label="10-Band Equalizer"
                  valueBadge={settings.eqEnabled ? 'On' : 'Bypass'}
                  value={settings.eqEnabled ? 'on' : 'off'}
                  onChange={(e) => onUpdateSettings({ eqEnabled: e.target.value === 'on' })}
                >
                  <option value="on">Enabled — Active EQ curve</option>
                  <option value="off">Bypassed — Flat direct audio</option>
                </SettingsSelect>

                <SettingsSelect
                  id="sheet-eq-preset"
                  data-testid="sheet-eq-preset"
                  label="EQ Preset"
                  valueBadge={
                    allPresets.find((p) => p.id === settings.activeEqPresetId)?.name || 'Custom'
                  }
                  value={settings.activeEqPresetId}
                  onChange={(e) => onApplyEqPreset(e.target.value)}
                >
                  {allPresets.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.name}
                    </option>
                  ))}
                  {!allPresets.some((p) => p.id === settings.activeEqPresetId) && (
                    <option value="custom">Custom Curve</option>
                  )}
                </SettingsSelect>
              </div>

              <div className="space-y-2.5 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-slate-800/80 dark:bg-slate-950/50">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    Quick Tone & Preamp
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onApplyEqPreset('flat');
                      onUpdateSettings({ eqPreampDb: 0 });
                    }}
                    className="flex min-h-[36px] items-center gap-1 rounded-lg px-2 text-xs font-semibold text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Flat</span>
                  </button>
                </div>

                {(
                  [
                    {
                      id: 'preamp',
                      label: 'Master Preamp',
                      val: settings.eqPreampDb,
                      onChange: (nextVal: number) =>
                        onUpdateSettings({ eqPreampDb: clampEqGain(nextVal) }),
                    },
                    {
                      id: 'bass',
                      label: 'Bass',
                      val: toneTriplet.bass,
                      onChange: (nextVal: number) =>
                        onUpdateSettings({
                          eqEnabled: true,
                          activeEqPresetId: 'custom',
                          eqGains: applyToneTripletToGains(settings.eqGains, 'bass', nextVal),
                        }),
                    },
                    {
                      id: 'mids',
                      label: 'Mids / Vocal',
                      val: toneTriplet.mids,
                      onChange: (nextVal: number) =>
                        onUpdateSettings({
                          eqEnabled: true,
                          activeEqPresetId: 'custom',
                          eqGains: applyToneTripletToGains(settings.eqGains, 'mids', nextVal),
                        }),
                    },
                    {
                      id: 'treble',
                      label: 'Treble',
                      val: toneTriplet.treble,
                      onChange: (nextVal: number) =>
                        onUpdateSettings({
                          eqEnabled: true,
                          activeEqPresetId: 'custom',
                          eqGains: applyToneTripletToGains(settings.eqGains, 'treble', nextVal),
                        }),
                    },
                  ] as const
                ).map((item) => (
                  <div key={item.id} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        {item.label}
                      </span>
                      <span className="font-mono font-semibold neon-text tabular-nums">
                        {item.val > 0 ? `+${item.val}` : item.val} dB
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-12}
                      max={12}
                      step={0.5}
                      value={item.val}
                      onChange={(e) => item.onChange(Number(e.target.value))}
                      aria-label={item.label}
                      className="skytunes-range w-full"
                    />
                  </div>
                ))}
              </div>

              <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-800/80 dark:bg-slate-950/50">
                <p className="mb-2 text-xs font-bold text-slate-800 dark:text-slate-100">
                  10-Band Frequency Faders
                </p>
                <div className="grid grid-cols-5 gap-2">
                  {EQ_BANDS.map((band, idx) => {
                    const gain = settings.eqGains[idx] ?? 0;
                    return (
                      <div
                        key={band.label}
                        className="flex flex-col items-center gap-1 rounded-lg bg-white/80 p-1.5 dark:bg-slate-900/70"
                      >
                        <span className="font-mono text-[10px] font-semibold neon-text tabular-nums">
                          {gain > 0 ? `+${gain}` : gain}
                        </span>
                        <input
                          type="range"
                          min={-12}
                          max={12}
                          step={0.5}
                          value={gain}
                          onChange={(e) => {
                            const next = [...settings.eqGains];
                            next[idx] = clampEqGain(Number(e.target.value));
                            onUpdateSettings({
                              eqEnabled: true,
                              activeEqPresetId: 'custom',
                              eqGains: next,
                            });
                          }}
                          aria-label={`${band.label} Hz band`}
                          className="skytunes-range w-full"
                        />
                        <span className="font-mono text-[9px] text-slate-500 dark:text-slate-400">
                          {band.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {openTab === 'effects' && (
            <>
              <div className="space-y-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-slate-800/80 dark:bg-slate-950/50">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-800 dark:text-slate-100">
                    BassBoost Strength
                  </span>
                  <span className="font-mono font-bold neon-text tabular-nums">{bassPct}%</span>
                </div>
                <input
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
                  aria-label="BassBoost Strength"
                  className="skytunes-range w-full"
                />

                <div className="flex items-center justify-between pt-1 text-xs">
                  <span className="font-bold text-slate-800 dark:text-slate-100">
                    Virtualizer Stage Width
                  </span>
                  <span className="font-mono font-bold neon-text tabular-nums">{virtPct}%</span>
                </div>
                <input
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
                  aria-label="Virtualizer Stage Width"
                  className="skytunes-range w-full"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <SettingsSelect
                  id="sheet-volume-norm"
                  label="Volume Normalization"
                  valueBadge={settings.volumeNormalization ? 'Active' : 'Off'}
                  value={settings.volumeNormalization ? 'on' : 'off'}
                  onChange={(e) =>
                    onUpdateSettings({ volumeNormalization: e.target.value === 'on' })
                  }
                >
                  <option value="on">Enabled — Level track loudness</option>
                  <option value="off">Off — Original track dynamics</option>
                </SettingsSelect>

                <SettingsSelect
                  id="sheet-crossfade"
                  label="Crossfade / Gapless"
                  valueBadge={
                    settings.crossfadeSeconds === 0 ? 'Gapless' : `${settings.crossfadeSeconds}s`
                  }
                  value={String(settings.crossfadeSeconds)}
                  onChange={(e) =>
                    onUpdateSettings({ crossfadeSeconds: Number(e.target.value) })
                  }
                >
                  <option value="0">0s — Gapless playback</option>
                  {[2, 4, 6, 8, 10, 12].map((sec) => (
                    <option key={sec} value={String(sec)}>
                      {sec}s smooth blend
                    </option>
                  ))}
                </SettingsSelect>
              </div>

              {/* Spatializer Hardware Status */}
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 text-xs dark:border-slate-800/80 dark:bg-slate-950/50">
                <div className="flex items-center justify-between font-bold text-slate-800 dark:text-slate-100">
                  <span>Android Spatializer ({detectedOutput?.label || 'Output'})</span>
                  <span className="font-mono text-[11px] neon-text">
                    {hardwareSpatialSupported ? 'Supported' : 'Unavailable'}
                  </span>
                </div>
                {hardwareSpatialSupported ? (
                  <div className="mt-2">
                    <SettingsSelect
                      id="sheet-spatializer"
                      label="Spatializer Toggle"
                      valueBadge={settings.spatializerEnabled ? 'On' : 'Off'}
                      value={settings.spatializerEnabled ? 'on' : 'off'}
                      onChange={(e) =>
                        onUpdateSettings({ spatializerEnabled: e.target.value === 'on' })
                      }
                    >
                      <option value="on">Enabled — Hardware Spatializer</option>
                      <option value="off">Off — Standard Stereo</option>
                    </SettingsSelect>
                  </div>
                ) : (
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {spatializerStatus?.reason ||
                      'Hardware Spatializer is unavailable on this device or browser runtime.'}
                  </p>
                )}
              </div>

              {/* Sleep Timer Quick Controls */}
              {onSetSleepTimer && (
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-slate-800/80 dark:bg-slate-950/50">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
                      <Moon className="h-4 w-4 neon-text" />
                      <span>Sleep Timer (Fade-Out)</span>
                    </span>
                    <span className="font-mono text-xs font-semibold neon-text tabular-nums">
                      {sleepTimer.mode === 'duration'
                        ? `${Math.floor(sleepRemainingSec / 60)}:${(sleepRemainingSec % 60).toString().padStart(2, '0')}`
                        : sleepTimer.mode === 'end-of-song'
                          ? 'End of Song'
                          : 'Off'}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {[15, 30, 45, 60].map((min) => (
                      <button
                        key={min}
                        type="button"
                        onClick={() => onSetSleepTimer('duration', min, true)}
                        className={`min-h-[48px] rounded-xl border text-xs font-semibold transition-colors ${
                          sleepTimer.mode === 'duration' && sleepTimer.durationMin === min
                            ? 'neon-bg border-transparent'
                            : 'border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                        }`}
                      >
                        {min} min
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => onSetSleepTimer('end-of-song', null, true)}
                      className={`min-h-[48px] rounded-xl border text-xs font-semibold transition-colors ${
                        sleepTimer.mode === 'end-of-song'
                          ? 'neon-bg border-transparent'
                          : 'border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                      }`}
                    >
                      End Song
                    </button>
                    <button
                      type="button"
                      onClick={() => onSetSleepTimer('off', null, true)}
                      className="min-h-[48px] rounded-xl border border-slate-300 bg-white text-xs font-semibold text-rose-500 dark:border-slate-700 dark:bg-slate-900"
                    >
                      Turn Off
                    </button>
                  </div>
                </div>
              )}
            </>
          )}

          {openTab === 'visualizer' && (
            <>
              {analyserRef && (
                <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-slate-950 p-3 dark:border-white/10">
                  <SpectrumVisualizer
                    analyserRef={analyserRef}
                    nativeFftBinsRef={nativeFftBinsRef}
                    isPlaying={isPlaying}
                    neonColorHex={settings.neonColorHex}
                    lowPowerBackground={settings.lowPowerBackground}
                    style={settings.visualizerStyle}
                    visualizerPermissionGranted={visualizerPermissionGranted}
                    visualizerPermissionStatus={visualizerPermissionStatus}
                    visualizerInitFailed={visualizerInitFailed}
                    visualizerError={visualizerError}
                    onRequestVisualizerPermission={onRequestVisualizerPermission}
                    onOpenAppSettings={onOpenAppSettings}
                    heightClassName="h-28"
                  />
                </div>
              )}

              <SettingsSelect
                id="sheet-visualizer-style"
                data-testid="sheet-visualizer-style"
                label="Live FFT Visualizer Style"
                valueBadge={settings.visualizerStyle}
                value={settings.visualizerStyle}
                onChange={(e) =>
                  onUpdateSettings({ visualizerStyle: e.target.value as VisualizerStyle })
                }
              >
                <option value="bars">Spectrum Bars + Peak Caps</option>
                <option value="wave">Oscilloscope Waveform</option>
                <option value="mirror">Symmetric Mirror Bars</option>
              </SettingsSelect>

              <div
                data-testid="sheet-visualizer-permission-card"
                className="space-y-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-4 dark:border-slate-800/80 dark:bg-slate-950/50"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    Audio Waveform Permission
                  </span>
                  <span className="font-mono text-[11px] font-semibold neon-text uppercase">
                    {visualizerPermissionStatus.replace('_', ' ')}
                  </span>
                </div>

                <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  {VISUALIZER_PERMISSION_RATIONALE}.
                </p>

                {isNativeAndroid && visualizerPermissionStatus !== 'granted' && (
                  <div className="flex flex-col gap-2 pt-1">
                    {visualizerPermissionStatus === 'permanently_denied' ? (
                      <button
                        type="button"
                        data-testid="sheet-open-settings-btn"
                        onClick={onOpenAppSettings}
                        className="neon-bg flex min-h-[48px] w-full items-center justify-center rounded-xl px-4 text-xs font-bold"
                      >
                        Open App Settings to Grant Permission
                      </button>
                    ) : (
                      <button
                        type="button"
                        data-testid="sheet-grant-visualizer-btn"
                        onClick={onRequestVisualizerPermission}
                        className="neon-bg flex min-h-[48px] w-full items-center justify-center rounded-xl px-4 text-xs font-bold"
                      >
                        {visualizerPermissionStatus === 'denied'
                          ? 'Review Explanation & Try Again'
                          : 'Continue & Allow Waveform Access'}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={onRecheckPermission}
                      className="flex min-h-[48px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Re-check Permission Status</span>
                    </button>
                  </div>
                )}

                {visualizerPermissionStatus === 'granted' && visualizerInitFailed && (
                  <div
                    role="status"
                    className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300"
                  >
                    <p className="font-bold">Hardware Visualizer Unavailable</p>
                    <p className="mt-0.5 leading-relaxed">
                      {visualizerError ||
                        'This device blocked Visualizer attachment on the current audio session. Displaying a decorative animation (not audio-reactive).'}
                    </p>
                  </div>
                )}

                {visualizerPermissionStatus === 'granted' && !visualizerInitFailed && (
                  <p className="font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                    {isNativeAndroid
                      ? 'Granted — Visualizer attaches only while audio is actively playing on this screen.'
                      : 'Active — Web Audio API AnalyserNode reads real frequency bins directly from playback.'}
                  </p>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
