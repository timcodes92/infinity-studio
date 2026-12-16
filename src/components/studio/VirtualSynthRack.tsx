import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Keyboard, Layers, RotateCcw, Sparkles } from 'lucide-react';
import { audioHub, CHANNEL_HEADROOM_GAIN } from '../../audio/audioContext';
import { makeId } from '../../audio/defaultProject';
import { midiToNoteName, MUSICAL_KEYS } from '../../audio/musicTheory';
import { ActiveSynthVoice, SYNTH_PRESETS, triggerSynthNote } from '../../audio/synthAndDrums';
import { MusicalKey, MusicalScale, StudioTrack, SynthNoteEvent, SynthPresetId } from '../../types/studio';
import { PianoKeysIcon } from '../BandLabIcons';
import { ProUnlockedBadge } from '../ProUnlockedBadge';

interface VirtualSynthRackProps {
  track: StudioTrack | undefined;
  bpm: number;
  musicalKey: MusicalKey;
  musicalScale: MusicalScale;
  isRecording: boolean;
  onUpdateTrack: (trackId: string, patch: Partial<StudioTrack>) => void;
  onRecordMidiNote: (midi: number, durationSec: number) => void;
  onSyncSynthPhrase: (trackId: string, notes: SynthNoteEvent[], totalSec: number, label?: string) => void;
  onCommitSynthClip: (trackId: string, notes: SynthNoteEvent[], totalSec: number, label: string) => void;
  onClearSynthClips: (trackId: string) => void;
  onEnsureSynthTrack: () => StudioTrack;
  onRegisterFlushHeldNotes?: (flushFn: () => void) => void;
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

function buildDiatonicChordNotes(
  musicalKey: MusicalKey,
  musicalScale: MusicalScale,
  bpm: number,
  octave: number
): { notes: SynthNoteEvent[]; totalSec: number; label: string } {
  const keyIdx = Math.max(0, MUSICAL_KEYS.indexOf(musicalKey));
  const rootMidi = (octave + 1) * 12 + keyIdx;
  const barSec = (60 / Math.max(40, bpm)) * 4;
  const beatSec = 60 / Math.max(40, bpm);
  const isMinorMode =
    musicalScale === 'Minor' || musicalScale === 'Dorian' || musicalScale === 'Pentatonic';
  const degrees = isMinorMode
    ? [
        [0, 3, 7, 10],
        [-4, 0, 3, 7],
        [-9, -5, -2, 3],
        [-5, -2, 2, 7],
      ]
    : [
        [0, 4, 7, 11],
        [-3, 0, 4, 7],
        [-7, -3, 0, 4],
        [-5, -1, 2, 7],
      ];

  const notes: SynthNoteEvent[] = [];
  degrees.forEach((intervals, barIdx) => {
    const barStart = barIdx * barSec;
    intervals.forEach((semi) => {
      notes.push({
        id: makeId('note'),
        midi: Math.max(36, Math.min(84, rootMidi + semi)),
        startSec: barStart,
        durationSec: beatSec * 3.4,
        velocity: 0.65,
      });
    });
  });

  return {
    notes,
    totalSec: barSec * 4,
    label: `${musicalKey} ${musicalScale} Keys`,
  };
}

export const VirtualSynthRack: React.FC<VirtualSynthRackProps> = ({
  track,
  bpm,
  musicalKey,
  musicalScale,
  isRecording,
  onUpdateTrack,
  onRecordMidiNote,
  onSyncSynthPhrase,
  onCommitSynthClip,
  onClearSynthClips,
  onEnsureSynthTrack,
  onRegisterFlushHeldNotes,
}) => {
  const [octave, setOctave] = useState(3);
  const [activeNotes, setActiveNotes] = useState<Set<number>>(new Set());
  const [sentFeedback, setSentFeedback] = useState(false);
  const [capturedCount, setCapturedCount] = useState(0);

  const activeVoicesRef = useRef<Map<number, { voice: ActiveSynthVoice; startMs: number }>>(new Map());
  const pendingNotesRef = useRef<Set<number>>(new Set());
  const phraseStartMsRef = useRef<number>(0);
  const lastNoteMsRef = useRef<number>(0);
  const phraseNotesRef = useRef<SynthNoteEvent[]>([]);
  const sentTimerRef = useRef<number | null>(null);
  const trackRef = useRef(track);
  trackRef.current = track;

  const preset: SynthPresetId = track?.synthPreset || 'rhodes';

  useEffect(() => {
    return () => {
      if (sentTimerRef.current) window.clearTimeout(sentTimerRef.current);
    };
  }, []);

  const getAuditionVelocity = useCallback(() => {
    const tr = trackRef.current;
    if (!tr) return CHANNEL_HEADROOM_GAIN * 1.1;
    if (tr.muted) return 0;
    return Math.min(1.15, tr.volume) * CHANNEL_HEADROOM_GAIN * 1.15;
  }, []);

  const appendPhraseNote = useCallback(
    (midi: number, startMs: number, durSec: number) => {
      const tr = trackRef.current || onEnsureSynthTrack();
      if (phraseNotesRef.current.length === 0 || startMs - lastNoteMsRef.current > 6000) {
        phraseNotesRef.current = [];
        phraseStartMsRef.current = startMs;
      }
      lastNoteMsRef.current = startMs;
      const relStart = Math.max(0, (startMs - phraseStartMsRef.current) / 1000);
      phraseNotesRef.current.push({
        id: makeId('note'),
        midi,
        startSec: relStart,
        durationSec: Math.max(0.14, durSec),
        velocity: 0.78,
      });
      setCapturedCount(phraseNotesRef.current.length);

      const barSec = (60 / Math.max(40, bpm)) * 4;
      const rawEnd = Math.max(
        ...phraseNotesRef.current.map((n) => n.startSec + n.durationSec),
        barSec
      );
      const snappedBars = Math.max(1, Math.ceil(rawEnd / barSec));
      onSyncSynthPhrase(
        tr.id,
        [...phraseNotesRef.current],
        snappedBars * barSec,
        `Piano Phrase (${SYNTH_PRESETS.find((p) => p.id === (tr.synthPreset || preset))?.label || 'Keys'})`
      );
    },
    [bpm, onEnsureSynthTrack, onSyncSynthPhrase, preset]
  );

  const noteOn = useCallback(
    (midi: number) => {
      if (activeVoicesRef.current.has(midi) || pendingNotesRef.current.has(midi)) return;
      const vel = getAuditionVelocity();
      const ctx = audioHub.getContext();
      if (ctx.state === 'running') {
        const startMs = performance.now();
        if (vel > 0.002) {
          const voice = triggerSynthNote(
            ctx,
            audioHub.getMasterInput(),
            midi,
            preset,
            ctx.currentTime + 0.005,
            undefined,
            vel
          );
          activeVoicesRef.current.set(midi, { voice, startMs });
        } else {
          activeVoicesRef.current.set(midi, { voice: { stop: () => {} }, startMs });
        }
        setActiveNotes((prev) => new Set(prev).add(midi));
      } else {
        pendingNotesRef.current.add(midi);
        setActiveNotes((prev) => new Set(prev).add(midi));
        void audioHub.resumeContext().then((resumed) => {
          const stillHeld = pendingNotesRef.current.has(midi);
          pendingNotesRef.current.delete(midi);
          const nowMs = performance.now();
          const currentVel = getAuditionVelocity();
          if (stillHeld) {
            if (currentVel > 0.002) {
              const voice = triggerSynthNote(
                resumed,
                audioHub.getMasterInput(),
                midi,
                preset,
                resumed.currentTime + 0.005,
                undefined,
                currentVel
              );
              activeVoicesRef.current.set(midi, { voice, startMs: nowMs });
            } else {
              activeVoicesRef.current.set(midi, { voice: { stop: () => {} }, startMs: nowMs });
            }
          } else {
            if (currentVel > 0.002) {
              triggerSynthNote(
                resumed,
                audioHub.getMasterInput(),
                midi,
                preset,
                resumed.currentTime + 0.005,
                0.22,
                currentVel
              );
            }
            if (isRecording) {
              onRecordMidiNote(midi, 0.22);
            } else {
              appendPhraseNote(midi, nowMs, 0.22);
            }
          }
        });
      }
    },
    [appendPhraseNote, getAuditionVelocity, isRecording, onRecordMidiNote, preset]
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
      } else {
        appendPhraseNote(midi, entry.startMs, durSec);
      }
    },
    [appendPhraseNote, isRecording, onRecordMidiNote]
  );

  const flushHeldNotes = useCallback(() => {
    const held = Array.from(activeVoicesRef.current.keys());
    held.forEach((m) => noteOff(m));
  }, [noteOff]);

  useEffect(() => {
    onRegisterFlushHeldNotes?.(flushHeldNotes);
  }, [flushHeldNotes, onRegisterFlushHeldNotes]);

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

  const handleLoadKeyChords = () => {
    const targetTrack = trackRef.current || onEnsureSynthTrack();
    const { notes, totalSec, label } = buildDiatonicChordNotes(
      musicalKey,
      musicalScale,
      bpm,
      octave
    );
    phraseNotesRef.current = notes;
    phraseStartMsRef.current = performance.now();
    lastNoteMsRef.current = performance.now();
    setCapturedCount(notes.length);
    onSyncSynthPhrase(targetTrack.id, notes, totalSec, label);

    // Audition the opening chord softly
    const vel = getAuditionVelocity();
    if (vel > 0.002) {
      void audioHub.resumeContext().then((ctx) => {
        notes
          .filter((n) => n.startSec === 0)
          .forEach((n) => {
            triggerSynthNote(
              ctx,
              audioHub.getMasterInput(),
              n.midi,
              targetTrack.synthPreset || preset,
              ctx.currentTime + 0.01,
              0.55,
              vel * 0.72
            );
          });
      });
    }
  };

  const handleClearPiano = () => {
    phraseNotesRef.current = [];
    setCapturedCount(0);
    if (trackRef.current) {
      onClearSynthClips(trackRef.current.id);
    }
  };

  const handleAddClipToTimeline = () => {
    const targetTrack = trackRef.current || onEnsureSynthTrack();
    const barSec = (60 / Math.max(40, bpm)) * 4;
    let notes = phraseNotesRef.current;
    let totalSec = barSec * 4;
    let label = `Piano 4-Bar (${targetTrack.synthPreset || preset})`;

    if (notes.length === 0) {
      const existingClip = targetTrack.clips.find((c) => c.synthNotes && c.synthNotes.length > 0);
      if (existingClip?.synthNotes?.length) {
        notes = existingClip.synthNotes;
        totalSec = existingClip.durationSec;
        label = existingClip.name;
      } else {
        const built = buildDiatonicChordNotes(musicalKey, musicalScale, bpm, octave);
        notes = built.notes;
        totalSec = built.totalSec;
        label = built.label;
      }
    } else {
      const phraseLen = Math.max(...notes.map((n) => n.startSec + n.durationSec), barSec);
      const unitBars = Math.max(1, Math.ceil(phraseLen / barSec));
      const unitSec = unitBars * barSec;
      const looped: SynthNoteEvent[] = [];
      const reps = Math.max(1, Math.floor((barSec * 4) / unitSec));
      for (let r = 0; r < reps; r++) {
        notes.forEach((n) => {
          looped.push({
            ...n,
            id: makeId('note'),
            startSec: n.startSec + r * unitSec,
          });
        });
      }
      notes = looped;
      totalSec = Math.max(barSec * 4, unitSec);
    }

    onCommitSynthClip(targetTrack.id, notes, totalSec, label);
    setSentFeedback(true);
    if (sentTimerRef.current) window.clearTimeout(sentTimerRef.current);
    sentTimerRef.current = window.setTimeout(() => setSentFeedback(false), 1600);
  };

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

  const savedClipNotesCount =
    track?.clips.reduce((sum, c) => sum + (c.synthNotes?.length || 0), 0) || 0;

  return (
    <div className="p-3 sm:p-4 space-y-3 w-full max-w-full min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
        <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <span className="w-7 h-7 rounded-lg bg-amber-400/15 border border-amber-400/40 text-amber-400 inline-flex items-center justify-center shrink-0">
              <PianoKeysIcon className="w-4 h-4" />
            </span>
            <h3 className="font-display text-sm font-bold text-white">Virtual MIDI Piano &amp; Synth</h3>
          </div>
          <ProUnlockedBadge label="AUTO-SYNCED TO PLAY & SAVE" />
          <select
            value={preset}
            onChange={(e) => {
              const targetTrack = track || onEnsureSynthTrack();
              onUpdateTrack(targetTrack.id, { synthPreset: e.target.value as SynthPresetId });
            }}
            aria-label="Synth Preset"
            className="bg-[#18181D] border border-[#26262E] rounded-lg px-3 py-1 text-xs font-medium text-white focus:outline-none focus:border-[#00E5FF] cursor-pointer"
          >
            {SYNTH_PRESETS.map((p) => (
              <option key={p.id} value={p.id} className="bg-[#111115]">
                {p.label}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1 bg-[#18181D] border border-[#26262E] rounded-lg p-0.5">
            <button
              type="button"
              onClick={() => setOctave((o) => Math.max(1, o - 1))}
              className="h-6 w-6 rounded-md text-zinc-400 hover:text-white hover:bg-[#222229] flex items-center justify-center cursor-pointer"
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
              className="h-6 w-6 rounded-md text-zinc-400 hover:text-white hover:bg-[#222229] flex items-center justify-center cursor-pointer"
              title="Octave Up"
            >
              <ChevronUp className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={handleLoadKeyChords}
            className="px-3 py-1.5 rounded-lg bg-[#18181D] hover:bg-[#222229] border border-[#26262E] text-xs font-medium text-zinc-100 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-400" />
            <span>Load {musicalKey} {musicalScale} Chords</span>
          </button>
          <button
            type="button"
            onClick={handleClearPiano}
            className="px-3 py-1.5 rounded-lg bg-[#18181D] hover:bg-[#222229] border border-[#26262E] text-xs font-medium text-zinc-300 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Clear</span>
          </button>
          <button
            type="button"
            onClick={handleAddClipToTimeline}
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

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
        <div className="flex items-center gap-2 flex-wrap">
          <Keyboard className="w-3.5 h-3.5 text-[#00E5FF]" />
          <span>Tap keys or play QWERTY (A–L) — auto-saved to your Piano track on timeline</span>
          {activeNotes.size > 0 && (
            <span className="font-mono-tabular text-[#00E5FF] font-semibold">
              {Array.from(activeNotes).map(midiToNoteName).join(' ')}
            </span>
          )}
        </div>
        {(savedClipNotesCount > 0 || capturedCount > 0) && (
          <span className="font-mono-tabular text-[11px] text-emerald-400 font-semibold">
            {savedClipNotesCount > 0
              ? `${savedClipNotesCount} note${savedClipNotesCount === 1 ? '' : 's'} synced on "${track?.name || 'Piano'}"`
              : `${capturedCount} notes ready`}
          </span>
        )}
      </div>

      {/* 2-Octave Keyboard (scrollable on narrow phones for comfortable touch width) */}
      <div className="w-full max-w-full overflow-x-auto rounded-2xl bg-[#09090B] border border-[#26262E] p-2">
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
                className={`flex-1 h-full rounded-b-xl flex items-end justify-center pb-2 text-[10px] font-mono-tabular font-semibold transition-colors cursor-pointer touch-none ${
                  isActive
                    ? 'bg-[#00E5FF] text-[#09090B]'
                    : 'bg-zinc-200 hover:bg-white text-zinc-700'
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
                className={`absolute top-0 h-[58%] z-10 rounded-b-xl border border-black transition-colors cursor-pointer touch-none ${
                  isActive
                    ? 'bg-[#F12C4C] text-white'
                    : 'bg-[#18181D] hover:bg-[#24242C] text-zinc-400'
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
