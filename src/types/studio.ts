export type StudioMode = 'studio' | 'stems' | 'projects';

export type MusicalKey = 'C' | 'C#' | 'D' | 'D#' | 'E' | 'F' | 'F#' | 'G' | 'G#' | 'A' | 'A#' | 'B';
export type MusicalScale = 'Major' | 'Minor' | 'Dorian' | 'Mixolydian' | 'Pentatonic';

export type TrackType = 'mic' | 'drums' | 'synth' | 'audio';

export type DrumKitId = 'afrobeats' | 'amapiano' | 'trap' | 'drill' | 'grime' | 'hiphop';
export type DrumRowId = 'kick' | '808' | 'snare' | 'logdrum' | 'hihat' | 'clap' | 'rimshot' | 'stabs';
export type BeatPresetId = 'grime-drop' | 'edit-stutter' | 'sub-heavy';

export type SynthPresetId = 'grand-piano' | 'rhodes' | '808-sub' | 'warm-pad' | 'lead-synth';

export type AutoPitchStyle = 'classic' | 'modern-rap' | 'duet' | 'robot';
export type VocalFxChainId =
  | 'studio-clean'
  | 'warm-radio'
  | 'heavy-reverb'
  | 'slapback-delay'
  | 'telephone-lofi'
  | 'stereo-widener';

export interface AutoPitchSettings {
  enabled: boolean;
  lockToProjectKey: boolean;
  key: MusicalKey;
  scale: MusicalScale;
  speed: number; // 0 - 100
  style: AutoPitchStyle;
}

export interface SynthNoteEvent {
  id: string;
  midi: number;
  startSec: number;
  durationSec: number;
  velocity: number;
}

export interface AudioClip {
  id: string;
  name: string;
  startSec: number;
  offsetSec: number; // trim start inside source buffer
  durationSec: number; // visible duration on timeline
  sourceDurationSec: number;
  audioBlobId?: string; // reference into session/project audio buffer pool
  peaks: number[]; // normalized 0..1 peak envelope
  synthNotes?: SynthNoteEvent[];
  synthPreset?: SynthPresetId;
  drumPattern?: Record<DrumRowId, boolean[]>;
  drumKit?: DrumKitId;
  drumSwing?: number;
  drumRowVolumes?: Partial<Record<DrumRowId, number>>;
  drumRowMuted?: Partial<Record<DrumRowId, boolean>>;
  drumPreset?: BeatPresetId;
  drumHatRolls?: boolean[];
  drumStepVelocities?: Partial<Record<DrumRowId, number[]>>;
  drumDropFxEnabled?: boolean;
  drum808GlideSteps?: number[];
}

export interface StudioTrack {
  id: string;
  name: string;
  type: TrackType;
  color: string;
  muted: boolean;
  solo: boolean;
  armed: boolean;
  volume: number; // 0 to 1.25
  pan: number; // -1 to 1
  vocalFx: VocalFxChainId;
  autoPitch: AutoPitchSettings;
  synthPreset: SynthPresetId;
  drumKit: DrumKitId;
  drumPattern: Record<DrumRowId, boolean[]>;
  drumSwing: number; // 0 to 0.4
  drumRowVolumes?: Partial<Record<DrumRowId, number>>;
  drumRowMuted?: Partial<Record<DrumRowId, boolean>>;
  drumPreset?: BeatPresetId;
  drumHatRolls?: boolean[];
  drumStepVelocities?: Partial<Record<DrumRowId, number[]>>;
  drumDropFxEnabled?: boolean;
  drum808GlideSteps?: number[];
  drumCustomSampleNames?: Partial<Record<DrumRowId, string>>;
  clips: AudioClip[];
}

export type MasteringPresetId = 'universal' | 'fire' | 'clarity' | 'tape';

export interface MasteringSettings {
  preset: MasteringPresetId;
  bypass: boolean;
  eqLowGainDb: number; // -12 to +15 (110Hz Bass Boost Lowshelf)
  eqLowFreq: number; // 110Hz default
  eqMidGainDb: number; // -12 to +12
  eqMidFreq: number; // 300 to 4000
  eqMidQ: number; // 0.5 to 4
  eqHighGainDb: number; // -12 to +12
  eqHighFreq: number; // 3000 to 14000
  compThresholdDb: number; // -40 to 0
  compRatio: number; // 1 to 12
  compAttackMs: number; // 1 to 100
  compReleaseMs: number; // 30 to 500
  stereoWidth: number; // 0 to 200 (%)
  limiterCeilingDb: number; // -6 to -0.1
  limiterDriveDb: number; // 0 to 12
}

export interface ChordEvent {
  timeSec: number;
  durationSec: number;
  chord: string;
}

export type SixStemKey = 'vocals' | 'bass' | 'drums' | 'melody' | 'percussion' | 'backing';

export interface StemMixerData {
  trackName: string;
  audioBlobId?: string;
  detectedBpm: number;
  detectedKey: MusicalKey;
  detectedScale: MusicalScale;
  chords: ChordEvent[];
  lyrics: string;
  stemVol?: Record<SixStemKey, number>;
  stemMute?: Record<SixStemKey, boolean>;
  stemSolo?: Record<SixStemKey, boolean>;
  pitchSemitones?: number;
  playbackSpeed?: number;
  preservePitch?: boolean;
}

export interface SharedTrackEntry {
  id: string;
  name: string;
  fileName: string;
  durationSec: number;
  bpm: number;
  musicalKey: MusicalKey;
  musicalScale: MusicalScale;
  peaks: number[];
  addedAt: number;
}

export interface StudioProject {
  id: string;
  name: string;
  updatedAt: number;
  bpm: number;
  musicalKey: MusicalKey;
  musicalScale: MusicalScale;
  loopEnabled: boolean;
  loopStartBar: number;
  loopEndBar: number;
  metronomeEnabled: boolean;
  micLatencyMs: number;
  tracks: StudioTrack[];
  mastering: MasteringSettings;
  stemData: StemMixerData;
}
