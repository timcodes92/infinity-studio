import { MasteringPresetId, MasteringSettings } from '../types/studio';
import { globalAudio, PlaybackOwner } from './globalAudioManager';

/**
 * Near-unity per-channel headroom (-0.9 dB) so original imported songs preserve
 * their exact Google Files / native player punch, loudness, beat, and bass,
 * while leaving clean headroom against digital clipping during multi-track mixes.
 */
export const CHANNEL_HEADROOM_GAIN = 0.9;
export const SINGLE_SONG_UNITY_GAIN = 1.0;
export const BASS_BOOST_FREQ_HZ = 100;

export const MASTERING_PRESETS: Record<MasteringPresetId, Omit<MasteringSettings, 'preset' | 'bypass'>> = {
  universal: {
    eqLowGainDb: 0,
    eqLowFreq: BASS_BOOST_FREQ_HZ,
    eqMidGainDb: 0,
    eqMidFreq: 1400,
    eqMidQ: 0.9,
    eqHighGainDb: 0,
    eqHighFreq: 10500,
    compThresholdDb: -8,
    compRatio: 1.4,
    compAttackMs: 28,
    compReleaseMs: 180,
    stereoWidth: 100,
    limiterCeilingDb: -0.2,
    limiterDriveDb: 0,
  },
  fire: {
    eqLowGainDb: 3.0,
    eqLowFreq: BASS_BOOST_FREQ_HZ,
    eqMidGainDb: 0,
    eqMidFreq: 850,
    eqMidQ: 0.9,
    eqHighGainDb: 1.2,
    eqHighFreq: 10500,
    compThresholdDb: -10,
    compRatio: 1.6,
    compAttackMs: 25,
    compReleaseMs: 170,
    stereoWidth: 106,
    limiterCeilingDb: -0.3,
    limiterDriveDb: 0.5,
  },
  clarity: {
    eqLowGainDb: 0,
    eqLowFreq: BASS_BOOST_FREQ_HZ,
    eqMidGainDb: 0.8,
    eqMidFreq: 2800,
    eqMidQ: 1.0,
    eqHighGainDb: 1.8,
    eqHighFreq: 11000,
    compThresholdDb: -9,
    compRatio: 1.4,
    compAttackMs: 28,
    compReleaseMs: 190,
    stereoWidth: 104,
    limiterCeilingDb: -0.2,
    limiterDriveDb: 0,
  },
  tape: {
    eqLowGainDb: 1.8,
    eqLowFreq: BASS_BOOST_FREQ_HZ,
    eqMidGainDb: 0.4,
    eqMidFreq: 850,
    eqMidQ: 0.8,
    eqHighGainDb: -0.8,
    eqHighFreq: 9000,
    compThresholdDb: -10,
    compRatio: 1.5,
    compAttackMs: 30,
    compReleaseMs: 210,
    stereoWidth: 98,
    limiterCeilingDb: -0.3,
    limiterDriveDb: 0.4,
  },
};

export function createDefaultMastering(): MasteringSettings {
  return {
    preset: 'universal',
    bypass: true, // Original unmodified studio sound by default
    ...MASTERING_PRESETS.universal,
  };
}

/**
 * Detect untouched legacy default mastering objects persisted in older saved projects
 * so they cleanly upgrade to bit-exact Original bypass instead of squashing audio.
 */
export function isLegacyDefaultMastering(s: MasteringSettings | undefined | null): boolean {
  if (!s) return true;
  return (
    s.bypass === false &&
    s.preset === 'universal' &&
    Math.abs((s.eqLowGainDb ?? 0) - 1.5) < 0.05 &&
    Math.abs((s.eqHighGainDb ?? 0) - 1.4) < 0.05 &&
    Math.abs((s.compRatio ?? 1) - 2.0) < 0.05 &&
    Math.abs((s.stereoWidth ?? 100) - 108) < 1
  );
}

export interface MasteringChainNodes {
  input: GainNode;
  output: GainNode;
  lowEq: BiquadFilterNode;
  compressor: DynamicsCompressorNode;
  limiter: DynamicsCompressorNode;
  update: (settings: MasteringSettings) => void;
}

