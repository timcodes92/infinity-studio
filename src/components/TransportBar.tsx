import React from 'react';
import {
  Check,
  Circle,
  Download,
  Edit3,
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
  saveStatus: 'saved' | 'unsaved' | 'saving';
  justSaved?: boolean;
  onSaveChanges?: () => void;
  onOpenSaveModal?: () => void;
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
  onOpenSaveModal,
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
  const hasUnsaved = saveStatus === 'unsaved';

  return (
    <div className="border-b border-[#1E1E29] bg-[#08080D] px-3 sm:px-4 lg:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2.5 w-full max-w-full">
      {/* Left: Project Name + Save */}
      <div className="flex flex-wrap items-center justify-between sm:justify-start gap-2 min-w-0 w-full sm:w-auto">
        <input
          type="text"
          value={project.name}
          onChange={(e) => onUpdateProject({ name: e.target.value })}
          aria-label="Project title"
          className="bg-[#111118] border border-[#222230] focus:border-[#00E5FF] focus:outline-none rounded-lg px-2.5 py-1 text-sm font-display font-bold text-white flex-1 sm:flex-none sm:w-44 truncate min-w-[110px]"
        />
        <div className="flex items-center gap-1.5 shrink-0">
          {onSaveChanges && (
            <button
              type="button"
              onClick={onSaveChanges}
              title={`Save all tracks, recordings, beats, piano & EQ into "${project.name}"`}
              className={`h-8 px-3 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                justSaved
                  ? 'bg-emerald-500 border-emerald-400 text-black'
                  : hasUnsaved
                  ? 'bg-[#F12C4C] border-[#F12C4C] text-white hover:bg-[#ff3b5c]'
                  : 'bg-[#12121A] border-[#262634] text-white hover:border-[#F12C4C]'
              }`}
            >
              {justSaved ? (
                <>
                  <Check className="w-3 h-3" />
                  <span>Saved!</span>
                </>
              ) : (
                <>
                  <Save className={`w-3 h-3 ${hasUnsaved ? 'text-white' : 'text-[#F12C4C]'}`} />
                  <span>{hasUnsaved ? 'Save Changes' : 'Save'}</span>
                </>
              )}
            </button>
          )}
          {onOpenSaveModal && (
            <button
              type="button"
              onClick={onOpenSaveModal}
              title={`Save "${project.name}" as a separate new copy`}
              className="h-8 px-2.5 rounded-lg bg-[#12121A] border border-[#262634] hover:border-[#00E5FF]/55 text-zinc-200 text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              <Edit3 className="w-3 h-3 text-[#00E5FF]" />
              <span>Save As</span>
            </button>
          )}
          <span
            className={`text-[11px] font-mono-tabular whitespace-nowrap shrink-0 ${
              justSaved
                ? 'text-emerald-400 font-semibold'
                : hasUnsaved
                ? 'text-amber-400 font-semibold'
                : 'text-zinc-500'
            }`}
          >
            {justSaved
              ? 'Saved'
              : saveStatus === 'saving'
              ? 'Syncing...'
              : hasUnsaved
              ? 'Unsaved edits'
              : 'Saved'}
          </span>
        </div>
      </div>

      {/* Center: Transport Controls */}
      <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto max-w-full">
        <div className="flex items-center justify-center flex-wrap gap-1 bg-[#18181D] border border-[#26262E] rounded-xl p-1 max-w-full">
          <button
            type="button"
            onClick={onRewindToStart}
            title="Rewind to Start (0:00)"
            aria-label="Rewind to Start"
            className="h-8 w-8 flex items-center justify-center rounded-lg bg-[#202028] text-zinc-300 hover:text-white cursor-pointer"
          >
            <SkipBack className="w-3.5 h-3.5 fill-current" />
          </button>
          <button
            type="button"
            onClick={onStepBackward}
            title="Step Back 5 Seconds (-5s)"
            aria-label="Step Back 5 Seconds"
            className="h-8 px-2 flex items-center justify-center gap-0.5 rounded-lg bg-[#202028] text-zinc-300 hover:text-white text-[11px] font-mono-tabular font-semibold cursor-pointer"
          >
            <Rewind className="w-3 h-3" />
            <span>5s</span>
          </button>
          {isPlaying ? (
            <button
              type="button"
              onClick={onPause}
              title="Pause"
              className="h-8 w-9 flex items-center justify-center rounded-lg bg-[#00E5FF] text-[#09090B] cursor-pointer"
            >
              <Pause className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onPlay}
              title="Play"
              className="h-8 w-9 flex items-center justify-center rounded-lg bg-[#00E5FF] hover:bg-[#33ecff] text-[#09090B] cursor-pointer"
            >
              <Play className="w-4 h-4 fill-current" />
            </button>
          )}
          <button
            type="button"
            onClick={onStop}
            title="Stop & Return to Zero"
            className="h-8 w-8 flex items-center justify-center rounded-lg bg-[#202028] text-zinc-300 hover:text-white cursor-pointer"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
          </button>
          <button
            type="button"
            onClick={onStepForward}
            title="Step Forward 5 Seconds (+5s)"
            aria-label="Step Forward 5 Seconds"
            className="h-8 px-2 flex items-center justify-center gap-0.5 rounded-lg bg-[#202028] text-zinc-300 hover:text-white text-[11px] font-mono-tabular font-semibold cursor-pointer"
          >
            <span>5s</span>
            <FastForward className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={onToggleRecord}
            title="Record Armed Track"
            className={`h-8 px-3 flex items-center gap-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
              isRecording
                ? 'bg-[#F12C4C] text-white'
                : 'bg-[#F12C4C]/15 text-[#F12C4C] hover:bg-[#F12C4C]/25'
            }`}
          >
            <Circle className={`w-3 h-3 fill-current ${isRecording ? 'animate-pulse' : ''}`} />
            <span>{isRecording ? 'REC' : 'Rec'}</span>
          </button>
        </div>

        {/* Counter */}
        <div className="bg-[#18181D] border border-[#26262E] rounded-lg px-3 py-1.5 flex items-center gap-2.5">
          <div className="font-mono-tabular text-sm font-bold text-[#00E5FF] tracking-tight">
            {barsBeats}
          </div>
          <span className="text-zinc-600 text-xs">/</span>
          <div className="font-mono-tabular text-xs text-zinc-300">{timeStr}</div>
        </div>

        {/* Loop */}
        <div className="flex items-center gap-1.5 bg-[#18181D] border border-[#26262E] rounded-lg px-2 py-1">
          <button
            type="button"
            onClick={() => onUpdateProject({ loopEnabled: !project.loopEnabled })}
            title="Toggle Loop Region"
            className={`h-7 px-2 rounded-md text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
              project.loopEnabled ? 'bg-[#00E5FF]/15 text-[#00E5FF]' : 'text-zinc-400 hover:text-white'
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
            className="w-9 bg-[#09090B] border border-[#26262E] rounded px-1 py-0.5 text-center font-mono-tabular text-xs text-white focus:outline-none"
          />
          <span className="text-zinc-600 text-xs">-</span>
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
            className="w-9 bg-[#09090B] border border-[#26262E] rounded px-1 py-0.5 text-center font-mono-tabular text-xs text-white focus:outline-none"
          />
        </div>
      </div>

      {/* Right: BPM, Key, Metronome, Export WAV */}
      <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto max-w-full">
        <div className="flex items-center gap-1.5 bg-[#18181D] border border-[#26262E] rounded-lg px-2.5 py-1">
          <Gauge className="w-3.5 h-3.5 text-[#F12C4C] shrink-0" />
          <span className="text-[11px] text-zinc-400">BPM</span>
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
            className="w-11 bg-transparent font-mono-tabular text-xs font-bold text-white text-center focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-1.5 bg-[#18181D] border border-[#26262E] rounded-lg px-2.5 py-1">
          <Music2 className="w-3.5 h-3.5 text-[#00E5FF] shrink-0" />
          <select
            value={project.musicalKey}
            onChange={(e) => onUpdateProject({ musicalKey: e.target.value as MusicalKey })}
            aria-label="Project musical key"
            className="bg-transparent text-xs font-semibold text-white focus:outline-none cursor-pointer"
          >
            {MUSICAL_KEYS.map((k) => (
              <option key={k} value={k} className="bg-[#111115]">
                {k}
              </option>
            ))}
          </select>
          <select
            value={project.musicalScale}
            onChange={(e) => onUpdateProject({ musicalScale: e.target.value as MusicalScale })}
            aria-label="Project musical scale"
            className="bg-transparent text-xs font-medium text-zinc-300 focus:outline-none cursor-pointer"
          >
            {MUSICAL_SCALES.map((s) => (
              <option key={s} value={s} className="bg-[#111115]">
                {s}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={() => onUpdateProject({ metronomeEnabled: !project.metronomeEnabled })}
          title={project.metronomeEnabled ? 'Turn Metronome Click OFF' : 'Turn Metronome Click ON'}
          className={`h-8 px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
            project.metronomeEnabled
              ? 'bg-[#00E5FF]/15 border-[#00E5FF]/50 text-[#00E5FF]'
              : 'bg-[#18181D] border-[#26262E] text-zinc-400 hover:text-white'
          }`}
        >
          <MetronomeIcon className="w-3.5 h-3.5" />
          <span>{project.metronomeEnabled ? 'Click: ON' : 'Click: OFF'}</span>
        </button>

        <button
          type="button"
          onClick={onExportWav}
          disabled={isExporting}
          className="h-8 px-3 rounded-lg bg-[#F12C4C] hover:bg-[#ff3b5c] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>{isExporting ? 'Rendering...' : 'Export .WAV'}</span>
        </button>
      </div>
    </div>
  );
});

TransportBar.displayName = 'TransportBar';
