import { BeatPresetId, DrumKitId, DrumRowId, SynthPresetId } from '../types/studio';
import { midiToFreq } from './musicTheory';

export const DRUM_ROWS: { id: DrumRowId; label: string; short: string }[] = [
  { id: 'kick', label: 'Transient Kick', short: 'KCK' },
  { id: '808', label: 'Glide 808 Sub', short: '808' },
  { id: 'snare', label: 'Metallic Snare', short: 'SNR' },
  { id: 'rimshot', label: 'Sharp Rimshot', short: 'RIM' },
  { id: 'hihat', label: 'Hi-Hats / Rolls', short: 'HAT' },
  { id: 'clap', label: 'Punch Clap', short: 'CLP' },
  { id: 'stabs', label: 'Dark Synth Stab', short: 'STB' },
  { id: 'logdrum', label: 'Amapiano Log Drum', short: 'LOG' },
];

export const DRUM_KITS: { id: DrumKitId; label: string; region: string }[] = [
  { id: 'grime', label: 'UK Grime / Edit', region: '140 BPM London' },
  { id: 'drill', label: 'UK / NY Drill', region: 'London / NYC' },
  { id: 'trap', label: 'Modern Trap', region: 'Atlanta' },
  { id: 'afrobeats', label: 'Afrobeats / Bongo Flava', region: 'East & West Africa' },
  { id: 'amapiano', label: 'Amapiano Log Drum', region: 'South Africa' },
  { id: 'hiphop', label: 'Classic Hip-Hop', region: 'Boom Bap' },
];

export const SYNTH_PRESETS: { id: SynthPresetId; label: string }[] = [
  { id: 'grand-piano', label: 'Grand Piano' },
  { id: 'rhodes', label: 'Electric Rhodes' },
  { id: '808-sub', label: 'Deep 808 Sub' },
  { id: 'warm-pad', label: 'Warm Pad' },
  { id: 'lead-synth', label: 'Lead Synth' },
];

export interface BeatPresetDefinition {
  id: BeatPresetId;
  label: string;
  tagline: string;
  bpm: number;
  swing: number;
  kit: DrumKitId;
  dropFxEnabled: boolean;
  pattern: Record<DrumRowId, boolean[]>;
  hatRolls: boolean[];
  glide808Steps: number[];
  hihatVelocities: number[];
  rowVolumes: Record<DrumRowId, number>;
}

const b = (str: string): boolean[] => str.split('').map((c) => c === '1');

export const BEAT_PRESETS: Record<BeatPresetId, BeatPresetDefinition> = {
  'grime-drop': {
    id: 'grime-drop',
    label: 'Grime Drop',
    tagline: '140 BPM UK Grime · Sliding 808s · Stutter Drop',
    bpm: 140,
    swing: 0.08,
    kit: 'grime',
    dropFxEnabled: true,
    pattern: {
      kick:    b('1000000000100100'),
      '808':   b('1000001000101010'),
      snare:   b('0000100000001000'),
      rimshot: b('0010000101000010'),
      hihat:   b('1011101110111011'),
      clap:    b('0000100000001000'),
      stabs:   b('1000000000100000'),
      logdrum: b('0000000000000000'),
    },
    hatRolls:  b('0001000100010011'),
    glide808Steps: [0, 0, 0, 0, 0, 0, 12, 0, 0, 0, 7, 0, 12, 0, 15, 0],
    hihatVelocities: [0.95, 0.5, 0.8, 0.92, 0.9, 0.55, 0.78, 1.0, 0.92, 0.52, 0.84, 0.96, 0.9, 0.55, 0.95, 1.0],
    rowVolumes: {
      kick: 1.08,
      '808': 1.05,
      snare: 0.98,
      rimshot: 0.92,
      hihat: 0.88,
      clap: 0.84,
      stabs: 0.92,
      logdrum: 0.9,
    },
  },
  'edit-stutter': {
    id: 'edit-stutter',
    label: 'Edit Stutter',
    tagline: '138 BPM TikTok/Reels Edit · Fast Hat Rolls · Cuts',
    bpm: 138,
    swing: 0.1,
    kit: 'drill',
    dropFxEnabled: true,
    pattern: {
      kick:    b('1001000010010000'),
      '808':   b('1000010010001010'),
      snare:   b('0000001000000100'),
      rimshot: b('0010100000100010'),
      hihat:   b('1110111011101111'),
      clap:    b('0000001000001000'),
      stabs:   b('1000010000100000'),
      logdrum: b('0000000000000000'),
    },
    hatRolls:  b('0010010100100111'),
    glide808Steps: [0, 0, 0, 0, 0, 7, 0, 0, 0, 0, 0, 0, 12, 0, 19, 0],
    hihatVelocities: [0.95, 0.62, 0.96, 0.45, 0.88, 0.94, 0.65, 1.0, 0.92, 0.58, 0.95, 0.48, 0.9, 0.96, 0.88, 1.0],
    rowVolumes: {
      kick: 1.06,
      '808': 1.04,
      snare: 0.98,
      rimshot: 0.95,
      hihat: 0.9,
      clap: 0.86,
      stabs: 0.95,
      logdrum: 0.9,
    },
  },
  'sub-heavy': {
    id: 'sub-heavy',
    label: 'Sub Heavy',
    tagline: '134 BPM Distorted 808 · Deep Kick Sidechain',
    bpm: 134,
    swing: 0.12,
    kit: 'grime',
    dropFxEnabled: false,
    pattern: {
      kick:    b('1000000100001000'),
      '808':   b('1000001010001010'),
      snare:   b('0000100000001000'),
      rimshot: b('0001000000100001'),
      hihat:   b('1010101110101011'),
      clap:    b('0000100000001000'),
      stabs:   b('1000000000000000'),
      logdrum: b('0000000000000000'),
    },
    hatRolls:  b('0000000100000011'),
    glide808Steps: [0, 0, 0, 0, 0, 0, 7, 0, 0, 0, 0, 0, 12, 0, 10, 0],
    hihatVelocities: [0.9, 0.45, 0.72, 0.55, 0.85, 0.45, 0.74, 0.96, 0.88, 0.45, 0.76, 0.55, 0.86, 0.45, 0.88, 1.0],
    rowVolumes: {
      kick: 1.1,
      '808': 1.16,
      snare: 0.95,
      rimshot: 0.88,
      hihat: 0.84,
      clap: 0.85,
      stabs: 0.9,
      logdrum: 0.9,
    },
  },
};