export interface LivePerformanceFxState {
  filterType: 'allpass' | 'lowpass' | 'highpass';
  filterFreq: number;
  filterQ: number;
  delayMix: number;
  delayTimeSec: number;
  tapeSpeedBoost: boolean;
}

export function buildMasteringChain(ctx: BaseAudioContext, initial: MasteringSettings): MasteringChainNodes {
  const input = ctx.createGain();
  const output = ctx.createGain();

  const finiteClamp = (val: number | undefined, fallback: number, min: number, max: number): number => {
    const n = typeof val === 'number' && Number.isFinite(val) ? val : fallback;
    return Math.max(min, Math.min(max, n));
  };

  // Gentle proportional headroom trim before EQ so boosting Bass stays punchy, warm, and loud
  // without choking or ducking vocals.
  const preEqTrim = ctx.createGain();
  preEqTrim.gain.value = 1.0;

  // Zero-latency serial EQ core (at 0 dB gain every BiquadFilter is exact bit-transparent unity H(z) = 1).
  const lowEq = ctx.createBiquadFilter();
  lowEq.type = 'lowshelf';
  lowEq.frequency.value = BASS_BOOST_FREQ_HZ;
  lowEq.gain.value = 0;

  const midEq = ctx.createBiquadFilter();
  midEq.type = 'peaking';
  midEq.frequency.value = 1400;
  midEq.Q.value = 0.9;
  midEq.gain.value = 0;

  const highEq = ctx.createBiquadFilter();
  highEq.type = 'highshelf';
  highEq.frequency.value = 10500;
  highEq.gain.value = 0;

  // Transparent soft-knee peak ceiling (strictly linear y = x for |x| <= 0.96, zero oversampling FIR coloration,
  // zero DynamicsCompressorNode lookahead delay or vocal pumping during Bass boosts!).
  const safetyClipper = ctx.createWaveShaper();
  const clipSamples = 4096;
  const clipCurve = new Float32Array(clipSamples);
  const kneeStart = 0.96;
  for (let i = 0; i < clipSamples; i++) {
    const x = (i * 2) / (clipSamples - 1) - 1;
    const absX = Math.abs(x);
    if (absX <= kneeStart) {
      clipCurve[i] = x;
    } else {
      const over = (absX - kneeStart) / (1 - kneeStart);
      const shaped = kneeStart + (1 - kneeStart) * Math.tanh(over);
      clipCurve[i] = Math.sign(x) * Math.min(0.995, shaped);
    }
  }
  safetyClipper.curve = clipCurve;
  safetyClipper.oversample = 'none';

  // Direct zero-latency output gate for Original & EQ-only (Bass Boost) modes
  const directEqGate = ctx.createGain();
  directEqGate.gain.value = 1;

  // Optional mastering dynamics / width / limiter gate (only engaged for Master Profiles or Limiter Drive > 0)
  const dynamicsBusGate = ctx.createGain();
  dynamicsBusGate.gain.value = 0;

  const compDryGain = ctx.createGain();
  const compWetGain = ctx.createGain();
  compDryGain.gain.value = 1;
  compWetGain.gain.value = 0;

  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -8;
  compressor.knee.value = 6;
  compressor.ratio.value = 1.4;
  compressor.attack.value = 0.028;
  compressor.release.value = 0.18;

  // Stereo imaging bypass switch so M/S splitter/merger never colors audio at 100% width
  const widthDryGain = ctx.createGain();
  const widthWetGain = ctx.createGain();
  widthDryGain.gain.value = 1;
  widthWetGain.gain.value = 0;

  const splitter = ctx.createChannelSplitter(2);
  const merger = ctx.createChannelMerger(2);

  // Mid = (L + R) * 0.5, Side = (L - R) * 0.5
  const lToMid = ctx.createGain();
  const rToMid = ctx.createGain();
  lToMid.gain.value = 0.5;
  rToMid.gain.value = 0.5;

  const lToSide = ctx.createGain();
  const rToSide = ctx.createGain();
  lToSide.gain.value = 0.5;
  rToSide.gain.value = -0.5;

  const midBus = ctx.createGain();
  const sideBus = ctx.createGain();

  // Reconstruct: L = Mid + Side, R = Mid - Side
  const midToL = ctx.createGain();
  const midToR = ctx.createGain();
  const sideToL = ctx.createGain();
  const sideToR = ctx.createGain();
  midToL.gain.value = 1;
  midToR.gain.value = 1;
  sideToL.gain.value = 1;
  sideToR.gain.value = -1;

  // Optional Loudness Drive + Peak Limiter (engaged ONLY when user explicitly raises Limiter Drive or picks a Master Profile)
  const driveGain = ctx.createGain();
  driveGain.gain.value = 1.0;

  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -0.2;
  limiter.knee.value = 1.0;
  limiter.ratio.value = 16;
  limiter.attack.value = 0.004;
  limiter.release.value = 0.12;

  const dynSafetyClipper = ctx.createWaveShaper();
  dynSafetyClipper.curve = clipCurve;
  dynSafetyClipper.oversample = 'none';

  // Wire serial zero-latency EQ core
  input.connect(preEqTrim);
  preEqTrim.connect(lowEq);
  lowEq.connect(midEq);
  midEq.connect(highEq);

  // Branch A: Pure zero-latency Original / Bass & EQ path (ZERO DynamicsCompressorNode!)
  highEq.connect(safetyClipper);
  safetyClipper.connect(directEqGate);
  directEqGate.connect(output);

  // Branch B: Full mastering dynamics path (only active when user enables Master Profile or Limiter Drive)
  const postCompBus = ctx.createGain();
  highEq.connect(compDryGain);
  compDryGain.connect(postCompBus);
  highEq.connect(compressor);
  compressor.connect(compWetGain);
  compWetGain.connect(postCompBus);

  postCompBus.connect(widthDryGain);
  widthDryGain.connect(driveGain);

  postCompBus.connect(splitter);
  splitter.connect(lToMid, 0);
  splitter.connect(rToMid, 1);
  lToMid.connect(midBus);
  rToMid.connect(midBus);

  splitter.connect(lToSide, 0);
  splitter.connect(rToSide, 1);
  lToSide.connect(sideBus);
  rToSide.connect(sideBus);

  midBus.connect(midToL);
  midBus.connect(midToR);
  sideBus.connect(sideToL);
  sideBus.connect(sideToR);

  midToL.connect(merger, 0, 0);
  sideToL.connect(merger, 0, 0);
  midToR.connect(merger, 0, 1);
  sideToR.connect(merger, 0, 1);

  merger.connect(widthWetGain);
  widthWetGain.connect(driveGain);

  driveGain.connect(limiter);
  limiter.connect(dynSafetyClipper);
  dynSafetyClipper.connect(dynamicsBusGate);
  dynamicsBusGate.connect(output);

  let activePath: 'direct' | 'dynamics' = 'direct';

  const switchOutputPath = (next: 'direct' | 'dynamics', t: number) => {
    if (next === activePath) {
      directEqGate.gain.cancelScheduledValues(t);
      dynamicsBusGate.gain.cancelScheduledValues(t);
      directEqGate.gain.setValueAtTime(next === 'direct' ? 1 : 0, t);
      dynamicsBusGate.gain.setValueAtTime(next === 'dynamics' ? 1 : 0, t);
      return;
    }
    activePath = next;
    // Hard non-overlapping swap prevents 0ms vs 6ms DynamicsCompressor comb-filtering!
    directEqGate.gain.cancelScheduledValues(t);
    dynamicsBusGate.gain.cancelScheduledValues(t);
    directEqGate.gain.setValueAtTime(next === 'direct' ? 1 : 0, t);
    dynamicsBusGate.gain.setValueAtTime(next === 'dynamics' ? 1 : 0, t);
  };

  const isOfflineCtx =
    typeof OfflineAudioContext !== 'undefined' && ctx instanceof OfflineAudioContext;

  const setSmooth = (param: AudioParam, target: number, t: number, tc = 0.015) => {
    if (!Number.isFinite(target)) return;
    try {
      param.cancelScheduledValues(t);
      if (isOfflineCtx) {
        param.setValueAtTime(target, t);
      } else {
        param.setTargetAtTime(target, t, tc);
      }
    } catch {
      param.value = target;
    }
  };

  const update = (s: MasteringSettings) => {
    const t = ctx.currentTime;

    if (!s || s.bypass) {
      // Exact zero-latency Original unity sound: zero trim, zero EQ, zero compressor, zero limiter!
      preEqTrim.gain.cancelScheduledValues(t);
      preEqTrim.gain.setValueAtTime(1.0, t);
      lowEq.type = 'lowshelf';
      lowEq.frequency.cancelScheduledValues(t);
      lowEq.frequency.setValueAtTime(BASS_BOOST_FREQ_HZ, t);
      lowEq.gain.cancelScheduledValues(t);
      lowEq.gain.setValueAtTime(0, t);
      midEq.gain.cancelScheduledValues(t);
      midEq.gain.setValueAtTime(0, t);
      highEq.gain.cancelScheduledValues(t);
      highEq.gain.setValueAtTime(0, t);
      switchOutputPath('direct', t);
      return;
    }

    const bassGainDb = finiteClamp(s.eqLowGainDb, 0, -12, 15);
    const midGainDb = finiteClamp(s.eqMidGainDb, 0, -12, 12);
    const highGainDb = finiteClamp(s.eqHighGainDb, 0, -12, 12);
    const widthPct = finiteClamp(s.stereoWidth, 100, 0, 160);
    const driveDb = finiteClamp(s.limiterDriveDb, 0, 0, 6);
    const safeCeilingDb = finiteClamp(s.limiterCeilingDb, -0.2, -4, -0.1);
    const compRatio = finiteClamp(s.compRatio, 1.4, 1, 4);
    const compThresholdDb = finiteClamp(s.compThresholdDb, -8, -24, 0);

    // Gentle proportional headroom trim so Bass boost stays deep & loud without choking vocals
    const posBass = Math.max(0, bassGainDb);
    const posMid = Math.max(0, midGainDb);
    const posHigh = Math.max(0, highGainDb);
    const trimDb = -Math.min(3.5, posBass * 0.2 + posMid * 0.12 + posHigh * 0.1);
    setSmooth(preEqTrim.gain, Math.pow(10, trimDb / 20), t, 0.015);

    const bassFreq = finiteClamp(s.eqLowFreq, BASS_BOOST_FREQ_HZ, 45, 200);
    lowEq.type = 'lowshelf';
    setSmooth(lowEq.frequency, bassFreq, t, 0.015);
    setSmooth(lowEq.gain, bassGainDb, t, 0.015);

    setSmooth(midEq.frequency, finiteClamp(s.eqMidFreq, 1400, 250, 6000), t, 0.015);
    setSmooth(midEq.Q, finiteClamp(s.eqMidQ, 0.9, 0.4, 3), t, 0.015);
    setSmooth(midEq.gain, midGainDb, t, 0.015);

    setSmooth(highEq.frequency, finiteClamp(s.eqHighFreq, 10500, 2500, 16000), t, 0.015);
    setSmooth(highEq.gain, highGainDb, t, 0.015);

    const useComp = compRatio > 1.45 || compThresholdDb < -10;
    const useMsMatrix = Math.abs(widthPct - 100) >= 1;
    const useDynamicsBus = useComp || useMsMatrix || driveDb >= 0.05;

    if (!useDynamicsBus) {
      // Pure zero-latency EQ / Bass Boost path — NO DynamicsCompressorNode delay or vocal pumping!
      switchOutputPath('direct', t);
      return;
    }

    compDryGain.gain.cancelScheduledValues(t);
    compWetGain.gain.cancelScheduledValues(t);
    compDryGain.gain.setValueAtTime(useComp ? 0 : 1, t);
    compWetGain.gain.setValueAtTime(useComp ? 1 : 0, t);
    setSmooth(compressor.threshold, compThresholdDb, t, 0.02);
    setSmooth(compressor.ratio, compRatio, t, 0.02);
    setSmooth(compressor.attack, Math.max(0.015, finiteClamp(s.compAttackMs, 28, 5, 100) / 1000), t, 0.02);
    setSmooth(compressor.release, Math.max(0.08, finiteClamp(s.compReleaseMs, 180, 40, 500) / 1000), t, 0.02);
    setSmooth(compressor.knee, 6, t, 0.02);

    widthDryGain.gain.cancelScheduledValues(t);
    widthWetGain.gain.cancelScheduledValues(t);
    widthDryGain.gain.setValueAtTime(useMsMatrix ? 0 : 1, t);
    widthWetGain.gain.setValueAtTime(useMsMatrix ? 1 : 0, t);
    setSmooth(sideBus.gain, finiteClamp(widthPct / 100, 1, 0, 1.6), t, 0.02);

    setSmooth(driveGain.gain, Math.pow(10, driveDb / 20), t, 0.02);
    setSmooth(limiter.threshold, safeCeilingDb, t, 0.015);
    setSmooth(limiter.knee, 1.0, t, 0.015);
    setSmooth(limiter.ratio, 16, t, 0.015);
    setSmooth(limiter.attack, 0.004, t, 0.015);
    setSmooth(limiter.release, 0.12, t, 0.015);

    switchOutputPath('dynamics', t);
  };

  update(initial);

  return { input, output, lowEq, compressor, limiter, update };
}

