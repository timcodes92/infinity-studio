import { MasteringPresetId, MasteringSettings } from '../types/studio';
import { globalAudio, PlaybackOwner } from './globalAudioManager';

export const CHANNEL_HEADROOM_GAIN = 0.45;
export const BASS_BOOST_FREQ_HZ = 110;

export const MASTERING_PRESETS: Record<MasteringPresetId, Omit<MasteringSettings, 'preset' | 'bypass'>> = {
  universal: {
    eqLowGainDb: 1.5,
    eqLowFreq: BASS_BOOST_FREQ_HZ,
    eqMidGainDb: 0.3,
    eqMidFreq: 1400,
    eqMidQ: 1.0,
    eqHighGainDb: 1.4,
    eqHighFreq: 10500,
    compThresholdDb: -16,
    compRatio: 2.0,
    compAttackMs: 18,
    compReleaseMs: 150,
    stereoWidth: 108,
    limiterCeilingDb: -0.8,
    limiterDriveDb: 0.4,
  },
  fire: {
    eqLowGainDb: 3.5,
    eqLowFreq: BASS_BOOST_FREQ_HZ,
    eqMidGainDb: -0.5,
    eqMidFreq: 650,
    eqMidQ: 1.2,
    eqHighGainDb: 2.0,
    eqHighFreq: 10500,
    compThresholdDb: -18,
    compRatio: 2.6,
    compAttackMs: 12,
    compReleaseMs: 130,
    stereoWidth: 116,
    limiterCeilingDb: -0.8,
    limiterDriveDb: 1.0,
  },
  clarity: {
    eqLowGainDb: 0,
    eqLowFreq: BASS_BOOST_FREQ_HZ,
    eqMidGainDb: 1.4,
    eqMidFreq: 2800,
    eqMidQ: 1.4,
    eqHighGainDb: 2.4,
    eqHighFreq: 11000,
    compThresholdDb: -14,
    compRatio: 2.0,
    compAttackMs: 20,
    compReleaseMs: 180,
    stereoWidth: 112,
    limiterCeilingDb: -0.8,
    limiterDriveDb: 0.5,
  },
  tape: {
    eqLowGainDb: 2.0,
    eqLowFreq: BASS_BOOST_FREQ_HZ,
    eqMidGainDb: 0.7,
    eqMidFreq: 850,
    eqMidQ: 0.8,
    eqHighGainDb: -1.4,
    eqHighFreq: 8500,
    compThresholdDb: -16,
    compRatio: 2.5,
    compAttackMs: 26,
    compReleaseMs: 220,
    stereoWidth: 96,
    limiterCeilingDb: -0.8,
    limiterDriveDb: 0.8,
  },
};

