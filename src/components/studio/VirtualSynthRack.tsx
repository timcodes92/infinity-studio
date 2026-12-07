import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Keyboard } from 'lucide-react';
import { audioHub } from '../../audio/audioContext';
import { midiToNoteName } from '../../audio/musicTheory';
import { ActiveSynthVoice, SYNTH_PRESETS, triggerSynthNote } from '../../audio/synthAndDrums';
import { StudioTrack, SynthPresetId } from '../../types/studio';
import { PianoKeysIcon } from '../BandLabIcons';
import { ProUnlockedBadge } from '../ProUnlockedBadge';

interface VirtualSynthRackProps {
  track: StudioTrack | undefined;
  isRecording: boolean;
  onUpdateTrack: (trackId: string, patch: Partial<StudioTrack>) => void;
  onRecordMidiNote: (midi: number, durationSec: number) => void;
}

const KEYBOARD_MAP: Record<string, number> = {
  a: 0,
  w: 1,
  s: 2,
  e: 3,
  d: 4,
  f: 5,
  t: 6,
  g: 7,
  y: 8,
  h: 9,
  u: 10,
  j: 11,
  k: 12,
  o: 13,
  l: 14,
  p: 15,
  ';': 16,
  "'": 17,
};

const BLACK_OFFSETS = new Set([1, 3, 6, 8, 10, 13, 15, 18, 20, 22]);

