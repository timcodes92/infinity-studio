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

function buildStemBankInternal(
  ctx: BaseAudioContext,
  pitchNode: AudioWorkletNode | null,
  includeAnalysers: boolean
): SixStemGraph {
  const input = ctx.createGain();
  const output = ctx.createGain();

  // Phase-coherent dry stereo bypass path for 100% crystal-clear unmodified audio when all stems are at 1.0
  const dryBypassGain = ctx.createGain();
  dryBypassGain.gain.value = 1;
  const wetMasterGain = ctx.createGain();
  wetMasterGain.gain.value = 0;

  const pitchOut = ctx.createGain();
  if (pitchNode) {
    input.connect(pitchNode);
    pitchNode.connect(pitchOut);
  } else {
    input.connect(pitchOut);
  }

  pitchOut.connect(dryBypassGain);
  dryBypassGain.connect(output);

  const splitter = ctx.createChannelSplitter(2);
  const stereoMerger = ctx.createChannelMerger(2);
  stereoMerger.connect(wetMasterGain);
  wetMasterGain.connect(output);

  pitchOut.connect(splitter);

  // Mid = (L + R) * 0.5, Side = (L - R) * 0.5
  const midSum = ctx.createGain();
  const lToMid = ctx.createGain();
  const rToMid = ctx.createGain();
  lToMid.gain.value = 0.5;
  rToMid.gain.value = 0.5;

  const sideSum = ctx.createGain();
  const lToSide = ctx.createGain();
  const rToSide = ctx.createGain();
  lToSide.gain.value = 0.5;
  rToSide.gain.value = -0.5;

  splitter.connect(lToMid, 0);
  splitter.connect(rToMid, 1);
  lToMid.connect(midSum);
  rToMid.connect(midSum);

  splitter.connect(lToSide, 0);
  splitter.connect(rToSide, 1);
  lToSide.connect(sideSum);
  rToSide.connect(sideSum);

  // 1. LEAD VOCALS: Center-channel voice band (240Hz - 5.8kHz + subtle air/presence)
  const vocalHp = ctx.createBiquadFilter();
  vocalHp.type = 'highpass';
  vocalHp.frequency.value = 240;
  vocalHp.Q.value = 0.707;
  const vocalLp = ctx.createBiquadFilter();
  vocalLp.type = 'lowpass';
  vocalLp.frequency.value = 5800;
  vocalLp.Q.value = 0.707;
  const vocalPresence = ctx.createBiquadFilter();
  vocalPresence.type = 'peaking';
  vocalPresence.frequency.value = 2600;
  vocalPresence.Q.value = 0.9;
  vocalPresence.gain.value = 2.2;
  const vocalsGain = ctx.createGain();

  // 2. SUB & BASSLINE: Clean Linkwitz-Riley 4th-order low-pass 20Hz - 175Hz
  const bassHp = ctx.createBiquadFilter();
  bassHp.type = 'highpass';
  bassHp.frequency.value = 22;
  bassHp.Q.value = 0.707;
  const bassLp1 = ctx.createBiquadFilter();
  bassLp1.type = 'lowpass';
  bassLp1.frequency.value = 175;
  bassLp1.Q.value = 0.707;
  const bassLp2 = ctx.createBiquadFilter();
  bassLp2.type = 'lowpass';
  bassLp2.frequency.value = 175;
  bassLp2.Q.value = 0.707;
  const bassTrim = ctx.createGain();
  bassTrim.gain.value = 1.1;
  const bassGain = ctx.createGain();

  // 3. KICK & SNARE (DRUMS): Punch body (80Hz) + snare crack (220Hz) + attack snap (1.8kHz)
  const kickPunchBp = ctx.createBiquadFilter();
  kickPunchBp.type = 'bandpass';
  kickPunchBp.frequency.value = 80;
  kickPunchBp.Q.value = 1.0;
  const kickPunchGain = ctx.createGain();
  kickPunchGain.gain.value = 1.1;

  const snareCrackBp = ctx.createBiquadFilter();
  snareCrackBp.type = 'bandpass';
  snareCrackBp.frequency.value = 225;
  snareCrackBp.Q.value = 1.25;
  const snareCrackGain = ctx.createGain();
  snareCrackGain.gain.value = 1.05;

  const snareSnapBp = ctx.createBiquadFilter();
  snareSnapBp.type = 'bandpass';
  snareSnapBp.frequency.value = 1800;
  snareSnapBp.Q.value = 1.2;
  const snareSnapGain = ctx.createGain();
  snareSnapGain.gain.value = 0.55;

  const drumsGain = ctx.createGain();

  // 4. GUITAR / PIANO / MELODY: Clean stereo L/R midrange (280Hz - 3.6kHz) + side focus
  const melodyHp = ctx.createBiquadFilter();
  melodyHp.type = 'highpass';
  melodyHp.frequency.value = 280;
  melodyHp.Q.value = 0.707;
  const melodyLp = ctx.createBiquadFilter();
  melodyLp.type = 'lowpass';
  melodyLp.frequency.value = 3600;
  melodyLp.Q.value = 0.707;
  const melodyPresence = ctx.createBiquadFilter();
  melodyPresence.type = 'peaking';
  melodyPresence.frequency.value = 1350;
  melodyPresence.Q.value = 0.75;
  melodyPresence.gain.value = 1.8;

  const melodyMonoBp = ctx.createBiquadFilter();
  melodyMonoBp.type = 'bandpass';
  melodyMonoBp.frequency.value = 920;
  melodyMonoBp.Q.value = 0.75;
  const melodyMonoBleed = ctx.createGain();
  melodyMonoBleed.gain.value = 0.25;

  const melodyGain = ctx.createGain();

  // 5. HI-HATS & SPARKLE PERCUSSION: Crisp stereo highs 5.2kHz - 16.5kHz
  const percHpL = ctx.createBiquadFilter();
  percHpL.type = 'highpass';
  percHpL.frequency.value = 5200;
  percHpL.Q.value = 0.707;
  const percHpR = ctx.createBiquadFilter();
  percHpR.type = 'highpass';
  percHpR.frequency.value = 5200;
  percHpR.Q.value = 0.707;
  const percSparkleL = ctx.createBiquadFilter();
  percSparkleL.type = 'highshelf';
  percSparkleL.frequency.value = 9500;
  percSparkleL.gain.value = 3.0;
  const percSparkleR = ctx.createBiquadFilter();
  percSparkleR.type = 'highshelf';
  percSparkleR.frequency.value = 9500;
  percSparkleR.gain.value = 3.0;
  const percussionGain = ctx.createGain();
  const percGateL = ctx.createGain();
  const percGateR = ctx.createGain();

  // 6. BACKING / STRINGS / PADS: True stereo ambient harmonic bed (no Haas comb smear!)
  const backingHpL = ctx.createBiquadFilter();
  backingHpL.type = 'highpass';
  backingHpL.frequency.value = 190;
  backingHpL.Q.value = 0.707;
  const backingLpL = ctx.createBiquadFilter();
  backingLpL.type = 'lowpass';
  backingLpL.frequency.value = 4200;
  backingLpL.Q.value = 0.707;

  const backingHpR = ctx.createBiquadFilter();
  backingHpR.type = 'highpass';
  backingHpR.frequency.value = 190;
  backingHpR.Q.value = 0.707;
  const backingLpR = ctx.createBiquadFilter();
  backingLpR.type = 'lowpass';
  backingLpR.frequency.value = 4200;
  backingLpR.Q.value = 0.707;

  const backingSideBoost = ctx.createGain();
  backingSideBoost.gain.value = 0.75;
  const backingSideLp = ctx.createBiquadFilter();
  backingSideLp.type = 'lowpass';
  backingSideLp.frequency.value = 4200;
  const backingGateL = ctx.createGain();
  const backingGateR = ctx.createGain();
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
  if (includeAnalysers) {
    Object.values(analysers).forEach((a) => {
      a.fftSize = 256;
    });
  }

  const connectMonoToStereoOut = (node: GainNode) => {
    node.connect(stereoMerger, 0, 0);
    node.connect(stereoMerger, 0, 1);
  };

  // 1. Vocals path
  midSum.connect(vocalHp);
  vocalHp.connect(vocalLp);
  vocalLp.connect(vocalPresence);
  vocalPresence.connect(vocalsGain);
  if (includeAnalysers) vocalsGain.connect(analysers.vocals);
  connectMonoToStereoOut(vocalsGain);

  // 2. Sub & Bassline path
  midSum.connect(bassHp);
  bassHp.connect(bassLp1);
  bassLp1.connect(bassLp2);
  bassLp2.connect(bassTrim);
  bassTrim.connect(bassGain);
  if (includeAnalysers) bassGain.connect(analysers.bass);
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

  if (includeAnalysers) drumsGain.connect(analysers.drums);
  connectMonoToStereoOut(drumsGain);

  // 4. Guitar / Piano / Melody path
  sideSum.connect(melodyHp);
  melodyHp.connect(melodyLp);
  melodyLp.connect(melodyPresence);
  melodyPresence.connect(melodyGain);
  midSum.connect(melodyMonoBp);
  melodyMonoBp.connect(melodyMonoBleed);
  melodyMonoBleed.connect(melodyGain);
  if (includeAnalysers) melodyGain.connect(analysers.melody);
  connectMonoToStereoOut(melodyGain);

  // 5. Hi-Hats & Sparkle Percussion (true stereo L/R)
  splitter.connect(percHpL, 0);
  percHpL.connect(percSparkleL);
  percSparkleL.connect(percGateL);
  percGateL.connect(stereoMerger, 0, 0);

  splitter.connect(percHpR, 1);
  percHpR.connect(percSparkleR);
  percSparkleR.connect(percGateR);
  percGateR.connect(stereoMerger, 0, 1);

  percSparkleL.connect(percussionGain);
  if (includeAnalysers) percussionGain.connect(analysers.percussion);

  // 6. Backing / Strings / Pads (true stereo L/R + wide side layer, zero Haas phase cancellation)
  splitter.connect(backingHpL, 0);
  backingHpL.connect(backingLpL);
  backingLpL.connect(backingGateL);
  backingGateL.connect(stereoMerger, 0, 0);

  splitter.connect(backingHpR, 1);
  backingHpR.connect(backingLpR);
  backingLpR.connect(backingGateR);
  backingGateR.connect(stereoMerger, 0, 1);

  sideSum.connect(backingSideLp);
  backingSideLp.connect(backingSideBoost);
  backingSideBoost.connect(backingGain);
  backingGain.connect(stereoMerger, 0, 0);
  backingGain.connect(stereoMerger, 0, 1);
  if (includeAnalysers) {
    backingLpL.connect(analysers.backing);
  }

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
      const allFlat = (Object.keys(gains) as SixStemId[]).every(
        (id) => Math.abs((levels[id] ?? 1) - 1) <= 0.03
      );

      // Keep stem gains active so LED peak meters respond smoothly in both flat & isolated modes
      gains.vocals.gain.setTargetAtTime(levels.vocals, t, 0.02);
      gains.bass.gain.setTargetAtTime(levels.bass, t, 0.02);
      gains.drums.gain.setTargetAtTime(levels.drums, t, 0.02);
      gains.melody.gain.setTargetAtTime(levels.melody, t, 0.02);
      gains.percussion.gain.setTargetAtTime(levels.percussion, t, 0.02);
      percGateL.gain.setTargetAtTime(levels.percussion, t, 0.02);
      percGateR.gain.setTargetAtTime(levels.percussion, t, 0.02);
      gains.backing.gain.setTargetAtTime(levels.backing * 0.4, t, 0.02);
      backingGateL.gain.setTargetAtTime(levels.backing * 0.72, t, 0.02);
      backingGateR.gain.setTargetAtTime(levels.backing * 0.72, t, 0.02);

      if (allFlat) {
        dryBypassGain.gain.setTargetAtTime(1, t, 0.02);
        wetMasterGain.gain.setTargetAtTime(0, t, 0.02);
      } else {
        dryBypassGain.gain.setTargetAtTime(0, t, 0.02);
        wetMasterGain.gain.setTargetAtTime(1, t, 0.02);
      }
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

export function buildSixStemGraph(ctx: BaseAudioContext, pitchNode: AudioWorkletNode | null): SixStemGraph {
  const isOffline = typeof OfflineAudioContext !== 'undefined' && ctx instanceof OfflineAudioContext;
  return buildStemBankInternal(ctx, pitchNode, !isOffline);
}

/**
 * Offline render an imported stereo AudioBuffer into 6 isolated, phase-aligned AudioBuffers
 * (Lead Vocals, Sub & Bass, Drums, Guitar/Piano/Melody, Hi-Hats & Percussion, Backing/Strings)
 * so users can drop them as 6 separate remixable tracks directly onto the Studio timeline.
 */
export async function renderSingleStemBuffer(
  sourceBuffer: AudioBuffer,
  stemId: SixStemId
): Promise<AudioBuffer> {
  const sr = sourceBuffer.sampleRate;
  const offline = new OfflineAudioContext(2, sourceBuffer.length, sr);
  const graph = buildStemBankInternal(offline, null, false);
  graph.output.connect(offline.destination);

  const levels: Record<SixStemId, number> = {
    vocals: stemId === 'vocals' ? 1.15 : 0,
    bass: stemId === 'bass' ? 1.2 : 0,
    drums: stemId === 'drums' ? 1.15 : 0,
    melody: stemId === 'melody' ? 1.15 : 0,
    percussion: stemId === 'percussion' ? 1.2 : 0,
    backing: stemId === 'backing' ? 1.15 : 0,
  };
  graph.setStemLevels(levels);

  const src = offline.createBufferSource();
  src.buffer = sourceBuffer;
  src.connect(graph.input);
  src.start(0);

  return offline.startRendering();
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

  // Autocorrelate lags corresponding to 68..180 BPM
  let bestBpm = 120;
  let bestScore = -1;
  for (let bpm = 68; bpm <= 180; bpm++) {
    const lag = Math.round((60 / bpm) * 100);
    let score = 0;
    for (let i = 0; i < frameCount - lag; i++) {
      score += flux[i] * flux[i + lag];
    }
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
  const stepSec = Math.max(1.2, barSec / 2);
  const windowSamples = Math.min(8192, Math.floor(sr * 0.18));

  const pitchClassTotal = new Float32Array(12);
  const chords: ChordEvent[] = [];

  for (let t = 0; t < totalSec - 0.3; t += stepSec) {
    const startIdx = Math.floor(t * sr);
    const chroma = new Float32Array(12);

    for (let pc = 0; pc < 12; pc++) {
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

  const chords = [
    { root: 45, triad: [57, 60, 64], lead: [69, 72, 76, 72] },
    { root: 41, triad: [53, 57, 60], lead: [65, 69, 72, 69] },
    { root: 48, triad: [60, 64, 67], lead: [72, 76, 79, 76] },
    { root: 43, triad: [55, 59, 62], lead: [71, 74, 79, 74] },
  ];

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

    [0, 1.5, 2, 3].forEach((b) => {
      triggerSynthNote(offline, bassBus, ch.root - 12, '808-sub', barStart + b * beatSec, beatSec * 0.45, 0.9);
    });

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

  const chords = [
    { root: 38, triad: [50, 53, 57] },
    { root: 34, triad: [46, 50, 53] },
    { root: 43, triad: [55, 58, 62] },
    { root: 45, triad: [57, 61, 64] },
  ];

  for (let bar = 0; bar < bars; bar++) {
    const barStart = bar * 4 * beatSec;
    const ch = chords[bar % chords.length];

    [0, 0.75, 1.5, 2.5, 3.0, 3.5].forEach((b) => {
      triggerSynthNote(offline, master, ch.root, '808-sub', barStart + b * beatSec, beatSec * 0.35, 0.85);
    });

    ch.triad.forEach((n) => {
      triggerSynthNote(offline, master, n, 'warm-pad', barStart, beatSec * 3.7, 0.48);
    });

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
