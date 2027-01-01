import { ChordEvent, MusicalKey, MusicalScale } from '../types/studio';
import { MUSICAL_KEYS } from './musicTheory';
import { triggerDrumHit, triggerSynthNote } from './synthAndDrums';

const PITCH_SHIFTER_WORKLET = `
class GranularPitchProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    // Large 16384-sample ring + 3584-sample Hann window eliminates the harsh 30Hz flutter
    // and metallic warble on bass, kick drums, and vocals.
    this.bufSize = 16384;
    this.ringL = new Float32Array(this.bufSize);
    this.ringR = new Float32Array(this.bufSize);
    this.writeIdx = 0;
    this.grainSize = 3584;
    this.baseDelay = 96;
    this.phase0 = 0;
    this.semitones = 0;
    this.smoothSemitones = 0;

    this.port.onmessage = (e) => {
      if (e.data && typeof e.data.semitones === 'number') {
        this.semitones = Math.max(-12, Math.min(12, e.data.semitones));
      }
    };
  }

  readRingCubic(ring, delaySamples) {
    let idx = this.writeIdx - delaySamples;
    while (idx < 0) idx += this.bufSize;
    idx %= this.bufSize;
    const i1 = Math.floor(idx);
    const frac = idx - i1;
    const size = this.bufSize;
    const i0 = (i1 - 1 + size) % size;
    const i2 = (i1 + 1) % size;
    const i3 = (i1 + 2) % size;

    const y0 = ring[i0];
    const y1 = ring[i1];
    const y2 = ring[i2];
    const y3 = ring[i3];

    // Catmull-Rom 4-point cubic interpolation keeps highs crisp with minimal aliasing
    const c0 = y1;
    const c1 = 0.5 * (y2 - y0);
    const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
    const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
    return ((c3 * frac + c2) * frac + c1) * frac + c0;
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !input[0] || !output || !output[0]) return true;

    const inL = input[0];
    const inR = input[1] || input[0];
    const outL = output[0];
    const outR = output[1] || output[0];
    const len = inL.length;

    const targetSemi = this.semitones;
    const isNeutral = Math.abs(targetSemi) < 0.03 && Math.abs(this.smoothSemitones) < 0.03;
    const grainSec = this.grainSize / sampleRate;

    for (let i = 0; i < len; i++) {
      this.ringL[this.writeIdx] = inL[i];
      this.ringR[this.writeIdx] = inR[i];
      this.writeIdx = (this.writeIdx + 1) % this.bufSize;

      if (isNeutral) {
        this.smoothSemitones = 0;
        outL[i] = inL[i];
        outR[i] = inR[i];
        continue;
      }

      // Smooth parameter interpolation prevents zippering/clicks while dragging Pitch or Speed
      this.smoothSemitones += (targetSemi - this.smoothSemitones) * 0.004;
      const ratio = Math.pow(2, this.smoothSemitones / 12);
      const freqShift = (1 - ratio) / grainSec;

      this.phase0 += freqShift / sampleRate;
      if (this.phase0 >= 1) this.phase0 -= Math.floor(this.phase0);
      if (this.phase0 < 0) this.phase0 += Math.ceil(-this.phase0);

      const phase1 = (this.phase0 + 0.5) % 1;

      const d0 = this.phase0 * this.grainSize + this.baseDelay;
      const d1 = phase1 * this.grainSize + this.baseDelay;

      // Exact complementary Hann windows (w0 + w1 === 1.0 -> zero amplitude pumping!)
      const w0 = 0.5 * (1 - Math.cos(2 * Math.PI * this.phase0));
      const w1 = 1 - w0;

      outL[i] = this.readRingCubic(this.ringL, d0) * w0 + this.readRingCubic(this.ringL, d1) * w1;
      outR[i] = this.readRingCubic(this.ringR, d0) * w0 + this.readRingCubic(this.ringR, d1) * w1;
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

  // Gentle transparent limiter strictly on processed wet/karaoke buses
  // (tight knee prevents pumping low bass or transients)
  const wetLimiter = ctx.createDynamicsCompressor();
  wetLimiter.threshold.value = -0.3;
  wetLimiter.knee.value = 1;
  wetLimiter.ratio.value = 16;
  wetLimiter.attack.value = 0.003;
  wetLimiter.release.value = 0.1;
  wetLimiter.connect(output);

  // TRUE BIT-CLEAN PITCH BYPASS: when pitch ≈ 0, audio skips the AudioWorklet completely!
  const pitchOut = ctx.createGain();
  const pitchDryGain = ctx.createGain();
  const pitchWetGain = ctx.createGain();
  pitchDryGain.gain.value = 1;
  pitchWetGain.gain.value = 0;

  input.connect(pitchDryGain);
  pitchDryGain.connect(pitchOut);
  if (pitchNode) {
    input.connect(pitchNode);
    pitchNode.connect(pitchWetGain);
    pitchWetGain.connect(pitchOut);
  }

  // 1) Pure dry original stereo bypass path (100% unmodified sound when flat)
  const dryBypassGain = ctx.createGain();
  dryBypassGain.gain.value = 1;
  pitchOut.connect(dryBypassGain);
  dryBypassGain.connect(output);

  // 2) Phase-clean SERIAL boost EQ bus (used when user ONLY raises sliders > 100% without muting/soloing!)
  // Zero comb filtering, zero phase cancellation, zero bass notch!
  const boostMasterGain = ctx.createGain();
  boostMasterGain.gain.value = 0;
  const boostTrimGain = ctx.createGain();
  boostTrimGain.gain.value = 1;

  const boostBassShelf = ctx.createBiquadFilter();
  boostBassShelf.type = 'lowshelf';
  boostBassShelf.frequency.value = 110;
  boostBassShelf.gain.value = 0;

  const boostDrumsKick = ctx.createBiquadFilter();
  boostDrumsKick.type = 'peaking';
  boostDrumsKick.frequency.value = 85;
  boostDrumsKick.Q.value = 1.1;
  boostDrumsKick.gain.value = 0;

  const boostDrumsSnap = ctx.createBiquadFilter();
  boostDrumsSnap.type = 'peaking';
  boostDrumsSnap.frequency.value = 2800;
  boostDrumsSnap.Q.value = 1.0;
  boostDrumsSnap.gain.value = 0;

  const boostBackingWarm = ctx.createBiquadFilter();
  boostBackingWarm.type = 'peaking';
  boostBackingWarm.frequency.value = 320;
  boostBackingWarm.Q.value = 0.8;
  boostBackingWarm.gain.value = 0;

  const boostMelodyMid = ctx.createBiquadFilter();
  boostMelodyMid.type = 'peaking';
  boostMelodyMid.frequency.value = 780;
  boostMelodyMid.Q.value = 0.85;
  boostMelodyMid.gain.value = 0;

  const boostVocalPres = ctx.createBiquadFilter();
  boostVocalPres.type = 'peaking';
  boostVocalPres.frequency.value = 1900;
  boostVocalPres.Q.value = 0.8;
  boostVocalPres.gain.value = 0;

  const boostPercAir = ctx.createBiquadFilter();
  boostPercAir.type = 'highshelf';
  boostPercAir.frequency.value = 7500;
  boostPercAir.gain.value = 0;

  pitchOut.connect(boostTrimGain);
  boostTrimGain.connect(boostBassShelf);
  boostBassShelf.connect(boostDrumsKick);
  boostDrumsKick.connect(boostDrumsSnap);
  boostDrumsSnap.connect(boostBackingWarm);
  boostBackingWarm.connect(boostMelodyMid);
  boostMelodyMid.connect(boostVocalPres);
  boostVocalPres.connect(boostPercAir);
  boostPercAir.connect(boostMasterGain);
  boostMasterGain.connect(output);

  // 3) Full 6-stem isolation bus (used when soloing or muting individual stems)
  const wetMasterGain = ctx.createGain();
  wetMasterGain.gain.value = 0;

  // 4) Dedicated phase-coherent Karaoke (No Vocals) instrumental bus
  const karaokeMasterGain = ctx.createGain();
  karaokeMasterGain.gain.value = 0;

  const splitter = ctx.createChannelSplitter(2);
  const stereoMerger = ctx.createChannelMerger(2);
  stereoMerger.connect(wetMasterGain);
  wetMasterGain.connect(wetLimiter);

  const karaokeMerger = ctx.createChannelMerger(2);
  karaokeMerger.connect(karaokeMasterGain);
  karaokeMasterGain.connect(wetLimiter);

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

  // (Parallel boost filters replaced with phase-clean serial EQ above)

  // --- DEDICATED PHASE-COHERENT KARAOKE INSTRUMENTAL BUS ---
  // Preserves full stereo sub/bass (<190Hz), full stereo Side instruments (190Hz-16kHz),
  // AND keeps a sculpted Mid channel with vocal core dipped (-14dB @ 300Hz-3.8kHz)
  // so Kick punch, Bass harmonics, Snare snap, and Hi-Hats stay FULL and natural!
  const kLowLp1L = ctx.createBiquadFilter();
  kLowLp1L.type = 'lowpass';
  kLowLp1L.frequency.value = 190;
  kLowLp1L.Q.value = 0.707;
  const kLowLp2L = ctx.createBiquadFilter();
  kLowLp2L.type = 'lowpass';
  kLowLp2L.frequency.value = 190;
  kLowLp2L.Q.value = 0.707;

  const kLowLp1R = ctx.createBiquadFilter();
  kLowLp1R.type = 'lowpass';
  kLowLp1R.frequency.value = 190;
  kLowLp1R.Q.value = 0.707;
  const kLowLp2R = ctx.createBiquadFilter();
  kLowLp2R.type = 'lowpass';
  kLowLp2R.frequency.value = 190;
  kLowLp2R.Q.value = 0.707;

  const kLowGainL = ctx.createGain();
  const kLowGainR = ctx.createGain();

  splitter.connect(kLowLp1L, 0);
  kLowLp1L.connect(kLowLp2L);
  kLowLp2L.connect(kLowGainL);
  kLowGainL.connect(karaokeMerger, 0, 0);

  splitter.connect(kLowLp1R, 1);
  kLowLp1R.connect(kLowLp2R);
  kLowLp2R.connect(kLowGainR);
  kLowGainR.connect(karaokeMerger, 0, 1);

  // Matched 4th-order Linkwitz-Riley HPF @ 190Hz (matches kLowLp1+kLowLp2 for zero phase notch!)
  const kSideHp = ctx.createBiquadFilter();
  kSideHp.type = 'highpass';
  kSideHp.frequency.value = 190;
  kSideHp.Q.value = 0.707;
  const kSideHp2 = ctx.createBiquadFilter();
  kSideHp2.type = 'highpass';
  kSideHp2.frequency.value = 190;
  kSideHp2.Q.value = 0.707;
  const kSideToL = ctx.createGain();
  const kSideToR = ctx.createGain();

  sideSum.connect(kSideHp);
  kSideHp.connect(kSideHp2);
  kSideHp2.connect(kSideToL);
  kSideHp2.connect(kSideToR);
  kSideToL.connect(karaokeMerger, 0, 0);
  kSideToR.connect(karaokeMerger, 0, 1);

  // Mid vocal notch keeps drum snap & high sparkle intact without boxy comb filtering
  const kMidHp = ctx.createBiquadFilter();
  kMidHp.type = 'highpass';
  kMidHp.frequency.value = 190;
  kMidHp.Q.value = 0.707;
  const kMidHp2 = ctx.createBiquadFilter();
  kMidHp2.type = 'highpass';
  kMidHp2.frequency.value = 190;
  kMidHp2.Q.value = 0.707;
  const kMidDip1 = ctx.createBiquadFilter();
  kMidDip1.type = 'peaking';
  kMidDip1.frequency.value = 620;
  kMidDip1.Q.value = 0.6;
  kMidDip1.gain.value = -16;
  const kMidDip2 = ctx.createBiquadFilter();
  kMidDip2.type = 'peaking';
  kMidDip2.frequency.value = 2100;
  kMidDip2.Q.value = 0.65;
  kMidDip2.gain.value = -18;
  const kMidTrim = ctx.createGain();
  kMidTrim.gain.value = 0.68;

  midSum.connect(kMidHp);
  kMidHp.connect(kMidHp2);
  kMidHp2.connect(kMidDip1);
  kMidDip1.connect(kMidDip2);
  kMidDip2.connect(kMidTrim);
  kMidTrim.connect(karaokeMerger, 0, 0);
  kMidTrim.connect(karaokeMerger, 0, 1);

  const kHighHpL = ctx.createBiquadFilter();
  kHighHpL.type = 'highpass';
  kHighHpL.frequency.value = 5400;
  kHighHpL.Q.value = 0.707;
  const kHighHpR = ctx.createBiquadFilter();
  kHighHpR.type = 'highpass';
  kHighHpR.frequency.value = 5400;
  kHighHpR.Q.value = 0.707;
  const kHighGainL = ctx.createGain();
  const kHighGainR = ctx.createGain();

  splitter.connect(kHighHpL, 0);
  kHighHpL.connect(kHighGainL);
  kHighGainL.connect(karaokeMerger, 0, 0);

  splitter.connect(kHighHpR, 1);
  kHighHpR.connect(kHighGainR);
  kHighGainR.connect(karaokeMerger, 0, 1);

  // --- 6 INDIVIDUAL STEM CHANNELS (for Solo / Isolate / Mute) ---
  // 1. LEAD VOCALS: Center-channel voice band (230Hz - 5.6kHz)
  const vocalHp = ctx.createBiquadFilter();
  vocalHp.type = 'highpass';
  vocalHp.frequency.value = 230;
  vocalHp.Q.value = 0.707;
  const vocalLp = ctx.createBiquadFilter();
  vocalLp.type = 'lowpass';
  vocalLp.frequency.value = 5600;
  vocalLp.Q.value = 0.707;
  const vocalPresence = ctx.createBiquadFilter();
  vocalPresence.type = 'peaking';
  vocalPresence.frequency.value = 2650;
  vocalPresence.Q.value = 0.8;
  vocalPresence.gain.value = 1.4;
  const vocalsGain = ctx.createGain();

  // 2. SUB & BASSLINE: Clean Linkwitz-Riley 4th-order stereo low-pass (20Hz - 185Hz)
  const bassLp1L = ctx.createBiquadFilter();
  bassLp1L.type = 'lowpass';
  bassLp1L.frequency.value = 185;
  bassLp1L.Q.value = 0.707;
  const bassLp2L = ctx.createBiquadFilter();
  bassLp2L.type = 'lowpass';
  bassLp2L.frequency.value = 185;
  bassLp2L.Q.value = 0.707;
  const bassLp1R = ctx.createBiquadFilter();
  bassLp1R.type = 'lowpass';
  bassLp1R.frequency.value = 185;
  bassLp1R.Q.value = 0.707;
  const bassLp2R = ctx.createBiquadFilter();
  bassLp2R.type = 'lowpass';
  bassLp2R.frequency.value = 185;
  bassLp2R.Q.value = 0.707;
  const bassGateL = ctx.createGain();
  const bassGateR = ctx.createGain();
  const bassGain = ctx.createGain();

  // 3. KICK & SNARE (DRUMS): Clean low kick (<145Hz) + smooth snare body & transient snap
  const kickLp = ctx.createBiquadFilter();
  kickLp.type = 'lowpass';
  kickLp.frequency.value = 145;
  kickLp.Q.value = 0.707;
  const kickPunchGain = ctx.createGain();
  kickPunchGain.gain.value = 1.0;

  const snareCrackBp = ctx.createBiquadFilter();
  snareCrackBp.type = 'bandpass';
  snareCrackBp.frequency.value = 220;
  snareCrackBp.Q.value = 0.55;
  const snareCrackGain = ctx.createGain();
  snareCrackGain.gain.value = 0.55;

  const snareSnapBp = ctx.createBiquadFilter();
  snareSnapBp.type = 'bandpass';
  snareSnapBp.frequency.value = 2700;
  snareSnapBp.Q.value = 0.55;
  const snareSnapGain = ctx.createGain();
  snareSnapGain.gain.value = 0.36;

  const drumsGain = ctx.createGain();

  // 4. GUITAR / PIANO / MELODY: Clean stereo Side midrange (210Hz - 5.4kHz) + light mono anchor
  const melodyHp = ctx.createBiquadFilter();
  melodyHp.type = 'highpass';
  melodyHp.frequency.value = 210;
  melodyHp.Q.value = 0.707;
  const melodyLp = ctx.createBiquadFilter();
  melodyLp.type = 'lowpass';
  melodyLp.frequency.value = 5400;
  melodyLp.Q.value = 0.707;
  const melodySideToL = ctx.createGain();
  melodySideToL.gain.value = 1.0;
  const melodySideToR = ctx.createGain();
  melodySideToR.gain.value = -1.0;

  const melodyMonoBp = ctx.createBiquadFilter();
  melodyMonoBp.type = 'bandpass';
  melodyMonoBp.frequency.value = 900;
  melodyMonoBp.Q.value = 0.55;
  const melodyMonoBleed = ctx.createGain();
  melodyMonoBleed.gain.value = 0.14;

  const melodyGain = ctx.createGain();

  // 5. HI-HATS & SPARKLE PERCUSSION: Crisp stereo highs > 5.2kHz (clean, zero harsh spike)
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
  percSparkleL.frequency.value = 9800;
  percSparkleL.gain.value = 0.8;
  const percSparkleR = ctx.createBiquadFilter();
  percSparkleR.type = 'highshelf';
  percSparkleR.frequency.value = 9800;
  percSparkleR.gain.value = 0.8;
  const percussionGain = ctx.createGain();
  const percGateL = ctx.createGain();
  const percGateR = ctx.createGain();

  // 6. BACKING / STRINGS / PADS: Pure stereo Side harmonic layer (175Hz - 6.8kHz)
  const backingHp = ctx.createBiquadFilter();
  backingHp.type = 'highpass';
  backingHp.frequency.value = 175;
  backingHp.Q.value = 0.707;
  const backingLp = ctx.createBiquadFilter();
  backingLp.type = 'lowpass';
  backingLp.frequency.value = 6800;
  backingLp.Q.value = 0.707;
  const backingSideToL = ctx.createGain();
  const backingSideToR = ctx.createGain();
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

  // 2. Sub & Bassline path (true stereo low-pass!)
  splitter.connect(bassLp1L, 0);
  bassLp1L.connect(bassLp2L);
  bassLp2L.connect(bassGateL);
  bassGateL.connect(stereoMerger, 0, 0);

  splitter.connect(bassLp1R, 1);
  bassLp1R.connect(bassLp2R);
  bassLp2R.connect(bassGateR);
  bassGateR.connect(stereoMerger, 0, 1);

  bassLp2L.connect(bassGain);
  if (includeAnalysers) bassGain.connect(analysers.bass);

  // 3. Kick & Snare (Drums) path
  midSum.connect(kickLp);
  kickLp.connect(kickPunchGain);
  kickPunchGain.connect(drumsGain);

  midSum.connect(snareCrackBp);
  snareCrackBp.connect(snareCrackGain);
  snareCrackGain.connect(drumsGain);

  midSum.connect(snareSnapBp);
  snareSnapBp.connect(snareSnapGain);
  snareSnapGain.connect(drumsGain);

  if (includeAnalysers) drumsGain.connect(analysers.drums);
  connectMonoToStereoOut(drumsGain);

  // 4. Guitar / Piano / Melody path (true stereo Side reconstruction + tiny mid anchor)
  sideSum.connect(melodyHp);
  melodyHp.connect(melodyLp);
  melodyLp.connect(melodyGain);
  melodyGain.connect(melodySideToL);
  melodyGain.connect(melodySideToR);
  melodySideToL.connect(stereoMerger, 0, 0);
  melodySideToR.connect(stereoMerger, 0, 1);

  midSum.connect(melodyMonoBp);
  melodyMonoBp.connect(melodyMonoBleed);
  melodyMonoBleed.connect(stereoMerger, 0, 0);
  melodyMonoBleed.connect(stereoMerger, 0, 1);
  if (includeAnalysers) melodyGain.connect(analysers.melody);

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

  // 6. Backing / Strings / Pads (true stereo Side only)
  sideSum.connect(backingHp);
  backingHp.connect(backingLp);
  backingLp.connect(backingGain);
  backingGain.connect(backingSideToL);
  backingGain.connect(backingSideToR);
  backingSideToL.connect(stereoMerger, 0, 0);
  backingSideToR.connect(stereoMerger, 0, 1);
  if (includeAnalysers) backingGain.connect(analysers.backing);

  return {
    input,
    output,
    gains,
    analysers,
    pitchNode,
    setPitchSemitones: (semitones: number) => {
      const t = ctx.currentTime;
      const safeSemi = Number.isFinite(semitones) ? Math.max(-12, Math.min(12, semitones)) : 0;
      const active = Boolean(pitchNode) && Math.abs(safeSemi) >= 0.04;
      if (pitchNode) {
        pitchNode.port.postMessage({ semitones: active ? safeSemi : 0 });
      }
      // Instant non-overlapping swap prevents 0ms dry + granular buffer comb-filtering
      pitchDryGain.gain.cancelScheduledValues(t);
      pitchWetGain.gain.cancelScheduledValues(t);
      pitchDryGain.gain.setValueAtTime(active ? 0 : 1, t);
      pitchWetGain.gain.setValueAtTime(active ? 1 : 0, t);
    },
    setStemLevels: (levels) => {
      const t = ctx.currentTime;
      const safeLvl = (v: number | undefined, fallback = 1) =>
        typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(2, v)) : fallback;
      const lv = {
        vocals: safeLvl(levels.vocals, 1),
        bass: safeLvl(levels.bass, 1),
        drums: safeLvl(levels.drums, 1),
        melody: safeLvl(levels.melody, 1),
        percussion: safeLvl(levels.percussion, 1),
        backing: safeLvl(levels.backing, 1),
      };
      const ids: SixStemId[] = ['vocals', 'bass', 'drums', 'melody', 'percussion', 'backing'];
      const allFlat = ids.every((id) => Math.abs(lv[id] - 1) <= 0.03);
      // BOOST-ONLY mode: user raised one or more sliders (e.g. Bass 130%) without muting anything!
      // Keep the original full-quality song intact and cleanly add only the serial EQ boost!
      const isBoostOnly = !allFlat && ids.every((id) => lv[id] >= 0.96);

      const instrumentalKeys: SixStemId[] = ['bass', 'drums', 'melody', 'percussion', 'backing'];
      const activeInstrCount = instrumentalKeys.filter((id) => lv[id] >= 0.4).length;
      const isKaraokeMode = !allFlat && !isBoostOnly && lv.vocals <= 0.15 && activeInstrCount >= 3;

      const isOfflineCtx =
        typeof OfflineAudioContext !== 'undefined' && ctx instanceof OfflineAudioContext;
      const setStemParam = (param: AudioParam, val: number) => {
        if (!Number.isFinite(val)) return;
        if (isOfflineCtx) {
          param.cancelScheduledValues(t);
          param.setValueAtTime(val, t);
        } else {
          param.setTargetAtTime(val, t, 0.02);
        }
      };

      // Always update per-stem gains so LED meters remain responsive in every mode
      setStemParam(gains.vocals.gain, lv.vocals);
      setStemParam(gains.bass.gain, lv.bass);
      setStemParam(bassGateL.gain, lv.bass);
      setStemParam(bassGateR.gain, lv.bass);
      setStemParam(gains.drums.gain, lv.drums);
      setStemParam(gains.melody.gain, lv.melody);
      setStemParam(melodyMonoBleed.gain, lv.melody * 0.14);
      setStemParam(gains.percussion.gain, lv.percussion);
      setStemParam(percGateL.gain, lv.percussion);
      setStemParam(percGateR.gain, lv.percussion);
      setStemParam(gains.backing.gain, lv.backing);
      setStemParam(backingSideToL.gain, 1.05);
      setStemParam(backingSideToR.gain, -1.05);

      // Update phase-clean serial EQ boosts (dB) used only in isBoostOnly mode
      const toBoostDb = (lvl: number, maxDb: number) => Math.max(0, Math.min(maxDb, (lvl - 1) * maxDb * 2));
      const bassDb = toBoostDb(lv.bass, 7.5);
      const drumsDb = toBoostDb(lv.drums, 6.0);
      const vocDb = toBoostDb(lv.vocals, 5.5);
      const melDb = toBoostDb(lv.melody, 5.5);
      const percDb = toBoostDb(lv.percussion, 5.0);
      const backDb = toBoostDb(lv.backing, 4.5);

      setStemParam(boostBassShelf.gain, bassDb);
      setStemParam(boostDrumsKick.gain, drumsDb * 0.65);
      setStemParam(boostDrumsSnap.gain, drumsDb * 0.5);
      setStemParam(boostBackingWarm.gain, backDb);
      setStemParam(boostMelodyMid.gain, melDb);
      setStemParam(boostVocalPres.gain, vocDb);
      setStemParam(boostPercAir.gain, percDb);

      // Gentle headroom trim proportional to boost so sound stays loud, punchy & clipping-free
      const totalBoostDb = bassDb + drumsDb * 0.6 + vocDb * 0.5 + melDb * 0.5 + percDb * 0.35 + backDb * 0.4;
      const trimDb = -Math.min(3.5, totalBoostDb * 0.18);
      setStemParam(boostTrimGain.gain, Math.pow(10, trimDb / 20));

      // Karaoke instrumental bus gains (keeps full punchy beat & bass while dipping center vocal)
      const lowLvl = Math.max(lv.bass, lv.drums * 0.95);
      const sideLvl = Math.min(1.35, 0.62 * lv.melody + 0.5 * lv.backing);
      const airLvl = Math.min(1.2, 0.55 * lv.percussion + 0.2 * lv.melody);
      const midLvl = Math.min(0.85, 0.42 * lv.drums + 0.26 * lv.melody);
      setStemParam(kLowGainL.gain, lowLvl);
      setStemParam(kLowGainR.gain, lowLvl);
      setStemParam(kSideToL.gain, sideLvl);
      setStemParam(kSideToR.gain, -sideLvl);
      setStemParam(kMidTrim.gain, midLvl);
      setStemParam(kHighGainL.gain, airLvl);
      setStemParam(kHighGainR.gain, airLvl);

      // Non-overlapping bus switch prevents 0ms dry vs 6ms wetLimiter comb-filtering / hollow sound!
      dryBypassGain.gain.cancelScheduledValues(t);
      boostMasterGain.gain.cancelScheduledValues(t);
      karaokeMasterGain.gain.cancelScheduledValues(t);
      wetMasterGain.gain.cancelScheduledValues(t);

      if (allFlat) {
        dryBypassGain.gain.setValueAtTime(1, t);
        boostMasterGain.gain.setValueAtTime(0, t);
        karaokeMasterGain.gain.setValueAtTime(0, t);
        wetMasterGain.gain.setValueAtTime(0, t);
      } else if (isBoostOnly) {
        dryBypassGain.gain.setValueAtTime(0, t);
        boostMasterGain.gain.setValueAtTime(1, t);
        karaokeMasterGain.gain.setValueAtTime(0, t);
        wetMasterGain.gain.setValueAtTime(0, t);
      } else if (isKaraokeMode) {
        dryBypassGain.gain.setValueAtTime(0, t);
        boostMasterGain.gain.setValueAtTime(0, t);
        karaokeMasterGain.gain.setValueAtTime(1, t);
        wetMasterGain.gain.setValueAtTime(0, t);
      } else {
        dryBypassGain.gain.setValueAtTime(0, t);
        boostMasterGain.gain.setValueAtTime(0, t);
        karaokeMasterGain.gain.setValueAtTime(0, t);
        wetMasterGain.gain.setValueAtTime(1, t);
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
