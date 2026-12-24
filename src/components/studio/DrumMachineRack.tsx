import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Download,
  FolderUp,
  Layers,
  Loader2,
  RotateCcw,
  Sparkles,
  Volume2,
  Waves,
  X,
  Zap,
} from 'lucide-react';
import {
  BEAT_PRESETS,
  clearCustomDrumSample,
  createDrumMasterBus,
  createEmptyDrumPattern,
  DRUM_KITS,
  DRUM_ROWS,
  DrumMasterBus,
  getCustomDrumSampleInfo,
  getGenreGroovePattern,
  loadCustomDrumSampleFromFile,
  triggerDrumHit,
} from '../../audio/synthAndDrums';
import { audioHub, CHANNEL_HEADROOM_GAIN } from '../../audio/audioContext';
import { encodeAudioBufferToWav, renderBeatMakerWav, triggerBlobDownload } from '../../audio/wavExporter';
import { BeatPresetId, DrumKitId, DrumRowId, MasteringSettings, StudioTrack } from '../../types/studio';
import { DrumPadsGridIcon } from '../BandLabIcons';
import { ProUnlockedBadge } from '../ProUnlockedBadge';

type StepEditMode = 'steps' | 'rolls' | 'glides';

interface DrumMachineRackProps {
  track: StudioTrack | undefined;
  bpm: number;
  mastering: MasteringSettings;
  activeStep: number;
  isPlaying: boolean;
  onUpdateTrack: (trackId: string, patch: Partial<StudioTrack>) => void;
  onChangeBpm: (nextBpm: number) => void;
  onCommitDrumClip: (trackId: string, bars: number) => void;
  onTriggerLiveDropFx?: (trackId: string) => void;
}

interface DrumStepRowProps {
  row: { id: DrumRowId; label: string; short: string };
  steps: boolean[];
  muted: boolean;
  volume: number;
  hatRolls?: boolean[];
  hihatVelocities?: number[];
  glide808Steps?: number[];
  customSampleName?: string;
  editMode: StepEditMode;
  activeStep: number;
  isPlaying: boolean;
  onAudition: (rowId: DrumRowId, vol: number, stepIdx?: number) => void;
  onPadClick: (rowId: DrumRowId, step: number, vol: number, shiftKey: boolean) => void;
  onToggleMute: (rowId: DrumRowId) => void;
  onChangeVolume: (rowId: DrumRowId, vol: number) => void;
  onLoadSample: (rowId: DrumRowId, file: File) => void;
  onClearSample: (rowId: DrumRowId) => void;
}

