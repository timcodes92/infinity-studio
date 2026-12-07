import React from 'react';
import {
  Check,
  Circle,
  Download,
  FastForward,
  Gauge,
  Music2,
  Pause,
  Play,
  Repeat,
  Rewind,
  Save,
  SkipBack,
  Square,
} from 'lucide-react';
import { formatBarsBeatsTime, MUSICAL_KEYS, MUSICAL_SCALES } from '../audio/musicTheory';
import { MusicalKey, MusicalScale, StudioProject } from '../types/studio';
import { MetronomeIcon } from './BandLabIcons';

interface TransportBarProps {
  project: StudioProject;
  isPlaying: boolean;
  isRecording: boolean;
  playheadSec: number;
  isExporting: boolean;
  saveStatus: 'saved' | 'saving';
  justSaved?: boolean;
  onSaveChanges?: () => void;
  onPlay: () => void;
  onPause: () => void;
  onStop: () => void;
  onRewindToStart: () => void;
  onStepBackward: () => void;
  onStepForward: () => void;
  onToggleRecord: () => void;
  onUpdateProject: (patch: Partial<StudioProject>) => void;
  onExportWav: () => void;
}

export const TransportBar: React.FC<TransportBarProps> = React.memo(({
  project,
  isPlaying,
  isRecording,
  playheadSec,
  isExporting,
  saveStatus,
  justSaved = false,
  onSaveChanges,
  onPlay,
  onPause,
  onStop,
  onRewindToStart,
  onStepBackward,
  onStepForward,
  onToggleRecord,
  onUpdateProject,
  onExportWav,
}) => {
  const { barsBeats, timeStr } = formatBarsBeatsTime(playheadSec, project.bpm);

  return (
    <div className="border-b border-purple-400/15 bg-[#100C22]/85 md:backdrop-blur-xl px-3 sm:px-4 lg:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 w-full max-w-full">
      {/* Left: Project Name + Save Changes CTA + Saved Status */}
      <div className="flex flex-wrap items-center justify-between sm:justify-start gap-2 min-w-0 w-full sm:w-auto">
        <input
          type="text"
          value={project.name}
          onChange={(e) => onUpdateProject({ name: e.target.value })}
          aria-label="Project title"
          className="bg-transparent border border-transparent hover:border-purple-400/25 focus:border-[#00E5FF]/60 focus:outline-none rounded-xl px-2 py-1 text-sm font-display font-bold text-white flex-1 sm:flex-none sm:w-44 truncate min-w-[110px] transition-colors"
        />
        <div className="flex items-center gap-2 shrink-0">
          {onSaveChanges && (
            <button
              type="button"
              onClick={onSaveChanges}
              className={`h-8 px-2.5 sm:px-3 rounded-full border text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-all duration-200 active:scale-95 cursor-pointer ${
                justSaved
                  ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300 shadow-[0_0_14px_rgba(52,211,153,0.25)]'
                  : 'bg-[#A855F7]/15 border-[#A855F7]/45 text-[#E9D5FF] hover:bg-[#A855F7]/25 shadow-[0_0_14px_rgba(168,85,247,0.2)]'
              }`}
            >
              {justSaved ? (
                <>
                  <Check className="w-3 h-3" />
                  <span>Saved!</span>
                </>
              ) : (
                <>
                  <Save className="w-3 h-3" />
                  <span>Save Changes</span>
                </>
              )}
            </button>
          )}
          <span
            className={`text-[11px] font-mono-tabular whitespace-nowrap shrink-0 ${
              justSaved ? 'text-emerald-300 font-semibold' : 'text-slate-400'
            }`}
          >
            {justSaved ? '✓ Saved!' : saveStatus === 'saving' ? 'Syncing...' : 'Vault ready'}
          </span>
        </div>
      </div>

      {/* Center: Transport Controls + Bars:Beats:Time */}
      <div className="flex items-center gap-2 sm:gap-3 flex-wrap w-full sm:w-auto max-w-full">
        <div className="flex items-center justify-center flex-wrap gap-1 bg-[#070512]/85 border border-purple-400/20 rounded-2xl sm:rounded-full p-1 max-w-full shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
          <button
            type="button"
            onClick={onRewindToStart}
            title="Rewind to Start (0:00)"
            aria-label="Rewind to Start"
            className="h-8 w-8 flex items-center justify-center rounded-full bg-white/[0.04] text-slate-300 hover:bg-purple-500/20 hover:text-white transition-all duration-200 active:scale-95 cursor-pointer"
          >
            <SkipBack className="w-3.5 h-3.5 fill-current" />
          </button>
          <button
            type="button"
            onClick={onStepBackward}
            title="Step Back 5 Seconds (-5s)"
            aria-label="Step Back 5 Seconds"
            className="h-8 px-2 flex items-center justify-center gap-0.5 rounded-full bg-white/[0.04] text-slate-300 hover:bg-purple-500/20 hover:text-white text-[11px] font-mono-tabular font-semibold transition-all duration-200 active:scale-95 cursor-pointer"
          >
            <Rewind className="w-3 h-3" />
            <span>5s</span>
          </button>
          {isPlaying ? (
            <button
              type="button"
              onClick={onPause}
              title="Pause"
              className="h-8 w-8 flex items-center justify-center rounded-full artist-cta-gradient text-white shadow-[0_0_18px_rgba(217,70,239,0.5)] transition-all duration-200 active:scale-95 cursor-pointer"
            >
              <Pause className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onPlay}
              title="Play"
              className="h-8 w-8 flex items-center justify-center rounded-full bg-gradient-to-r from-[#00E5FF] to-[#38BDF8] text-[#06050D] hover:brightness-110 shadow-[0_0_16px_rgba(0,229,255,0.42)] transition-all duration-200 active:scale-95 cursor-pointer"
            >
              <Play className="w-4 h-4 fill-current" />
            </button>
          )}
          <button
            type="button"
            onClick={onStop}
            title="Stop & Return to Zero"
            className="h-8 w-8 flex items-center justify-center rounded-full bg-white/[0.04] text-slate-300 hover:bg-purple-500/20 hover:text-white transition-all duration-200 active:scale-95 cursor-pointer"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
          </button>
          <button
            type="button"
            onClick={onStepForward}
            title="Step Forward 5 Seconds (+5s)"
            aria-label="Step Forward 5 Seconds"
            className="h-8 px-2 flex items-center justify-center gap-0.5 rounded-full bg-white/[0.04] text-slate-300 hover:bg-purple-500/20 hover:text-white text-[11px] font-mono-tabular font-semibold transition-all duration-200 active:scale-95 cursor-pointer"
          >
            <span>5s</span>
            <FastForward className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={onToggleRecord}
            title="Record Armed Track"
            className={`h-8 px-3 flex items-center gap-1.5 rounded-full text-xs font-semibold transition-all duration-200 active:scale-95 cursor-pointer ${
              isRecording
                ? 'bg-gradient-to-r from-[#FF2A7A] to-[#E11D48] text-white shadow-[0_0_18px_rgba(255,42,122,0.55)]'
                : 'bg-[#FF2A7A]/18 text-[#FF2A7A] hover:bg-[#FF2A7A]/30'
            }`}
          >
            <Circle className={`w-3 h-3 fill-current ${isRecording ? 'animate-pulse' : ''}`} />
            <span>{isRecording ? 'REC' : 'Rec'}</span>
          </button>
        </div>

        {/* Bars:Beats:Time Counter */}
        <div className="bg-[#070512]/85 border border-purple-400/20 rounded-full px-3.5 py-1.5 flex items-center gap-3">
          <div className="font-mono-tabular text-sm font-semibold text-[#00E5FF] tracking-tight drop-shadow-[0_0_8px_rgba(0,229,255,0.4)]">
            {barsBeats}
          </div>
          <span className="text-purple-300/25 text-xs">/</span>
          <div className="font-mono-tabular text-xs text-slate-300">
            {timeStr}
          </div>
        </div>

        {/* Loop Toggle + Region */}
        <div className="flex items-center gap-1.5 bg-[#070512]/85 border border-purple-400/20 rounded-full px-2.5 py-1">
          <button
            type="button"
            onClick={() => onUpdateProject({ loopEnabled: !project.loopEnabled })}
            title="Toggle Loop Region"
            className={`h-7 px-2.5 rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-all duration-200 active:scale-95 cursor-pointer ${
              project.loopEnabled
                ? 'bg-[#00E5FF]/15 text-[#00E5FF] shadow-[0_0_12px_rgba(0,229,255,0.22)]'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Repeat className="w-3.5 h-3.5" />
            <span>Loop</span>
          </button>
          <input
            type="number"
            min={1}
            max={Math.max(1, project.loopEndBar - 1)}
            value={project.loopStartBar}
            onChange={(e) =>
              onUpdateProject({ loopStartBar: Math.max(1, Number(e.target.value) || 1) })
            }
            aria-label="Loop start bar"
            className="w-10 bg-white/[0.05] border border-purple-400/20 rounded-full px-1 py-0.5 text-center font-mono-tabular text-xs text-white focus:outline-none focus:border-[#00E5FF]/50"
          />
          <span className="text-slate-500 text-xs">-</span>
          <input
            type="number"
            min={project.loopStartBar + 1}
            max={999}
            value={project.loopEndBar}
            onChange={(e) =>
              onUpdateProject({
                loopEndBar: Math.max(project.loopStartBar + 1, Number(e.target.value) || 5),
              })
            }
            aria-label="Loop end bar"
            className="w-10 bg-white/[0.05] border border-purple-400/20 rounded-full px-1 py-0.5 text-center font-mono-tabular text-xs text-white focus:outline-none focus:border-[#00E5FF]/50"
          />
        </div>
      </div>

      {/* Right: BPM, Key/Scale, Metronome, Export WAV */}
      <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto max-w-full">
        <div className="flex items-center gap-1.5 bg-[#070512]/85 border border-purple-400/20 rounded-full px-3 py-1">
          <Gauge className="w-3.5 h-3.5 text-[#A855F7] shrink-0" />
          <span className="text-[11px] text-slate-400">BPM</span>
          <input
            type="number"
            min={60}
            max={200}
            value={project.bpm}
            onChange={(e) =>
              onUpdateProject({
                bpm: Math.min(200, Math.max(60, Number(e.target.value) || 120)),
              })
            }
            aria-label="Tempo BPM"
            className="w-12 bg-transparent font-mono-tabular text-xs font-semibold text-white text-center focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-1.5 bg-[#070512]/85 border border-purple-400/20 rounded-full px-3 py-1">
          <Music2 className="w-3.5 h-3.5 text-[#00E5FF] shrink-0" />
          <select
            value={project.musicalKey}
            onChange={(e) => onUpdateProject({ musicalKey: e.target.value as MusicalKey })}
            aria-label="Project musical key"
            className="bg-transparent text-xs font-medium text-white focus:outline-none cursor-pointer"
          >
            {MUSICAL_KEYS.map((k) => (
              <option key={k} value={k} className="bg-[#110D24]">
                {k}
              </option>
            ))}
          </select>
          <select
            value={project.musicalScale}
            onChange={(e) => onUpdateProject({ musicalScale: e.target.value as MusicalScale })}
            aria-label="Project musical scale"
            className="bg-transparent text-xs font-medium text-slate-300 focus:outline-none cursor-pointer"
          >
            {MUSICAL_SCALES.map((s) => (
              <option key={s} value={s} className="bg-[#110D24]">
                {s}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={() => onUpdateProject({ metronomeEnabled: !project.metronomeEnabled })}
          className={`h-8 px-3 rounded-full border text-xs font-medium inline-flex items-center gap-1.5 transition-all duration-200 active:scale-95 whitespace-nowrap shrink-0 cursor-pointer ${
            project.metronomeEnabled
              ? 'bg-[#00E5FF]/15 border-[#00E5FF]/45 text-[#00E5FF] shadow-[0_0_14px_rgba(0,229,255,0.2)]'
              : 'bg-[#070512]/85 border-purple-400/20 text-slate-400 hover:text-white'
          }`}
        >
          <MetronomeIcon className="w-3.5 h-3.5" />
          <span>Metronome</span>
        </button>

        <button
          type="button"
          onClick={onExportWav}
          disabled={isExporting}
          className="h-8 px-3.5 rounded-full artist-cta-gradient hover:brightness-110 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-all duration-200 active:scale-95 cursor-pointer shadow-[0_0_18px_rgba(217,70,239,0.35)]"
        >
          <Download className="w-3.5 h-3.5" />
          <span>{isExporting ? 'Rendering...' : 'Export .WAV'}</span>
        </button>
      </div>
    </div>
  );
});

TransportBar.displayName = 'TransportBar';
