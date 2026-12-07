import React from 'react';
import { Mic, MicOff, Sliders, Volume2 } from 'lucide-react';
import { MUSICAL_KEYS, MUSICAL_SCALES } from '../../audio/musicTheory';
import { VOCAL_FX_CHAINS } from '../../audio/vocalFx';
import {
  AutoPitchStyle,
  MusicalKey,
  MusicalScale,
  StudioProject,
  StudioTrack,
} from '../../types/studio';
import { AutoPitchWaveIcon } from '../BandLabIcons';
import { ProUnlockedBadge } from '../ProUnlockedBadge';

interface VocalFxRackProps {
  project: StudioProject;
  track: StudioTrack | undefined;
  micActive: boolean;
  micMonitor: boolean;
  micLevel: number;
  detectedPitchLabel: string;
  micError: string | null;
  onEnableMic: () => void;
  onDisableMic: () => void;
  onToggleMonitor: () => void;
  onUpdateProject: (patch: Partial<StudioProject>) => void;
  onUpdateTrack: (trackId: string, patch: Partial<StudioTrack>) => void;
}

const AUTOPITCH_STYLES: { id: AutoPitchStyle; label: string }[] = [
  { id: 'classic', label: 'Classic' },
  { id: 'modern-rap', label: 'Modern Rap' },
  { id: 'duet', label: 'Duet' },
  { id: 'robot', label: 'Robot' },
];

