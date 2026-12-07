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

function buildOrganicPath(peaks: number[], targetPoints: number): string {
  if (!peaks || peaks.length === 0) return '';

  let samples: number[];
  const len = peaks.length;

  if (len >= 220 && len <= 420) {
    samples = peaks;
  } else if (len > 420) {
    samples = [];
    const step = len / targetPoints;
    for (let i = 0; i < targetPoints; i++) {
      const idx = Math.min(len - 1, Math.floor(i * step));
      samples.push(Math.max(0, Math.min(1, peaks[idx] || 0)));
    }
  } else if (len === 1) {
    const base = Math.max(0.08, Math.min(1, peaks[0] || 0));
    samples = Array.from({ length: targetPoints }, (_, i) => {
      const micro = 0.45 + 0.55 * Math.abs(Math.sin(i * 0.73) * Math.cos(i * 0.29));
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
      // Add subtle deterministic transient articulation for sparse/MIDI peak envelopes
      const articulation =
        0.58 + 0.42 * Math.abs(Math.sin(i * 1.414 + lo * 0.37) * Math.cos(i * 0.53));
      samples.push(Math.max(0, Math.min(1, interp * articulation)));
    }
  }

  const count = samples.length;
  if (count < 2) return '';

  const upper: string[] = ['M 0 50'];
  const lower: string[] = [];

  for (let i = 0; i < count; i++) {
    const x = ((i / (count - 1)) * 1000).toFixed(1);
    const amp = Math.max(0, Math.min(1, samples[i] || 0));
    // Crisp dynamic scaling around y=50 center baseline
    const halfH = Math.max(1.1, Math.min(46.5, Math.pow(amp, 1.08) * 45.5));
    const yTop = (50 - halfH).toFixed(1);
    const yBot = (50 + halfH).toFixed(1);
    upper.push(`L ${x} ${yTop}`);
    lower.push(`L ${x} ${yBot}`);
  }

  lower.reverse();
  return `${upper.join(' ')} L 1000 50 ${lower.join(' ')} Z`;
}

export const OrganicWaveform: React.FC<OrganicWaveformProps> = React.memo(
  ({
    peaks,
    color,
    gradientStops,
    fillOpacity = 0.85,
    strokeOpacity = 0.95,
    strokeWidth = 0.9,
    baselineColor = 'rgba(255,255,255,0.28)',
    targetPoints = 180,
    className = 'w-full h-full',
  }) => {
    const uid = useId().replace(/:/g, '');
    const gradId = `wf-${uid}`;
    const cappedTarget = Math.min(200, Math.max(48, targetPoints));
    const pathD = useMemo(() => buildOrganicPath(peaks, cappedTarget), [peaks, cappedTarget]);
    const paint = gradientStops ? `url(#${gradId})` : color;

    return (
      <svg
        viewBox="0 0 1000 100"
        preserveAspectRatio="none"
        shapeRendering="optimizeSpeed"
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
        {/* Crisp thin luminous center baseline */}
        <line
          x1="0"
          y1="50"
          x2="1000"
          y2="50"
          stroke={baselineColor}
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
        />
        {pathD && (
          <path
            d={pathD}
            fill={paint}
            fillOpacity={fillOpacity}
            stroke={paint}
            strokeWidth={strokeWidth}
            strokeOpacity={strokeOpacity}
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
    );
  }
);

OrganicWaveform.displayName = 'OrganicWaveform';
