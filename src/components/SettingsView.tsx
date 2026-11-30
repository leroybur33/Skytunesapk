import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BatteryCharging,
  Download,
  Monitor,
  Moon,
  Plus,
  RefreshCw,
  RotateCcw,
  Share2,
  ShieldCheck,
  Sliders,
  Smartphone,
  Sun,
  Trash2,
  Volume2,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import type {
  ApkReleaseInfo,
  EqPreset,
  SkytunesSettings,
  StreamQuality,
  ThemeMode,
} from '../types/skytunes';
import {
  DEFAULT_EQ_PRESETS,
  EQ_BANDS,
  NEON_PRESETS,
  applyToneTripletToGains,
  clampEqGain,
  computeToneTripletFromGains,
} from '../utils/audioMath';

interface SettingsViewProps {
  settings: SkytunesSettings;
  onUpdateSettings: (patch: Partial<SkytunesSettings>) => void;
  onApplyEqPreset: (preset: EqPreset) => void;
  onSaveCustomEqPreset: (name: string) => void;
  onDeleteCustomEqPreset: (id: string) => void;
  onResetSettings: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onUpdateSettings,
  onApplyEqPreset,
  onSaveCustomEqPreset,
  onDeleteCustomEqPreset,
  onResetSettings,
}) => {
  const [presetName, setPresetName] = useState('');
  const [presetError, setPresetError] = useState<string | null>(null);
  const [showIOSModal, setShowIOSModal] = useState(false);
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  const [isBatteryIgnored, setIsBatteryIgnored] = useState<boolean>(() => {
    try {
      return Boolean(window.SkytunesAndroidBridge?.isBatteryOptimizationIgnored?.());
    } catch {
      return false;
    }
  });
  const [batteryNotice, setBatteryNotice] = useState<string | null>(null);

  const [installedApkInfo] = useState<{ versionName: string; versionCode: number } | null>(() => {
    try {
      const raw = window.SkytunesAndroidBridge?.getInstalledAppVersion?.();
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { versionName?: string; versionCode?: number };
      if (!parsed.versionName) return null;
      return {
        versionName: parsed.versionName,
        versionCode: Number(parsed.versionCode || 0),
      };
    } catch {
      return null;
    }
  });
  const [latestApkInfo, setLatestApkInfo] = useState<ApkReleaseInfo | null>(null);
  const [isDownloadingApk, setIsDownloadingApk] = useState(false);
  const [apkNotice, setApkNotice] = useState<string | null>(null);

  const fetchLatestApkInfo = useCallback(async (): Promise<ApkReleaseInfo | null> => {
    try {
      const res = await fetch(`/api/mobile/apk-info?t=${Date.now()}`, {
        cache: 'no-store',
      });
      if (!res.ok) return null;
      const data = (await res.json()) as ApkReleaseInfo;
      setLatestApkInfo(data);
      return data;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    void fetchLatestApkInfo();
  }, [fetchLatestApkInfo]);

  const isRunningAndroidApk = Boolean(
    installedApkInfo || window.SkytunesAndroidBridge?.openExternalUrl
  );

  const hasNewerApk = Boolean(
    installedApkInfo &&
      latestApkInfo?.versionCode &&
      latestApkInfo.versionCode > installedApkInfo.versionCode
  );

  const apkSizeLabel = useMemo(() => {
    if (!latestApkInfo?.sizeBytes || latestApkInfo.sizeBytes <= 0) return null;
    return `${(latestApkInfo.sizeBytes / (1024 * 1024)).toFixed(2)} MB`;
  }, [latestApkInfo?.sizeBytes]);

  const handleDownloadLatestApk = async () => {
    setIsDownloadingApk(true);
    setApkNotice(null);
    try {
      const fresh = (await fetchLatestApkInfo()) || latestApkInfo;
      if (fresh && fresh.available === false) {
        setApkNotice('Compiled APK is currently unavailable on the server.');
        return;
      }

      const currentCode = fresh?.versionCode ?? 17;
      const bust = `v=${currentCode}&t=${Date.now()}`;
      const fileName = fresh?.fileName || `Skytunes-v${fresh?.versionName || '1.5.0'}.apk`;

      if (isRunningAndroidApk && window.SkytunesAndroidBridge?.openExternalUrl) {
        const dynamicOrigin = typeof window !== 'undefined' ? window.location.origin : '';
        const fallbackTarget = dynamicOrigin ? `${dynamicOrigin}/api/mobile/skytunes.apk?${bust}` : `/api/mobile/skytunes.apk?${bust}`;
        const externalTarget =
          fresh?.browserUrl ||
          fresh?.absoluteDownloadUrl ||
          fallbackTarget;
        window.SkytunesAndroidBridge.openExternalUrl(externalTarget);
        setApkNotice(
          fresh?.versionName
            ? `Opening latest Skytunes v${fresh.versionName} APK download in your browser to install/update...`
            : 'Opening latest Skytunes APK download in your browser to install/update...'
        );
        return;
      }

      const downloadTarget = fresh?.downloadUrl
        ? `${fresh.downloadUrl}${fresh.downloadUrl.includes('?') ? '&' : '?'}_t=${Date.now()}`
        : `/api/mobile/skytunes.apk?${bust}`;

      const link = document.createElement('a');
      link.href = downloadTarget;
      link.download = fileName;
      link.rel = 'noopener';
      document.body.appendChild(link);
      link.click();
      setTimeout(() => {
        try {
          document.body.removeChild(link);
        } catch {
          // ignore cleanup error
        }
      }, 500);

      // On Android Chrome/mobile web, ensure APK download triggers even if a.click() was swallowed
      if (typeof navigator !== 'undefined' && /Android|Mobile/i.test(navigator.userAgent)) {
        setTimeout(() => {
          try {
            window.location.assign(downloadTarget);
          } catch {
            // fallback
          }
        }, 300);
      }

      setApkNotice(
        fresh?.versionName
          ? `Downloading latest Skytunes v${fresh.versionName} (${apkSizeLabel || 'signed APK'})...`
          : 'Downloading latest signed Skytunes.apk...'
      );
    } catch {
      setApkNotice('Could not start APK download. Try again.');
    } finally {
      setIsDownloadingApk(false);
    }
  };

  const handleRequestUnrestrictedBattery = () => {
    try {
      if (window.SkytunesAndroidBridge?.requestIgnoreBatteryOptimization) {
        window.SkytunesAndroidBridge.requestIgnoreBatteryOptimization();
        setBatteryNotice('Opened system battery dialog. Select "Allow" or "Unrestricted".');
        setTimeout(() => {
          setIsBatteryIgnored(Boolean(window.SkytunesAndroidBridge?.isBatteryOptimizationIgnored?.()));
        }, 1500);
      } else {
        setBatteryNotice(
          'On Samsung & Android devices: Open Settings > Apps > Skytunes > Battery > Choose "Unrestricted" so playback never dies in the background.'
        );
      }
    } catch {
      setBatteryNotice(
        'On Samsung & Android devices: Open Settings > Apps > Skytunes > Battery > Choose "Unrestricted".'
      );
    }
  };

  const allPresets = useMemo(
    () => [...DEFAULT_EQ_PRESETS, ...settings.customEqPresets],
    [settings.customEqPresets]
  );

  // Build smooth SVG polyline coordinates for the 10-band EQ response curve
  const eqCurvePoints = useMemo(() => {
    const width = 560;
    const height = 100;
    return settings.eqGains
      .map((gain, idx) => {
        const x = (idx / (EQ_BANDS.length - 1)) * (width - 24) + 12;
        const normalized = (12 - gain) / 24;
        const y = normalized * (height - 20) + 10;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [settings.eqGains]);

  const handleSavePreset = (e: React.FormEvent) => {
    e.preventDefault();
    if (!presetName.trim()) {
      setPresetError('Enter a preset name.');
      return;
    }
    setPresetError(null);
    onSaveCustomEqPreset(presetName.trim());
    setPresetName('');
  };

  const toneTriplet = useMemo(
    () => computeToneTripletFromGains(settings.eqGains),
    [settings.eqGains]
  );

  const handleToneSliderChange = (band: 'bass' | 'mids' | 'treble', value: number) => {
    const nextGains = applyToneTripletToGains(settings.eqGains, band, value);
    onUpdateSettings({
      eqGains: nextGains,
      activeEqPresetId: 'custom-unsaved',
    });
  };

  const handleEqSliderChange = (index: number, value: number) => {
    const nextGains = [...settings.eqGains];
    nextGains[index] = clampEqGain(value);
    onUpdateSettings({
      eqGains: nextGains,
      activeEqPresetId: 'custom-unsaved',
    });
  };

  const handleShareApkForSideload = async () => {
    setApkNotice(null);
    if (window.SkytunesAndroidBridge?.shareInstalledApk) {
      window.SkytunesAndroidBridge.shareInstalledApk();
      setApkNotice('Opened Android Share sheet with your Skytunes APK installer.');
      return;
    }
    const ver = latestApkInfo?.versionName || '1.5.0';
    const shareUrl =
      latestApkInfo?.browserUrl ||
      latestApkInfo?.absoluteDownloadUrl ||
      (typeof window !== 'undefined'
        ? `${window.location.origin}/api/mobile/skytunes.apk?v=${latestApkInfo?.versionCode ?? 17}`
        : '/api/mobile/skytunes.apk');
    try {
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share({
          title: `Skytunes v${ver} Android APK`,
          text: 'Install Skytunes Android APK — stream any public Google Drive music folder or convert playlists with no sign-in required.',
          url: shareUrl,
        });
        setApkNotice('Shared APK download link.');
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(shareUrl);
        setApkNotice('Copied direct sideload APK link to clipboard — send it to anyone to install!');
        return;
      }
    } catch {
      // user cancelled or clipboard blocked
    }
    setApkNotice(`Share this link with friends to sideload Skytunes: ${shareUrl}`);
  };

  return (
    <div className="flex flex-col gap-6">
      {/* 10-Band Audio Equalizer & Custom Presets */}
      <section className="hull-panel rounded-2xl p-5">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="font-display text-xl font-bold text-slate-900 dark:text-slate-50">
              Equalizer & Acoustic Calibration
            </h1>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              Real-time 10-band Web Audio frequency shaping with custom saved presets.
            </p>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={settings.eqEnabled}
            onClick={() => onUpdateSettings({ eqEnabled: !settings.eqEnabled })}
            className={`flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              settings.eqEnabled
                ? 'neon-bg font-semibold'
                : 'border border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300'
            }`}
          >
            <Sliders className="h-4 w-4" />
            <span>{settings.eqEnabled ? 'Equalizer Active' : 'Equalizer Bypassed'}</span>
          </button>
        </div>

        {/* Preset Selector Buttons */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {allPresets.map((preset) => {
            const active = settings.activeEqPresetId === preset.id;
            return (
              <div key={preset.id} className="flex items-center">
                <button
                  type="button"
                  onClick={() => onApplyEqPreset(preset)}
                  className={`min-h-[40px] rounded-xl px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'neon-bg-soft neon-text border border-current/30'
                      : 'border border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800/70'
                  }`}
                >
                  {preset.name}
                </button>
                {preset.isCustom && (
                  <button
                    type="button"
                    onClick={() => onDeleteCustomEqPreset(preset.id)}
                    aria-label={`Delete custom preset ${preset.name}`}
                    className="ml-1 flex min-h-[40px] min-w-[32px] items-center justify-center text-slate-400 hover:text-rose-500"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {/* SVG Frequency Curve */}
        <div className="mt-5 rounded-xl border border-slate-200 bg-slate-950/5 p-3 dark:border-slate-800 dark:bg-black/40">
          <svg
            viewBox="0 0 560 100"
            className="h-24 w-full"
            aria-label="Equalizer frequency response curve"
          >
            <line
              x1="12"
              y1="50"
              x2="548"
              y2="50"
              stroke="currentColor"
              strokeDasharray="4 4"
              className="text-slate-400/40"
            />
            <polyline
              fill="none"
              stroke={settings.neonColorHex}
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={eqCurvePoints}
              opacity={settings.eqEnabled ? 1 : 0.35}
            />
          </svg>
        </div>

        {/* Quick Tone Sliders: Bass / Mids / Treble */}
        <div className="mt-4 grid grid-cols-1 gap-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 sm:grid-cols-3 dark:border-slate-800/80 dark:bg-slate-950/50">
          {(
            [
              { id: 'bass', label: 'Bass', sub: '32–125 Hz', value: toneTriplet.bass },
              { id: 'mids', label: 'Mids', sub: '250 Hz–2 kHz', value: toneTriplet.mids },
              { id: 'treble', label: 'Treble', sub: '4–16 kHz', value: toneTriplet.treble },
            ] as const
          ).map((tone) => (
            <div key={tone.id} className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <label
                  htmlFor={`tone-${tone.id}`}
                  className="text-xs font-semibold text-slate-800 dark:text-slate-100"
                >
                  {tone.label}{' '}
                  <span className="font-normal text-slate-400">({tone.sub})</span>
                </label>
                <span className="font-mono text-xs font-bold neon-text tabular-nums">
                  {tone.value > 0 ? `+${tone.value}` : tone.value} dB
                </span>
              </div>
              <input
                id={`tone-${tone.id}`}
                type="range"
                min={-12}
                max={12}
                step={0.5}
                value={tone.value}
                disabled={!settings.eqEnabled}
                onChange={(e) => handleToneSliderChange(tone.id, Number(e.target.value))}
                className="skytunes-range w-full accent-cyan-400"
              />
            </div>
          ))}
        </div>

        {/* 10 Band Sliders */}
        <div className="mt-5 grid grid-cols-5 gap-3 sm:grid-cols-10">
          {EQ_BANDS.map((band, idx) => {
            const gain = settings.eqGains[idx] ?? 0;
            return (
              <div key={band.freq} className="flex flex-col items-center gap-2">
                <span className="font-mono text-[11px] font-medium text-slate-700 dark:text-slate-300">
                  {gain > 0 ? `+${gain}` : gain}
                </span>
                <input
                  type="range"
                  min={-12}
                  max={12}
                  step={0.5}
                  value={gain}
                  disabled={!settings.eqEnabled}
                  onChange={(e) => handleEqSliderChange(idx, Number(e.target.value))}
                  aria-label={`Equalizer band ${band.label} hertz`}
                  className="skytunes-range w-full accent-cyan-400"
                />
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  {band.label}
                </span>
              </div>
            );
          })}
        </div>

        {/* Save Custom Preset */}
        <form
          onSubmit={handleSavePreset}
          className="mt-5 flex flex-col gap-2.5 border-t border-slate-200/80 pt-4 sm:flex-row sm:items-center dark:border-slate-800/80"
        >
          <div className="flex-1">
            <label htmlFor="custom-eq-name" className="sr-only">
              Custom equalizer preset name
            </label>
            <input
              id="custom-eq-name"
              type="text"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              placeholder="Save current curve as custom preset..."
              className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
            />
          </div>
          <button
            type="submit"
            className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-300 px-4 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" />
            <span>Save Custom Preset</span>
          </button>
        </form>
        {presetError && (
          <p role="alert" className="mt-2 text-xs text-rose-500">
            {presetError}
          </p>
        )}
      </section>

      {/* Crossfade, Stream Quality & Zero-Cache Background Footprint */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="hull-panel rounded-2xl p-5">
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-50">
            Crossfade & Audio Streaming
          </h2>

          <div className="mt-4 flex flex-col gap-5">
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label
                  htmlFor="crossfade-slider"
                  className="text-sm font-medium text-slate-800 dark:text-slate-200"
                >
                  Track Crossfade Duration
                </label>
                <span className="font-mono text-sm font-semibold neon-text">
                  {settings.crossfadeSeconds === 0
                    ? 'Off'
                    : `${settings.crossfadeSeconds}s`}
                </span>
              </div>
              <input
                id="crossfade-slider"
                type="range"
                min={0}
                max={12}
                step={1}
                value={settings.crossfadeSeconds}
                onChange={(e) =>
                  onUpdateSettings({ crossfadeSeconds: Number(e.target.value) })
                }
                className="skytunes-range w-full"
              />
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Smoothly blends the outgoing deck into the incoming track using an equal-power curve.
              </p>
            </div>

            <div>
              <span className="mb-2 block text-sm font-medium text-slate-800 dark:text-slate-200">
                Streaming Audio Fidelity
              </span>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'lossless', label: 'High 320k' },
                    { id: 'high', label: 'Mid 256k' },
                    { id: 'balanced', label: 'Save 128k' },
                  ] as const
                ).map((q) => (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() =>
                      onUpdateSettings({ streamQuality: q.id as StreamQuality })
                    }
                    className={`min-h-[44px] rounded-xl px-2 text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap ${
                      settings.streamQuality === q.id
                        ? 'neon-bg font-semibold'
                        : 'border border-slate-300 text-slate-700 dark:border-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {q.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Volume Normalization */}
            <div className="flex items-center justify-between gap-4 border-t border-slate-200/80 pt-4 dark:border-slate-800/80">
              <div>
                <p className="flex items-center gap-1.5 text-sm font-medium text-slate-800 dark:text-slate-200">
                  <Volume2 className="h-4 w-4 neon-text" />
                  <span>Volume Normalization</span>
                </p>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Balances loud and quiet tracks automatically so every song plays at a consistent level.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.volumeNormalization}
                onClick={() =>
                  onUpdateSettings({
                    volumeNormalization: !settings.volumeNormalization,
                  })
                }
                className={`min-h-[40px] rounded-xl px-4 text-xs font-semibold whitespace-nowrap shrink-0 ${
                  settings.volumeNormalization
                    ? 'neon-bg font-semibold'
                    : 'border border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                }`}
              >
                {settings.volumeNormalization ? 'Enabled' : 'Disabled'}
              </button>
            </div>

            <div className="flex items-center justify-between gap-4 border-t border-slate-200/80 pt-4 dark:border-slate-800/80">
              <div>
                <p className="flex items-center gap-1.5 text-sm font-medium text-slate-800 dark:text-slate-200">
                  <BatteryCharging className="h-4 w-4 neon-text" />
                  <span>Lightweight Background Mode</span>
                </p>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Suspends visual spectrum rendering while screen is off or app is backgrounded.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.lowPowerBackground}
                onClick={() =>
                  onUpdateSettings({
                    lowPowerBackground: !settings.lowPowerBackground,
                  })
                }
                className={`min-h-[40px] rounded-xl px-4 text-xs font-semibold whitespace-nowrap shrink-0 ${
                  settings.lowPowerBackground
                    ? 'neon-bg font-semibold'
                    : 'border border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                }`}
              >
                {settings.lowPowerBackground ? 'Enabled' : 'Disabled'}
              </button>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-100/70 px-3.5 py-3 dark:border-slate-800 dark:bg-slate-950/60">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="h-4 w-4 neon-text shrink-0" />
                <div>
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    Stream-Only Storage Guard
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Audio is never auto-cached on your device. Downloads occur only on manual click.
                  </p>
                </div>
              </div>
              <span className="font-mono text-xs font-semibold neon-text whitespace-nowrap">
                0 MB Cached
              </span>
            </div>

            {/* Samsung & Android Never-Die Background Playback Guard */}
            <div className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-slate-100/70 p-3.5 dark:border-slate-800 dark:bg-slate-950/60">
              <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                <div className="flex items-start gap-2.5">
                  <BatteryCharging className="mt-0.5 h-4 w-4 neon-text shrink-0" />
                  <div>
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      Unrestricted Background Playback (Samsung & Android)
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      Prevents Samsung One UI and Android OS from killing background music or notification controls when switching apps.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleRequestUnrestrictedBattery}
                  className="neon-bg min-h-[38px] rounded-xl px-3.5 text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  {isBatteryIgnored ? 'Unrestricted (Active)' : 'Exempt from Sleep'}
                </button>
              </div>

              {batteryNotice && (
                <div className="mt-1 rounded-lg border border-cyan-500/30 bg-cyan-500/10 p-2 text-[11px] text-cyan-800 dark:text-cyan-200">
                  {batteryNotice}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Alien Spaceship Interface Theme, Neon Color & Pulse Speed */}
        <section className="hull-panel rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-50">
              Ship Console Theme & Neon
            </h2>
            <button
              type="button"
              onClick={onResetSettings}
              className="flex min-h-[38px] items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset Defaults</span>
            </button>
          </div>

          <div className="mt-4 flex flex-col gap-5">
            {/* System / Dark / Light Theme */}
            <div>
              <span className="mb-2 block text-sm font-medium text-slate-800 dark:text-slate-200">
                Color Mode
              </span>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'auto', label: 'Auto' },
                    { id: 'dark', label: 'Dark' },
                    { id: 'light', label: 'Light' },
                  ] as const
                ).map((mode) => {
                  const Icon = mode.id === 'auto' ? Monitor : mode.id === 'dark' ? Moon : Sun;
                  const active = settings.themeMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() =>
                        onUpdateSettings({ themeMode: mode.id as ThemeMode })
                      }
                      className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                        active
                          ? 'neon-bg font-semibold'
                          : 'border border-slate-300 text-slate-700 dark:border-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{mode.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Neon Glow Color Presets + Custom Picker */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  Console Neon Glow Color
                </span>
                <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                  {settings.neonColorHex.toUpperCase()}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                {NEON_PRESETS.map((preset) => {
                  const selected =
                    settings.neonColorHex.toLowerCase() === preset.hex.toLowerCase();
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => onUpdateSettings({ neonColorHex: preset.hex })}
                      aria-label={`Select neon color ${preset.name}`}
                      className={`flex min-h-[40px] items-center gap-2 rounded-xl border px-3 text-xs font-medium ${
                        selected
                          ? 'border-slate-900 bg-slate-900/5 dark:border-white dark:bg-white/10'
                          : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <span
                        className="h-3.5 w-3.5 rounded-full"
                        style={{ backgroundColor: preset.hex }}
                      />
                      <span className="text-slate-800 dark:text-slate-200">
                        {preset.name}
                      </span>
                    </button>
                  );
                })}

                <label className="flex min-h-[40px] cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 text-xs font-medium text-slate-700 dark:border-slate-800 dark:text-slate-200">
                  <input
                    type="color"
                    value={settings.neonColorHex}
                    onChange={(e) => onUpdateSettings({ neonColorHex: e.target.value })}
                    aria-label="Custom neon color picker"
                    className="h-5 w-5 cursor-pointer border-0 bg-transparent p-0"
                  />
                  <span>Custom</span>
                </label>
              </div>
            </div>

            {/* Adjustable Pulse Speed */}
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label
                  htmlFor="pulse-speed-slider"
                  className="text-sm font-medium text-slate-800 dark:text-slate-200"
                >
                  Interface Animation Pulse Speed
                </label>
                <span className="font-mono text-sm font-semibold neon-text">
                  {settings.pulseSpeed === 0 ? 'Static' : `${settings.pulseSpeed.toFixed(1)}x`}
                </span>
              </div>
              <input
                id="pulse-speed-slider"
                type="range"
                min={0}
                max={3}
                step={0.25}
                value={settings.pulseSpeed}
                onChange={(e) =>
                  onUpdateSettings({ pulseSpeed: Number(e.target.value) })
                }
                className="skytunes-range w-full"
              />
            </div>

            {/* Cross-Platform iOS & Android App & Standalone APK Download */}
            <div className="border-t border-slate-200/80 pt-4 dark:border-slate-800/80">
              <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                <div>
                  <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-slate-800 dark:text-slate-200">
                    <Smartphone className="h-4 w-4 neon-text" />
                    <span>Skytunes Mobile Apps (Android APK & iOS)</span>
                    {(latestApkInfo?.versionName || installedApkInfo?.versionName) && (
                      <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                        <span>
                          {installedApkInfo ? `Installed v${installedApkInfo.versionName}` : ''}
                          {installedApkInfo && latestApkInfo?.versionName ? ' · ' : ''}
                          {latestApkInfo?.versionName ? `Latest v${latestApkInfo.versionName}` : ''}
                          {apkSizeLabel ? ` · ${apkSizeLabel}` : ''}
                        </span>
                        <button
                          type="button"
                          onClick={() => void fetchLatestApkInfo()}
                          title="Check for APK updates"
                          aria-label="Check for APK updates"
                          className="cursor-pointer text-slate-500 hover:text-cyan-500 transition-colors"
                        >
                          <RefreshCw className="h-3 w-3" />
                        </button>
                      </span>
                    )}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {isRunningAndroidApk
                      ? hasNewerApk
                        ? `New update v${latestApkInfo?.versionName} ready — tap to upgrade, or share your installed APK so friends can sideload and use all features with zero account lock-in.`
                        : 'Standalone multi-user Android APK — share directly with anyone to sideload, stream public Google Drive music folders, or convert URLs independently.'
                      : isInstalled
                        ? 'Running as an installed standalone cross-platform app.'
                        : 'Downloads the signed multi-user Android APK build — ready for anyone to sideload on latest Android devices.'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleDownloadLatestApk()}
                    disabled={isDownloadingApk}
                    data-testid="download-apk-btn"
                    className="neon-bg flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-60 whitespace-nowrap shrink-0"
                  >
                    {isDownloadingApk ? (
                      <RefreshCw className="h-4 w-4 animate-spin" />
                    ) : (
                      <Download className="h-4 w-4" />
                    )}
                    <span>
                      {hasNewerApk && latestApkInfo?.versionName
                        ? `Update to v${latestApkInfo.versionName} APK`
                        : latestApkInfo?.versionName
                          ? `Download Skytunes v${latestApkInfo.versionName}.apk`
                          : 'Download Skytunes v1.5.0.apk'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleShareApkForSideload()}
                    data-testid="share-apk-btn"
                    className="flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <Share2 className="h-4 w-4" />
                    <span>Share APK for Sideload</span>
                  </button>

                  {!isInstalled && !isRunningAndroidApk && isInstallable && (
                    <button
                      type="button"
                      onClick={() => void install()}
                      className="flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                    >
                      <Smartphone className="h-4 w-4" />
                      <span>Install Web App</span>
                    </button>
                  )}

                  {!isInstalled && !isRunningAndroidApk && !isInstallable && (
                    <button
                      type="button"
                      onClick={() => setShowIOSModal(true)}
                      className="flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                    >
                      <Smartphone className="h-4 w-4" />
                      <span>{isIOS ? 'Install on iOS' : 'Mobile Setup Guide'}</span>
                    </button>
                  )}
                </div>
              </div>

              {apkNotice && (
                <p
                  role="status"
                  data-testid="apk-download-status"
                  className="mt-2.5 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-800 dark:text-cyan-200"
                >
                  {apkNotice}
                </p>
              )}
            </div>
          </div>
        </section>
      </div>

      {showIOSModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="mobile-install-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
        >
          <div className="hull-panel w-full max-w-md rounded-2xl p-6 shadow-2xl">
            <h3
              id="mobile-install-title"
              className="font-display text-lg font-bold text-slate-900 dark:text-slate-50"
            >
              Install Skytunes on Android & iOS
            </h3>
            <div className="mt-3 space-y-2.5 text-sm text-slate-600 dark:text-slate-300">
              <p>
                <strong>Android Standalone App (Skytunes.apk):</strong> Tap <strong>Download Skytunes.apk</strong>, open the downloaded file on Android, and allow app installs from your browser when prompted. Runs as its own standalone Android app with a native background playback service and bundled UI.
              </p>
              <p>
                <strong>iPhone & iPad (Safari):</strong> Tap the Share button in Safari, then choose <strong>Add to Home Screen</strong>.
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Audio streams directly without auto-saving music to your phone. Need the project packaging templates?{' '}
                <a
                  href="/api/mobile/android-kit.zip"
                  download="skytunes-android-apk-kit.zip"
                  className="font-medium neon-text underline"
                >
                  Download Source Kit (.zip)
                </a>
                .
              </p>
            </div>
            <div className="mt-5 flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={() => void handleDownloadLatestApk()}
                disabled={isDownloadingApk}
                className="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Download className="h-4 w-4" />
                <span>Download Latest APK</span>
              </button>
              <button
                type="button"
                onClick={() => setShowIOSModal(false)}
                className="neon-bg h-11 flex-1 rounded-xl text-sm font-semibold"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
