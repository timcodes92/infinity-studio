import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Layers, RotateCcw, Sparkles } from 'lucide-react';
import {
  createEmptyDrumPattern,
  DRUM_KITS,
  DRUM_ROWS,
  getGenreGroovePattern,
  triggerDrumHit,
} from '../../audio/synthAndDrums';
import { audioHub, CHANNEL_HEADROOM_GAIN } from '../../audio/audioContext';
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
        <div className="bg-[#16161C] border border-[#26262E] rounded-xl px-2 py-1 flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={() => onAudition(row.id, volume)}
            title={`Audition ${row.label}`}
            className="text-left flex-1 min-w-0 hover:text-[#00E5FF] text-[11px] font-medium text-zinc-200 flex items-center justify-between gap-1 cursor-pointer truncate transition-colors"
          >
            <span className="truncate">{row.label}</span>
            <span className="font-mono-tabular text-[9px] text-zinc-500 shrink-0">{row.short}</span>
          </button>

          <button
            type="button"
            onClick={() => onToggleMute(row.id)}
            title={muted ? `Unmute ${row.label}` : `Mute ${row.label}`}
            aria-label={`${muted ? 'Unmute' : 'Mute'} ${row.label}`}
            className={`w-5 h-5 rounded-md text-[10px] font-bold shrink-0 cursor-pointer ${
              muted
                ? 'bg-amber-400 text-[#09090B]'
                : 'bg-[#111115] border border-[#26262E] text-zinc-400 hover:text-white'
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
              className={`h-8 rounded-lg border transition-colors cursor-pointer ${
                active
                  ? isLowVoice
                    ? 'bg-[#F12C4C] border-[#FF5E78]'
                    : 'bg-[#00E5FF] border-[#7AF2FF]'
                  : beatGroup
                    ? 'bg-[#18181D] border-[#26262E] hover:border-zinc-500'
                    : 'bg-[#121216] border-[#202028] hover:border-zinc-500'
              } ${isCurrent ? 'ring-2 ring-white' : ''}`}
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
      if (!tr || tr.muted) return;
      const vel = Math.max(0.08, Math.min(1.2, vol)) * tr.volume * 0.88 * CHANNEL_HEADROOM_GAIN;
      if (vel <= 0.002) return;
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
            <ProUnlockedBadge label="AUTO-SYNCED TO PLAY & SAVE" />
            <select
              value={track.drumKit}
              onChange={(e) => handleKitChange(e.target.value as DrumKitId)}
              aria-label="Drum Kit Genre"
              className="bg-[#18181D] border border-[#26262E] rounded-lg px-3 py-1 text-xs font-medium text-white focus:outline-none focus:border-[#00E5FF] cursor-pointer max-w-full"
            >
              {DRUM_KITS.map((kit) => (
                <option key={kit.id} value={kit.id} className="bg-[#111115]">
                  {kit.label} · {kit.region}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-2 bg-[#18181D] border border-[#26262E] rounded-lg px-3 py-1">
              <span className="text-[11px] text-zinc-400">Swing</span>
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
              <span className="font-mono-tabular text-[11px] text-zinc-300 w-8 text-right">
                {Math.round(track.drumSwing * 100)}%
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={handleLoadGroove}
              className="px-3 py-1.5 rounded-lg bg-[#18181D] hover:bg-[#222229] border border-[#26262E] text-xs font-medium text-zinc-100 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#00E5FF]" />
              <span>Load Genre Groove</span>
            </button>
            <button
              type="button"
              onClick={handleClear}
              className="px-3 py-1.5 rounded-lg bg-[#18181D] hover:bg-[#222229] border border-[#26262E] text-xs font-medium text-zinc-300 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
            <button
              type="button"
              onClick={handleSendToTimeline}
              className={`px-4 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                sentFeedback
                  ? 'bg-emerald-500 text-[#09090B]'
                  : 'bg-[#F12C4C] hover:bg-[#ff3b5c] text-white'
              }`}
            >
              {sentFeedback ? <Check className="w-3.5 h-3.5" /> : <Layers className="w-3.5 h-3.5" />}
              <span>{sentFeedback ? 'Added 4-Bar Clip!' : 'Add 4-Bar Clip to Timeline'}</span>
            </button>
          </div>
        </div>

        <div className="w-full max-w-full overflow-x-auto overflow-y-hidden [touch-action:pan-x_pan-y] pb-1">
          <div className="min-w-[760px] space-y-1.5">
            {/* Step Numbers Header */}
            <div className="grid grid-cols-[205px_repeat(16,minmax(0,1fr))] gap-1 items-center">
              <div className="flex items-center justify-between text-[10px] font-mono-tabular text-zinc-500 uppercase px-2">
                <span>Voice</span>
                <span>Mute / Vol</span>
              </div>
              {Array.from({ length: 16 }, (_, s) => {
                const isCurrent = isPlaying && activeStep === s;
                const isQuarter = s % 4 === 0;
                return (
                  <div
                    key={s}
                    className={`text-center font-mono-tabular text-[10px] py-0.5 rounded-md transition-colors ${
                      isCurrent
                        ? 'bg-[#00E5FF] text-[#09090B] font-bold'
                        : isQuarter
                          ? 'text-zinc-300 font-semibold'
                          : 'text-zinc-500'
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
