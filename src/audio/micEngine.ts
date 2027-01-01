export interface AudioInputOption {
  deviceId: string;
  label: string;
  isBluetooth: boolean;
}

const BLUETOOTH_LABEL_RE =
  /bluetooth|airpods|earpods|galaxy\s*buds|pixel\s*buds|buds|beats|jbl|bose|wh-1000|wf-1000|freebuds|soundcore|headset|hands-free|hfp|sco|wireless|tws/i;

const BUILTIN_MIC_RE =
  /built-in|internal|phone|default\s*mic|microphone\s*array|speakerphone|macbook|iphone|android|bottom|top\s*mic|camcorder/i;

export function isBluetoothMicLabel(label: string): boolean {
  return BLUETOOTH_LABEL_RE.test(label || '');
}

export function isBuiltInMicLabel(label: string): boolean {
  return BUILTIN_MIC_RE.test(label || '') && !BLUETOOTH_LABEL_RE.test(label || '');
}

export function isMicStreamLive(stream: MediaStream | null | undefined): boolean {
  if (!stream) return false;
  const tracks = stream.getAudioTracks();
  return tracks.length > 0 && tracks.some((t) => t.readyState === 'live');
}

export async function listAudioInputs(): Promise<AudioInputOption[]> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
    return [];
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((d) => d.kind === 'audioinput')
      .map((d, idx) => {
        const label = d.label?.trim() || `Microphone ${idx + 1}`;
        return {
          deviceId: d.deviceId,
          label,
          isBluetooth: isBluetoothMicLabel(label),
        };
      });
  } catch {
    return [];
  }
}

export function pickSupportedRecorderMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return undefined;
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/mp4;codecs=mp4a.40.2',
    'audio/mp4',
    'audio/webm',
    'audio/ogg;codecs=opus',
  ];
  for (const type of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(type)) return type;
    } catch {
      // ignore unsupported check errors
    }
  }
  return undefined;
}

export interface AcquireMicOptions {
  /** 'auto' avoids Bluetooth HFP mics when a built-in/wired mic is also present. */
  preferredDeviceId?: string;
  /** When false (default), uses safe constraints so Bluetooth/mobile audio doesn't drop. */
  rawMode?: boolean;
}

export interface AcquiredMicResult {
  stream: MediaStream;
  activeLabel: string;
  usedBluetoothMic: boolean;
  switchedAwayFromBluetooth: boolean;
  inputs: AudioInputOption[];
}

function buildAudioConstraints(deviceId: string | undefined, _rawMode: boolean): MediaTrackConstraints {
  // Explicitly set echoCancellation/noiseSuppression/autoGainControl to false so Android Chrome,
  // iOS Safari, and Bluetooth headsets stay in normal stereo media playback mode (MODE_NORMAL)
  // instead of switching to phone-call mode (MODE_IN_COMMUNICATION) which kills song playback!
  const base: MediaTrackConstraints = {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
  };
  if (deviceId && deviceId !== 'auto' && deviceId !== 'default') {
    base.deviceId = { ideal: deviceId };
  }
  return base;
}

async function tryGetUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia(constraints);
}

/**
 * Acquire a microphone stream safely across desktop, Android, iOS, and Bluetooth EarPods.
 * Never lets strict constraints kill audio output or abort recording, and automatically
 * prefers a built-in/wired mic when 'auto' is selected alongside a Bluetooth headset so
 * the EarPods stay in high-quality stereo A2DP output mode.
 */
