import { MasteringPresetId, MasteringSettings } from '../types/studio';
import { globalAudio, PlaybackOwner } from './globalAudioManager';

export const MASTERING_PRESETS: Record<MasteringPresetId, Omit<MasteringSettings, 'preset' | 'bypass'>> = {
  universal: {
    eqLowGainDb: 1.8,
    eqLowFreq: 85,
    eqMidGainDb: 0.6,
    eqMidFreq: 1200,
    eqMidQ: 1.0,
    eqHighGainDb: 2.2,
    eqHighFreq: 9500,
    compThresholdDb: -14,
    compRatio: 3.0,
    compAttackMs: 12,
    compReleaseMs: 140,
    stereoWidth: 115,
    limiterCeilingDb: -0.3,
    limiterDriveDb: 2.5,
  },
  fire: {
    eqLowGainDb: 4.2,
    eqLowFreq: 70,
    eqMidGainDb: -1.0,
    eqMidFreq: 650,
    eqMidQ: 1.2,
    eqHighGainDb: 3.5,
    eqHighFreq: 10500,
    compThresholdDb: -18,
    compRatio: 4.5,
    compAttackMs: 8,
    compReleaseMs: 110,
    stereoWidth: 130,
    limiterCeilingDb: -0.2,
    limiterDriveDb: 4.5,
  },
  clarity: {
    eqLowGainDb: -0.5,
    eqLowFreq: 100,
    eqMidGainDb: 2.2,
    eqMidFreq: 2800,
    eqMidQ: 1.4,
    eqHighGainDb: 4.0,
    eqHighFreq: 11000,
    compThresholdDb: -12,
    compRatio: 2.5,
    compAttackMs: 18,
    compReleaseMs: 180,
    stereoWidth: 125,
    limiterCeilingDb: -0.5,
    limiterDriveDb: 1.8,
  },
  tape: {
    eqLowGainDb: 2.5,
    eqLowFreq: 110,
    eqMidGainDb: 1.2,
    eqMidFreq: 850,
    eqMidQ: 0.8,
    eqHighGainDb: -1.8,
    eqHighFreq: 8500,
    compThresholdDb: -16,
    compRatio: 3.5,
    compAttackMs: 25,
    compReleaseMs: 220,
    stereoWidth: 96,
    limiterCeilingDb: -0.6,
    limiterDriveDb: 3.0,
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
  compressor: DynamicsCompressorNode;
  limiter: DynamicsCompressorNode;
  update: (settings: MasteringSettings) => void;
}

export function buildMasteringChain(ctx: BaseAudioContext, initial: MasteringSettings): MasteringChainNodes {
  const input = ctx.createGain();
  const output = ctx.createGain();

  const lowEq = ctx.createBiquadFilter();
  lowEq.type = 'lowshelf';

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

  // Drive + Brickwall Limiter + Soft Safety Clipper (prevents inter-sample overshoot clipping)
  const driveGain = ctx.createGain();
  const limiter = ctx.createDynamicsCompressor();
  const safetyClipper = ctx.createWaveShaper();
  const clipCurve = new Float32Array(1024);
  for (let i = 0; i < 1024; i++) {
    const x = (i * 2) / 1023 - 1;
    clipCurve[i] = Math.tanh(x * 1.15) / Math.tanh(1.15);
  }
  safetyClipper.curve = clipCurve;
  safetyClipper.oversample = '2x';
  const ceilingGain = ctx.createGain();

  // Connect graph
  input.connect(lowEq);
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
  driveGain.connect(limiter);
  limiter.connect(safetyClipper);
  safetyClipper.connect(ceilingGain);
  ceilingGain.connect(output);

  const update = (s: MasteringSettings) => {
    const t = ctx.currentTime;
    if (s.bypass) {
      lowEq.gain.setTargetAtTime(0, t, 0.02);
      midEq.gain.setTargetAtTime(0, t, 0.02);
      highEq.gain.setTargetAtTime(0, t, 0.02);
      compressor.threshold.setTargetAtTime(0, t, 0.02);
      compressor.ratio.setTargetAtTime(1, t, 0.02);
      sideBus.gain.setTargetAtTime(1, t, 0.02);
      driveGain.gain.setTargetAtTime(1, t, 0.02);
      limiter.threshold.setTargetAtTime(-0.3, t, 0.02);
      limiter.ratio.setTargetAtTime(20, t, 0.02);
      ceilingGain.gain.setTargetAtTime(0.95, t, 0.02);
      return;
    }

    lowEq.frequency.setTargetAtTime(s.eqLowFreq, t, 0.02);
    lowEq.gain.setTargetAtTime(s.eqLowGainDb, t, 0.02);

    midEq.frequency.setTargetAtTime(s.eqMidFreq, t, 0.02);
    midEq.Q.setTargetAtTime(s.eqMidQ, t, 0.02);
    midEq.gain.setTargetAtTime(s.eqMidGainDb, t, 0.02);

    highEq.frequency.setTargetAtTime(s.eqHighFreq, t, 0.02);
    highEq.gain.setTargetAtTime(s.eqHighGainDb, t, 0.02);

    compressor.threshold.setTargetAtTime(s.compThresholdDb, t, 0.02);
    compressor.ratio.setTargetAtTime(s.compRatio, t, 0.02);
    compressor.attack.setTargetAtTime(s.compAttackMs / 1000, t, 0.02);
    compressor.release.setTargetAtTime(s.compReleaseMs / 1000, t, 0.02);
    compressor.knee.setTargetAtTime(6, t, 0.02);

    const widthRatio = Math.max(0, Math.min(2, s.stereoWidth / 100));
    sideBus.gain.setTargetAtTime(widthRatio, t, 0.02);

    const driveLinear = Math.pow(10, s.limiterDriveDb / 20);
    driveGain.gain.setTargetAtTime(driveLinear, t, 0.02);

    limiter.threshold.setTargetAtTime(s.limiterCeilingDb, t, 0.02);
    limiter.knee.setTargetAtTime(0, t, 0.02);
    limiter.ratio.setTargetAtTime(20, t, 0.02);
    limiter.attack.setTargetAtTime(0.001, t, 0.02);
    limiter.release.setTargetAtTime(0.08, t, 0.02);

    const ceilingLinear = Math.pow(10, s.limiterCeilingDb / 20);
    ceilingGain.gain.setTargetAtTime(Math.min(0.96, ceilingLinear * 0.96), t, 0.02);
  };

  update(initial);

  return { input, output, compressor, limiter, update };
}

class AudioEngineHub {
  private ctx: AudioContext | null = null;
  private mastering: MasteringChainNodes | null = null;
  private analyserL: AnalyserNode | null = null;
  private analyserR: AnalyserNode | null = null;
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
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 0.92;

    this.meterSplitter = ctx.createChannelSplitter(2);
    this.analyserL = ctx.createAnalyser();
    this.analyserR = ctx.createAnalyser();
    this.analyserL.fftSize = 1024;
    this.analyserR.fftSize = 1024;

    this.mastering.output.connect(this.masterGain);
    this.masterGain.connect(this.meterSplitter);
    this.meterSplitter.connect(this.analyserL, 0);
    this.meterSplitter.connect(this.analyserR, 1);
    this.masterGain.connect(ctx.destination);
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
    const bufL = new Float32Array(this.analyserL.fftSize);
    const bufR = new Float32Array(this.analyserR.fftSize);
    this.analyserL.getFloatTimeDomainData(bufL);
    this.analyserR.getFloatTimeDomainData(bufR);

    let peakL = 0;
    let peakR = 0;
    let sumSq = 0;
    for (let i = 0; i < bufL.length; i++) {
      const absL = Math.abs(bufL[i]);
      const absR = Math.abs(bufR[i]);
      if (absL > peakL) peakL = absL;
      if (absR > peakR) peakR = absR;
      sumSq += 0.5 * (bufL[i] * bufL[i] + bufR[i] * bufR[i]);
    }
    const rms = Math.sqrt(sumSq / bufL.length);
    const lufs = rms > 0.00001 ? Math.max(-60, Math.min(0, 20 * Math.log10(rms) - 0.691)) : -60;
    const grDb = this.mastering.compressor.reduction || 0;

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
