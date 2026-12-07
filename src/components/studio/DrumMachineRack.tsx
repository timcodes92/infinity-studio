import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Layers, RotateCcw, Sparkles } from 'lucide-react';
import {
  createEmptyDrumPattern,
  DRUM_KITS,
  DRUM_ROWS,
  getGenreGroovePattern,
  triggerDrumHit,
} from '../../audio/synthAndDrums';
import { audioHub } from '../../audio/audioContext';
import { DrumKitId, DrumRowId, StudioTrack } from '../../types/studio';
import { DrumPadsGridIcon } from '../BandLabIcons';
import { ProUnlockedBadge } from '../ProUnlockedBadge';

interface DrumMachineRackProps {
  track: StudioTrack | undefined;
  activeStep: number;
  isPlaying: boolean;
  onUpdateTrack: (trackId: string, patch: Partial<StudioTrack>) => void;
  onCommitDrumClip: (trackId: string, bars: number) => void;
}

interface DrumStepRowProps {
  row: { id: DrumRowId; label: string; short: string };
  steps: boolean[];
  muted: boolean;
  volume: number;
  drumKit: DrumKitId;
  activeStep: number;
  isPlaying: boolean;
  onAudition: (rowId: DrumRowId, vol: number) => void;
  onToggleCell: (rowId: DrumRowId, step: number, vol: number) => void;
  onToggleMute: (rowId: DrumRowId) => void;
  onChangeVolume: (rowId: DrumRowId, vol: number) => void;
}

const DrumStepRow: React.FC<DrumStepRowProps> = React.memo(
  ({
    row,
    steps,
    muted,
    volume,
    activeStep,
    isPlaying,
    onAudition,
    onToggleCell,
    onToggleMute,
    onChangeVolume,
  }) => {
    const isLowVoice = row.id === 'kick' || row.id === '808' || row.id === 'logdrum';

    return (
      <div
        className={`grid grid-cols-[205px_repeat(16,minmax(0,1fr))] gap-1 items-center transition-opacity ${
          muted ? 'opacity-50' : ''
        }`}
      >
        {/* Voice Trigger + Per-Row Mute & Volume */}
        <div className="bg-[#080614]/85 border border-purple-400/20 rounded-xl px-2 py-1 flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={() => onAudition(row.id, volume)}
            title={`Audition ${row.label}`}
            className="text-left flex-1 min-w-0 hover:text-[#00E5FF] text-[11px] font-medium text-slate-200 flex items-center justify-between gap-1 cursor-pointer truncate transition-colors"
          >
            <span className="truncate">{row.label}</span>
            <span className="font-mono-tabular text-[9px] text-slate-500 shrink-0">{row.short}</span>
          </button>

          <button
            type="button"
            onClick={() => onToggleMute(row.id)}
            title={muted ? `Unmute ${row.label}` : `Mute ${row.label}`}
            aria-label={`${muted ? 'Unmute' : 'Mute'} ${row.label}`}
            className={`w-5 h-5 rounded-full text-[10px] font-bold shrink-0 cursor-pointer transition-all duration-200 active:scale-90 ${
              muted
                ? 'bg-amber-400 text-[#06050D] shadow-[0_0_10px_rgba(251,191,36,0.4)]'
                : 'bg-white/[0.05] border border-white/10 text-slate-400 hover:text-white'
            }`}
          >
            M
          </button>

          <input
            type="range"
            min={0}
            max={1.2}
            step={0.02}
            value={volume}
            onChange={(e) => onChangeVolume(row.id, Number(e.target.value))}
            title={`${row.label} Volume: ${Math.round(volume * 100)}%`}
            aria-label={`${row.label} Volume`}
            className="studio-slider w-12 shrink-0"
          />
        </div>

        {/* 16 Step Pads */}
        {steps.map((active, idx) => {
          const isCurrent = isPlaying && activeStep === idx;
          const beatGroup = Math.floor(idx / 4) % 2 === 0;
          return (
            <button
              key={idx}
              type="button"
              onClick={() => onToggleCell(row.id, idx, volume)}
              aria-label={`${row.label} step ${idx + 1}`}
              className={`h-8 rounded-lg border transition-all duration-200 active:scale-95 cursor-pointer ${
                active
                  ? isLowVoice
                    ? 'bg-gradient-to-b from-[#FF4D94] to-[#D946EF] border-[#F472B6] shadow-[0_0_14px_rgba(255,42,122,0.45)]'
                    : 'bg-gradient-to-b from-[#33ECFF] to-[#00C4E0] border-[#8CF5FF] shadow-[0_0_14px_rgba(0,229,255,0.4)]'
                  : beatGroup
                    ? 'bg-purple-500/[0.08] border-purple-400/20 hover:border-purple-300/35 hover:bg-purple-500/[0.14]'
                    : 'bg-white/[0.03] border-white/[0.08] hover:border-purple-300/30 hover:bg-purple-500/[0.08]'
              } ${isCurrent ? 'ring-2 ring-white shadow-[0_0_14px_rgba(255,255,255,0.65)]' : ''}`}
            />
          );
        })}
      </div>
    );
  }
);

