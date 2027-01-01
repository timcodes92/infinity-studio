import { AutoPitchSettings, VocalFxChainId } from '../types/studio';
import { audioHub } from './audioContext';
import { getScalePitchClasses } from './musicTheory';

export const VOCAL_FX_CHAINS: { id: VocalFxChainId; label: string; desc: string }[] = [
  { id: 'studio-clean', label: 'Studio Clean', desc: 'De-essed condenser warmth & gentle compression' },
  { id: 'warm-radio', label: 'Warm Radio', desc: 'Analog tube drive & broadcast presence' },
  { id: 'heavy-reverb', label: 'Heavy Reverb Hall', desc: 'Lush wide studio hall tail' },
  { id: 'slapback-delay', label: 'Slapback Delay', desc: '95ms rhythmic stereo echo' },
  { id: 'telephone-lofi', label: 'Telephone Lo-Fi', desc: '300Hz–3.2kHz vintage bandpass grit' },
  { id: 'stereo-widener', label: 'Stereo Widener', desc: 'Dual-channel Haas chorus spread' },
];

const AUTOPITCH_WORKLET_CODE = `
class AutoPitchProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.bufSize = 2048;
    this.inRing = new Float32Array(this.bufSize);
    this.writeIdx = 0;
    this.phase0 = 0;
    this.phase1 = 0.5;
    this.grainSize = 1024;
    this.currentRatio = 1.0;
    this.detectedHz = 0;
    this.targetHz = 0;
    this.enabled = false;
    this.speed = 0.75;
    this.style = 'classic';
    this.allowedPitchClasses = [0, 2, 4, 5, 7, 9, 11];
    this.frameCount = 0;

    this.port.onmessage = (e) => {
      const d = e.data;
      if (d.enabled !== undefined) this.enabled = d.enabled;
      if (d.speed !== undefined) this.speed = d.speed;
      if (d.style !== undefined) this.style = d.style;
      if (d.pitchClasses) this.allowedPitchClasses = d.pitchClasses;
    };
  }

  detectPitch(buf) {
    const n = buf.length;
    let rms = 0;
    for (let i = 0; i < n; i++) rms += buf[i] * buf[i];
    rms = Math.sqrt(rms / n);
    if (rms < 0.012) return 0;

    const minLag = Math.floor(sampleRate / 700);
    const maxLag = Math.floor(sampleRate / 75);
    let bestLag = -1;
    let bestCorr = 0;

    for (let lag = minLag; lag <= maxLag; lag += 2) {
      let corr = 0;
      let normA = 0;
      let normB = 0;
      for (let i = 0; i < n - maxLag; i += 2) {
        const a = buf[i];
        const b = buf[i + lag];
        corr += a * b;
        normA += a * a;
        normB += b * b;
      }
      const denom = Math.sqrt(normA * normB) + 1e-9;
      const val = corr / denom;
      if (val > bestCorr) {
        bestCorr = val;
        bestLag = lag;
      }
    }
    if (bestCorr > 0.55 && bestLag > 0) {
      return sampleRate / bestLag;
    }
    return 0;
  }

  snapFreq(hz) {
    if (hz <= 0) return hz;
    const midiFloat = 69 + 12 * Math.log2(hz / 440);
    const baseMidi = Math.round(midiFloat);
    let bestMidi = baseMidi;
    let bestDist = 99;
    for (let off = -4; off <= 4; off++) {
      const cand = baseMidi + off;
      const pc = ((cand % 12) + 12) % 12;
      if (this.allowedPitchClasses.includes(pc)) {
        const dist = Math.abs(cand - midiFloat);
        if (dist < bestDist) {
          bestDist = dist;
          bestMidi = cand;
        }
      }
    }
    if (this.style === 'robot') {
      bestMidi = Math.round(bestMidi / 2) * 2;
    }
    return 440 * Math.pow(2, (bestMidi - 69) / 12);
  }

  readRing(delaySamples) {
    let idx = this.writeIdx - delaySamples;
    while (idx < 0) idx += this.bufSize;
    idx %= this.bufSize;
    const i0 = Math.floor(idx);
    const i1 = (i0 + 1) % this.bufSize;
    const frac = idx - i0;
    return this.inRing[i0] * (1 - frac) + this.inRing[i1] * frac;
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || !output[0]) return true;
    const outL = output[0];
    const outR = output[1] || output[0];
    if (!input || !input[0]) {
      outL.fill(0);
      if (outR !== outL) outR.fill(0);
      return true;
    }
    const inCh = input[0];
    const inR = input[1] || inCh;

    for (let i = 0; i < inCh.length; i++) {
      const sample = Number.isFinite(inCh[i]) ? inCh[i] : 0;
      const sampleR = Number.isFinite(inR[i]) ? inR[i] : sample;
      this.inRing[this.writeIdx] = sample;
      this.writeIdx = (this.writeIdx + 1) % this.bufSize;

      if (!this.enabled) {
        outL[i] = sample;
        if (outR !== outL) outR[i] = sampleR;
        continue;
      }

      const ratio = this.currentRatio;
      const freqShift = (1 - ratio) / (this.grainSize / sampleRate);
      this.phase0 = (this.phase0 + freqShift / sampleRate + 10) % 1;
      this.phase1 = (this.phase0 + 0.5) % 1;

      const d0 = this.phase0 * this.grainSize + 16;
      const d1 = this.phase1 * this.grainSize + 16;
      const w0 = 0.5 * (1 - Math.cos(2 * Math.PI * this.phase0));
      const w1 = 0.5 * (1 - Math.cos(2 * Math.PI * this.phase1));

      let wet = this.readRing(d0) * w0 + this.readRing(d1) * w1;

      if (this.style === 'duet') {
        const duetD = ((this.phase0 * 1.5) % 1) * this.grainSize + 16;
        const harmony = this.readRing(duetD) * 0.45;
        outL[i] = wet * 0.8 + harmony * 0.4;
        outR[i] = wet * 0.8 - harmony * 0.4;
      } else if (this.style === 'robot') {
        const quant = Math.round(wet * 10) / 10;
        outL[i] = quant;
        outR[i] = quant;
      } else {
        outL[i] = wet;
        outR[i] = wet;
      }
    }

    this.frameCount++;
    if (this.enabled && this.frameCount % 6 === 0) {
      const analysis = new Float32Array(1024);
      for (let i = 0; i < 1024; i++) {
        analysis[i] = this.inRing[(this.writeIdx - 1024 + i + this.bufSize) % this.bufSize];
      }
      const hz = this.detectPitch(analysis);
      if (hz > 0) {
        this.detectedHz = hz;
        const snapped = this.snapFreq(hz);
        this.targetHz = snapped;
        const targetRatio = Math.max(0.5, Math.min(2.0, snapped / hz));
        const smooth = this.style === 'modern-rap' || this.style === 'robot'
          ? Math.max(0.4, this.speed)
          : this.speed * 0.55;
        this.currentRatio = this.currentRatio + (targetRatio - this.currentRatio) * smooth;
        this.port.postMessage({ detectedHz: hz, targetHz: snapped });
      }
    }
    return true;
  }
}
registerProcessor('autopitch-processor', AutoPitchProcessor);
`;

