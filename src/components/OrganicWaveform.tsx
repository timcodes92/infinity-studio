import React, { useId, useMemo } from 'react';

export interface OrganicWaveformProps {
  peaks: number[];
  color: string;
  gradientStops?: [string, string, string];
  fillOpacity?: number;
  strokeOpacity?: number;
  strokeWidth?: number;
  baselineColor?: string;
  targetPoints?: number;
  className?: string;
}

function resamplePeaks(peaks: number[], targetPoints: number): number[] {
  if (!peaks || peaks.length === 0) return [];
  const len = peaks.length;

  let samples: number[];
  if (len >= targetPoints * 0.85 && len <= targetPoints * 1.35) {
    samples = peaks.map((p) => Math.max(0, Math.min(1, p || 0)));
  } else if (len > targetPoints) {
    samples = [];
    const step = len / targetPoints;
    for (let i = 0; i < targetPoints; i++) {
      const s = Math.floor(i * step);
      const e = Math.min(len, Math.max(s + 1, Math.floor((i + 1) * step)));
      let localMax = 0;
      for (let j = s; j < e; j++) {
        const v = peaks[j] || 0;
        if (v > localMax) localMax = v;
      }
      samples.push(Math.max(0, Math.min(1, localMax)));
    }
  } else if (len === 1) {
    const base = Math.max(0.1, Math.min(1, peaks[0] || 0));
    samples = Array.from({ length: targetPoints }, (_, i) => {
      const micro = 0.25 + 0.75 * Math.abs(Math.sin(i * 0.83) * Math.cos(i * 0.37));
      return base * micro;
    });
  } else {
    samples = [];
    for (let i = 0; i < targetPoints; i++) {
      const pos = (i / (targetPoints - 1)) * (len - 1);
      const lo = Math.floor(pos);
      const hi = Math.min(len - 1, lo + 1);
      const frac = pos - lo;
      const interp = (peaks[lo] || 0) * (1 - frac) + (peaks[hi] || 0) * frac;
      // Add crisp transient articulation when upsampling sparse envelopes
      const densityRatio = targetPoints / Math.max(1, len);
      const articulation =
        densityRatio > 1.35
          ? 0.32 + 0.68 * Math.abs(Math.sin(i * 1.618 + lo * 0.41) * Math.cos(i * 0.67))
          : 1;
      samples.push(Math.max(0, Math.min(1, interp * articulation)));
    }
  }

  // Expand visual peak-to-valley contrast so sound rising & dropping is clearly visible
  let minVal = 1;
  let maxVal = 0;
  for (const v of samples) {
    if (v < minVal) minVal = v;
    if (v > maxVal) maxVal = v;
  }

  if (maxVal <= 0.005) return samples;

  const floor = minVal * 0.62;
  const span = Math.max(0.16, maxVal - floor);
  return samples.map((v) => {
    const contrast = Math.max(0, Math.min(1, (v - floor) / span));
    const blended = v * 0.38 + Math.pow(contrast, 1.35) * 0.62;
    return Math.max(0, Math.min(1, blended));
  });
}

function buildSpikeBarsPath(samples: number[]): string {
  const count = samples.length;
  if (count < 2) return '';

  const slotW = 1000 / count;
  const barW = Math.max(1.05, Math.min(5.2, slotW * 0.66));
  const barWStr = barW.toFixed(2);
  const parts: string[] = [];

  for (let i = 0; i < count; i++) {
    const amp = samples[i];
    const halfH = Math.max(1.5, Math.min(47, Math.pow(amp, 1.15) * 46.5));
    const x = (i * slotW + (slotW - barW) * 0.5).toFixed(2);
    const yTop = (50 - halfH).toFixed(2);
    const h = (halfH * 2).toFixed(2);
    parts.push(`M${x} ${yTop}h${barWStr}v${h}h-${barWStr}Z`);
  }

  return parts.join('');
}

export const OrganicWaveform: React.FC<OrganicWaveformProps> = React.memo(
  ({
    peaks,
    color,
    gradientStops,
    fillOpacity = 0.9,
    baselineColor = 'rgba(255,255,255,0.24)',
    targetPoints = 240,
    className = 'w-full h-full',
  }) => {
    const uid = useId().replace(/:/g, '');
    const gradId = `wf-${uid}`;
    const cappedTarget = Math.min(520, Math.max(72, Math.round(targetPoints)));
    const barsPathD = useMemo(() => {
      const resampled = resamplePeaks(peaks, cappedTarget);
      return buildSpikeBarsPath(resampled);
    }, [peaks, cappedTarget]);
    const paint = gradientStops ? `url(#${gradId})` : color;

    return (
      <svg
        viewBox="0 0 1000 100"
        preserveAspectRatio="none"
        shapeRendering="crispEdges"
        aria-hidden="true"
        className={`block pointer-events-none select-none overflow-visible ${className}`}
      >
        {gradientStops && (
          <defs>
            <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor={gradientStops[0]} />
              <stop offset="50%" stopColor={gradientStops[1]} />
              <stop offset="100%" stopColor={gradientStops[2]} />
            </linearGradient>
          </defs>
        )}
        {/* Crisp center zero-crossing line */}
        <line
          x1="0"
          y1="50"
          x2="1000"
          y2="50"
          stroke={baselineColor}
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
        />
        {barsPathD && <path d={barsPathD} fill={paint} fillOpacity={fillOpacity} />}
      </svg>
    );
  }
);

OrganicWaveform.displayName = 'OrganicWaveform';
