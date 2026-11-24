import { DrumKitId, DrumRowId, SynthPresetId } from '../types/studio';
import { midiToFreq } from './musicTheory';

export const DRUM_ROWS: { id: DrumRowId; label: string; short: string }[] = [
  { id: 'kick', label: 'Kick', short: 'KCK' },
  { id: 'snare', label: 'Snare', short: 'SNR' },
  { id: 'hihat', label: 'Hi-Hat', short: 'HAT' },
  { id: 'clap', label: 'Clap', short: 'CLP' },
  { id: '808', label: '808 Bass', short: '808' },
  { id: 'rimshot', label: 'Rimshot', short: 'RIM' },
];

export const DRUM_KITS: { id: DrumKitId; label: string; region: string }[] = [
  { id: 'afrobeats', label: 'Afrobeats / Bongo Flava', region: 'East & West Africa' },
  { id: 'amapiano', label: 'Amapiano Log Drum', region: 'South Africa' },
  { id: 'trap', label: 'Modern Trap', region: 'Atlanta' },
  { id: 'drill', label: 'UK / NY Drill', region: 'London / NYC' },
  { id: 'hiphop', label: 'Classic Hip-Hop', region: 'Boom Bap' },
];

export const SYNTH_PRESETS: { id: SynthPresetId; label: string }[] = [
  { id: 'grand-piano', label: 'Grand Piano' },
  { id: 'rhodes', label: 'Electric Rhodes' },
  { id: '808-sub', label: 'Deep 808 Sub' },
  { id: 'warm-pad', label: 'Warm Pad' },
  { id: 'lead-synth', label: 'Lead Synth' },
];

export function createEmptyDrumPattern(): Record<DrumRowId, boolean[]> {
  return {
    kick: Array(16).fill(false),
    snare: Array(16).fill(false),
    hihat: Array(16).fill(false),
    clap: Array(16).fill(false),
    '808': Array(16).fill(false),
    rimshot: Array(16).fill(false),
  };
}

export function getGenreGroovePattern(kit: DrumKitId): Record<DrumRowId, boolean[]> {
  const b = (str: string) => str.split('').map((c) => c === '1');
  switch (kit) {
    case 'afrobeats':
      return {
        kick:    b('1001001010001000'),
        snare:   b('0000100000001000'),
        hihat:   b('1010101010101010'),
        clap:    b('0000000000001000'),
        '808':   b('1000001000100000'),
        rimshot: b('0010010100100100'),
      };
    case 'amapiano':
      return {
        kick:    b('1000100010001000'),
        snare:   b('0000000000000000'),
        hihat:   b('1111111111111111'),
        clap:    b('0000100000001001'),
        '808':   b('1001001100101010'),
        rimshot: b('0010001000100100'),
      };
    case 'trap':
      return {
        kick:    b('1000000100100000'),
        snare:   b('0000100000001000'),
        hihat:   b('1111111011111110'),
        clap:    b('0000100000001000'),
        '808':   b('1000000100100010'),
        rimshot: b('0010000000000010'),
      };
    case 'drill':
      return {
        kick:    b('1000000001000000'),
        snare:   b('0000001000000100'),
        hihat:   b('1001001010010010'),
        clap:    b('0000001000001000'),
        '808':   b('1000000001001010'),
        rimshot: b('0000100000100000'),
      };
    case 'hiphop':
    default:
      return {
        kick:    b('1000000110100000'),
        snare:   b('0000100000001000'),
        hihat:   b('1010101010101010'),
        clap:    b('0000100000001000'),
        '808':   b('1000000010000000'),
        rimshot: b('0000000000000010'),
      };
  }
}

let cachedNoiseBuffer: AudioBuffer | null = null;
function getNoiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  if (cachedNoiseBuffer && cachedNoiseBuffer.sampleRate === ctx.sampleRate) {
    return cachedNoiseBuffer;
  }
  const len = Math.floor(ctx.sampleRate * 0.5);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  cachedNoiseBuffer = buf;
  return buf;
}