export function createDefaultDrumRowVolumes(): Record<DrumRowId, number> {
  return {
    kick: 1.05,
    '808': 1.0,
    snare: 0.96,
    rimshot: 0.9,
    hihat: 0.86,
    clap: 0.9,
    stabs: 0.92,
    logdrum: 1.0,
  };
}

export function createDefaultDrumRowMuted(): Record<DrumRowId, boolean> {
  return {
    kick: false,
    '808': false,
    snare: false,
    rimshot: false,
    hihat: false,
    clap: false,
    stabs: false,
    logdrum: false,
  };
}

export function createEmptyDrumPattern(): Record<DrumRowId, boolean[]> {
  return {
    kick: Array(16).fill(false),
    '808': Array(16).fill(false),
    snare: Array(16).fill(false),
    rimshot: Array(16).fill(false),
    hihat: Array(16).fill(false),
    clap: Array(16).fill(false),
    stabs: Array(16).fill(false),
    logdrum: Array(16).fill(false),
  };
}

export function getGenreGroovePattern(kit: DrumKitId): Record<DrumRowId, boolean[]> {
  switch (kit) {
    case 'grime':
      return {
        kick:    b('1000000000100100'),
        '808':   b('1000001000101010'),
        snare:   b('0000100000001000'),
        rimshot: b('0010000101000010'),
        hihat:   b('1011101110111011'),
        clap:    b('0000100000001000'),
        stabs:   b('1000000000100000'),
        logdrum: b('0000000000000000'),
      };
    case 'afrobeats':
      return {
        kick:    b('1001001010001000'),
        '808':   b('1000001000100000'),
        snare:   b('0000100000001000'),
        rimshot: b('0010001000100010'),
        hihat:   b('1010101010101010'),
        clap:    b('0000000000001000'),
        stabs:   b('0000000000000000'),
        logdrum: b('0010010100100100'),
      };
    case 'amapiano':
      return {
        kick:    b('1000100010001000'),
        '808':   b('1000000010000000'),
        snare:   b('0000000000000000'),
        rimshot: b('0010001000100010'),
        hihat:   b('1111111111111111'),
        clap:    b('0000100000001001'),
        stabs:   b('0000000000000000'),
        logdrum: b('1001001100101010'),
      };
    case 'trap':
      return {
        kick:    b('1000000100100000'),
        '808':   b('1000000100100010'),
        snare:   b('0000100000001000'),
        rimshot: b('0000000000100000'),
        hihat:   b('1111111011111110'),
        clap:    b('0000100000001000'),
        stabs:   b('1000000000000000'),
        logdrum: b('0010000000000010'),
      };
    case 'drill':
      return {
        kick:    b('1000000001000000'),
        '808':   b('1000000001001010'),
        snare:   b('0000001000000100'),
        rimshot: b('0010000000100010'),
        hihat:   b('1001001010010010'),
        clap:    b('0000001000001000'),
        stabs:   b('1000000000100000'),
        logdrum: b('0000100000100000'),
      };
    case 'hiphop':
    default:
      return {
        kick:    b('1000000110100000'),
        '808':   b('1000000010000000'),
        snare:   b('0000100000001000'),
        rimshot: b('0000000000000000'),
        hihat:   b('1010101010101010'),
        clap:    b('0000100000001000'),
        stabs:   b('0000000000000000'),
        logdrum: b('0000000000000010'),
      };
  }
}

