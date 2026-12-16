import { DrumKitId, DrumRowId, SynthPresetId } from '../types/studio';
import { midiToFreq } from './musicTheory';

export const DRUM_ROWS: { id: DrumRowId; label: string; short: string }[] = [
  { id: 'kick', label: 'Kick', short: 'KCK' },
  { id: '808', label: '808 Sub-Bass', short: '808' },
  { id: 'snare', label: 'Snare', short: 'SNR' },
  { id: 'logdrum', label: 'Amapiano Log Drum', short: 'LOG' },
  { id: 'hihat', label: 'Hi-Hats', short: 'HAT' },
  { id: 'clap', label: 'Clap', short: 'CLP' },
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

export function createDefaultDrumRowVolumes(): Record<DrumRowId, number> {
  return {
    kick: 1,
    '808': 0.95,
    snare: 0.95,
    logdrum: 1,
    hihat: 0.85,
    clap: 0.92,
    rimshot: 0.85,
  };
}

export function createDefaultDrumRowMuted(): Record<DrumRowId, boolean> {
  return {
    kick: false,
    '808': false,
    snare: false,
    logdrum: false,
    hihat: false,
    clap: false,
    rimshot: false,
  };
}

export function createEmptyDrumPattern(): Record<DrumRowId, boolean[]> {
  return {
    kick: Array(16).fill(false),
    '808': Array(16).fill(false),
    snare: Array(16).fill(false),
    logdrum: Array(16).fill(false),
    hihat: Array(16).fill(false),
    clap: Array(16).fill(false),
    rimshot: Array(16).fill(false),
  };
}

export function getGenreGroovePattern(kit: DrumKitId): Record<DrumRowId, boolean[]> {
  const b = (str: string) => str.split('').map((c) => c === '1');
  switch (kit) {
    case 'afrobeats':
      return {
        kick:    b('1001001010001000'),
        '808':   b('1000001000100000'),
        snare:   b('0000100000001000'),
        logdrum: b('0010010100100100'),
        hihat:   b('1010101010101010'),
        clap:    b('0000000000001000'),
        rimshot: b('0000000000000000'),
      };
    case 'amapiano':
      return {
        kick:    b('1000100010001000'),
        '808':   b('1000000010000000'),
        snare:   b('0000000000000000'),
        logdrum: b('1001001100101010'),
        hihat:   b('1111111111111111'),
        clap:    b('0000100000001001'),
        rimshot: b('0000000000000000'),
      };
    case 'trap':
      return {
        kick:    b('1000000100100000'),
        '808':   b('1000000100100010'),
        snare:   b('0000100000001000'),
        logdrum: b('0010000000000010'),
        hihat:   b('1111111011111110'),
        clap:    b('0000100000001000'),
        rimshot: b('0000000000000000'),
      };
    case 'drill':
      return {
        kick:    b('1000000001000000'),
        '808':   b('1000000001001010'),
        snare:   b('0000001000000100'),
        logdrum: b('0000100000100000'),
        hihat:   b('1001001010010010'),
        clap:    b('0000001000001000'),
        rimshot: b('0000000000000000'),
      };
    case 'hiphop':
    default:
      return {
        kick:    b('1000000110100000'),
        '808':   b('1000000010000000'),
        snare:   b('0000100000001000'),
        logdrum: b('0000000000000010'),
        hihat:   b('1010101010101010'),
        clap:    b('0000100000001000'),
        rimshot: b('0000000000000000'),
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

const curveCache = new Map<number, Float32Array<ArrayBuffer>>();
function getSaturationCurve(drive: number): Float32Array<ArrayBuffer> {
  const existing = curveCache.get(drive);
  if (existing) return existing;
  const curve = new Float32Array(new ArrayBuffer(256 * 4));
  for (let i = 0; i < 256; i++) {
    const x = (i * 2) / 256 - 1;
    curve[i] = ((3 + drive) * x * 20 * (Math.PI / 180)) / (Math.PI + drive * Math.abs(x));
  }
  curveCache.set(drive, curve);
  return curve;
}

export function triggerDrumHit(
  ctx: BaseAudioContext,
  dest: AudioNode,
  row: DrumRowId,
  kit: DrumKitId,
  time: number,
  velocity = 0.9
) {
  if (velocity <= 0.001) return;
  const out = ctx.createGain();
  out.gain.setValueAtTime(Math.min(1.0, Math.max(0.01, velocity)), time);
  out.connect(dest);

  if (row === 'kick') {
    // Studio-grade punchy kick: sub body + soft-clipped punch + crisp beater click
    const osc = ctx.createOscillator();
    const bodyGain = ctx.createGain();
    const shaper = ctx.createWaveShaper();
    shaper.curve = getSaturationCurve(kit === 'trap' || kit === 'drill' ? 4 : 2.2);

    osc.type = 'sine';
    const startFreq = kit === 'trap' || kit === 'drill' ? 160 : kit === 'amapiano' ? 128 : 145;
    const endFreq = kit === 'hiphop' ? 46 : 42;
    const decay = kit === 'trap' ? 0.30 : 0.24;

    osc.frequency.setValueAtTime(startFreq, time);
    osc.frequency.exponentialRampToValueAtTime(endFreq, time + 0.052);

    bodyGain.gain.setValueAtTime(0.72, time);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, time + decay);

    osc.connect(shaper);
    shaper.connect(bodyGain);
    bodyGain.connect(out);
    osc.start(time);
    osc.stop(time + decay + 0.02);

    // Beater transient click
    const click = ctx.createOscillator();
    const clickGain = ctx.createGain();
    click.type = 'triangle';
    click.frequency.setValueAtTime(1850, time);
    click.frequency.exponentialRampToValueAtTime(220, time + 0.016);
    clickGain.gain.setValueAtTime(0.22, time);
    clickGain.gain.exponentialRampToValueAtTime(0.001, time + 0.018);
    click.connect(clickGain);
    clickGain.connect(out);
    click.start(time);
    click.stop(time + 0.022);
    return;
  }

  if (row === '808') {
    // Deep 808 Sub-Bass with tight attack transient & clean harmonic saturation
    const osc = ctx.createOscillator();
    const subHarmonic = ctx.createOscillator();
    const shaper = ctx.createWaveShaper();
    const lp = ctx.createBiquadFilter();
    const g = ctx.createGain();

    osc.type = 'sine';
    subHarmonic.type = 'triangle';
    const baseFreq = kit === 'drill' ? 46.25 : kit === 'amapiano' ? 51.91 : 49.0;

    osc.frequency.setValueAtTime(baseFreq * 2.5, time);
    osc.frequency.exponentialRampToValueAtTime(baseFreq, time + 0.04);
    subHarmonic.frequency.setValueAtTime(baseFreq * 2.5, time);
    subHarmonic.frequency.exponentialRampToValueAtTime(baseFreq, time + 0.04);

    if (kit === 'drill') {
      osc.frequency.linearRampToValueAtTime(baseFreq * 1.335, time + 0.24);
      subHarmonic.frequency.linearRampToValueAtTime(baseFreq * 1.335, time + 0.24);
    }

    const harmGain = ctx.createGain();
    harmGain.gain.setValueAtTime(0.2, time);

    shaper.curve = getSaturationCurve(kit === 'trap' || kit === 'drill' ? 5 : 3.5);
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(kit === 'trap' || kit === 'drill' ? 420 : 300, time);

    g.gain.setValueAtTime(0.001, time);
    g.gain.linearRampToValueAtTime(0.60, time + 0.005);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.52);

    osc.connect(shaper);
    subHarmonic.connect(harmGain);
    harmGain.connect(shaper);
    shaper.connect(lp);
    lp.connect(g);
    g.connect(out);

    osc.start(time);
    subHarmonic.start(time);
    osc.stop(time + 0.56);
    subHarmonic.stop(time + 0.56);
    return;
  }

  if (row === 'logdrum') {
    // Authentic South African Amapiano Log Drum: woody mallet knock + clean resonant mid-sub body
    const body = ctx.createOscillator();
    const knock = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const shaper = ctx.createWaveShaper();
    const g = ctx.createGain();

    const baseHz = kit === 'amapiano' ? 69.3 : kit === 'afrobeats' ? 73.4 : 65.4;
    body.type = 'triangle';
    body.frequency.setValueAtTime(baseHz * 3.6, time);
    body.frequency.exponentialRampToValueAtTime(baseHz, time + 0.036);

    knock.type = 'sine';
    knock.frequency.setValueAtTime(baseHz * 6.0, time);
    knock.frequency.exponentialRampToValueAtTime(baseHz * 2.0, time + 0.028);

    const knockGain = ctx.createGain();
    knockGain.gain.setValueAtTime(0.38, time);
    knockGain.gain.exponentialRampToValueAtTime(0.001, time + 0.06);

    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(500, time);
    lp.frequency.exponentialRampToValueAtTime(185, time + 0.16);
    lp.Q.value = 2.2;

    shaper.curve = getSaturationCurve(2.8);

    g.gain.setValueAtTime(0.001, time);
    g.gain.linearRampToValueAtTime(0.62, time + 0.004);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.32);

    body.connect(lp);
    knock.connect(knockGain);
    knockGain.connect(lp);
    lp.connect(shaper);
    shaper.connect(g);
    g.connect(out);

    body.start(time);
    knock.start(time);
    body.stop(time + 0.34);
    knock.stop(time + 0.08);
    return;
  }

  if (row === 'snare') {
    // Crispy Snare: punchy tonal body + dual-band crisp wire crack
    const noise = ctx.createBufferSource();
    noise.buffer = getNoiseBuffer(ctx);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(kit === 'hiphop' ? 1800 : 2600, time);
    bp.Q.value = 1.1;

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(900, time);

    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.52, time);
    ng.gain.exponentialRampToValueAtTime(0.001, time + 0.16);

    noise.connect(hp);
    hp.connect(bp);
    bp.connect(ng);
    ng.connect(out);
    noise.start(time);
    noise.stop(time + 0.18);

    const body = ctx.createOscillator();
    const bg = ctx.createGain();
    body.type = 'triangle';
    body.frequency.setValueAtTime(215, time);
    body.frequency.exponentialRampToValueAtTime(118, time + 0.075);
    bg.gain.setValueAtTime(0.36, time);
    bg.gain.exponentialRampToValueAtTime(0.001, time + 0.105);
    body.connect(bg);
    bg.connect(out);
    body.start(time);
    body.stop(time + 0.12);
    return;
  }

  if (row === 'hihat') {
    // Crisp metallic Hi-Hat: filtered noise + metallic high shimmer
    const noise = ctx.createBufferSource();
    noise.buffer = getNoiseBuffer(ctx);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(kit === 'afrobeats' || kit === 'amapiano' ? 6200 : 7800, time);

    const g = ctx.createGain();
    const dur = kit === 'trap' || kit === 'drill' ? 0.055 : 0.078;
    g.gain.setValueAtTime(0.28, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);

    noise.connect(hp);
    hp.connect(g);
    g.connect(out);
    noise.start(time);
    noise.stop(time + dur + 0.01);

    const metal = ctx.createOscillator();
    const metalHp = ctx.createBiquadFilter();
    const metalGain = ctx.createGain();
    metal.type = 'square';
    metal.frequency.setValueAtTime(6420, time);
    metalHp.type = 'highpass';
    metalHp.frequency.setValueAtTime(7500, time);
    metalGain.gain.setValueAtTime(0.055, time);
    metalGain.gain.exponentialRampToValueAtTime(0.001, time + dur * 0.7);
    metal.connect(metalHp);
    metalHp.connect(metalGain);
    metalGain.connect(out);
    metal.start(time);
    metal.stop(time + dur);
    return;
  }

  if (row === 'clap') {
    // Crisp layered 3-burst studio Clap
    const offsets = [0, 0.011, 0.023];
    offsets.forEach((off, idx) => {
      const noise = ctx.createBufferSource();
      noise.buffer = getNoiseBuffer(ctx);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(idx === 2 ? 1650 : 1380, time + off);
      bp.Q.value = 1.45;
      const g = ctx.createGain();
      const tail = idx === 2 ? 0.16 : 0.028;
      g.gain.setValueAtTime(idx === 2 ? 0.34 : 0.26, time + off);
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
    g.gain.setValueAtTime(0.36, time);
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

  // High-pass non-sub presets at 90Hz so piano/synth chords never clash with kick, 808, or song bass
  if (preset !== '808-sub') {
    const subCut = ctx.createBiquadFilter();
    subCut.type = 'highpass';
    subCut.frequency.value = 90;
    subCut.Q.value = 0.707;
    voiceGain.connect(subCut);
    subCut.connect(dest);
  } else {
    voiceGain.connect(dest);
  }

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
    osc2Gain.gain.setValueAtTime(0.16, startTime);
    osc2Gain.gain.exponentialRampToValueAtTime(0.02, startTime + 0.4);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(11000, freq * 7.5), startTime);
    filter.frequency.exponentialRampToValueAtTime(Math.max(400, freq * 2.4), startTime + 0.5);

    osc1.connect(filter);
    osc2.connect(osc2Gain);
    osc2Gain.connect(filter);
    filter.connect(voiceGain);

    voiceGain.gain.setValueAtTime(0.001, startTime);
    voiceGain.gain.linearRampToValueAtTime(0.28 * velocity, startTime + 0.008);
    voiceGain.gain.exponentialRampToValueAtTime(0.11 * velocity, startTime + 0.6);

    osc1.start(startTime);
    osc2.start(startTime);
    oscs.push(osc1, osc2);
    releaseDur = 0.28;
  } else if (preset === 'rhodes') {
    const carrier = ctx.createOscillator();
    const mod = ctx.createOscillator();
    const modGain = ctx.createGain();
    carrier.type = 'sine';
    mod.type = 'sine';
    carrier.frequency.setValueAtTime(freq, startTime);
    mod.frequency.setValueAtTime(freq * 7, startTime);

    modGain.gain.setValueAtTime(freq * 1.25, startTime);
    modGain.gain.exponentialRampToValueAtTime(1, startTime + 0.16);

    mod.connect(modGain);
    modGain.connect(carrier.frequency);
    carrier.connect(voiceGain);

    voiceGain.gain.setValueAtTime(0.001, startTime);
    voiceGain.gain.linearRampToValueAtTime(0.28 * velocity, startTime + 0.006);
    voiceGain.gain.exponentialRampToValueAtTime(0.1 * velocity, startTime + 0.8);

    carrier.start(startTime);
    mod.start(startTime);
    oscs.push(carrier, mod);
    releaseDur = 0.32;
  } else if (preset === '808-sub') {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq * 1.45, startTime);
    osc.frequency.exponentialRampToValueAtTime(freq, startTime + 0.04);
    osc.connect(voiceGain);

    voiceGain.gain.setValueAtTime(0.001, startTime);
    voiceGain.gain.linearRampToValueAtTime(0.42 * velocity, startTime + 0.005);
    voiceGain.gain.exponentialRampToValueAtTime(0.22 * velocity, startTime + 0.45);
    osc.start(startTime);
    oscs.push(osc);
    releaseDur = 0.18;
  } else if (preset === 'warm-pad') {
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(600, startTime);
    filter.frequency.linearRampToValueAtTime(2400, startTime + 0.6);
    filter.Q.value = 1.2;
    filter.connect(voiceGain);

    [-7, 0, 7].forEach((detune) => {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, startTime);
      osc.detune.setValueAtTime(detune, startTime);
      const g = ctx.createGain();
      g.gain.value = 0.14;
      osc.connect(g);
      g.connect(filter);
      osc.start(startTime);
      oscs.push(osc);
    });

    voiceGain.gain.setValueAtTime(0.001, startTime);
    voiceGain.gain.linearRampToValueAtTime(0.2 * velocity, startTime + 0.18);
    releaseDur = 0.5;
  } else {
    // lead-synth
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(4000, startTime);
    filter.Q.value = 2.6;
    filter.connect(voiceGain);

    [-5, 5].forEach((detune) => {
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
    voiceGain.gain.linearRampToValueAtTime(0.24 * velocity, startTime + 0.015);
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