class AudioEngineHub {
  private ctx: AudioContext | null = null;
  private mastering: MasteringChainNodes | null = null;
  private fxDryGain: GainNode | null = null;
  private fxWetGain: GainNode | null = null;
  private fxFilter: BiquadFilterNode | null = null;
  private fxDelayNode: DelayNode | null = null;
  private fxDelayFeedback: GainNode | null = null;
  private fxDelayWet: GainNode | null = null;
  private analyserL: AnalyserNode | null = null;
  private analyserR: AnalyserNode | null = null;
  private meterBufL: Float32Array<ArrayBuffer> | null = null;
  private meterBufR: Float32Array<ArrayBuffer> | null = null;
  private meterSplitter: ChannelSplitterNode | null = null;
  private masterGain: GainNode | null = null;
  private reverbImpulse: AudioBuffer | null = null;
  private currentSettings: MasteringSettings = createDefaultMastering();
  private gestureHooked = false;
  private silentUnlocked = false;
  private lastInterruptedAt = 0;

  constructor() {
    if (typeof window !== 'undefined' && !this.gestureHooked) {
      this.gestureHooked = true;
      const unlock = () => {
        const ctx = this.getContext();
        if (ctx.state === 'suspended') {
          void ctx.resume();
        }
        if (!this.silentUnlocked) {
          this.silentUnlocked = true;
          try {
            const buf = ctx.createBuffer(1, 1, 22050);
            const src = ctx.createBufferSource();
            src.buffer = buf;
            src.connect(ctx.destination);
            src.start(0);
          } catch {
            // ignore
          }
        }
      };
      window.addEventListener('pointerdown', unlock, { passive: true, capture: true });
      window.addEventListener('touchstart', unlock, { passive: true, capture: true });
      window.addEventListener('click', unlock, { passive: true, capture: true });
      window.addEventListener('keydown', unlock, { passive: true, capture: true });
    }
  }

