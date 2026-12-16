import React, { useEffect } from 'react';
import { FilePlus2, Mic, Sparkles, X } from 'lucide-react';
import { StudioTrack, TrackType } from '../../types/studio';
import {
  DrumMachineBoxIcon,
  GuitarNeckIcon,
  LooperDotsIcon,
  PianoKeysIcon,
  SamplerWaveIcon,
} from '../BandLabIcons';

interface NewTrackModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAddTrack: (
    type: TrackType,
    options?: {
      name?: string;
      patch?: Partial<StudioTrack>;
      rack?: 'drums' | 'synth' | 'vocal' | 'livefx';
    }
  ) => void;
  onImportTrack: () => void;
  onOpenLiveFx: () => void;
}

interface TrackChoice {
  id: string;
  title: string;
  subtitle: string;
  midiBadge?: boolean;
  circleBg: string;
  icon: React.ReactNode;
  onSelect: () => void;
}

export const NewTrackModal: React.FC<NewTrackModalProps> = ({
  isOpen,
  onClose,
  onAddTrack,
  onImportTrack,
  onOpenLiveFx,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const choices: TrackChoice[] = [
    {
      id: 'voice',
      title: 'Voice/Audio',
      subtitle: 'Record with AutoPitch + Fx',
      circleBg: '#F12C4C',
      icon: <Mic className="w-5 h-5 text-white" />,
      onSelect: () => {
        onAddTrack('mic', { rack: 'vocal' });
        onClose();
      },
    },
    {
      id: 'bass-synth',
      title: 'Bass & 808',
      subtitle: 'Find your signature low-end tone',
      midiBadge: true,
      circleBg: '#007BFF',
      icon: <GuitarNeckIcon className="w-5 h-5 text-white" />,
      onSelect: () => {
        onAddTrack('synth', {
          name: 'Bass & 808',
          patch: { synthPreset: '808-sub', color: '#007BFF' },
          rack: 'synth',
        });
        onClose();
      },
    },
    {
      id: 'looper',
      title: 'Looper',
      subtitle: 'Easily make complete grooves',
      circleBg: '#F59E0B',
      icon: <LooperDotsIcon className="w-5 h-5 text-white" />,
      onSelect: () => {
        onAddTrack('drums', {
          name: 'Groove Looper',
          patch: { drumKit: 'amapiano', color: '#F59E0B' },
          rack: 'drums',
        });
        onClose();
      },
    },
    {
      id: 'virtual-instruments',
      title: 'Virtual Instruments',
      subtitle: 'Record kits, keys and more',
      midiBadge: true,
      circleBg: '#00C853',
      icon: <PianoKeysIcon className="w-5 h-5 text-white" />,
      onSelect: () => {
        onAddTrack('synth', {
          name: 'Virtual Keys',
          patch: { synthPreset: 'rhodes', color: '#00C853' },
          rack: 'synth',
        });
        onClose();
      },
    },
    {
      id: 'sampler',
      title: 'Sampler / Audio',
      subtitle: 'Bring any sound into your mix',
      midiBadge: true,
      circleBg: '#9333EA',
      icon: <SamplerWaveIcon className="w-5 h-5 text-white" />,
      onSelect: () => {
        onClose();
        onImportTrack();
      },
    },
    {
      id: 'drum-machine',
      title: 'Drum Machine',
      subtitle: 'Make beats in seconds',
      midiBadge: true,
      circleBg: '#FF6D00',
      icon: <DrumMachineBoxIcon className="w-5 h-5 text-white" />,
      onSelect: () => {
        onAddTrack('drums', {
          name: 'Drum Machine',
          patch: { drumKit: 'afrobeats', color: '#FF6D00' },
          rack: 'drums',
        });
        onClose();
      },
    },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div
        onClick={onClose}
        className="absolute inset-0 bg-black/75 backdrop-blur-xs"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-track-dialog-title"
        className="relative w-full max-w-[430px] rounded-t-3xl sm:rounded-3xl bg-[#111319] border border-[#242834] shadow-2xl overflow-hidden animate-in fade-in duration-150"
      >
        {/* Top Sheet Handle + Header */}
        <div className="pt-2.5 pb-2 px-5 flex flex-col items-center relative">
          <div className="w-10 h-1 rounded-full bg-zinc-600/70 mb-3" aria-hidden="true" />
          <div className="w-full flex items-center justify-between">
            <h2
              id="new-track-dialog-title"
              className="font-display text-lg font-extrabold text-white tracking-tight"
            >
              New Track
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close New Track sheet"
              className="h-8 w-8 rounded-full bg-[#1B1E28] border border-[#2B3040] text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Vibrant Circular Colored Icon Rows */}
        <div className="px-3 pb-3 max-h-[65vh] overflow-y-auto space-y-0.5">
          {choices.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={item.onSelect}
              className="w-full px-2.5 py-2.5 rounded-2xl hover:bg-[#191C26] active:bg-[#1F2330] flex items-center gap-3.5 text-left transition-colors cursor-pointer group"
            >
              <span
                className="w-10 h-10 rounded-full shrink-0 flex items-center justify-center transition-transform duration-150 group-hover:scale-105"
                style={{
                  backgroundColor: item.circleBg,
                  boxShadow: `0 3px 14px ${item.circleBg}48`,
                }}
              >
                {item.icon}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-[14px] font-bold text-white leading-tight">
                    {item.title}
                  </span>
                  {item.midiBadge && (
                    <span className="px-1.5 py-0.5 rounded bg-[#232734] text-[9px] font-mono-tabular font-bold tracking-wider text-zinc-300 leading-none">
                      MIDI
                    </span>
                  )}
                </div>
                <div className="text-xs text-zinc-400 mt-0.5 truncate">
                  {item.subtitle}
                </div>
              </div>
            </button>
          ))}
        </div>

        {/* Bottom 2-Tile Action Bar (Import Track + Live FX & Sounds) */}
        <div className="p-3 pt-1 border-t border-[#1D202B] bg-[#0D0F14] grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => {
              onClose();
              onImportTrack();
            }}
            className="rounded-2xl bg-[#1B1E28] hover:bg-[#232735] border border-[#292D3C] px-3 py-3 text-center transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-center gap-1.5 text-xs font-bold text-white">
              <FilePlus2 className="w-4 h-4 text-zinc-200" />
              <span>Import Track</span>
            </div>
            <div className="text-[11px] text-zinc-400 mt-0.5">Audio (.mp3 / .wav)</div>
          </button>

          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenLiveFx();
            }}
            className="rounded-2xl bg-[#1B1E28] hover:bg-[#232735] border border-[#292D3C] px-3 py-3 text-center transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-center gap-1.5 text-xs font-bold text-white">
              <Sparkles className="w-4 h-4 text-[#F12C4C]" />
              <span>Sounds &amp; Live FX</span>
            </div>
            <div className="text-[11px] text-zinc-400 mt-0.5">Loops &amp; Auto-Grooves</div>
          </button>
        </div>
      </div>
    </div>
  );
};
