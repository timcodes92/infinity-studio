import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeftToLine,
  ArrowRightToLine,
  ChevronLeft,
  ChevronRight,
  Copy,
  Disc,
  Drum,
  FileAudio,
  Magnet,
  Mic,
  Piano,
  Plus,
  Scissors,
  Trash2,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import {
  AutoPitchWaveIcon,
  DrumPadsGridIcon,
  MultiTrackIcon,
  PianoKeysIcon,
  StudioTrackBadge,
} from '../BandLabIcons';
import { audioHub } from '../../audio/audioContext';
import { createTrack, makeId, TRACK_COLORS } from '../../audio/defaultProject';
import {
  extractDroppedTrackEntry,
  isSharedTrackDragEvent,
  setDraggingSharedTrack,
  useDraggingSharedTrack,
} from '../../audio/dragTrackStore';
import { globalAudio } from '../../audio/globalAudioManager';
import { computeWaveformPeaks, freqToMidi, midiToNoteName, MUSICAL_KEYS } from '../../audio/musicTheory';
import { DRUM_ROWS, triggerDrumHit, triggerSynthNote } from '../../audio/synthAndDrums';
import { buildVocalFxChain, ensureAutoPitchWorklet, VocalChainController } from '../../audio/vocalFx';
import { encodeAudioBufferToWav, renderProjectMixdown, triggerBlobDownload } from '../../audio/wavExporter';
import { sendStudioNotification } from '../../utils/studioNotifications';
import {
  AudioClip,
  SharedTrackEntry,
  StudioProject,
  StudioTrack,
  SynthNoteEvent,
  TrackType,
} from '../../types/studio';
import { TransportBar } from '../TransportBar';
import { OrganicWaveform } from '../OrganicWaveform';
import { DrumMachineRack } from './DrumMachineRack';
import { LiveFxPerformanceRack } from './LiveFxPerformanceRack';
import { VirtualSynthRack } from './VirtualSynthRack';
import { VocalFxRack } from './VocalFxRack';

interface StudioViewProps {
  project: StudioProject;
  saveStatus: 'saved' | 'saving';
  justSaved?: boolean;
  audioBufferMap: React.MutableRefObject<Map<string, AudioBuffer>>;
  audioHydrationTick?: number;
  sharedTracks: SharedTrackEntry[];
  isVisible?: boolean;
  onSaveChanges?: () => void;
  onResolveSharedBuffer: (entry: SharedTrackEntry) => Promise<AudioBuffer | null>;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject) => void;
  onRegisterAudioFile?: (file: File) => Promise<{ entry: SharedTrackEntry; buffer: AudioBuffer }>;
  onRegisterRecordedBuffer?: (blobId: string, name: string, buffer: AudioBuffer) => Promise<void>;
  onExplodeTrackToStems?: (entry: SharedTrackEntry) => Promise<void>;
}

type RackTab = 'drums' | 'synth' | 'vocal' | 'livefx';

const PIXELS_PER_SEC = 48;
const LOOKAHEAD_SEC = 0.085;

const ClipWaveformBars: React.FC<{ peaks: number[]; color: string }> = React.memo(({ peaks, color }) => (
  <div className="flex-1 min-h-0 px-1 py-1 relative flex items-center overflow-hidden pointer-events-none">
    <OrganicWaveform
      peaks={peaks}
      color={color}
      fillOpacity={0.86}
      strokeOpacity={0.98}
      strokeWidth={0.95}
      baselineColor={`${color}99`}
      targetPoints={140}
      className="w-full h-full"
    />
  </div>
));
ClipWaveformBars.displayName = 'ClipWaveformBars';

function formatClipStartTooltip(startSec: number, bpm: number): string {
  const safe = Math.max(0, startSec);
  const beatSec = 60 / Math.max(40, bpm);
  const totalBeats = Math.floor((safe + 0.002) / beatSec);
  const bar = Math.floor(totalBeats / 4) + 1;
  const beat = (totalBeats % 4) + 1;
  const mins = Math.floor(safe / 60);
  const remSec = (safe % 60).toFixed(1).padStart(4, '0');
  return `Start: Bar ${bar}.${beat} / ${mins}:${remSec}`;
}

function formatMmSsTenths(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const rem = (safe % 60).toFixed(1).padStart(4, '0');
  return `${String(mins).padStart(2, '0')}:${rem}s`;
}

