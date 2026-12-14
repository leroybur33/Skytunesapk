import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { VisualizerStyle } from '../types/skytunes';
import {
  resolveVisualizerRenderState,
  type VisualizerPermissionStatus,
} from '../utils/visualizerPermission';

interface SpectrumVisualizerProps {
  analyserRef: React.RefObject<AnalyserNode | null>;
  nativeFftBinsRef?: React.RefObject<Uint8Array | null>;
  isPlaying: boolean;
  neonColorHex: string;
  lowPowerBackground: boolean;
  style?: VisualizerStyle;
  visualizerPermissionGranted?: boolean;
  visualizerPermissionStatus?: VisualizerPermissionStatus;
  visualizerInitFailed?: boolean;
  visualizerError?: string;
  onRequestVisualizerPermission?: () => void;
  onOpenAppSettings?: () => void;
  heightClassName?: string;
}

const SpectrumVisualizerComponent: React.FC<SpectrumVisualizerProps> = ({
  analyserRef,
  nativeFftBinsRef,
  isPlaying,
  neonColorHex,
  lowPowerBackground,
  style = 'bars',
  visualizerPermissionGranted = false,
  visualizerPermissionStatus,
  visualizerInitFailed = false,
  visualizerError = '',
  onRequestVisualizerPermission,
  onOpenAppSettings,
  heightClassName = 'h-12',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const metricsRef = useRef({ width: 0, height: 0, dpr: 1 });
  const [noSignalNote, setNoSignalNote] = useState<string | null>(null);

  const isNativeAndroid =
    typeof window !== 'undefined' &&
    Boolean(window.SkytunesAndroidBridge?.hasNativePlayer?.());

  const resolvedPermStatus: VisualizerPermissionStatus = visualizerPermissionStatus
    ? visualizerPermissionStatus
    : !isNativeAndroid || visualizerPermissionGranted
      ? 'granted'
      : 'prompt_required';

  const renderState = useMemo(
    () =>
      resolveVisualizerRenderState({
        isNativeAndroid,
        isPlaying,
        permissionStatus: resolvedPermStatus,
        visualizerInitFailed,
        visualizerError,
      }),
    [isNativeAndroid, isPlaying, resolvedPermStatus, visualizerError, visualizerInitFailed]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx =
      (canvas.getContext('2d', {
        alpha: true,
        desynchronized: true,
      } as CanvasRenderingContext2DSettings) as CanvasRenderingContext2D | null) ||
      canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    let barGradient: CanvasGradient | null = null;
    let cachedGradHeight = 0;

    const rebuildGradient = (height: number) => {
      const targetH = Math.max(1, height || 48);
      if (barGradient && cachedGradHeight === targetH) return;
      cachedGradHeight = targetH;
      barGradient = ctx.createLinearGradient(0, 0, 0, targetH);
      barGradient.addColorStop(0, neonColorHex);
      barGradient.addColorStop(0.65, `${neonColorHex}BB`);
      barGradient.addColorStop(1, `${neonColorHex}38`);
    };

    const syncMetrics = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(0, Math.round(rect.width));
      const height = Math.max(0, Math.round(rect.height));
      metricsRef.current = { width, height, dpr };
      if (width > 0 && height > 0) {
        const targetW = Math.round(width * dpr);
        const targetH = Math.round(height * dpr);
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
        rebuildGradient(height);
      }
    };

    syncMetrics();

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        syncMetrics();
      });
      resizeObserver.observe(canvas);
    }

    let rafId = 0;
    let active = true;
    const barCount = 32;
    const freqArray = new Uint8Array(64);
    const waveArray = new Uint8Array(128);
    const smoothedBars = new Float32Array(barCount);
    const peakCaps = new Float32Array(barCount);
    let silentFrameCount = 0;
    let reportedNoSignal = false;
    let decorativePhase = 0;

    const drawIdleBaseline = (width: number, height: number) => {
      ctx.strokeStyle = neonColorHex;
      ctx.globalAlpha = 0.25;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(4, height / 2);
      ctx.lineTo(width - 4, height / 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    };

    const drawDecorativeFallback = (width: number, height: number) => {
      decorativePhase += 0.06;
      const step = width / barCount;
      const barWidth = Math.max(2, step - 3);
      ctx.fillStyle = barGradient || neonColorHex;
      ctx.globalAlpha = 0.45;
      ctx.beginPath();
      for (let i = 0; i < barCount; i++) {
        const wave = 0.22 + 0.25 * Math.sin(decorativePhase + i * 0.42);
        const barH = Math.max(3, wave * (height - 8));
        const x = i * step + (step - barWidth) / 2;
        const y = height - barH;
        ctx.roundRect(x, y, barWidth, barH, 2);
      }
      ctx.fill();
      ctx.globalAlpha = 1;
    };

    const drawFrame = () => {
      if (!active) return;

      const hiddenInLowPower = lowPowerBackground && document.hidden;
      const { width, height, dpr } = metricsRef.current;

      if (width > 0 && height > 0 && !hiddenInLowPower) {
        rebuildGradient(height);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, height);

        const nativeBins = nativeFftBinsRef?.current;
        const analyser = analyserRef.current;

        if (!isPlaying || renderState.mode === 'permission_needed') {
          if (reportedNoSignal) {
            reportedNoSignal = false;
            setNoSignalNote(null);
          }
          silentFrameCount = 0;
          smoothedBars.fill(0);
          peakCaps.fill(0);
          drawIdleBaseline(width, height);
        } else if (renderState.mode === 'decorative_fallback') {
          if (reportedNoSignal) {
            reportedNoSignal = false;
            setNoSignalNote(null);
          }
          drawDecorativeFallback(width, height);
        } else if (style === 'wave') {
          let hasLiveWave = false;
          if (analyser) {
            analyser.getByteTimeDomainData(waveArray);
            for (let i = 0; i < waveArray.length; i++) {
              if (Math.abs(waveArray[i] - 128) > 1) {
                hasLiveWave = true;
                break;
              }
            }
          }

          if (!hasLiveWave && nativeBins && nativeBins.length > 0) {
            for (let i = 0; i < barCount; i++) {
              const binVal = nativeBins[i % nativeBins.length] || 0;
              if (binVal > 0) hasLiveWave = true;
            }
          }

          if (!hasLiveWave) {
            silentFrameCount++;
            if (silentFrameCount > 90 && !reportedNoSignal) {
              reportedNoSignal = true;
              setNoSignalNote('FFT signal unavailable on this stream (no fake wave rendered)');
            }
            drawIdleBaseline(width, height);
          } else {
            if (reportedNoSignal) {
              reportedNoSignal = false;
              setNoSignalNote(null);
            }
            silentFrameCount = 0;
            const sampleCount = analyser ? 64 : nativeBins ? nativeBins.length : 32;
            const stepX = width / Math.max(1, sampleCount - 1);

            ctx.strokeStyle = neonColorHex;
            ctx.globalAlpha = 0.14;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(0, height / 2);
            ctx.lineTo(width, height / 2);
            ctx.stroke();

            ctx.strokeStyle = neonColorHex;
            ctx.lineWidth = 2.2;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.globalAlpha = 0.94;
            ctx.beginPath();

            for (let i = 0; i < sampleCount; i++) {
              const x = i * stepX;
              let normY = 0;
              if (analyser) {
                normY = (waveArray[i * 2] - 128) / 128;
              } else if (nativeBins) {
                const mag = (nativeBins[i] || 0) / 255;
                normY = i % 2 === 0 ? mag : -mag;
              }
              const y = height / 2 + normY * (height * 0.42);
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.stroke();
            ctx.globalAlpha = 1;
          }
        } else {
          let hasLiveFreq = false;
          if (nativeBins && nativeBins.length > 0 && isNativeAndroid) {
            for (let i = 0; i < barCount; i++) {
              const val = nativeBins[Math.min(nativeBins.length - 1, i)] || 0;
              freqArray[i] = val;
              if (val > 0) hasLiveFreq = true;
            }
          } else if (analyser) {
            analyser.getByteFrequencyData(freqArray);
            for (let i = 0; i < barCount; i++) {
              if (freqArray[i] > 0) {
                hasLiveFreq = true;
                break;
              }
            }
          }

          if (!hasLiveFreq) {
            silentFrameCount++;
            if (silentFrameCount > 90 && !reportedNoSignal) {
              reportedNoSignal = true;
              setNoSignalNote('Waiting for live audio FFT (CORS/quiet segment)');
            }
            drawIdleBaseline(width, height);
          } else {
            if (reportedNoSignal) {
              reportedNoSignal = false;
              setNoSignalNote(null);
            }
            silentFrameCount = 0;

            const step = width / barCount;
            const barWidth = Math.max(2, step - 3);
            const midY = height / 2;

            ctx.fillStyle = style === 'mirror' ? neonColorHex : barGradient || neonColorHex;
            ctx.globalAlpha = 0.92;
            ctx.beginPath();

            for (let i = 0; i < barCount; i++) {
              const target = Math.max(0.02, freqArray[i] / 255);
              const prev = smoothedBars[i] || 0;
              const ratio =
                target > prev ? prev + (target - prev) * 0.55 : prev + (target - prev) * 0.28;
              smoothedBars[i] = ratio;

              if (ratio > peakCaps[i]) {
                peakCaps[i] = ratio;
              } else {
                peakCaps[i] = Math.max(ratio, peakCaps[i] - 0.015);
              }

              const x = i * step + (step - barWidth) / 2;
              if (style === 'mirror') {
                const halfH = Math.max(2, (ratio * (height - 4)) / 2);
                ctx.roundRect(x, midY - halfH, barWidth, halfH * 2, 2);
              } else {
                const barH = Math.max(2, ratio * (height - 6));
                const y = height - barH;
                ctx.roundRect(x, y, barWidth, barH, 2);
              }
            }
            ctx.fill();

            if (style === 'bars') {
              ctx.fillStyle = neonColorHex;
              ctx.globalAlpha = 0.78;
              ctx.beginPath();
              for (let i = 0; i < barCount; i++) {
                const capY = Math.max(1, height - peakCaps[i] * (height - 6) - 3);
                const x = i * step + (step - barWidth) / 2;
                ctx.rect(x, capY, barWidth, 1.5);
              }
              ctx.fill();
            }

            ctx.globalAlpha = 1;
          }
        }
      }

      if (isPlaying && renderState.mode !== 'permission_needed' && !hiddenInLowPower) {
        rafId = window.requestAnimationFrame(drawFrame);
      } else {
        rafId = 0;
      }
    };

    const handleVisibility = () => {
      if (!active) return;
      if (
        isPlaying &&
        renderState.mode !== 'permission_needed' &&
        !(lowPowerBackground && document.hidden) &&
        rafId === 0
      ) {
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    drawFrame();

    return () => {
      active = false;
      document.removeEventListener('visibilitychange', handleVisibility);
      resizeObserver?.disconnect();
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [
    analyserRef,
    isNativeAndroid,
    isPlaying,
    lowPowerBackground,
    nativeFftBinsRef,
    neonColorHex,
    renderState.mode,
    style,
  ]);

  return (
    <div className="relative w-full">
      <canvas
        ref={canvasRef}
        data-testid="spectrum-visualizer"
        aria-label={
          renderState.isDecorativeFallback
            ? 'Decorative visualizer animation (audio-reactive FFT unavailable)'
            : 'Live audio frequency spectrum visualizer'
        }
        className={`skytunes-gpu-layer ${heightClassName} w-full rounded-xl bg-slate-900/95 will-change-transform dark:bg-black/50`}
      />

      {isNativeAndroid && resolvedPermStatus !== 'granted' && (
        <div
          data-testid="visualizer-permission-banner"
          className="absolute inset-0 flex items-center justify-center rounded-xl bg-slate-950/82 px-2"
        >
          {resolvedPermStatus === 'permanently_denied' && onOpenAppSettings ? (
            <button
              type="button"
              data-testid="visualizer-open-settings-btn"
              onClick={onOpenAppSettings}
              className="flex min-h-[44px] items-center justify-center rounded-xl border border-amber-400/50 bg-amber-500/20 px-3 py-1.5 text-center text-[11px] font-semibold text-amber-100 hover:bg-amber-500/30"
            >
              Microphone Denied — Open App Settings
            </button>
          ) : onRequestVisualizerPermission ? (
            <button
              type="button"
              data-testid="visualizer-enable-btn"
              onClick={onRequestVisualizerPermission}
              className="flex min-h-[44px] items-center justify-center rounded-xl border border-cyan-400/45 bg-cyan-500/15 px-3 py-1.5 text-center text-[11px] font-semibold text-cyan-100 hover:bg-cyan-500/25"
            >
              {resolvedPermStatus === 'denied'
                ? 'Microphone Denied — Tap to Retry Visualizer'
                : 'Enable Live FFT Visualizer'}
            </button>
          ) : null}
        </div>
      )}

      {renderState.mode === 'decorative_fallback' && (
        <span
          data-testid="visualizer-decorative-label"
          title={renderState.message}
          className="pointer-events-none absolute inset-x-0 bottom-0.5 text-center font-mono text-[9px] text-amber-300"
        >
          Decorative animation (not audio-reactive)
        </span>
      )}

      {isPlaying &&
        renderState.mode === 'live_fft' &&
        noSignalNote && (
          <span
            data-testid="visualizer-honest-note"
            className="pointer-events-none absolute inset-x-0 bottom-0.5 text-center font-mono text-[9px] text-slate-400"
          >
            {noSignalNote}
          </span>
        )}
    </div>
  );
};

export const SpectrumVisualizer = memo(SpectrumVisualizerComponent);
