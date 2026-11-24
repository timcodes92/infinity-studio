import { audioHub } from './audioContext';

export interface DJDeckDSP {
  gainNode: GainNode;
  lowEq: BiquadFilterNode;
  midEq: BiquadFilterNode;
  highEq: BiquadFilterNode;
  crossfadeGain: GainNode;
  delaySend: GainNode;
  delayNode: DelayNode;
  delayFeedback: GainNode;
  analyser: AnalyserNode;
}

export function createDJDeckDSP(ctx: AudioContext, dest: AudioNode): DJDeckDSP {
  const gainNode = ctx.createGain();
  gainNode.gain.value = 0.9;

  const lowEq = ctx.createBiquadFilter();
  lowEq.type = 'lowshelf';
  lowEq.frequency.value = 240;

  const midEq = ctx.createBiquadFilter();
  midEq.type = 'peaking';
  midEq.frequency.value = 1100;
  midEq.Q.value = 0.9;

  const highEq = ctx.createBiquadFilter();
  highEq.type = 'highshelf';
  highEq.frequency.value = 3600;

  const crossfadeGain = ctx.createGain();
  crossfadeGain.gain.value = 1;

  const delaySend = ctx.createGain();
  delaySend.gain.value = 0;

  const delayNode = ctx.createDelay(1.0);
  delayNode.delayTime.value = 0.375;

  const delayFeedback = ctx.createGain();
  delayFeedback.gain.value = 0.56;

  const delayFilter = ctx.createBiquadFilter();
  delayFilter.type = 'lowpass';
  delayFilter.frequency.value = 2600;

  const analyser = ctx.createAnalyser();
  analyser.fftSize = 256;

  gainNode.connect(lowEq);
  lowEq.connect(midEq);
  midEq.connect(highEq);
  highEq.connect(crossfadeGain);
  crossfadeGain.connect(analyser);
  crossfadeGain.connect(dest);

  // Echo out loop
  highEq.connect(delaySend);
  delaySend.connect(delayNode);
  delayNode.connect(delayFilter);
  delayFilter.connect(delayFeedback);
  delayFeedback.connect(delayNode);
  delayFilter.connect(dest);

  return {
    gainNode,
    lowEq,
    midEq,
    highEq,
    crossfadeGain,
    delaySend,
    delayNode,
    delayFeedback,
    analyser,
  };
}

export async function triggerAirhornFX() {
  const ctx = audioHub.getContext();
  if (ctx.state !== 'running') {
    await audioHub.resumeContext();
  }
  const dest = audioHub.getMasterInput();
  const now = ctx.currentTime + 0.005;

  const freqs = [466.16, 622.25, 932.33]; // Bb4, Eb5, Bb5 brass chord
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.001, now);
  master.gain.linearRampToValueAtTime(0.3, now + 0.02);
  master.gain.setValueAtTime(0.3, now + 0.48);
  master.gain.exponentialRampToValueAtTime(0.001, now + 0.72);

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(3600, now);
  filter.connect(master);
  master.connect(dest);

  freqs.forEach((f) => {
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(f * 0.96, now);
    osc.frequency.linearRampToValueAtTime(f, now + 0.04);
    osc.connect(filter);
    osc.start(now);
    osc.stop(now + 0.75);
  });
}

export async function triggerSirenFX() {
  const ctx = audioHub.getContext();
  if (ctx.state !== 'running') {
    await audioHub.resumeContext();
  }
  const dest = audioHub.getMasterInput();
  const now = ctx.currentTime + 0.005;

  const carrier = ctx.createOscillator();
  const lfo = ctx.createOscillator();
  const lfoGain = ctx.createGain();
  const out = ctx.createGain();

  carrier.type = 'sawtooth';
  carrier.frequency.setValueAtTime(680, now);
  lfo.type = 'sine';
  lfo.frequency.setValueAtTime(5.5, now);
  lfoGain.gain.setValueAtTime(240, now);

  lfo.connect(lfoGain);
  lfoGain.connect(carrier.frequency);

  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(1200, now);
  filter.Q.value = 1.4;

  out.gain.setValueAtTime(0.001, now);
  out.gain.linearRampToValueAtTime(0.26, now + 0.05);
  out.gain.setValueAtTime(0.24, now + 1.0);
  out.gain.exponentialRampToValueAtTime(0.001, now + 1.45);

  carrier.connect(filter);
  filter.connect(out);
  out.connect(dest);

  lfo.start(now);
  carrier.start(now);
  lfo.stop(now + 1.5);
  carrier.stop(now + 1.5);
}