// ============================================================================
// Web Audio Sample Loader + Procedural Studio Fallback Buffer Bank
// ============================================================================

const curveCache = new Map<string, Float32Array<ArrayBuffer>>();
function getSaturationCurve(drive: number, asymmetric = false): Float32Array<ArrayBuffer> {
  const key = `${drive.toFixed(2)}_${asymmetric ? 1 : 0}`;
  const existing = curveCache.get(key);
  if (existing) return existing;
  const n = 512;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    if (asymmetric) {
      const shifted = x + 0.08 * (1 - x * x);
      curve[i] = Math.tanh(shifted * drive) / Math.tanh(drive);
    } else {
      curve[i] = Math.tanh(x * drive) / Math.tanh(drive);
    }
  }
  curveCache.set(key, curve);
  return curve;
}

export interface LoadedDrumSample {
  name: string;
  buffer: AudioBuffer;
  isCustom: boolean;
}

const customDrumSamples = new Map<DrumRowId, LoadedDrumSample>();
const proceduralSampleCache = new Map<string, AudioBuffer>();

export function getCustomDrumSampleInfo(row: DrumRowId): LoadedDrumSample | null {
  return customDrumSamples.get(row) || null;
}

export function clearCustomDrumSample(row: DrumRowId): void {
  customDrumSamples.delete(row);
}

export async function loadCustomDrumSampleFromFile(
  ctx: BaseAudioContext,
  row: DrumRowId,
  file: File
): Promise<LoadedDrumSample> {
  const ab = await file.arrayBuffer();
  const decoded = await ctx.decodeAudioData(ab.slice(0));
  const entry: LoadedDrumSample = {
    name: file.name.replace(/\.[^.]+$/, '').slice(0, 28) || `${row} sample`,
    buffer: decoded,
    isCustom: true,
  };
  customDrumSamples.set(row, entry);
  return entry;
}