export const VocalFxRack: React.FC<VocalFxRackProps> = ({
  project,
  track,
  micActive,
  micMonitor,
  micLevel,
  detectedPitchLabel,
  micError,
  onEnableMic,
  onDisableMic,
  onToggleMonitor,
  onUpdateProject,
  onUpdateTrack,
}) => {
  if (!track) {
    return (
      <div className="p-6 text-center text-sm text-slate-400">
        Select or add a Vocal / Mic track to configure AutoPitch Pro and Vocal FX Chains.
      </div>
    );
  }

  const ap = track.autoPitch;
  const updateAp = (patch: Partial<typeof ap>) => {
    onUpdateTrack(track.id, { autoPitch: { ...ap, ...patch } });
  };

  return (
    <div className="p-3 sm:p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 w-full max-w-full min-w-0">
      {/* Mic Input & Latency Sync */}
      <div className="lg:col-span-3 min-w-0 bg-[#080614]/85 border border-purple-400/20 rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 rounded-lg bg-[#FF2A7A]/15 border border-[#FF2A7A]/40 text-[#FF2A7A] inline-flex items-center justify-center shrink-0">
              <Mic className="w-3.5 h-3.5" />
            </span>
            <span className="text-xs font-display font-bold text-white">Live Mic Input</span>
          </div>
          <span className="font-mono-tabular text-[11px] text-[#00E5FF]">
            {detectedPitchLabel || '--'}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={micActive ? onDisableMic : onEnableMic}
            className={`flex-1 py-2 px-3 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-all duration-200 active:scale-95 cursor-pointer ${
              micActive
                ? 'artist-cta-gradient text-white shadow-[0_0_16px_rgba(255,42,122,0.45)]'
                : 'bg-purple-500/15 hover:bg-purple-500/25 border border-purple-400/30 text-white'
            }`}
          >
            {micActive ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
            <span>{micActive ? 'Mic Active' : 'Enable Mic'}</span>
          </button>

          <button
            type="button"
            onClick={onToggleMonitor}
            title="Live Headphone Monitor"
            className={`py-2 px-3 rounded-full border text-xs font-medium inline-flex items-center gap-1 transition-all duration-200 active:scale-95 cursor-pointer ${
              micMonitor
                ? 'bg-[#00E5FF]/15 border-[#00E5FF]/45 text-[#00E5FF] shadow-[0_0_14px_rgba(0,229,255,0.2)]'
                : 'bg-white/[0.04] border-white/10 text-slate-400 hover:text-white'
            }`}
          >
            <Volume2 className="w-3.5 h-3.5" />
            <span>Mon</span>
          </button>
        </div>

        {micError && <p className="text-[11px] text-[#FF2A7A]">{micError}</p>}

        {/* Input Level Meter */}
        <div className="space-y-1">
          <div className="flex justify-between text-[11px] text-slate-400">
            <span>Input Level</span>
            <span className="font-mono-tabular">{Math.round(micLevel * 100)}%</span>
          </div>
          <div className="h-2.5 w-full bg-white/[0.06] rounded-full overflow-hidden border border-purple-400/20">
            <div
              className={`h-full rounded-full transition-all duration-75 ${
                micLevel > 0.85 ? 'bg-[#FF2A7A] shadow-[0_0_10px_#FF2A7A]' : 'bg-gradient-to-r from-[#A855F7] to-[#00E5FF] shadow-[0_0_10px_#00E5FF]'
              }`}
              style={{ width: `${Math.min(100, Math.round(micLevel * 100))}%` }}
            />
          </div>
        </div>

        {/* Latency Sync */}
        <div className="space-y-1">
          <div className="flex justify-between text-[11px] text-slate-400">
            <span>Latency Sync Offset</span>
            <span className="font-mono-tabular text-slate-200">{project.micLatencyMs} ms</span>
          </div>
          <input
            type="range"
            min={0}
            max={180}
            step={5}
            value={project.micLatencyMs}
            onChange={(e) => onUpdateProject({ micLatencyMs: Number(e.target.value) })}
            className="studio-slider w-full"
          />
        </div>
      </div>

      {/* AutoPitch Pro Unlocked */}
      <div className="lg:col-span-5 min-w-0 bg-[#080614]/85 border border-purple-400/20 rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 rounded-lg bg-[#00E5FF]/15 border border-[#00E5FF]/40 text-[#00E5FF] inline-flex items-center justify-center shrink-0">
              <AutoPitchWaveIcon className="w-3.5 h-3.5" />
            </span>
            <span className="text-xs font-display font-bold text-white">AutoPitch</span>
            <ProUnlockedBadge />
          </div>
          <button
            type="button"
            onClick={() => updateAp({ enabled: !ap.enabled })}
            className={`px-3 py-1 rounded-full text-[11px] font-bold transition-all duration-200 active:scale-95 cursor-pointer ${
              ap.enabled
                ? 'bg-gradient-to-r from-[#00E5FF] to-[#38BDF8] text-[#06050D] shadow-[0_0_14px_rgba(0,229,255,0.35)]'
                : 'bg-white/10 text-slate-300 hover:text-white'
            }`}
          >
            {ap.enabled ? 'ACTIVE' : 'BYPASS'}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1 min-w-0">
            <label className="text-[11px] text-slate-400 flex items-center justify-between gap-2">
              <span>Scale Lock</span>
              <button
                type="button"
                onClick={() => updateAp({ lockToProjectKey: !ap.lockToProjectKey })}
                className="text-[10px] text-[#00E5FF] hover:underline cursor-pointer"
              >
                {ap.lockToProjectKey ? 'Synced to Project' : 'Custom Key'}
              </button>
            </label>
            <div className="flex gap-1.5 min-w-0">
              <select
                disabled={ap.lockToProjectKey}
                value={ap.lockToProjectKey ? project.musicalKey : ap.key}
                onChange={(e) => updateAp({ key: e.target.value as MusicalKey })}
                className="w-16 shrink-0 bg-[#120D26] border border-purple-400/25 rounded-xl px-2 py-1 text-xs text-white disabled:opacity-60"
              >
                {MUSICAL_KEYS.map((k) => (
                  <option key={k} value={k} className="bg-[#110D24]">
                    {k}
                  </option>
                ))}
              </select>
              <select
                disabled={ap.lockToProjectKey}
                value={ap.lockToProjectKey ? project.musicalScale : ap.scale}
                onChange={(e) => updateAp({ scale: e.target.value as MusicalScale })}
                className="flex-1 min-w-0 bg-[#120D26] border border-purple-400/25 rounded-xl px-2 py-1 text-xs text-white disabled:opacity-60"
              >
                {MUSICAL_SCALES.map((s) => (
                  <option key={s} value={s} className="bg-[#110D24]">
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1 min-w-0">
            <div className="flex justify-between text-[11px] text-slate-400">
              <span>Correction Speed</span>
              <span className="font-mono-tabular text-[#00E5FF]">{ap.speed}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={ap.speed}
              onChange={(e) => updateAp({ speed: Number(e.target.value) })}
              className="studio-slider w-full mt-2"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <span className="text-[11px] text-slate-400 block">Pro Pitch Style</span>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {AUTOPITCH_STYLES.map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => updateAp({ style: st.id })}
                className={`py-1.5 px-2.5 rounded-full border text-xs font-medium transition-all duration-200 active:scale-95 whitespace-nowrap cursor-pointer ${
                  ap.style === st.id
                    ? 'bg-[#00E5FF]/15 border-[#00E5FF] text-[#00E5FF] shadow-[0_0_12px_rgba(0,229,255,0.22)]'
                    : 'bg-white/[0.04] border-white/10 text-slate-300 hover:border-purple-400/35'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Pro Vocal FX Chains */}
      <div className="lg:col-span-4 min-w-0 bg-[#080614]/85 border border-purple-400/20 rounded-2xl p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 rounded-lg bg-[#A855F7]/20 border border-[#A855F7]/45 text-[#C084FC] inline-flex items-center justify-center shrink-0">
              <Sliders className="w-3.5 h-3.5" />
            </span>
            <span className="text-xs font-display font-bold text-white">Pro Vocal FX Chains</span>
          </div>
          <ProUnlockedBadge label="6 FX CHAINS" />
        </div>
        <div className="grid grid-cols-2 gap-2">
          {VOCAL_FX_CHAINS.map((fx) => {
            const active = track.vocalFx === fx.id;
            return (
              <button
                key={fx.id}
                type="button"
                onClick={() => onUpdateTrack(track.id, { vocalFx: fx.id })}
                title={fx.desc}
                className={`p-2.5 rounded-xl border text-left transition-all duration-200 active:scale-[0.98] cursor-pointer ${
                  active
                    ? 'bg-gradient-to-br from-[#A855F7]/25 to-[#FF2A7A]/20 border-[#D946EF] text-white shadow-[0_0_14px_rgba(217,70,239,0.28)]'
                    : 'bg-white/[0.03] border-white/10 text-slate-300 hover:border-purple-400/35'
                }`}
              >
                <div className="text-xs font-semibold truncate">{fx.label}</div>
                <div className="text-[10px] text-slate-400 truncate mt-0.5">{fx.desc}</div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
