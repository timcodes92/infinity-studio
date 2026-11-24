import { ChordEvent, MusicalKey, MusicalScale } from '../types/studio';
import { MUSICAL_KEYS } from './musicTheory';
import { triggerDrumHit, triggerSynthNote } from './synthAndDrums';

const PITCH_SHIFTER_WORKLET = `
class GranularPitchProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.bufSize = 4096;
    this.ringL = new Float32Array(this.bufSize);
    this.ringR = new Float32Array(this.bufSize);
    this.writeIdx = 0;
    this.grainSize = 1536;
    this.phase0 = 0;
    this.semitones = 0;

    this.port.onmessage = (e) => {
      if (e.data.semitones !== undefined) {
        this.semitones = e.data.semitones;
      }
    };
  }

  readRing(ring, delaySamples) {
    let idx = this.writeIdx - delaySamples;
    while (idx < 0) idx += this.bufSize;
    idx %= this.bufSize;
    const i0 = Math.floor(idx);
    const i1 = (i0 + 1) % this.bufSize;
    const frac = idx - i0;
    return ring[i0] * (1 - frac) + ring[i1] * frac;
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !input[0] || !output || !output[0]) return true;

    const inL = input[0];
    const inR = input[1] || input[0];
    const outL = output[0];
    const outR = output[1] || output[0];
    const ratio = Math.pow(2, this.semitones / 12);

    for (let i = 0; i < inL.length; i++) {
      this.ringL[this.writeIdx] = inL[i];
      this.ringR[this.writeIdx] = inR[i];
      this.writeIdx = (this.writeIdx + 1) % this.bufSize;

      if (Math.abs(this.semitones) < 0.05) {
        outL[i] = inL[i];
        outR[i] = inR[i];
        continue;
      }

      const freqShift = (1 - ratio) / (this.grainSize / sampleRate);
      this.phase0 = (this.phase0 + freqShift / sampleRate + 10) % 1;
      const phase1 = (this.phase0 + 0.5) % 1;

      const d0 = this.phase0 * this.grainSize + 32;
      const d1 = phase1 * this.grainSize + 32;
      const w0 = 0.5 * (1 - Math.cos(2 * Math.PI * this.phase0));
      const w1 = 0.5 * (1 - Math.cos(2 * Math.PI * phase1));

      outL[i] = this.readRing(this.ringL, d0) * w0 + this.readRing(this.ringL, d1) * w1;
      outR[i] = this.readRing(this.ringR, d0) * w0 + this.readRing(this.ringR, d1) * w1;
    }
    return true;
  }
}
registerProcessor('granular-pitch-processor', GranularPitchProcessor);
`;

const registeredStemContexts = new WeakSet<BaseAudioContext>();

