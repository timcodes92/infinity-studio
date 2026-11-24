import React from 'react';
import { Layers, RotateCcw, Sparkles } from 'lucide-react';
import {
  createEmptyDrumPattern,
  DRUM_KITS,
  DRUM_ROWS,
  getGenreGroovePattern,
  triggerDrumHit,
} from '../../audio/synthAndDrums';
import { audioHub } from '../../audio/audioContext';
import { DrumKitId, DrumRowId, StudioTrack } from '../../types/studio';
import { ProUnlockedBadge } from '../ProUnlockedBadge';

interface DrumMachineRackProps {
  track: StudioTrack | undefined;
  activeStep: number;
  isPlaying: boolean;
  onUpdateTrack: (trackId: string, patch: Partial<StudioTrack>) => void;
  onCommitDrumClip: (trackId: string, bars: number) => void;
}

export const DrumMachineRack: React.FC<DrumMachineRackProps> = ({
  track,
  activeStep,
  isPlaying,
  onUpdateTrack,
  onCommitDrumClip,
}) => {
  if (!track) {
    return (
      <div className="p-6 text-center text-sm text-slate-400">
        Select or add a Beat Maker track to program 16-step drum grooves.
      </div>
    );
  }

  const toggleCell = (row: DrumRowId, step: number) => {
    const nextPattern = {
      ...track.drumPattern,
      [row]: track.drumPattern[row].map((val, idx) => (idx === step ? !val : val)),
    };
    onUpdateTrack(track.id, { drumPattern: nextPattern });

    if (!track.drumPattern[row][step]) {
      const ctx = audioHub.getContext();
      if (ctx.state === 'running') {
        triggerDrumHit(ctx, audioHub.getMasterInput(), row, track.drumKit, ctx.currentTime + 0.004, 0.85);
      } else {
        void audioHub.resumeContext().then((resumed) => {
          triggerDrumHit(resumed, audioHub.getMasterInput(), row, track.drumKit, resumed.currentTime + 0.005, 0.85);
        });
      }
    }
  };

  const handleKitChange = (kit: DrumKitId) => {
    onUpdateTrack(track.id, { drumKit: kit });
  };

  const handleLoadGroove = () => {
    onUpdateTrack(track.id, { drumPattern: getGenreGroovePattern(track.drumKit) });
  };

  const handleClear = () => {
    onUpdateTrack(track.id, { drumPattern: createEmptyDrumPattern() });
  };

  return (
    <div className="p-3 sm:p-4 space-y-3 w-full max-w-full min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
        <div className="flex items-center gap-2 sm:gap-3 flex-wrap min-w-0">
          <h3 className="font-display text-sm font-bold text-white">16-Step Beat Maker</h3>
          <ProUnlockedBadge label="PRO KITS UNLOCKED" />
          <select
            value={track.drumKit}
            onChange={(e) => handleKitChange(e.target.value as DrumKitId)}
            aria-label="Drum Kit Genre"
            className="bg-[#0B0D11] border border-white/15 rounded px-2.5 py-1 text-xs font-medium text-white focus:outline-none focus:border-[#00E5FF] cursor-pointer max-w-full"
          >
            {DRUM_KITS.map((kit) => (
              <option key={kit.id} value={kit.id} className="bg-[#151820]">
                {kit.label} · {kit.region}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-2 bg-[#0B0D11] border border-white/10 rounded px-2.5 py-1">
            <span className="text-[11px] text-slate-400">Swing</span>
            <input
              type="range"
              min={0}
              max={0.35}
              step={0.01}
              value={track.drumSwing}
              onChange={(e) => onUpdateTrack(track.id, { drumSwing: Number(e.target.value) })}
              className="studio-slider w-20"
            />
            <span className="font-mono-tabular text-[11px] text-slate-300 w-8 text-right">
              {Math.round(track.drumSwing * 100)}%
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={handleLoadGroove}
            className="px-2.5 py-1.5 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#00E5FF]" />
            <span>Load Genre Groove</span>
          </button>
          <button
            type="button"
            onClick={handleClear}
            className="px-2.5 py-1.5 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-slate-300 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Clear</span>
          </button>
          <button
            type="button"
            onClick={() => onCommitDrumClip(track.id, 4)}
            className="px-3 py-1.5 rounded bg-[#00E5FF] hover:bg-[#33EBFF] text-[#0B0D11] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Add 4-Bar Pattern to Timeline</span>
          </button>
        </div>
      </div>

      <div className="w-full max-w-full overflow-x-auto pb-1">
        <div className="min-w-[660px] space-y-1.5">
          {/* Step Numbers Header */}
          <div className="grid grid-cols-[100px_repeat(16,minmax(0,1fr))] gap-1 items-center">
            <div className="text-[10px] font-mono-tabular text-slate-500 uppercase pl-1">Voice</div>
            {Array.from({ length: 16 }, (_, s) => {
              const isCurrent = isPlaying && activeStep === s;
              const isQuarter = s % 4 === 0;
              return (
                <div
                  key={s}
                  className={`text-center font-mono-tabular text-[10px] py-0.5 rounded-xs ${
                    isCurrent
                      ? 'bg-[#00E5FF] text-[#0B0D11] font-bold'
                      : isQuarter
                        ? 'text-slate-300 font-semibold'
                        : 'text-slate-500'
                  }`}
                >
                  {s + 1}
                </div>
              );
            })}
          </div>

          {/* Drum Rows */}
          {DRUM_ROWS.map((row) => {
            const steps = track.drumPattern[row.id] || Array(16).fill(false);
            return (
              <div
                key={row.id}
                className="grid grid-cols-[100px_repeat(16,minmax(0,1fr))] gap-1 items-center"
              >
                <button
                  type="button"
                  onClick={() => {
                    const ctx = audioHub.getContext();
                    if (ctx.state === 'running') {
                      triggerDrumHit(
                        ctx,
                        audioHub.getMasterInput(),
                        row.id,
                        track.drumKit,
                        ctx.currentTime + 0.004,
                        0.9
                      );
                    } else {
                      void audioHub.resumeContext().then((resumed) => {
                        triggerDrumHit(
                          resumed,
                          audioHub.getMasterInput(),
                          row.id,
                          track.drumKit,
                          resumed.currentTime + 0.005,
                          0.9
                        );
                      });
                    }
                  }}
                  className="text-left px-2 py-1.5 rounded bg-[#0B0D11] border border-white/10 hover:border-[#00E5FF]/50 text-xs font-medium text-slate-200 flex items-center justify-between cursor-pointer"
                >
                  <span className="truncate">{row.label}</span>
                  <span className="font-mono-tabular text-[10px] text-slate-500">{row.short}</span>
                </button>
                {steps.map((active, idx) => {
                  const isCurrent = isPlaying && activeStep === idx;
                  const beatGroup = Math.floor(idx / 4) % 2 === 0;
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => toggleCell(row.id, idx)}
                      aria-label={`${row.label} step ${idx + 1}`}
                      className={`h-8 rounded-sm border transition-all cursor-pointer ${
                        active
                          ? row.id === 'kick' || row.id === '808'
                            ? 'bg-[#E12B38] border-[#FF5A65] shadow-[0_0_8px_rgba(225,43,56,0.35)]'
                            : 'bg-[#00E5FF] border-[#7AF2FF] shadow-[0_0_8px_rgba(0,229,255,0.3)]'
                          : beatGroup
                            ? 'bg-[#1D2230] border-white/[0.06] hover:border-white/20'
                            : 'bg-[#12151D] border-white/[0.05] hover:border-white/20'
                      } ${isCurrent ? 'ring-2 ring-white/80' : ''}`}
                    />
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