const DrumStepRow: React.FC<DrumStepRowProps> = React.memo(
  ({
    row,
    steps,
    muted,
    volume,
    hatRolls,
    hihatVelocities,
    glide808Steps,
    customSampleName,
    editMode,
    activeStep,
    isPlaying,
    onAudition,
    onPadClick,
    onToggleMute,
    onChangeVolume,
    onLoadSample,
    onClearSample,
  }) => {
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const isLowVoice = row.id === 'kick' || row.id === '808' || row.id === 'logdrum';
    const isDarkAccent = row.id === 'stabs';

    return (
      <div
        className={`grid grid-cols-[232px_repeat(16,minmax(0,1fr))] gap-1 items-center transition-opacity ${
          muted ? 'opacity-50' : ''
        }`}
      >
        {/* Voice Trigger + Sample Loader + Mute & Volume */}
        <div className="bg-[#16161C] border border-[#26262E] rounded-xl px-2 py-1 flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={() => onAudition(row.id, volume)}
            title={
              customSampleName
                ? `Audition ${row.label} (${customSampleName})`
                : `Audition ${row.label} (Built-in Studio Buffer)`
            }
            className="text-left flex-1 min-w-0 hover:text-[#00E5FF] text-[11px] font-medium text-zinc-200 flex items-center justify-between gap-1 cursor-pointer truncate transition-colors"
          >
            <span className="truncate">
              {row.label}
              {customSampleName ? (
                <span className="ml-1 text-[9px] text-emerald-400 font-mono-tabular">
                  · {customSampleName}
                </span>
              ) : null}
            </span>
            <span className="font-mono-tabular text-[9px] text-zinc-500 shrink-0">{row.short}</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onLoadSample(row.id, f);
              e.target.value = '';
            }}
          />

          {customSampleName ? (
            <button
              type="button"
              onClick={() => onClearSample(row.id)}
              title={`Reset ${row.label} to studio sample`}
              aria-label={`Reset ${row.label} sample`}
              className="w-5 h-5 rounded-md bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 hover:bg-rose-500/20 hover:text-rose-300 inline-flex items-center justify-center shrink-0 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title={`Load custom WAV/MP3 sample for ${row.label}`}
              aria-label={`Load custom sample for ${row.label}`}
              className="w-5 h-5 rounded-md bg-[#111115] border border-[#26262E] text-zinc-400 hover:text-[#00E5FF] hover:border-[#00E5FF]/50 inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors"
            >
              <FolderUp className="w-3 h-3" />
            </button>
          )}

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
            max={1.25}
            step={0.02}
            value={volume}
            onChange={(e) => onChangeVolume(row.id, Number(e.target.value))}
            title={`${row.label} Volume: ${Math.round(volume * 100)}%`}
            aria-label={`${row.label} Volume`}
            className="studio-slider w-11 shrink-0"
          />
        </div>

        {/* 16 Step Pads */}
        {steps.map((active, idx) => {
          const isCurrent = isPlaying && activeStep === idx;
          const beatGroup = Math.floor(idx / 4) % 2 === 0;
          const isHatRoll = row.id === 'hihat' && Boolean(hatRolls?.[idx]);
          const hatVel = row.id === 'hihat' ? hihatVelocities?.[idx] ?? 0.9 : 1;
          const glideSemis = row.id === '808' ? glide808Steps?.[idx] ?? 0 : 0;

          const activeColor = isLowVoice
            ? 'bg-[#F12C4C] border-[#FF5E78] text-white'
            : isDarkAccent
              ? 'bg-purple-500 border-purple-300 text-white'
              : 'bg-[#00E5FF] border-[#7AF2FF] text-[#09090B]';

          const modeHintHighlight =
            (editMode === 'rolls' && row.id === 'hihat') ||
            (editMode === 'glides' && row.id === '808');

          return (
            <button
              key={idx}
              type="button"
              onClick={(e) => onPadClick(row.id, idx, volume, e.shiftKey)}
              aria-label={`${row.label} step ${idx + 1}`}
              title={
                row.id === 'hihat'
                  ? `Step ${idx + 1}${isHatRoll ? ' · Fast Roll' : ''} · Vel ${Math.round(hatVel * 100)}%`
                  : row.id === '808' && glideSemis > 0
                    ? `Step ${idx + 1} · 808 Glide +${glideSemis}st`
                    : `${row.label} Step ${idx + 1}`
              }
              className={`relative h-8 rounded-lg border transition-colors cursor-pointer flex items-center justify-center overflow-hidden ${
                active
                  ? activeColor
                  : beatGroup
                    ? 'bg-[#18181D] border-[#26262E] hover:border-zinc-500 text-zinc-400'
                    : 'bg-[#121216] border-[#202028] hover:border-zinc-500 text-zinc-500'
              } ${isCurrent ? 'ring-2 ring-white' : ''} ${
                modeHintHighlight && !active ? 'border-[#00E5FF]/40' : ''
              }`}
            >
              {/* Hi-Hat Velocity Indicator Bar */}
              {row.id === 'hihat' && active && (
                <span
                  className="absolute bottom-0 left-0 right-0 bg-[#09090B]/35 pointer-events-none"
                  style={{ height: `${Math.max(12, Math.round((1 - Math.min(1, hatVel)) * 65))}%` }}
                />
              )}

              {/* Hi-Hat Roll Badge */}
              {isHatRoll && active && (
                <span className="relative z-10 text-[9px] font-extrabold font-mono-tabular tracking-tight leading-none">
                  R
                </span>
              )}

              {/* 808 Glide Semitone Badge */}
              {row.id === '808' && active && glideSemis > 0 && (
                <span className="relative z-10 text-[9px] font-extrabold font-mono-tabular tracking-tight leading-none">
                  +{glideSemis}
                </span>
              )}
            </button>
          );
        })}
      </div>
    );
  }
);