export function createDefaultMastering(): MasteringSettings {
  return {
    preset: 'universal',
    bypass: false,
    ...MASTERING_PRESETS.universal,
  };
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

  // Sub-sonic 28Hz highpass prevents DC/sub-rumble buildup when summing Beat + Piano + Songs
  const subSonicHp = ctx.createBiquadFilter();
  subSonicHp.type = 'highpass';
  subSonicHp.frequency.value = 28;
  subSonicHp.Q.value = 0.707;
  input.connect(subSonicHp);

  // Safety bypass path still goes through master limiter so multi-track sums never clip the speakers
  const dryBypassGain = ctx.createGain();
  const processedGain = ctx.createGain();

  // Real Bass Boost BiquadFilterNode (lowshelf @ 110 Hz, -12dB to +15dB)
  const lowEq = ctx.createBiquadFilter();
  lowEq.type = 'lowshelf';
  lowEq.frequency.value = BASS_BOOST_FREQ_HZ;

  const midEq = ctx.createBiquadFilter();
  midEq.type = 'peaking';

  const highEq = ctx.createBiquadFilter();
  highEq.type = 'highshelf';

  const compressor = ctx.createDynamicsCompressor();

  // Mid-Side Stereo Imager using ChannelSplitter -> M/S Gain Matrix -> ChannelMerger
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

  // Transparent safety ceiling & Master Limiter (DynamicsCompressorNode)
  const driveGain = ctx.createGain();
  const limiter = ctx.createDynamicsCompressor();
  const safetyClipper = ctx.createWaveShaper();
  const clipSamples = 2048;
  const clipCurve = new Float32Array(clipSamples);
  const kneeStart = 0.94;
  for (let i = 0; i < clipSamples; i++) {
    const x = (i * 2) / (clipSamples - 1) - 1;
    const absX = Math.abs(x);
    if (absX <= kneeStart) {
      clipCurve[i] = x;
    } else {
      const over = (absX - kneeStart) / (1 - kneeStart);
      const shaped = kneeStart + (1 - kneeStart) * Math.tanh(over * 1.15);
      clipCurve[i] = Math.sign(x) * Math.min(0.985, shaped);
    }
  }
  safetyClipper.curve = clipCurve;
  safetyClipper.oversample = 'none';
  const ceilingGain = ctx.createGain();

  // Processed Mastering Branch
  subSonicHp.connect(lowEq);
  lowEq.connect(midEq);
  midEq.connect(highEq);
  highEq.connect(compressor);
  compressor.connect(splitter);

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

  merger.connect(driveGain);
  driveGain.connect(processedGain);

  // Bypass branch feeds directly into master limiter so Bass Boost/EQ bypass stays protected from multi-track clipping
  subSonicHp.connect(dryBypassGain);
  dryBypassGain.connect(limiter);
  processedGain.connect(limiter);

  limiter.connect(safetyClipper);
  safetyClipper.connect(ceilingGain);
  ceilingGain.connect(output);

  const update = (s: MasteringSettings) => {
    const t = ctx.currentTime;

    // Master Limiter stays active at all times to keep multi-track + beat mixing crystal clear & distortion-free
    const safeCeilingDb = Math.max(-6, Math.min(-0.2, Number.isFinite(s.limiterCeilingDb) ? s.limiterCeilingDb : -0.8));
    limiter.threshold.setTargetAtTime(safeCeilingDb, t, 0.015);
    limiter.knee.setTargetAtTime(3.0, t, 0.015);
    limiter.ratio.setTargetAtTime(14, t, 0.015);
    limiter.attack.setTargetAtTime(0.001, t, 0.015);
    limiter.release.setTargetAtTime(0.12, t, 0.015);

    const ceilingLinear = Math.pow(10, safeCeilingDb / 20);
    ceilingGain.gain.setTargetAtTime(Math.min(0.98, ceilingLinear * 0.98), t, 0.015);

    if (s.bypass) {
      dryBypassGain.gain.setTargetAtTime(1, t, 0.015);
      processedGain.gain.setTargetAtTime(0, t, 0.015);
      return;
    }

    dryBypassGain.gain.setTargetAtTime(0, t, 0.015);
    processedGain.gain.setTargetAtTime(1, t, 0.015);

    // Real-time Bass Boost BiquadFilterNode (lowshelf at 110Hz, -12dB to +15dB)
    const bassFreq = Math.max(40, Math.min(250, s.eqLowFreq || BASS_BOOST_FREQ_HZ));
    const bassGainDb = Math.max(-12, Math.min(15, Number.isFinite(s.eqLowGainDb) ? s.eqLowGainDb : 0));
    lowEq.type = 'lowshelf';
    lowEq.frequency.setTargetAtTime(bassFreq, t, 0.015);
    lowEq.gain.setTargetAtTime(bassGainDb, t, 0.015);

    midEq.frequency.setTargetAtTime(Math.max(250, Math.min(6000, s.eqMidFreq || 1400)), t, 0.015);
    midEq.Q.setTargetAtTime(Math.max(0.4, Math.min(4, s.eqMidQ || 1)), t, 0.015);
    midEq.gain.setTargetAtTime(Math.max(-12, Math.min(12, s.eqMidGainDb || 0)), t, 0.015);

    highEq.frequency.setTargetAtTime(Math.max(2500, Math.min(16000, s.eqHighFreq || 10500)), t, 0.015);
    highEq.gain.setTargetAtTime(Math.max(-12, Math.min(12, s.eqHighGainDb || 0)), t, 0.015);

    compressor.threshold.setTargetAtTime(Math.max(-40, Math.min(0, s.compThresholdDb)), t, 0.02);
    compressor.ratio.setTargetAtTime(Math.max(1, Math.min(16, s.compRatio)), t, 0.02);
    compressor.attack.setTargetAtTime(Math.max(0.001, s.compAttackMs / 1000), t, 0.02);
    compressor.release.setTargetAtTime(Math.max(0.02, s.compReleaseMs / 1000), t, 0.02);
    compressor.knee.setTargetAtTime(6, t, 0.02);

    const widthRatio = Math.max(0, Math.min(2, (s.stereoWidth ?? 100) / 100));
    sideBus.gain.setTargetAtTime(widthRatio, t, 0.02);

    const driveDb = Math.max(0, Math.min(12, Number.isFinite(s.limiterDriveDb) ? s.limiterDriveDb : 0));
    const driveLinear = Math.pow(10, driveDb / 20);
    driveGain.gain.setTargetAtTime(driveLinear, t, 0.02);
  };

  update(initial);

  return { input, output, lowEq, compressor, limiter, update };
}

class AudioEngineHub {
  private ctx: AudioContext | null = null;
  private mastering: MasteringChainNodes | null = null;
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
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new Ctor({ latencyHint: 'interactive' });
      this.setupMasterBus(this.ctx);
    }
    const isHidden = typeof document !== 'undefined' && document.hidden;
    if (this.ctx.state === 'suspended' && !isHidden) {
      void this.ctx.resume();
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

    // Performance XY FX Stage placed smoothly right after mastering output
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

    // Clean unity master output (headroom & brickwall limiting enforced upstream)
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 1.0;

    this.meterSplitter = ctx.createChannelSplitter(2);
    this.analyserL = ctx.createAnalyser();
    this.analyserR = ctx.createAnalyser();
    this.analyserL.fftSize = 1024;
    this.analyserR.fftSize = 1024;

    this.mastering.output.connect(this.fxFilter);
    this.fxFilter.connect(this.masterGain);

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
      this.fxDelayWet.gain.setTargetAtTime(Math.max(0, Math.min(0.85, state.delayMix)), t, 0.02);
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
