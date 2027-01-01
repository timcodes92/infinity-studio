import React from 'react';
import { Check, Download, Loader2, Radio, Upload } from 'lucide-react';
import { StudioProject } from '../types/studio';

interface LiveMixStatusBarProps {
  mode: 'studio' | 'stems';
  project: StudioProject;
  saveStatus: 'saved' | 'saving' | 'unsaved';
  justSaved?: boolean;
  isExporting?: boolean;
  onImportAudio?: () => void;
  onDownloadMix?: () => void;
  onSaveNow?: () => void;
  /** Optional quick button when a song is loaded in Studio but not yet in Stems */
  availableStudioSong?: { name: string; onUse: () => void } | null;
}

const STEM_LABELS: Record<string, string> = {
  vocals: 'Vocals',
  bass: 'Bass',
  drums: 'Drums',
  melody: 'Melody',
  percussion: 'Perc',
  backing: 'Pads',
};

export const LiveMixStatusBar: React.FC<LiveMixStatusBarProps> = React.memo(
  ({
    mode,
    project,
    saveStatus,
    justSaved = false,
    isExporting = false,
    onImportAudio,
    onDownloadMix,
    onSaveNow,
    availableStudioSong,
  }) => {
    const studioAudioClip = project.tracks
      .filter((t) => t.type === 'audio')
      .flatMap((t) => t.clips)
      .find((c) => Boolean(c.audioBlobId));
    const vocalTakeCount = project.tracks
      .filter((t) => t.type === 'mic')
      .reduce((sum, t) => sum + t.clips.filter((c) => Boolean(c.audioBlobId)).length, 0);

    const hasStemSong = Boolean(project.stemData?.audioBlobId);
    const hasStudioSong = Boolean(studioAudioClip);
    const hasSongLoaded = mode === 'stems' ? hasStemSong : hasStudioSong || vocalTakeCount > 0;

    const liveSongName =
      mode === 'stems'
        ? hasStemSong
          ? project.stemData.trackName
          : null
        : studioAudioClip?.name?.replace(/\.[^.]+$/, '') ||
          (vocalTakeCount > 0
            ? `${vocalTakeCount} vocal take${vocalTakeCount === 1 ? '' : 's'}`
            : null);

    // Summarize active mix edits so the user immediately sees what will be in their download
    const activeEdits: string[] = [];
    const m = project.mastering;
    if (m && !m.bypass) {
      if (Math.abs(m.eqLowGainDb) >= 0.3) {
        activeEdits.push(`Bass ${m.eqLowGainDb > 0 ? '+' : ''}${m.eqLowGainDb.toFixed(1)}dB`);
      }
      if (Math.abs(m.eqMidGainDb) >= 0.3) {
        activeEdits.push(`Mid ${m.eqMidGainDb > 0 ? '+' : ''}${m.eqMidGainDb.toFixed(1)}dB`);
      }
      if (Math.abs(m.eqHighGainDb) >= 0.3) {
        activeEdits.push(`High ${m.eqHighGainDb > 0 ? '+' : ''}${m.eqHighGainDb.toFixed(1)}dB`);
      }
      if (activeEdits.length === 0) {
        activeEdits.push(`EQ ${m.preset}`);
      }
    }
    if (mode === 'stems' && project.stemData) {
      const sd = project.stemData;
      if (Math.abs(sd.pitchSemitones ?? 0) >= 0.1) {
        const p = sd.pitchSemitones ?? 0;
        activeEdits.push(`Key ${p > 0 ? '+' : ''}${p}`);
      }
      if (Math.abs((sd.playbackSpeed ?? 1) - 1) >= 0.02) {
        activeEdits.push(`Speed ${(sd.playbackSpeed ?? 1).toFixed(2)}x`);
      }
      const soloed = Object.entries(sd.stemSolo || {})
        .filter(([, v]) => v)
        .map(([k]) => STEM_LABELS[k] || k);
      const muted = Object.entries(sd.stemMute || {})
        .filter(([, v]) => v)
        .map(([k]) => STEM_LABELS[k] || k);
      if (soloed.length > 0) {
        activeEdits.push(`Only ${soloed.join('+')}`);
      } else if (muted.length > 0) {
        activeEdits.push(`No ${muted.join('/')}`);
      }
    }
    if (mode === 'studio' && vocalTakeCount > 0 && hasStudioSong) {
      activeEdits.push(`+${vocalTakeCount} Vocal${vocalTakeCount === 1 ? '' : 's'}`);
    }

    const isSaving = saveStatus === 'saving';
    const isSaved = !isSaving && (justSaved || saveStatus === 'saved');

    return (
      <div
        className={`w-full border-b px-3 sm:px-4 lg:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs transition-colors ${
          hasSongLoaded
            ? 'bg-[#091114] border-emerald-500/25'
            : 'bg-[#0B0B11] border-[#1E1E29]'
        }`}
      >
        {/* Left: Clear LIVE / Empty indicator + active song + current mix edits */}
        <div className="flex items-center gap-2 min-w-0 flex-1 flex-wrap">
          {hasSongLoaded ? (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold tracking-wide text-emerald-400 shrink-0">
              <Radio className="w-3.5 h-3.5" />
              <span>LIVE</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-zinc-400 shrink-0">
              <span className="h-2 w-2 rounded-full bg-zinc-500" />
              <span>No Song</span>
            </span>
          )}

          <span className="text-zinc-600 shrink-0">·</span>

          <span className="text-zinc-100 font-semibold truncate max-w-[200px] sm:max-w-[320px]">
            {liveSongName || 'Import a song to start mixing'}
          </span>

          {hasSongLoaded && (
            <span
              className={`text-[11px] font-mono-tabular truncate max-w-[260px] ${
                activeEdits.length > 0 ? 'text-[#00E5FF] font-semibold' : 'text-zinc-400'
              }`}
            >
              · {activeEdits.length > 0 ? activeEdits.join(' · ') : 'Original Mix (0dB)'}
            </span>
          )}
        </div>

        {/* Right: Auto-Save status + 1-tap action */}
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          {availableStudioSong && mode === 'stems' && !hasStemSong && (
            <button
              type="button"
              onClick={availableStudioSong.onUse}
              className="h-7 px-2.5 rounded-lg bg-[#00E5FF] hover:bg-[#33ecff] text-[#040406] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              <Upload className="w-3 h-3" />
              <span className="truncate max-w-[160px]">
                Load {availableStudioSong.name}
              </span>
            </button>
          )}

          {hasSongLoaded && (
            <button
              type="button"
              onClick={onSaveNow}
              title="Edits auto-save automatically. Tap to save & sync to cloud right now."
              className={`h-7 px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                isSaving
                  ? 'bg-amber-500/15 border-amber-400/40 text-amber-300'
                  : isSaved
                  ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/20'
                  : 'bg-amber-500/15 border-amber-400/50 text-amber-200 hover:bg-amber-500/25'
              }`}
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : isSaved ? (
                <>
                  <Check className="w-3 h-3" />
                  <span>Auto-saved</span>
                </>
              ) : (
                <span>Unsaved · Tap to Save</span>
              )}
            </button>
          )}

          {!hasSongLoaded && onImportAudio && (
            <button
              type="button"
              onClick={onImportAudio}
              className="h-7 px-3 rounded-lg bg-[#F12C4C] hover:bg-[#ff3b5c] text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Upload className="w-3 h-3" />
              <span>Import Song (.mp3/.wav)</span>
            </button>
          )}

          {hasSongLoaded && onDownloadMix && (
            <button
              type="button"
              disabled={isExporting}
              onClick={onDownloadMix}
              className="h-7 px-3 rounded-lg bg-[#F12C4C] hover:bg-[#ff3b5c] disabled:opacity-50 text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Download className="w-3 h-3" />
              <span>{isExporting ? 'Exporting...' : 'Download Mix (.WAV)'}</span>
            </button>
          )}
        </div>
      </div>
    );
  }
);

LiveMixStatusBar.displayName = 'LiveMixStatusBar';