  public claimPlayback(owner: PlaybackOwner, stopFn: () => void) {
    globalAudio.claim(owner, stopFn);
  }

  public releasePlayback(owner: PlaybackOwner) {
    globalAudio.release(owner);
  }

  public stopActivePlayback() {
    globalAudio.stopAll();
  }

  public getContext(): AudioContext {
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      // Default buffer sizing avoids crackling/dropouts on Android, Bluetooth & mobile browsers
      this.ctx = new Ctor();
      this.ctx.onstatechange = () => {
        const c = this.ctx;
        if (!c) return;
        const hidden = typeof document !== 'undefined' && document.hidden;
        if (c.state === 'suspended' || (c.state as string) === 'interrupted') {
          this.lastInterruptedAt = Date.now();
          if (!hidden && globalAudio.getActiveOwner() !== null) {
            void c.resume().catch(() => {});
          }
        }
      };
      this.setupMasterBus(this.ctx);
    }
    const isHidden = typeof document !== 'undefined' && document.hidden;
    if ((this.ctx.state === 'suspended' || (this.ctx.state as string) === 'interrupted') && !isHidden) {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public async resumeContext(): Promise<AudioContext> {
    const ctx = this.getContext();
    if (typeof document !== 'undefined' && document.hidden) {
      return ctx;
    }
    if (ctx.state !== 'running') {
      try {
        await ctx.resume();
      } catch {
        // ignore
      }
    }
    return ctx;
  }

  public getLastInterruptedAt(): number {
    return this.lastInterruptedAt;
  }

  /**
   * Extra-resilient resume used right after getUserMedia() / Bluetooth route changes,
   * where mobile browsers briefly interrupt, suspend, or freeze AudioContext.currentTime.
   */
  public async forceResumeContext(): Promise<AudioContext> {
    const ctx = this.getContext();
    if (typeof document !== 'undefined' && document.hidden) {
      return ctx;
    }
    for (let attempt = 0; attempt < 4 && ctx.state !== 'running'; attempt++) {
      try {
        await ctx.resume();
      } catch {
        // ignore and retry once route settles
      }
      if ((ctx.state as string) === 'running') break;
      await new Promise((r) => window.setTimeout(r, 60 * (attempt + 1)));
    }
    // Detect Android Chrome silent clock-freeze after mic route switches and kick the audio sink once
    if ((ctx.state as string) === 'running') {
      const t0 = ctx.currentTime;
      await new Promise((r) => window.setTimeout(r, 45));
      if (ctx.currentTime <= t0 + 0.001 && !document.hidden) {
        this.lastInterruptedAt = Date.now();
        try {
          await ctx.suspend();
          await new Promise((r) => window.setTimeout(r, 25));
          await ctx.resume();
        } catch {
          // ignore
        }
      }
    }
    return ctx;
  }

  public async suspendContext(): Promise<void> {
    if (this.ctx && this.ctx.state === 'running') {
      try {
        await this.ctx.suspend();
      } catch {
        // ignore
      }
    }
  }

  private setupMasterBus(ctx: AudioContext) {
    this.mastering = buildMasteringChain(ctx, this.currentSettings);

    // Performance XY FX Stage with TRUE bit-clean dry bypass when idle
    this.fxDryGain = ctx.createGain();
    this.fxDryGain.gain.value = 1;
    this.fxWetGain = ctx.createGain();
    this.fxWetGain.gain.value = 0;

    this.fxFilter = ctx.createBiquadFilter();
    this.fxFilter.type = 'allpass';
    this.fxFilter.frequency.value = 18000;
    this.fxFilter.Q.value = 1.0;

    this.fxDelayNode = ctx.createDelay(1.2);
    this.fxDelayNode.delayTime.value = 0.275;
    this.fxDelayFeedback = ctx.createGain();
    this.fxDelayFeedback.gain.value = 0.42;
    const fxDelayTone = ctx.createBiquadFilter();
    fxDelayTone.type = 'lowpass';
    fxDelayTone.frequency.value = 4200;
    this.fxDelayWet = ctx.createGain();
    this.fxDelayWet.gain.value = 0;

    // Clean unity master output
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 1.0;

    this.meterSplitter = ctx.createChannelSplitter(2);
    this.analyserL = ctx.createAnalyser();
    this.analyserR = ctx.createAnalyser();
    this.analyserL.fftSize = 1024;
    this.analyserR.fftSize = 1024;

    // Pure dry path straight through (zero allpass phase shift when XY pad is centered)
    this.mastering.output.connect(this.fxDryGain);
    this.fxDryGain.connect(this.masterGain);

    // Wet FX filter path (engaged only when user moves XY pad away from center)
    this.mastering.output.connect(this.fxFilter);
    this.fxFilter.connect(this.fxWetGain);
    this.fxWetGain.connect(this.masterGain);

    // Parallel beat-synced performance delay loop (muted by default: fxDelayWet = 0)
    this.fxFilter.connect(this.fxDelayWet);
    this.fxDelayWet.connect(this.fxDelayNode);
    this.fxDelayNode.connect(fxDelayTone);
    fxDelayTone.connect(this.fxDelayFeedback);
    this.fxDelayFeedback.connect(this.fxDelayNode);
    fxDelayTone.connect(this.masterGain);

    this.masterGain.connect(this.meterSplitter);
    this.meterSplitter.connect(this.analyserL, 0);
    this.meterSplitter.connect(this.analyserR, 1);
    this.masterGain.connect(ctx.destination);
  }

  public setPerformanceFx(state: Partial<LivePerformanceFxState>) {
    const ctx = this.getContext();
    const t = ctx.currentTime;
    const delayActive = typeof state.delayMix === 'number' && state.delayMix > 0.01;
    const filterActive = state.filterType === 'lowpass' || state.filterType === 'highpass';

    if (this.fxDryGain && this.fxWetGain) {
      this.fxDryGain.gain.setTargetAtTime(filterActive ? 0 : 1, t, 0.02);
      this.fxWetGain.gain.setTargetAtTime(filterActive ? 1 : 0, t, 0.02);
    }

    if (this.fxFilter) {
      if (state.filterType) {
        this.fxFilter.type = state.filterType;
      }
      if (typeof state.filterFreq === 'number') {
        this.fxFilter.frequency.setTargetAtTime(Math.max(40, Math.min(20000, state.filterFreq)), t, 0.02);
      }
      if (typeof state.filterQ === 'number') {
        this.fxFilter.Q.setTargetAtTime(Math.max(0.5, Math.min(12, state.filterQ)), t, 0.02);
      }
    }
    if (this.fxDelayWet && typeof state.delayMix === 'number') {
      this.fxDelayWet.gain.setTargetAtTime(delayActive ? Math.max(0, Math.min(0.85, state.delayMix)) : 0, t, 0.02);
    }
    if (this.fxDelayNode && typeof state.delayTimeSec === 'number') {
      this.fxDelayNode.delayTime.setTargetAtTime(Math.max(0.04, Math.min(1.0, state.delayTimeSec)), t, 0.02);
    }
  }

  public resetPerformanceFx() {
    this.setPerformanceFx({
      filterType: 'allpass',
      filterFreq: 18000,
      filterQ: 1.0,
      delayMix: 0,
    });
  }

  public getMasterInput(): GainNode {
    this.getContext();
    return this.mastering!.input;
  }

  public updateMastering(settings: MasteringSettings) {
    this.currentSettings = settings;
    if (this.mastering) {
      this.mastering.update(settings);
    }
  }

  public getMasterMeters(): { peakL: number; peakR: number; lufs: number; grDb: number } {
    if (!this.analyserL || !this.analyserR || !this.mastering) {
      return { peakL: 0, peakR: 0, lufs: -60, grDb: 0 };
    }
    const len = this.analyserL.fftSize;
    if (!this.meterBufL || this.meterBufL.length !== len) {
      this.meterBufL = new Float32Array(len);
    }
    if (!this.meterBufR || this.meterBufR.length !== len) {
      this.meterBufR = new Float32Array(len);
    }
    const bufL = this.meterBufL;
    const bufR = this.meterBufR;
    this.analyserL.getFloatTimeDomainData(bufL);
    this.analyserR.getFloatTimeDomainData(bufR);

    let peakL = 0;
    let peakR = 0;
    let sumSq = 0;
    for (let i = 0; i < bufL.length; i += 2) {
      const absL = Math.abs(bufL[i]);
      const absR = Math.abs(bufR[i]);
      if (absL > peakL) peakL = absL;
      if (absR > peakR) peakR = absR;
      sumSq += 0.5 * (bufL[i] * bufL[i] + bufR[i] * bufR[i]);
    }
    const rms = Math.sqrt(sumSq / (bufL.length / 2));
    const lufs = rms > 0.00001 ? Math.max(-60, Math.min(0, 20 * Math.log10(rms) - 0.691)) : -60;
    const grDb = (this.mastering.compressor.reduction || 0) + (this.mastering.limiter.reduction || 0);

    return { peakL, peakR, lufs, grDb };
  }

  public getReverbImpulse(ctx: BaseAudioContext): AudioBuffer {
    if (this.reverbImpulse && this.reverbImpulse.sampleRate === ctx.sampleRate) {
      return this.reverbImpulse;
    }
    const duration = 2.4;
    const length = Math.floor(ctx.sampleRate * duration);
    const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        const decay = Math.pow(1 - i / length, 2.8);
        data[i] = (Math.random() * 2 - 1) * decay;
      }
    }
    this.reverbImpulse = impulse;
    return impulse;
  }

  public playMetronomeClick(time: number, accent: boolean) {
    const ctx = this.getContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(accent ? 1320 : 880, time);
    osc.frequency.exponentialRampToValueAtTime(accent ? 660 : 440, time + 0.045);

    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(accent ? 0.28 : 0.16, time + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.055);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(time);
    osc.stop(time + 0.06);
  }
}

export const audioHub = new AudioEngineHub();