export async function loadCustomDrumSampleFromUrl(
  ctx: BaseAudioContext,
  row: DrumRowId,
  url: string,
  label?: string
): Promise<LoadedDrumSample> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Sample fetch failed (${res.status})`);
  }
  const ab = await res.arrayBuffer();
  const decoded = await ctx.decodeAudioData(ab);
  const entry: LoadedDrumSample = {
    name: label || url.split('/').pop() || `${row} sample`,
    buffer: decoded,
    isCustom: true,
  };
  customDrumSamples.set(row, entry);
  return entry;
}

/**
 * High-punch deterministic procedural AudioBuffer sample generator (used as built-in fallback
 * whenever no custom external WAV/MP3 sample has been loaded for a drum slot).
 * Runs synchronously so it works identically in both live playback and OfflineAudioContext WAV export.
 */
function generateProceduralSampleBuffer(
  ctx: BaseAudioContext,
  row: DrumRowId,
  kit: DrumKitId
): AudioBuffer {
  const sr = Math.max(22050, Math.round(ctx.sampleRate));
  const isGrimeOrDrill = kit === 'grime' || kit === 'drill' || kit === 'trap';

  let durationSec = 0.28;
  if (row === 'kick') durationSec = isGrimeOrDrill ? 0.34 : 0.28;
  else if (row === 'snare') durationSec = 0.22;
  else if (row === 'rimshot') durationSec = 0.11;
  else if (row === 'hihat') durationSec = isGrimeOrDrill ? 0.085 : 0.11;
  else if (row === 'clap') durationSec = 0.24;
  else if (row === 'stabs') durationSec = 0.46;
  else if (row === 'logdrum') durationSec = 0.36;

  const len = Math.max(256, Math.floor(sr * durationSec));
  const channels = row === 'stabs' || row === 'clap' || row === 'hihat' ? 2 : 1;
  const buf = ctx.createBuffer(channels, len, sr);

  // Deterministic PRNG for noise transients so procedural samples remain consistent and crisp
  let seed = (row.charCodeAt(0) * 131 + kit.charCodeAt(0) * 17) >>> 0;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  const ch0 = buf.getChannelData(0);
  const ch1 = channels > 1 ? buf.getChannelData(1) : ch0;

  if (row === 'kick') {
    const fStart = kit === 'grime' ? 185 : kit === 'drill' ? 172 : kit === 'amapiano' ? 132 : 155;
    const fEnd = kit === 'hiphop' ? 46 : 41;
    let phase = 0;
    let clickLp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      // Fast exponential pitch drop for tight transient punch
      const pitchEnv = Math.exp(-t / 0.022);
      const freq = fEnd + (fStart - fEnd) * pitchEnv;
      phase += (2 * Math.PI * freq) / sr;

      const subEnv = Math.exp(-t / (isGrimeOrDrill ? 0.11 : 0.095));
      const body = Math.sin(phase) * subEnv;

      // Transient beater knock + micro noise burst (first 12ms)
      const clickEnv = Math.exp(-t / 0.0045);
      const noiseBurst = t < 0.015 ? nextRand() * Math.exp(-t / 0.003) * 0.45 : 0;
      clickLp = clickLp * 0.6 + (Math.sin(2 * Math.PI * 2200 * t * Math.exp(-t * 45)) + noiseBurst) * 0.4;
      const transient = clickLp * clickEnv * 0.55;

      const raw = body * 0.88 + transient;
      // Soft-clip punch
      ch0[i] = Math.tanh(raw * (isGrimeOrDrill ? 1.85 : 1.35)) * 0.92;
    }
    return buf;
  }

  if (row === 'snare') {
    let bpState = 0;
    let bpPrev = 0;
    let hpPrev = 0;
    let phase1 = 0;
    let phase2 = 0;
    const fBody = isGrimeOrDrill ? 215 : 192;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const pitch = fBody + 190 * Math.exp(-t / 0.012);
      phase1 += (2 * Math.PI * pitch) / sr;
      phase2 += (2 * Math.PI * pitch * 1.68) / sr; // metallic overtone

      const bodyEnv = Math.exp(-t / 0.042);
      const metalEnv = Math.exp(-t / 0.055);
      const body = Math.sin(phase1) * bodyEnv * 0.6 + Math.sin(phase2) * metalEnv * 0.32;

      const white = nextRand();
      hpPrev = white - bpPrev * 0.82;
      bpPrev = white;
      bpState = bpState * 0.58 + hpPrev * 0.42;
      const wireEnv = Math.exp(-t / (isGrimeOrDrill ? 0.068 : 0.085));
      const wires = bpState * wireEnv * 0.92;

      const snap = t < 0.004 ? (1 - t / 0.004) * 0.45 * nextRand() : 0;
      ch0[i] = Math.tanh((body + wires + snap) * 1.55) * 0.88;
    }
    return buf;
  }

  if (row === 'rimshot') {
    let p1 = 0;
    let p2 = 0;
    let p3 = 0;
    const base = kit === 'grime' || kit === 'drill' ? 920 : 810;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const drop = 1 + 0.55 * Math.exp(-t / 0.006);
      p1 += (2 * Math.PI * base * drop) / sr;
      p2 += (2 * Math.PI * base * 1.83 * drop) / sr;
      p3 += (2 * Math.PI * base * 2.74) / sr;
      const env = Math.exp(-t / 0.019);
      const click = t < 0.0035 ? nextRand() * 0.55 : 0;
      const sig = (Math.sin(p1) * 0.55 + Math.sin(p2) * 0.35 + Math.sin(p3) * 0.25) * env + click;
      ch0[i] = Math.tanh(sig * 1.9) * 0.85;
    }
    return buf;
  }

  if (row === 'hihat') {
    let lastL = 0;
    let lastR = 0;
    const decay = isGrimeOrDrill ? 0.022 : 0.032;
    const ratios = [263, 400, 421, 474, 587, 845];
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const env = Math.exp(-t / decay);
      let metal = 0;
      for (let k = 0; k < ratios.length; k++) {
        metal += Math.sin(2 * Math.PI * (ratios[k] * 14.5) * t) > 0 ? 1 : -1;
      }
      metal /= ratios.length;

      const nL = nextRand();
      const nR = nextRand();
      const hpL = nL - lastL * 0.88;
      const hpR = nR - lastR * 0.88;
      lastL = nL;
      lastR = nR;

      ch0[i] = (hpL * 0.72 + metal * 0.28) * env * 0.72;
      ch1[i] = (hpR * 0.72 - metal * 0.28) * env * 0.72;
    }
    return buf;
  }

  if (row === 'clap') {
    const bursts = [0, 0.011, 0.022, 0.031];
    let bpL = 0;
    let bpR = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      let env = 0;
      for (let bIdx = 0; bIdx < bursts.length; bIdx++) {
        const dt = t - bursts[bIdx];
        if (dt >= 0) {
          const tau = bIdx === bursts.length - 1 ? 0.068 : 0.012;
          env += Math.exp(-dt / tau) * (bIdx === bursts.length - 1 ? 0.75 : 0.45);
        }
      }
      const nL = nextRand();
      const nR = nextRand();
      bpL = bpL * 0.45 + (nL - bpL) * 0.55;
      bpR = bpR * 0.45 + (nR - bpR) * 0.55;
      ch0[i] = Math.tanh(bpL * env * 1.45) * 0.82;
      ch1[i] = Math.tanh(bpR * env * 1.45) * 0.82;
    }
    return buf;
  }

  if (row === 'stabs') {
    // Dark UK Grime/Drill atmospheric minor stab (C#2 + G#2 + E3 + detuned brass/saw harmonics)
    const freqs = [138.59, 207.65, 329.63, 139.4, 331.2];
    let lpL = 0;
    let lpR = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const attack = Math.min(1, t / 0.008);
      const env = attack * Math.exp(-t / 0.16);
      const cutoffAlpha = 0.08 + 0.58 * Math.exp(-t / 0.09);

      let sumL = 0;
      let sumR = 0;
      for (let f = 0; f < freqs.length; f++) {
        const phase = (freqs[f] * t) % 1;
        const saw = phase * 2 - 1;
        const panW = f % 2 === 0 ? 0.65 : 0.35;
        sumL += saw * panW;
        sumR += saw * (1 - panW);
      }
      sumL /= freqs.length * 0.5;
      sumR /= freqs.length * 0.5;

      lpL = lpL + cutoffAlpha * (sumL - lpL);
      lpR = lpR + cutoffAlpha * (sumR - lpR);

      ch0[i] = Math.tanh(lpL * 1.6) * env * 0.68;
      ch1[i] = Math.tanh(lpR * 1.6) * env * 0.68;
    }
    return buf;
  }

  // logdrum
  let pBody = 0;
  let pKnock = 0;
  const baseHz = kit === 'amapiano' ? 69.3 : 73.4;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const f = baseHz + baseHz * 2.5 * Math.exp(-t / 0.015);
    pBody += (2 * Math.PI * f) / sr;
    pKnock += (2 * Math.PI * f * 3.1) / sr;
    const bodyEnv = Math.exp(-t / 0.13);
    const knockEnv = Math.exp(-t / 0.018);
    const sig = Math.sin(pBody) * bodyEnv * 0.78 + Math.sin(pKnock) * knockEnv * 0.35;
    ch0[i] = Math.tanh(sig * 1.45) * 0.88;
  }
  return buf;
}

export function getDrumSampleBuffer(
  ctx: BaseAudioContext,
  row: DrumRowId,
  kit: DrumKitId
): AudioBuffer {
  const custom = customDrumSamples.get(row);
  if (custom) {
    return custom.buffer;
  }
  const cacheKey = `${Math.round(ctx.sampleRate)}_${row}_${kit}`;
  let buf = proceduralSampleCache.get(cacheKey);
  if (!buf) {
    buf = generateProceduralSampleBuffer(ctx, row, kit);
    proceduralSampleCache.set(cacheKey, buf);
  }
  return buf;
}

// ============================================================================
// Beat Maker Master Bus (Sub/808 Low-Pass + Kick Sidechain + Hi-Hat HPF + Saturation + Limiter)
// ============================================================================

export interface DrumMasterBus {
  input: GainNode;
  sub808Input: GainNode;
  hihatInput: GainNode;
  dropFxGain: GainNode;
  dropFxFilter: BiquadFilterNode;
  duck808At: (time: number, depth?: number) => void;
  scheduleTapeStopDropAt: (dropTime: number, stepSec: number) => void;
  dispose: () => void;
}

export function createDrumMasterBus(ctx: BaseAudioContext, dest: AudioNode): DrumMasterBus {
  // Drop / Tape-Stop / Stutter Cut FX stage
  const dropFxFilter = ctx.createBiquadFilter();
  dropFxFilter.type = 'lowpass';
  dropFxFilter.frequency.value = 18500;
  dropFxFilter.Q.value = 1.2;

  const dropFxGain = ctx.createGain();
  dropFxGain.gain.value = 1.0;

  // Main drums input
  const input = ctx.createGain();
  input.gain.value = 1.0;

  // Dedicated 808 Sub-Bass / Glide Layer:
  // - Distortion / waveshaper for Grime grit
  // - Dedicated Low-Pass filter (~130Hz) for clean massive sub weight
  // - Parallel harmonic mid-grit tap (160Hz-680Hz at subtle level) so distorted 808s cut through small speakers
  // - Sidechain ducking GainNode when Kick hits
  const sub808Input = ctx.createGain();
  sub808Input.gain.value = 1.0;

  const subShaper = ctx.createWaveShaper();
  subShaper.curve = getSaturationCurve(2.6, true);
  subShaper.oversample = '2x';

  const subLowPass = ctx.createBiquadFilter();
  subLowPass.type = 'lowpass';
  subLowPass.frequency.value = 132;
  subLowPass.Q.value = 1.05;

  const subHarmonicHp = ctx.createBiquadFilter();
  subHarmonicHp.type = 'highpass';
  subHarmonicHp.frequency.value = 145;
  const subHarmonicLp = ctx.createBiquadFilter();
  subHarmonicLp.type = 'lowpass';
  subHarmonicLp.frequency.value = 640;
  const subHarmonicGain = ctx.createGain();
  subHarmonicGain.gain.value = 0.24;

  const subSidechainGain = ctx.createGain();
  subSidechainGain.gain.value = 1.0;

  sub808Input.connect(subShaper);
  subShaper.connect(subLowPass);
  subLowPass.connect(subSidechainGain);

  subShaper.connect(subHarmonicHp);
  subHarmonicHp.connect(subHarmonicLp);
  subHarmonicLp.connect(subHarmonicGain);
  subHarmonicGain.connect(subSidechainGain);

  // Dedicated High-Pass Hi-Hat Bus (>= 6.6kHz) for razor-sharp roll clarity
  const hihatInput = ctx.createGain();
  hihatInput.gain.value = 1.0;
  const hihatHp = ctx.createBiquadFilter();
  hihatHp.type = 'highpass';
  hihatHp.frequency.value = 6600;
  hihatHp.Q.value = 0.707;
  const hihatAir = ctx.createBiquadFilter();
  hihatAir.type = 'highshelf';
  hihatAir.frequency.value = 10500;
  hihatAir.gain.value = 1.8;

  hihatInput.connect(hihatHp);
  hihatHp.connect(hihatAir);

  // Bus Mix -> Drop FX Stage -> Subtle Waveshaper Saturation -> DynamicsCompressorNode Limiter -> Dest
  const preSatMix = ctx.createGain();
  preSatMix.gain.value = 1.0;

  input.connect(preSatMix);
  subSidechainGain.connect(preSatMix);
  hihatAir.connect(preSatMix);

  preSatMix.connect(dropFxFilter);
  dropFxFilter.connect(dropFxGain);

  const busSat = ctx.createWaveShaper();
  busSat.curve = getSaturationCurve(1.65, true);
  busSat.oversample = '2x';

  const satWet = ctx.createGain();
  satWet.gain.value = 0.34;
  const satDry = ctx.createGain();
  satDry.gain.value = 0.72;

  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -2.2;
  limiter.knee.value = 2.5;
  limiter.ratio.value = 16;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.085;

  const outGain = ctx.createGain();
  outGain.gain.value = 0.96;

  dropFxGain.connect(satDry);
  dropFxGain.connect(busSat);
  busSat.connect(satWet);

  satDry.connect(limiter);
  satWet.connect(limiter);
  limiter.connect(outGain);
  outGain.connect(dest);

  const duck808At = (time: number, depth = 0.16) => {
    const t = Math.max(ctx.currentTime, time);
    const g = subSidechainGain.gain;
    try {
      g.setValueAtTime(1.0, Math.max(ctx.currentTime, t - 0.002));
      g.linearRampToValueAtTime(Math.max(0.08, Math.min(0.45, depth)), t + 0.01);
      g.exponentialRampToValueAtTime(1.0, t + 0.145);
    } catch {
      // ignore offline overlapping ramps
    }
  };

  const scheduleTapeStopDropAt = (dropTime: number, stepSec: number) => {
    const t0 = Math.max(ctx.currentTime, dropTime - stepSec * 1.5);
    const cutLen = Math.min(0.048, stepSec * 0.36);
    const g = dropFxGain.gain;
    const f = dropFxFilter.frequency;
    try {
      // Rapid 1/32 stutter chop + tape-stop low-pass sweep down right before the drop
      g.setValueAtTime(1.0, t0);
      g.setValueAtTime(0.05, t0 + stepSec * 0.22);
      g.setValueAtTime(1.0, t0 + stepSec * 0.42);
      g.setValueAtTime(0.04, t0 + stepSec * 0.65);
      g.setValueAtTime(0.95, t0 + stepSec * 0.85);
      g.linearRampToValueAtTime(0.0, dropTime - cutLen);
      g.setValueAtTime(0.0, dropTime - 0.004);
      g.linearRampToValueAtTime(1.08, dropTime + 0.002);
      g.setTargetAtTime(1.0, dropTime + 0.04, 0.02);

      f.setValueAtTime(18500, t0);
      f.exponentialRampToValueAtTime(240, Math.max(t0 + 0.02, dropTime - 0.01));
      f.setValueAtTime(18500, dropTime);
    } catch {
      // ignore scheduling edge cases
    }

    // Subtle tape brake downward pitch whistle right before the cut
    try {
      const brake = ctx.createOscillator();
      const brakeGain = ctx.createGain();
      brake.type = 'sawtooth';
      brake.frequency.setValueAtTime(340, t0);
      brake.frequency.exponentialRampToValueAtTime(52, Math.max(t0 + 0.03, dropTime - cutLen));
      brakeGain.gain.setValueAtTime(0.001, t0);
      brakeGain.gain.linearRampToValueAtTime(0.14, t0 + 0.02);
      brakeGain.gain.exponentialRampToValueAtTime(0.0001, Math.max(t0 + 0.04, dropTime - cutLen));
      brake.connect(brakeGain);
      brakeGain.connect(preSatMix);
      brake.start(t0);
      brake.stop(Math.max(t0 + 0.05, dropTime));
    } catch {
      // ignore
    }
  };

  return {
    input,
    sub808Input,
    hihatInput,
    dropFxGain,
    dropFxFilter,
    duck808At,
    scheduleTapeStopDropAt,
    dispose: () => {
      try {
        input.disconnect();
        sub808Input.disconnect();
        hihatInput.disconnect();
        outGain.disconnect();
      } catch {
        // ignore
      }
    },
  };
}

let cachedFallbackBusCtx: WeakMap<BaseAudioContext, Map<AudioNode, DrumMasterBus>> = new WeakMap();
function getOrCreateFallbackBus(ctx: BaseAudioContext, dest: AudioNode): DrumMasterBus {
  let map = cachedFallbackBusCtx.get(ctx);
  if (!map) {
    map = new Map();
    cachedFallbackBusCtx.set(ctx, map);
  }
  let bus = map.get(dest);
  if (!bus) {
    bus = createDrumMasterBus(ctx, dest);
    map.set(dest, bus);
  }
  return bus;
}

function triggerSampleBufferHit(
  ctx: BaseAudioContext,
  dest: AudioNode,
  buffer: AudioBuffer,
  time: number,
  velocity: number,
  playbackRate = 1.0
) {
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.setValueAtTime(playbackRate, time);

  const g = ctx.createGain();
  g.gain.setValueAtTime(Math.max(0.01, Math.min(1.3, velocity)), time);
  src.connect(g);
  g.connect(dest);
  src.start(time);
}

function triggerGlide808Voice(
  ctx: BaseAudioContext,
  subDest: AudioNode,
  kit: DrumKitId,
  time: number,
  velocity: number,
  glideSemitones = 0
) {
  // Check if user loaded a custom 808 sample — play it with pitch glide if so
  const custom = customDrumSamples.get('808');
  if (custom) {
    const src = ctx.createBufferSource();
    src.buffer = custom.buffer;
    const targetRate = Math.pow(2, glideSemitones / 12);
    src.playbackRate.setValueAtTime(1.0, time);
    if (glideSemitones !== 0) {
      src.playbackRate.exponentialRampToValueAtTime(targetRate, time + 0.14);
    }
    const g = ctx.createGain();
    g.gain.setValueAtTime(velocity, time);
    src.connect(g);
    g.connect(subDest);
    src.start(time);
    return;
  }

  // Studio-grade heavy distorted UK Grime / Drill sliding 808 oscillator core
  const osc = ctx.createOscillator();
  const harm = ctx.createOscillator();
  const harmGain = ctx.createGain();
  const env = ctx.createGain();

  const baseFreq =
    kit === 'grime' ? 41.2 : kit === 'drill' ? 46.25 : kit === 'amapiano' ? 51.91 : 49.0;
  const isGrimeOrDrill = kit === 'grime' || kit === 'drill';
  const slideMult = glideSemitones !== 0 ? Math.pow(2, glideSemitones / 12) : isGrimeOrDrill ? 1.498 : 1.0;

  osc.type = 'sine';
  harm.type = 'sawtooth';
  harmGain.gain.setValueAtTime(isGrimeOrDrill ? 0.28 : 0.14, time);

  // Punchy transient start -> settle at root -> smooth UK Drill/Grime portamento glide
  osc.frequency.setValueAtTime(baseFreq * 2.4, time);
  osc.frequency.exponentialRampToValueAtTime(baseFreq, time + 0.032);
  harm.frequency.setValueAtTime(baseFreq * 2.4, time);
  harm.frequency.exponentialRampToValueAtTime(baseFreq, time + 0.032);

  if (glideSemitones !== 0 || isGrimeOrDrill) {
    const glideTarget = baseFreq * slideMult;
    osc.frequency.setValueAtTime(baseFreq, time + 0.055);
    osc.frequency.exponentialRampToValueAtTime(glideTarget, time + 0.19);
    harm.frequency.setValueAtTime(baseFreq, time + 0.055);
    harm.frequency.exponentialRampToValueAtTime(glideTarget, time + 0.19);
    if (glideSemitones >= 12) {
      // Classic UK Drill octave-up + drop-back tail
      osc.frequency.exponentialRampToValueAtTime(baseFreq, time + 0.34);
      harm.frequency.exponentialRampToValueAtTime(baseFreq, time + 0.34);
    }
  }

  const dur = isGrimeOrDrill ? 0.48 : 0.42;
  env.gain.setValueAtTime(0.001, time);
  env.gain.linearRampToValueAtTime(0.92 * Math.min(1.25, velocity), time + 0.006);
  env.gain.exponentialRampToValueAtTime(0.001, time + dur);

  osc.connect(env);
  harm.connect(harmGain);
  harmGain.connect(env);
  env.connect(subDest);

  osc.start(time);
  harm.start(time);
  osc.stop(time + dur + 0.02);
  harm.stop(time + dur + 0.02);
}

export interface DrumHitOptions {
  bus?: DrumMasterBus;
  glideSemitones?: number;
  hihatRoll?: boolean;
  stepSec?: number;
}

export function triggerDrumHit(
  ctx: BaseAudioContext,
  dest: AudioNode,
  row: DrumRowId,
  kit: DrumKitId,
  time: number,
  velocity = 0.9,
  options?: DrumHitOptions
) {
  if (velocity <= 0.001) return;
  const bus = options?.bus || getOrCreateFallbackBus(ctx, dest);
  const safeTime = Math.max(ctx.currentTime, time);

  if (row === 'kick') {
    const kickBuf = getDrumSampleBuffer(ctx, 'kick', kit);
    triggerSampleBufferHit(ctx, bus.input, kickBuf, safeTime, velocity * 1.06, 1.0);
    // True sidechain ducking on the 808 sub bus whenever kick hits
    bus.duck808At(safeTime, kit === 'grime' || kit === 'drill' ? 0.14 : 0.22);
    return;
  }

  if (row === '808') {
    triggerGlide808Voice(ctx, bus.sub808Input, kit, safeTime, velocity, options?.glideSemitones ?? 0);
    return;
  }

  if (row === 'hihat') {
    const hatBuf = getDrumSampleBuffer(ctx, 'hihat', kit);
    if (options?.hihatRoll && options.stepSec && options.stepSec > 0.04) {
      // Fast UK Drill / Grime hi-hat roll with dynamic velocity ramp
      const subCount = kit === 'drill' ? 3 : 4;
      const vels = subCount === 3 ? [0.42, 0.72, 1.0] : [0.36, 0.56, 0.78, 1.0];
      const rates = subCount === 3 ? [0.96, 1.02, 1.08] : [0.95, 1.0, 1.06, 1.12];
      for (let i = 0; i < subCount; i++) {
        const subTime = safeTime + (i / subCount) * options.stepSec;
        triggerSampleBufferHit(ctx, bus.hihatInput, hatBuf, subTime, velocity * vels[i], rates[i]);
      }
    } else {
      triggerSampleBufferHit(ctx, bus.hihatInput, hatBuf, safeTime, velocity, 1.0);
    }
    return;
  }

  const buf = getDrumSampleBuffer(ctx, row, kit);
  const rate = row === 'stabs' && kit === 'drill' ? 0.94 : 1.0;
  triggerSampleBufferHit(ctx, bus.input, buf, safeTime, velocity, rate);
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