export async function acquireSafeMicStream(options: AcquireMicOptions = {}): Promise<AcquiredMicResult> {
  const rawMode = Boolean(options.rawMode);
  const preferred = options.preferredDeviceId || 'auto';

  let switchedAwayFromBluetooth = false;
  let candidateDeviceId: string | undefined =
    preferred !== 'auto' && preferred !== 'default' ? preferred : undefined;

  // Before requesting, inspect visible device labels (works after first permission grant).
  const preInputs = await listAudioInputs();
  if (preferred === 'auto' && preInputs.length > 1) {
    const hasBt = preInputs.some((d) => d.isBluetooth);
    const nonBt = preInputs.find((d) => !d.isBluetooth && isBuiltInMicLabel(d.label)) ||
      preInputs.find((d) => !d.isBluetooth && d.deviceId !== 'default' && d.deviceId !== 'communications');
    if (hasBt && nonBt) {
      candidateDeviceId = nonBt.deviceId;
      switchedAwayFromBluetooth = true;
    }
  }

  let stream: MediaStream;
  try {
    stream = await tryGetUserMedia({
      audio: buildAudioConstraints(candidateDeviceId, rawMode),
    });
  } catch {
    try {
      // Fallback 1: relax all processing flags, keep preferred device if given
      stream = await tryGetUserMedia({
        audio: candidateDeviceId ? { deviceId: { ideal: candidateDeviceId } } : true,
      });
    } catch {
      // Fallback 2: bare minimum request that every browser accepts
      stream = await tryGetUserMedia({ audio: true });
    }
  }

  // After permission is granted, device labels become readable. If 'auto' accidentally
  // opened a Bluetooth HFP mic when a built-in phone/laptop mic is available, seamlessly
  // try switching input to the built-in mic so EarPods stay in stereo playback mode!
  let postInputs = await listAudioInputs();
  const initialTrack = stream.getAudioTracks()[0];
  let activeLabel = initialTrack?.label || 'Microphone';
  let usedBluetoothMic = isBluetoothMicLabel(activeLabel);

  if (preferred === 'auto' && usedBluetoothMic && postInputs.length > 1) {
    const nonBt =
      postInputs.find((d) => !d.isBluetooth && isBuiltInMicLabel(d.label)) ||
      postInputs.find((d) => !d.isBluetooth && d.deviceId !== 'default' && d.deviceId !== 'communications');
    if (nonBt) {
      try {
        const altStream = await tryGetUserMedia({
          audio: buildAudioConstraints(nonBt.deviceId, rawMode),
        });
        // Switch succeeded: release the HFP Bluetooth mic so EarPods return to stereo A2DP.
        stream.getTracks().forEach((t) => t.stop());
        stream = altStream;
        activeLabel = altStream.getAudioTracks()[0]?.label || nonBt.label;
        usedBluetoothMic = isBluetoothMicLabel(activeLabel);
        switchedAwayFromBluetooth = !usedBluetoothMic;
      } catch {
        // Keep the working Bluetooth stream rather than failing to record.
      }
    }
  }

  return {
    stream,
    activeLabel,
    usedBluetoothMic,
    switchedAwayFromBluetooth,
    inputs: postInputs,
  };
}

export function createSafeMediaRecorder(
  stream: MediaStream,
  onChunk: (blob: Blob) => void
): MediaRecorder | null {
  if (typeof MediaRecorder === 'undefined') return null;
  const mimeType = pickSupportedRecorderMimeType();
  const attempts: MediaRecorderOptions[] = mimeType
    ? [
        { mimeType, audioBitsPerSecond: 192000 },
        { mimeType, audioBitsPerSecond: 128000 },
        { mimeType },
        {},
      ]
    : [{ audioBitsPerSecond: 192000 }, { audioBitsPerSecond: 128000 }, {}];

  for (const options of attempts) {
    try {
      const rec =
        Object.keys(options).length > 0
          ? new MediaRecorder(stream, options)
          : new MediaRecorder(stream);
      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          onChunk(ev.data);
        }
      };
      rec.start(250);
      return rec;
    } catch {
      // Try next supported option fallback
    }
  }
  return null;
}

export async function stopMediaRecorderSafely(mr: MediaRecorder | null): Promise<void> {
  if (!mr || mr.state === 'inactive') return;
  await new Promise<void>((resolve) => {
    const prevOnStop = mr.onstop;
    const timer = window.setTimeout(resolve, 900);
    mr.onstop = (ev) => {
      window.clearTimeout(timer);
      if (prevOnStop) prevOnStop.call(mr, ev);
      resolve();
    };
    try {
      // Flush any trailing audio buffer before stopping on Chrome/Android.
      if (typeof mr.requestData === 'function') {
        try {
          mr.requestData();
        } catch {
          // ignore
        }
      }
      mr.stop();
    } catch {
      window.clearTimeout(timer);
      resolve();
    }
  });
}

export function pcmChunksHaveSignal(chunks: Float32Array[], minPeak = 0.0005): boolean {
  let maxAbs = 0;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i += 4) {
      const v = Math.abs(chunk[i]);
      if (v > maxAbs) {
        maxAbs = v;
        if (maxAbs >= minPeak) return true;
      }
    }
  }
  return false;
}

export function mergePcmChunksToBuffer(
  ctx: BaseAudioContext,
  chunks: Float32Array[]
): AudioBuffer | null {
  const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
  if (totalLen < 512) return null;
  const buf = ctx.createBuffer(1, totalLen, ctx.sampleRate);
  const out = buf.getChannelData(0);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return buf;
}

export async function decodeMediaBlobsToBuffer(
  ctx: BaseAudioContext,
  blobs: Blob[]
): Promise<AudioBuffer | null> {
  if (!blobs || blobs.length === 0) return null;
  try {
    const mimeType = blobs.find((b) => b.type)?.type || 'audio/webm';
    const combined = new Blob(blobs, { type: mimeType });
    if (combined.size < 128) return null;
    const ab = await combined.arrayBuffer();
    if (ab.byteLength < 128) return null;
    return await ctx.decodeAudioData(ab.slice(0));
  } catch {
    return null;
  }
}

export function bufferHasSignal(buf: AudioBuffer | null | undefined, minPeak = 0.0005): boolean {
  if (!buf || buf.length < 256) return false;
  const ch = buf.getChannelData(0);
  let maxAbs = 0;
  for (let i = 0; i < ch.length; i += 8) {
    const v = Math.abs(ch[i]);
    if (v > maxAbs) {
      maxAbs = v;
      if (maxAbs >= minPeak) return true;
    }
  }
  return false;
}

