import React from 'react';
import { AudioLines, Disc, Mic, Music2, Waves } from 'lucide-react';
import { SixStemId } from '../audio/stemAnalyzer';
import { TrackType } from '../types/studio';

export const MetronomeIcon: React.FC<React.SVGProps<SVGSVGElement>> = ({ className = 'w-4 h-4', ...props }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.85}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
    {...props}
  >
    <path d="M5.5 20.5h13L15.2 4.5a1.5 1.5 0 0 0-1.47-1.2h-3.46a1.5 1.5 0 0 0-1.47 1.2L5.5 20.5Z" />
    <path d="M12 17V7" />
    <path d="M12 17l5.5-9.5" />
    <circle cx="15.8" cy="10.4" r="1.35" fill="currentColor" stroke="none" />
    <path d="M7.5 17h9" />
  </svg>
);

export const MultiTrackIcon: React.FC<React.SVGProps<SVGSVGElement>> = ({ className = 'w-4 h-4', ...props }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.85}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
    {...props}
  >
    <rect x="3" y="4" width="11" height="3.5" rx="1.4" />
    <rect x="7" y="10.25" width="14" height="3.5" rx="1.4" />
    <rect x="4" y="16.5" width="12" height="3.5" rx="1.4" />
    <path d="M17.5 5.75h3.5" />
    <path d="M3 12h1.5" />
    <path d="M19 18.25h2" />
  </svg>
);

export const DrumPadsGridIcon: React.FC<React.SVGProps<SVGSVGElement>> = ({ className = 'w-4 h-4', ...props }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.85}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
    {...props}
  >
    <rect x="3.5" y="3.5" width="4.5" height="4.5" rx="1.2" fill="currentColor" fillOpacity={0.28} />
    <rect x="9.75" y="3.5" width="4.5" height="4.5" rx="1.2" />
    <rect x="16" y="3.5" width="4.5" height="4.5" rx="1.2" />
    <rect x="3.5" y="9.75" width="4.5" height="4.5" rx="1.2" />
    <rect x="9.75" y="9.75" width="4.5" height="4.5" rx="1.2" fill="currentColor" fillOpacity={0.28} />
    <rect x="16" y="9.75" width="4.5" height="4.5" rx="1.2" />
    <rect x="3.5" y="16" width="4.5" height="4.5" rx="1.2" />
    <rect x="9.75" y="16" width="4.5" height="4.5" rx="1.2" />
    <rect x="16" y="16" width="4.5" height="4.5" rx="1.2" fill="currentColor" fillOpacity={0.28} />
  </svg>
);

export const DrumMachineBoxIcon: React.FC<React.SVGProps<SVGSVGElement>> = ({ className = 'w-4 h-4', ...props }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.85}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
    {...props}
  >
    <rect x="3.5" y="4" width="17" height="16" rx="2.8" />
    <path d="M7 8.5h10" />
    <circle cx="7.5" cy="12.75" r="1" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12.75" r="1" fill="currentColor" stroke="none" />
    <circle cx="16.5" cy="12.75" r="1" fill="currentColor" stroke="none" />
    <circle cx="7.5" cy="16.25" r="1" fill="currentColor" stroke="none" />
    <circle cx="12" cy="16.25" r="1" fill="currentColor" stroke="none" />
    <circle cx="16.5" cy="16.25" r="1" fill="currentColor" stroke="none" />
  </svg>
);

export const LooperDotsIcon: React.FC<React.SVGProps<SVGSVGElement>> = ({ className = 'w-4 h-4', ...props }) => (
  <svg
    viewBox="0 0 24 24"
    fill="currentColor"
    className={className}
    aria-hidden="true"
    {...props}
  >
    <circle cx="6.5" cy="6.5" r="1.9" />
    <circle cx="12" cy="6.5" r="1.9" />
    <circle cx="17.5" cy="6.5" r="1.9" />
    <circle cx="6.5" cy="12" r="1.9" />
    <circle cx="12" cy="12" r="1.9" />
    <circle cx="17.5" cy="12" r="1.9" />
    <circle cx="6.5" cy="17.5" r="1.9" />
    <circle cx="12" cy="17.5" r="1.9" />
    <circle cx="17.5" cy="17.5" r="1.9" />
  </svg>
);

export const GuitarNeckIcon: React.FC<React.SVGProps<SVGSVGElement>> = ({ className = 'w-4 h-4', ...props }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.85}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
    {...props}
  >
    <path d="M16.5 4.5l3 3-2.4 2.4-3-3 2.4-2.4Z" />
    <path d="M14.1 6.9L7.6 13.4a4.2 4.2 0 1 0 5.9 5.9l6.5-6.5" />
    <circle cx="9.6" cy="16.4" r="1.25" fill="currentColor" stroke="none" />
  </svg>
);

