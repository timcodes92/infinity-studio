import { createDefaultMastering } from '../audio/audioContext';
import {
  createDefaultDrumRowMuted,
  createDefaultDrumRowVolumes,
  createEmptyDrumPattern,
  getGenreGroovePattern,
} from '../audio/synthAndDrums';
import { StudioProject, StudioTrack, TrackType } from '../types/studio';

export const TRACK_COLORS = [
  '#3B82F6',
  '#38BDF8',
  '#10B981',
  '#F59E0B',
  '#EF4444',
  '#14B8A6',
];

export function makeId(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createTrack(type: TrackType, index: number, customName?: string): StudioTrack {
  const color = TRACK_COLORS[index % TRACK_COLORS.length];
  const defaultNames: Record<TrackType, string> = {
    mic: `Vocal Mic ${index + 1}`,
    drums: `Beat Maker ${index + 1}`,
    synth: `MIDI Synth ${index + 1}`,
    audio: `Audio Track ${index + 1}`,
  };

  return {
    id: makeId('trk'),
    name: customName || defaultNames[type],
    type,
    color,
    muted: false,
    solo: false,
    armed: type === 'mic',
    volume: 0.88,
    pan: 0,
    vocalFx: 'studio-clean',
    autoPitch: {
      enabled: false,
      lockToProjectKey: true,
      key: 'A',
      scale: 'Minor',
      speed: 75,
      style: 'classic',
    },
    synthPreset: 'rhodes',
    drumKit: 'afrobeats',
    drumPattern: type === 'drums' ? getGenreGroovePattern('afrobeats') : createEmptyDrumPattern(),
    drumSwing: 0.08,
    drumRowVolumes: createDefaultDrumRowVolumes(),
    drumRowMuted: createDefaultDrumRowMuted(),
    clips: [],
  };
}

export function createStarterProject(name = 'Bongo Session 01'): StudioProject {
  const bpm = 108;
  const barSec = (60 / bpm) * 4;
  const afrobeatsPattern = getGenreGroovePattern('afrobeats');

  const vocalTrack = createTrack('mic', 0, 'Lead Vocals');
  vocalTrack.autoPitch.enabled = true;
  vocalTrack.vocalFx = 'warm-radio';

  const drumTrack = createTrack('drums', 1, 'Afrobeats Drums');
  drumTrack.clips = [
    {
      id: makeId('clp'),
      name: 'Afrobeats Groove (4 Bars)',
      startSec: 0,
      offsetSec: 0,
      durationSec: barSec * 4,
      sourceDurationSec: barSec * 4,
      peaks: Array.from({ length: 64 }, (_, i) => (i % 4 === 0 ? 0.92 : i % 2 === 0 ? 0.55 : 0.25)),
      drumPattern: afrobeatsPattern,
      drumKit: 'afrobeats',
      drumSwing: drumTrack.drumSwing,
      drumRowVolumes: createDefaultDrumRowVolumes(),
      drumRowMuted: createDefaultDrumRowMuted(),
    },
  ];

  const synthTrack = createTrack('synth', 2, 'Rhodes Chords');
  const beatSec = 60 / bpm;
  // Am7 -> Fmaj7 -> Cmaj7 -> G6
  const chordProg = [
    [57, 60, 64, 67],
    [53, 57, 60, 64],
    [48, 55, 60, 64],
    [55, 59, 62, 67],
  ];
  const synthNotes = chordProg.flatMap((notes, barIdx) =>
    notes.map((midi) => ({
      id: makeId('note'),
      midi,
      startSec: barIdx * barSec,
      durationSec: beatSec * 3.5,
      velocity: 0.65,
    }))
  );
  synthTrack.clips = [
    {
      id: makeId('clp'),
      name: 'Rhodes Progression',
      startSec: 0,
      offsetSec: 0,
      durationSec: barSec * 4,
      sourceDurationSec: barSec * 4,
      peaks: Array.from({ length: 64 }, (_, i) => (i % 16 === 0 ? 0.85 : Math.max(0.2, 0.7 - (i % 16) * 0.03))),
      synthNotes,
      synthPreset: 'rhodes',
    },
  ];

  return {
    id: makeId('proj'),
    name,
    updatedAt: Date.now(),
    bpm,
    musicalKey: 'A',
    musicalScale: 'Minor',
    loopEnabled: false,
    loopStartBar: 1,
    loopEndBar: 5,
    metronomeEnabled: false,
    micLatencyMs: 0,
    tracks: [vocalTrack, drumTrack, synthTrack],
    mastering: createDefaultMastering(),
    stemData: {
      trackName: 'InfinityStudio Demo — Midnight Groove',
      detectedBpm: 108,
      detectedKey: 'A',
      detectedScale: 'Minor',
      chords: [
        { timeSec: 0, durationSec: 2.22, chord: 'Am' },
        { timeSec: 2.22, durationSec: 2.22, chord: 'F' },
        { timeSec: 4.44, durationSec: 2.22, chord: 'C' },
        { timeSec: 6.67, durationSec: 2.22, chord: 'G' },
        { timeSec: 8.89, durationSec: 2.22, chord: 'Am' },
        { timeSec: 11.11, durationSec: 2.22, chord: 'F' },
        { timeSec: 13.33, durationSec: 2.22, chord: 'C' },
        { timeSec: 15.56, durationSec: 2.22, chord: 'G' },
      ],
      lyrics: `[00:00] Midnight echoes across the studio floor\n[00:04] Bassline heavy, knocking down the door\n[00:09] Four stems spinning, every frequency clear\n[00:13] Turn the dial up, nothing left to fear`,
    },
  };
}