DrumStepRow.displayName = 'DrumStepRow';

export const DrumMachineRack: React.FC<DrumMachineRackProps> = React.memo(
  ({ track, activeStep, isPlaying, onUpdateTrack, onCommitDrumClip }) => {
    const [sentFeedback, setSentFeedback] = useState(false);
    const sentTimerRef = useRef<number | null>(null);
    const trackRef = useRef(track);
    trackRef.current = track;

    useEffect(() => {
      return () => {
        if (sentTimerRef.current) window.clearTimeout(sentTimerRef.current);
      };
    }, []);

    const auditionVoice = useCallback((rowId: DrumRowId, vol: number) => {
      const tr = trackRef.current;
      if (!tr) return;
      const vel = Math.max(0.1, Math.min(1.2, vol)) * 0.92;
      const ctx = audioHub.getContext();
      if (ctx.state === 'running') {
        triggerDrumHit(ctx, audioHub.getMasterInput(), rowId, tr.drumKit, ctx.currentTime + 0.004, vel);
      } else {
        void audioHub.resumeContext().then((resumed) => {
          triggerDrumHit(
            resumed,
            audioHub.getMasterInput(),
            rowId,
            tr.drumKit,
            resumed.currentTime + 0.005,
            vel
          );
        });
      }
    }, []);

    const toggleCell = useCallback(
      (row: DrumRowId, step: number, vol: number) => {
        const tr = trackRef.current;
        if (!tr) return;
        const currentSteps = tr.drumPattern[row] || Array(16).fill(false);
        const nextPattern = {
          ...tr.drumPattern,
          [row]: currentSteps.map((val, idx) => (idx === step ? !val : val)),
        };
        onUpdateTrack(tr.id, { drumPattern: nextPattern });

        if (!currentSteps[step]) {
          auditionVoice(row, vol);
        }
      },
      [auditionVoice, onUpdateTrack]
    );

    const handleToggleMute = useCallback(
      (rowId: DrumRowId) => {
        const tr = trackRef.current;
        if (!tr) return;
        const prevMuted = tr.drumRowMuted || {};
        onUpdateTrack(tr.id, {
          drumRowMuted: {
            ...prevMuted,
            [rowId]: !prevMuted[rowId],
          },
        });
      },
      [onUpdateTrack]
    );

    const handleChangeRowVolume = useCallback(
      (rowId: DrumRowId, vol: number) => {
        const tr = trackRef.current;
        if (!tr) return;
        onUpdateTrack(tr.id, {
          drumRowVolumes: {
            ...(tr.drumRowVolumes || {}),
            [rowId]: vol,
          },
        });
      },
      [onUpdateTrack]
    );

    if (!track) {
      return (
        <div className="p-6 text-center text-sm text-slate-400">
          Select or add a Beat Maker track to program 16-step drum grooves.
        </div>
      );
    }

    const handleKitChange = (kit: DrumKitId) => {
      onUpdateTrack(track.id, { drumKit: kit });
    };

    const handleLoadGroove = () => {
      onUpdateTrack(track.id, { drumPattern: getGenreGroovePattern(track.drumKit) });
    };

    const handleClear = () => {
      onUpdateTrack(track.id, { drumPattern: createEmptyDrumPattern() });
    };

    const handleSendToTimeline = () => {
      onCommitDrumClip(track.id, 4);
      setSentFeedback(true);
      if (sentTimerRef.current) window.clearTimeout(sentTimerRef.current);
      sentTimerRef.current = window.setTimeout(() => setSentFeedback(false), 1600);
    };

    return (
      <div className="p-3 sm:p-4 space-y-3 w-full max-w-full min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
          <div className="flex items-center gap-2 sm:gap-3 flex-wrap min-w-0">
            <div className="flex items-center gap-2">
              <span className="w-7 h-7 rounded-lg bg-[#00E5FF]/15 border border-[#00E5FF]/40 text-[#00E5FF] inline-flex items-center justify-center shrink-0">
                <DrumPadsGridIcon className="w-4 h-4" />
              </span>
              <h3 className="font-display text-sm font-bold text-white">16-Step Beat Maker</h3>
            </div>
            <ProUnlockedBadge label="PRO KITS UNLOCKED" />
            <select
              value={track.drumKit}
              onChange={(e) => handleKitChange(e.target.value as DrumKitId)}
              aria-label="Drum Kit Genre"
              className="bg-[#080614]/85 border border-purple-400/25 rounded-full px-3.5 py-1 text-xs font-medium text-white focus:outline-none focus:border-[#00E5FF] cursor-pointer max-w-full"
            >
              {DRUM_KITS.map((kit) => (
                <option key={kit.id} value={kit.id} className="bg-[#110D24]">
                  {kit.label} · {kit.region}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-2 bg-[#080614]/85 border border-purple-400/20 rounded-full px-3 py-1">
              <span className="text-[11px] text-slate-400">Swing</span>
              <input
                type="range"
                min={0}
                max={0.35}
                step={0.01}
                value={track.drumSwing}
                onChange={(e) => onUpdateTrack(track.id, { drumSwing: Number(e.target.value) })}
                aria-label="Drum Swing"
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
              className="px-3 py-1.5 rounded-full bg-purple-500/10 hover:bg-purple-500/20 border border-purple-400/25 text-xs font-medium text-slate-100 inline-flex items-center gap-1.5 transition-all duration-200 active:scale-95 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#00E5FF]" />
              <span>Load Genre Groove</span>
            </button>
            <button
              type="button"
              onClick={handleClear}
              className="px-3 py-1.5 rounded-full bg-white/[0.04] hover:bg-white/[0.09] border border-white/10 text-xs font-medium text-slate-300 inline-flex items-center gap-1.5 transition-all duration-200 active:scale-95 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
            <button
              type="button"
              onClick={handleSendToTimeline}
              className={`px-4 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition-all duration-200 active:scale-95 cursor-pointer ${
                sentFeedback
                  ? 'bg-gradient-to-r from-emerald-400 to-teal-300 text-[#06050D] shadow-[0_0_16px_rgba(52,211,153,0.4)]'
                  : 'artist-cta-gradient hover:brightness-110 text-white shadow-[0_0_18px_rgba(217,70,239,0.35)]'
              }`}
            >
              {sentFeedback ? <Check className="w-3.5 h-3.5" /> : <Layers className="w-3.5 h-3.5" />}
              <span>{sentFeedback ? 'Sent to Timeline!' : 'Send Beat to Timeline'}</span>
            </button>
          </div>
        </div>

        <div className="w-full max-w-full overflow-x-auto overflow-y-hidden [touch-action:pan-x_pan-y] pb-1">
          <div className="min-w-[760px] space-y-1.5">
            {/* Step Numbers Header */}
            <div className="grid grid-cols-[205px_repeat(16,minmax(0,1fr))] gap-1 items-center">
              <div className="flex items-center justify-between text-[10px] font-mono-tabular text-slate-500 uppercase px-2">
                <span>Voice</span>
                <span>Mute / Vol</span>
              </div>
              {Array.from({ length: 16 }, (_, s) => {
                const isCurrent = isPlaying && activeStep === s;
                const isQuarter = s % 4 === 0;
                return (
                  <div
                    key={s}
                    className={`text-center font-mono-tabular text-[10px] py-0.5 rounded-full transition-colors ${
                      isCurrent
                        ? 'bg-[#00E5FF] text-[#07090E] font-bold shadow-[0_0_10px_rgba(0,229,255,0.5)]'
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
              const muted = Boolean(track.drumRowMuted?.[row.id]);
              const volume = track.drumRowVolumes?.[row.id] ?? 1;
              return (
                <DrumStepRow
                  key={row.id}
                  row={row}
                  steps={steps}
                  muted={muted}
                  volume={volume}
                  drumKit={track.drumKit}
                  activeStep={activeStep}
                  isPlaying={isPlaying}
                  onAudition={auditionVoice}
                  onToggleCell={toggleCell}
                  onToggleMute={handleToggleMute}
                  onChangeVolume={handleChangeRowVolume}
                />
              );
            })}
          </div>
        </div>
      </div>
    );
  }
);

DrumMachineRack.displayName = 'DrumMachineRack';
