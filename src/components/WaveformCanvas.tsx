import React, { useCallback, useEffect, useRef } from 'react';
import { getAudioBufferPeakGain } from '../audio/musicTheory';

export interface WaveformCanvasProps {
  peaks: number[];
  audioBuffer?: AudioBuffer | null;
  offsetSec?: number;
  durationSec?: number;
  color: string;
  gradientStops?: [string, string, string];
  fillOpacity?: number;
  baselineColor?: string;
  barWidth?: number;
  barGap?: number;
  className?: string;
}

function samplePeaksWindow(peaks: number[], t0: number, t1: number): number {
  const len = peaks.length;
  if (len === 0) return 0;
  if (len === 1) return Math.max(0, Math.min(1, peaks[0] || 0));

  const f0 = Math.max(0, Math.min(len - 1, t0 * (len - 1)));
  const f1 = Math.max(f0, Math.min(len - 1, t1 * (len - 1)));
  const i0 = Math.floor(f0);
  const i1 = Math.floor(f1);

  if (i1 > i0 + 1) {
    let maxV = 0;
    for (let i = i0; i <= i1; i++) {
      const v = peaks[i] || 0;
      if (v > maxV) maxV = v;
    }
    return Math.max(0, Math.min(1, maxV));
  }

  const mid = (f0 + f1) * 0.5;
  const lo = Math.floor(mid);
  const hi = Math.min(len - 1, lo + 1);
  const frac = mid - lo;
  const val = (peaks[lo] || 0) * (1 - frac) + (peaks[hi] || 0) * frac;
  return Math.max(0, Math.min(1, val));
}

function sampleAudioBufferWindow(
  ch0: Float32Array,
  ch1: Float32Array,
  clipStartSample: number,
  clipSpanSamples: number,
  totalSamples: number,
  gain: number,
  t0: number,
  t1: number
): number {
  const s0 = Math.max(0, Math.min(totalSamples - 1, Math.floor(clipStartSample + t0 * clipSpanSamples)));
  const s1 = Math.max(s0 + 1, Math.min(totalSamples, Math.ceil(clipStartSample + t1 * clipSpanSamples)));
  const span = s1 - s0;
  const stride = Math.max(1, Math.floor(span / 28));

  let max = 0;
  let sumSq = 0;
  let count = 0;
  for (let j = s0; j < s1; j += stride) {
    const v = Math.max(Math.abs(ch0[j]), Math.abs(ch1[j]));
    if (v > max) max = v;
    sumSq += v * v;
    count += 1;
  }

  const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
  const combined = max * 0.54 + Math.min(1, rms * 1.45) * 0.46;
  const normalized = Math.max(0, Math.min(1, combined * gain));
  return Math.pow(normalized, 1.28);
}