export const StudioView: React.FC<StudioViewProps> = ({
  project,
  saveStatus,
  justSaved = false,
  audioBufferMap,
  audioHydrationTick = 0,
  sharedTracks,
  isVisible = true,
  onSaveChanges,
  onResolveSharedBuffer,
  onUpdateProject,
  onRegisterAudioFile,
  onRegisterRecordedBuffer,
  onExplodeTrackToStems,
}) => {
  const draggingLibraryTrack = useDraggingSharedTrack();
  const [dropLanePreview, setDropLanePreview] = useState<{
    trackId: string;
    startSec: number;
    trackName: string;
  } | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [activeStep, setActiveStep] = useState(0);
  const [selectedTrackId, setSelectedTrackId] = useState<string>(project.tracks[0]?.id || '');
  const [selectedClipRef, setSelectedClipRef] = useState<{ trackId: string; clipId: string } | null>(null);
  const [rackTab, setRackTab] = useState<RackTab>('drums');
  const [isExporting, setIsExporting] = useState(false);
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [splitPopoverOpen, setSplitPopoverOpen] = useState(false);
  const [splitInputSec, setSplitInputSec] = useState<string>('0');
  const [emptyTimelineNotice, setEmptyTimelineNotice] = useState(false);
  const [clipPositionTooltip, setClipPositionTooltip] = useState<{
    trackId: string;
    clipId: string;
    startSec: number;
    active: boolean;
  } | null>(null);

  // Mic & Vocal FX live state
  const [micActive, setMicActive] = useState(false);
  const [micMonitor, setMicMonitor] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [detectedPitchLabel, setDetectedPitchLabel] = useState('');
  const [micError, setMicError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const projectRef = useRef(project);
  projectRef.current = project;
  const snapToGridRef = useRef(snapToGrid);
  snapToGridRef.current = snapToGrid;
  const isVisibleRef = useRef(isVisible);
  isVisibleRef.current = isVisible;

  const playheadRef = useRef(0);
  const isPlayingRef = useRef(false);
  const isRecordingRef = useRef(false);
  const isScrubbingRef = useRef(false);
  const justDraggedClipUntilRef = useRef(0);
  const mobileLaneTapOriginRef = useRef<{ x: number; y: number } | null>(null);
  const clipTooltipTimerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const schedulerIntervalRef = useRef<number | null>(null);
  const audioAnchorCtxTimeRef = useRef<number>(0);
  const lastUiSyncMsRef = useRef<number>(0);
  const lastMiniSyncMsRef = useRef<number>(0);
  const lastUiStepRef = useRef<number>(-1);
  const desktopTimelineScrollRef = useRef<HTMLDivElement | null>(null);
  const desktopStickyHeaderRef = useRef<HTMLDivElement | null>(null);
  const desktopTimelineInnerRef = useRef<HTMLDivElement | null>(null);
  const mobileRulerInnerRef = useRef<HTMLDivElement | null>(null);
  const mobileRulerScrollRef = useRef<HTMLDivElement | null>(null);
  const mobileLaneScrollRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const isProgrammaticMobileScrollRef = useRef(false);
  const manualTimelineScrollUntilRef = useRef(0);
  const desktopPlayheadRef = useRef<HTMLDivElement | null>(null);
  const desktopRulerPlayheadRef = useRef<HTMLDivElement | null>(null);
  const mobileRulerPlayheadRef = useRef<HTMLDivElement | null>(null);
  const mobileLanePlayheadRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const splitPopoverRef = useRef<HTMLDivElement | null>(null);

  // Scheduled playback sources
  const activeNodesRef = useRef<{
    sources: AudioBufferSourceNode[];
    trackGains: Map<string, { gain: GainNode; pan: StereoPannerNode }>;
  }>({
    sources: [],
    trackGains: new Map(),
  });
  const nextStepToScheduleRef = useRef<number>(0);
  const scheduledSynthNotesRef = useRef<Set<string>>(new Set());

  // Mic capture refs
  const micStreamRef = useRef<MediaStream | null>(null);
  const micSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const micMonitorGainRef = useRef<GainNode | null>(null);
  const vocalChainRef = useRef<VocalChainController | null>(null);
  const autoPitchNodeRef = useRef<AudioWorkletNode | null>(null);
  const recorderProcRef = useRef<ScriptProcessorNode | null>(null);
  const recordedChunksRef = useRef<Float32Array[]>([]);
  const recordStartSecRef = useRef<number>(0);
  const recordedMidiNotesRef = useRef<SynthNoteEvent[]>([]);

  const applyPlayheadTransforms = useCallback((sec: number) => {
    const t = `translateX(${sec * PIXELS_PER_SEC}px)`;
    if (desktopPlayheadRef.current) desktopPlayheadRef.current.style.transform = t;
    if (desktopRulerPlayheadRef.current) desktopRulerPlayheadRef.current.style.transform = t;
    if (mobileRulerPlayheadRef.current) mobileRulerPlayheadRef.current.style.transform = t;
    mobileLanePlayheadRefs.current.forEach((el) => {
      el.style.transform = t;
    });
  }, []);

  const syncMobileTimelineScrollLeft = useCallback((sourceEl: HTMLDivElement) => {
    if (isProgrammaticMobileScrollRef.current) return;
    const x = sourceEl.scrollLeft;
    isProgrammaticMobileScrollRef.current = true;
    try {
      if (
        mobileRulerScrollRef.current &&
        mobileRulerScrollRef.current !== sourceEl &&
        Math.abs(mobileRulerScrollRef.current.scrollLeft - x) > 0.5
      ) {
        mobileRulerScrollRef.current.scrollLeft = x;
      }
      mobileLaneScrollRefs.current.forEach((el) => {
        if (el !== sourceEl && Math.abs(el.scrollLeft - x) > 0.5) {
          el.scrollLeft = x;
        }
      });
    } finally {
      isProgrammaticMobileScrollRef.current = false;
    }
  }, []);

  const followPlayheadInScrollView = useCallback((sec: number, force = false) => {
    if (!force && performance.now() < manualTimelineScrollUntilRef.current) {
      return;
    }
    const playheadPx = sec * PIXELS_PER_SEC;

    const desktopScroller = desktopTimelineScrollRef.current;
    if (desktopScroller && desktopScroller.clientWidth > 0) {
      const headerW = desktopStickyHeaderRef.current?.offsetWidth || 288;
      const laneViewportW = Math.max(120, desktopScroller.clientWidth - headerW);
      const maxScroll = Math.max(0, desktopScroller.scrollWidth - desktopScroller.clientWidth);
      const anchorX = laneViewportW * 0.35;
      const desired = Math.max(0, Math.min(maxScroll, playheadPx - anchorX));
      if (Math.abs(desktopScroller.scrollLeft - desired) > 0.5) {
        desktopScroller.scrollLeft = desired;
      }
    }

    const mobileRuler = mobileRulerScrollRef.current;
    if (mobileRuler && mobileRuler.clientWidth > 0) {
      const laneViewportW = mobileRuler.clientWidth;
      const maxScroll = Math.max(0, mobileRuler.scrollWidth - laneViewportW);
      const anchorX = laneViewportW * 0.32;
      const desired = Math.max(0, Math.min(maxScroll, playheadPx - anchorX));
      isProgrammaticMobileScrollRef.current = true;
      try {
        if (Math.abs(mobileRuler.scrollLeft - desired) > 0.5) {
          mobileRuler.scrollLeft = desired;
        }
        mobileLaneScrollRefs.current.forEach((el) => {
          if (Math.abs(el.scrollLeft - desired) > 0.5) {
            el.scrollLeft = desired;
          }
        });
      } finally {
        isProgrammaticMobileScrollRef.current = false;
      }
    }
  }, []);

  // Reset playhead and clip selection cleanly when switching or loading a saved project
  const loadedStudioProjectIdRef = useRef(project.id);
  useEffect(() => {
    if (loadedStudioProjectIdRef.current !== project.id) {
      loadedStudioProjectIdRef.current = project.id;
      isPlayingRef.current = false;
      setIsPlaying(false);
      manualTimelineScrollUntilRef.current = 0;
      playheadRef.current = 0;
      applyPlayheadTransforms(0);
      followPlayheadInScrollView(0, true);
      setPlayheadSec(0);
      setActiveStep(0);
      setSelectedClipRef(null);
      setSplitPopoverOpen(false);
    }
  }, [applyPlayheadTransforms, followPlayheadInScrollView, project.id]);

  // Keep selectedTrackId valid & clear empty-timeline notice once clips exist
  const hasAnyClips = project.tracks.some((t) => t.clips.length > 0);
  useEffect(() => {
    if (!project.tracks.some((t) => t.id === selectedTrackId)) {
      setSelectedTrackId(project.tracks[0]?.id || '');
    }
  }, [project.tracks, selectedTrackId]);

  useEffect(() => {
    if (hasAnyClips && emptyTimelineNotice) {
      setEmptyTimelineNotice(false);
    }
  }, [hasAnyClips, emptyTimelineNotice]);

  useEffect(() => {
    if (!emptyTimelineNotice) return;
    const t = window.setTimeout(() => setEmptyTimelineNotice(false), 5000);
    return () => window.clearTimeout(t);
  }, [emptyTimelineNotice]);

  const selectedTrack = project.tracks.find((t) => t.id === selectedTrackId) || project.tracks[0];

  // Auto-switch rack tab when user selects a track of different type
  const handleSelectTrack = (track: StudioTrack) => {
    setSelectedTrackId(track.id);
    if (track.type === 'drums') setRackTab('drums');
    else if (track.type === 'synth') setRackTab('synth');
    else if (track.type === 'mic') setRackTab('vocal');
  };

  // Sync Vocal FX & AutoPitch when vocal track settings change
  useEffect(() => {
    const vocalTrack =
      project.tracks.find((t) => t.armed && t.type === 'mic') ||
      (selectedTrack?.type === 'mic'
        ? selectedTrack
        : project.tracks.find((t) => t.type === 'mic'));
    if (vocalTrack && vocalChainRef.current) {
      vocalChainRef.current.updateFx(vocalTrack.vocalFx);
      vocalChainRef.current.updateAutoPitch(
        vocalTrack.autoPitch,
        project.musicalKey,
        project.musicalScale
      );
    }
  }, [selectedTrack, project.tracks, project.musicalKey, project.musicalScale]);

  // Live Mic monitor gain toggle
  useEffect(() => {
    if (micMonitorGainRef.current) {
      const ctx = audioHub.getContext();
      micMonitorGainRef.current.gain.setTargetAtTime(micMonitor ? 0.85 : 0, ctx.currentTime, 0.02);
    }
  }, [micMonitor]);

  // Live Mic input meter animation (paused automatically when tab is hidden)
  useEffect(() => {
    if (!micActive || !isVisible) {
      setMicLevel(0);
      return;
    }
    let id = 0;
    let lastDraw = 0;
    const tick = (nowMs: number) => {
      if (nowMs - lastDraw >= 40) {
        lastDraw = nowMs;
        if (micAnalyserRef.current) {
          const data = new Float32Array(micAnalyserRef.current.fftSize);
          micAnalyserRef.current.getFloatTimeDomainData(data);
          let peak = 0;
          for (let i = 0; i < data.length; i += 2) {
            const v = Math.abs(data[i]);
            if (v > peak) peak = v;
          }
          setMicLevel(Math.min(1, peak * 2.2));
        }
      }
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [micActive, isVisible]);

  const enableMic = useCallback(async (): Promise<boolean> => {
    setMicError(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setMicError('Microphone access is unavailable in this browser/context.');
      setMicActive(false);
      return false;
    }
    try {
      const ctx = await audioHub.resumeContext();
      await ensureAutoPitchWorklet(ctx);
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      micStreamRef.current = stream;

      const src = ctx.createMediaStreamSource(stream);
      micSourceRef.current = src;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      micAnalyserRef.current = analyser;

      let apNode: AudioWorkletNode | null = null;
      try {
        apNode = new AudioWorkletNode(ctx, 'autopitch-processor', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [2],
          channelCount: 2,
          channelCountMode: 'explicit',
        });
        apNode.port.onmessage = (e) => {
          if (e.data.targetHz) {
            setDetectedPitchLabel(midiToNoteName(freqToMidi(e.data.targetHz)));
          }
        };
        autoPitchNodeRef.current = apNode;
      } catch {
        apNode = null;
      }

      const vocalTrack =
        projectRef.current.tracks.find((t) => t.armed && t.type === 'mic') ||
        projectRef.current.tracks.find((t) => t.id === selectedTrackId && t.type === 'mic') ||
        projectRef.current.tracks.find((t) => t.type === 'mic');

      const chain = buildVocalFxChain(ctx, vocalTrack?.vocalFx || 'studio-clean', apNode);
      vocalChainRef.current = chain;
      if (vocalTrack) {
        chain.updateAutoPitch(
          vocalTrack.autoPitch,
          projectRef.current.musicalKey,
          projectRef.current.musicalScale
        );
      }

      const monGain = ctx.createGain();
      monGain.gain.value = micMonitor ? 0.85 : 0;
      micMonitorGainRef.current = monGain;

      // Capture PCM post-FX so AutoPitch & Vocal FX bake cleanly into takes
      const proc = ctx.createScriptProcessor(2048, 1, 1);
      proc.onaudioprocess = (ev) => {
        if (isRecordingRef.current) {
          const ch = ev.inputBuffer.getChannelData(0);
          recordedChunksRef.current.push(new Float32Array(ch));
        }
      };
      recorderProcRef.current = proc;

      src.connect(analyser);
      src.connect(chain.input);
      chain.output.connect(monGain);
      monGain.connect(audioHub.getMasterInput());

      // Connect chain output -> proc -> silent gain -> destination so ScriptProcessor ticks cleanly
      const silent = ctx.createGain();
      silent.gain.value = 0;
      chain.output.connect(proc);
      proc.connect(silent);
      silent.connect(ctx.destination);

      setMicActive(true);
      return true;
    } catch (err) {
      setMicError(err instanceof Error ? err.message : 'Microphone permission denied.');
      setMicActive(false);
      return false;
    }
  }, [micMonitor, selectedTrackId]);

  const disableMic = useCallback(() => {
    try {
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      micSourceRef.current?.disconnect();
      recorderProcRef.current?.disconnect();
      vocalChainRef.current?.dispose();
    } catch {
      // ignore
    }
    micStreamRef.current = null;
    micSourceRef.current = null;
    recorderProcRef.current = null;
    vocalChainRef.current = null;
    autoPitchNodeRef.current = null;
    setMicActive(false);
    setDetectedPitchLabel('');
  }, []);

  useEffect(() => {
    return () => {
      disableMic();
    };
  }, [disableMic]);

  // Live track volume / pan / mute / solo updates while playing
  useEffect(() => {
    const hasSolo = project.tracks.some((t) => t.solo);
    const ctx = audioHub.getContext();
    activeNodesRef.current.trackGains.forEach((nodes, trackId) => {
      const tr = project.tracks.find((t) => t.id === trackId);
      if (!tr) return;
      const audible = hasSolo ? tr.solo : !tr.muted;
      nodes.gain.gain.setTargetAtTime(audible ? tr.volume : 0, ctx.currentTime, 0.02);
      nodes.pan.pan.setTargetAtTime(tr.pan, ctx.currentTime, 0.02);
    });
  }, [project.tracks]);

  const stopScheduledAudio = useCallback(() => {
    const ctx = audioHub.getContext();
    const now = ctx.currentTime;
    const isRunning = ctx.state === 'running';
    const sourcesToStop = activeNodesRef.current.sources;
    const oldGains = Array.from(activeNodesRef.current.trackGains.values());

    if (isRunning && sourcesToStop.length > 0) {
      // 6ms linear anti-click micro-fade out before stopping sources
      oldGains.forEach(({ gain }) => {
        try {
          gain.gain.cancelScheduledValues(now);
          gain.gain.setValueAtTime(gain.gain.value, now);
          gain.gain.linearRampToValueAtTime(0, now + 0.006);
        } catch {
          // ignore
        }
      });
      sourcesToStop.forEach((s) => {
        try {
          s.onended = () => {
            try {
              s.disconnect();
            } catch {
              // ignore
            }
          };
          s.stop(now + 0.008);
        } catch {
          try {
            s.disconnect();
          } catch {
            // ignore
          }
        }
      });
    } else {
      sourcesToStop.forEach((s) => {
        try {
          s.stop();
          s.disconnect();
        } catch {
          // ignore
        }
      });
    }
    activeNodesRef.current.sources = [];
    activeNodesRef.current.trackGains.clear();
  }, []);

  const scheduleAudioClipsFrom = useCallback(
    (startOffsetSec: number) => {
      stopScheduledAudio();
      const ctx = audioHub.getContext();
      const masterIn = audioHub.getMasterInput();
      const proj = projectRef.current;
      const hasSolo = proj.tracks.some((t) => t.solo);
      const now = ctx.currentTime;

      proj.tracks.forEach((track) => {
        const tGain = ctx.createGain();
        const audible = hasSolo ? track.solo : !track.muted;
        const targetVol = audible ? track.volume : 0;
        // Brief 5ms fade-in prevents zero-crossing pops when jumping into the middle of an audio waveform
        tGain.gain.setValueAtTime(0, now);
        tGain.gain.linearRampToValueAtTime(targetVol, now + 0.005);
        const tPan = ctx.createStereoPanner();
        tPan.pan.value = track.pan;
        tGain.connect(tPan);
        tPan.connect(masterIn);
        activeNodesRef.current.trackGains.set(track.id, { gain: tGain, pan: tPan });

        track.clips.forEach((clip) => {
          if (!clip.audioBlobId) return;
          const buf = audioBufferMap.current.get(clip.audioBlobId);
          if (!buf || buf.duration <= 0.02) return;

          const clipEnd = clip.startSec + clip.durationSec;
          if (clipEnd <= startOffsetSec) return;

          const src = ctx.createBufferSource();
          src.buffer = buf;
          src.connect(tGain);
          globalAudio.registerSource('studio', src);

          const maxBufOffset = Math.max(0, buf.duration - 0.015);
          if (clip.startSec >= startOffsetSec) {
            const delay = clip.startSec - startOffsetSec;
            const playOffset = Math.max(0, Math.min(maxBufOffset, clip.offsetSec));
            const playDur = Math.max(0.01, Math.min(clip.durationSec, buf.duration - playOffset));
            src.start(now + delay + 0.004, playOffset, playDur);
          } else {
            const passed = startOffsetSec - clip.startSec;
            const playOffset = Math.max(0, Math.min(maxBufOffset, clip.offsetSec + passed));
            const remaining = Math.min(clip.durationSec - passed, buf.duration - playOffset);
            if (remaining > 0.015) {
              src.start(now + 0.004, playOffset, remaining);
            }
          }
          activeNodesRef.current.sources.push(src);
        });
      });
    },
    [audioBufferMap, stopScheduledAudio]
  );

  // Re-schedule cleanly if IndexedDB finishes hydrating audio while Studio playback is active
  useEffect(() => {
    if (audioHydrationTick > 0 && isPlayingRef.current) {
      scheduleAudioClipsFrom(playheadRef.current);
    }
  }, [audioHydrationTick, scheduleAudioClipsFrom]);

  const getLastClipEndSec = useCallback(() => {
    const proj = projectRef.current;
    let maxEnd = 0;
    for (const tr of proj.tracks) {
      for (const c of tr.clips) {
        let clipDur = c.durationSec;
        if (c.audioBlobId) {
          const buf = audioBufferMap.current.get(c.audioBlobId);
          if (buf && (!clipDur || clipDur <= 0)) {
            clipDur = buf.duration;
          }
        }
        const end = Math.max(0, c.startSec) + Math.max(0, clipDur);
        if (end > maxEnd) maxEnd = end;
      }
    }
    return maxEnd;
  }, [audioBufferMap]);

  const getTimelineMaxSec = useCallback(() => {
    const proj = projectRef.current;
    const bSec = (60 / proj.bpm) * 4;
    const maxClip = Math.max(16, getLastClipEndSec(), isRecordingRef.current ? playheadRef.current + 12 : 0);
    const bars = Math.max(16, Math.ceil((maxClip + 8) / bSec));
    return bars * bSec;
  }, [getLastClipEndSec]);

  const stopPlaybackTimers = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (schedulerIntervalRef.current !== null) {
      window.clearInterval(schedulerIntervalRef.current);
      schedulerIntervalRef.current = null;
    }
  }, []);

  const stopAtEndAndReset = useCallback(() => {
    isPlayingRef.current = false;
    setIsPlaying(false);
    stopPlaybackTimers();
    stopScheduledAudio();
    manualTimelineScrollUntilRef.current = 0;
    playheadRef.current = 0;
    applyPlayheadTransforms(0);
    followPlayheadInScrollView(0, true);
    setPlayheadSec(0);
    lastUiStepRef.current = 0;
    setActiveStep(0);
    scheduledSynthNotesRef.current.clear();
    globalAudio.clearOwner('studio');
  }, [applyPlayheadTransforms, followPlayheadInScrollView, stopPlaybackTimers, stopScheduledAudio]);

  // Zero-drift Web Audio lookahead scheduler + throttled 60fps GPU playhead
  const runAudioLookahead = useCallback(() => {
    if (!isPlayingRef.current || isScrubbingRef.current) return;
    const ctx = audioHub.getContext();
    const proj = projectRef.current;
    const masterIn = audioHub.getMasterInput();
    const hasSolo = proj.tracks.some((t) => t.solo);
    const barSec = (60 / proj.bpm) * 4;
    const stepSec = 60 / proj.bpm / 4;
    const loopStartSec = Math.max(0, (proj.loopStartBar - 1) * barSec);
    const loopEndSec = Math.max(loopStartSec + barSec, (proj.loopEndBar - 1) * barSec);
    const loopSpan = loopEndSec - loopStartSec;
    const canLoop = proj.loopEnabled && !isRecordingRef.current && loopSpan > 0.2;
    const lastClipEndSec = getLastClipEndSec();

    // Prevent running into empty space when there are no clips on the timeline
    if (!isRecordingRef.current && lastClipEndSec <= 0) {
      stopAtEndAndReset();
      setEmptyTimelineNotice(true);
      return;
    }

    let currentTimelineSec = Math.max(0, ctx.currentTime - audioAnchorCtxTimeRef.current);

    if (canLoop) {
      if (currentTimelineSec >= loopEndSec) {
        const overshot = currentTimelineSec - loopStartSec;
        const wraps = Math.floor(overshot / loopSpan);
        if (wraps >= 1) {
          const newTimelineSec =
            currentTimelineSec - loopEndSec > 0.35
              ? loopStartSec
              : loopStartSec + (overshot % loopSpan);
          audioAnchorCtxTimeRef.current = ctx.currentTime - newTimelineSec;
          currentTimelineSec = newTimelineSec;
          nextStepToScheduleRef.current = Math.ceil((currentTimelineSec + 0.015) / stepSec);
          scheduledSynthNotesRef.current.clear();
          scheduleAudioClipsFrom(currentTimelineSec);
          manualTimelineScrollUntilRef.current = 0;
          followPlayheadInScrollView(currentTimelineSec, true);
        }
      }
    } else if (!isRecordingRef.current && lastClipEndSec > 0 && currentTimelineSec >= lastClipEndSec) {
      stopAtEndAndReset();
      return;
    }

    const rawHorizonSec = currentTimelineSec + LOOKAHEAD_SEC;
    const horizonSec =
      !canLoop && !isRecordingRef.current && lastClipEndSec > 0
        ? Math.min(rawHorizonSec, lastClipEndSec - 0.001)
        : rawHorizonSec;

    while (nextStepToScheduleRef.current * stepSec <= horizonSec) {
      const globalStep = nextStepToScheduleRef.current;
      const stepTimelineSec = globalStep * stepSec;
      const stepAnchorCtx = audioAnchorCtxTimeRef.current;

      if (canLoop && stepTimelineSec >= loopEndSec) {
        // Schedule wrapped step inside the next loop cycle at exact hardware time
        const wrappedStepTimelineSec =
          loopStartSec + ((stepTimelineSec - loopStartSec) % loopSpan);
        const stepInBar = ((Math.floor(wrappedStepTimelineSec / stepSec + 0.001) % 16) + 16) % 16;
        const exactBaseCtxTime = stepAnchorCtx + stepTimelineSec;

        if (proj.metronomeEnabled && stepInBar % 4 === 0) {
          audioHub.playMetronomeClick(Math.max(ctx.currentTime + 0.002, exactBaseCtxTime), stepInBar === 0);
        }

        proj.tracks.forEach((track) => {
          if (track.type !== 'drums') return;
          const audible = hasSolo ? track.solo : !track.muted;
          if (!audible) return;
          const activeClip = track.clips.find(
            (c) =>
              c.drumPattern &&
              wrappedStepTimelineSec >= c.startSec &&
              wrappedStepTimelineSec < c.startSec + c.durationSec
          );
          const patternToUse = activeClip?.drumPattern || (track.clips.length === 0 ? track.drumPattern : null);
          if (!patternToUse) return;
          const kit = activeClip?.drumKit || track.drumKit;
          const swing = activeClip?.drumSwing ?? track.drumSwing;
          const rowVols = activeClip?.drumRowVolumes ?? track.drumRowVolumes;
          const rowMuted = activeClip?.drumRowMuted ?? track.drumRowMuted;
          const swingDelay = stepInBar % 2 === 1 ? swing * stepSec : 0;
          const gNode = activeNodesRef.current.trackGains.get(track.id)?.gain || masterIn;
          DRUM_ROWS.forEach((row) => {
            if (rowMuted?.[row.id]) return;
            if (patternToUse[row.id]?.[stepInBar]) {
              const vel = 0.88 * (rowVols?.[row.id] ?? 1);
              triggerDrumHit(
                ctx,
                gNode,
                row.id,
                kit,
                Math.max(ctx.currentTime + 0.002, exactBaseCtxTime + swingDelay),
                vel
              );
            }
          });
        });
      } else {
        const stepInBar = ((globalStep % 16) + 16) % 16;
        const exactBaseCtxTime = stepAnchorCtx + stepTimelineSec;

        if (exactBaseCtxTime >= ctx.currentTime - 0.025) {
          if (proj.metronomeEnabled && stepInBar % 4 === 0) {
            audioHub.playMetronomeClick(Math.max(ctx.currentTime + 0.002, exactBaseCtxTime), stepInBar === 0);
          }

          proj.tracks.forEach((track) => {
            if (track.type !== 'drums') return;
            const audible = hasSolo ? track.solo : !track.muted;
            if (!audible) return;

            const activeClip = track.clips.find(
              (c) =>
                c.drumPattern &&
                stepTimelineSec >= c.startSec &&
                stepTimelineSec < c.startSec + c.durationSec
            );
            const patternToUse = activeClip?.drumPattern || (track.clips.length === 0 ? track.drumPattern : null);
            if (!patternToUse) return;

            const kit = activeClip?.drumKit || track.drumKit;
            const swing = activeClip?.drumSwing ?? track.drumSwing;
            const rowVols = activeClip?.drumRowVolumes ?? track.drumRowVolumes;
            const rowMuted = activeClip?.drumRowMuted ?? track.drumRowMuted;
            const swingDelay = stepInBar % 2 === 1 ? swing * stepSec : 0;
            const gNode = activeNodesRef.current.trackGains.get(track.id)?.gain || masterIn;

            DRUM_ROWS.forEach((row) => {
              if (rowMuted?.[row.id]) return;
              if (patternToUse[row.id]?.[stepInBar]) {
                const vel = 0.88 * (rowVols?.[row.id] ?? 1);
                triggerDrumHit(
                  ctx,
                  gNode,
                  row.id,
                  kit,
                  Math.max(ctx.currentTime + 0.002, exactBaseCtxTime + swingDelay),
                  vel
                );
              }
            });
          });
        }
      }

      nextStepToScheduleRef.current += 1;
    }

    // Lookahead Synth MIDI clip scheduling locked to hardware audio clock
    const synthHorizonSec = canLoop ? Math.min(horizonSec, loopEndSec - 0.001) : horizonSec;
    proj.tracks.forEach((track) => {
      if (track.type !== 'synth') return;
      const audible = hasSolo ? track.solo : !track.muted;
      if (!audible) return;
      const gNode = activeNodesRef.current.trackGains.get(track.id)?.gain || masterIn;

      track.clips.forEach((clip) => {
        if (!clip.synthNotes) return;
        if (synthHorizonSec < clip.startSec || currentTimelineSec > clip.startSec + clip.durationSec) return;
        const preset = clip.synthPreset || track.synthPreset;
        clip.synthNotes.forEach((n) => {
          const absTime = clip.startSec + (n.startSec - clip.offsetSec);
          const key = `${clip.id}_${n.id}`;
          if (
            n.startSec >= clip.offsetSec &&
            n.startSec < clip.offsetSec + clip.durationSec &&
            absTime <= synthHorizonSec &&
            absTime >= Math.max(0, currentTimelineSec - 0.04) &&
            !scheduledSynthNotesRef.current.has(key)
          ) {
            scheduledSynthNotesRef.current.add(key);
            const exactCtxTime = Math.max(
              ctx.currentTime + 0.002,
              audioAnchorCtxTimeRef.current + absTime
            );
            triggerSynthNote(ctx, gNode, n.midi, preset, exactCtxTime, n.durationSec, n.velocity);
          }
        });
      });
    });

    playheadRef.current = currentTimelineSec;

    const nowMs = performance.now();
    if (nowMs - lastMiniSyncMsRef.current >= 140) {
      lastMiniSyncMsRef.current = nowMs;
      const activeDur = canLoop ? Math.max(lastClipEndSec, loopEndSec) : lastClipEndSec || getTimelineMaxSec();
      globalAudio.syncProgress('studio', currentTimelineSec, activeDur, true);
    }
  }, [followPlayheadInScrollView, getLastClipEndSec, getTimelineMaxSec, scheduleAudioClipsFrom, stopAtEndAndReset]);

  const startPlaybackLoop = useCallback(() => {
    stopPlaybackTimers();
    const ctx = audioHub.getContext();
    const stepSec = 60 / projectRef.current.bpm / 4;
    audioAnchorCtxTimeRef.current = ctx.currentTime - playheadRef.current;
    nextStepToScheduleRef.current = Math.ceil((playheadRef.current - 0.0005) / stepSec);
    scheduledSynthNotesRef.current.clear();
    lastUiSyncMsRef.current = 0;
    lastMiniSyncMsRef.current = 0;
    lastUiStepRef.current = -1;

    runAudioLookahead();
    schedulerIntervalRef.current = window.setInterval(runAudioLookahead, 25);

    if (isVisibleRef.current) {
      const tick = (nowMs: number) => {
        if (!isPlayingRef.current || !isVisibleRef.current) {
          rafRef.current = null;
          return;
        }
        runAudioLookahead();
        if (!isPlayingRef.current) {
          rafRef.current = null;
          return;
        }
        if (!isScrubbingRef.current) {
          const sec = playheadRef.current;
          applyPlayheadTransforms(sec);
          followPlayheadInScrollView(sec);

          const sSec = 60 / projectRef.current.bpm / 4;
          const stepInBar = ((Math.floor((sec + 0.004) / sSec) % 16) + 16) % 16;
          if (stepInBar !== lastUiStepRef.current) {
            lastUiStepRef.current = stepInBar;
            setActiveStep(stepInBar);
          }

          if (nowMs - lastUiSyncMsRef.current >= 55) {
            lastUiSyncMsRef.current = nowMs;
            setPlayheadSec(sec);
          }
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    }
  }, [applyPlayheadTransforms, followPlayheadInScrollView, runAudioLookahead, stopPlaybackTimers]);

  // Pause visual RAF loop when Studio tab is hidden, and resume smoothly when visible again
  useEffect(() => {
    if (!isVisible) {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      return;
    }

    const sec = playheadRef.current;
    applyPlayheadTransforms(sec);
    followPlayheadInScrollView(sec, true);
    setPlayheadSec(sec);
    const stepSec = 60 / projectRef.current.bpm / 4;
    const stepInBar = ((Math.floor((sec + 0.004) / stepSec) % 16) + 16) % 16;
    lastUiStepRef.current = stepInBar;
    setActiveStep(stepInBar);

    if (isPlayingRef.current && !rafRef.current) {
      const tick = (nowMs: number) => {
        if (!isPlayingRef.current || !isVisibleRef.current) {
          rafRef.current = null;
          return;
        }
        runAudioLookahead();
        if (!isPlayingRef.current) {
          rafRef.current = null;
          return;
        }
        if (!isScrubbingRef.current) {
          const cur = playheadRef.current;
          applyPlayheadTransforms(cur);
          followPlayheadInScrollView(cur);
          const sSec = 60 / projectRef.current.bpm / 4;
          const st = ((Math.floor((cur + 0.004) / sSec) % 16) + 16) % 16;
          if (st !== lastUiStepRef.current) {
            lastUiStepRef.current = st;
            setActiveStep(st);
          }
          if (nowMs - lastUiSyncMsRef.current >= 55) {
            lastUiSyncMsRef.current = nowMs;
            setPlayheadSec(cur);
          }
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    }
  }, [isVisible, applyPlayheadTransforms, followPlayheadInScrollView, runAudioLookahead]);

  const seekToSec = useCallback(
    (sec: number) => {
      const maxSec = getTimelineMaxSec();
      const clamped = Math.max(0, Math.min(maxSec, sec));
      const ctx = audioHub.getContext();
      manualTimelineScrollUntilRef.current = 0;
      playheadRef.current = clamped;
      audioAnchorCtxTimeRef.current = ctx.currentTime - clamped;
      applyPlayheadTransforms(clamped);
      followPlayheadInScrollView(clamped, true);
      setPlayheadSec(clamped);
      const stepSec = 60 / projectRef.current.bpm / 4;
      const stepInBar = ((Math.floor((clamped + 0.004) / stepSec) % 16) + 16) % 16;
      lastUiStepRef.current = stepInBar;
      setActiveStep(stepInBar);
      nextStepToScheduleRef.current = Math.ceil((clamped - 0.0005) / stepSec);
      scheduledSynthNotesRef.current.clear();
      if (isPlayingRef.current) {
        scheduleAudioClipsFrom(clamped);
      }
      const lastClipEndSec = getLastClipEndSec();
      globalAudio.syncProgress('studio', clamped, lastClipEndSec || maxSec, isPlayingRef.current);
    },
    [applyPlayheadTransforms, followPlayheadInScrollView, getLastClipEndSec, getTimelineMaxSec, scheduleAudioClipsFrom]
  );

  const handlePause = useCallback(() => {
    isPlayingRef.current = false;
    setIsPlaying(false);
    stopPlaybackTimers();
    stopScheduledAudio();
    setPlayheadSec(playheadRef.current);
    globalAudio.release('studio');
  }, [stopPlaybackTimers, stopScheduledAudio]);

  const handlePlay = useCallback(async () => {
    const lastClipEndSec = getLastClipEndSec();
    if (!isRecordingRef.current && lastClipEndSec <= 0) {
      stopAtEndAndReset();
      setEmptyTimelineNotice(true);
      return;
    }

    setEmptyTimelineNotice(false);
    manualTimelineScrollUntilRef.current = 0;
    const ctx = audioHub.getContext();
    if (ctx.state !== 'running') {
      await audioHub.resumeContext();
    }
    if (typeof document !== 'undefined' && document.hidden) {
      return;
    }

    const proj = projectRef.current;
    const barSec = (60 / proj.bpm) * 4;
    const loopStartSec = Math.max(0, (proj.loopStartBar - 1) * barSec);
    const loopEndSec = Math.max(loopStartSec + barSec, (proj.loopEndBar - 1) * barSec);

    if (proj.loopEnabled && !isRecordingRef.current && playheadRef.current >= loopEndSec) {
      playheadRef.current = loopStartSec;
      applyPlayheadTransforms(loopStartSec);
      followPlayheadInScrollView(loopStartSec, true);
      setPlayheadSec(loopStartSec);
    } else if (!proj.loopEnabled && !isRecordingRef.current && playheadRef.current >= lastClipEndSec - 0.02) {
      playheadRef.current = 0;
      applyPlayheadTransforms(0);
      followPlayheadInScrollView(0, true);
      setPlayheadSec(0);
    } else {
      followPlayheadInScrollView(playheadRef.current, true);
    }

    const activeDur = proj.loopEnabled ? Math.max(lastClipEndSec, loopEndSec) : lastClipEndSec;
    globalAudio.claim('studio', handlePause, {
      title: proj.name,
      subtitle: 'Multi-Track Studio',
      returnLabel: 'Return to Studio',
      currentSec: playheadRef.current,
      durationSec: activeDur || getTimelineMaxSec(),
      isPlaying: true,
      onTogglePlay: () => {
        if (isPlayingRef.current) handlePause();
        else void handlePlay();
      },
      onSeek: (sec) => seekToSec(sec),
    });
    isPlayingRef.current = true;
    setIsPlaying(true);
    scheduleAudioClipsFrom(playheadRef.current);
    startPlaybackLoop();
  }, [
    applyPlayheadTransforms,
    followPlayheadInScrollView,
    getLastClipEndSec,
    getTimelineMaxSec,
    handlePause,
    scheduleAudioClipsFrom,
    seekToSec,
    startPlaybackLoop,
    stopAtEndAndReset,
  ]);

  const beginScrub = useCallback(
    (clientX: number, timelineEl: HTMLElement | null) => {
      if (!timelineEl) return;
      const calcSec = (cx: number) => {
        const rect = timelineEl.getBoundingClientRect();
        const x = Math.max(0, Math.min(rect.width, cx - rect.left));
        return Math.max(0, Math.min(getTimelineMaxSec(), x / PIXELS_PER_SEC));
      };

      isScrubbingRef.current = true;
      if (isPlayingRef.current) {
        stopScheduledAudio();
      }

      const initialSec = calcSec(clientX);
      playheadRef.current = initialSec;
      applyPlayheadTransforms(initialSec);
      setPlayheadSec(initialSec);
      const stepSec = 60 / projectRef.current.bpm / 4;
      const st = ((Math.floor(initialSec / stepSec) % 16) + 16) % 16;
      lastUiStepRef.current = st;
      setActiveStep(st);

      let scrubRafId = 0;
      let pendingClientX = clientX;
      let lastBadgeMs = 0;

      const onMove = (ev: PointerEvent) => {
        pendingClientX = ev.clientX;
        if (scrubRafId) return;
        scrubRafId = requestAnimationFrame((nowMs) => {
          scrubRafId = 0;
          const nextSec = calcSec(pendingClientX);
          playheadRef.current = nextSec;
          applyPlayheadTransforms(nextSec);
          if (nowMs - lastBadgeMs >= 32) {
            lastBadgeMs = nowMs;
            setPlayheadSec(nextSec);
          }
        });
      };

      const onUp = (ev: PointerEvent) => {
        if (scrubRafId) cancelAnimationFrame(scrubRafId);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        isScrubbingRef.current = false;
        seekToSec(calcSec(ev.clientX));
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [applyPlayheadTransforms, getTimelineMaxSec, seekToSec, stopScheduledAudio]
  );

  const finalizeRecording = useCallback(async () => {
    isRecordingRef.current = false;
    setIsRecording(false);
    const armedTrack =
      projectRef.current.tracks.find((t) => t.armed) ||
      projectRef.current.tracks.find((t) => t.id === selectedTrackId) ||
      projectRef.current.tracks[0];
    if (!armedTrack) return;

    const startSec = Math.max(0, recordStartSecRef.current - projectRef.current.micLatencyMs / 1000);

    if (armedTrack.type === 'synth' && recordedMidiNotesRef.current.length > 0) {
      const notes = [...recordedMidiNotesRef.current];
      const maxEnd = Math.max(...notes.map((n) => n.startSec + n.durationSec), 2);
      const clip: AudioClip = {
        id: makeId('clp'),
        name: `Synth Take ${armedTrack.clips.length + 1}`,
        startSec,
        offsetSec: 0,
        durationSec: maxEnd,
        sourceDurationSec: maxEnd,
        peaks: Array.from({ length: 48 }, (_, i) => (i % 6 === 0 ? 0.85 : 0.4)),
        synthNotes: notes,
        synthPreset: armedTrack.synthPreset,
      };
      onUpdateProject((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) =>
          t.id === armedTrack.id ? { ...t, clips: [...t.clips, clip] } : t
        ),
      }));
      recordedMidiNotesRef.current = [];
      return;
    }

    if (recordedChunksRef.current.length > 0) {
      const chunks = recordedChunksRef.current;
      recordedChunksRef.current = [];
      const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
      if (totalLen < 2000) return;

      const ctx = audioHub.getContext();
      const audioBuf = ctx.createBuffer(1, totalLen, ctx.sampleRate);
      const out = audioBuf.getChannelData(0);
      let offset = 0;
      for (const c of chunks) {
        out.set(c, offset);
        offset += c.length;
      }

      const blobId = makeId('aud');
      audioBufferMap.current.set(blobId, audioBuf);
      const takeName = `Vocal Take ${armedTrack.clips.length + 1}`;
      if (onRegisterRecordedBuffer) {
        void onRegisterRecordedBuffer(blobId, takeName, audioBuf);
      }

      const clip: AudioClip = {
        id: makeId('clp'),
        name: takeName,
        startSec,
        offsetSec: 0,
        durationSec: audioBuf.duration,
        sourceDurationSec: audioBuf.duration,
        audioBlobId: blobId,
        peaks: computeWaveformPeaks(audioBuf, 280),
      };

      onUpdateProject((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) =>
          t.id === armedTrack.id ? { ...t, clips: [...t.clips, clip] } : t
        ),
      }));
    }
  }, [audioBufferMap, onRegisterRecordedBuffer, onUpdateProject, selectedTrackId]);

  const handleStop = useCallback(() => {
    if (isRecordingRef.current) {
      void finalizeRecording();
    }
    handlePause();
    manualTimelineScrollUntilRef.current = 0;
    playheadRef.current = 0;
    applyPlayheadTransforms(0);
    followPlayheadInScrollView(0, true);
    setPlayheadSec(0);
    lastUiStepRef.current = 0;
    setActiveStep(0);
    globalAudio.clearOwner('studio');
  }, [applyPlayheadTransforms, finalizeRecording, followPlayheadInScrollView, handlePause]);

  const handleToggleRecord = useCallback(async () => {
    const ctx = audioHub.getContext();
    if (ctx.state !== 'running') {
      await audioHub.resumeContext();
    }
    if (isRecordingRef.current) {
      await finalizeRecording();
      return;
    }

    const armedTrack =
      projectRef.current.tracks.find((t) => t.armed) ||
      projectRef.current.tracks.find((t) => t.id === selectedTrackId) ||
      projectRef.current.tracks[0];

    if (armedTrack) {
      setSelectedTrackId(armedTrack.id);
      if (armedTrack.type === 'mic') setRackTab('vocal');
      else if (armedTrack.type === 'synth') setRackTab('synth');
    }

    if ((armedTrack?.type === 'mic' || armedTrack?.type === 'audio') && !micActive) {
      const micOk = await enableMic();
      if (!micOk) {
        setRackTab('vocal');
        return;
      }
    }

    manualTimelineScrollUntilRef.current = 0;
    followPlayheadInScrollView(playheadRef.current, true);

    globalAudio.claim('studio', handleStop, {
      title: projectRef.current.name,
      subtitle: 'Multi-Track Studio (REC)',
      returnLabel: 'Return to Studio',
      currentSec: playheadRef.current,
      durationSec: getTimelineMaxSec(),
      isPlaying: true,
      onTogglePlay: handleStop,
      onSeek: (sec) => seekToSec(sec),
    });
    recordedChunksRef.current = [];
    recordedMidiNotesRef.current = [];
    recordStartSecRef.current = playheadRef.current;
    isRecordingRef.current = true;
    setIsRecording(true);

    if (!isPlayingRef.current) {
      isPlayingRef.current = true;
      setIsPlaying(true);
      scheduleAudioClipsFrom(playheadRef.current);
      startPlaybackLoop();
    }
  }, [
    enableMic,
    finalizeRecording,
    followPlayheadInScrollView,
    getTimelineMaxSec,
    handleStop,
    micActive,
    scheduleAudioClipsFrom,
    seekToSec,
    selectedTrackId,
    startPlaybackLoop,
  ]);

  useEffect(() => {
    return () => {
      if (clipTooltipTimerRef.current) window.clearTimeout(clipTooltipTimerRef.current);
      isPlayingRef.current = false;
      isRecordingRef.current = false;
      stopPlaybackTimers();
      stopScheduledAudio();
      globalAudio.stopOwner('studio');
    };
  }, [stopPlaybackTimers, stopScheduledAudio]);

  const handleAddTrack = (type: TrackType) => {
    const newTrack = createTrack(type, project.tracks.length);
    onUpdateProject((prev) => ({
      ...prev,
      tracks: [...prev.tracks.map((t) => ({ ...t, armed: false })), { ...newTrack, armed: true }],
    }));
    handleSelectTrack(newTrack);
  };

  const handleImportAudioFile = async (file: File) => {
    let blobId = makeId('imp');
    let audioBuf: AudioBuffer;
    let peaks: number[];
    let trackTitle = file.name.replace(/\.[^.]+$/, '');

    if (onRegisterAudioFile) {
      const registered = await onRegisterAudioFile(file);
      blobId = registered.entry.id;
      audioBuf = registered.buffer;
      peaks = registered.entry.peaks;
      trackTitle = registered.entry.name;
    } else {
      const ctx = audioHub.getContext();
      const arrayBuffer = await file.arrayBuffer();
      audioBuf = await ctx.decodeAudioData(arrayBuffer);
      audioBufferMap.current.set(blobId, audioBuf);
      peaks = computeWaveformPeaks(audioBuf, 280);
    }

    const newTrack = createTrack('audio', project.tracks.length, trackTitle);
    newTrack.armed = false;
    newTrack.clips = [
      {
        id: makeId('clp'),
        name: file.name,
        startSec: playheadRef.current,
        offsetSec: 0,
        durationSec: audioBuf.duration,
        sourceDurationSec: audioBuf.duration,
        audioBlobId: blobId,
        peaks,
      },
    ];

    onUpdateProject((prev) => ({
      ...prev,
      tracks: [...prev.tracks, newTrack],
    }));
    setSelectedTrackId(newTrack.id);
  };

  const updateTrack = useCallback(
    (trackId: string, patch: Partial<StudioTrack>) => {
      onUpdateProject((prev) => {
        const nextTracks = prev.tracks.map((t) => {
          if (t.id !== trackId) return t;
          const updated = { ...t, ...patch };
          // Keep single Beat Maker clip synced with live 16-step edits, swing, and per-row mix
          if (
            updated.type === 'drums' &&
            (patch.drumPattern ||
              patch.drumKit ||
              patch.drumSwing !== undefined ||
              patch.drumRowVolumes ||
              patch.drumRowMuted) &&
            updated.clips.length === 1 &&
            updated.clips[0].drumPattern
          ) {
            updated.clips = [
              {
                ...updated.clips[0],
                drumPattern: updated.drumPattern,
                drumKit: updated.drumKit,
                drumSwing: updated.drumSwing,
                drumRowVolumes: updated.drumRowVolumes,
                drumRowMuted: updated.drumRowMuted,
              },
            ];
          }
          return updated;
        });
        projectRef.current = { ...prev, tracks: nextTracks };
        return { ...prev, tracks: nextTracks };
      });
    },
    [onUpdateProject]
  );

  const handleCommitDrumClip = useCallback(
    (trackId: string, bars: number) => {
      const tr = projectRef.current.tracks.find((t) => t.id === trackId);
      if (!tr) return;
      const barSec = (60 / projectRef.current.bpm) * 4;
      const dur = bars * barSec;
      const clip: AudioClip = {
        id: makeId('clp'),
        name: `${tr.drumKit.toUpperCase()} (${bars} Bars)`,
        startSec: playheadRef.current,
        offsetSec: 0,
        durationSec: dur,
        sourceDurationSec: dur,
        peaks: Array.from({ length: 64 }, (_, i) => (i % 4 === 0 ? 0.9 : i % 2 === 0 ? 0.55 : 0.25)),
        drumPattern: JSON.parse(JSON.stringify(tr.drumPattern)),
        drumKit: tr.drumKit,
        drumSwing: tr.drumSwing,
        drumRowVolumes: tr.drumRowVolumes ? { ...tr.drumRowVolumes } : undefined,
        drumRowMuted: tr.drumRowMuted ? { ...tr.drumRowMuted } : undefined,
      };
      const nextTracks = projectRef.current.tracks.map((t) =>
        t.id === trackId ? { ...t, clips: [...t.clips, clip] } : t
      );
      projectRef.current = { ...projectRef.current, tracks: nextTracks };
      onUpdateProject((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) => (t.id === trackId ? { ...t, clips: [...t.clips, clip] } : t)),
      }));
      setSelectedClipRef({ trackId, clipId: clip.id });
    },
    [onUpdateProject]
  );

  const handleRecordMidiNote = useCallback((midi: number, durationSec: number) => {
    if (!isRecordingRef.current) return;
    const relStart = Math.max(0, playheadRef.current - recordStartSecRef.current - durationSec);
    recordedMidiNotesRef.current.push({
      id: makeId('note'),
      midi,
      startSec: relStart,
      durationSec,
      velocity: 0.82,
    });
  }, []);

  const handleGenerateHarmonicGroove = useCallback(
    (sourceTrack?: SharedTrackEntry) => {
      const targetKey = sourceTrack?.musicalKey || projectRef.current.musicalKey;
      const targetScale = sourceTrack?.musicalScale || projectRef.current.musicalScale;
      const targetBpm = sourceTrack?.bpm || projectRef.current.bpm;
      const keyIdx = Math.max(0, MUSICAL_KEYS.indexOf(targetKey));
      const rootMidi = 48 + keyIdx;
      const barSec = (60 / Math.max(40, targetBpm)) * 4;
      const beatSec = 60 / Math.max(40, targetBpm);

      // Diatonic 4-bar chord progression locked to Minor/Dorian/Pentatonic vs Major/Mixolydian
      const isMinorMode = targetScale === 'Minor' || targetScale === 'Dorian' || targetScale === 'Pentatonic';
      const degrees = isMinorMode
        ? [
            [0, 3, 7, 10], // i7
            [-4, 0, 3, 7], // VI7
            [-9, -5, -2, 3], // III/IV
            [-5, -2, 2, 7], // v7
          ]
        : [
            [0, 4, 7, 11], // Imaj7
            [-3, 0, 4, 7], // vi7
            [-7, -3, 0, 4], // IVmaj7
            [-5, -1, 2, 7], // V7
          ];

      const chordNotes: SynthNoteEvent[] = [];
      const bassNotes: SynthNoteEvent[] = [];
      degrees.forEach((intervals, barIdx) => {
        const barStart = barIdx * barSec;
        intervals.forEach((semi) => {
          chordNotes.push({
            id: makeId('note'),
            midi: rootMidi + semi + 12,
            startSec: barStart,
            durationSec: beatSec * 3.5,
            velocity: 0.62,
          });
        });
        [0, 1.5, 2.5, 3.5].forEach((beatOff) => {
          bassNotes.push({
            id: makeId('note'),
            midi: rootMidi + intervals[0] - 12,
            startSec: barStart + beatOff * beatSec,
            durationSec: beatSec * 0.65,
            velocity: 0.85,
          });
        });
      });

      const chordTrack = createTrack('synth', projectRef.current.tracks.length, `${targetKey} ${targetScale} Rhodes`);
      chordTrack.synthPreset = 'rhodes';
      chordTrack.armed = false;
      chordTrack.clips = [
        {
          id: makeId('clp'),
          name: `${targetKey} ${targetScale} Chords (${targetBpm} BPM)`,
          startSec: 0,
          offsetSec: 0,
          durationSec: barSec * 4,
          sourceDurationSec: barSec * 4,
          peaks: Array.from({ length: 64 }, (_, i) => (i % 16 === 0 ? 0.86 : Math.max(0.22, 0.72 - (i % 16) * 0.03))),
          synthNotes: chordNotes,
          synthPreset: 'rhodes',
        },
      ];

      const bassTrack = createTrack('synth', projectRef.current.tracks.length + 1, `${targetKey} 808 Sub Groove`);
      bassTrack.synthPreset = '808-sub';
      bassTrack.armed = false;
      bassTrack.clips = [
        {
          id: makeId('clp'),
          name: `${targetKey} Syncopated 808`,
          startSec: 0,
          offsetSec: 0,
          durationSec: barSec * 4,
          sourceDurationSec: barSec * 4,
          peaks: Array.from({ length: 64 }, (_, i) => (i % 4 === 0 ? 0.92 : 0.35)),
          synthNotes: bassNotes,
          synthPreset: '808-sub',
        },
      ];

      onUpdateProject((prev) => ({
        ...prev,
        bpm: targetBpm,
        musicalKey: targetKey,
        musicalScale: targetScale,
        tracks: [...prev.tracks, chordTrack, bassTrack],
      }));
      setSelectedTrackId(chordTrack.id);
    },
    [onUpdateProject]
  );

  // Clip Split / Cut & Trim actions
  const selectedClipObj = selectedClipRef
    ? project.tracks
        .find((t) => t.id === selectedClipRef.trackId)
        ?.clips.find((c) => c.id === selectedClipRef.clipId)
    : undefined;

  useEffect(() => {
    if (!draggingLibraryTrack) {
      setDropLanePreview(null);
    }
  }, [draggingLibraryTrack]);

  const calcDropTimeOnLane = useCallback((clientX: number, laneEl: HTMLElement | null): number => {
    if (!laneEl) return 0;
    const rect = laneEl.getBoundingClientRect();
    const rawSec = Math.max(0, (clientX - rect.left) / PIXELS_PER_SEC);
    if (rawSec < 0.15) return 0;
    if (snapToGridRef.current) {
      const beatSec = 60 / Math.max(40, projectRef.current.bpm);
      return Math.max(0, Math.round((rawSec / beatSec) * 1000) / 1000 >= 0 ? Math.round(rawSec / beatSec) * beatSec : 0);
    }
    return Math.round(rawSec * 100) / 100;
  }, []);

  const handleDragOverLane = useCallback(
    (e: React.DragEvent<HTMLElement>, trackId: string, laneEl: HTMLElement | null) => {
      if (!isSharedTrackDragEvent(e.dataTransfer)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      const sec = calcDropTimeOnLane(e.clientX, laneEl);
      const label = draggingLibraryTrack?.name || 'Track';
      setDropLanePreview((prev) =>
        prev && prev.trackId === trackId && Math.abs(prev.startSec - sec) < 0.01
          ? prev
          : { trackId, startSec: sec, trackName: label }
      );
    },
    [calcDropTimeOnLane, draggingLibraryTrack]
  );

  const handleDropOnLane = useCallback(
    async (e: React.DragEvent<HTMLElement>, trackId: string, laneEl: HTMLElement | null) => {
      if (!isSharedTrackDragEvent(e.dataTransfer)) return;
      e.preventDefault();
      e.stopPropagation();

      const entry = extractDroppedTrackEntry(e.dataTransfer, sharedTracks);
      const dropSec = calcDropTimeOnLane(e.clientX, laneEl);
      setDraggingSharedTrack(null);
      setDropLanePreview(null);
      if (!entry) return;

      const buffer = await onResolveSharedBuffer(entry);
      if (!buffer) return;

      const newClip: AudioClip = {
        id: makeId('clp'),
        name: entry.fileName || entry.name,
        startSec: dropSec,
        offsetSec: 0,
        durationSec: buffer.duration,
        sourceDurationSec: buffer.duration,
        audioBlobId: entry.id,
        peaks: entry.peaks.length > 0 ? entry.peaks : computeWaveformPeaks(buffer, 280),
      };

      const nextTracks = projectRef.current.tracks.map((t) =>
        t.id === trackId ? { ...t, clips: [...t.clips, newClip] } : t
      );
      projectRef.current = { ...projectRef.current, tracks: nextTracks };

      onUpdateProject((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) =>
          t.id === trackId ? { ...t, clips: [...t.clips, newClip] } : t
        ),
      }));

      setSelectedTrackId(trackId);
      setSelectedClipRef({ trackId, clipId: newClip.id });
      playheadRef.current = dropSec;
      setPlayheadSec(dropSec);
      const stepSec = 60 / Math.max(40, projectRef.current.bpm) / 4;
      setActiveStep(((Math.floor(dropSec / stepSec) % 16) + 16) % 16);
      scheduledSynthNotesRef.current.clear();

      await handlePlay();
    },
    [calcDropTimeOnLane, handlePlay, onResolveSharedBuffer, onUpdateProject, sharedTracks]
  );

  // Close Split popover on clip change or outside pointerdown / Escape
  useEffect(() => {
    setSplitPopoverOpen(false);
  }, [selectedClipRef?.trackId, selectedClipRef?.clipId]);

  useEffect(() => {
    if (!splitPopoverOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSplitPopoverOpen(false);
    };
    const onPointer = (e: PointerEvent) => {
      if (splitPopoverRef.current && !splitPopoverRef.current.contains(e.target as Node)) {
        setSplitPopoverOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointer);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointer);
    };
  }, [splitPopoverOpen]);

  const splitClipAtTimestamp = useCallback(
    (rawSplitAt: number) => {
      if (!selectedClipRef || !selectedClipObj) return;
      const minSplit = selectedClipObj.startSec + 0.1;
      const maxSplit = selectedClipObj.startSec + selectedClipObj.durationSec - 0.1;
      if (maxSplit <= minSplit) return;

      const splitAt = Math.round(Math.max(minSplit, Math.min(maxSplit, rawSplitAt)) * 1000) / 1000;
      const leftDur = Math.round((splitAt - selectedClipObj.startSec) * 1000) / 1000;
      const rightDur = Math.round((selectedClipObj.durationSec - leftDur) * 1000) / 1000;
      if (leftDur < 0.08 || rightDur < 0.08) return;

      const ratio = leftDur / selectedClipObj.durationSec;
      const peakCut = Math.max(1, Math.min(selectedClipObj.peaks.length - 1, Math.floor(selectedClipObj.peaks.length * ratio)));
      const cleanBaseName = selectedClipObj.name.replace(/\s+\((?:Part\s+[AB]|2)\)$/i, '');

      const leftClip: AudioClip = {
        ...selectedClipObj,
        name: `${cleanBaseName} (Part A)`,
        durationSec: leftDur,
        peaks: selectedClipObj.peaks.length > 1 ? selectedClipObj.peaks.slice(0, peakCut) : [...selectedClipObj.peaks],
      };
      const rightClip: AudioClip = {
        ...selectedClipObj,
        id: makeId('clp'),
        name: `${cleanBaseName} (Part B)`,
        startSec: splitAt,
        offsetSec: Math.round((selectedClipObj.offsetSec + leftDur) * 1000) / 1000,
        durationSec: rightDur,
        peaks: selectedClipObj.peaks.length > 1 ? selectedClipObj.peaks.slice(peakCut) : [...selectedClipObj.peaks],
      };

      const nextTracks = projectRef.current.tracks.map((t) =>
        t.id === selectedClipRef.trackId
          ? {
              ...t,
              clips: t.clips.flatMap((c) => (c.id === selectedClipObj.id ? [leftClip, rightClip] : [c])),
            }
          : t
      );
      projectRef.current = { ...projectRef.current, tracks: nextTracks };

      onUpdateProject((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) =>
          t.id === selectedClipRef.trackId
            ? {
                ...t,
                clips: t.clips.flatMap((c) => (c.id === selectedClipObj.id ? [leftClip, rightClip] : [c])),
              }
            : t
        ),
      }));

      if (isPlayingRef.current) {
        scheduledSynthNotesRef.current.clear();
        scheduleAudioClipsFrom(playheadRef.current);
      }

      setSplitPopoverOpen(false);
      setSelectedClipRef({ trackId: selectedClipRef.trackId, clipId: rightClip.id });
    },
    [onUpdateProject, scheduleAudioClipsFrom, selectedClipObj, selectedClipRef]
  );

  const openSplitPopover = () => {
    if (!selectedClipObj) return;
    if (splitPopoverOpen) {
      setSplitPopoverOpen(false);
      return;
    }
    const minSplit = selectedClipObj.startSec + 0.1;
    const maxSplit = selectedClipObj.startSec + selectedClipObj.durationSec - 0.1;
    const defaultSplit =
      playheadSec >= minSplit && playheadSec <= maxSplit
        ? playheadSec
        : selectedClipObj.startSec + selectedClipObj.durationSec / 2;
    setSplitInputSec(defaultSplit.toFixed(1));
    setSplitPopoverOpen(true);
  };

  const handleUpdateSelectedClip = (patch: Partial<AudioClip>) => {
    if (!selectedClipRef) return;
    const nextTracks = projectRef.current.tracks.map((t) =>
      t.id === selectedClipRef.trackId
        ? {
            ...t,
            clips: t.clips.map((c) => (c.id === selectedClipRef.clipId ? { ...c, ...patch } : c)),
          }
        : t
    );
    projectRef.current = { ...projectRef.current, tracks: nextTracks };
    onUpdateProject((prev) => ({
      ...prev,
      tracks: prev.tracks.map((t) =>
        t.id === selectedClipRef.trackId
          ? {
              ...t,
              clips: t.clips.map((c) => (c.id === selectedClipRef.clipId ? { ...c, ...patch } : c)),
            }
          : t
      ),
    }));
    if (isPlayingRef.current) {
      scheduledSynthNotesRef.current.clear();
      scheduleAudioClipsFrom(playheadRef.current);
    }
  };

  const commitClipStartSec = useCallback(
    (trackId: string, clipId: string, startSec: number) => {
      const clamped = Math.max(0, Math.round(startSec * 1000) / 1000);
      const nextTracks = projectRef.current.tracks.map((t) =>
        t.id === trackId
          ? {
              ...t,
              clips: t.clips.map((c) => (c.id === clipId ? { ...c, startSec: clamped } : c)),
            }
          : t
      );
      projectRef.current = { ...projectRef.current, tracks: nextTracks };
      onUpdateProject((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) =>
          t.id === trackId
            ? {
                ...t,
                clips: t.clips.map((c) => (c.id === clipId ? { ...c, startSec: clamped } : c)),
              }
            : t
        ),
      }));
      if (isPlayingRef.current) {
        scheduledSynthNotesRef.current.clear();
        scheduleAudioClipsFrom(playheadRef.current);
      }
    },
    [onUpdateProject, scheduleAudioClipsFrom]
  );

  const nudgeSelectedClip = useCallback(
    (direction: -1 | 1) => {
      if (!selectedClipRef || !selectedClipObj) return;
      let nextStart: number;
      if (snapToGrid) {
        const beatSec = 60 / Math.max(40, project.bpm);
        const currentBeats = selectedClipObj.startSec / beatSec;
        const targetBeat =
          direction === -1
            ? Math.max(0, Math.ceil(currentBeats - 1.001))
            : Math.floor(currentBeats + 1.001);
        nextStart = Math.max(0, Math.round(targetBeat * beatSec * 1000) / 1000);
      } else {
        nextStart = Math.max(0, Math.round((selectedClipObj.startSec + direction * 0.1) * 1000) / 1000);
      }

      commitClipStartSec(selectedClipRef.trackId, selectedClipRef.clipId, nextStart);
      if (clipTooltipTimerRef.current) window.clearTimeout(clipTooltipTimerRef.current);
      setClipPositionTooltip({
        trackId: selectedClipRef.trackId,
        clipId: selectedClipRef.clipId,
        startSec: nextStart,
        active: true,
      });
      clipTooltipTimerRef.current = window.setTimeout(() => {
        setClipPositionTooltip(null);
      }, 1400);
    },
    [commitClipStartSec, project.bpm, selectedClipObj, selectedClipRef, snapToGrid]
  );

  const beginClipDrag = useCallback(
    (
      track: StudioTrack,
      clip: AudioClip,
      clientX: number,
      clientY: number,
      pointerType: string,
      laneEl: HTMLElement | null
    ) => {
      setSelectedClipRef({ trackId: track.id, clipId: clip.id });
      setSelectedTrackId(track.id);
      if (track.type === 'drums') setRackTab('drums');
      else if (track.type === 'synth') setRackTab('synth');
      else if (track.type === 'mic') setRackTab('vocal');

      if (clipTooltipTimerRef.current) {
        window.clearTimeout(clipTooltipTimerRef.current);
        clipTooltipTimerRef.current = null;
      }

      const startX = clientX;
      const startY = clientY;
      const isTouch = pointerType !== 'mouse';
      const origStartSec = clip.startSec;
      let didDrag = false;
      let abortedForScroll = false;
      let latestStart = origStartSec;

      const calcStart = (cx: number) => {
        const deltaSec = (cx - startX) / PIXELS_PER_SEC;
        const raw = Math.max(0, origStartSec + deltaSec);
        if (snapToGridRef.current) {
          const beatSec = 60 / Math.max(40, projectRef.current.bpm);
          return Math.max(0, Math.round(raw / beatSec) * beatSec);
        }
        return Math.max(0, Math.round(raw * 100) / 100);
      };

      let dragRafId = 0;
      let latestClientX = startX;

      const cleanup = () => {
        if (dragRafId) cancelAnimationFrame(dragRafId);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
      };

      const onMove = (ev: PointerEvent) => {
        if (abortedForScroll) return;
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        latestClientX = ev.clientX;

        if (!didDrag) {
          // On touch screens, yield immediately to vertical scrolling
          if (isTouch && Math.abs(dy) >= 8 && Math.abs(dy) >= Math.abs(dx)) {
            abortedForScroll = true;
            cleanup();
            return;
          }
          const minThreshold = isTouch ? 12 : 4;
          const horizontalIntent = !isTouch || Math.abs(dx) > Math.abs(dy) * 1.35;
          if (Math.abs(dx) >= minThreshold && horizontalIntent) {
            didDrag = true;
          }
        }

        if (!didDrag || dragRafId) return;
        dragRafId = requestAnimationFrame(() => {
          dragRafId = 0;
          latestStart = calcStart(latestClientX);
          setClipPositionTooltip({
            trackId: track.id,
            clipId: clip.id,
            startSec: latestStart,
            active: true,
          });
        });
      };

      const onCancel = () => {
        abortedForScroll = true;
        cleanup();
      };

      const onUp = (ev: PointerEvent) => {
        cleanup();
        if (abortedForScroll) return;

        if (didDrag) {
          justDraggedClipUntilRef.current = performance.now() + 160;
          latestStart = calcStart(ev.clientX);
          commitClipStartSec(track.id, clip.id, latestStart);
          setClipPositionTooltip({
            trackId: track.id,
            clipId: clip.id,
            startSec: latestStart,
            active: false,
          });
          clipTooltipTimerRef.current = window.setTimeout(() => {
            setClipPositionTooltip(null);
          }, 1100);
        } else if (!isTouch && laneEl) {
          const rect = laneEl.getBoundingClientRect();
          seekToSec(Math.max(0, (ev.clientX - rect.left) / PIXELS_PER_SEC));
        }
      };

      window.addEventListener('pointermove', onMove, { passive: true });
      window.addEventListener('pointerup', onUp, { passive: true });
      window.addEventListener('pointercancel', onCancel, { passive: true });
    },
    [commitClipStartSec, seekToSec]
  );

  const handleDuplicateClip = () => {
    if (!selectedClipRef || !selectedClipObj) return;
    const copy: AudioClip = {
      ...selectedClipObj,
      id: makeId('clp'),
      startSec: selectedClipObj.startSec + selectedClipObj.durationSec,
    };
    onUpdateProject((prev) => ({
      ...prev,
      tracks: prev.tracks.map((t) =>
        t.id === selectedClipRef.trackId ? { ...t, clips: [...t.clips, copy] } : t
      ),
    }));
  };

  const handleDeleteClip = () => {
    if (!selectedClipRef) return;
    onUpdateProject((prev) => ({
      ...prev,
      tracks: prev.tracks.map((t) =>
        t.id === selectedClipRef.trackId
          ? { ...t, clips: t.clips.filter((c) => c.id !== selectedClipRef.clipId) }
          : t
      ),
    }));
    setSelectedClipRef(null);
  };

  const handleExportWav = async () => {
    setIsExporting(true);
    try {
      const rendered = await renderProjectMixdown(project, audioBufferMap.current);
      const wavBlob = encodeAudioBufferToWav(rendered);
      const safeName = (project.name || 'infinitystudio-mix').replace(/[^a-z0-9-_]+/gi, '_');
      triggerBlobDownload(wavBlob, `${safeName}_mastered.wav`);
      void sendStudioNotification(
        'Export Complete',
        'Export Complete: Your studio master is ready!',
        'wav-export'
      );
    } finally {
      setIsExporting(false);
    }
  };

  const barSec = (60 / project.bpm) * 4;
  const maxClipEnd = Math.max(
    isRecording ? playheadSec + 8 : 0,
    project.tracks.reduce(
      (max, tr) => Math.max(max, ...tr.clips.map((c) => c.startSec + c.durationSec)),
      16
    )
  );
  const totalBars = Math.max(16, Math.ceil((maxClipEnd + 8) / barSec));
  const timelineWidthPx = totalBars * barSec * PIXELS_PER_SEC;

  return (
    <div className="relative z-10 flex flex-col min-h-[calc(100vh-3.5rem)] w-full max-w-full overflow-x-clip">
      <TransportBar
        project={project}
        isPlaying={isPlaying}
        isRecording={isRecording}
        playheadSec={playheadSec}
        isExporting={isExporting}
        saveStatus={saveStatus}
        justSaved={justSaved}
        onSaveChanges={onSaveChanges}
        onPlay={handlePlay}
        onPause={handlePause}
        onStop={handleStop}
        onRewindToStart={() => seekToSec(0)}
        onStepBackward={() => seekToSec(playheadRef.current - 5)}
        onStepForward={() => seekToSec(playheadRef.current + 5)}
        onToggleRecord={handleToggleRecord}
        onUpdateProject={(patch) => onUpdateProject((prev) => ({ ...prev, ...patch }))}
        onExportWav={handleExportWav}
      />

      {/* Track Add & Clip Edit Toolbar */}
      <div className="px-3 sm:px-4 lg:px-6 py-2.5 border-b border-purple-400/15 bg-[#0B0818]/75 md:backdrop-blur-xl flex flex-wrap items-center justify-between gap-2 w-full max-w-full">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[11px] font-medium text-slate-400 mr-1">Add Track:</span>
          <button
            type="button"
            onClick={() => handleAddTrack('mic')}
            className="px-3 py-1 rounded-full bg-purple-500/10 hover:bg-purple-500/20 border border-purple-400/20 text-xs font-medium text-white inline-flex items-center gap-1.5 transition-all duration-200 active:scale-95 cursor-pointer"
          >
            <Plus className="w-3 h-3 text-[#FF2A7A]" />
            <Mic className="w-3.5 h-3.5 text-[#FF2A7A]" />
            <span>Voice / Mic</span>
          </button>
          <button
            type="button"
            onClick={() => handleAddTrack('drums')}
            className="px-3 py-1 rounded-full bg-purple-500/10 hover:bg-purple-500/20 border border-purple-400/20 text-xs font-medium text-white inline-flex items-center gap-1.5 transition-all duration-200 active:scale-95 cursor-pointer"
          >
            <Plus className="w-3 h-3 text-[#00E5FF]" />
            <Drum className="w-3.5 h-3.5 text-[#00E5FF]" />
            <span>Beat Maker</span>
          </button>
          <button
            type="button"
            onClick={() => handleAddTrack('synth')}
            className="px-3 py-1 rounded-full bg-purple-500/10 hover:bg-purple-500/20 border border-purple-400/20 text-xs font-medium text-white inline-flex items-center gap-1.5 transition-all duration-200 active:scale-95 cursor-pointer"
          >
            <Plus className="w-3 h-3 text-amber-400" />
            <Piano className="w-3.5 h-3.5 text-amber-400" />
            <span>MIDI Synth</span>
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-3 py-1 rounded-full bg-purple-500/10 hover:bg-purple-500/20 border border-purple-400/20 text-xs font-medium text-white inline-flex items-center gap-1.5 transition-all duration-200 active:scale-95 cursor-pointer"
          >
            <FileAudio className="w-3.5 h-3.5 text-emerald-400" />
            <span>Import Audio (.mp3/.wav)</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleImportAudioFile(file);
              e.target.value = '';
            }}
          />
        </div>

        {/* Snap to Grid Toggle & Selected Clip Position / Split / Trim Controls */}
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setSnapToGrid((s) => !s)}
            title="Toggle Beat Grid Snapping when dragging or nudging clips"
            className={`px-3 py-1 rounded-full border text-[11px] font-semibold inline-flex items-center gap-1.5 transition-all duration-200 active:scale-95 cursor-pointer ${
              snapToGrid
                ? 'bg-[#00E5FF]/15 border-[#00E5FF]/55 text-[#00E5FF] shadow-[0_0_14px_rgba(0,229,255,0.2)]'
                : 'bg-white/[0.04] border-purple-400/20 text-slate-400 hover:text-white'
            }`}
          >
            <Magnet className="w-3 h-3" />
            <span>Snap to Grid: {snapToGrid ? 'ON' : 'OFF'}</span>
          </button>

          {selectedClipObj ? (
            <div className="flex items-center gap-1.5 bg-[#080614]/85 border border-purple-400/35 rounded-2xl sm:rounded-full px-2.5 sm:px-3 py-1.5 sm:py-1 flex-wrap max-w-full shadow-[0_0_16px_rgba(168,85,247,0.18)]">
              <span className="text-[11px] font-medium text-[#00E5FF] mr-0.5 truncate max-w-[130px]">
                {selectedClipObj.name}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-mono-tabular font-semibold ${
                  clipPositionTooltip &&
                  clipPositionTooltip.trackId === selectedClipRef?.trackId &&
                  clipPositionTooltip.clipId === selectedClipObj.id
                    ? 'bg-[#00E5FF] text-[#06050D]'
                    : 'bg-white/[0.06] text-slate-300 border border-white/10'
                }`}
              >
                {formatClipStartTooltip(
                  clipPositionTooltip &&
                    clipPositionTooltip.trackId === selectedClipRef?.trackId &&
                    clipPositionTooltip.clipId === selectedClipObj.id
                    ? clipPositionTooltip.startSec
                    : selectedClipObj.startSec,
                  project.bpm
                )}
              </span>
              <button
                type="button"
                onClick={() => nudgeSelectedClip(-1)}
                title={snapToGrid ? 'Nudge Left 1 Beat' : 'Nudge Left 0.1s'}
                className="px-2.5 py-0.5 rounded-full bg-white/[0.06] hover:bg-[#00E5FF]/20 border border-white/10 text-[11px] font-semibold text-white inline-flex items-center gap-0.5 transition-all duration-200 active:scale-95 cursor-pointer"
              >
                <ChevronLeft className="w-3 h-3" />
                <span>Nudge</span>
              </button>
              <button
                type="button"
                onClick={() => nudgeSelectedClip(1)}
                title={snapToGrid ? 'Nudge Right 1 Beat' : 'Nudge Right 0.1s'}
                className="px-2.5 py-0.5 rounded-full bg-white/[0.06] hover:bg-[#00E5FF]/20 border border-white/10 text-[11px] font-semibold text-white inline-flex items-center gap-0.5 transition-all duration-200 active:scale-95 cursor-pointer"
              >
                <span>Nudge</span>
                <ChevronRight className="w-3 h-3" />
              </button>
              <div ref={splitPopoverRef} className="relative">
                <button
                  type="button"
                  onClick={openSplitPopover}
                  disabled={selectedClipObj.durationSec < 0.25}
                  title="Split clip at Playhead or exact timestamp"
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-all duration-200 active:scale-95 disabled:opacity-40 ${
                    splitPopoverOpen
                      ? 'bg-[#00E5FF] text-[#06050D] shadow-[0_0_12px_rgba(0,229,255,0.45)]'
                      : 'bg-white/[0.06] hover:bg-purple-500/20 text-white border border-white/10'
                  }`}
                >
                  <Scissors className="w-3 h-3" />
                  <span>Split at Time</span>
                </button>

                {splitPopoverOpen && (() => {
                  const minSplit = selectedClipObj.startSec + 0.1;
                  const maxSplit = Math.max(minSplit + 0.05, selectedClipObj.startSec + selectedClipObj.durationSec - 0.1);
                  const parsedNum = Number(splitInputSec);
                  const clampedSplit = Number.isFinite(parsedNum)
                    ? Math.max(minSplit, Math.min(maxSplit, parsedNum))
                    : (minSplit + maxSplit) / 2;
                  const playheadInRange = playheadSec >= minSplit && playheadSec <= maxSplit;
                  const partADur = Math.max(0.1, clampedSplit - selectedClipObj.startSec);
                  const partBDur = Math.max(0.1, selectedClipObj.startSec + selectedClipObj.durationSec - clampedSplit);

                  return (
                    <div
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => setSplitPopoverOpen(false)}
                      className="fixed inset-0 z-50 bg-[#05030B]/75 flex items-center justify-center p-4"
                    >
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="w-[min(360px,100%)] rounded-2xl bg-[#110D24] border border-purple-400/40 shadow-[0_18px_48px_rgba(4,2,12,0.9),0_0_24px_rgba(168,85,247,0.22)] p-4 space-y-3"
                      >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <Scissors className="w-3.5 h-3.5 text-[#00E5FF] shrink-0" />
                          <span className="text-xs font-display font-bold text-white truncate">
                            Split Clip at Exact Second
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSplitPopoverOpen(false)}
                          aria-label="Close split popover"
                          className="h-7 w-7 rounded-full bg-white/[0.05] text-slate-400 hover:text-white hover:bg-white/10 flex items-center justify-center cursor-pointer transition-colors"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {/* Quick Split at Playhead */}
                      <button
                        type="button"
                        disabled={!playheadInRange}
                        onClick={() => splitClipAtTimestamp(playheadSec)}
                        className="w-full px-3.5 py-2 rounded-full bg-[#080614]/85 border border-purple-400/25 hover:border-[#00E5FF]/60 disabled:opacity-40 text-[11px] font-semibold text-slate-200 flex items-center justify-between gap-2 cursor-pointer transition-colors"
                      >
                        <span>Split at Current Playhead</span>
                        <span className="font-mono-tabular text-[#00E5FF]">
                          {playheadInRange ? formatMmSsTenths(playheadSec) : 'Outside clip'}
                        </span>
                      </button>

                      {/* Interactive Timestamp Scrubber & Input */}
                      <div className="space-y-2 bg-[#080614]/85 border border-purple-400/20 rounded-xl p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] text-slate-400">Exact Split Time</span>
                          <span className="font-mono-tabular text-xs font-bold text-[#00E5FF]">
                            {formatMmSsTenths(clampedSplit)}
                          </span>
                        </div>

                        <input
                          type="range"
                          min={minSplit}
                          max={maxSplit}
                          step={0.1}
                          value={clampedSplit}
                          onChange={(e) => setSplitInputSec(Number(e.target.value).toFixed(1))}
                          aria-label="Exact split timestamp slider"
                          className="studio-slider w-full"
                        />

                        <div className="flex items-center gap-2">
                          <label className="text-[10px] font-mono-tabular text-slate-400 shrink-0">
                            Sec:
                          </label>
                          <input
                            type="number"
                            step="0.1"
                            min={Number(minSplit.toFixed(1))}
                            max={Number(maxSplit.toFixed(1))}
                            value={splitInputSec}
                            onChange={(e) => setSplitInputSec(e.target.value)}
                            className="flex-1 min-w-0 bg-white/[0.04] border border-purple-400/25 focus:border-[#00E5FF] rounded-xl px-2.5 py-1 text-xs font-mono-tabular text-white focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setSplitInputSec(
                                (selectedClipObj.startSec + selectedClipObj.durationSec / 2).toFixed(1)
                              )
                            }
                            className="px-2.5 py-1 rounded-full bg-white/[0.06] hover:bg-purple-500/20 border border-white/10 text-[10px] font-mono-tabular text-slate-300 cursor-pointer"
                          >
                            1/2 Mid
                          </button>
                        </div>
                      </div>

                      {/* Part A & Part B Slice Preview */}
                      <div className="grid grid-cols-2 gap-2 text-[10px] font-mono-tabular">
                        <div className="rounded-xl bg-[#080614]/85 border border-purple-400/20 px-2.5 py-2">
                          <div className="text-slate-400">Part A</div>
                          <div className="text-white font-semibold mt-0.5">
                            {partADur.toFixed(1)}s len
                          </div>
                        </div>
                        <div className="rounded-xl bg-[#080614]/85 border border-purple-400/20 px-2.5 py-2">
                          <div className="text-slate-400">Part B</div>
                          <div className="text-[#00E5FF] font-semibold mt-0.5">
                            {partBDur.toFixed(1)}s len
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => splitClipAtTimestamp(clampedSplit)}
                        className="w-full py-2 px-3 rounded-full artist-cta-gradient hover:brightness-110 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-all duration-200 active:scale-95 shadow-[0_0_16px_rgba(217,70,239,0.35)]"
                      >
                        <Scissors className="w-3.5 h-3.5" />
                        <span>Slice into Part A &amp; Part B</span>
                      </button>
                      </div>
                    </div>
                  );
                })()}
              </div>
              <button
                type="button"
                onClick={() => {
                  const delta = Math.min(0.25, selectedClipObj.durationSec - 0.3);
                  if (delta > 0) {
                    handleUpdateSelectedClip({
                      offsetSec: selectedClipObj.offsetSec + delta,
                      startSec: selectedClipObj.startSec + delta,
                      durationSec: selectedClipObj.durationSec - delta,
                    });
                  }
                }}
                className="px-2.5 py-0.5 rounded-full bg-white/[0.06] hover:bg-white/15 text-[11px] text-slate-300 inline-flex items-center gap-1 transition-colors cursor-pointer"
              >
                <ArrowRightToLine className="w-3 h-3 text-[#00E5FF]" />
                <span>Trim In</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (selectedClipObj.durationSec > 0.5) {
                    handleUpdateSelectedClip({
                      durationSec: selectedClipObj.durationSec - 0.25,
                    });
                  }
                }}
                className="px-2.5 py-0.5 rounded-full bg-white/[0.06] hover:bg-white/15 text-[11px] text-slate-300 inline-flex items-center gap-1 transition-colors cursor-pointer"
              >
                <span>Trim Out</span>
                <ArrowLeftToLine className="w-3 h-3 text-[#FF2A7A]" />
              </button>
              <button
                type="button"
                onClick={handleDuplicateClip}
                title="Duplicate Clip"
                className="h-6 w-6 rounded-full bg-white/[0.06] hover:bg-white/15 text-slate-300 flex items-center justify-center cursor-pointer transition-colors"
              >
                <Copy className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={handleDeleteClip}
                title="Delete Clip"
                className="h-6 w-6 rounded-full bg-white/[0.06] hover:bg-[#FF2A7A]/25 text-slate-300 hover:text-[#FF2A7A] flex items-center justify-center cursor-pointer transition-colors"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ) : (
            <div className="text-[11px] text-slate-400">
              Drag any clip left/right or click to Split, Trim, or Nudge
            </div>
          )}
        </div>
      </div>

      {/* Multi-Track Timeline */}
      <div className="flex-1 flex flex-col overflow-clip mx-2 sm:mx-3 lg:mx-4 my-2.5 rounded-2xl border border-purple-400/20 bg-[#0D091D]/85 md:backdrop-blur-xl shadow-[0_12px_36px_rgba(4,2,12,0.55)] min-w-0">
        {emptyTimelineNotice && !hasAnyClips && (
          <div className="px-3 sm:px-4 lg:px-6 py-2 bg-[#FF2A7A]/15 border-b border-[#FF2A7A]/40 flex items-center justify-between gap-2 text-xs text-white">
            <span className="font-medium text-[#FBCFE8]">
              Import or drag a track into the Studio Lanes first.
            </span>
            <button
              type="button"
              onClick={() => setEmptyTimelineNotice(false)}
              aria-label="Dismiss empty timeline notice"
              className="h-6 w-6 rounded-full text-slate-300 hover:text-white hover:bg-white/10 flex items-center justify-center cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {/* Mobile Stacked Track Lanes (< 768px) */}
        <div className="md:hidden w-full max-w-full divide-y divide-purple-400/15">
          {/* Mobile Bar Ruler */}
          <div
            ref={mobileRulerScrollRef}
            onTouchMove={() => {
              manualTimelineScrollUntilRef.current = performance.now() + 2500;
            }}
            onWheel={() => {
              manualTimelineScrollUntilRef.current = performance.now() + 2500;
            }}
            onScroll={(e) => syncMobileTimelineScrollLeft(e.currentTarget)}
            className="w-full overflow-x-auto no-scrollbar bg-[#070512]/90 border-b border-purple-400/15"
          >
            <div
              ref={mobileRulerInnerRef}
              style={{ width: timelineWidthPx }}
              onPointerDown={(e) => {
                if (e.pointerType === 'mouse') {
                  e.preventDefault();
                }
                beginScrub(e.clientX, mobileRulerInnerRef.current);
              }}
              className="h-8 relative cursor-ew-resize touch-none select-none"
            >
              {project.loopEnabled && (
                <div
                  style={{
                    left: (project.loopStartBar - 1) * barSec * PIXELS_PER_SEC,
                    width: (project.loopEndBar - project.loopStartBar) * barSec * PIXELS_PER_SEC,
                  }}
                  className="absolute top-0 bottom-0 bg-[#00E5FF]/15 border-x border-[#00E5FF]/50 pointer-events-none"
                />
              )}
              {Array.from({ length: totalBars }, (_, barIdx) => (
                <div
                  key={barIdx}
                  style={{
                    left: barIdx * barSec * PIXELS_PER_SEC,
                    width: barSec * PIXELS_PER_SEC,
                  }}
                  className="absolute top-0 bottom-0 border-l border-white/10 pl-1.5 flex items-center text-[10px] font-mono-tabular text-slate-400 pointer-events-none"
                >
                  {barIdx + 1}
                </div>
              ))}
              <div
                ref={mobileRulerPlayheadRef}
                style={{ transform: `translateX(${playheadSec * PIXELS_PER_SEC}px)` }}
                className="absolute top-0 bottom-0 left-0 w-[2px] bg-[#00E5FF] z-10 pointer-events-none shadow-[0_0_10px_#00E5FF]"
              >
                <div className="w-3 h-3 -ml-[5px] bg-[#00E5FF] rounded-full -mt-0.5 ring-2 ring-[#07090E] shadow-[0_0_8px_#00E5FF]" />
              </div>
            </div>
          </div>

          {project.tracks.map((track) => {
            const isSelected = track.id === selectedTrack?.id;
            return (
              <div
                key={`mob_${track.id}`}
                onClick={() => handleSelectTrack(track)}
                className={`w-full max-w-full transition-colors ${isSelected ? 'bg-purple-500/[0.09]' : 'bg-transparent'}`}
              >
                {/* Mobile Full-Width Track Header */}
                <div className="px-3 py-2.5 space-y-2 border-b border-purple-400/10">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          const nextColor =
                            TRACK_COLORS[(TRACK_COLORS.indexOf(track.color) + 1) % TRACK_COLORS.length];
                          updateTrack(track.id, { color: nextColor });
                        }}
                        className="w-2 h-6 rounded-full shrink-0 cursor-pointer"
                        style={{ backgroundColor: track.color }}
                        aria-label="Cycle track color"
                      />
                      <StudioTrackBadge type={track.type} color={track.color} size="sm" />
                      <input
                        type="text"
                        value={track.name}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => updateTrack(track.id, { name: e.target.value })}
                        className="bg-transparent text-xs font-semibold text-white truncate flex-1 min-w-0 focus:outline-none focus:bg-[#080614]/85 rounded-lg px-1.5"
                      />
                    </div>

                    <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => updateTrack(track.id, { muted: !track.muted })}
                        className={`w-7 h-7 rounded-full text-xs font-bold transition-all duration-200 active:scale-95 cursor-pointer ${
                          track.muted
                            ? 'bg-amber-400 text-[#06050D] shadow-[0_0_12px_rgba(251,191,36,0.4)]'
                            : 'bg-[#080614]/85 text-slate-400 border border-purple-400/20'
                        }`}
                      >
                        M
                      </button>
                      <button
                        type="button"
                        onClick={() => updateTrack(track.id, { solo: !track.solo })}
                        className={`w-7 h-7 rounded-full text-xs font-bold transition-all duration-200 active:scale-95 cursor-pointer ${
                          track.solo
                            ? 'bg-[#00E5FF] text-[#06050D] shadow-[0_0_12px_rgba(0,229,255,0.45)]'
                            : 'bg-[#080614]/85 text-slate-400 border border-purple-400/20'
                        }`}
                      >
                        S
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateProject((prev) => ({
                            ...prev,
                            tracks: prev.tracks.map((t) => ({
                              ...t,
                              armed: t.id === track.id ? !t.armed : false,
                            })),
                          }));
                        }}
                        className={`w-7 h-7 rounded-full flex items-center justify-center transition-all duration-200 active:scale-95 cursor-pointer ${
                          track.armed
                            ? 'bg-[#FF2A7A] text-white shadow-[0_0_12px_rgba(255,42,122,0.45)]'
                            : 'bg-[#080614]/85 text-slate-400 border border-purple-400/20'
                        }`}
                        aria-label="Arm track"
                      >
                        <Disc className="w-3.5 h-3.5" />
                      </button>
                      {project.tracks.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateProject((prev) => ({
                              ...prev,
                              tracks: prev.tracks.filter((t) => t.id !== track.id),
                            }))
                          }
                          className="w-7 h-7 rounded-full text-slate-500 hover:text-[#FF2A7A] flex items-center justify-center cursor-pointer transition-colors"
                          aria-label="Delete track"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div
                    className="flex flex-wrap sm:flex-nowrap items-center gap-x-2.5 gap-y-1.5 text-[11px] text-slate-400 min-w-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex items-center gap-1.5 flex-1 min-w-[140px]">
                      <Volume2 className="w-3 h-3 text-slate-400 shrink-0" />
                      <span className="font-mono-tabular shrink-0">VOL</span>
                      <input
                        type="range"
                        min={0}
                        max={1.25}
                        step={0.01}
                        value={track.volume}
                        onChange={(e) => updateTrack(track.id, { volume: Number(e.target.value) })}
                        className="studio-slider flex-1 min-w-0"
                      />
                      <span className="font-mono-tabular w-8 text-right text-slate-300 shrink-0">
                        {Math.round(track.volume * 100)}%
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 w-24 shrink-0">
                      <span className="font-mono-tabular shrink-0">PAN</span>
                      <input
                        type="range"
                        min={-1}
                        max={1}
                        step={0.05}
                        value={track.pan}
                        onChange={(e) => updateTrack(track.id, { pan: Number(e.target.value) })}
                        className="studio-slider w-10 sm:w-12 shrink-0"
                      />
                      <span className="font-mono-tabular w-5 text-right text-slate-300 shrink-0">
                        {track.pan === 0
                          ? 'C'
                          : track.pan < 0
                            ? `L${Math.round(Math.abs(track.pan) * 10)}`
                            : `R${Math.round(track.pan * 10)}`}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Mobile Scrollable Waveform Lane */}
                <div
                  ref={(el) => {
                    if (el) mobileLaneScrollRefs.current.set(track.id, el);
                    else mobileLaneScrollRefs.current.delete(track.id);
                  }}
                  onTouchMove={() => {
                    manualTimelineScrollUntilRef.current = performance.now() + 2500;
                  }}
                  onWheel={() => {
                    manualTimelineScrollUntilRef.current = performance.now() + 2500;
                  }}
                  onScroll={(e) => syncMobileTimelineScrollLeft(e.currentTarget)}
                  className="w-full overflow-x-auto overflow-y-hidden [touch-action:pan-x_pan-y] bg-[#070512]/80"
                >
                  <div
                    style={{ width: timelineWidthPx }}
                    onDragOver={(e) => handleDragOverLane(e, track.id, e.currentTarget)}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                        setDropLanePreview((prev) => (prev?.trackId === track.id ? null : prev));
                      }
                    }}
                    onDrop={(e) => void handleDropOnLane(e, track.id, e.currentTarget)}
                    onPointerDown={(e) => {
                      mobileLaneTapOriginRef.current = { x: e.clientX, y: e.clientY };
                    }}
                    onClick={(e) => {
                      if (performance.now() < justDraggedClipUntilRef.current) return;
                      const origin = mobileLaneTapOriginRef.current;
                      mobileLaneTapOriginRef.current = null;
                      if (origin && Math.hypot(e.clientX - origin.x, e.clientY - origin.y) > 8) {
                        return;
                      }
                      handleSelectTrack(track);
                      const rect = e.currentTarget.getBoundingClientRect();
                      const sec = Math.max(0, (e.clientX - rect.left) / PIXELS_PER_SEC);
                      seekToSec(sec);
                    }}
                    className={`h-16 relative cursor-pointer transition-colors ${
                      dropLanePreview?.trackId === track.id
                        ? 'ring-2 ring-inset ring-[#00E5FF] bg-[#00E5FF]/12 shadow-[inset_0_0_24px_rgba(0,229,255,0.22)]'
                        : draggingLibraryTrack
                          ? 'ring-1 ring-inset ring-purple-400/20'
                          : ''
                    }`}
                  >
                    {Array.from({ length: totalBars }, (_, barIdx) => (
                      <div
                        key={barIdx}
                        style={{ left: barIdx * barSec * PIXELS_PER_SEC }}
                        className="absolute top-0 bottom-0 border-l border-purple-300/[0.06] pointer-events-none"
                      />
                    ))}
                    {dropLanePreview?.trackId === track.id && (
                      <div
                        style={{ left: dropLanePreview.startSec * PIXELS_PER_SEC }}
                        className="absolute top-0 bottom-0 w-[2px] bg-[#FF2A7A] z-30 pointer-events-none shadow-[0_0_12px_#FF2A7A]"
                      >
                        <div className="ml-1.5 mt-1 px-2.5 py-0.5 rounded-full bg-[#080614]/95 border border-[#00E5FF] text-[10px] font-mono-tabular font-semibold text-[#00E5FF] whitespace-nowrap shadow-lg">
                          Drop here to load &amp; play ({formatMmSsTenths(dropLanePreview.startSec)})
                        </div>
                      </div>
                    )}
                    {track.clips.map((clip) => {
                      const isClipSelected =
                        selectedClipRef?.trackId === track.id && selectedClipRef?.clipId === clip.id;
                      const isShowingTooltip =
                        clipPositionTooltip &&
                        clipPositionTooltip.trackId === track.id &&
                        clipPositionTooltip.clipId === clip.id;
                      const displayStartSec = isShowingTooltip ? clipPositionTooltip.startSec : clip.startSec;
                      const leftPx = displayStartSec * PIXELS_PER_SEC;
                      const widthPx = Math.max(24, clip.durationSec * PIXELS_PER_SEC);
                      return (
                        <React.Fragment key={`m_${clip.id}`}>
                          <div
                            onPointerDown={(e) => {
                              if (e.pointerType === 'mouse') {
                                e.preventDefault();
                              }
                              e.stopPropagation();
                              beginClipDrag(
                                track,
                                clip,
                                e.clientX,
                                e.clientY,
                                e.pointerType,
                                e.currentTarget.parentElement
                              );
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                            }}
                            style={{
                              left: leftPx,
                              width: widthPx,
                              borderColor: isClipSelected ? '#00E5FF' : `${track.color}88`,
                              background: `linear-gradient(180deg, ${track.color}32 0%, ${track.color}14 100%)`,
                            }}
                            className={`absolute top-1.5 bottom-1.5 rounded-xl border overflow-hidden cursor-grab active:cursor-grabbing touch-pan-y select-none flex flex-col justify-between ${
                              isClipSelected ? 'ring-1 ring-[#00E5FF] shadow-[0_0_14px_rgba(0,229,255,0.28)]' : ''
                            }`}
                          >
                            <div
                              className="px-2 py-0.5 text-[9px] font-semibold text-white truncate pointer-events-none border-b border-white/10"
                              style={{ backgroundColor: `${track.color}40` }}
                            >
                              {clip.name}
                            </div>
                            <ClipWaveformBars peaks={clip.peaks} color={track.color} />
                          </div>
                          {isShowingTooltip && (
                            <div
                              style={{ left: leftPx }}
                              className="absolute top-0.5 z-30 px-2.5 py-0.5 rounded-full bg-[#080614]/95 border border-[#00E5FF] text-[10px] font-mono-tabular font-semibold text-[#00E5FF] whitespace-nowrap shadow-[0_2px_10px_rgba(0,229,255,0.35)] pointer-events-none"
                            >
                              {formatClipStartTooltip(displayStartSec, project.bpm)}
                            </div>
                          )}
                        </React.Fragment>
                      );
                    })}
                    {track.clips.length === 0 && dropLanePreview?.trackId !== track.id && (
                      <div className="h-full flex items-center pointer-events-none">
                        <div
                          className={`sticky left-4 ml-4 px-2.5 py-1 rounded-lg border text-[10px] font-medium truncate max-w-[calc(100vw-48px)] ${
                            track.type === 'mic' && isRecording && track.armed
                              ? 'bg-[#FF2A7A]/18 border-[#FF2A7A]/55 text-[#FBCFE8]'
                              : track.type === 'mic' && micError && track.armed
                                ? 'bg-[#FF2A7A]/18 border-[#FF2A7A]/55 text-[#FBCFE8]'
                                : track.type === 'mic' && track.armed
                                  ? 'bg-[#A855F7]/15 border-[#A855F7]/45 text-[#E9D5FF]'
                                  : 'bg-[#120E24]/90 border-purple-400/20 text-slate-400'
                          }`}
                        >
                          {track.type === 'mic'
                            ? isRecording && track.armed
                              ? 'Recording live vocals with AutoPitch & FX...'
                              : micError && track.armed
                                ? `Mic: ${micError}`
                                : track.armed
                                  ? 'Track Armed — Press Rec to record live vocals (AutoPitch & FX)'
                                  : 'Tap Arm, then press Rec for live vocals with AutoPitch & FX'
                            : track.type === 'drums'
                              ? 'Program beats below & commit to timeline'
                              : track.type === 'synth'
                                ? 'Arm track & press Rec while playing MIDI Synth'
                                : 'Tap Track Bar above to load audio'}
                        </div>
                      </div>
                    )}
                    <div
                      ref={(el) => {
                        if (el) mobileLanePlayheadRefs.current.set(track.id, el);
                        else mobileLanePlayheadRefs.current.delete(track.id);
                      }}
                      style={{ transform: `translateX(${playheadSec * PIXELS_PER_SEC}px)` }}
                      className="absolute top-0 bottom-0 left-0 w-[2px] bg-gradient-to-b from-white via-[#00E5FF] to-[#FF2A7A] pointer-events-none z-10 shadow-[0_0_10px_#00E5FF]"
                    >
                      <div className="w-2 h-2 -ml-[3px] mt-0.5 rounded-full bg-white ring-1 ring-[#00E5FF] shadow-[0_0_8px_#00E5FF]" />
                      <div
                        onPointerDown={(e) => {
                          if (e.pointerType === 'mouse') {
                            e.preventDefault();
                          }
                          e.stopPropagation();
                          beginScrub(e.clientX, e.currentTarget.parentElement?.parentElement || null);
                        }}
                        className="pointer-events-auto absolute top-0 -left-2.5 w-5 h-5 touch-none cursor-ew-resize"
                      />
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Desktop Row-Locked Track Headers + Timeline Grid (>= 768px) */}
        <div
          ref={desktopTimelineScrollRef}
          onWheel={() => {
            manualTimelineScrollUntilRef.current = performance.now() + 2500;
          }}
          className="hidden md:block flex-1 overflow-auto max-h-[480px]"
        >
          <div className="min-w-max flex flex-col">
            {/* Sticky Ruler Header Row */}
            <div className="sticky top-0 z-30 flex border-b border-purple-400/20 bg-[#110D24]">
              <div
                ref={desktopStickyHeaderRef}
                className="w-72 lg:w-80 shrink-0 sticky left-0 z-40 h-8 border-r border-purple-400/20 bg-[#110D24] px-3 flex items-center justify-between text-[10px] font-mono-tabular text-slate-400"
              >
                <span className="inline-flex items-center gap-1.5">
                  <MultiTrackIcon className="w-3.5 h-3.5 text-[#C084FC]" />
                  <span>TRACKS ({project.tracks.length})</span>
                </span>
                <span>M / S / ARM</span>
              </div>

              {/* Bar Ruler (click or drag smoothly to scrub) */}
              <div
                ref={desktopTimelineInnerRef}
                style={{ width: timelineWidthPx }}
                onPointerDown={(e) => {
                  e.preventDefault();
                  beginScrub(e.clientX, desktopTimelineInnerRef.current);
                }}
                className="shrink-0 h-8 bg-[#090616] relative cursor-ew-resize touch-none select-none"
              >
                {/* Loop Region Highlight */}
                {project.loopEnabled && (
                  <div
                    style={{
                      left: (project.loopStartBar - 1) * barSec * PIXELS_PER_SEC,
                      width: (project.loopEndBar - project.loopStartBar) * barSec * PIXELS_PER_SEC,
                    }}
                    className="absolute top-0 bottom-0 bg-[#00E5FF]/15 border-x border-[#00E5FF]/50 pointer-events-none"
                  />
                )}

                {Array.from({ length: totalBars }, (_, barIdx) => (
                  <div
                    key={barIdx}
                    style={{
                      left: barIdx * barSec * PIXELS_PER_SEC,
                      width: barSec * PIXELS_PER_SEC,
                    }}
                    className="absolute top-0 bottom-0 border-l border-purple-300/10 pl-1.5 flex items-center text-[10px] font-mono-tabular text-slate-400 pointer-events-none"
                  >
                    {barIdx + 1}
                  </div>
                ))}

                {/* Sticky Ruler Playhead Cap */}
                <div
                  ref={desktopRulerPlayheadRef}
                  style={{ transform: `translateX(${playheadSec * PIXELS_PER_SEC}px)` }}
                  className="absolute top-0 bottom-0 left-0 w-[2px] bg-[#00E5FF] pointer-events-none z-20"
                >
                  <div className="w-3.5 h-3.5 -ml-[6px] bg-white rounded-full mt-0.5 ring-2 ring-[#00E5FF] shadow-[0_0_10px_#00E5FF]" />
                </div>
              </div>
            </div>

            {/* Row-Locked Track Rows + Shared Playhead Overlay */}
            <div className="relative flex flex-col">
              {project.tracks.map((track) => {
                const isSelected = track.id === selectedTrack?.id;
                const isDropTarget = dropLanePreview?.trackId === track.id;
                return (
                  <div key={track.id} className="flex h-24 shrink-0 border-b border-purple-400/10">
                    {/* Left Sticky Track Control Header (locked 1:1 to its lane) */}
                    <div
                      onClick={() => handleSelectTrack(track)}
                      className={`w-72 lg:w-80 shrink-0 sticky left-0 z-30 border-r border-purple-400/20 px-3 py-2 flex flex-col justify-between cursor-pointer transition-colors ${
                        isSelected ? 'bg-[#1A1336]' : 'bg-[#100C22] hover:bg-[#15102C]'
                      }`}
                    >
                      {/* Top Row: Color, Name, M / S / Arm / Delete */}
                      <div className="flex items-center justify-between gap-1.5 min-w-0">
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              const nextColor =
                                TRACK_COLORS[(TRACK_COLORS.indexOf(track.color) + 1) % TRACK_COLORS.length];
                              updateTrack(track.id, { color: nextColor });
                            }}
                            title="Cycle Track Color"
                            className="w-2 h-6 rounded-full shrink-0 cursor-pointer"
                            style={{ backgroundColor: track.color }}
                          />
                          <StudioTrackBadge type={track.type} color={track.color} size="md" />
                          <input
                            type="text"
                            value={track.name}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => updateTrack(track.id, { name: e.target.value })}
                            className="bg-transparent text-xs font-semibold text-white truncate flex-1 min-w-0 focus:outline-none focus:bg-[#080614]/85 rounded-lg px-1.5"
                          />
                        </div>

                        <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => updateTrack(track.id, { muted: !track.muted })}
                            title="Mute Track"
                            className={`w-6 h-6 rounded-full text-[11px] font-bold transition-all duration-200 active:scale-95 cursor-pointer ${
                              track.muted
                                ? 'bg-amber-400 text-[#06050D] shadow-[0_0_10px_rgba(251,191,36,0.4)]'
                                : 'bg-[#080614]/85 text-slate-400 hover:text-white border border-purple-400/20'
                            }`}
                          >
                            M
                          </button>
                          <button
                            type="button"
                            onClick={() => updateTrack(track.id, { solo: !track.solo })}
                            title="Solo Track"
                            className={`w-6 h-6 rounded-full text-[11px] font-bold transition-all duration-200 active:scale-95 cursor-pointer ${
                              track.solo
                                ? 'bg-[#00E5FF] text-[#06050D] shadow-[0_0_10px_rgba(0,229,255,0.45)]'
                                : 'bg-[#080614]/85 text-slate-400 hover:text-white border border-purple-400/20'
                            }`}
                          >
                            S
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onUpdateProject((prev) => ({
                                ...prev,
                                tracks: prev.tracks.map((t) => ({
                                  ...t,
                                  armed: t.id === track.id ? !t.armed : false,
                                })),
                              }));
                            }}
                            title="Arm for Recording"
                            className={`w-6 h-6 rounded-full text-[11px] font-bold flex items-center justify-center transition-all duration-200 active:scale-95 cursor-pointer ${
                              track.armed
                                ? 'bg-[#FF2A7A] text-white shadow-[0_0_10px_rgba(255,42,122,0.45)]'
                                : 'bg-[#080614]/85 text-slate-400 hover:text-white border border-purple-400/20'
                            }`}
                          >
                            <Disc className="w-3 h-3" />
                          </button>
                          {project.tracks.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateProject((prev) => ({
                                  ...prev,
                                  tracks: prev.tracks.filter((t) => t.id !== track.id),
                                }))
                              }
                              title="Delete Track"
                              className="w-6 h-6 rounded-full text-slate-500 hover:text-[#FF2A5F] flex items-center justify-center cursor-pointer transition-colors"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Bottom Row: Volume Fader & Pan Slider */}
                      <div
                        className="flex items-center gap-2.5 text-[10px] text-slate-400 min-w-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex items-center gap-1.5 flex-1 min-w-0">
                          <Volume2 className="w-3 h-3 text-slate-400 shrink-0" />
                          <span className="font-mono-tabular shrink-0">VOL</span>
                          <input
                            type="range"
                            min={0}
                            max={1.25}
                            step={0.01}
                            value={track.volume}
                            onChange={(e) => updateTrack(track.id, { volume: Number(e.target.value) })}
                            className="studio-slider flex-1 min-w-0"
                          />
                          <span className="font-mono-tabular w-7 text-right text-slate-300 shrink-0">
                            {Math.round(track.volume * 100)}%
                          </span>
                        </div>

                        <div className="flex items-center gap-1 w-24 shrink-0">
                          <span className="font-mono-tabular shrink-0">PAN</span>
                          <input
                            type="range"
                            min={-1}
                            max={1}
                            step={0.05}
                            value={track.pan}
                            onChange={(e) => updateTrack(track.id, { pan: Number(e.target.value) })}
                            className="studio-slider w-12 shrink-0"
                          />
                          <span className="font-mono-tabular w-5 text-right text-slate-300 shrink-0">
                            {track.pan === 0
                              ? 'C'
                              : track.pan < 0
                                ? `L${Math.round(Math.abs(track.pan) * 10)}`
                                : `R${Math.round(track.pan * 10)}`}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Right Waveform Lane */}
                    <div
                      style={{ width: timelineWidthPx }}
                      onDragOver={(e) => handleDragOverLane(e, track.id, desktopTimelineInnerRef.current)}
                      onDragLeave={(e) => {
                        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                          setDropLanePreview((prev) => (prev?.trackId === track.id ? null : prev));
                        }
                      }}
                      onDrop={(e) => void handleDropOnLane(e, track.id, desktopTimelineInnerRef.current)}
                      onClick={(e) => {
                        if (performance.now() < justDraggedClipUntilRef.current) return;
                        handleSelectTrack(track);
                        const rect = desktopTimelineInnerRef.current?.getBoundingClientRect();
                        if (rect) {
                          seekToSec(Math.max(0, (e.clientX - rect.left) / PIXELS_PER_SEC));
                        }
                      }}
                      className={`shrink-0 h-24 relative cursor-pointer transition-colors bg-[#070512]/80 ${
                        isDropTarget
                          ? 'ring-2 ring-inset ring-[#00E5FF] bg-[#00E5FF]/12 shadow-[inset_0_0_24px_rgba(0,229,255,0.22)]'
                          : draggingLibraryTrack
                            ? 'ring-1 ring-inset ring-purple-400/20 hover:ring-[#00E5FF]/40'
                            : ''
                      }`}
                    >
                      {/* Vertical Bar Grid Lines */}
                      {Array.from({ length: totalBars }, (_, barIdx) => (
                        <div
                          key={barIdx}
                          style={{ left: barIdx * barSec * PIXELS_PER_SEC }}
                          className="absolute top-0 bottom-0 border-l border-purple-300/[0.06] pointer-events-none"
                        />
                      ))}

                      {/* Drop Target Timestamp Indicator & Glowing Badge */}
                      {isDropTarget && (
                        <div
                          style={{ left: dropLanePreview.startSec * PIXELS_PER_SEC }}
                          className="absolute top-0 bottom-0 w-[2px] bg-[#FF2A7A] z-20 pointer-events-none shadow-[0_0_12px_#FF2A7A]"
                        >
                          <div className="ml-2 mt-1.5 px-3 py-1 rounded-full bg-[#080614]/95 border border-[#00E5FF] text-[10px] font-mono-tabular font-bold text-[#00E5FF] whitespace-nowrap shadow-[0_0_14px_rgba(0,229,255,0.35)]">
                            Drop here to load &amp; play · {formatMmSsTenths(dropLanePreview.startSec)}
                          </div>
                        </div>
                      )}

                      {/* Clips (Horizontally Draggable with Snap-to-Grid) */}
                      {track.clips.map((clip) => {
                        const isClipSelected =
                          selectedClipRef?.trackId === track.id && selectedClipRef?.clipId === clip.id;
                        const isShowingTooltip =
                          clipPositionTooltip &&
                          clipPositionTooltip.trackId === track.id &&
                          clipPositionTooltip.clipId === clip.id;
                        const displayStartSec = isShowingTooltip ? clipPositionTooltip.startSec : clip.startSec;
                        const leftPx = displayStartSec * PIXELS_PER_SEC;
                        const widthPx = Math.max(24, clip.durationSec * PIXELS_PER_SEC);
                        return (
                          <React.Fragment key={clip.id}>
                            <div
                              onPointerDown={(e) => {
                                if (e.pointerType === 'mouse') {
                                  e.preventDefault();
                                }
                                e.stopPropagation();
                                beginClipDrag(
                                  track,
                                  clip,
                                  e.clientX,
                                  e.clientY,
                                  e.pointerType,
                                  desktopTimelineInnerRef.current
                                );
                              }}
                              onClick={(e) => {
                                e.stopPropagation();
                              }}
                              style={{
                                left: leftPx,
                                width: widthPx,
                                borderColor: isClipSelected ? '#00E5FF' : `${track.color}88`,
                                background: `linear-gradient(180deg, ${track.color}32 0%, ${track.color}14 100%)`,
                              }}
                              className={`absolute top-2 bottom-2 rounded-xl border overflow-hidden cursor-grab active:cursor-grabbing touch-pan-y select-none flex flex-col justify-between transition-shadow ${
                                isClipSelected ? 'ring-1 ring-[#00E5FF] shadow-[0_0_18px_rgba(0,229,255,0.3)]' : ''
                              }`}
                            >
                              <div
                                className="px-2.5 py-0.5 text-[10px] font-semibold text-white truncate pointer-events-none border-b border-white/10"
                                style={{ backgroundColor: `${track.color}40` }}
                              >
                                {clip.name}
                              </div>

                              {/* Continuous Organic Waveform */}
                              <ClipWaveformBars peaks={clip.peaks} color={track.color} />
                            </div>
                            {isShowingTooltip && (
                              <div
                                style={{ left: leftPx }}
                                className="absolute top-0.5 z-20 px-2.5 py-0.5 rounded-full bg-[#080614]/95 border border-[#00E5FF] text-[10px] font-mono-tabular font-semibold text-[#00E5FF] whitespace-nowrap shadow-[0_2px_10px_rgba(0,229,255,0.35)] pointer-events-none"
                              >
                                {formatClipStartTooltip(displayStartSec, project.bpm)}
                              </div>
                            )}
                          </React.Fragment>
                        );
                      })}

                      {/* Empty lane prompt (sticky & cleanly offset past 0:00 playhead) */}
                      {track.clips.length === 0 && !isDropTarget && (
                        <div className="h-full flex items-center pointer-events-none">
                          <div
                            className={`sticky left-[304px] lg:left-[336px] ml-4 px-3 py-1 rounded-lg border text-[11px] font-medium whitespace-nowrap ${
                              track.type === 'mic' && isRecording && track.armed
                                ? 'bg-[#FF2A7A]/18 border-[#FF2A7A]/55 text-[#FBCFE8]'
                                : track.type === 'mic' && micError && track.armed
                                  ? 'bg-[#FF2A7A]/18 border-[#FF2A7A]/55 text-[#FBCFE8]'
                                  : track.type === 'mic' && track.armed
                                    ? 'bg-[#A855F7]/15 border-[#A855F7]/45 text-[#E9D5FF]'
                                    : 'bg-[#120E24]/90 border-purple-400/20 text-slate-400'
                            }`}
                          >
                            {track.type === 'mic'
                              ? isRecording && track.armed
                                ? 'Recording live vocals with AutoPitch & FX...'
                                : micError && track.armed
                                  ? `Mic: ${micError}`
                                  : track.armed
                                    ? 'Track Armed — Press Rec to record live vocals with AutoPitch & FX'
                                    : 'Arm track and press Record to capture live vocals with AutoPitch & FX'
                              : track.type === 'drums'
                                ? 'Program beats in the 16-Step Beat Maker below and commit to timeline'
                                : track.type === 'synth'
                                  ? 'Arm track & press Record while playing the MIDI Synth below'
                                  : 'Drop a track card here or import audio'}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              {/* Playhead Vertical Line across all track lanes */}
              <div
                style={{ width: timelineWidthPx }}
                className="absolute top-0 bottom-0 left-72 lg:left-80 pointer-events-none z-20"
              >
                <div
                  ref={desktopPlayheadRef}
                  style={{ transform: `translateX(${playheadSec * PIXELS_PER_SEC}px)` }}
                  className="absolute top-0 bottom-0 left-0 w-[2px] bg-gradient-to-b from-white via-[#00E5FF] to-[#FF2A7A] pointer-events-none shadow-[0_0_12px_rgba(0,229,255,0.85)]"
                >
                  <div
                    role="slider"
                    aria-label="Timeline playhead"
                    aria-valuemin={0}
                    aria-valuemax={Math.round(totalBars * barSec)}
                    aria-valuenow={Math.round(playheadSec)}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      beginScrub(e.clientX, desktopTimelineInnerRef.current);
                    }}
                    title="Drag to scrub playhead"
                    className="pointer-events-auto absolute top-0 bottom-0 -left-2.5 w-5 cursor-ew-resize touch-none flex flex-col items-center"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Docked Instrument & Vocal FX Rack */}
      <div className="mx-2 sm:mx-3 lg:mx-4 mb-3 rounded-2xl border border-purple-400/20 bg-[#100C22]/90 md:backdrop-blur-xl shadow-[0_12px_36px_rgba(4,2,12,0.55)] min-w-0 overflow-clip">
        <div className="px-3 sm:px-4 py-2 border-b border-purple-400/15 flex items-center gap-1.5 overflow-x-auto no-scrollbar bg-[#070512]/70">
          <button
            type="button"
            onClick={() => setRackTab('drums')}
            className={`px-4 py-1.5 rounded-full text-xs font-semibold border transition-all duration-200 active:scale-95 whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer ${
              rackTab === 'drums'
                ? 'bg-[#00E5FF]/15 border-[#00E5FF]/55 text-white shadow-[0_0_14px_rgba(0,229,255,0.22)]'
                : 'border-transparent text-slate-400 hover:text-white hover:bg-purple-500/10'
            }`}
          >
            <DrumPadsGridIcon className="w-3.5 h-3.5 text-[#00E5FF]" />
            <span>16-Step Beat Maker</span>
          </button>
          <button
            type="button"
            onClick={() => setRackTab('synth')}
            className={`px-4 py-1.5 rounded-full text-xs font-semibold border transition-all duration-200 active:scale-95 whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer ${
              rackTab === 'synth'
                ? 'bg-[#A855F7]/20 border-[#A855F7]/60 text-white shadow-[0_0_14px_rgba(168,85,247,0.25)]'
                : 'border-transparent text-slate-400 hover:text-white hover:bg-purple-500/10'
            }`}
          >
            <PianoKeysIcon className="w-3.5 h-3.5 text-[#C084FC]" />
            <span>Virtual MIDI Piano &amp; Synth</span>
          </button>
          <button
            type="button"
            onClick={() => setRackTab('vocal')}
            className={`px-4 py-1.5 rounded-full text-xs font-semibold border transition-all duration-200 active:scale-95 whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer ${
              rackTab === 'vocal'
                ? 'bg-[#FF2A7A]/20 border-[#FF2A7A]/60 text-white shadow-[0_0_14px_rgba(255,42,122,0.25)]'
                : 'border-transparent text-slate-400 hover:text-white hover:bg-purple-500/10'
            }`}
          >
            <AutoPitchWaveIcon className="w-3.5 h-3.5 text-[#FF2A7A]" />
            <span>AutoPitch &amp; Vocal FX Rack</span>
          </button>
          <button
            type="button"
            onClick={() => setRackTab('livefx')}
            className={`px-4 py-1.5 rounded-full text-xs font-semibold border transition-all duration-200 active:scale-95 whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer ${
              rackTab === 'livefx'
                ? 'bg-gradient-to-r from-[#8B5CF6]/25 via-[#D946EF]/25 to-[#00E5FF]/20 border-[#D946EF]/60 text-white shadow-[0_0_16px_rgba(217,70,239,0.28)]'
                : 'border-transparent text-slate-300 hover:text-white hover:bg-purple-500/10'
            }`}
          >
            <Zap className="w-3.5 h-3.5 text-[#00E5FF]" />
            <span>Live FX XY &amp; AI Remix</span>
          </button>
        </div>

        {rackTab === 'drums' && (
          <DrumMachineRack
            track={
              selectedTrack?.type === 'drums'
                ? selectedTrack
                : project.tracks.find((t) => t.type === 'drums')
            }
            activeStep={activeStep}
            isPlaying={isPlaying}
            onUpdateTrack={updateTrack}
            onCommitDrumClip={handleCommitDrumClip}
          />
        )}

        {rackTab === 'synth' && (
          <VirtualSynthRack
            track={
              selectedTrack?.type === 'synth'
                ? selectedTrack
                : project.tracks.find((t) => t.type === 'synth')
            }
            isRecording={isRecording}
            onUpdateTrack={updateTrack}
            onRecordMidiNote={handleRecordMidiNote}
          />
        )}

        {rackTab === 'vocal' && (
          <VocalFxRack
            project={project}
            track={
              selectedTrack?.type === 'mic'
                ? selectedTrack
                : project.tracks.find((t) => t.type === 'mic')
            }
            micActive={micActive}
            micMonitor={micMonitor}
            micLevel={micLevel}
            detectedPitchLabel={detectedPitchLabel}
            micError={micError}
            onEnableMic={enableMic}
            onDisableMic={disableMic}
            onToggleMonitor={() => setMicMonitor((m) => !m)}
            onUpdateProject={(patch) => onUpdateProject((prev) => ({ ...prev, ...patch }))}
            onUpdateTrack={updateTrack}
          />
        )}

        {rackTab === 'livefx' && (
          <LiveFxPerformanceRack
            project={project}
            sharedTracks={sharedTracks}
            onGenerateHarmonicGroove={handleGenerateHarmonicGroove}
            onExplodeTrackToStems={onExplodeTrackToStems}
          />
        )}
      </div>
    </div>
  );
};
