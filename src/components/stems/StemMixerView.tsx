import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  FileAudio,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Sparkles,
  Square,
  Upload,
} from 'lucide-react';
import { audioHub } from '../../audio/audioContext';
import { computeWaveformPeaks, transposeKey } from '../../audio/musicTheory';
import {
  analyzeChordsAndKey,
  buildFourStemGraph,
  createDemoSongBuffer,
  detectBpmFromBuffer,
  ensureStemPitchWorklet,
  FourStemGraph,
} from '../../audio/stemAnalyzer';
import { encodeAudioBufferToWav, triggerBlobDownload } from '../../audio/wavExporter';
import { getAudioBlobFromDB, saveAudioBlobToDB } from '../../storage/projectDB';
import { StudioProject } from '../../types/studio';
import { ProUnlockedBadge } from '../ProUnlockedBadge';

interface StemMixerViewProps {
  project: StudioProject;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject) => void;
  onSendBufferToDj: (buffer: AudioBuffer, name: string, bpm: number) => void;
}

type StemId = 'vocals' | 'drums' | 'bass' | 'other';

const STEM_META: { id: StemId; label: string; color: string; desc: string }[] = [
  { id: 'vocals', label: 'Vocals', color: '#00E5FF', desc: 'Center-channel vocal isolation' },
  { id: 'drums', label: 'Drums', color: '#E12B38', desc: 'Kick punch & hi-hat transients' },
  { id: 'bass', label: 'Bass', color: '#F59E0B', desc: 'Sub & bassline (< 210 Hz)' },
  { id: 'other', label: 'Other / Instr', color: '#10B981', desc: 'Stereo keys, guitars & pads' },
];

