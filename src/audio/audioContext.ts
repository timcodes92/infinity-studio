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

  // Pure bit-exact dry bypass branch: NO highpass, NO EQ, NO compressor, NO limiter, NO waveshaper, NO M/S matrix!
  // Sample-for-sample identical to native Google Files / phone audio player.
  const dryBypassGain = ctx.createGain();
  dryBypassGain.gain.value = 1;
  const processedGain = ctx.createGain();
  processedGain.gain.value = 0;

  // Gentle automatic headroom trim before EQ so boosting Bass adds deep relative weight
  // without making the whole song quiet or muffled.
  const preEqTrim = ctx.createGain();
  preEqTrim.gain.value = 1.0;

  // Real Bass Boost BiquadFilterNode (lowshelf @ 100 Hz, -12dB to +15dB)
  const lowEq = ctx.createBiquadFilter();
  lowEq.type = 'lowshelf';
  lowEq.frequency.value = BASS_BOOST_FREQ_HZ;
  lowEq.gain.value = 0;

  const midEq = ctx.createBiquadFilter();
  midEq.type = 'peaking';
  midEq.gain.value = 0;

  const highEq = ctx.createBiquadFilter();
  highEq.type = 'highshelf';
  highEq.gain.value = 0;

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

  // Gentle Loudness Drive + Transparent Peak Limiter
  const driveGain = ctx.createGain();
  driveGain.gain.value = 1.0;

  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -0.2;
  limiter.knee.value = 0.5;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.09;

  // Safety soft clip on processed EQ branch ONLY (never touches dry original audio; zero oversampling FIR coloration)
  const safetyClipper = ctx.createWaveShaper();
  const clipSamples = 4096;
  const clipCurve = new Float32Array(clipSamples);
  const kneeStart = 0.992;
  for (let i = 0; i < clipSamples; i++) {
    const x = (i * 2) / (clipSamples - 1) - 1;
    const absX = Math.abs(x);
    if (absX <= kneeStart) {
      clipCurve[i] = x;
    } else {
      const over = (absX - kneeStart) / (1 - kneeStart);
      const shaped = kneeStart + (1 - kneeStart) * Math.tanh(over);
      clipCurve[i] = Math.sign(x) * Math.min(0.999, shaped);
    }
  }
  safetyClipper.curve = clipCurve;
  safetyClipper.oversample = 'none';

  // TRUE BIT-EXACT Dry Original Path -> STRAIGHT to output!
  // Zero DynamicsCompressorNode lookahead/knee pumping, zero WaveShaper FIR coloration.
  input.connect(dryBypassGain);
  dryBypassGain.connect(output);

  // Processed EQ / Mastering Path
  input.connect(preEqTrim);
  preEqTrim.connect(lowEq);
  lowEq.connect(midEq);
  midEq.connect(highEq);

  // Compressor bypass when neutral
  const postCompBus = ctx.createGain();
  highEq.connect(compDryGain);
  compDryGain.connect(postCompBus);
  highEq.connect(compressor);
  compressor.connect(compWetGain);
  compWetGain.connect(postCompBus);

  // Width bypass when stereoWidth === 100
  postCompBus.connect(widthDryGain);
  widthDryGain.connect(driveGain);

  // Width M/S matrix when stereoWidth !== 100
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
  limiter.connect(safetyClipper);
  safetyClipper.connect(processedGain);
  processedGain.connect(output);

  const update = (s: MasteringSettings) => {
    const t = ctx.currentTime;

    const safeCeilingDb = Math.max(
      -4,
      Math.min(-0.1, Number.isFinite(s.limiterCeilingDb) ? s.limiterCeilingDb : -0.2)
    );

    if (s.bypass) {
      // Pure bit-exact pass-through: ZERO compressor, ZERO limiter, ZERO waveshaper!
      dryBypassGain.gain.setTargetAtTime(1, t, 0.012);
      processedGain.gain.setTargetAtTime(0, t, 0.012);
      return;
    }

    limiter.threshold.setTargetAtTime(safeCeilingDb, t, 0.015);
    limiter.knee.setTargetAtTime(0.5, t, 0.015);
    limiter.ratio.setTargetAtTime(20, t, 0.015);
    limiter.attack.setTargetAtTime(0.003, t, 0.015);
    limiter.release.setTargetAtTime(0.09, t, 0.015);

    const bassGainDb = Math.max(-12, Math.min(15, Number.isFinite(s.eqLowGainDb) ? s.eqLowGainDb : 0));
    const midGainDb = Math.max(-12, Math.min(12, Number.isFinite(s.eqMidGainDb) ? s.eqMidGainDb : 0));
    const highGainDb = Math.max(-12, Math.min(12, Number.isFinite(s.eqHighGainDb) ? s.eqHighGainDb : 0));
    const widthPct = Number.isFinite(s.stereoWidth) ? s.stereoWidth : 100;
    const driveDb = Math.max(0, Math.min(6, Number.isFinite(s.limiterDriveDb) ? s.limiterDriveDb : 0));

    // If all processed controls are completely neutral, automatically use pure dry bypass
    const isEffectivelyFlat =
      Math.abs(bassGainDb) < 0.05 &&
      Math.abs(midGainDb) < 0.05 &&
      Math.abs(highGainDb) < 0.05 &&
      Math.abs(widthPct - 100) < 1 &&
      driveDb < 0.05 &&
      (s.compRatio ?? 1) <= 1.45 &&
      (s.compThresholdDb ?? -8) >= -10;

    if (isEffectivelyFlat) {
      dryBypassGain.gain.setTargetAtTime(1, t, 0.012);
      processedGain.gain.setTargetAtTime(0, t, 0.012);
      return;
    }

    dryBypassGain.gain.setTargetAtTime(0, t, 0.012);
    processedGain.gain.setTargetAtTime(1, t, 0.012);

    // Gentle proportional headroom trim so boosting Bass stays punchy & loud without muffling or pumping
    const posBass = Math.max(0, bassGainDb);
    const posMid = Math.max(0, midGainDb);
    const posHigh = Math.max(0, highGainDb);
    const trimDb = -Math.min(4.5, posBass * 0.25 + posMid * 0.15 + posHigh * 0.12);
    preEqTrim.gain.setTargetAtTime(Math.pow(10, trimDb / 20), t, 0.015);

    const bassFreq = Math.max(45, Math.min(200, s.eqLowFreq || BASS_BOOST_FREQ_HZ));
    lowEq.type = 'lowshelf';
    lowEq.frequency.setTargetAtTime(bassFreq, t, 0.015);
    lowEq.gain.setTargetAtTime(bassGainDb, t, 0.015);

    midEq.frequency.setTargetAtTime(Math.max(250, Math.min(6000, s.eqMidFreq || 1400)), t, 0.015);
    midEq.Q.setTargetAtTime(Math.max(0.4, Math.min(3, s.eqMidQ || 0.9)), t, 0.015);
    midEq.gain.setTargetAtTime(midGainDb, t, 0.015);

    highEq.frequency.setTargetAtTime(Math.max(2500, Math.min(16000, s.eqHighFreq || 10500)), t, 0.015);
    highEq.gain.setTargetAtTime(highGainDb, t, 0.015);

    // Bypass compressor entirely unless user chose an active mastering profile
    const useComp = (s.compRatio ?? 1) > 1.45 || (s.compThresholdDb ?? -8) < -10;
    compDryGain.gain.setTargetAtTime(useComp ? 0 : 1, t, 0.015);
    compWetGain.gain.setTargetAtTime(useComp ? 1 : 0, t, 0.015);
    compressor.threshold.setTargetAtTime(Math.max(-24, Math.min(0, s.compThresholdDb)), t, 0.02);
    compressor.ratio.setTargetAtTime(Math.max(1, Math.min(4, s.compRatio)), t, 0.02);
    compressor.attack.setTargetAtTime(Math.max(0.015, (s.compAttackMs || 28) / 1000), t, 0.02);
    compressor.release.setTargetAtTime(Math.max(0.08, (s.compReleaseMs || 180) / 1000), t, 0.02);
    compressor.knee.setTargetAtTime(6, t, 0.02);

    const useMsMatrix = Math.abs(widthPct - 100) >= 1;
    widthDryGain.gain.setTargetAtTime(useMsMatrix ? 0 : 1, t, 0.02);
    widthWetGain.gain.setTargetAtTime(useMsMatrix ? 1 : 0, t, 0.02);
    sideBus.gain.setTargetAtTime(Math.max(0, Math.min(1.6, widthPct / 100)), t, 0.02);

    const driveLinear = Math.pow(10, driveDb / 20);
    driveGain.gain.setTargetAtTime(driveLinear, t, 0.02);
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
        if (!hidden && (c.state === 'suspended' || (c.state as string) === 'interrupted')) {
          if (globalAudio.getActiveOwner() !== null) {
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

  /**
   * Extra-resilient resume used right after getUserMedia() / Bluetooth route changes,
   * where mobile browsers briefly interrupt or suspend the AudioContext.
   */
  public async forceResumeContext(): Promise<AudioContext> {
    const ctx = this.getContext();
    if (typeof document !== 'undefined' && document.hidden) {
      return ctx;
    }
    for (let attempt = 0; attempt < 3 && ctx.state !== 'running'; attempt++) {
      try {
        await ctx.resume();
      } catch {
        // ignore and retry once route settles
      }
      if ((ctx.state as string) === 'running') break;
      await new Promise((r) => window.setTimeout(r, 70 * (attempt + 1)));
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