export const VirtualSynthRack: React.FC<VirtualSynthRackProps> = ({
  track,
  isRecording,
  onUpdateTrack,
  onRecordMidiNote,
}) => {
  const [octave, setOctave] = useState(3);
  const [activeNotes, setActiveNotes] = useState<Set<number>>(new Set());
  const activeVoicesRef = useRef<Map<number, { voice: ActiveSynthVoice; startMs: number }>>(new Map());
  const pendingNotesRef = useRef<Set<number>>(new Set());

  const preset: SynthPresetId = track?.synthPreset || 'rhodes';

  const noteOn = useCallback(
    (midi: number) => {
      if (activeVoicesRef.current.has(midi) || pendingNotesRef.current.has(midi)) return;
      const ctx = audioHub.getContext();
      if (ctx.state === 'running') {
        const voice = triggerSynthNote(
          ctx,
          audioHub.getMasterInput(),
          midi,
          preset,
          ctx.currentTime + 0.005,
          undefined,
          0.82
        );
        activeVoicesRef.current.set(midi, { voice, startMs: performance.now() });
        setActiveNotes((prev) => new Set(prev).add(midi));
      } else {
        pendingNotesRef.current.add(midi);
        setActiveNotes((prev) => new Set(prev).add(midi));
        void audioHub.resumeContext().then((resumed) => {
          const stillHeld = pendingNotesRef.current.has(midi);
          pendingNotesRef.current.delete(midi);
          if (stillHeld) {
            const voice = triggerSynthNote(
              resumed,
              audioHub.getMasterInput(),
              midi,
              preset,
              resumed.currentTime + 0.005,
              undefined,
              0.82
            );
            activeVoicesRef.current.set(midi, { voice, startMs: performance.now() });
          } else {
            // Finger lifted during first-tap AudioContext unlock: play crisp short pluck
            triggerSynthNote(
              resumed,
              audioHub.getMasterInput(),
              midi,
              preset,
              resumed.currentTime + 0.005,
              0.22,
              0.82
            );
            if (isRecording) {
              onRecordMidiNote(midi, 0.22);
            }
          }
        });
      }
    },
    [preset, isRecording, onRecordMidiNote]
  );

  const noteOff = useCallback(
    (midi: number) => {
      if (pendingNotesRef.current.has(midi)) {
        pendingNotesRef.current.delete(midi);
        setActiveNotes((prev) => {
          const next = new Set(prev);
          next.delete(midi);
          return next;
        });
        return;
      }
      const entry = activeVoicesRef.current.get(midi);
      if (!entry) return;
      const ctx = audioHub.getContext();
      entry.voice.stop(ctx.currentTime);
      const durSec = Math.max(0.12, (performance.now() - entry.startMs) / 1000);
      activeVoicesRef.current.delete(midi);
      setActiveNotes((prev) => {
        const next = new Set(prev);
        next.delete(midi);
        return next;
      });
      if (isRecording) {
        onRecordMidiNote(midi, durSec);
      }
    },
    [isRecording, onRecordMidiNote]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.repeat) return;
      const offset = KEYBOARD_MAP[e.key.toLowerCase()];
      if (offset !== undefined) {
        const midi = (octave + 1) * 12 + offset;
        noteOn(midi);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const offset = KEYBOARD_MAP[e.key.toLowerCase()];
      if (offset !== undefined) {
        const midi = (octave + 1) * 12 + offset;
        noteOff(midi);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [octave, noteOn, noteOff]);

  const baseMidi = (octave + 1) * 12; // C3 = 48 when octave=3
  const keys = Array.from({ length: 24 }, (_, idx) => ({
    offset: idx,
    midi: baseMidi + idx,
    isBlack: BLACK_OFFSETS.has(idx % 24),
    label: midiToNoteName(baseMidi + idx),
  }));

  const whiteKeys = keys.filter((k) => !k.isBlack);
  const blackKeys = keys.filter((k) => k.isBlack);

  // Map each black key to its horizontal percentage position over the white keys
  const whiteIndexBefore = (offset: number) => {
    let count = 0;
    for (let i = 0; i < offset; i++) {
      if (!BLACK_OFFSETS.has(i)) count++;
    }
    return count;
  };

  return (
    <div className="p-3 sm:p-4 space-y-3 w-full max-w-full min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
        <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <span className="w-7 h-7 rounded-lg bg-[#A855F7]/20 border border-[#A855F7]/45 text-[#C084FC] inline-flex items-center justify-center shrink-0">
              <PianoKeysIcon className="w-4 h-4" />
            </span>
            <h3 className="font-display text-sm font-bold text-white">Virtual MIDI Piano &amp; Synth</h3>
          </div>
          <ProUnlockedBadge label="PRO SYNTHS UNLOCKED" />
          <select
            value={preset}
            onChange={(e) => {
              if (track) {
                onUpdateTrack(track.id, { synthPreset: e.target.value as SynthPresetId });
              }
            }}
            aria-label="Synth Preset"
            className="bg-[#080614]/85 border border-purple-400/25 rounded-full px-3.5 py-1 text-xs font-medium text-white focus:outline-none focus:border-[#00E5FF] cursor-pointer"
          >
            {SYNTH_PRESETS.map((p) => (
              <option key={p.id} value={p.id} className="bg-[#110D24]">
                {p.label}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1 bg-[#080614]/85 border border-purple-400/20 rounded-full p-0.5">
            <button
              type="button"
              onClick={() => setOctave((o) => Math.max(1, o - 1))}
              className="h-6 w-6 rounded-full text-slate-400 hover:text-white hover:bg-purple-500/20 flex items-center justify-center cursor-pointer transition-colors"
              title="Octave Down"
            >
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono-tabular text-xs text-white px-2">
              Octave C{octave}–B{octave + 1}
            </span>
            <button
              type="button"
              onClick={() => setOctave((o) => Math.min(6, o + 1))}
              className="h-6 w-6 rounded-full text-slate-400 hover:text-white hover:bg-purple-500/20 flex items-center justify-center cursor-pointer transition-colors"
              title="Octave Up"
            >
              <ChevronUp className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-400 flex-wrap">
          <Keyboard className="w-3.5 h-3.5 text-[#00E5FF]" />
          <span>Tap keys or use QWERTY (A–L, W/E/T/Y/U)</span>
          {activeNotes.size > 0 && (
            <span className="font-mono-tabular text-[#00E5FF] font-semibold ml-1">
              {Array.from(activeNotes).map(midiToNoteName).join(' ')}
            </span>
          )}
        </div>
      </div>

      {/* 2-Octave Keyboard (scrollable on narrow phones for comfortable touch width) */}
      <div className="w-full max-w-full overflow-x-auto rounded-2xl bg-[#070512]/90 border border-purple-400/20 p-2">
        <div className="relative h-36 select-none touch-none min-w-[540px] md:min-w-0 w-full flex gap-1">
          {whiteKeys.map((k) => {
            const isActive = activeNotes.has(k.midi);
            return (
              <button
                key={k.midi}
                type="button"
                onPointerDown={(e) => {
                  e.preventDefault();
                  noteOn(k.midi);
                }}
                onPointerUp={() => noteOff(k.midi)}
                onPointerCancel={() => noteOff(k.midi)}
                onPointerLeave={() => noteOff(k.midi)}
                className={`flex-1 h-full rounded-b-xl flex items-end justify-center pb-2 text-[10px] font-mono-tabular font-semibold transition-all duration-150 cursor-pointer touch-none ${
                  isActive
                    ? 'bg-gradient-to-b from-[#7AF2FF] to-[#00E5FF] text-[#06050D] shadow-[0_0_20px_rgba(0,229,255,0.55)]'
                    : 'bg-gradient-to-b from-slate-100 to-slate-300 hover:from-white hover:to-slate-200 text-slate-700'
                }`}
              >
                {k.label}
              </button>
            );
          })}

          {/* Black Keys Overlay */}
          {blackKeys.map((k) => {
            const wIdx = whiteIndexBefore(k.offset);
            const leftPct = (wIdx / whiteKeys.length) * 100;
            const widthPct = (0.62 / whiteKeys.length) * 100;
            const isActive = activeNotes.has(k.midi);
            return (
              <button
                key={k.midi}
                type="button"
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  noteOn(k.midi);
                }}
                onPointerUp={(e) => {
                  e.stopPropagation();
                  noteOff(k.midi);
                }}
                onPointerCancel={() => noteOff(k.midi)}
                onPointerLeave={() => noteOff(k.midi)}
                style={{
                  left: `calc(${leftPct}% - ${widthPct / 2}%)`,
                  width: `${widthPct}%`,
                }}
                className={`absolute top-0 h-[58%] z-10 rounded-b-xl border border-black/70 transition-all duration-150 cursor-pointer touch-none ${
                  isActive
                    ? 'bg-gradient-to-b from-[#D946EF] to-[#FF2A7A] text-white shadow-[0_0_18px_rgba(255,42,122,0.65)]'
                    : 'bg-gradient-to-b from-[#231B45] to-[#0D091D] hover:from-[#2E2359] text-slate-400'
                }`}
                aria-label={k.label}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
};
