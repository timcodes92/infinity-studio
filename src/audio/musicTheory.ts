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

export function computeWaveformSlicePeaks(
  buffer: AudioBuffer,
  offsetSec = 0,
  durationSec?: number,
  targetBuckets = 420
): number[] {
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : ch0;
  const totalLen = ch0.length;
  if (totalLen === 0 || targetBuckets <= 0) return [];

  const sr = buffer.sampleRate || 44100;
  const startSample = Math.max(0, Math.min(totalLen - 1, Math.floor(offsetSec * sr)));
  const spanSamples =
    durationSec && durationSec > 0
      ? Math.min(totalLen - startSample, Math.max(1, Math.floor(durationSec * sr)))
      : totalLen - startSample;

  const buckets = Math.max(16, Math.min(1200, Math.round(targetBuckets)));
  const step = Math.max(1, spanSamples / buckets);
  const raw: number[] = [];
  let maxObserved = 0;

  for (let i = 0; i < buckets; i++) {
    const s = startSample + Math.floor(i * step);
    const e = Math.min(startSample + spanSamples, Math.max(s + 1, startSample + Math.floor((i + 1) * step)));
    let max = 0;
    let sumSq = 0;
    let count = 0;
    const stride = Math.max(1, Math.floor((e - s) / 64));
    for (let j = s; j < e; j += stride) {
      const val = Math.max(Math.abs(ch0[j]), Math.abs(ch1[j]));
      if (val > max) max = val;
      sumSq += val * val;
      count += 1;
    }
    const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
    // Blend transient peak + RMS energy so loud hits punch up and quiet breaks drop down
    const combined = max * 0.54 + Math.min(1, rms * 1.45) * 0.46;
    if (combined > maxObserved) maxObserved = combined;
    raw.push(combined);
  }

  // Normalize gentle/quiet takes and expand dynamic contrast between peaks and valleys
  const gain = maxObserved > 0.015 ? Math.min(3.5, 0.96 / maxObserved) : 1;
  return raw.map((v) => {
    const normalized = Math.max(0, Math.min(1, v * gain));
    return Math.pow(normalized, 1.32);
  });
}

export function computeWaveformPeaks(buffer: AudioBuffer, targetBuckets = 480): number[] {
  return computeWaveformSlicePeaks(buffer, 0, buffer.duration, targetBuckets);
}

const audioBufferGainCache = new WeakMap<AudioBuffer, number>();

export function getAudioBufferPeakGain(buffer: AudioBuffer): number {
  const cached = audioBufferGainCache.get(buffer);
  if (cached !== undefined) return cached;

  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : ch0;
  const len = ch0.length;
  if (len === 0) return 1;

  const stride = Math.max(1, Math.floor(len / 4096));
  let maxVal = 0;
  for (let i = 0; i < len; i += stride) {
    const v = Math.max(Math.abs(ch0[i]), Math.abs(ch1[i]));
    if (v > maxVal) maxVal = v;
  }

  const gain = maxVal > 0.015 ? Math.min(3.2, 0.96 / maxVal) : 1;
  audioBufferGainCache.set(buffer, gain);
  return gain;
}

export function computeDrumClipPeaks(
  drumPattern: Record<string, boolean[]> | undefined,
  durationSec: number,
  bpm: number,
  drumRowVolumes?: Partial<Record<string, number>>,
  drumRowMuted?: Partial<Record<string, boolean>>,
  buckets = 192
): number[] {
  const safeBuckets = Math.max(32, Math.min(600, Math.round(buckets)));
  const safeDur = Math.max(0.25, durationSec);
  const stepSec = 60 / Math.max(40, bpm) / 4;
  const totalSteps = Math.max(1, Math.ceil(safeDur / stepSec));
  const out = new Array<number>(safeBuckets).fill(0.03);

  if (!drumPattern) return out;

  const rowWeights: Record<string, { weight: number; decaySec: number }> = {
    kick: { weight: 0.95, decaySec: 0.17 },
    '808': { weight: 0.92, decaySec: 0.28 },
    logdrum: { weight: 0.9, decaySec: 0.22 },
    snare: { weight: 0.85, decaySec: 0.14 },
    clap: { weight: 0.78, decaySec: 0.13 },
    rimshot: { weight: 0.72, decaySec: 0.08 },
    stabs: { weight: 0.88, decaySec: 0.24 },
    hihat: { weight: 0.45, decaySec: 0.06 },
  };

  for (let stepIdx = 0; stepIdx < totalSteps; stepIdx++) {
    const patIdx = stepIdx % 16;
    const hitStartSec = stepIdx * stepSec;
    if (hitStartSec >= safeDur) break;

    let stepEnergy = 0;
    let maxDecay = 0.08;
    for (const [rowId, steps] of Object.entries(drumPattern)) {
      if (!steps || !steps[patIdx]) continue;
      if (drumRowMuted?.[rowId]) continue;
      const vol = drumRowVolumes?.[rowId] ?? 1;
      if (vol <= 0.02) continue;
      const meta = rowWeights[rowId] || { weight: 0.6, decaySec: 0.12 };
      stepEnergy += meta.weight * Math.min(1.2, vol);
      if (meta.decaySec > maxDecay) maxDecay = meta.decaySec;
    }

    if (stepEnergy <= 0) continue;
    const peakAmp = Math.min(1, 0.25 + stepEnergy * 0.52);
    const hitEndSec = Math.min(safeDur, hitStartSec + maxDecay);
    const bStart = Math.max(0, Math.floor((hitStartSec / safeDur) * safeBuckets));
    const bEnd = Math.min(safeBuckets - 1, Math.ceil((hitEndSec / safeDur) * safeBuckets));

    for (let b = bStart; b <= bEnd; b++) {
      const bSec = ((b + 0.5) / safeBuckets) * safeDur;
      const dt = Math.max(0, bSec - hitStartSec);
      const env = Math.exp(-dt / Math.max(0.03, maxDecay * 0.45));
      const val = peakAmp * env;
      if (val > out[b]) out[b] = val;
    }
  }

  return out;
}

export function computeSynthClipPeaks(
  synthNotes: { startSec: number; durationSec: number; velocity: number }[] | undefined,
  durationSec: number,
  buckets = 192
): number[] {
  const safeBuckets = Math.max(32, Math.min(600, Math.round(buckets)));
  const safeDur = Math.max(0.25, durationSec);
  const out = new Array<number>(safeBuckets).fill(0.03);

  if (!synthNotes || synthNotes.length === 0) return out;

  for (const note of synthNotes) {
    const start = Math.max(0, note.startSec);
    const dur = Math.max(0.08, note.durationSec);
    const end = Math.min(safeDur, start + dur);
    if (start >= safeDur) continue;

    const vel = Math.max(0.15, Math.min(1, note.velocity || 0.7));
    const bStart = Math.max(0, Math.floor((start / safeDur) * safeBuckets));
    const bEnd = Math.min(safeBuckets - 1, Math.ceil((end / safeDur) * safeBuckets));

    for (let b = bStart; b <= bEnd; b++) {
      const bSec = ((b + 0.5) / safeBuckets) * safeDur;
      const localProgress = Math.max(0, Math.min(1, (bSec - start) / dur));
      // Crisp piano/synth attack transient followed by natural sustain/release decay
      const attack = localProgress < 0.06 ? localProgress / 0.06 : 1;
      const decay = Math.exp(-localProgress * 2.1);
      const amp = Math.min(1, vel * (0.28 + 0.72 * attack * decay));
      out[b] = Math.min(1, Math.max(out[b], amp) + (out[b] > 0.05 ? amp * 0.14 : 0));
    }
  }

  return out;
}