export const WaveformCanvas: React.FC<WaveformCanvasProps> = React.memo(
  ({
    peaks,
    audioBuffer,
    offsetSec = 0,
    durationSec = 0,
    color,
    gradientStops,
    fillOpacity = 0.9,
    baselineColor = 'rgba(255,255,255,0.18)',
    barWidth = 2,
    barGap = 1,
    className = 'w-full h-full',
  }) => {
    const wrapperRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const drawRafRef = useRef<number | null>(null);

    const draw = useCallback(() => {
      const wrapper = wrapperRef.current;
      const canvas = canvasRef.current;
      if (!wrapper || !canvas) return;

      const wrapperW = wrapper.clientWidth;
      const wrapperH = wrapper.clientHeight;
      if (wrapperW <= 2 || wrapperH <= 2) return;

      const scroller = wrapper.closest('[data-waveform-scroller="true"]');
      let visStart = 0;
      let visEnd = wrapperW;

      if (wrapperW > 1800 && scroller) {
        const wRect = wrapper.getBoundingClientRect();
        const sRect = scroller.getBoundingClientRect();
        const overscan = 160;
        visStart = Math.max(0, Math.floor(sRect.left - wRect.left - overscan));
        visEnd = Math.min(wrapperW, Math.ceil(sRect.right - wRect.left + overscan));
        if (visEnd <= visStart) return;
      } else if (wrapperW > 2400) {
        visEnd = 2400;
      }

      const drawW = Math.max(1, visEnd - visStart);
      const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2);
      const targetPxW = Math.max(1, Math.round(drawW * dpr));
      const targetPxH = Math.max(1, Math.round(wrapperH * dpr));

      canvas.style.left = `${visStart}px`;
      canvas.style.width = `${drawW}px`;
      if (canvas.width !== targetPxW) canvas.width = targetPxW;
      if (canvas.height !== targetPxH) canvas.height = targetPxH;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, drawW, wrapperH);

      const midY = wrapperH * 0.5;
      const maxHalfH = Math.max(2, midY - 1.5);

      // Center zero-crossing hairline
      ctx.fillStyle = baselineColor;
      ctx.fillRect(0, Math.round(midY) - 0.5, drawW, 1);

      if (gradientStops) {
        const grad = ctx.createLinearGradient(-visStart, 0, wrapperW - visStart, 0);
        grad.addColorStop(0, gradientStops[0]);
        grad.addColorStop(0.5, gradientStops[1]);
        grad.addColorStop(1, gradientStops[2]);
        ctx.fillStyle = grad;
      } else {
        ctx.fillStyle = color;
      }
      ctx.globalAlpha = fillOpacity;

      const pitch = Math.max(2, barWidth + barGap);
      const firstIdx = Math.max(0, Math.floor(visStart / pitch));
      const lastIdx = Math.ceil(visEnd / pitch);

      const hasLiveBuffer =
        Boolean(audioBuffer) &&
        (audioBuffer?.length || 0) > 0 &&
        (durationSec > 0 || (audioBuffer?.duration || 0) > 0);

      if (hasLiveBuffer && audioBuffer) {
        const ch0 = audioBuffer.getChannelData(0);
        const ch1 = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : ch0;
        const totalSamples = ch0.length;
        const sr = audioBuffer.sampleRate || 44100;
        const clipStartSample = Math.max(0, Math.min(totalSamples - 1, offsetSec * sr));
        const effectiveDur = durationSec > 0 ? durationSec : audioBuffer.duration;
        const clipSpanSamples = Math.max(
          1,
          Math.min(totalSamples - clipStartSample, effectiveDur * sr)
        );
        const gain = getAudioBufferPeakGain(audioBuffer);

        for (let idx = firstIdx; idx <= lastIdx; idx++) {
          const globalX = idx * pitch;
          if (globalX >= wrapperW) break;
          const localX = globalX - visStart;
          const t0 = globalX / wrapperW;
          const t1 = Math.min(1, (globalX + pitch) / wrapperW);
          const amp = sampleAudioBufferWindow(
            ch0,
            ch1,
            clipStartSample,
            clipSpanSamples,
            totalSamples,
            gain,
            t0,
            t1
          );
          const halfH = Math.max(1.1, Math.min(maxHalfH, amp * maxHalfH));
          ctx.fillRect(localX, midY - halfH, barWidth, halfH * 2);
        }
      } else if (peaks && peaks.length > 0) {
        for (let idx = firstIdx; idx <= lastIdx; idx++) {
          const globalX = idx * pitch;
          if (globalX >= wrapperW) break;
          const localX = globalX - visStart;
          const t0 = globalX / wrapperW;
          const t1 = Math.min(1, (globalX + pitch) / wrapperW);
          const amp = samplePeaksWindow(peaks, t0, t1);
          const halfH = Math.max(1.1, Math.min(maxHalfH, Math.pow(amp, 1.15) * maxHalfH));
          ctx.fillRect(localX, midY - halfH, barWidth, halfH * 2);
        }
      }

      ctx.globalAlpha = 1;
    }, [
      audioBuffer,
      barGap,
      barWidth,
      baselineColor,
      color,
      durationSec,
      fillOpacity,
      gradientStops,
      offsetSec,
      peaks,
    ]);

    useEffect(() => {
      draw();
    }, [draw]);

    useEffect(() => {
      const wrapper = wrapperRef.current;
      if (!wrapper) return;

      const scheduleDraw = () => {
        if (drawRafRef.current !== null) return;
        drawRafRef.current = requestAnimationFrame(() => {
          drawRafRef.current = null;
          draw();
        });
      };

      const ro =
        typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleDraw) : null;
      ro?.observe(wrapper);

      const scroller = wrapper.closest('[data-waveform-scroller="true"]');
      scroller?.addEventListener('scroll', scheduleDraw, { passive: true });
      window.addEventListener('resize', scheduleDraw, { passive: true });

      return () => {
        if (drawRafRef.current !== null) {
          cancelAnimationFrame(drawRafRef.current);
          drawRafRef.current = null;
        }
        ro?.disconnect();
        scroller?.removeEventListener('scroll', scheduleDraw);
        window.removeEventListener('resize', scheduleDraw);
      };
    }, [draw]);

    return (
      <div
        ref={wrapperRef}
        aria-hidden="true"
        className={`relative overflow-hidden pointer-events-none select-none ${className}`}
      >
        <canvas ref={canvasRef} className="absolute top-0 bottom-0 pointer-events-none" />
      </div>
    );
  }
);

WaveformCanvas.displayName = 'WaveformCanvas';