export async function ensureStemPitchWorklet(ctx: AudioContext): Promise<void> {
  if (registeredStemContexts.has(ctx)) return;
  const blob = new Blob([PITCH_SHIFTER_WORKLET], { type: 'application/javascript' });
  const url = URL.createObjectURL(blob);
  try {
    await ctx.audioWorklet.addModule(url);
    registeredStemContexts.add(ctx);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export interface FourStemGraph {
  input: GainNode;
  output: GainNode;
  vocalsGain: GainNode;
  drumsGain: GainNode;
  bassGain: GainNode;
  otherGain: GainNode;
  analysers: {
    vocals: AnalyserNode;
    drums: AnalyserNode;
    bass: AnalyserNode;
    other: AnalyserNode;
  };
  pitchNode: AudioWorkletNode | null;
  setPitchSemitones: (semitones: number) => void;
  setStemLevels: (levels: Record<'vocals' | 'drums' | 'bass' | 'other', number>) => void;
  dispose: () => void;
}

export function buildFourStemGraph(ctx: AudioContext, pitchNode: AudioWorkletNode | null): FourStemGraph {
  const input = ctx.createGain();
  const output = ctx.createGain();

  const splitter = ctx.createChannelSplitter(2);

  // Mid = (L + R) * 0.5, Side = (L - R) * 0.5
  const midSum = ctx.createGain();
  const lToMid = ctx.createGain();
  const rToMid = ctx.createGain();
  lToMid.gain.value = 0.5;
  rToMid.gain.value = 0.5;

  const sideSum = ctx.createGain();
  const lToSide = ctx.createGain();
  const rToSide = ctx.createGain();
  lToSide.gain.value = 0.65;
  rToSide.gain.value = -0.65;

  // 1. BASS STEM: 4th-order lowpass at 210 Hz from Mid
  const bassLp1 = ctx.createBiquadFilter();
  bassLp1.type = 'lowpass';
  bassLp1.frequency.value = 210;
  bassLp1.Q.value = 0.7;
  const bassLp2 = ctx.createBiquadFilter();
  bassLp2.type = 'lowpass';
  bassLp2.frequency.value = 210;
  bassLp2.Q.value = 0.7;
  const bassGain = ctx.createGain();

  // 2. VOCALS STEM: Center channel (Mid) -> 280Hz HP -> 6.5kHz LP -> Presence shelf
  const vocalHp = ctx.createBiquadFilter();
  vocalHp.type = 'highpass';
  vocalHp.frequency.value = 280;
  const vocalLp = ctx.createBiquadFilter();
  vocalLp.type = 'lowpass';
  vocalLp.frequency.value = 6500;
  const vocalPresence = ctx.createBiquadFilter();
  vocalPresence.type = 'peaking';
  vocalPresence.frequency.value = 2600;
  vocalPresence.Q.value = 1.1;
  vocalPresence.gain.value = 3.2;
  const vocalsGain = ctx.createGain();

  // 3. DRUMS STEM: Sub-punch (95Hz bandpass) + Snare crack (220Hz) + Hi-hat transient snap (>6kHz HP)
  const drumPunchBp = ctx.createBiquadFilter();
  drumPunchBp.type = 'bandpass';
  drumPunchBp.frequency.value = 95;
  drumPunchBp.Q.value = 1.1;
  const drumCrackBp = ctx.createBiquadFilter();
  drumCrackBp.type = 'bandpass';
  drumCrackBp.frequency.value = 230;
  drumCrackBp.Q.value = 1.6;
  const drumSnapHp = ctx.createBiquadFilter();
  drumSnapHp.type = 'highpass';
  drumSnapHp.frequency.value = 6000;
  const drumsMix = ctx.createGain();
  drumsMix.gain.value = 1.1;
  const drumsGain = ctx.createGain();

  // 4. OTHER / INSTRUMENTS STEM: Stereo Side (L - R) + gentle mono-safe mid-instrument feed (notched around vocal formant)
  const otherBp = ctx.createBiquadFilter();
  otherBp.type = 'bandpass';
  otherBp.frequency.value = 1350;
  otherBp.Q.value = 0.5;
  const otherMonoFeed = ctx.createGain();
  otherMonoFeed.gain.value = 0.24;
  const otherMonoBp = ctx.createBiquadFilter();
  otherMonoBp.type = 'bandpass';
  otherMonoBp.frequency.value = 680;
  otherMonoBp.Q.value = 0.7;
  const otherGain = ctx.createGain();

  // Analysers for stem meters
  const analysers = {
    vocals: ctx.createAnalyser(),
    drums: ctx.createAnalyser(),
    bass: ctx.createAnalyser(),
    other: ctx.createAnalyser(),
  };
  Object.values(analysers).forEach((a) => {
    a.fftSize = 256;
  });

  // Connect input -> pitchNode -> splitter
  if (pitchNode) {
    input.connect(pitchNode);
    pitchNode.connect(splitter);
  } else {
    input.connect(splitter);
  }

  splitter.connect(lToMid, 0);
  splitter.connect(rToMid, 1);
  lToMid.connect(midSum);
  rToMid.connect(midSum);

  splitter.connect(lToSide, 0);
  splitter.connect(rToSide, 1);
  lToSide.connect(sideSum);
  rToSide.connect(sideSum);

  // Bass path
  midSum.connect(bassLp1);
  bassLp1.connect(bassLp2);
  bassLp2.connect(bassGain);
  bassGain.connect(analysers.bass);
  bassGain.connect(output);

  // Vocals path
  midSum.connect(vocalHp);
  vocalHp.connect(vocalLp);
  vocalLp.connect(vocalPresence);
  vocalPresence.connect(vocalsGain);
  vocalsGain.connect(analysers.vocals);
  vocalsGain.connect(output);

  // Drums path
  midSum.connect(drumPunchBp);
  midSum.connect(drumCrackBp);
  midSum.connect(drumSnapHp);
  drumPunchBp.connect(drumsMix);
  drumCrackBp.connect(drumsMix);
  drumSnapHp.connect(drumsMix);
  drumsMix.connect(drumsGain);
  drumsGain.connect(analysers.drums);
  drumsGain.connect(output);

  // Other/Instruments path
  sideSum.connect(otherBp);
  otherBp.connect(otherGain);
  midSum.connect(otherMonoBp);
  otherMonoBp.connect(otherMonoFeed);
  otherMonoFeed.connect(otherGain);
  otherGain.connect(analysers.other);
  otherGain.connect(output);

  return {
    input,
    output,
    vocalsGain,
    drumsGain,
    bassGain,
    otherGain,
    analysers,
    pitchNode,
    setPitchSemitones: (semitones: number) => {
      if (pitchNode) {
        pitchNode.port.postMessage({ semitones });
      }
    },
    setStemLevels: (levels) => {
      const t = ctx.currentTime;
      vocalsGain.gain.setTargetAtTime(levels.vocals, t, 0.02);
      drumsGain.gain.setTargetAtTime(levels.drums, t, 0.02);
      bassGain.gain.setTargetAtTime(levels.bass, t, 0.02);
      otherGain.gain.setTargetAtTime(levels.other, t, 0.02);
    },
    dispose: () => {
      try {
        input.disconnect();
        output.disconnect();
      } catch {
        // ignore
      }
    },
  };
}

export function detectBpmFromBuffer(buffer: AudioBuffer): number {
  const ch = buffer.getChannelData(0);
  const sr = buffer.sampleRate;
  const maxSamples = Math.min(ch.length, sr * 45);
  const hop = Math.floor(sr / 100); // 10ms energy frames -> 100 Hz envelope
  const frameCount = Math.floor(maxSamples / hop);
  if (frameCount < 200) return 120;

  const env = new Float32Array(frameCount);
  for (let i = 0; i < frameCount; i++) {
    let sum = 0;
    const base = i * hop;
    for (let j = 0; j < hop; j += 4) {
      const v = ch[base + j];
      sum += v * v;
    }
    env[i] = Math.sqrt(sum / (hop / 4));
  }

  // Onset flux (positive difference)
  const flux = new Float32Array(frameCount);
  for (let i = 1; i < frameCount; i++) {
    flux[i] = Math.max(0, env[i] - env[i - 1]);
  }

  // Autocorrelate lags corresponding to 65..185 BPM
  let bestBpm = 120;
  let bestScore = -1;
  for (let bpm = 68; bpm <= 180; bpm++) {
    const lag = Math.round((60 / bpm) * 100);
    let score = 0;
    for (let i = 0; i < frameCount - lag; i++) {
      score += flux[i] * flux[i + lag];
    }
    // Prefer standard musical range around 90-140 slightly to avoid half/double-time bias
    const weight = bpm >= 88 && bpm <= 145 ? 1.08 : 1.0;
    if (score * weight > bestScore) {
      bestScore = score * weight;
      bestBpm = bpm;
    }
  }
  return bestBpm;
}

function goertzelMag(samples: Float32Array, start: number, len: number, sr: number, freq: number): number {
  const omega = (2 * Math.PI * freq) / sr;
  const coeff = 2 * Math.cos(omega);
  let q0 = 0;
  let q1 = 0;
  let q2 = 0;
  const end = Math.min(samples.length, start + len);
  for (let i = start; i < end; i++) {
    q0 = coeff * q1 - q2 + samples[i];
    q2 = q1;
    q1 = q0;
  }
  return Math.sqrt(Math.max(0, q1 * q1 + q2 * q2 - q1 * q2 * coeff));
}

export function analyzeChordsAndKey(buffer: AudioBuffer, bpm: number): {
  key: MusicalKey;
  scale: MusicalScale;
  chords: ChordEvent[];
} {
  const ch = buffer.getChannelData(0);
  const sr = buffer.sampleRate;
  const barSec = (60 / Math.max(60, bpm)) * 4;
  const totalSec = buffer.duration;
  const stepSec = Math.max(1.2, barSec / 2); // half-bar chord resolution
  const windowSamples = Math.min(8192, Math.floor(sr * 0.18));

  const pitchClassTotal = new Float32Array(12);
  const chords: ChordEvent[] = [];

  for (let t = 0; t < totalSec - 0.3; t += stepSec) {
    const startIdx = Math.floor(t * sr);
    const chroma = new Float32Array(12);

    for (let pc = 0; pc < 12; pc++) {
      // Check octaves 3 and 4 (MIDI 48..71)
      const f3 = 440 * Math.pow(2, (48 + pc - 69) / 12);
      const f4 = 440 * Math.pow(2, (60 + pc - 69) / 12);
      const energy =
        goertzelMag(ch, startIdx, windowSamples, sr, f3) +
        goertzelMag(ch, startIdx, windowSamples, sr, f4);
      chroma[pc] = energy;
      pitchClassTotal[pc] += energy;
    }

    let bestChord = 'C';
    let bestScore = -1;
    for (let root = 0; root < 12; root++) {
      const majScore = chroma[root] * 1.2 + chroma[(root + 4) % 12] + chroma[(root + 7) % 12];
      const minScore = chroma[root] * 1.2 + chroma[(root + 3) % 12] + chroma[(root + 7) % 12];
      if (majScore > bestScore) {
        bestScore = majScore;
        bestChord = MUSICAL_KEYS[root];
      }
      if (minScore > bestScore) {
        bestScore = minScore;
        bestChord = `${MUSICAL_KEYS[root]}m`;
      }
    }

    chords.push({
      timeSec: Number(t.toFixed(2)),
      durationSec: Number(Math.min(stepSec, totalSec - t).toFixed(2)),
      chord: bestChord,
    });
  }

  // Estimate dominant key from cumulative pitch classes
  let bestKey: MusicalKey = 'C';
  let bestScale: MusicalScale = 'Minor';
  let bestKeyScore = -1;
  const majSteps = [0, 2, 4, 5, 7, 9, 11];
  const minSteps = [0, 2, 3, 5, 7, 8, 10];

  for (let r = 0; r < 12; r++) {
    const maj = majSteps.reduce((acc, s) => acc + pitchClassTotal[(r + s) % 12], 0);
    const min = minSteps.reduce((acc, s) => acc + pitchClassTotal[(r + s) % 12], 0);
    if (maj > bestKeyScore) {
      bestKeyScore = maj;
      bestKey = MUSICAL_KEYS[r];
      bestScale = 'Major';
    }
    if (min > bestKeyScore) {
      bestKeyScore = min;
      bestKey = MUSICAL_KEYS[r];
      bestScale = 'Minor';
    }
  }

  return { key: bestKey, scale: bestScale, chords };
}

export async function createDemoSongBuffer(sampleRate = 44100): Promise<AudioBuffer> {
  const bpm = 108;
  const beatSec = 60 / bpm;
  const bars = 8;
  const duration = bars * 4 * beatSec;
  const offline = new OfflineAudioContext(2, Math.ceil(duration * sampleRate), sampleRate);

  const master = offline.createGain();
  master.gain.value = 0.82;
  master.connect(offline.destination);

  // Progression: Am - F - C - G (in A Minor @ 108 BPM)
  const chords = [
    { root: 45, triad: [57, 60, 64], lead: [69, 72, 76, 72] },
    { root: 41, triad: [53, 57, 60], lead: [65, 69, 72, 69] },
    { root: 48, triad: [60, 64, 67], lead: [72, 76, 79, 76] },
    { root: 43, triad: [55, 59, 62], lead: [71, 74, 79, 74] },
  ];

  // Stereo panner for wide instruments ("Other") vs centered lead ("Vocals")
  const instrPanL = offline.createStereoPanner();
  instrPanL.pan.value = -0.65;
  instrPanL.connect(master);

  const instrPanR = offline.createStereoPanner();
  instrPanR.pan.value = 0.65;
  instrPanR.connect(master);

  const centerLead = offline.createGain();
  centerLead.gain.value = 0.72;
  centerLead.connect(master);

  const bassBus = offline.createGain();
  bassBus.gain.value = 0.78;
  bassBus.connect(master);

  const drumBus = offline.createGain();
  drumBus.gain.value = 0.8;
  drumBus.connect(master);

  for (let bar = 0; bar < bars; bar++) {
    const barStart = bar * 4 * beatSec;
    const ch = chords[bar % chords.length];

    // Bass groove (center sub)
    [0, 1.5, 2, 3].forEach((b) => {
      triggerSynthNote(offline, bassBus, ch.root - 12, '808-sub', barStart + b * beatSec, beatSec * 0.45, 0.9);
    });

    // Wide stereo Rhodes chords ("Other")
    ch.triad.forEach((n, idx) => {
      triggerSynthNote(
        offline,
        idx % 2 === 0 ? instrPanL : instrPanR,
        n,
        'rhodes',
        barStart,
        beatSec * 3.6,
        0.55
      );
    });

    // Center vocal-like melody ("Vocals")
    ch.lead.forEach((n, idx) => {
      triggerSynthNote(
        offline,
        centerLead,
        n,
        'lead-synth',
        barStart + idx * beatSec + 0.12,
        beatSec * 0.65,
        0.6
      );
    });

    // Afrobeats / Amapiano hybrid groove ("Drums")
    for (let step = 0; step < 16; step++) {
      const t = barStart + (step / 4) * beatSec;
      if (step === 0 || step === 6 || step === 8 || step === 12) {
        triggerDrumHit(offline, drumBus, 'kick', 'afrobeats', t, 0.95);
      }
      if (step === 4 || step === 12) {
        triggerDrumHit(offline, drumBus, 'snare', 'afrobeats', t, 0.75);
      }
      if (step % 2 === 0) {
        triggerDrumHit(offline, drumBus, 'hihat', 'afrobeats', t, 0.5);
      }
      if (step === 3 || step === 10 || step === 14) {
        triggerDrumHit(offline, drumBus, 'rimshot', 'afrobeats', t, 0.65);
      }
    }
  }

  return offline.startRendering();
}

export async function createDemoDeckBBuffer(sampleRate = 44100): Promise<AudioBuffer> {
  const bpm = 114;
  const beatSec = 60 / bpm;
  const bars = 8;
  const duration = bars * 4 * beatSec;
  const offline = new OfflineAudioContext(2, Math.ceil(duration * sampleRate), sampleRate);

  const master = offline.createGain();
  master.gain.value = 0.8;
  master.connect(offline.destination);

  // Progression: Dm - Bb - Gm - A7 (in D Minor @ 114 BPM)
  const chords = [
    { root: 38, triad: [50, 53, 57] },
    { root: 34, triad: [46, 50, 53] },
    { root: 43, triad: [55, 58, 62] },
    { root: 45, triad: [57, 61, 64] },
  ];

  for (let bar = 0; bar < bars; bar++) {
    const barStart = bar * 4 * beatSec;
    const ch = chords[bar % chords.length];

    // Log drum bass syncopation
    [0, 0.75, 1.5, 2.5, 3.0, 3.5].forEach((b) => {
      triggerSynthNote(offline, master, ch.root, '808-sub', barStart + b * beatSec, beatSec * 0.35, 0.85);
    });

    // Warm pad chords
    ch.triad.forEach((n) => {
      triggerSynthNote(offline, master, n, 'warm-pad', barStart, beatSec * 3.7, 0.48);
    });

    // Amapiano groove
    for (let step = 0; step < 16; step++) {
      const t = barStart + (step / 4) * beatSec;
      if (step % 4 === 0) {
        triggerDrumHit(offline, master, 'kick', 'amapiano', t, 0.85);
      }
      if (step === 4 || step === 12 || step === 15) {
        triggerDrumHit(offline, master, 'clap', 'amapiano', t, 0.65);
      }
      triggerDrumHit(offline, master, 'hihat', 'amapiano', t, step % 2 === 0 ? 0.45 : 0.25);
      if (step === 2 || step === 6 || step === 10 || step === 13) {
        triggerDrumHit(offline, master, 'rimshot', 'amapiano', t, 0.55);
      }
    }
  }

  return offline.startRendering();
}