const registeredContexts = new WeakSet<BaseAudioContext>();

export async function ensureAutoPitchWorklet(ctx: AudioContext): Promise<void> {
  if (registeredContexts.has(ctx)) return;
  const blob = new Blob([AUTOPITCH_WORKLET_CODE], { type: 'application/javascript' });
  const url = URL.createObjectURL(blob);
  try {
    await ctx.audioWorklet.addModule(url);
    registeredContexts.add(ctx);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export interface VocalChainController {
  input: GainNode;
  output: GainNode;
  updateFx: (fx: VocalFxChainId) => void;
  updateAutoPitch: (settings: AutoPitchSettings, projectKey?: AutoPitchSettings['key'], projectScale?: AutoPitchSettings['scale']) => void;
  dispose: () => void;
}

function makeWarmCurve(amount = 8): Float32Array<ArrayBuffer> {
  const buf = new ArrayBuffer(256 * 4);
  const curve = new Float32Array(buf);
  for (let i = 0; i < 256; i++) {
    const x = (i * 2) / 256 - 1;
    curve[i] = ((3 + amount) * x * 20 * (Math.PI / 180)) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}

export function buildVocalFxChain(
  ctx: BaseAudioContext,
  initialFx: VocalFxChainId,
  autoPitchNode?: AudioWorkletNode | null
): VocalChainController {
  const input = ctx.createGain();
  const output = ctx.createGain();
  output.gain.value = 0.92;

  const preHp = ctx.createBiquadFilter();
  preHp.type = 'highpass';
  preHp.frequency.value = 78;

  const eqBand = ctx.createBiquadFilter();
  eqBand.type = 'peaking';
  eqBand.frequency.value = 3400;

  const lofiBand = ctx.createBiquadFilter();
  lofiBand.type = 'bandpass';
  lofiBand.frequency.value = 1400;
  lofiBand.Q.value = 0.7;

  const shaper = ctx.createWaveShaper();
  shaper.oversample = 'none';

  const dryGain = ctx.createGain();
  const reverbSend = ctx.createGain();
  const delaySend = ctx.createGain();
  const wideSend = ctx.createGain();

  const convolver = ctx.createConvolver();
  convolver.buffer = audioHub.getReverbImpulse(ctx);

  const delayL = ctx.createDelay(0.5);
  delayL.delayTime.value = 0.095;
  const delayFeedback = ctx.createGain();
  delayFeedback.gain.value = 0.28;
  delayL.connect(delayFeedback);
  delayFeedback.connect(delayL);

  // Stereo Widener Haas split
  const haasSplitter = ctx.createChannelSplitter(2);
  const haasDelayR = ctx.createDelay(0.05);
  haasDelayR.delayTime.value = 0.018;
  const haasMerger = ctx.createChannelMerger(2);

  const lofiBypassMix = ctx.createGain();
  const lofiActiveMix = ctx.createGain();

  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -18;
  comp.ratio.value = 3.5;
  comp.attack.value = 0.006;
  comp.release.value = 0.14;

  // Route input -> optional autopitch -> preHp -> eqBand -> shaper -> comp
  if (autoPitchNode) {
    input.connect(autoPitchNode);
    autoPitchNode.connect(preHp);
  } else {
    input.connect(preHp);
  }

  preHp.connect(eqBand);
  eqBand.connect(shaper);

  shaper.connect(lofiBypassMix);
  shaper.connect(lofiBand);
  lofiBand.connect(lofiActiveMix);

  lofiBypassMix.connect(comp);
  lofiActiveMix.connect(comp);

  comp.connect(dryGain);
  comp.connect(reverbSend);
  comp.connect(delaySend);
  comp.connect(wideSend);

  dryGain.connect(output);
  reverbSend.connect(convolver);
  convolver.connect(output);

  delaySend.connect(delayL);
  delayL.connect(output);

  wideSend.connect(haasSplitter);
  haasSplitter.connect(haasMerger, 0, 0);
  haasSplitter.connect(haasDelayR, 0);
  haasDelayR.connect(haasMerger, 0, 1);
  haasMerger.connect(output);

  const updateFx = (fx: VocalFxChainId) => {
    const t = ctx.currentTime;
    // Defaults
    lofiBypassMix.gain.setTargetAtTime(1, t, 0.02);
    lofiActiveMix.gain.setTargetAtTime(0, t, 0.02);
    dryGain.gain.setTargetAtTime(0.95, t, 0.02);
    reverbSend.gain.setTargetAtTime(0, t, 0.02);
    delaySend.gain.setTargetAtTime(0, t, 0.02);
    wideSend.gain.setTargetAtTime(0, t, 0.02);
    shaper.curve = null;
    eqBand.frequency.setTargetAtTime(3400, t, 0.02);
    eqBand.gain.setTargetAtTime(2.6, t, 0.02);

    switch (fx) {
      case 'studio-clean':
        reverbSend.gain.setTargetAtTime(0.08, t, 0.02);
        break;
      case 'warm-radio':
        shaper.curve = makeWarmCurve(10);
        eqBand.frequency.setTargetAtTime(2400, t, 0.02);
        eqBand.gain.setTargetAtTime(4.5, t, 0.02);
        reverbSend.gain.setTargetAtTime(0.1, t, 0.02);
        break;
      case 'heavy-reverb':
        dryGain.gain.setTargetAtTime(0.75, t, 0.02);
        reverbSend.gain.setTargetAtTime(0.62, t, 0.02);
        break;
      case 'slapback-delay':
        delaySend.gain.setTargetAtTime(0.55, t, 0.02);
        reverbSend.gain.setTargetAtTime(0.12, t, 0.02);
        break;
      case 'telephone-lofi':
        lofiBypassMix.gain.setTargetAtTime(0, t, 0.02);
        lofiActiveMix.gain.setTargetAtTime(1.4, t, 0.02);
        shaper.curve = makeWarmCurve(24);
        break;
      case 'stereo-widener':
        dryGain.gain.setTargetAtTime(0.5, t, 0.02);
        wideSend.gain.setTargetAtTime(0.85, t, 0.02);
        reverbSend.gain.setTargetAtTime(0.18, t, 0.02);
        break;
    }
  };

  const updateAutoPitch = (
    settings: AutoPitchSettings,
    projectKey?: AutoPitchSettings['key'],
    projectScale?: AutoPitchSettings['scale']
  ) => {
    if (!autoPitchNode) return;
    const activeKey = settings.lockToProjectKey && projectKey ? projectKey : settings.key;
    const activeScale = settings.lockToProjectKey && projectScale ? projectScale : settings.scale;
    const pitchClasses = getScalePitchClasses(activeKey, activeScale);
    autoPitchNode.port.postMessage({
      enabled: settings.enabled,
      speed: settings.speed / 100,
      style: settings.style,
      pitchClasses,
    });
  };

  updateFx(initialFx);

  return {
    input,
    output,
    updateFx,
    updateAutoPitch,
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

/**
 * Bake the selected Vocal FX preset cleanly into a raw hardware mic fallback take
 * so Bluetooth/mobile backup recordings still carry reverb, warmth, EQ, and presence
 * on playback, save, reopen, and WAV export.
 */
export async function renderOfflineVocalFx(
  sourceBuffer: AudioBuffer,
  vocalFx: VocalFxChainId
): Promise<AudioBuffer> {
  if (!sourceBuffer || sourceBuffer.length < 256 || !vocalFx || vocalFx === 'studio-clean') {
    return sourceBuffer;
  }
  try {
    const sr = sourceBuffer.sampleRate || 44100;
    const tailSamples =
      vocalFx === 'heavy-reverb' || vocalFx === 'slapback-delay' ? Math.floor(sr * 0.45) : 0;
    const outChannels =
      vocalFx === 'stereo-widener' ? 2 : Math.min(2, Math.max(1, sourceBuffer.numberOfChannels));
    const offline = new OfflineAudioContext(
      outChannels,
      sourceBuffer.length + tailSamples,
      sr
    );
    const chain = buildVocalFxChain(offline, vocalFx, null);
    chain.output.connect(offline.destination);
    const src = offline.createBufferSource();
    src.buffer = sourceBuffer;
    src.connect(chain.input);
    src.start(0);
    return await offline.startRendering();
  } catch {
    return sourceBuffer;
  }
}