/**
 * Gently normalize quiet microphone captures without blasting silent/hiss noise floors into radio static.
 * Uses an RMS + peak gate and caps boost conservatively at maxGain = 2.5 (+8 dB).
 */
export function normalizeRecordedVocalBuffer(
  ctx: BaseAudioContext,
  buf: AudioBuffer,
  targetPeak = 0.78,
  maxGain = 2.5
): AudioBuffer {
  if (!buf || buf.length < 256) return buf;
  const numCh = buf.numberOfChannels;
  let peak = 0;
  let sumSq = 0;
  let count = 0;
  for (let ch = 0; ch < numCh; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < data.length; i++) {
      const s = data[i];
      if (!Number.isFinite(s)) continue;
      const v = Math.abs(s);
      if (v > peak) peak = v;
      if ((i & 3) === 0) {
        sumSq += s * s;
        count++;
      }
    }
  }
  const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
  // Never boost faint hiss / room noise / silence into loud static
  if (!Number.isFinite(peak) || peak < 0.015 || rms < 0.0025) return buf;
  if (peak >= 0.68 && peak <= 0.96) return buf;

  const gain = peak > 0.96 ? 0.94 / peak : Math.min(maxGain, targetPeak / peak);
  if (Math.abs(gain - 1) < 0.05) return buf;

  const out = ctx.createBuffer(numCh, buf.length, buf.sampleRate);
  for (let ch = 0; ch < numCh; ch++) {
    const src = buf.getChannelData(ch);
    const dst = out.getChannelData(ch);
    for (let i = 0; i < src.length; i++) {
      const raw = Number.isFinite(src[i]) ? src[i] : 0;
      const s = raw * gain;
      dst[i] = Math.max(-0.96, Math.min(0.96, s));
    }
  }
  return out;
}

/**
 * Resolve the cleanest, crackle-free AudioBuffer from the recording session.
 * ALWAYS prefers clean hardware MediaRecorder output (rawMicBlobs) over main-thread
 * ScriptProcessorNode PCM chunks so recordings never suffer buffer-underrun static.
 */
export async function resolveBestRecordedBuffer(params: {
  ctx: BaseAudioContext;
  rawMicBlobs: Blob[];
  pcmChunks: Float32Array[];
  fxBlobs: Blob[];
  preferPostFx?: boolean;
}): Promise<{ buffer: AudioBuffer | null; usedRawFallback: boolean }> {
  const { ctx, rawMicBlobs, pcmChunks, fxBlobs, preferPostFx = false } = params;

  const decodeRaw = async () => decodeMediaBlobsToBuffer(ctx, rawMicBlobs);
  const decodeFx = async () => decodeMediaBlobsToBuffer(ctx, fxBlobs);

  if (preferPostFx) {
    const fxBuf = await decodeFx();
    if (fxBuf && bufferHasSignal(fxBuf, 0.002)) {
      return { buffer: normalizeRecordedVocalBuffer(ctx, fxBuf), usedRawFallback: false };
    }
    const rawBuf = await decodeRaw();
    if (rawBuf && bufferHasSignal(rawBuf, 0.002)) {
      return { buffer: normalizeRecordedVocalBuffer(ctx, rawBuf), usedRawFallback: true };
    }
  } else {
    // Primary: crystal-clear hardware MediaRecorder directly from microphone
    const rawBuf = await decodeRaw();
    if (rawBuf && bufferHasSignal(rawBuf, 0.002)) {
      return { buffer: normalizeRecordedVocalBuffer(ctx, rawBuf), usedRawFallback: true };
    }
    const fxBuf = await decodeFx();
    if (fxBuf && bufferHasSignal(fxBuf, 0.002)) {
      return { buffer: normalizeRecordedVocalBuffer(ctx, fxBuf), usedRawFallback: false };
    }
  }

  // Fallback: PCM buffer only if both MediaRecorders yielded nothing
  const pcmBuf = pcmChunksHaveSignal(pcmChunks) ? mergePcmChunksToBuffer(ctx, pcmChunks) : null;
  if (pcmBuf && bufferHasSignal(pcmBuf, 0.002)) {
    return { buffer: normalizeRecordedVocalBuffer(ctx, pcmBuf), usedRawFallback: false };
  }

  // Last resort: return whatever captured buffer exists even if quiet
  const rawLast = await decodeRaw();
  if (rawLast && rawLast.length >= 256) return { buffer: rawLast, usedRawFallback: true };
  const fxLast = await decodeFx();
  if (fxLast && fxLast.length >= 256) return { buffer: fxLast, usedRawFallback: false };
  if (pcmBuf && pcmBuf.length >= 512) return { buffer: pcmBuf, usedRawFallback: false };
  return { buffer: null, usedRawFallback: false };
}