export function triggerDrumHit(
  ctx: BaseAudioContext,
  dest: AudioNode,
  row: DrumRowId,
  kit: DrumKitId,
  time: number,
  velocity = 0.9
) {
  const out = ctx.createGain();
  out.gain.setValueAtTime(velocity, time);
  out.connect(dest);

  if (row === 'kick') {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = kit === 'hiphop' ? 'triangle' : 'sine';
    const startFreq = kit === 'trap' || kit === 'drill' ? 140 : kit === 'amapiano' ? 115 : 130;
    const endFreq = kit === 'hiphop' ? 48 : 42;
    const decay = kit === 'trap' ? 0.35 : 0.25;

    osc.frequency.setValueAtTime(startFreq, time);
    osc.frequency.exponentialRampToValueAtTime(endFreq, time + 0.075);

    g.gain.setValueAtTime(1.0, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + decay);

    osc.connect(g);
    g.connect(out);
    osc.start(time);
    osc.stop(time + decay + 0.02);
    return;
  }

  if (row === '808') {
    const osc = ctx.createOscillator();
    const shaper = ctx.createWaveShaper();
    const g = ctx.createGain();
    const isLogDrum = kit === 'amapiano' || kit === 'afrobeats';
    osc.type = isLogDrum ? 'triangle' : 'sine';
    const baseFreq = kit === 'drill' ? 46 : kit === 'amapiano' ? 58 : 49;

    if (isLogDrum) {
      // Iconic Amapiano log drum woody attack + deep sub tail
      osc.frequency.setValueAtTime(baseFreq * 3.5, time);
      osc.frequency.exponentialRampToValueAtTime(baseFreq, time + 0.045);
      g.gain.setValueAtTime(0.95, time);
      g.gain.exponentialRampToValueAtTime(0.001, time + 0.36);
    } else {
      osc.frequency.setValueAtTime(baseFreq * 2.2, time);
      osc.frequency.exponentialRampToValueAtTime(baseFreq, time + 0.055);
      if (kit === 'drill') {
        osc.frequency.linearRampToValueAtTime(baseFreq * 1.33, time + 0.25);
      }
      g.gain.setValueAtTime(0.95, time);
      g.gain.exponentialRampToValueAtTime(0.001, time + 0.55);
    }

    const curve = new Float32Array(256);
    const k = kit === 'trap' || kit === 'drill' ? 12 : 5;
    for (let i = 0; i < 256; i++) {
      const x = (i * 2) / 256 - 1;
      curve[i] = ((3 + k) * x * 20 * (Math.PI / 180)) / (Math.PI + k * Math.abs(x));
    }
    shaper.curve = curve;

    osc.connect(shaper);
    shaper.connect(g);
    g.connect(out);
    osc.start(time);
    osc.stop(time + 0.6);
    return;
  }

  if (row === 'snare') {
    const noise = ctx.createBufferSource();
    noise.buffer = getNoiseBuffer(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(kit === 'hiphop' ? 1600 : 2400, time);
    filter.Q.value = 1.2;

    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.75, time);
    ng.gain.exponentialRampToValueAtTime(0.001, time + 0.16);

    noise.connect(filter);
    filter.connect(ng);
    ng.connect(out);
    noise.start(time);
    noise.stop(time + 0.18);

    const body = ctx.createOscillator();
    const bg = ctx.createGain();
    body.type = 'triangle';
    body.frequency.setValueAtTime(190, time);
    body.frequency.exponentialRampToValueAtTime(110, time + 0.08);
    bg.gain.setValueAtTime(0.5, time);
    bg.gain.exponentialRampToValueAtTime(0.001, time + 0.11);
    body.connect(bg);
    bg.connect(out);
    body.start(time);
    body.stop(time + 0.12);
    return;
  }

  if (row === 'hihat') {
    const noise = ctx.createBufferSource();
    noise.buffer = getNoiseBuffer(ctx);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(kit === 'afrobeats' || kit === 'amapiano' ? 5800 : 7500, time);

    const g = ctx.createGain();
    const dur = kit === 'trap' || kit === 'drill' ? 0.055 : 0.08;
    g.gain.setValueAtTime(0.38, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);

    noise.connect(hp);
    hp.connect(g);
    g.connect(out);
    noise.start(time);
    noise.stop(time + dur + 0.01);
    return;
  }

  if (row === 'clap') {
    const offsets = [0, 0.012, 0.025];
    offsets.forEach((off, idx) => {
      const noise = ctx.createBufferSource();
      noise.buffer = getNoiseBuffer(ctx);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1450, time + off);
      bp.Q.value = 1.6;
      const g = ctx.createGain();
      const tail = idx === 2 ? 0.14 : 0.03;
      g.gain.setValueAtTime(0.45, time + off);
      g.gain.exponentialRampToValueAtTime(0.001, time + off + tail);
      noise.connect(bp);
      bp.connect(g);
      g.connect(out);
      noise.start(time + off);
      noise.stop(time + off + tail + 0.01);
    });
    return;
  }

  if (row === 'rimshot') {
    const osc = ctx.createOscillator();
    const bp = ctx.createBiquadFilter();
    const g = ctx.createGain();
    osc.type = 'square';
    const f = kit === 'afrobeats' ? 920 : 760;
    osc.frequency.setValueAtTime(f, time);
    osc.frequency.exponentialRampToValueAtTime(f * 0.55, time + 0.035);
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1600, time);
    bp.Q.value = 2.4;
    g.gain.setValueAtTime(0.55, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.06);

    osc.connect(bp);
    bp.connect(g);
    g.connect(out);
    osc.start(time);
    osc.stop(time + 0.07);
  }
}

export interface ActiveSynthVoice {
  stop: (releaseTime?: number) => void;
}

