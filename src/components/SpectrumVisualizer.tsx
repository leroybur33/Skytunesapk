import React, { useEffect, useRef } from 'react';

interface SpectrumVisualizerProps {
  analyserRef: React.RefObject<AnalyserNode | null>;
  isPlaying: boolean;
  neonColorHex: string;
  pulseSpeed: number;
  lowPowerBackground: boolean;
}

export const SpectrumVisualizer: React.FC<SpectrumVisualizerProps> = ({
  analyserRef,
  isPlaying,
  neonColorHex,
  pulseSpeed,
  lowPowerBackground,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    const barCount = 32;
    const dataArray = new Uint8Array(64);
    let phase = 0;

    const drawFrame = () => {
      if (lowPowerBackground && document.hidden) {
        rafId = window.requestAnimationFrame(drawFrame);
        return;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
        canvas.width = width * dpr;
        canvas.height = height * dpr;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const analyser = analyserRef.current;
      let hasLiveFreq = false;
      if (analyser && isPlaying) {
        analyser.getByteFrequencyData(dataArray);
        for (let i = 0; i < barCount; i++) {
          if (dataArray[i] > 2) {
            hasLiveFreq = true;
            break;
          }
        }
      }

      const step = width / barCount;
      const barWidth = Math.max(2, step - 3);
      phase += 0.04 * Math.max(0.2, pulseSpeed || 0.5);

      for (let i = 0; i < barCount; i++) {
        let ratio = 0.08;
        if (hasLiveFreq) {
          ratio = Math.max(0.08, dataArray[i] / 255);
        } else if (isPlaying) {
          const wave = Math.sin(phase + i * 0.42) * 0.35 + Math.cos(phase * 0.7 - i * 0.25) * 0.25;
          ratio = Math.max(0.12, Math.min(0.92, 0.42 + wave));
        } else {
          const idle = Math.sin(phase * 0.4 + i * 0.3) * 0.05;
          ratio = Math.max(0.06, 0.1 + idle);
        }

        const barH = Math.max(3, ratio * (height - 4));
        const x = i * step + (step - barWidth) / 2;
        const y = height - barH;

        ctx.fillStyle = neonColorHex;
        ctx.globalAlpha = isPlaying ? 0.35 + ratio * 0.65 : 0.25;
        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barH, 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      if (isPlaying || pulseSpeed > 0) {
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    drawFrame();

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [analyserRef, isPlaying, lowPowerBackground, neonColorHex, pulseSpeed]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="spectrum-visualizer"
      aria-label="Audio frequency spectrum visualizer"
      className="h-10 w-full rounded-lg bg-slate-900 dark:bg-black/45"
    />
  );
};