DrumStepRow.displayName = 'DrumStepRow';

export const DrumMachineRack: React.FC<DrumMachineRackProps> = React.memo(
  ({
    track,
    bpm,
    mastering,
    activeStep,
    isPlaying,
    onUpdateTrack,
    onChangeBpm,
    onCommitDrumClip,
    onTriggerLiveDropFx,
  }) => {
    const [sentFeedback, setSentFeedback] = useState(false);
    const [editMode, setEditMode] = useState<StepEditMode>('steps');
    const [isExportingWav, setIsExportingWav] = useState(false);
    const [statusNotice, setStatusNotice] = useState<string | null>(null);
    const sentTimerRef = useRef<number | null>(null);
    const noticeTimerRef = useRef<number | null>(null);
    const auditionBusRef = useRef<{ ctx: AudioContext; bus: DrumMasterBus } | null>(null);
    const trackRef = useRef(track);
    trackRef.current = track;

    const showNotice = useCallback((msg: string) => {
      setStatusNotice(msg);
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = window.setTimeout(() => setStatusNotice(null), 2400);
    }, []);

    useEffect(() => {
      return () => {
        if (sentTimerRef.current) window.clearTimeout(sentTimerRef.current);
        if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
        if (auditionBusRef.current) {
          auditionBusRef.current.bus.dispose();
          auditionBusRef.current = null;
        }
      };
    }, []);

    const getAuditionBus = useCallback((ctx: AudioContext): DrumMasterBus => {
      if (!auditionBusRef.current || auditionBusRef.current.ctx !== ctx) {
        auditionBusRef.current?.bus.dispose();
        auditionBusRef.current = {
          ctx,
          bus: createDrumMasterBus(ctx, audioHub.getMasterInput()),
        };
      }
      return auditionBusRef.current.bus;
    }, []);

    const auditionVoice = useCallback(
      (rowId: DrumRowId, vol: number, stepIdx?: number) => {
        const tr = trackRef.current;
        if (!tr || tr.muted) return;
        const vel = Math.max(0.08, Math.min(1.25, vol)) * tr.volume * 0.56 * CHANNEL_HEADROOM_GAIN;
        if (vel <= 0.002) return;

        const glide = stepIdx !== undefined && rowId === '808' ? tr.drum808GlideSteps?.[stepIdx] ?? 0 : 0;
        const isRoll =
          stepIdx !== undefined && rowId === 'hihat' ? Boolean(tr.drumHatRolls?.[stepIdx]) : false;
        const stepSec = 60 / Math.max(40, bpm) / 4;

        const fire = (ctx: AudioContext) => {
          const bus = getAuditionBus(ctx);
          triggerDrumHit(ctx, audioHub.getMasterInput(), rowId, tr.drumKit, ctx.currentTime + 0.004, vel, {
            bus,
            glideSemitones: glide,
            hihatRoll: isRoll,
            stepSec,
          });
        };

        const ctx = audioHub.getContext();
        if (ctx.state === 'running') {
          fire(ctx);
        } else {
          void audioHub.resumeContext().then(fire);
        }
      },
      [bpm, getAuditionBus]
    );

    const handlePadClick = useCallback(
      (row: DrumRowId, step: number, vol: number, shiftKey: boolean) => {
        const tr = trackRef.current;
        if (!tr) return;

        // Hi-Hat Roll + Velocity cycling
        if (row === 'hihat' && (editMode === 'rolls' || shiftKey)) {
          const prevRolls = tr.drumHatRolls ? [...tr.drumHatRolls] : Array(16).fill(false);
          const prevVels = tr.drumStepVelocities?.hihat
            ? [...tr.drumStepVelocities.hihat]
            : Array(16).fill(0.9);
          const prevPattern = tr.drumPattern.hihat ? [...tr.drumPattern.hihat] : Array(16).fill(false);

          const currentlyRoll = Boolean(prevRolls[step]);
          const nextRoll = !currentlyRoll;
          prevRolls[step] = nextRoll;
          prevPattern[step] = true;
          prevVels[step] = nextRoll ? 1.0 : prevVels[step] > 0.75 ? 0.52 : 0.92;

          onUpdateTrack(tr.id, {
            drumPattern: { ...tr.drumPattern, hihat: prevPattern },
            drumHatRolls: prevRolls,
            drumStepVelocities: {
              ...(tr.drumStepVelocities || {}),
              hihat: prevVels,
            },
          });
          auditionVoice(row, vol * prevVels[step], step);
          return;
        }

        // 808 Glide Semitone cycling
        if (row === '808' && (editMode === 'glides' || shiftKey)) {
          const cycle = [0, 7, 12, 15];
          const prevGlides = tr.drum808GlideSteps ? [...tr.drum808GlideSteps] : Array(16).fill(0);
          const prevPattern = tr.drumPattern['808'] ? [...tr.drumPattern['808']] : Array(16).fill(false);
          const curIdx = cycle.indexOf(prevGlides[step] || 0);
          const nextGlide = cycle[(curIdx + 1) % cycle.length];
          prevGlides[step] = nextGlide;
          prevPattern[step] = true;

          onUpdateTrack(tr.id, {
            drumPattern: { ...tr.drumPattern, '808': prevPattern },
            drum808GlideSteps: prevGlides,
          });
          auditionVoice(row, vol, step);
          return;
        }

        // Standard step pad toggle
        const currentSteps = tr.drumPattern[row] || Array(16).fill(false);
        const nextPattern = {
          ...tr.drumPattern,
          [row]: currentSteps.map((val, idx) => (idx === step ? !val : val)),
        };
        onUpdateTrack(tr.id, { drumPattern: nextPattern });

        if (!currentSteps[step]) {
          auditionVoice(row, vol, step);
        }
      },
      [auditionVoice, editMode, onUpdateTrack]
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

    const handleLoadSample = useCallback(
      (rowId: DrumRowId, file: File) => {
        const tr = trackRef.current;
        if (!tr) return;
        const ctx = audioHub.getContext();
        void loadCustomDrumSampleFromFile(ctx, rowId, file)
          .then((loaded) => {
            onUpdateTrack(tr.id, {
              drumCustomSampleNames: {
                ...(tr.drumCustomSampleNames || {}),
                [rowId]: loaded.name,
              },
            });
            showNotice(`Loaded sample: ${loaded.name}`);
            auditionVoice(rowId, tr.drumRowVolumes?.[rowId] ?? 1);
          })
          .catch(() => {
            showNotice('Could not decode audio sample. Try WAV or MP3.');
          });
      },
      [auditionVoice, onUpdateTrack, showNotice]
    );

    const handleClearSample = useCallback(
      (rowId: DrumRowId) => {
        const tr = trackRef.current;
        if (!tr) return;
        clearCustomDrumSample(rowId);
        const nextNames = { ...(tr.drumCustomSampleNames || {}) };
        delete nextNames[rowId];
        onUpdateTrack(tr.id, { drumCustomSampleNames: nextNames });
        showNotice(`Restored studio ${rowId} buffer`);
      },
      [onUpdateTrack, showNotice]
    );

    if (!track) {
      return (
        <div className="p-6 text-center text-sm text-slate-400">
          Select or add a Beat Maker track to program 16-step drum grooves.
        </div>
      );
    }

    const applyPreset = (presetId: BeatPresetId) => {
      const p = BEAT_PRESETS[presetId];
      if (!p) return;
      onUpdateTrack(track.id, {
        drumPreset: presetId,
        drumKit: p.kit,
        drumSwing: p.swing,
        drumDropFxEnabled: p.dropFxEnabled,
        drumPattern: JSON.parse(JSON.stringify(p.pattern)),
        drumHatRolls: [...p.hatRolls],
        drum808GlideSteps: [...p.glide808Steps],
        drumStepVelocities: {
          ...(track.drumStepVelocities || {}),
          hihat: [...p.hihatVelocities],
        },
        drumRowVolumes: { ...p.rowVolumes },
      });
      onChangeBpm(p.bpm);
      showNotice(`${p.label} loaded (${p.bpm} BPM)`);
    };

    const handleKitChange = (kit: DrumKitId) => {
      onUpdateTrack(track.id, { drumKit: kit });
    };

    const handleLoadGroove = () => {
      onUpdateTrack(track.id, { drumPattern: getGenreGroovePattern(track.drumKit) });
    };

    const handleClear = () => {
      onUpdateTrack(track.id, {
        drumPattern: createEmptyDrumPattern(),
        drumHatRolls: Array(16).fill(false),
        drum808GlideSteps: Array(16).fill(0),
      });
    };

    const handleSendToTimeline = () => {
      onCommitDrumClip(track.id, 4);
      setSentFeedback(true);
      if (sentTimerRef.current) window.clearTimeout(sentTimerRef.current);
      sentTimerRef.current = window.setTimeout(() => setSentFeedback(false), 1600);
    };

    const handleExportBeatWav = async () => {
      if (isExportingWav) return;
      setIsExportingWav(true);
      try {
        const rendered = await renderBeatMakerWav(track, bpm, mastering, 8);
        const wavBlob = encodeAudioBufferToWav(rendered);
        const presetSlug = (track.drumPreset || track.drumKit || 'beat').replace(/[^a-z0-9-]+/gi, '-');
        triggerBlobDownload(wavBlob, `${presetSlug}-${Math.round(bpm)}bpm.wav`);
        showNotice(`Exported 8-bar WAV (${Math.round(bpm)} BPM)`);
      } catch {
        showNotice('WAV export failed. Try again.');
      } finally {
        setIsExportingWav(false);
      }
    };

    const sliderBpm = Math.max(130, Math.min(145, Math.round(bpm)));

    return (
      <div className="p-3 sm:p-4 space-y-3 w-full max-w-full min-w-0">
        {/* Top Row: Presets + Kit + BPM (130-145) + Swing + Drop FX */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 flex-wrap min-w-0">
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-lg bg-[#00E5FF]/15 border border-[#00E5FF]/40 text-[#00E5FF] inline-flex items-center justify-center shrink-0">
                <DrumPadsGridIcon className="w-4 h-4" />
              </span>
              <div>
                <h3 className="font-display text-sm font-bold text-white leading-tight">
                  16-Step Beat Maker
                </h3>
                <p className="text-[10px] text-zinc-400 leading-tight">
                  808 Glide · Kick Sidechain · Master Saturation &amp; Limiter
                </p>
              </div>
            </div>
            <ProUnlockedBadge label="STUDIO PRO ENGINE" />
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {statusNotice && (
              <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-[11px] font-medium">
                {statusNotice}
              </span>
            )}
            <button
              type="button"
              onClick={handleExportBeatWav}
              disabled={isExportingWav}
              className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#00E5FF] hover:bg-[#3eeeff] disabled:opacity-60 text-[#09090B] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              {isExportingWav ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>{isExportingWav ? 'Rendering WAV...' : 'Export Beat .WAV'}</span>
            </button>

            <button
              type="button"
              onClick={handleSendToTimeline}
              className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                sentFeedback
                  ? 'bg-emerald-500 text-[#09090B]'
                  : 'bg-[#F12C4C] hover:bg-[#ff3b5c] text-white'
              }`}
            >
              {sentFeedback ? <Check className="w-3.5 h-3.5" /> : <Layers className="w-3.5 h-3.5" />}
              <span>{sentFeedback ? 'Added 4-Bar Clip!' : 'Add 4-Bar Clip'}</span>
            </button>
          </div>
        </div>

        {/* Preset Strip + BPM / Swing / Drop FX Controls */}
        <div className="bg-[#121217] border border-[#24242E] rounded-xl p-2.5 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[10px] font-mono-tabular uppercase tracking-wider text-zinc-400 mr-1">
              Presets:
            </span>
            {(Object.keys(BEAT_PRESETS) as BeatPresetId[]).map((presetId) => {
              const p = BEAT_PRESETS[presetId];
              const isActive = track.drumPreset === presetId;
              return (
                <button
                  key={presetId}
                  type="button"
                  onClick={() => applyPreset(presetId)}
                  title={p.tagline}
                  className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold border transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                    isActive
                      ? 'bg-[#00E5FF]/15 border-[#00E5FF] text-[#00E5FF]'
                      : 'bg-[#18181D] border-[#26262E] text-zinc-200 hover:border-zinc-500'
                  }`}
                >
                  <Zap className="w-3 h-3 shrink-0" />
                  <span>{p.label}</span>
                  <span className="text-[10px] font-mono-tabular text-zinc-400">{p.bpm}</span>
                </button>
              );
            })}

            <select
              value={track.drumKit}
              onChange={(e) => handleKitChange(e.target.value as DrumKitId)}
              aria-label="Drum Kit Genre"
              className="min-h-[36px] bg-[#18181D] border border-[#26262E] rounded-lg px-2.5 py-1 text-xs font-medium text-white focus:outline-none focus:border-[#00E5FF] cursor-pointer max-w-full"
            >
              {DRUM_KITS.map((kit) => (
                <option key={kit.id} value={kit.id} className="bg-[#111115]">
                  {kit.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* BPM 130-145 Control */}
            <div className="min-h-[36px] flex items-center gap-2 bg-[#18181D] border border-[#26262E] rounded-lg px-2.5 py-1">
              <span className="text-[11px] text-zinc-400 font-medium">BPM</span>
              <input
                type="range"
                min={130}
                max={145}
                step={1}
                value={sliderBpm}
                onChange={(e) => onChangeBpm(Number(e.target.value))}
                aria-label="Beat Maker BPM 130 to 145"
                className="studio-slider w-20 sm:w-24"
              />
              <span className="font-mono-tabular text-[11px] font-bold text-[#00E5FF] w-8 text-right">
                {Math.round(bpm)}
              </span>
            </div>

            {/* Swing Control */}
            <div className="min-h-[36px] flex items-center gap-2 bg-[#18181D] border border-[#26262E] rounded-lg px-2.5 py-1">
              <span className="text-[11px] text-zinc-400 font-medium">Swing</span>
              <input
                type="range"
                min={0}
                max={0.35}
                step={0.01}
                value={track.drumSwing}
                onChange={(e) => onUpdateTrack(track.id, { drumSwing: Number(e.target.value) })}
                aria-label="Drum Swing"
                className="studio-slider w-16 sm:w-20"
              />
              <span className="font-mono-tabular text-[11px] text-zinc-300 w-8 text-right">
                {Math.round(track.drumSwing * 100)}%
              </span>
            </div>

            {/* Tape-Stop / Stutter Drop FX Controls */}
            <button
              type="button"
              onClick={() =>
                onUpdateTrack(track.id, { drumDropFxEnabled: !track.drumDropFxEnabled })
              }
              title="Automatically insert a tape-stop stutter cut before every 4th-bar bass drop"
              className={`min-h-[36px] px-2.5 py-1 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                track.drumDropFxEnabled
                  ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                  : 'bg-[#18181D] border-[#26262E] text-zinc-300 hover:border-zinc-500'
              }`}
            >
              <Waves className="w-3.5 h-3.5" />
              <span>Auto Drop FX</span>
            </button>

            {onTriggerLiveDropFx && (
              <button
                type="button"
                onClick={() => onTriggerLiveDropFx(track.id)}
                title="Trigger tape-stop stutter cut FX immediately"
                className="min-h-[36px] px-2.5 py-1 rounded-lg bg-[#F12C4C]/15 hover:bg-[#F12C4C]/30 border border-[#F12C4C]/50 text-[#ff869a] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Volume2 className="w-3.5 h-3.5" />
                <span>Stutter Drop</span>
              </button>
            )}
          </div>
        </div>

        {/* Step Edit Mode + Pattern Quick Tools */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center bg-[#141419] border border-[#26262E] rounded-lg p-0.5">
            {(
              [
                { id: 'steps', label: 'Step Pads' },
                { id: 'rolls', label: 'Hi-Hat Rolls (R)' },
                { id: 'glides', label: '808 Glides (+st)' },
              ] as { id: StepEditMode; label: string }[]
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setEditMode(m.id)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                  editMode === m.id
                    ? 'bg-[#00E5FF] text-[#09090B]'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[10px] text-zinc-500 hidden sm:inline">
              Tip: Folder icon loads custom WAV/MP3 · Shift+Click toggles rolls/glides
            </span>
            <button
              type="button"
              onClick={handleLoadGroove}
              className="px-2.5 py-1 rounded-lg bg-[#18181D] hover:bg-[#222229] border border-[#26262E] text-[11px] font-medium text-zinc-100 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#00E5FF]" />
              <span>Genre Groove</span>
            </button>
            <button
              type="button"
              onClick={handleClear}
              className="px-2.5 py-1 rounded-lg bg-[#18181D] hover:bg-[#222229] border border-[#26262E] text-[11px] font-medium text-zinc-300 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          </div>
        </div>

        {/* 16-Step Grid */}
        <div className="w-full max-w-full overflow-x-auto overflow-y-hidden [touch-action:pan-x_pan-y] pb-1">
          <div className="min-w-[790px] space-y-1.5">
            {/* Step Numbers Header */}
            <div className="grid grid-cols-[232px_repeat(16,minmax(0,1fr))] gap-1 items-center">
              <div className="flex items-center justify-between text-[10px] font-mono-tabular text-zinc-500 uppercase px-2">
                <span>Sample / Voice</span>
                <span>Mix</span>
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
              const liveCustom = getCustomDrumSampleInfo(row.id)?.name;
              const customSampleName = track.drumCustomSampleNames?.[row.id] || liveCustom;
              return (
                <DrumStepRow
                  key={row.id}
                  row={row}
                  steps={steps}
                  muted={muted}
                  volume={volume}
                  hatRolls={row.id === 'hihat' ? track.drumHatRolls : undefined}
                  hihatVelocities={row.id === 'hihat' ? track.drumStepVelocities?.hihat : undefined}
                  glide808Steps={row.id === '808' ? track.drum808GlideSteps : undefined}
                  customSampleName={customSampleName}
                  editMode={editMode}
                  activeStep={activeStep}
                  isPlaying={isPlaying}
                  onAudition={auditionVoice}
                  onPadClick={handlePadClick}
                  onToggleMute={handleToggleMute}
                  onChangeVolume={handleChangeRowVolume}
                  onLoadSample={handleLoadSample}
                  onClearSample={handleClearSample}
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