export function triggerSynthNote(
  ctx: BaseAudioContext,
  dest: AudioNode,
  midi: number,
  preset: SynthPresetId,
  startTime: number,
  durationSec?: number,
  velocity = 0.8
): ActiveSynthVoice {
  const freq = midiToFreq(midi);
  const voiceGain = ctx.createGain();
  voiceGain.connect(dest);

  const oscs: OscillatorNode[] = [];
  let releaseDur = 0.25;

  if (preset === 'grand-piano') {
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    osc1.type = 'triangle';
    osc2.type = 'sawtooth';
    osc1.frequency.setValueAtTime(freq, startTime);
    osc2.frequency.setValueAtTime(freq * 2, startTime);
    const osc2Gain = ctx.createGain();
    osc2Gain.gain.setValueAtTime(0.18, startTime);
    osc2Gain.gain.exponentialRampToValueAtTime(0.02, startTime + 0.4);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(12000, freq * 8), startTime);
    filter.frequency.exponentialRampToValueAtTime(Math.max(400, freq * 2.5), startTime + 0.5);

    osc1.connect(filter);
    osc2.connect(osc2Gain);
    osc2Gain.connect(filter);
    filter.connect(voiceGain);

    voiceGain.gain.setValueAtTime(0.001, startTime);
    voiceGain.gain.linearRampToValueAtTime(0.36 * velocity, startTime + 0.008);
    voiceGain.gain.exponentialRampToValueAtTime(0.14 * velocity, startTime + 0.6);

    osc1.start(startTime);
    osc2.start(startTime);
    oscs.push(osc1, osc2);
    releaseDur = 0.3;
  } else if (preset === 'rhodes') {
    const carrier = ctx.createOscillator();
    const mod = ctx.createOscillator();
    const modGain = ctx.createGain();
    carrier.type = 'sine';
    mod.type = 'sine';
    carrier.frequency.setValueAtTime(freq, startTime);
    mod.frequency.setValueAtTime(freq * 7, startTime);

    modGain.gain.setValueAtTime(freq * 1.4, startTime);
    modGain.gain.exponentialRampToValueAtTime(1, startTime + 0.16);

    mod.connect(modGain);
    modGain.connect(carrier.frequency);
    carrier.connect(voiceGain);

    voiceGain.gain.setValueAtTime(0.001, startTime);
    voiceGain.gain.linearRampToValueAtTime(0.34 * velocity, startTime + 0.006);
    voiceGain.gain.exponentialRampToValueAtTime(0.12 * velocity, startTime + 0.8);

    carrier.start(startTime);
    mod.start(startTime);
    oscs.push(carrier, mod);
    releaseDur = 0.35;
  } else if (preset === '808-sub') {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq * 1.5, startTime);
    osc.frequency.exponentialRampToValueAtTime(freq, startTime + 0.04);
    osc.connect(voiceGain);

    voiceGain.gain.setValueAtTime(0.001, startTime);
    voiceGain.gain.linearRampToValueAtTime(0.62 * velocity, startTime + 0.005);
    voiceGain.gain.exponentialRampToValueAtTime(0.32 * velocity, startTime + 0.45);
    osc.start(startTime);
    oscs.push(osc);
    releaseDur = 0.18;
  } else if (preset === 'warm-pad') {
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(600, startTime);
    filter.frequency.linearRampToValueAtTime(2600, startTime + 0.6);
    filter.Q.value = 1.4;
    filter.connect(voiceGain);

    [-7, 0, 7].forEach((detune) => {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, startTime);
      osc.detune.setValueAtTime(detune, startTime);
      const g = ctx.createGain();
      g.gain.value = 0.18;
      osc.connect(g);
      g.connect(filter);
      osc.start(startTime);
      oscs.push(osc);
    });

    voiceGain.gain.setValueAtTime(0.001, startTime);
    voiceGain.gain.linearRampToValueAtTime(0.32 * velocity, startTime + 0.18);
    releaseDur = 0.55;
  } else {
    // lead-synth
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(4200, startTime);
    filter.Q.value = 3.2;
    filter.connect(voiceGain);

    [-5, 5].forEach((detune) => {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, startTime);
      osc.detune.setValueAtTime(detune, startTime);
      const g = ctx.createGain();
      g.gain.value = 0.22;
      osc.connect(g);
      g.connect(filter);
      osc.start(startTime);
      oscs.push(osc);
    });

    voiceGain.gain.setValueAtTime(0.001, startTime);
    voiceGain.gain.linearRampToValueAtTime(0.36 * velocity, startTime + 0.015);
    releaseDur = 0.2;
  }

  const stop = (when?: number) => {
    const t = when ?? ctx.currentTime;
    try {
      const param = voiceGain.gain as AudioParam & { cancelAndHoldAtTime?: (t: number) => void };
      if (typeof param.cancelAndHoldAtTime === 'function') {
        param.cancelAndHoldAtTime(t);
      } else {
        param.cancelScheduledValues(t);
        param.setValueAtTime(Math.max(0.001, param.value), t);
      }
      param.exponentialRampToValueAtTime(0.0001, t + releaseDur);
      oscs.forEach((o) => o.stop(t + releaseDur + 0.02));
    } catch {
      // already stopped
    }
  };

  if (durationSec !== undefined) {
    stop(startTime + Math.max(0.04, durationSec));
  }

  return { stop };
}
