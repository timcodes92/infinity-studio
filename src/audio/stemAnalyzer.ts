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

export type SixStemId = 'vocals' | 'bass' | 'drums' | 'melody' | 'percussion' | 'backing';

export interface SixStemGraph {
  input: GainNode;
  output: GainNode;
  gains: Record<SixStemId, GainNode>;
  analysers: Record<SixStemId, AnalyserNode>;
  pitchNode: AudioWorkletNode | null;
  setPitchSemitones: (semitones: number) => void;
  setStemLevels: (levels: Record<SixStemId, number>) => void;
  dispose: () => void;
}

export function buildSixStemGraph(ctx: AudioContext, pitchNode: AudioWorkletNode | null): SixStemGraph {
  const input = ctx.createGain();
  const output = ctx.createGain();

  const splitter = ctx.createChannelSplitter(2);
  const stereoMerger = ctx.createChannelMerger(2);
  stereoMerger.connect(output);

  // Mid = (L + R) * 0.5, Side = (L - R) * 0.65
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

  // 1. LEAD VOCALS: Center-channel isolation + vocal formant bandpass (260Hz - 5.2kHz + 2.4kHz presence)
  const vocalHp = ctx.createBiquadFilter();
  vocalHp.type = 'highpass';
  vocalHp.frequency.value = 260;
  vocalHp.Q.value = 0.8;
  const vocalLp = ctx.createBiquadFilter();
  vocalLp.type = 'lowpass';
  vocalLp.frequency.value = 5200;
  vocalLp.Q.value = 0.7;
  const vocalFormant = ctx.createBiquadFilter();
  vocalFormant.type = 'peaking';
  vocalFormant.frequency.value = 2400;
  vocalFormant.Q.value = 1.1;
  vocalFormant.gain.value = 3.5;
  const vocalsGain = ctx.createGain();

  // 2. SUB & BASSLINE: Low-pass 20Hz - 180Hz (4th-order rolloff)
  const bassHp = ctx.createBiquadFilter();
  bassHp.type = 'highpass';
  bassHp.frequency.value = 20;
  bassHp.Q.value = 0.7;
  const bassLp1 = ctx.createBiquadFilter();
  bassLp1.type = 'lowpass';
  bassLp1.frequency.value = 180;
  bassLp1.Q.value = 0.707;
  const bassLp2 = ctx.createBiquadFilter();
  bassLp2.type = 'lowpass';
  bassLp2.frequency.value = 180;
  bassLp2.Q.value = 0.707;
  const bassTrim = ctx.createGain();
  bassTrim.gain.value = 1.18;
  const bassGain = ctx.createGain();

  // 3. KICK & SNARE (DRUMS): Punch transient (85Hz) + snare body/crack (230Hz) + beater snap (1.75kHz)
  const kickPunchBp = ctx.createBiquadFilter();
  kickPunchBp.type = 'bandpass';
  kickPunchBp.frequency.value = 85;
  kickPunchBp.Q.value = 1.1;
  const kickPunchGain = ctx.createGain();
  kickPunchGain.gain.value = 1.15;

  const snareCrackBp = ctx.createBiquadFilter();
  snareCrackBp.type = 'bandpass';
  snareCrackBp.frequency.value = 230;
  snareCrackBp.Q.value = 1.4;
  const snareCrackGain = ctx.createGain();
  snareCrackGain.gain.value = 1.1;

  const snareSnapBp = ctx.createBiquadFilter();
  snareSnapBp.type = 'bandpass';
  snareSnapBp.frequency.value = 1750;
  snareSnapBp.Q.value = 1.3;
  const snareSnapGain = ctx.createGain();
  snareSnapGain.gain.value = 0.65;

  const drumsGain = ctx.createGain();

  // 4. GUITAR / PIANO / MELODY: Midrange stereo side-channel 300Hz - 3kHz + mono-safe bleed
  const melodyHp = ctx.createBiquadFilter();
  melodyHp.type = 'highpass';
  melodyHp.frequency.value = 300;
  melodyHp.Q.value = 0.8;
  const melodyLp = ctx.createBiquadFilter();
  melodyLp.type = 'lowpass';
  melodyLp.frequency.value = 3000;
  melodyLp.Q.value = 0.8;
  const melodyPresence = ctx.createBiquadFilter();
  melodyPresence.type = 'peaking';
  melodyPresence.frequency.value = 1250;
  melodyPresence.Q.value = 0.7;
  melodyPresence.gain.value = 2.5;

  const melodyMonoBp = ctx.createBiquadFilter();
  melodyMonoBp.type = 'bandpass';
  melodyMonoBp.frequency.value = 880;
  melodyMonoBp.Q.value = 0.8;
  const melodyMonoBleed = ctx.createGain();
  melodyMonoBleed.gain.value = 0.22;

  const melodyGain = ctx.createGain();

  // 5. HI-HATS & SPARKLE PERCUSSION: High-pass 5kHz - 16kHz so subtle rhythmic ticks & hats stand out
  const percHp = ctx.createBiquadFilter();
  percHp.type = 'highpass';
  percHp.frequency.value = 5000;
  percHp.Q.value = 0.8;
  const percLp = ctx.createBiquadFilter();
  percLp.type = 'lowpass';
  percLp.frequency.value = 16000;
  percLp.Q.value = 0.7;
  const percSparkle = ctx.createBiquadFilter();
  percSparkle.type = 'highshelf';
  percSparkle.frequency.value = 9000;
  percSparkle.gain.value = 4.5;
  const percSideBoost = ctx.createGain();
  percSideBoost.gain.value = 0.55;
  const percussionGain = ctx.createGain();

  // 6. BACKING / STRINGS / PADS: Wide stereo ambient layer + warm harmonic low-mid cushion
  const backingHp = ctx.createBiquadFilter();
  backingHp.type = 'highpass';
  backingHp.frequency.value = 180;
  backingHp.Q.value = 0.7;
  const backingLp = ctx.createBiquadFilter();
  backingLp.type = 'lowpass';
  backingLp.frequency.value = 3800;
  backingLp.Q.value = 0.7;
  const backingWarmth = ctx.createBiquadFilter();
  backingWarmth.type = 'peaking';
  backingWarmth.frequency.value = 420;
  backingWarmth.Q.value = 0.7;
  backingWarmth.gain.value = 2.5;

  const backingMonoBp = ctx.createBiquadFilter();
  backingMonoBp.type = 'bandpass';
  backingMonoBp.frequency.value = 380;
  backingMonoBp.Q.value = 0.8;
  const backingMonoBleed = ctx.createGain();
  backingMonoBleed.gain.value = 0.18;

  // Gentle Haas delay on R channel keeps stereo width without mono cancellation
  const backingHaasR = ctx.createDelay(0.05);
  backingHaasR.delayTime.value = 0.009;
  const backingGain = ctx.createGain();

  const gains: Record<SixStemId, GainNode> = {
    vocals: vocalsGain,
    bass: bassGain,
    drums: drumsGain,
    melody: melodyGain,
    percussion: percussionGain,
    backing: backingGain,
  };

  const analysers: Record<SixStemId, AnalyserNode> = {
    vocals: ctx.createAnalyser(),
    bass: ctx.createAnalyser(),
    drums: ctx.createAnalyser(),
    melody: ctx.createAnalyser(),
    percussion: ctx.createAnalyser(),
    backing: ctx.createAnalyser(),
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

  const connectMonoToStereoOut = (node: GainNode) => {
    node.connect(stereoMerger, 0, 0);
    node.connect(stereoMerger, 0, 1);
  };

  // 1. Vocals path
  midSum.connect(vocalHp);
  vocalHp.connect(vocalLp);
  vocalLp.connect(vocalFormant);
  vocalFormant.connect(vocalsGain);
  vocalsGain.connect(analysers.vocals);
  connectMonoToStereoOut(vocalsGain);

  // 2. Sub & Bassline path
  midSum.connect(bassHp);
  bassHp.connect(bassLp1);
  bassLp1.connect(bassLp2);
  bassLp2.connect(bassTrim);
  bassTrim.connect(bassGain);
  bassGain.connect(analysers.bass);
  connectMonoToStereoOut(bassGain);

  // 3. Kick & Snare (Drums) path
  midSum.connect(kickPunchBp);
  kickPunchBp.connect(kickPunchGain);
  kickPunchGain.connect(drumsGain);

  midSum.connect(snareCrackBp);
  snareCrackBp.connect(snareCrackGain);
  snareCrackGain.connect(drumsGain);

  midSum.connect(snareSnapBp);
  snareSnapBp.connect(snareSnapGain);
  snareSnapGain.connect(drumsGain);

  drumsGain.connect(analysers.drums);
  connectMonoToStereoOut(drumsGain);

  // 4. Guitar / Piano / Melody path
  sideSum.connect(melodyHp);
  melodyHp.connect(melodyLp);
  melodyLp.connect(melodyPresence);
  melodyPresence.connect(melodyGain);
  midSum.connect(melodyMonoBp);
  melodyMonoBp.connect(melodyMonoBleed);
  melodyMonoBleed.connect(melodyGain);
  melodyGain.connect(analysers.melody);
  connectMonoToStereoOut(melodyGain);

  // 5. Hi-Hats & Sparkle Percussion path
  midSum.connect(percHp);
  sideSum.connect(percSideBoost);
  percSideBoost.connect(percHp);
  percHp.connect(percLp);
  percLp.connect(percSparkle);
  percSparkle.connect(percussionGain);
  percussionGain.connect(analysers.percussion);
  connectMonoToStereoOut(percussionGain);

  // 6. Backing / Strings / Pads path
  sideSum.connect(backingHp);
  backingHp.connect(backingLp);
  backingLp.connect(backingWarmth);
  backingWarmth.connect(backingGain);
  midSum.connect(backingMonoBp);
  backingMonoBp.connect(backingMonoBleed);
  backingMonoBleed.connect(backingGain);
  backingGain.connect(analysers.backing);
  backingGain.connect(stereoMerger, 0, 0);
  backingGain.connect(backingHaasR);
  backingHaasR.connect(stereoMerger, 0, 1);

  return {
    input,
    output,
    gains,
    analysers,
    pitchNode,
    setPitchSemitones: (semitones: number) => {
      if (pitchNode) {
        pitchNode.port.postMessage({ semitones });
      }
    },
    setStemLevels: (levels) => {
      const t = ctx.currentTime;
      (Object.keys(gains) as SixStemId[]).forEach((id) => {
        gains[id].gain.setTargetAtTime(levels[id], t, 0.02);
      });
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

    // Wide stereo Rhodes chords ("Guitar / Piano / Melody") + Lush stereo Warm Pad ("Backing / Strings / Pads")
    ch.triad.forEach((n, idx) => {
      triggerSynthNote(
        offline,
        idx % 2 === 0 ? instrPanL : instrPanR,
        n,
        'rhodes',
        barStart,
        beatSec * 3.6,
        0.52
      );
      triggerSynthNote(
        offline,
        idx % 2 === 0 ? instrPanR : instrPanL,
        n,
        'warm-pad',
        barStart,
        beatSec * 3.8,
        0.34
      );
    });

    // Center vocal-like melody ("Lead Vocals")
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

    // Afrobeats / Amapiano hybrid groove ("Kick & Snare" + crisp 16th-note "Hi-Hats & Sparkle")
    for (let step = 0; step < 16; step++) {
      const t = barStart + (step / 4) * beatSec;
      if (step === 0 || step === 6 || step === 8 || step === 12) {
        triggerDrumHit(offline, drumBus, 'kick', 'afrobeats', t, 0.95);
      }
      if (step === 4 || step === 12) {
        triggerDrumHit(offline, drumBus, 'snare', 'afrobeats', t, 0.75);
      }
      triggerDrumHit(offline, drumBus, 'hihat', 'afrobeats', t, step % 2 === 0 ? 0.56 : 0.3);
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