export const SamplerWaveIcon: React.FC<React.SVGProps<SVGSVGElement>> = ({ className = 'w-4 h-4', ...props }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2.1}
    strokeLinecap="round"
    className={className}
    aria-hidden="true"
    {...props}
  >
    <path d="M4.5 10v4" />
    <path d="M8 7.5v9" />
    <path d="M12 4.5v15" />
    <path d="M16 7.5v9" />
    <path d="M19.5 10v4" />
  </svg>
);

export const PianoKeysIcon: React.FC<React.SVGProps<SVGSVGElement>> = ({ className = 'w-4 h-4', ...props }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.85}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
    {...props}
  >
    <rect x="3" y="4" width="18" height="16" rx="2.5" />
    <path d="M9 4v16" />
    <path d="M15 4v16" />
    <rect x="7.3" y="4" width="3.4" height="9.2" rx="0.8" fill="currentColor" stroke="none" />
    <rect x="13.3" y="4" width="3.4" height="9.2" rx="0.8" fill="currentColor" stroke="none" />
  </svg>
);

export const StemLayersIcon: React.FC<React.SVGProps<SVGSVGElement>> = ({ className = 'w-4 h-4', ...props }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.85}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
    {...props}
  >
    <path d="M3.5 7.5c2.2-2.2 4.3-2.2 6.5 0s4.3 2.2 6.5 0 2.5-1.5 4 0" />
    <path d="M3.5 12c2.2-2.2 4.3-2.2 6.5 0s4.3 2.2 6.5 0 2.5-1.5 4 0" />
    <path d="M3.5 16.5c2.2-2.2 4.3-2.2 6.5 0s4.3 2.2 6.5 0 2.5-1.5 4 0" />
  </svg>
);

export const AutoPitchWaveIcon: React.FC<React.SVGProps<SVGSVGElement>> = ({ className = 'w-4 h-4', ...props }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.85}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
    {...props}
  >
    <path d="M3 16h4v-5h5v-4h5v8h4" />
    <circle cx="7" cy="16" r="1.4" fill="currentColor" stroke="none" />
    <circle cx="12" cy="11" r="1.4" fill="currentColor" stroke="none" />
    <circle cx="17" cy="7" r="1.4" fill="currentColor" stroke="none" />
  </svg>
);

const DEFAULT_BADGE_COLORS: Record<TrackType, string> = {
  mic: '#F12C4C',
  drums: '#FF6D00',
  synth: '#00C853',
  audio: '#9333EA',
};

export const StudioTrackBadge: React.FC<{
  type: TrackType;
  color: string;
  size?: 'sm' | 'md';
}> = ({ type, color, size = 'md' }) => {
  const boxClass = size === 'sm' ? 'w-6 h-6 rounded-full' : 'w-7 h-7 rounded-full';
  const iconClass = size === 'sm' ? 'w-3.5 h-3.5' : 'w-3.5 h-3.5';
  const fillBg = color || DEFAULT_BADGE_COLORS[type];

  const renderIcon = () => {
    switch (type) {
      case 'mic':
        return <Mic className={iconClass} />;
      case 'drums':
        return <DrumMachineBoxIcon className={iconClass} />;
      case 'synth':
        return <PianoKeysIcon className={iconClass} />;
      default:
        return <AudioLines className={iconClass} />;
    }
  };

  return (
    <span
      className={`${boxClass} shrink-0 inline-flex items-center justify-center text-white`}
      style={{
        backgroundColor: fillBg,
        boxShadow: `0 2px 10px ${fillBg}4D`,
      }}
      aria-hidden="true"
    >
      {renderIcon()}
    </span>
  );
};

export const StemChannelBadge: React.FC<{
  stemId: SixStemId;
  color: string;
}> = ({ stemId, color }) => {
  const renderIcon = () => {
    switch (stemId) {
      case 'vocals':
        return <Mic className="w-4 h-4" />;
      case 'bass':
        return <Waves className="w-4 h-4" />;
      case 'drums':
        return <DrumMachineBoxIcon className="w-4 h-4" />;
      case 'melody':
        return <PianoKeysIcon className="w-4 h-4" />;
      case 'percussion':
        return <Disc className="w-4 h-4" />;
      case 'backing':
      default:
        return <Music2 className="w-4 h-4" />;
    }
  };

  return (
    <span
      className="w-8 h-8 rounded-full shrink-0 inline-flex items-center justify-center text-white"
      style={{
        backgroundColor: color,
        boxShadow: `0 2px 12px ${color}45`,
      }}
      aria-hidden="true"
    >
      {renderIcon()}
    </span>
  );
};
