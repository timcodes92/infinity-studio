import { MasteringSettings, StudioProject, StudioTrack } from '../types/studio';
import { buildMasteringChain, CHANNEL_HEADROOM_GAIN, SINGLE_SONG_UNITY_GAIN } from './audioContext';
import { buildSixStemGraph, SixStemId } from './stemAnalyzer';
import { createDrumMasterBus, DRUM_ROWS, DrumMasterBus, triggerDrumHit, triggerSynthNote } from './synthAndDrums';

export function encodeAudioBufferToWav(buffer: AudioBuffer): Blob {
  const numChannels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const length = buffer.length;
  const bytesPerSample = 2; // 16-bit PCM
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = length * blockAlign;
  const headerSize = 44;
  const arrayBuffer = new ArrayBuffer(headerSize + dataSize);
  const view = new DataView(arrayBuffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const chL = buffer.getChannelData(0);
  const chR = numChannels > 1 ? buffer.getChannelData(1) : chL;

  let offset = 44;
  const toInt16 = (sample: number): number => {
    const clean = Number.isFinite(sample) ? Math.max(-1, Math.min(1, sample)) : 0;
    // Subtle TPDF dither (~0.5 LSB) prevents 16-bit truncation grain on quiet tails and vocals
    const dither = (Math.random() - Math.random()) * 0.5;
    return Math.max(-32768, Math.min(32767, Math.round(clean * 32767 + dither)));
  };
  for (let i = 0; i < length; i++) {
    view.setInt16(offset, toInt16(chL[i]), true);
    offset += 2;
    if (numChannels > 1) {
      view.setInt16(offset, toInt16(chR[i]), true);
      offset += 2;
    }
  }

  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

export function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function renderProjectMixdown(
  project: StudioProject,
  audioBufferMap: Map<string, AudioBuffer>
): Promise<AudioBuffer> {
  let maxSourceSampleRate = 44100;
  let maxEndSec = 0;

  const hasSolo = project.tracks.some((t) => t.solo);
  const activeTracks = project.tracks.filter((t) => (hasSolo ? t.solo : !t.muted));

  const stepSec = 60 / Math.max(40, project.bpm) / 4;
  const barDur = stepSec * 16;

  activeTracks.forEach((track) => {
    track.clips.forEach((clip) => {
      let dur = clip.durationSec;
      if (clip.audioBlobId) {
        const buf = audioBufferMap.get(clip.audioBlobId);
        if (buf) {
          if (Number.isFinite(buf.sampleRate) && buf.sampleRate > maxSourceSampleRate) {
            maxSourceSampleRate = buf.sampleRate;
          }
          if (!dur || dur <= 0) {
            dur = buf.duration;
          }
        }
      }
      const end = Math.max(0, clip.startSec) + Math.max(0, dur);
      if (end > maxEndSec) maxEndSec = end;
    });
    if (track.type === 'drums' && track.clips.length === 0) {
      const hasSteps = DRUM_ROWS.some((r) => track.drumPattern?.[r.id]?.some(Boolean));
      if (hasSteps && barDur * 4 > maxEndSec) {
        maxEndSec = barDur * 4;
      }
    }
  });

  // Preserve native 48 kHz phone songs & recordings without dulling highs via downsampling
  const sampleRate = Math.max(44100, Math.min(48000, Math.round(maxSourceSampleRate)));

  if (maxEndSec <= 0) {
    maxEndSec = 8;
  }

  // Match live Studio playback: when exporting a single song track by itself, keep exact 1.0 unity loudness
  const audibleAudioTracksWithClips = activeTracks.filter(
    (t) => t.type === 'audio' && t.clips.some((c) => Boolean(c.audioBlobId && audioBufferMap.has(c.audioBlobId)))
  );
  const hasOtherAudibleContent = activeTracks.some((t) => {
    if (t.type === 'audio') return false;
    if (t.clips.length > 0) return true;
    return t.type === 'drums' && DRUM_ROWS.some((r) => t.drumPattern?.[r.id]?.some(Boolean));
  });
  const singleAudioMode = audibleAudioTracksWithClips.length === 1 && !hasOtherAudibleContent;

  // Add slight tail for reverb/release
  const totalSec = Math.min(600, maxEndSec + 1.5);
  const offline = new OfflineAudioContext(2, Math.ceil(totalSec * sampleRate), sampleRate);

  const mastering = buildMasteringChain(offline, project.mastering);
  mastering.output.connect(offline.destination);

  activeTracks.forEach((track) => {
    const trackGain = offline.createGain();
    const headroom = singleAudioMode && track.type === 'audio' ? SINGLE_SONG_UNITY_GAIN : CHANNEL_HEADROOM_GAIN;
    trackGain.gain.value = track.volume * headroom;
    const trackPan = offline.createStereoPanner();
    trackPan.pan.value = track.pan;

    // Live Studio playback plays recorded mic clips as already-captured post-FX audio;
    // avoid double-applying Vocal FX during offline mixdown so export matches live playback.
    trackGain.connect(trackPan);
    trackPan.connect(mastering.input);

    const drumBus: DrumMasterBus | null =
      track.type === 'drums' ? createDrumMasterBus(offline, trackGain) : null;

    if (track.type === 'drums' && track.clips.length === 0) {
      const hasSteps = DRUM_ROWS.some((r) => track.drumPattern?.[r.id]?.some(Boolean));
      if (hasSteps) {
        const totalDrumBars = Math.max(4, Math.ceil(maxEndSec / barDur));
        const hatRolls = track.drumHatRolls;
        const stepVels = track.drumStepVelocities;
        const glides = track.drum808GlideSteps;
        const dropFx = Boolean(track.drumDropFxEnabled);

        for (let r = 0; r < totalDrumBars; r++) {
          if (dropFx && r > 0 && r % 4 === 0) {
            drumBus?.scheduleTapeStopDropAt(r * barDur, stepSec);
          }
          for (let s = 0; s < 16; s++) {
            const swingOffset = s % 2 === 1 ? track.drumSwing * stepSec : 0;
            const hitTime = r * barDur + s * stepSec + swingOffset;
            if (hitTime >= maxEndSec) break;
            DRUM_ROWS.forEach((row) => {
              if (track.drumRowMuted?.[row.id]) return;
              if (track.drumPattern?.[row.id]?.[s]) {
                const rowVol = track.drumRowVolumes?.[row.id] ?? 1;
                const stepVel = stepVels?.[row.id]?.[s] ?? 1;
                triggerDrumHit(offline, trackGain, row.id, track.drumKit, hitTime, 0.88 * rowVol * stepVel, {
                  bus: drumBus || undefined,
                  glideSemitones: row.id === '808' ? (glides?.[s] ?? 0) : 0,
                  hihatRoll: row.id === 'hihat' ? Boolean(hatRolls?.[s]) : false,
                  stepSec,
                });
              }
            });
          }
        }
      }
    }

    track.clips.forEach((clip) => {
      if (clip.audioBlobId) {
        const buf = audioBufferMap.get(clip.audioBlobId);
        if (buf && buf.duration > 0.02) {
          const src = offline.createBufferSource();
          src.buffer = buf;
          src.connect(trackGain);
          const maxBufOffset = Math.max(0, buf.duration - 0.015);
          const playOffset = Math.max(0, Math.min(maxBufOffset, clip.offsetSec || 0));
          const requestedDur = clip.durationSec > 0 ? clip.durationSec : buf.duration;
          const playDur = Math.max(0.01, Math.min(requestedDur, buf.duration - playOffset));
          src.start(Math.max(0, clip.startSec), playOffset, playDur);
        }
      }

      if (clip.drumPattern) {
        const kit = clip.drumKit || track.drumKit;
        const swing = clip.drumSwing ?? track.drumSwing;
        const rowVols = clip.drumRowVolumes ?? track.drumRowVolumes;
        const rowMuted = clip.drumRowMuted ?? track.drumRowMuted;
        const hatRolls = clip.drumHatRolls ?? track.drumHatRolls;
        const stepVels = clip.drumStepVelocities ?? track.drumStepVelocities;
        const glides = clip.drum808GlideSteps ?? track.drum808GlideSteps;
        const dropFx = clip.drumDropFxEnabled ?? Boolean(track.drumDropFxEnabled);
        const reps = Math.max(1, Math.ceil(clip.durationSec / barDur));
        for (let r = 0; r < reps; r++) {
          if (dropFx && r > 0 && r % 4 === 0) {
            drumBus?.scheduleTapeStopDropAt(clip.startSec + r * barDur, stepSec);
          }
          for (let s = 0; s < 16; s++) {
            const swingOffset = s % 2 === 1 ? swing * stepSec : 0;
            const hitTime = clip.startSec + r * barDur + s * stepSec + swingOffset;
            if (hitTime >= clip.startSec + clip.durationSec) break;
            DRUM_ROWS.forEach((row) => {
              if (rowMuted?.[row.id]) return;
              if (clip.drumPattern?.[row.id]?.[s]) {
                const rowVol = rowVols?.[row.id] ?? 1;
                const stepVel = stepVels?.[row.id]?.[s] ?? 1;
                triggerDrumHit(offline, trackGain, row.id, kit, hitTime, 0.88 * rowVol * stepVel, {
                  bus: drumBus || undefined,
                  glideSemitones: row.id === '808' ? (glides?.[s] ?? 0) : 0,
                  hihatRoll: row.id === 'hihat' ? Boolean(hatRolls?.[s]) : false,
                  stepSec,
                });
              }
            });
          }
        }
      }

      if (clip.synthNotes && clip.synthNotes.length > 0) {
        const preset = clip.synthPreset || track.synthPreset;
        clip.synthNotes.forEach((n) => {
          if (n.startSec >= clip.offsetSec && n.startSec < clip.offsetSec + clip.durationSec) {
            const when = Math.max(0, clip.startSec + (n.startSec - clip.offsetSec));
            triggerSynthNote(offline, trackGain, n.midi, preset, when, n.durationSec, n.velocity);
          }
        });
      }
    });
  });

  return offline.startRendering();
}

export async function renderBeatMakerWav(
  track: StudioTrack,
  bpm: number,
  mastering: MasteringSettings,
  bars = 8
): Promise<AudioBuffer> {
  const sampleRate = 48000;
  const stepSec = 60 / Math.max(40, bpm) / 4;
  const barDur = stepSec * 16;
  const totalSec = Math.min(180, bars * barDur + 1.0);
  const offline = new OfflineAudioContext(2, Math.ceil(totalSec * sampleRate), sampleRate);

  const master = buildMasteringChain(offline, mastering);
  master.output.connect(offline.destination);

  const trackGain = offline.createGain();
  trackGain.gain.value = Math.max(0.4, track.volume) * CHANNEL_HEADROOM_GAIN;
  trackGain.connect(master.input);

  const drumBus = createDrumMasterBus(offline, trackGain);
  const dropFx = Boolean(track.drumDropFxEnabled);

  for (let r = 0; r < bars; r++) {
    if (dropFx && r > 0 && r % 4 === 0) {
      drumBus.scheduleTapeStopDropAt(r * barDur, stepSec);
    }
    for (let s = 0; s < 16; s++) {
      const swingOffset = s % 2 === 1 ? (track.drumSwing ?? 0.08) * stepSec : 0;
      const hitTime = r * barDur + s * stepSec + swingOffset;
      DRUM_ROWS.forEach((row) => {
        if (track.drumRowMuted?.[row.id]) return;
        if (track.drumPattern?.[row.id]?.[s]) {
          const rowVol = track.drumRowVolumes?.[row.id] ?? 1;
          const stepVel = track.drumStepVelocities?.[row.id]?.[s] ?? 1;
          triggerDrumHit(offline, trackGain, row.id, track.drumKit, hitTime, 0.92 * rowVol * stepVel, {
            bus: drumBus,
            glideSemitones: row.id === '808' ? (track.drum808GlideSteps?.[s] ?? 0) : 0,
            hihatRoll: row.id === 'hihat' ? Boolean(track.drumHatRolls?.[s]) : false,
            stepSec,
          });
        }
      });
    }
  }

  return offline.startRendering();
}

/**
 * High-quality offline granular pitch shifter matching the live GranularPitchProcessor
 * (3584-sample complementary Hann window + Catmull-Rom 4-point cubic interpolation)
 * so exported Stems WAVs match live Pitch & Keep Key settings identically.
 */
function pitchShiftAudioBuffer(
  ctx: BaseAudioContext,
  sourceBuffer: AudioBuffer,
  semitones: number
): AudioBuffer {
  if (!Number.isFinite(semitones) || Math.abs(semitones) < 0.04) return sourceBuffer;
  const clampedSemi = Math.max(-12, Math.min(12, semitones));
  const sr = sourceBuffer.sampleRate;
  const len = sourceBuffer.length;
  const out = ctx.createBuffer(2, len, sr);
  const inL = sourceBuffer.getChannelData(0);
  const inR = sourceBuffer.numberOfChannels > 1 ? sourceBuffer.getChannelData(1) : inL;
  const outL = out.getChannelData(0);
  const outR = out.getChannelData(1);

  const bufSize = 16384;
  const ringL = new Float32Array(bufSize);
  const ringR = new Float32Array(bufSize);
  const grainSize = 3584;
  const baseDelay = 96;
  const grainSec = grainSize / sr;
  const ratio = Math.pow(2, clampedSemi / 12);
  const freqShift = (1 - ratio) / grainSec;

  const readCubic = (ring: Float32Array, writeIdx: number, delaySamples: number): number => {
    let idx = writeIdx - delaySamples;
    while (idx < 0) idx += bufSize;
    idx %= bufSize;
    const i1 = Math.floor(idx);
    const frac = idx - i1;
    const i0 = (i1 - 1 + bufSize) % bufSize;
    const i2 = (i1 + 1) % bufSize;
    const i3 = (i1 + 2) % bufSize;
    const y0 = ring[i0];
    const y1 = ring[i1];
    const y2 = ring[i2];
    const y3 = ring[i3];
    const c1 = 0.5 * (y2 - y0);
    const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
    const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
    return ((c3 * frac + c2) * frac + c1) * frac + y1;
  };

  let writeIdx = 0;
  let phase0 = 0;
  for (let i = 0; i < len; i++) {
    ringL[writeIdx] = inL[i];
    ringR[writeIdx] = inR[i];
    writeIdx = (writeIdx + 1) % bufSize;

    phase0 += freqShift / sr;
    if (phase0 >= 1) phase0 -= Math.floor(phase0);
    if (phase0 < 0) phase0 += Math.ceil(-phase0);
    const phase1 = (phase0 + 0.5) % 1;

    const d0 = phase0 * grainSize + baseDelay;
    const d1 = phase1 * grainSize + baseDelay;
    const w0 = 0.5 * (1 - Math.cos(2 * Math.PI * phase0));
    const w1 = 1 - w0;

    outL[i] = readCubic(ringL, writeIdx, d0) * w0 + readCubic(ringL, writeIdx, d1) * w1;
    outR[i] = readCubic(ringR, writeIdx, d0) * w0 + readCubic(ringR, writeIdx, d1) * w1;
  }
  return out;
}

export async function renderStemMixdown(
  project: StudioProject,
  sourceBuffer: AudioBuffer,
  audioBufferMap?: Map<string, AudioBuffer>
): Promise<AudioBuffer> {
  const sampleRate = Math.max(44100, Math.min(48000, Math.round(sourceBuffer.sampleRate || 44100)));
  const speed = Math.max(0.5, Math.min(1.5, project.stemData.playbackSpeed ?? 1));
  const preservePitch = project.stemData.preservePitch !== false;
  const speedComp = preservePitch && Math.abs(speed - 1) > 0.01 ? -12 * Math.log2(speed) : 0;
  const effectiveShift = Math.max(
    -12,
    Math.min(12, (project.stemData.pitchSemitones ?? 0) + speedComp)
  );

  let maxEndSec = sourceBuffer.duration / speed;

  const allMicTracks = audioBufferMap
    ? project.tracks.filter((tr) => tr.type === 'mic' && tr.clips.some((c) => Boolean(c.audioBlobId)))
    : [];
  const anyMicSolo = allMicTracks.some((tr) => tr.solo);
  const micTracks = anyMicSolo
    ? allMicTracks.filter((tr) => tr.solo)
    : allMicTracks.filter((tr) => !tr.muted);

  if (audioBufferMap) {
    micTracks.forEach((tr) => {
      tr.clips.forEach((clip) => {
        if (!clip.audioBlobId) return;
        const buf = audioBufferMap.get(clip.audioBlobId);
        if (!buf) return;
        const dur = clip.durationSec > 0 ? clip.durationSec : buf.duration;
        const endSec = Math.max(0, clip.startSec) / speed + dur / speed;
        if (endSec > maxEndSec) maxEndSec = endSec;
      });
    });
  }

  const totalSec = Math.min(600, maxEndSec + 0.5);
  const offline = new OfflineAudioContext(2, Math.ceil(totalSec * sampleRate), sampleRate);

  const pitchedSource = pitchShiftAudioBuffer(offline, sourceBuffer, effectiveShift);

  const graph = buildSixStemGraph(offline, null);
  const headroomGain = offline.createGain();
  // Leave slight headroom when mixing vocals over full-volume songs so vocals always cut through cleanly
  const hasAudibleVocals = micTracks.some((tr) =>
    tr.clips.some((c) => Boolean(c.audioBlobId && audioBufferMap?.has(c.audioBlobId)))
  );
  headroomGain.gain.value = hasAudibleVocals ? CHANNEL_HEADROOM_GAIN : SINGLE_SONG_UNITY_GAIN;
  const mastering = buildMasteringChain(offline, project.mastering);

  const stemIds: SixStemId[] = ['vocals', 'bass', 'drums', 'melody', 'percussion', 'backing'];
  const stemSolo = project.stemData.stemSolo;
  const stemMute = project.stemData.stemMute;
  const stemVol = project.stemData.stemVol;
  const anySolo = stemSolo ? stemIds.some((id) => Boolean(stemSolo[id])) : false;

  const effective: Record<SixStemId, number> = {
    vocals: 1,
    bass: 1,
    drums: 1,
    melody: 1,
    percussion: 1,
    backing: 1,
  };
  stemIds.forEach((id) => {
    const isMuted = Boolean(stemMute?.[id]);
    const isSolo = Boolean(stemSolo?.[id]);
    const audible = anySolo ? isSolo : !isMuted;
    effective[id] = audible ? (stemVol?.[id] ?? 1) : 0;
  });
  graph.setStemLevels(effective);

  const src = offline.createBufferSource();
  src.buffer = pitchedSource;
  src.playbackRate.value = speed;

  src.connect(graph.input);
  graph.output.connect(headroomGain);
  headroomGain.connect(mastering.input);
  mastering.output.connect(offline.destination);

  src.start(0);

  if (audioBufferMap) {
    micTracks.forEach((tr) => {
      const vocalGain = offline.createGain();
      vocalGain.gain.value = tr.volume * CHANNEL_HEADROOM_GAIN;
      if (Math.abs(tr.pan || 0) >= 0.005) {
        const vocalPan = offline.createStereoPanner();
        vocalPan.pan.value = Math.max(-1, Math.min(1, tr.pan || 0));
        vocalGain.connect(vocalPan);
        vocalPan.connect(mastering.input);
      } else {
        vocalGain.connect(mastering.input);
      }

      tr.clips.forEach((clip) => {
        if (!clip.audioBlobId) return;
        const buf = audioBufferMap.get(clip.audioBlobId);
        if (!buf || buf.duration <= 0.02) return;
        const vSrc = offline.createBufferSource();
        vSrc.buffer = buf;
        vSrc.playbackRate.value = speed;
        vSrc.connect(vocalGain);
        const maxBufOffset = Math.max(0, buf.duration - 0.015);
        const playOffset = Math.max(0, Math.min(maxBufOffset, clip.offsetSec || 0));
        const requestedDur = clip.durationSec > 0 ? clip.durationSec : buf.duration;
        const playDur = Math.max(0.01, Math.min(requestedDur, buf.duration - playOffset));
        vSrc.start(Math.max(0, clip.startSec) / speed, playOffset, playDur);
      });
    });
  }

  return offline.startRendering();
}
