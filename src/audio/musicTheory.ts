import { MusicalKey, MusicalScale } from '../types/studio';

export const MUSICAL_KEYS: MusicalKey[] = [
  'C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B',
];

export const MUSICAL_SCALES: MusicalScale[] = [
  'Major', 'Minor', 'Dorian', 'Mixolydian', 'Pentatonic',
];

const SCALE_INTERVALS: Record<MusicalScale, number[]> = {
  Major: [0, 2, 4, 5, 7, 9, 11],
  Minor: [0, 2, 3, 5, 7, 8, 10],
  Dorian: [0, 2, 3, 5, 7, 9, 10],
  Mixolydian: [0, 2, 4, 5, 7, 9, 10],
  Pentatonic: [0, 2, 4, 7, 9],
};

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function freqToMidi(freq: number): number {
  return 69 + 12 * Math.log2(freq / 440);
}

export function midiToNoteName(midi: number): string {
  const rounded = Math.round(midi);
  const name = MUSICAL_KEYS[((rounded % 12) + 12) % 12];
  const octave = Math.floor(rounded / 12) - 1;
  return `${name}${octave}`;
}

export function getScalePitchClasses(key: MusicalKey, scale: MusicalScale): number[] {
  const root = MUSICAL_KEYS.indexOf(key);
  const intervals = SCALE_INTERVALS[scale];
  return intervals.map((i) => (root + i) % 12);
}

export function snapMidiToScale(midiFloat: number, key: MusicalKey, scale: MusicalScale): number {
  const pitchClasses = getScalePitchClasses(key, scale);
  const baseMidi = Math.round(midiFloat);
  let bestMidi = baseMidi;
  let bestDist = Infinity;

  for (let offset = -4; offset <= 4; offset++) {
    const candidate = baseMidi + offset;
    const pc = ((candidate % 12) + 12) % 12;
    if (pitchClasses.includes(pc)) {
      const dist = Math.abs(candidate - midiFloat);
      if (dist < bestDist) {
        bestDist = dist;
        bestMidi = candidate;
      }
    }
  }
  return bestMidi;
}

export function transposeKey(key: MusicalKey, semitones: number): MusicalKey {
  const idx = MUSICAL_KEYS.indexOf(key);
  const next = (((idx + semitones) % 12) + 12) % 12;
  return MUSICAL_KEYS[next];
}

export function formatBarsBeatsTime(seconds: number, bpm: number): {
  barsBeats: string;
  timeStr: string;
} {
  const safeSec = Math.max(0, seconds);
  const beatsPerSec = bpm / 60;
  const totalBeats = safeSec * beatsPerSec;
  const bar = Math.floor(totalBeats / 4) + 1;
  const beat = Math.floor(totalBeats % 4) + 1;
  const sub = Math.floor((totalBeats % 1) * 100);

  const mins = Math.floor(safeSec / 60);
  const secs = Math.floor(safeSec % 60);
  const cs = Math.floor((safeSec % 1) * 100);

  return {
    barsBeats: `${String(bar).padStart(3, '0')}:${beat}:${String(sub).padStart(2, '0')}`,
    timeStr: `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`,
  };
}

export function computeWaveformPeaks(buffer: AudioBuffer, targetBuckets = 320): number[] {
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : ch0;
  const len = ch0.length;
  const step = Math.max(1, Math.floor(len / targetBuckets));
  const peaks: number[] = [];

  for (let i = 0; i < targetBuckets; i++) {
    const start = i * step;
    const end = Math.min(len, start + step);
    let max = 0;
    let sumSq = 0;
    let samples = 0;
    const stride = Math.max(1, Math.floor((end - start) / 96));
    for (let j = start; j < end; j += stride) {
      const val = Math.max(Math.abs(ch0[j]), Math.abs(ch1[j]));
      if (val > max) max = val;
      sumSq += val * val;
      samples += 1;
    }
    const rms = samples > 0 ? Math.sqrt(sumSq / samples) : 0;
    const dynamic = max * 0.68 + Math.min(1, rms * 1.75) * 0.32;
    peaks.push(Math.min(1, dynamic));
  }
  return peaks;
}