function parseLyricsLines(raw: string): { timeSec: number | null; text: string }[] {
  return raw.split('\n').map((line) => {
    const match = line.match(/^\[(\d{1,2}):(\d{2})(?:\.\d+)?\]\s*(.*)$/);
    if (match) {
      const mins = Number(match[1]);
      const secs = Number(match[2]);
      return { timeSec: mins * 60 + secs, text: match[3] || line };
    }
    return { timeSec: null, text: line };
  });
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export const StemMixerView: React.FC<StemMixerViewProps> = ({
  project,
  onUpdateProject,
  onSendBufferToDj,
}) => {
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [peaks, setPeaks] = useState<number[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentSec, setCurrentSec] = useState(0);

  // 4-Stem controls
  const [stemVol, setStemVol] = useState<Record<StemId, number>>({
    vocals: 1,
    drums: 1,
    bass: 1,
    other: 1,
  });
  const [stemMute, setStemMute] = useState<Record<StemId, boolean>>({
    vocals: false,
    drums: false,
    bass: false,
    other: false,
  });
  const [stemSolo, setStemSolo] = useState<Record<StemId, boolean>>({
    vocals: false,
    drums: false,
    bass: false,
    other: false,
  });
  const [stemMeters, setStemMeters] = useState<Record<StemId, number>>({
    vocals: 0,
    drums: 0,
    bass: 0,
    other: 0,
  });

  // Pitch (-12..+12) & Speed (0.5x..1.5x)
  const [pitchSemitones, setPitchSemitones] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState(1.0);

  // A/B Section Looping
  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);
  const [abLoopEnabled, setAbLoopEnabled] = useState(false);

  // Lyrics Mode (View synced vs Edit)
  const [editingLyrics, setEditingLyrics] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const stemGraphRef = useRef<FourStemGraph | null>(null);
  const sourceNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const currentSecRef = useRef(0);
  const isPlayingRef = useRef(false);
  const speedRef = useRef(1.0);
  const loopARef = useRef<number | null>(null);
  const loopBRef = useRef<number | null>(null);
  const abLoopRef = useRef(false);
  const rafRef = useRef<number | null>(null);
  const lastFrameMsRef = useRef(0);

  speedRef.current = playbackSpeed;
  loopARef.current = loopA;
  loopBRef.current = loopB;
  abLoopRef.current = abLoopEnabled;

  // Load saved stem audio from IndexedDB or synthesize demo track on first open
  useEffect(() => {
    let cancelled = false;
    const initBuffer = async () => {
      setIsLoading(true);
      try {
        const ctx = audioHub.getContext();
        let loaded: AudioBuffer | null = null;
        if (project.stemData.audioBlobId) {
          const rec = await getAudioBlobFromDB(project.stemData.audioBlobId);
          if (rec) {
            const ab = await rec.blob.arrayBuffer();
            loaded = await ctx.decodeAudioData(ab);
          }
        }
        if (!loaded) {
          loaded = await createDemoSongBuffer(ctx.sampleRate);
        }
        if (!cancelled) {
          setAudioBuffer(loaded);
          setPeaks(computeWaveformPeaks(loaded, 180));
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };
    void initBuffer();
    return () => {
      cancelled = true;
    };
  }, [project.stemData.audioBlobId]);

  const stopSource = useCallback(() => {
    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.stop();
        sourceNodeRef.current.disconnect();
      } catch {
        // ignore
      }
      sourceNodeRef.current = null;
    }
  }, []);

  const ensureGraph = useCallback(async () => {
    const ctx = audioHub.getContext();
    if (!stemGraphRef.current) {
      await ensureStemPitchWorklet(ctx);
      let pitchNode: AudioWorkletNode | null = null;
      try {
        pitchNode = new AudioWorkletNode(ctx, 'granular-pitch-processor', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [2],
          channelCount: 2,
          channelCountMode: 'explicit',
        });
      } catch {
        pitchNode = null;
      }
      const graph = buildFourStemGraph(ctx, pitchNode);
      graph.output.connect(audioHub.getMasterInput());
      stemGraphRef.current = graph;
    }
    return stemGraphRef.current;
  }, []);

  // Push live stem gains whenever faders / M / S change
  useEffect(() => {
    const graph = stemGraphRef.current;
    if (!graph) return;
    const hasSolo = Object.values(stemSolo).some(Boolean);
    graph.setStemLevels({
      vocals: (hasSolo ? stemSolo.vocals : !stemMute.vocals) ? stemVol.vocals : 0,
      drums: (hasSolo ? stemSolo.drums : !stemMute.drums) ? stemVol.drums : 0,
      bass: (hasSolo ? stemSolo.bass : !stemMute.bass) ? stemVol.bass : 0,
      other: (hasSolo ? stemSolo.other : !stemMute.other) ? stemVol.other : 0,
    });
  }, [stemVol, stemMute, stemSolo]);

  // Push live pitch semitones
  useEffect(() => {
    stemGraphRef.current?.setPitchSemitones(pitchSemitones);
  }, [pitchSemitones]);

  // Push live playback speed
  useEffect(() => {
    if (sourceNodeRef.current) {
      const ctx = audioHub.getContext();
      sourceNodeRef.current.playbackRate.setTargetAtTime(playbackSpeed, ctx.currentTime, 0.02);
    }
  }, [playbackSpeed]);

  const startFromOffset = useCallback(
    async (offsetSec: number) => {
      if (!audioBuffer) return;
      stopSource();
      const ctx = audioHub.getContext();
      const graph = await ensureGraph();

      const hasSolo = Object.values(stemSolo).some(Boolean);
      graph.setStemLevels({
        vocals: (hasSolo ? stemSolo.vocals : !stemMute.vocals) ? stemVol.vocals : 0,
        drums: (hasSolo ? stemSolo.drums : !stemMute.drums) ? stemVol.drums : 0,
        bass: (hasSolo ? stemSolo.bass : !stemMute.bass) ? stemVol.bass : 0,
        other: (hasSolo ? stemSolo.other : !stemMute.other) ? stemVol.other : 0,
      });
      graph.setPitchSemitones(pitchSemitones);

      const src = ctx.createBufferSource();
      src.buffer = audioBuffer;
      src.playbackRate.value = speedRef.current;
      src.connect(graph.input);

      const clamped = Math.max(0, Math.min(audioBuffer.duration - 0.05, offsetSec));
      src.start(ctx.currentTime + 0.005, clamped);
      sourceNodeRef.current = src;
      currentSecRef.current = clamped;
      setCurrentSec(clamped);
    },
    [audioBuffer, ensureGraph, pitchSemitones, stemMute, stemSolo, stemVol, stopSource]
  );

  // Playback & Meter RAF loop
  useEffect(() => {
    if (!isPlaying) return;
    lastFrameMsRef.current = performance.now();

    const tick = (nowMs: number) => {
      if (!isPlayingRef.current || !audioBuffer) return;
      const dt = Math.min(0.1, (nowMs - lastFrameMsRef.current) / 1000);
      lastFrameMsRef.current = nowMs;

      let next = currentSecRef.current + dt * speedRef.current;

      if (
        abLoopRef.current &&
        loopARef.current !== null &&
        loopBRef.current !== null &&
        loopBRef.current > loopARef.current + 0.2 &&
        next >= loopBRef.current
      ) {
        next = loopARef.current;
        void startFromOffset(next);
      } else if (next >= audioBuffer.duration) {
        next = 0;
        isPlayingRef.current = false;
        setIsPlaying(false);
        stopSource();
        setCurrentSec(0);
        currentSecRef.current = 0;
        return;
      }

      currentSecRef.current = next;
      setCurrentSec(next);

      // Update 4-stem meters
      const graph = stemGraphRef.current;
      if (graph) {
        const readPeak = (an: AnalyserNode) => {
          const arr = new Float32Array(an.fftSize);
          an.getFloatTimeDomainData(arr);
          let pk = 0;
          for (let i = 0; i < arr.length; i += 2) {
            const v = Math.abs(arr[i]);
            if (v > pk) pk = v;
          }
          return Math.min(1, pk * 2.2);
        };
        setStemMeters({
          vocals: readPeak(graph.analysers.vocals),
          drums: readPeak(graph.analysers.drums),
          bass: readPeak(graph.analysers.bass),
          other: readPeak(graph.analysers.other),
        });
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [isPlaying, audioBuffer, startFromOffset, stopSource]);

  useEffect(() => {
    return () => {
      stopSource();
      stemGraphRef.current?.dispose();
      stemGraphRef.current = null;
    };
  }, [stopSource]);

  const handlePlayPause = async () => {
    if (!audioBuffer) return;
    const ctx = audioHub.getContext();
    if (ctx.state !== 'running') {
      await audioHub.resumeContext();
    }
    if (isPlaying) {
      isPlayingRef.current = false;
      setIsPlaying(false);
      stopSource();
    } else {
      isPlayingRef.current = true;
      setIsPlaying(true);
      await startFromOffset(currentSecRef.current);
    }
  };

  const handleStop = () => {
    isPlayingRef.current = false;
    setIsPlaying(false);
    stopSource();
    currentSecRef.current = 0;
    setCurrentSec(0);
    setStemMeters({ vocals: 0, drums: 0, bass: 0, other: 0 });
  };

  const handleSeek = async (sec: number) => {
    if (!audioBuffer) return;
    const clamped = Math.max(0, Math.min(audioBuffer.duration, sec));
    currentSecRef.current = clamped;
    setCurrentSec(clamped);
    if (isPlayingRef.current) {
      await startFromOffset(clamped);
    }
  };

  const handleUploadTrack = async (file: File) => {
    setIsLoading(true);
    handleStop();
    try {
      const ctx = audioHub.getContext();
      const ab = await file.arrayBuffer();
      const decoded = await ctx.decodeAudioData(ab);
      const blobId = `stem_${Date.now().toString(36)}`;
      await saveAudioBlobToDB(blobId, file, file.name);

      const bpm = detectBpmFromBuffer(decoded);
      const { key, scale, chords } = analyzeChordsAndKey(decoded, bpm);

      setAudioBuffer(decoded);
      setPeaks(computeWaveformPeaks(decoded, 180));
      setLoopA(null);
      setLoopB(null);
      setAbLoopEnabled(false);

      onUpdateProject((prev) => ({
        ...prev,
        stemData: {
          ...prev.stemData,
          trackName: file.name.replace(/\.[^.]+$/, ''),
          audioBlobId: blobId,
          detectedBpm: bpm,
          detectedKey: key,
          detectedScale: scale,
          chords,
        },
      }));
    } finally {
      setIsLoading(false);
    }
  };

  const handleLoadDemo = async () => {
    setIsLoading(true);
    handleStop();
    try {
      const ctx = audioHub.getContext();
      const demo = await createDemoSongBuffer(ctx.sampleRate);
      const bpm = detectBpmFromBuffer(demo);
      const { key, scale, chords } = analyzeChordsAndKey(demo, bpm);
      setAudioBuffer(demo);
      setPeaks(computeWaveformPeaks(demo, 180));
      onUpdateProject((prev) => ({
        ...prev,
        stemData: {
          ...prev.stemData,
          trackName: 'InfinityStudio Demo — Midnight Groove',
          audioBlobId: undefined,
          detectedBpm: bpm,
          detectedKey: key,
          detectedScale: scale,
          chords,
        },
      }));
    } finally {
      setIsLoading(false);
    }
  };

  const applyPracticeMode = (mode: 'all' | 'karaoke' | 'acapella' | 'drums' | 'bass-boost') => {
    setStemSolo({ vocals: false, drums: false, bass: false, other: false });
    if (mode === 'all') {
      setStemMute({ vocals: false, drums: false, bass: false, other: false });
      setStemVol({ vocals: 1, drums: 1, bass: 1, other: 1 });
    } else if (mode === 'karaoke') {
      setStemMute({ vocals: true, drums: false, bass: false, other: false });
      setStemVol({ vocals: 1, drums: 1, bass: 1, other: 1 });
    } else if (mode === 'acapella') {
      setStemSolo({ vocals: true, drums: false, bass: false, other: false });
      setStemVol({ vocals: 1.15, drums: 1, bass: 1, other: 1 });
    } else if (mode === 'drums') {
      setStemSolo({ vocals: false, drums: true, bass: false, other: false });
      setStemVol({ vocals: 1, drums: 1.2, bass: 1, other: 1 });
    } else if (mode === 'bass-boost') {
      setStemMute({ vocals: false, drums: false, bass: false, other: false });
      setStemVol({ vocals: 0.9, drums: 1.0, bass: 1.45, other: 0.85 });
    }
  };

  const handleExportCurrentStemMix = () => {
    if (!audioBuffer) return;
    const wav = encodeAudioBufferToWav(audioBuffer);
    const safe = project.stemData.trackName.replace(/[^a-z0-9-_]+/gi, '_');
    triggerBlobDownload(wav, `${safe}.wav`);
  };

  const shiftedKey = transposeKey(project.stemData.detectedKey, pitchSemitones);
  const effectiveBpm = Math.round(project.stemData.detectedBpm * playbackSpeed);
  const parsedLyrics = useMemo(
    () => parseLyricsLines(project.stemData.lyrics),
    [project.stemData.lyrics]
  );

  const activeChordIdx = project.stemData.chords.findIndex(
    (c) => currentSec >= c.timeSec && currentSec < c.timeSec + c.durationSec
  );

  // Active lyric line index
  const activeLyricIdx = useMemo(() => {
    let idx = -1;
    parsedLyrics.forEach((line, i) => {
      if (line.timeSec !== null && currentSec >= line.timeSec) {
        idx = i;
      }
    });
    if (idx === -1 && audioBuffer && parsedLyrics.length > 0 && currentSec > 0) {
      idx = Math.min(
        parsedLyrics.length - 1,
        Math.floor((currentSec / Math.max(1, audioBuffer.duration)) * parsedLyrics.length)
      );
    }
    return idx;
  }, [parsedLyrics, currentSec, audioBuffer]);

  const duration = audioBuffer?.duration || 1;

  return (
    <div className="p-3 sm:p-4 lg:p-6 max-w-[1440px] mx-auto w-full max-w-full overflow-x-hidden space-y-4 sm:space-y-5">
      {/* Top Track Loader & Analysis Bar */}
      <div className="studio-panel rounded-lg p-3.5 sm:p-4 flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-3 sm:gap-4 min-w-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-10 w-10 rounded bg-[#0B0D11] border border-white/10 flex items-center justify-center shrink-0">
            <FileAudio className="w-5 h-5 text-[#00E5FF]" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="font-display text-sm sm:text-base font-bold text-white truncate max-w-full">
                {project.stemData.trackName}
              </h1>
              <ProUnlockedBadge label="AI 4-STEM PRO UNLOCKED" />
            </div>
            <div className="text-xs text-slate-400 font-mono-tabular flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
              <span>{effectiveBpm} BPM</span>
              <span>·</span>
              <span>
                Key: {shiftedKey} {project.stemData.detectedScale}
                {pitchSemitones !== 0 && ` (${pitchSemitones > 0 ? '+' : ''}${pitchSemitones} st)`}
              </span>
              <span>·</span>
              <span>{formatClock(duration)}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-3 py-2 rounded bg-[#00E5FF] hover:bg-[#33EBFF] text-[#0B0D11] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Upload Song (.mp3/.wav)</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleUploadTrack(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={handleLoadDemo}
            className="px-3 py-2 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#00E5FF]" />
            <span>Load Demo Track</span>
          </button>
          {audioBuffer && (
            <>
              <button
                type="button"
                onClick={() =>
                  onSendBufferToDj(
                    audioBuffer,
                    project.stemData.trackName,
                    project.stemData.detectedBpm
                  )
                }
                className="px-3 py-2 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-slate-200 cursor-pointer"
              >
                Send to DJ Deck
              </button>
              <button
                type="button"
                onClick={handleExportCurrentStemMix}
                className="px-3 py-2 rounded bg-[#E12B38]/15 hover:bg-[#E12B38]/25 border border-[#E12B38]/40 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download .WAV</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Waveform Scrubber + A/B Section Looping */}
      <div className="studio-panel rounded-lg p-3.5 sm:p-4 space-y-3 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePlayPause}
              disabled={!audioBuffer || isLoading}
              className="h-9 px-4 rounded bg-[#00E5FF] hover:bg-[#33EBFF] text-[#0B0D11] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current" />}
              <span>{isPlaying ? 'Pause' : 'Play'}</span>
            </button>
            <button
              type="button"
              onClick={handleStop}
              className="h-9 px-3 rounded bg-[#0B0D11] border border-white/10 text-slate-300 hover:text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>Stop</span>
            </button>
            <div className="font-mono-tabular text-xs text-slate-200 bg-[#0B0D11] border border-white/10 rounded px-3 py-2">
              {formatClock(currentSec)} / {formatClock(duration)}
            </div>
          </div>

          {/* A/B Section Loop Controls */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[11px] text-slate-400 mr-1">Practice Loop:</span>
            <button
              type="button"
              onClick={() => setLoopA(currentSec)}
              className={`px-2.5 py-1.5 rounded border text-xs font-mono-tabular cursor-pointer ${
                loopA !== null
                  ? 'bg-[#00E5FF]/15 border-[#00E5FF]/40 text-[#00E5FF]'
                  : 'bg-[#0B0D11] border-white/10 text-slate-300'
              }`}
            >
              Set A {loopA !== null ? `(${formatClock(loopA)})` : ''}
            </button>
            <button
              type="button"
              onClick={() => setLoopB(currentSec)}
              className={`px-2.5 py-1.5 rounded border text-xs font-mono-tabular cursor-pointer ${
                loopB !== null
                  ? 'bg-[#E12B38]/15 border-[#E12B38]/40 text-[#E12B38]'
                  : 'bg-[#0B0D11] border-white/10 text-slate-300'
              }`}
            >
              Set B {loopB !== null ? `(${formatClock(loopB)})` : ''}
            </button>
            <button
              type="button"
              disabled={loopA === null || loopB === null}
              onClick={() => setAbLoopEnabled((v) => !v)}
              className={`px-2.5 py-1.5 rounded border text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer ${
                abLoopEnabled
                  ? 'bg-[#00E5FF] border-[#00E5FF] text-[#0B0D11]'
                  : 'bg-[#0B0D11] border-white/10 text-slate-300'
              }`}
            >
              <Repeat className="w-3.5 h-3.5" />
              <span>A-B Loop</span>
            </button>
            {(loopA !== null || loopB !== null) && (
              <button
                type="button"
                onClick={() => {
                  setLoopA(null);
                  setLoopB(null);
                  setAbLoopEnabled(false);
                }}
                className="p-1.5 text-slate-400 hover:text-white cursor-pointer"
                title="Clear A/B Loop"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Clickable Waveform Display */}
        <div
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            void handleSeek(ratio * duration);
          }}
          className="relative h-20 rounded bg-[#0B0D11] border border-white/[0.08] px-2 flex items-center gap-[2px] cursor-pointer overflow-hidden select-none"
        >
          {/* A-B Shaded Region */}
          {loopA !== null && loopB !== null && loopB > loopA && (
            <div
              style={{
                left: `${(loopA / duration) * 100}%`,
                width: `${((loopB - loopA) / duration) * 100}%`,
              }}
              className="absolute top-0 bottom-0 bg-[#00E5FF]/15 border-x border-[#00E5FF]/60 pointer-events-none"
            />
          )}

          {peaks.map((pk, i) => {
            const pct = (i / Math.max(1, peaks.length)) * 100;
            const played = pct <= (currentSec / duration) * 100;
            return (
              <div
                key={i}
                style={{ height: `${Math.max(10, Math.round(pk * 88))}%` }}
                className={`flex-1 rounded-xs transition-colors ${
                  played ? 'bg-[#00E5FF]' : 'bg-slate-600/50'
                }`}
              />
            );
          })}

          {/* Playhead */}
          <div
            style={{ left: `${(currentSec / duration) * 100}%` }}
            className="absolute top-0 bottom-0 w-[2px] bg-[#E12B38] pointer-events-none"
          />
        </div>
      </div>

      {/* Main 12-Col Workspace: 4-Stem Mixer + Pitch/Speed + Chords & Lyrics */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5">
        {/* Left 7 Cols: 4-Channel Stem Mixer + Pitch/Speed Shifter */}
        <div className="lg:col-span-7 min-w-0 space-y-4 sm:space-y-5">
          {/* 4-Channel Stem Mixer */}
          <div className="studio-panel rounded-lg p-3.5 sm:p-4 space-y-4 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-display text-sm font-bold text-white">4-Channel AI Stem Mixer</h2>
                <ProUnlockedBadge label="UNLIMITED STEMS" />
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => applyPracticeMode('all')}
                  className="px-2 py-1 rounded bg-[#0B0D11] border border-white/10 hover:border-white/25 text-[11px] text-slate-200 cursor-pointer"
                >
                  All Stems
                </button>
                <button
                  type="button"
                  onClick={() => applyPracticeMode('karaoke')}
                  className="px-2 py-1 rounded bg-[#0B0D11] border border-[#00E5FF]/35 hover:bg-[#00E5FF]/15 text-[11px] text-[#00E5FF] cursor-pointer"
                >
                  Karaoke (No Vocals)
                </button>
                <button
                  type="button"
                  onClick={() => applyPracticeMode('acapella')}
                  className="px-2 py-1 rounded bg-[#0B0D11] border border-white/10 hover:border-white/25 text-[11px] text-slate-200 cursor-pointer"
                >
                  Acapella
                </button>
                <button
                  type="button"
                  onClick={() => applyPracticeMode('drums')}
                  className="px-2 py-1 rounded bg-[#0B0D11] border border-white/10 hover:border-white/25 text-[11px] text-slate-200 cursor-pointer"
                >
                  Drums Only
                </button>
                <button
                  type="button"
                  onClick={() => applyPracticeMode('bass-boost')}
                  className="px-2 py-1 rounded bg-[#0B0D11] border border-white/10 hover:border-white/25 text-[11px] text-slate-200 cursor-pointer"
                >
                  Bass Boost
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {STEM_META.map((stem) => {
                const muted = stemMute[stem.id];
                const solo = stemSolo[stem.id];
                const vol = stemVol[stem.id];
                const meter = stemMeters[stem.id];
                return (
                  <div
                    key={stem.id}
                    className="bg-[#0B0D11] border border-white/[0.08] rounded-md p-3.5 space-y-2.5 min-w-0"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-white flex items-center gap-2">
                          <span
                            className="w-2 h-2 rounded-xs"
                            style={{ backgroundColor: stem.color }}
                          />
                          <span>{stem.label}</span>
                        </div>
                        <div className="text-[11px] text-slate-400">{stem.desc}</div>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setStemMute((prev) => ({ ...prev, [stem.id]: !prev[stem.id] }))
                          }
                          className={`w-7 h-7 rounded text-xs font-bold cursor-pointer ${
                            muted
                              ? 'bg-amber-500 text-[#0B0D11]'
                              : 'bg-[#151820] border border-white/10 text-slate-300'
                          }`}
                        >
                          M
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setStemSolo((prev) => ({ ...prev, [stem.id]: !prev[stem.id] }))
                          }
                          className={`w-7 h-7 rounded text-xs font-bold cursor-pointer ${
                            solo
                              ? 'bg-[#00E5FF] text-[#0B0D11]'
                              : 'bg-[#151820] border border-white/10 text-slate-300'
                          }`}
                        >
                          S
                        </button>
                      </div>
                    </div>

                    {/* Volume Slider */}
                    <div className="flex items-center gap-2">
                      <input
                        type="range"
                        min={0}
                        max={1.5}
                        step={0.01}
                        value={vol}
                        onChange={(e) =>
                          setStemVol((prev) => ({ ...prev, [stem.id]: Number(e.target.value) }))
                        }
                        className="studio-slider flex-1"
                      />
                      <span className="font-mono-tabular text-xs text-slate-300 w-10 text-right">
                        {Math.round(vol * 100)}%
                      </span>
                    </div>

                    {/* Real-Time Stem Peak Meter */}
                    <div className="h-1.5 w-full bg-[#151820] rounded-xs overflow-hidden">
                      <div
                        className="h-full transition-all duration-75"
                        style={{
                          width: `${Math.min(100, Math.round(meter * 100))}%`,
                          backgroundColor: stem.color,
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Pitch / Key Shifter & Speed / Tempo Changer */}
          <div className="studio-panel rounded-lg p-3.5 sm:p-4 space-y-4 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-display text-sm font-bold text-white">
                  Real-Time Pitch &amp; Speed Shifter
                </h2>
                <ProUnlockedBadge />
              </div>
              <button
                type="button"
                onClick={() => {
                  setPitchSemitones(0);
                  setPlaybackSpeed(1.0);
                }}
                className="text-xs text-slate-400 hover:text-white cursor-pointer"
              >
                Reset Both
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Pitch Shifter */}
              <div className="bg-[#0B0D11] border border-white/[0.08] rounded-md p-3.5 space-y-2.5 min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="text-xs font-medium text-slate-300">Key / Pitch Shift</span>
                  <span className="font-mono-tabular text-xs font-bold text-[#00E5FF]">
                    {pitchSemitones > 0 ? `+${pitchSemitones}` : pitchSemitones} st · {shiftedKey}{' '}
                    {project.stemData.detectedScale}
                  </span>
                </div>
                <input
                  type="range"
                  min={-12}
                  max={12}
                  step={1}
                  value={pitchSemitones}
                  onChange={(e) => setPitchSemitones(Number(e.target.value))}
                  className="studio-slider w-full"
                />
                <div className="flex justify-between font-mono-tabular text-[10px] text-slate-500">
                  <span>-12 st</span>
                  <button
                    type="button"
                    onClick={() => setPitchSemitones(0)}
                    className="hover:text-white cursor-pointer"
                  >
                    Original Key
                  </button>
                  <span>+12 st</span>
                </div>
              </div>

              {/* Speed Shifter */}
              <div className="bg-[#0B0D11] border border-white/[0.08] rounded-md p-3.5 space-y-2.5 min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="text-xs font-medium text-slate-300">Practice Speed</span>
                  <span className="font-mono-tabular text-xs font-bold text-[#E12B38]">
                    {playbackSpeed.toFixed(2)}x · {effectiveBpm} BPM
                  </span>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={1.5}
                  step={0.05}
                  value={playbackSpeed}
                  onChange={(e) => setPlaybackSpeed(Number(e.target.value))}
                  className="studio-slider studio-slider-crimson w-full"
                />
                <div className="flex justify-between font-mono-tabular text-[10px] text-slate-500">
                  <span>0.50x</span>
                  <button
                    type="button"
                    onClick={() => setPlaybackSpeed(1.0)}
                    className="hover:text-white cursor-pointer"
                  >
                    1.00x Normal
                  </button>
                  <span>1.50x</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right 5 Cols: Chords Progression Timeline & Synced Lyrics Pad */}
        <div className="lg:col-span-5 min-w-0 space-y-4 sm:space-y-5">
          {/* Live Chord Progression Timeline */}
          <div className="studio-panel rounded-lg p-3.5 sm:p-4 space-y-3 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-sm font-bold text-white">
                Detected Chord Progression
              </h2>
              <span className="font-mono-tabular text-xs text-[#00E5FF]">
                {project.stemData.detectedBpm} BPM · {shiftedKey} {project.stemData.detectedScale}
              </span>
            </div>

            <div className="flex items-center gap-2 w-full max-w-full min-w-0 overflow-x-auto no-scrollbar pb-1">
              {project.stemData.chords.map((ch, idx) => {
                const isCurrent = idx === activeChordIdx;
                return (
                  <button
                    key={`${ch.timeSec}_${idx}`}
                    type="button"
                    onClick={() => void handleSeek(ch.timeSec)}
                    className={`min-w-[68px] p-2.5 rounded border text-center shrink-0 transition-colors cursor-pointer ${
                      isCurrent
                        ? 'bg-[#00E5FF]/20 border-[#00E5FF] text-white'
                        : 'bg-[#0B0D11] border-white/[0.08] text-slate-300 hover:border-white/25'
                    }`}
                  >
                    <div className="font-display text-base font-bold">{ch.chord}</div>
                    <div className="font-mono-tabular text-[10px] text-slate-400 mt-0.5">
                      {formatClock(ch.timeSec)}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Synced Lyrics Pad */}
          <div className="studio-panel rounded-lg p-3.5 sm:p-4 space-y-3 min-w-0">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-bold text-white">Synced Lyrics Pad</h2>
              <button
                type="button"
                onClick={() => setEditingLyrics((v) => !v)}
                className="px-2.5 py-1 rounded bg-[#0B0D11] border border-white/15 hover:border-[#00E5FF]/50 text-xs font-medium text-slate-200 cursor-pointer"
              >
                {editingLyrics ? 'Done Editing' : 'Edit Lyrics'}
              </button>
            </div>

            {editingLyrics ? (
              <div className="space-y-2">
                <p className="text-[11px] text-slate-400">
                  Prefix lines with <code className="text-[#00E5FF]">[mm:ss]</code> to click-to-seek, or paste plain lyrics to auto-scroll with playback.
                </p>
                <textarea
                  value={project.stemData.lyrics}
                  onChange={(e) =>
                    onUpdateProject((prev) => ({
                      ...prev,
                      stemData: { ...prev.stemData, lyrics: e.target.value },
                    }))
                  }
                  rows={10}
                  className="w-full rounded bg-[#0B0D11] border border-white/15 p-3 text-sm text-white font-mono-tabular focus:outline-none focus:border-[#00E5FF]"
                />
              </div>
            ) : (
              <div className="h-64 overflow-y-auto rounded bg-[#0B0D11] border border-white/[0.08] p-3 space-y-1.5">
                {parsedLyrics.map((line, i) => {
                  const isActive = i === activeLyricIdx;
                  return (
                    <button
                      key={i}
                      type="button"
                      onClick={() => {
                        if (line.timeSec !== null) void handleSeek(line.timeSec);
                      }}
                      className={`w-full text-left px-2.5 py-1.5 rounded text-sm transition-colors flex items-baseline gap-2.5 cursor-pointer ${
                        isActive
                          ? 'bg-[#00E5FF]/15 text-[#00E5FF] font-semibold'
                          : 'text-slate-300 hover:bg-white/5'
                      }`}
                    >
                      {line.timeSec !== null && (
                        <span className="font-mono-tabular text-[11px] text-slate-500 shrink-0">
                          {formatClock(line.timeSec)}
                        </span>
                      )}
                      <span>{line.text || '\u00A0'}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
