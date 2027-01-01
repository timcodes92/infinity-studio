import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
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
  Maximize2,
  Mic,
  Piano,
  Plus,
  Scissors,
  Trash2,
  Volume2,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  AutoPitchWaveIcon,
  DrumMachineBoxIcon,
  DrumPadsGridIcon,
  MultiTrackIcon,
  PianoKeysIcon,
  SamplerWaveIcon,
  StudioTrackBadge,
} from '../BandLabIcons';
import { audioHub, CHANNEL_HEADROOM_GAIN, SINGLE_SONG_UNITY_GAIN } from '../../audio/audioContext';
import { createTrack, makeId, TRACK_COLORS } from '../../audio/defaultProject';
import {
  extractDroppedTrackEntry,
  isSharedTrackDragEvent,
  setDraggingSharedTrack,
  useDraggingSharedTrack,
} from '../../audio/dragTrackStore';
import { globalAudio } from '../../audio/globalAudioManager';
import {
  computeDrumClipPeaks,
  computeSynthClipPeaks,
  computeWaveformPeaks,
  freqToMidi,
  midiToNoteName,
  MUSICAL_KEYS,
} from '../../audio/musicTheory';
import {
  acquireSafeMicStream,
  AudioInputOption,
  createSafeMediaRecorder,
  isMicStreamLive,
  listAudioInputs,
  resolveBestRecordedBuffer,
  stopMediaRecorderSafely,
} from '../../audio/micEngine';
import { analyzeChordsAndKey, detectBpmFromBuffer } from '../../audio/stemAnalyzer';
import { createDrumMasterBus, DRUM_ROWS, DrumMasterBus, triggerDrumHit, triggerSynthNote } from '../../audio/synthAndDrums';
import {
  buildVocalFxChain,
  ensureAutoPitchWorklet,
  renderOfflineVocalFx,
  VocalChainController,
} from '../../audio/vocalFx';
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
import { MasterEqLimiterBar } from '../MasterEqLimiterBar';
import { TransportBar } from '../TransportBar';
import { WaveformCanvas } from '../WaveformCanvas';
import { DrumMachineRack } from './DrumMachineRack';
import { LiveFxPerformanceRack } from './LiveFxPerformanceRack';
import { NewTrackModal } from './NewTrackModal';
import { VirtualSynthRack } from './VirtualSynthRack';
import { VocalFxRack } from './VocalFxRack';
import { ConfirmDeleteModal } from '../ConfirmDeleteModal';
import { SavedRecordingItem, SavedRecordingsPanel } from '../SavedRecordingsPanel';

interface StudioViewProps {
  project: StudioProject;
  saveStatus: 'saved' | 'unsaved' | 'saving';
  justSaved?: boolean;
  audioBufferMap: React.MutableRefObject<Map<string, AudioBuffer>>;
  audioHydrationTick?: number;
  sharedTracks: SharedTrackEntry[];
  isVisible?: boolean;
  onSaveChanges?: () => void;
  onOpenSaveModal?: () => void;
  onResolveSharedBuffer: (entry: SharedTrackEntry) => Promise<AudioBuffer | null>;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject) => void;
  onRegisterAudioFile?: (file: File) => Promise<{ entry: SharedTrackEntry; buffer: AudioBuffer }>;
  onRegisterRecordedBuffer?: (blobId: string, name: string, buffer: AudioBuffer) => Promise<boolean>;
  onImmediatePersistSession?: (snapshot?: StudioProject) => void;
  onRegisterPendingFinalize?: (promise: Promise<unknown>) => void;
  savedRecordings?: SavedRecordingItem[];
  playingRecordingId?: string | null;
  onTogglePlayRecording?: (item: SavedRecordingItem) => void;
  onDownloadRecordingWav?: (item: SavedRecordingItem) => void;
  onDeleteRecording?: (item: SavedRecordingItem) => void;
  onExplodeTrackToStems?: (entry: SharedTrackEntry) => Promise<void>;
  onExportWav?: () => Promise<void>;
  onActiveSectionChange?: (sectionLabel: string) => void;
  focusRequest?: { nonce: number; rackTab: RackTab; trackId?: string } | null;
}

type RackTab = 'drums' | 'synth' | 'vocal' | 'livefx';

const DEFAULT_PIXELS_PER_SEC = 48;
const MIN_PIXELS_PER_SEC = 12;
const MAX_PIXELS_PER_SEC = 240;
const LOOKAHEAD_SEC = 0.11;

const ClipWaveformBars: React.FC<{
  clip: AudioClip;
  color: string;
  bpm: number;
  audioBuffer?: AudioBuffer;
}> = React.memo(({ clip, color, bpm, audioBuffer }) => {
  const resolvedPeaks = React.useMemo(() => {
    if (clip.audioBlobId && audioBuffer) {
      return clip.peaks;
    }
    if (clip.drumPattern) {
      return computeDrumClipPeaks(
        clip.drumPattern,
        clip.durationSec,
        bpm,
        clip.drumRowVolumes,
        clip.drumRowMuted,
        240
      );
    }
    if (clip.synthNotes && clip.synthNotes.length > 0) {
      return computeSynthClipPeaks(clip.synthNotes, clip.durationSec, 240);
    }
    return clip.peaks;
  }, [
    clip.audioBlobId,
    clip.peaks,
    clip.drumPattern,
    clip.durationSec,
    clip.drumRowVolumes,
    clip.drumRowMuted,
    clip.synthNotes,
    bpm,
    audioBuffer,
  ]);

  return (
    <div className="flex-1 min-h-0 px-1 py-1 relative flex items-center overflow-hidden pointer-events-none">
      <WaveformCanvas
        peaks={resolvedPeaks}
        audioBuffer={audioBuffer}
        offsetSec={clip.offsetSec}
        durationSec={clip.durationSec}
        color={color}
        fillOpacity={0.94}
        baselineColor={`${color}80`}
        barWidth={2}
        barGap={1}
        className="w-full h-full"
      />
    </div>
  );
});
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
  onOpenSaveModal,
  onResolveSharedBuffer,
  onUpdateProject,
  onRegisterAudioFile,
  onRegisterRecordedBuffer,
  onImmediatePersistSession,
  onRegisterPendingFinalize,
  savedRecordings = [],
  playingRecordingId = null,
  onTogglePlayRecording,
  onDownloadRecordingWav,
  onDeleteRecording,
  onExplodeTrackToStems,
  onExportWav,
  onActiveSectionChange,
  focusRequest,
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
  const rackSectionRef = useRef<HTMLDivElement | null>(null);
  const [pixelsPerSec, setPixelsPerSec] = useState<number>(DEFAULT_PIXELS_PER_SEC);
  const pixelsPerSecRef = useRef<number>(DEFAULT_PIXELS_PER_SEC);
  pixelsPerSecRef.current = pixelsPerSec;
  const [isExporting, setIsExporting] = useState(false);
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [splitPopoverOpen, setSplitPopoverOpen] = useState(false);
  const [splitInputSec, setSplitInputSec] = useState<string>('0');
  const [newTrackModalOpen, setNewTrackModalOpen] = useState(false);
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
  const [recordFeedback, setRecordFeedback] = useState<string | null>(null);
  const [micInputs, setMicInputs] = useState<AudioInputOption[]>([]);
  const [selectedMicDeviceId, setSelectedMicDeviceId] = useState<string>('auto');
  const [rawMicMode, setRawMicMode] = useState<boolean>(false);
  const [activeMicLabel, setActiveMicLabel] = useState<string>('');
  const [usingBluetoothMic, setUsingBluetoothMic] = useState<boolean>(false);
  const [pendingDelete, setPendingDelete] = useState<
    | { kind: 'track'; trackId: string; name: string }
    | { kind: 'clip'; trackId: string; clipId: string; name: string }
    | null
  >(null);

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
  const mobileTimelineContainerRef = useRef<HTMLDivElement | null>(null);
  const mobileRulerInnerRef = useRef<HTMLDivElement | null>(null);
  const mobileRulerScrollRef = useRef<HTMLDivElement | null>(null);
  const mobileLaneScrollRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const isProgrammaticMobileScrollRef = useRef(false);
  const manualTimelineScrollUntilRef = useRef(0);
  const pendingZoomAnchorRef = useRef<{
    anchorSec: number;
    viewportOffsetPx: number;
    isMobile: boolean;
  } | null>(null);
  const desktopPlayheadRef = useRef<HTMLDivElement | null>(null);
  const desktopRulerPlayheadRef = useRef<HTMLDivElement | null>(null);
  const mobileRulerPlayheadRef = useRef<HTMLDivElement | null>(null);
  const mobileLanePlayheadRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const splitPopoverRef = useRef<HTMLDivElement | null>(null);

  // Scheduled playback sources
  const activeNodesRef = useRef<{
    sources: AudioBufferSourceNode[];
    trackGains: Map<string, { gain: GainNode; pan: StereoPannerNode; panned: boolean }>;
    drumBuses: Map<string, DrumMasterBus>;
  }>({
    sources: [],
    trackGains: new Map(),
    drumBuses: new Map(),
  });
  const lastDropScheduledBarRef = useRef<Map<string, number>>(new Map());
  const nextStepToScheduleRef = useRef<number>(0);
  const scheduledSynthNotesRef = useRef<Set<string>>(new Set());

  // Mic capture & dual MediaRecorder refs (raw hardware mic + post-FX safety backup)
  const micStreamRef = useRef<MediaStream | null>(null);
  const micSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const micPreampRef = useRef<GainNode | null>(null);
  const silentSinkRef = useRef<GainNode | null>(null);
  const mediaDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaRecBlobsRef = useRef<Blob[]>([]);
  const rawMicRecorderRef = useRef<MediaRecorder | null>(null);
  const rawMicBlobsRef = useRef<Blob[]>([]);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const micMeterScratchRef = useRef<Float32Array<ArrayBuffer> | null>(null);
  const micMonitorGainRef = useRef<GainNode | null>(null);
  const vocalChainRef = useRef<VocalChainController | null>(null);
  const autoPitchNodeRef = useRef<AudioWorkletNode | null>(null);
  const recorderProcRef = useRef<ScriptProcessorNode | null>(null);
  const recordedChunksRef = useRef<Float32Array[]>([]);
  const recordStartSecRef = useRef<number>(0);
  const recordedMidiNotesRef = useRef<SynthNoteEvent[]>([]);
  const recordingTargetTrackIdRef = useRef<string>('');
  const flushHeldSynthNotesRef = useRef<(() => void) | null>(null);
  const finalizeRecordingRef = useRef<(() => Promise<void>) | null>(null);
  const micMonitorRef = useRef(micMonitor);
  micMonitorRef.current = micMonitor;

  const applyPlayheadTransforms = useCallback((sec: number) => {
    const t = `translateX(${sec * pixelsPerSecRef.current}px)`;
    if (desktopPlayheadRef.current) desktopPlayheadRef.current.style.transform = t;
    if (desktopRulerPlayheadRef.current) desktopRulerPlayheadRef.current.style.transform = t;
    if (mobileRulerPlayheadRef.current) mobileRulerPlayheadRef.current.style.transform = t;
    mobileLanePlayheadRefs.current.forEach((el) => {
      el.style.transform = t;
    });
  }, []);

  const zoomTimelineTo = useCallback(
    (nextPxRaw: number, focalClientX?: number, preferMobile?: boolean) => {
      const clamped = Math.max(
        MIN_PIXELS_PER_SEC,
        Math.min(MAX_PIXELS_PER_SEC, Math.round(nextPxRaw * 10) / 10)
      );
      const prevPx = pixelsPerSecRef.current;
      if (Math.abs(clamped - prevPx) < 0.2) return;

      const desktopScroller = desktopTimelineScrollRef.current;
      const mobileRuler = mobileRulerScrollRef.current;
      const useMobile =
        preferMobile !== undefined
          ? preferMobile
          : !desktopScroller || desktopScroller.clientWidth === 0;

      let anchorSec = playheadRef.current;
      let viewportOffsetPx = 120;

      if (!useMobile && desktopScroller && desktopScroller.clientWidth > 0) {
        const headerW = desktopStickyHeaderRef.current?.offsetWidth || 288;
        const laneW = Math.max(120, desktopScroller.clientWidth - headerW);
        const rect = desktopScroller.getBoundingClientRect();
        if (typeof focalClientX === 'number') {
          viewportOffsetPx = Math.max(0, Math.min(laneW, focalClientX - rect.left - headerW));
        } else {
          const playheadViewportX = playheadRef.current * prevPx - desktopScroller.scrollLeft;
          viewportOffsetPx =
            playheadViewportX >= 0 && playheadViewportX <= laneW ? playheadViewportX : laneW * 0.35;
        }
        anchorSec = Math.max(0, (desktopScroller.scrollLeft + viewportOffsetPx) / prevPx);
      } else if (mobileRuler && mobileRuler.clientWidth > 0) {
        const laneW = mobileRuler.clientWidth;
        const rect = mobileRuler.getBoundingClientRect();
        if (typeof focalClientX === 'number') {
          viewportOffsetPx = Math.max(0, Math.min(laneW, focalClientX - rect.left));
        } else {
          const playheadViewportX = playheadRef.current * prevPx - mobileRuler.scrollLeft;
          viewportOffsetPx =
            playheadViewportX >= 0 && playheadViewportX <= laneW ? playheadViewportX : laneW * 0.35;
        }
        anchorSec = Math.max(0, (mobileRuler.scrollLeft + viewportOffsetPx) / prevPx);
      }

      manualTimelineScrollUntilRef.current = performance.now() + 1800;
      pendingZoomAnchorRef.current = { anchorSec, viewportOffsetPx, isMobile: useMobile };
      pixelsPerSecRef.current = clamped;
      setPixelsPerSec(clamped);
    },
    []
  );

  useLayoutEffect(() => {
    applyPlayheadTransforms(playheadRef.current);
    const anchor = pendingZoomAnchorRef.current;
    if (!anchor) return;
    pendingZoomAnchorRef.current = null;
    const desiredScroll = Math.max(0, anchor.anchorSec * pixelsPerSec - anchor.viewportOffsetPx);

    const desktopScroller = desktopTimelineScrollRef.current;
    if (!anchor.isMobile && desktopScroller && desktopScroller.clientWidth > 0) {
      const maxScroll = Math.max(0, desktopScroller.scrollWidth - desktopScroller.clientWidth);
      desktopScroller.scrollLeft = Math.min(maxScroll, desiredScroll);
    }

    const mobileRuler = mobileRulerScrollRef.current;
    if (mobileRuler && mobileRuler.clientWidth > 0) {
      const maxScroll = Math.max(0, mobileRuler.scrollWidth - mobileRuler.clientWidth);
      const clampedScroll = Math.min(maxScroll, desiredScroll);
      isProgrammaticMobileScrollRef.current = true;
      try {
        mobileRuler.scrollLeft = clampedScroll;
        mobileLaneScrollRefs.current.forEach((el) => {
          el.scrollLeft = clampedScroll;
        });
      } finally {
        isProgrammaticMobileScrollRef.current = false;
      }
    }
  }, [pixelsPerSec, applyPlayheadTransforms]);

  useEffect(() => {
    const el = desktopTimelineScrollRef.current;
    if (!el) return;
    let pinchStartDist = 0;
    let pinchStartPx = DEFAULT_PIXELS_PER_SEC;

    const getTouchDistAndMidX = (t1: Touch, t2: Touch) => ({
      dist: Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY),
      midX: (t1.clientX + t2.clientX) * 0.5,
    });

    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey && !e.altKey) return;
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.0045);
      zoomTimelineTo(pixelsPerSecRef.current * factor, e.clientX, false);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        const { dist } = getTouchDistAndMidX(e.touches[0], e.touches[1]);
        pinchStartDist = Math.max(12, dist);
        pinchStartPx = pixelsPerSecRef.current;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      e.preventDefault();
      const { dist, midX } = getTouchDistAndMidX(e.touches[0], e.touches[1]);
      if (pinchStartDist <= 0) {
        pinchStartDist = Math.max(12, dist);
        pinchStartPx = pixelsPerSecRef.current;
        return;
      }
      zoomTimelineTo(pinchStartPx * (dist / pinchStartDist), midX, false);
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        pinchStartDist = 0;
      }
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('touchstart', onTouchStart, { passive: false });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [zoomTimelineTo]);

  useEffect(() => {
    const el = mobileTimelineContainerRef.current;
    if (!el) return;
    let pinchStartDist = 0;
    let pinchStartPx = DEFAULT_PIXELS_PER_SEC;

    const getTouchDistAndMidX = (t1: Touch, t2: Touch) => ({
      dist: Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY),
      midX: (t1.clientX + t2.clientX) * 0.5,
    });

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        const { dist } = getTouchDistAndMidX(e.touches[0], e.touches[1]);
        pinchStartDist = Math.max(12, dist);
        pinchStartPx = pixelsPerSecRef.current;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      e.preventDefault();
      const { dist, midX } = getTouchDistAndMidX(e.touches[0], e.touches[1]);
      if (pinchStartDist <= 0) {
        pinchStartDist = Math.max(12, dist);
        pinchStartPx = pixelsPerSecRef.current;
        return;
      }
      const scale = dist / pinchStartDist;
      zoomTimelineTo(pinchStartPx * scale, midX, true);
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        pinchStartDist = 0;
      }
    };

    el.addEventListener('touchstart', onTouchStart, { passive: false });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [zoomTimelineTo]);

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
    const playheadPx = sec * pixelsPerSecRef.current;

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

  useEffect(() => {
    if (!onActiveSectionChange) return;
    const rackLabels: Record<RackTab, string> = {
      drums: 'Studio · Beats',
      synth: 'Studio · Piano',
      vocal: 'Studio · Vocals',
      livefx: 'Studio · Live FX',
    };
    onActiveSectionChange(rackLabels[rackTab] || 'Studio');
  }, [rackTab, onActiveSectionChange]);

  useEffect(() => {
    if (!focusRequest) return;
    setRackTab(focusRequest.rackTab);
    if (focusRequest.trackId && project.tracks.some((t) => t.id === focusRequest.trackId)) {
      setSelectedTrackId(focusRequest.trackId);
    }
    const scrollTimer = window.setTimeout(() => {
      if (!focusRequest.trackId) {
        rackSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }, 60);
    return () => window.clearTimeout(scrollTimer);
  }, [focusRequest, project.tracks]);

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
      if (nowMs - lastDraw >= 45) {
        lastDraw = nowMs;
        if (micAnalyserRef.current) {
          const needed = micAnalyserRef.current.fftSize;
          if (!micMeterScratchRef.current || micMeterScratchRef.current.length !== needed) {
            micMeterScratchRef.current = new Float32Array(needed);
          }
          const data = micMeterScratchRef.current;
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

  const disableMic = useCallback(() => {
    try {
      if (rawMicRecorderRef.current && rawMicRecorderRef.current.state !== 'inactive') {
        rawMicRecorderRef.current.stop();
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      micStreamRef.current?.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      micSourceRef.current?.disconnect();
      micPreampRef.current?.disconnect();
      recorderProcRef.current?.disconnect();
      silentSinkRef.current?.disconnect();
      mediaDestRef.current?.disconnect();
      vocalChainRef.current?.dispose();
    } catch {
      // ignore
    }
    rawMicRecorderRef.current = null;
    mediaRecorderRef.current = null;
    mediaDestRef.current = null;
    micStreamRef.current = null;
    micSourceRef.current = null;
    micPreampRef.current = null;
    micAnalyserRef.current = null;
    silentSinkRef.current = null;
    recorderProcRef.current = null;
    vocalChainRef.current = null;
    autoPitchNodeRef.current = null;
    setMicActive(false);
    setActiveMicLabel('');
    setUsingBluetoothMic(false);
    setDetectedPitchLabel('');
  }, []);

  const enableMic = useCallback(async (overrideDeviceId?: string, overrideRawMode?: boolean): Promise<boolean> => {
    setMicError(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setMicError('Microphone access is unavailable in this browser/context.');
      setMicActive(false);
      return false;
    }
    if (micStreamRef.current) {
      disableMic();
    }
    try {
      const acquired = await acquireSafeMicStream({
        preferredDeviceId: overrideDeviceId ?? selectedMicDeviceId,
        rawMode: overrideRawMode ?? rawMicMode,
      });
      const stream = acquired.stream;
      micStreamRef.current = stream;
      setMicInputs(acquired.inputs);
      setActiveMicLabel(acquired.activeLabel);
      setUsingBluetoothMic(acquired.usedBluetoothMic);

      // Re-resume AudioContext AFTER getUserMedia() so EarPods/mobile audio output never goes silent!
      const ctx = await audioHub.forceResumeContext();

      // If Bluetooth/headset disconnects mid-recording, immediately save whatever audio was captured
      const liveTrack = stream.getAudioTracks()[0];
      if (liveTrack) {
        liveTrack.onended = () => {
          if (isRecordingRef.current) {
            void finalizeRecordingRef.current?.();
          }
          setMicActive(false);
          setActiveMicLabel('');
          setUsingBluetoothMic(false);
          setMicError('Microphone disconnected (Bluetooth/headset changed). Any captured audio was saved.');
        };
      }

      if (acquired.switchedAwayFromBluetooth) {
        setRecordFeedback('Bluetooth-safe mode: using built-in mic so your EarPods stay in full stereo!');
        window.setTimeout(() => setRecordFeedback(null), 4500);
      }

      const vocalTrack =
        projectRef.current.tracks.find((t) => t.armed && t.type === 'mic') ||
        projectRef.current.tracks.find((t) => t.id === selectedTrackId && t.type === 'mic') ||
        projectRef.current.tracks.find((t) => t.type === 'mic');

      const autoPitchEnabled = Boolean(vocalTrack?.autoPitch?.enabled);
      const needsLiveFxGraph = micMonitor || autoPitchEnabled;

      // CRITICAL: Only bind the mic MediaStream onto the playback AudioContext when live
      // monitoring or AutoPitch is explicitly enabled. Leaving audioHub.getContext() completely
      // decoupled prevents Android Chrome / iOS Safari / Bluetooth from freezing or silencing
      // the playing song when pressing Record!
      if (needsLiveFxGraph) {
        const src = ctx.createMediaStreamSource(stream);
        micSourceRef.current = src;

        const micPreampGain = ctx.createGain();
        micPreampGain.gain.value = 1.0;
        micPreampRef.current = micPreampGain;

        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        micAnalyserRef.current = analyser;

        src.connect(micPreampGain);
        micPreampGain.connect(analyser);

        let apNode: AudioWorkletNode | null = null;
        if (autoPitchEnabled) {
          try {
            await ensureAutoPitchWorklet(ctx);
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
        }

        const chain = buildVocalFxChain(ctx, vocalTrack?.vocalFx || 'studio-clean', apNode);
        vocalChainRef.current = chain;
        if (vocalTrack && apNode) {
          chain.updateAutoPitch(
            vocalTrack.autoPitch,
            projectRef.current.musicalKey,
            projectRef.current.musicalScale
          );
        }

        const monGain = ctx.createGain();
        monGain.gain.value = micMonitor ? 0.85 : 0;
        micMonitorGainRef.current = monGain;

        micPreampGain.connect(chain.input);
        chain.output.connect(monGain);
        monGain.connect(audioHub.getMasterInput());

        if (autoPitchEnabled) {
          const mediaDest = ctx.createMediaStreamDestination();
          mediaDestRef.current = mediaDest;
          chain.output.connect(mediaDest);
        }
      }

      setMicActive(true);
      return true;
    } catch (err) {
      setMicError(err instanceof Error ? err.message : 'Microphone permission denied.');
      setMicActive(false);
      return false;
    }
  }, [disableMic, micMonitor, rawMicMode, selectedMicDeviceId, selectedTrackId]);

  useEffect(() => {
    return () => {
      disableMic();
    };
  }, [disableMic]);

  // Live track volume / pan / mute / solo updates while playing
  // Solo imported audio tracks run at exact unity 1.0 (0 dB loss); multi-track mixes use 0.9 headroom
  useEffect(() => {
    const hasSolo = project.tracks.some((t) => t.solo);
    const audibleTracks = project.tracks.filter((t) => (hasSolo ? t.solo : !t.muted));
    const singleAudioMode =
      audibleTracks.filter((t) => t.clips.length > 0 || (t.type === 'drums')).length === 1 &&
      audibleTracks.some((t) => t.type === 'audio' && t.clips.length > 0);
    const ctx = audioHub.getContext();
    const masterIn = audioHub.getMasterInput();
    project.tracks.forEach((tr) => {
      let nodes = activeNodesRef.current.trackGains.get(tr.id);
      const shouldPan = Math.abs(tr.pan) >= 0.005;
      if (!nodes && isPlayingRef.current) {
        const g = ctx.createGain();
        const p = ctx.createStereoPanner();
        g.gain.value = 0;
        p.pan.value = tr.pan;
        if (shouldPan) {
          g.connect(p);
          p.connect(masterIn);
        } else {
          g.connect(masterIn);
        }
        nodes = { gain: g, pan: p, panned: shouldPan };
        activeNodesRef.current.trackGains.set(tr.id, nodes);
        if (tr.type === 'drums' && !activeNodesRef.current.drumBuses.has(tr.id)) {
          activeNodesRef.current.drumBuses.set(tr.id, createDrumMasterBus(ctx, g));
        }
      }
      if (!nodes) return;
      const audible = hasSolo ? tr.solo : !tr.muted;
      const headroom = singleAudioMode && tr.type === 'audio' ? SINGLE_SONG_UNITY_GAIN : CHANNEL_HEADROOM_GAIN;
      nodes.gain.gain.setTargetAtTime(audible ? tr.volume * headroom : 0, ctx.currentTime, 0.02);
      if (shouldPan !== nodes.panned) {
        try {
          nodes.gain.disconnect();
        } catch {
          // ignore
        }
        if (shouldPan) {
          nodes.gain.connect(nodes.pan);
          nodes.pan.connect(masterIn);
        } else {
          try {
            nodes.pan.disconnect();
          } catch {
            // ignore
          }
          nodes.gain.connect(masterIn);
        }
        nodes.panned = shouldPan;
      }
      nodes.pan.pan.setTargetAtTime(tr.pan, ctx.currentTime, 0.02);
    });
  }, [project.tracks]);

  const stopScheduledAudio = useCallback(() => {
    const ctx = audioHub.getContext();
    const now = ctx.currentTime;
    const isRunning = ctx.state === 'running';
    const sourcesToStop = activeNodesRef.current.sources;
    const oldGains = Array.from(activeNodesRef.current.trackGains.values());
    const oldBuses = Array.from(activeNodesRef.current.drumBuses.values());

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
      window.setTimeout(() => {
        oldBuses.forEach((b) => b.dispose());
      }, 24);
    } else {
      sourcesToStop.forEach((s) => {
        try {
          s.stop();
          s.disconnect();
        } catch {
          // ignore
        }
      });
      oldBuses.forEach((b) => b.dispose());
    }
    activeNodesRef.current.sources = [];
    activeNodesRef.current.trackGains.clear();
    activeNodesRef.current.drumBuses.clear();
    lastDropScheduledBarRef.current.clear();
  }, []);

  const scheduleAudioClipsFrom = useCallback(
    (startOffsetSec: number) => {
      stopScheduledAudio();
      const ctx = audioHub.getContext();
      const masterIn = audioHub.getMasterInput();
      const proj = projectRef.current;
      const hasSolo = proj.tracks.some((t) => t.solo);
      const audibleTracks = proj.tracks.filter((t) => (hasSolo ? t.solo : !t.muted));
      const singleAudioMode =
        audibleTracks.filter((t) => t.clips.length > 0).length === 1 &&
        audibleTracks.some((t) => t.type === 'audio' && t.clips.length > 0);
      const now = ctx.currentTime;

      proj.tracks.forEach((track) => {
        const tGain = ctx.createGain();
        const audible = hasSolo ? track.solo : !track.muted;
        const headroom = singleAudioMode && track.type === 'audio' ? SINGLE_SONG_UNITY_GAIN : CHANNEL_HEADROOM_GAIN;
        const targetVol = audible ? track.volume * headroom : 0;
        // Brief 5ms fade-in prevents zero-crossing pops when jumping into the middle of an audio waveform
        tGain.gain.setValueAtTime(0, now);
        tGain.gain.linearRampToValueAtTime(targetVol, now + 0.005);
        const tPan = ctx.createStereoPanner();
        tPan.pan.value = track.pan;
        const shouldPan = Math.abs(track.pan) >= 0.005;
        if (shouldPan) {
          tGain.connect(tPan);
          tPan.connect(masterIn);
        } else {
          tGain.connect(masterIn);
        }
        activeNodesRef.current.trackGains.set(track.id, { gain: tGain, pan: tPan, panned: shouldPan });

        if (track.type === 'drums') {
          activeNodesRef.current.drumBuses.set(track.id, createDrumMasterBus(ctx, tGain));
        }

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
    const barSecLocal = (60 / Math.max(40, proj.bpm)) * 4;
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
          const patternToUse = activeClip?.drumPattern || null;
          if (!patternToUse) return;
          const kit = activeClip?.drumKit || track.drumKit;
          const swing = activeClip?.drumSwing ?? track.drumSwing;
          const rowVols = activeClip?.drumRowVolumes ?? track.drumRowVolumes;
          const rowMuted = activeClip?.drumRowMuted ?? track.drumRowMuted;
          const hatRolls = activeClip?.drumHatRolls || track.drumHatRolls;
          const stepVelocities = activeClip?.drumStepVelocities || track.drumStepVelocities;
          const glideSteps = activeClip?.drum808GlideSteps || track.drum808GlideSteps;
          const dropFxEnabled = activeClip?.drumDropFxEnabled ?? track.drumDropFxEnabled ?? false;
          const swingDelay = stepInBar % 2 === 1 ? swing * stepSec : 0;
          const gNode = activeNodesRef.current.trackGains.get(track.id)?.gain || masterIn;
          const drumBus = activeNodesRef.current.drumBuses.get(track.id);

          const wrappedBarNum = Math.floor(wrappedStepTimelineSec / barSec + 0.001);
          const globalBarNum = Math.floor(stepTimelineSec / barSec + 0.001);
          if (
            dropFxEnabled &&
            stepInBar === 14 &&
            (wrappedBarNum + 1) % 4 === 0 &&
            lastDropScheduledBarRef.current.get(track.id) !== globalBarNum
          ) {
            lastDropScheduledBarRef.current.set(track.id, globalBarNum);
            drumBus?.scheduleTapeStopDropAt(Math.max(ctx.currentTime + 0.01, exactBaseCtxTime + stepSec * 2), stepSec);
          }

          DRUM_ROWS.forEach((row) => {
            if (rowMuted?.[row.id]) return;
            if (patternToUse[row.id]?.[stepInBar]) {
              const stepVelMod = stepVelocities?.[row.id]?.[stepInBar] ?? 1;
              const vel = 0.88 * (rowVols?.[row.id] ?? 1) * stepVelMod;
              triggerDrumHit(
                ctx,
                gNode,
                row.id,
                kit,
                Math.max(ctx.currentTime + 0.002, exactBaseCtxTime + swingDelay),
                vel,
                {
                  bus: drumBus,
                  glideSemitones: row.id === '808' ? (glideSteps?.[stepInBar] ?? 0) : 0,
                  hihatRoll: row.id === 'hihat' && Boolean(hatRolls?.[stepInBar]),
                  stepSec,
                }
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
            const patternToUse = activeClip?.drumPattern || null;
            if (!patternToUse) return;

            const kit = activeClip?.drumKit || track.drumKit;
            const swing = activeClip?.drumSwing ?? track.drumSwing;
            const rowVols = activeClip?.drumRowVolumes ?? track.drumRowVolumes;
            const rowMuted = activeClip?.drumRowMuted ?? track.drumRowMuted;
            const hatRolls = activeClip?.drumHatRolls || track.drumHatRolls;
            const stepVelocities = activeClip?.drumStepVelocities || track.drumStepVelocities;
            const glideSteps = activeClip?.drum808GlideSteps || track.drum808GlideSteps;
            const dropFxEnabled = activeClip?.drumDropFxEnabled ?? track.drumDropFxEnabled ?? false;
            const swingDelay = stepInBar % 2 === 1 ? swing * stepSec : 0;
            const gNode = activeNodesRef.current.trackGains.get(track.id)?.gain || masterIn;
            const drumBus = activeNodesRef.current.drumBuses.get(track.id);

            const globalBarNum = Math.floor(globalStep / 16);
            if (
              dropFxEnabled &&
              stepInBar === 14 &&
              (globalBarNum + 1) % 4 === 0 &&
              lastDropScheduledBarRef.current.get(track.id) !== globalBarNum
            ) {
              lastDropScheduledBarRef.current.set(track.id, globalBarNum);
              drumBus?.scheduleTapeStopDropAt(Math.max(ctx.currentTime + 0.01, exactBaseCtxTime + stepSec * 2), stepSec);
            }

            DRUM_ROWS.forEach((row) => {
              if (rowMuted?.[row.id]) return;
              if (patternToUse[row.id]?.[stepInBar]) {
                const stepVelMod = stepVelocities?.[row.id]?.[stepInBar] ?? 1;
                const vel = 0.88 * (rowVols?.[row.id] ?? 1) * stepVelMod;
                triggerDrumHit(
                  ctx,
                  gNode,
                  row.id,
                  kit,
                  Math.max(ctx.currentTime + 0.002, exactBaseCtxTime + swingDelay),
                  vel,
                  {
                    bus: drumBus,
                    glideSemitones: row.id === '808' ? (glideSteps?.[stepInBar] ?? 0) : 0,
                    hihatRoll: row.id === 'hihat' && Boolean(hatRolls?.[stepInBar]),
                    stepSec,
                  }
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

  const renderPlayheadFrame = useCallback(
    (nowMs: number) => {
      if (!isPlayingRef.current || !isVisibleRef.current) {
        rafRef.current = null;
        return;
      }
      if (!isScrubbingRef.current) {
        const ctx = audioHub.getContext();
        const sec = Math.max(0, ctx.currentTime - audioAnchorCtxTimeRef.current);
        playheadRef.current = sec;
        applyPlayheadTransforms(sec);
        followPlayheadInScrollView(sec);

        const sSec = 60 / Math.max(40, projectRef.current.bpm) / 4;
        const stepInBar = ((Math.floor((sec + 0.004) / sSec) % 16) + 16) % 16;
        if (stepInBar !== lastUiStepRef.current) {
          lastUiStepRef.current = stepInBar;
          setActiveStep(stepInBar);
        }

        if (nowMs - lastUiSyncMsRef.current >= 60) {
          lastUiSyncMsRef.current = nowMs;
          setPlayheadSec(sec);
        }
      }
      rafRef.current = requestAnimationFrame(renderPlayheadFrame);
    },
    [applyPlayheadTransforms, followPlayheadInScrollView]
  );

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

    // Single clean Web Audio look-ahead timer for Beat Maker + Synth MIDI (low CPU, zero drift)
    runAudioLookahead();
    schedulerIntervalRef.current = window.setInterval(runAudioLookahead, 25);

    if (isVisibleRef.current) {
      rafRef.current = requestAnimationFrame(renderPlayheadFrame);
    }
  }, [renderPlayheadFrame, runAudioLookahead, stopPlaybackTimers]);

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
      rafRef.current = requestAnimationFrame(renderPlayheadFrame);
    }
  }, [isVisible, applyPlayheadTransforms, followPlayheadInScrollView, renderPlayheadFrame]);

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
        return Math.max(0, Math.min(getTimelineMaxSec(), x / pixelsPerSecRef.current));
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
    if (!isRecordingRef.current) return;
    const targetTrackId = recordingTargetTrackIdRef.current;
    const targetTrack =
      projectRef.current.tracks.find((t) => t.id === targetTrackId) ||
      projectRef.current.tracks.find((t) => t.armed) ||
      projectRef.current.tracks.find((t) => t.id === selectedTrackId) ||
      projectRef.current.tracks[0];

    if (targetTrack?.type === 'synth') {
      flushHeldSynthNotesRef.current?.();
    }

    isRecordingRef.current = false;
    setIsRecording(false);

    const finalizePromise = (async () => {
      // Stop BOTH raw hardware MediaRecorder and post-FX MediaRecorder cleanly
      const rawMr = rawMicRecorderRef.current;
      rawMicRecorderRef.current = null;
      const fxMr = mediaRecorderRef.current;
      mediaRecorderRef.current = null;
      await Promise.all([stopMediaRecorderSafely(rawMr), stopMediaRecorderSafely(fxMr)]);

      if (!targetTrack) return;

      const startSec = Math.max(0, recordStartSecRef.current - projectRef.current.micLatencyMs / 1000);

      if (targetTrack.type === 'synth') {
        const notes = [...recordedMidiNotesRef.current];
        recordedMidiNotesRef.current = [];
        if (notes.length === 0) {
          setRecordFeedback('Play keys on the Piano while Rec is active to capture a Synth Take.');
          window.setTimeout(() => setRecordFeedback(null), 3500);
          return;
        }
        const maxEnd = Math.max(...notes.map((n) => n.startSec + n.durationSec), 1.5);
        const takeName = `Piano Take ${targetTrack.clips.length + 1}`;
        const clip: AudioClip = {
          id: makeId('clp'),
          name: takeName,
          startSec,
          offsetSec: 0,
          durationSec: maxEnd,
          sourceDurationSec: maxEnd,
          peaks: computeSynthClipPeaks(notes, maxEnd, 192),
          synthNotes: notes,
          synthPreset: targetTrack.synthPreset,
        };
        const nextTracks = projectRef.current.tracks.map((t) =>
          t.id === targetTrack.id ? { ...t, clips: [...t.clips, clip] } : t
        );
        const nextProj = { ...projectRef.current, tracks: nextTracks, updatedAt: Date.now() };
        projectRef.current = nextProj;
        onUpdateProject((prev) => ({
          ...prev,
          tracks: prev.tracks.map((t) =>
            t.id === targetTrack.id ? { ...t, clips: [...t.clips, clip] } : t
          ),
        }));
        onImmediatePersistSession?.(nextProj);
        setSelectedClipRef({ trackId: targetTrack.id, clipId: clip.id });
        setRecordFeedback(`✓ ${takeName} saved to "${targetTrack.name}".`);
        window.setTimeout(() => setRecordFeedback(null), 3500);
        return;
      }

      const chunks = recordedChunksRef.current;
      recordedChunksRef.current = [];
      const fxBlobs = mediaRecBlobsRef.current;
      mediaRecBlobsRef.current = [];
      const rawMicBlobs = rawMicBlobsRef.current;
      rawMicBlobsRef.current = [];

      const ctx = await audioHub.forceResumeContext();
      const preferPostFx = Boolean(targetTrack.autoPitch?.enabled && fxBlobs.length > 0);
      const { buffer: rawResolvedBuf, usedRawFallback } = await resolveBestRecordedBuffer({
        ctx,
        rawMicBlobs,
        pcmChunks: chunks,
        fxBlobs,
        preferPostFx,
      });

      if (!rawResolvedBuf || rawResolvedBuf.length < 256) {
        setRecordFeedback('No mic signal captured — check mic selection (or try built-in mic with EarPods) and speak/sing while Rec is active.');
        window.setTimeout(() => setRecordFeedback(null), 4500);
        return;
      }

      let audioBuf = rawResolvedBuf;
      let bakedFxOnFallback = false;
      if (usedRawFallback && targetTrack.vocalFx && targetTrack.vocalFx !== 'studio-clean') {
        const fxRendered = await renderOfflineVocalFx(rawResolvedBuf, targetTrack.vocalFx);
        audioBuf = fxRendered;
        bakedFxOnFallback = fxRendered !== rawResolvedBuf;
      }

      const blobId = makeId('aud');
      audioBufferMap.current.set(blobId, audioBuf);
      const takeName = `Vocal Take ${targetTrack.clips.length + 1}`;
      const clip: AudioClip = {
        id: makeId('clp'),
        name: takeName,
        startSec,
        offsetSec: 0,
        durationSec: audioBuf.duration,
        sourceDurationSec: audioBuf.duration,
        audioBlobId: blobId,
        peaks: computeWaveformPeaks(audioBuf, 480),
      };

      const nextTracks = projectRef.current.tracks.map((t) =>
        t.id === targetTrack.id ? { ...t, muted: false, clips: [...t.clips, clip] } : t
      );
      const nextProj = { ...projectRef.current, tracks: nextTracks, updatedAt: Date.now() };
      projectRef.current = nextProj;

      onUpdateProject((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) =>
          t.id === targetTrack.id ? { ...t, muted: false, clips: [...t.clips, clip] } : t
        ),
      }));
      // Immediately flush clip metadata + audio link to IndexedDB & snapshot so recording is NEVER lost
      onImmediatePersistSession?.(nextProj);

      let savedToDisk = true;
      if (onRegisterRecordedBuffer) {
        savedToDisk = await onRegisterRecordedBuffer(blobId, takeName, audioBuf);
      }

      setSelectedClipRef({ trackId: targetTrack.id, clipId: clip.id });
      setMicError(null);
      if (!savedToDisk) {
        setRecordFeedback(`⚠ ${takeName} captured in session, but storage was full — click Export .WAV to keep it safe.`);
      } else if (usedRawFallback) {
        setRecordFeedback(
          bakedFxOnFallback
            ? `✓ ${takeName} saved with Vocal FX (direct mic backup) to "${targetTrack.name}".`
            : `✓ ${takeName} saved cleanly (direct mic backup) to "${targetTrack.name}".`
        );
      } else {
        setRecordFeedback(`✓ ${takeName} recorded and saved to "${targetTrack.name}".`);
      }
      window.setTimeout(() => setRecordFeedback(null), 4500);

      if (isPlayingRef.current) {
        scheduleAudioClipsFrom(playheadRef.current);
      }
      // Release mic hardware when not actively monitoring so mobile/Bluetooth EarPods
      // immediately return from HFP mono call mode to full-quality stereo A2DP playback!
      if (!micMonitorRef.current) {
        disableMic();
      }
    })();

    onRegisterPendingFinalize?.(finalizePromise);
    await finalizePromise;
  }, [audioBufferMap, disableMic, onImmediatePersistSession, onRegisterPendingFinalize, onRegisterRecordedBuffer, onUpdateProject, scheduleAudioClipsFrom, selectedTrackId]);

  finalizeRecordingRef.current = finalizeRecording;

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
      handlePause();
      return;
    }

    const armedTrack =
      projectRef.current.tracks.find((t) => t.armed) ||
      projectRef.current.tracks.find((t) => t.id === selectedTrackId);

    let targetTrack: StudioTrack | undefined;
    if (armedTrack?.type === 'synth') {
      targetTrack = armedTrack;
      setSelectedTrackId(armedTrack.id);
      setRackTab('synth');
    } else {
      targetTrack =
        (armedTrack?.type === 'mic' ? armedTrack : undefined) ||
        projectRef.current.tracks.find((t) => t.type === 'mic');

      if (!targetTrack) {
        const freshMic = createTrack('mic', projectRef.current.tracks.length, 'Lead Vocals');
        freshMic.armed = true;
        targetTrack = freshMic;
        const nextTracks = [
          ...projectRef.current.tracks.map((t) => ({ ...t, armed: false })),
          freshMic,
        ];
        projectRef.current = { ...projectRef.current, tracks: nextTracks };
        onUpdateProject((prev) => ({
          ...prev,
          tracks: [...prev.tracks.map((t) => ({ ...t, armed: false })), freshMic],
        }));
      } else if (!targetTrack.armed) {
        const targetId = targetTrack.id;
        const nextTracks = projectRef.current.tracks.map((t) => ({
          ...t,
          armed: t.id === targetId,
        }));
        projectRef.current = { ...projectRef.current, tracks: nextTracks };
        onUpdateProject((prev) => ({
          ...prev,
          tracks: prev.tracks.map((t) => ({ ...t, armed: t.id === targetId })),
        }));
      }

      setSelectedTrackId(targetTrack.id);
      setRackTab('vocal');

      const interruptedBefore = audioHub.getLastInterruptedAt();
      const wasPlayingBeforeMic = isPlayingRef.current;

      if (!micActive || !isMicStreamLive(micStreamRef.current)) {
        const micOk = await enableMic();
        if (!micOk) {
          setRecordFeedback('Microphone blocked — please allow mic permission to record vocals.');
          window.setTimeout(() => setRecordFeedback(null), 4000);
          return;
        }
      }
      // Guarantee AudioContext is running & clock advancing AFTER mic opens
      const postMicCtx = await audioHub.forceResumeContext();
      const wasInterrupted =
        audioHub.getLastInterruptedAt() > interruptedBefore ||
        postMicCtx.state !== 'running' ||
        activeNodesRef.current.sources.length === 0;

      recordingTargetTrackIdRef.current = targetTrack.id;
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
      mediaRecBlobsRef.current = [];
      rawMicBlobsRef.current = [];
      recordedMidiNotesRef.current = [];
      recordStartSecRef.current = playheadRef.current;

      // Single crystal-clear MediaRecorder directly on hardware mic stream (prevents mobile session resets/static)
      if (isMicStreamLive(micStreamRef.current)) {
        rawMicRecorderRef.current = createSafeMediaRecorder(micStreamRef.current!, (blob) => {
          rawMicBlobsRef.current.push(blob);
        });
      }
      // Only spin up the secondary post-FX MediaRecorder when AutoPitch is explicitly enabled
      if (targetTrack.autoPitch?.enabled && mediaDestRef.current?.stream) {
        mediaRecorderRef.current = createSafeMediaRecorder(mediaDestRef.current.stream, (blob) => {
          mediaRecBlobsRef.current.push(blob);
        });
      }

      isRecordingRef.current = true;
      setIsRecording(true);

      if (!wasPlayingBeforeMic) {
        isPlayingRef.current = true;
        setIsPlaying(true);
        scheduleAudioClipsFrom(playheadRef.current);
        startPlaybackLoop();
      } else if (wasInterrupted) {
        // Only re-schedule if Android/iOS actually interrupted the audio context during mic open
        audioAnchorCtxTimeRef.current = postMicCtx.currentTime - playheadRef.current;
        scheduleAudioClipsFrom(playheadRef.current);
      }
      return;
    }

    recordingTargetTrackIdRef.current = targetTrack.id;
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
    mediaRecBlobsRef.current = [];
    rawMicBlobsRef.current = [];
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
    handlePause,
    handleStop,
    micActive,
    onUpdateProject,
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

  const handleAddTrack = (
    type: TrackType,
    options?: { name?: string; patch?: Partial<StudioTrack>; rack?: RackTab }
  ) => {
    const baseTrack = createTrack(type, project.tracks.length, options?.name);
    const newTrack: StudioTrack = options?.patch
      ? { ...baseTrack, ...options.patch }
      : baseTrack;
    onUpdateProject((prev) => ({
      ...prev,
      tracks: [...prev.tracks.map((t) => ({ ...t, armed: false })), { ...newTrack, armed: true }],
    }));
    handleSelectTrack(newTrack);
    if (options?.rack) {
      setRackTab(options.rack);
    }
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
      peaks = computeWaveformPeaks(audioBuf, 480);
    }

    const hasExistingAudioClip = projectRef.current.tracks.some(
      (t) => (t.type === 'audio' || t.type === 'mic') && t.clips.some((c) => Boolean(c.audioBlobId))
    );
    const newTrack = createTrack('audio', project.tracks.length, trackTitle);
    newTrack.armed = false;
    newTrack.clips = [
      {
        id: makeId('clp'),
        name: file.name,
        startSec: hasExistingAudioClip ? playheadRef.current : 0,
        offsetSec: 0,
        durationSec: audioBuf.duration,
        sourceDurationSec: audioBuf.duration,
        audioBlobId: blobId,
        peaks,
      },
    ];

    const shouldAlsoLinkToStems = !projectRef.current.stemData?.audioBlobId;
    const stemUpdate = shouldAlsoLinkToStems
      ? (() => {
          const bpm = detectBpmFromBuffer(audioBuf);
          const { key, scale, chords } = analyzeChordsAndKey(audioBuf, bpm);
          return {
            ...projectRef.current.stemData,
            trackName: trackTitle,
            audioBlobId: blobId,
            detectedBpm: bpm,
            detectedKey: key,
            detectedScale: scale,
            chords,
          };
        })()
      : projectRef.current.stemData;

    const nextProj = {
      ...projectRef.current,
      updatedAt: Date.now(),
      tracks: [...projectRef.current.tracks, newTrack],
      stemData: stemUpdate,
    };
    projectRef.current = nextProj;
    onUpdateProject((prev) => ({
      ...prev,
      tracks: [...prev.tracks, newTrack],
      stemData: shouldAlsoLinkToStems ? stemUpdate : prev.stemData,
    }));
    onImmediatePersistSession?.(nextProj);
    setSelectedTrackId(newTrack.id);
    if (!hasExistingAudioClip) {
      seekToSec(0);
    }
  };

  const updateTrack = useCallback(
    (trackId: string, patch: Partial<StudioTrack>) => {
      onUpdateProject((prev) => {
        const nextTracks = prev.tracks.map((t) => {
          if (t.id !== trackId) return t;
          const updated = { ...t, ...patch };
          // Keep Beat Maker clips synced with live 16-step edits, swing, rolls, 808 glides, and per-row mix
          if (
            updated.type === 'drums' &&
            (patch.drumPattern ||
              patch.drumKit ||
              patch.drumPreset !== undefined ||
              patch.drumSwing !== undefined ||
              patch.drumRowVolumes ||
              patch.drumRowMuted ||
              patch.drumHatRolls ||
              patch.drumStepVelocities ||
              patch.drum808GlideSteps ||
              patch.drumDropFxEnabled !== undefined) &&
            updated.clips.length >= 1
          ) {
            updated.clips = updated.clips.map((c) =>
              c.drumPattern
                ? {
                    ...c,
                    peaks: computeDrumClipPeaks(
                      updated.drumPattern,
                      c.durationSec,
                      prev.bpm,
                      updated.drumRowVolumes,
                      updated.drumRowMuted,
                      192
                    ),
                    drumPattern: updated.drumPattern,
                    drumKit: updated.drumKit,
                    drumPreset: updated.drumPreset,
                    drumSwing: updated.drumSwing,
                    drumRowVolumes: updated.drumRowVolumes,
                    drumRowMuted: updated.drumRowMuted,
                    drumHatRolls: updated.drumHatRolls,
                    drumStepVelocities: updated.drumStepVelocities,
                    drum808GlideSteps: updated.drum808GlideSteps,
                    drumDropFxEnabled: updated.drumDropFxEnabled,
                  }
                : c
            );
          }
          // Keep Piano track clips synced when Synth Preset changes
          if (updated.type === 'synth' && patch.synthPreset && updated.clips.length >= 1) {
            updated.clips = updated.clips.map((c) =>
              c.synthNotes ? { ...c, synthPreset: updated.synthPreset } : c
            );
          }
          return updated;
        });
        projectRef.current = { ...prev, tracks: nextTracks };
        return { ...prev, tracks: nextTracks };
      });
    },
    [onUpdateProject]
  );

  const ensureTrackOfType = useCallback(
    (type: 'drums' | 'synth'): StudioTrack => {
      const existing = projectRef.current.tracks.find((t) => t.type === type);
      if (existing) {
        setSelectedTrackId(existing.id);
        return existing;
      }
      const label = type === 'synth' ? 'Piano / Keys' : 'Beat Maker';
      const created = createTrack(type, projectRef.current.tracks.length, label);
      created.armed = false;
      const nextTracks = [...projectRef.current.tracks, created];
      projectRef.current = { ...projectRef.current, tracks: nextTracks };
      onUpdateProject((prev) => ({
        ...prev,
        tracks: prev.tracks.some((t) => t.type === type) ? prev.tracks : [...prev.tracks, created],
      }));
      setSelectedTrackId(created.id);
      return created;
    },
    [onUpdateProject]
  );

  const handleEnsureSynthTrack = useCallback(() => ensureTrackOfType('synth'), [ensureTrackOfType]);

  const handleSelectRackTab = useCallback(
    (tab: RackTab) => {
      setRackTab(tab);
      if (tab === 'synth') {
        const synthTr = ensureTrackOfType('synth');
        setSelectedTrackId(synthTr.id);
      } else if (tab === 'drums') {
        const drumTr = ensureTrackOfType('drums');
        setSelectedTrackId(drumTr.id);
      }
    },
    [ensureTrackOfType]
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
        peaks: computeDrumClipPeaks(
          tr.drumPattern,
          dur,
          projectRef.current.bpm,
          tr.drumRowVolumes,
          tr.drumRowMuted,
          192
        ),
        drumPattern: JSON.parse(JSON.stringify(tr.drumPattern)),
        drumKit: tr.drumKit,
        drumPreset: tr.drumPreset,
        drumSwing: tr.drumSwing,
        drumRowVolumes: tr.drumRowVolumes ? { ...tr.drumRowVolumes } : undefined,
        drumRowMuted: tr.drumRowMuted ? { ...tr.drumRowMuted } : undefined,
        drumHatRolls: tr.drumHatRolls ? [...tr.drumHatRolls] : undefined,
        drumStepVelocities: tr.drumStepVelocities
          ? (JSON.parse(JSON.stringify(tr.drumStepVelocities)) as StudioTrack['drumStepVelocities'])
          : undefined,
        drum808GlideSteps: tr.drum808GlideSteps ? [...tr.drum808GlideSteps] : undefined,
        drumDropFxEnabled: tr.drumDropFxEnabled,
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

  const handleTriggerLiveDropFx = useCallback((trackId: string) => {
    const ctx = audioHub.getContext();
    const stepSec = 60 / Math.max(40, projectRef.current.bpm) / 4;
    const tr = projectRef.current.tracks.find((t) => t.id === trackId);
    const bus = activeNodesRef.current.drumBuses.get(trackId);
    const doTrigger = (audioCtx: AudioContext) => {
      if (bus) {
        bus.scheduleTapeStopDropAt(audioCtx.currentTime + stepSec * 1.6, stepSec);
        return;
      }
      const tempBus = createDrumMasterBus(audioCtx, audioHub.getMasterInput());
      const now = audioCtx.currentTime + 0.01;
      const dropTime = now + stepSec * 1.6;
      const kit = tr?.drumKit || 'grime';
      triggerDrumHit(audioCtx, audioHub.getMasterInput(), 'snare', kit, now, 0.82, { bus: tempBus });
      triggerDrumHit(audioCtx, audioHub.getMasterInput(), 'hihat', kit, now + stepSec * 0.4, 0.9, {
        bus: tempBus,
        hihatRoll: true,
        stepSec,
      });
      tempBus.scheduleTapeStopDropAt(dropTime, stepSec);
      triggerDrumHit(audioCtx, audioHub.getMasterInput(), 'kick', kit, dropTime, 1.05, { bus: tempBus });
      triggerDrumHit(audioCtx, audioHub.getMasterInput(), '808', kit, dropTime, 1.05, {
        bus: tempBus,
        glideSemitones: 12,
      });
      triggerDrumHit(audioCtx, audioHub.getMasterInput(), 'stabs', kit, dropTime, 0.95, { bus: tempBus });
      window.setTimeout(() => tempBus.dispose(), Math.ceil((stepSec * 1.6 + 1.2) * 1000));
    };
    if (ctx.state === 'running') {
      doTrigger(ctx);
    } else {
      void audioHub.resumeContext().then(doTrigger);
    }
  }, []);

  const handleSyncSynthPhrase = useCallback(
    (trackId: string, notes: SynthNoteEvent[], totalSec: number, label = 'Piano Phrase') => {
      const tr = projectRef.current.tracks.find((t) => t.id === trackId);
      if (!tr) return;
      const dur = Math.max(1, totalSec);
      const peaks = computeSynthClipPeaks(notes, dur, 192);

      const autoClipIdx = tr.clips.findIndex(
        (c) => c.synthNotes && (c.name.startsWith('Piano Phrase') || c.name.endsWith('Keys'))
      );

      let targetClipId: string;
      const nextTracks = projectRef.current.tracks.map((t) => {
        if (t.id !== trackId) return t;
        if (autoClipIdx >= 0) {
          const existing = t.clips[autoClipIdx];
          targetClipId = existing.id;
          const updatedClip: AudioClip = {
            ...existing,
            name: label,
            durationSec: dur,
            sourceDurationSec: dur,
            peaks,
            synthNotes: notes,
            synthPreset: t.synthPreset,
          };
          return {
            ...t,
            clips: t.clips.map((c, idx) => (idx === autoClipIdx ? updatedClip : c)),
          };
        }
        const newClip: AudioClip = {
          id: makeId('clp'),
          name: label,
          startSec: 0,
          offsetSec: 0,
          durationSec: dur,
          sourceDurationSec: dur,
          peaks,
          synthNotes: notes,
          synthPreset: t.synthPreset,
        };
        targetClipId = newClip.id;
        return { ...t, clips: [...t.clips, newClip] };
      });

      projectRef.current = { ...projectRef.current, tracks: nextTracks };
      onUpdateProject((prev) => ({ ...prev, tracks: nextTracks }));
      scheduledSynthNotesRef.current.clear();
      setSelectedClipRef((prev) => prev || { trackId, clipId: targetClipId! });
    },
    [onUpdateProject]
  );

  const handleCommitSynthClip = useCallback(
    (trackId: string, notes: SynthNoteEvent[], totalSec: number, label: string) => {
      const tr = projectRef.current.tracks.find((t) => t.id === trackId);
      if (!tr) return;
      const dur = Math.max(1, totalSec);
      const peaks = computeSynthClipPeaks(notes, dur, 192);
      const clip: AudioClip = {
        id: makeId('clp'),
        name: label,
        startSec: playheadRef.current,
        offsetSec: 0,
        durationSec: dur,
        sourceDurationSec: dur,
        peaks,
        synthNotes: notes,
        synthPreset: tr.synthPreset,
      };
      const nextTracks = projectRef.current.tracks.map((t) =>
        t.id === trackId ? { ...t, clips: [...t.clips, clip] } : t
      );
      projectRef.current = { ...projectRef.current, tracks: nextTracks };
      onUpdateProject((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) => (t.id === trackId ? { ...t, clips: [...t.clips, clip] } : t)),
      }));
      scheduledSynthNotesRef.current.clear();
      setSelectedClipRef({ trackId, clipId: clip.id });
    },
    [onUpdateProject]
  );

  const handleClearSynthClips = useCallback(
    (trackId: string) => {
      const nextTracks = projectRef.current.tracks.map((t) =>
        t.id === trackId ? { ...t, clips: [] } : t
      );
      projectRef.current = { ...projectRef.current, tracks: nextTracks };
      onUpdateProject((prev) => ({ ...prev, tracks: nextTracks }));
      scheduledSynthNotesRef.current.clear();
      setSelectedClipRef((prev) => (prev?.trackId === trackId ? null : prev));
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
          peaks: computeSynthClipPeaks(chordNotes, barSec * 4, 192),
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
          peaks: computeSynthClipPeaks(bassNotes, barSec * 4, 192),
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
    const rawSec = Math.max(0, (clientX - rect.left) / pixelsPerSecRef.current);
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
        peaks: entry.peaks.length > 0 ? entry.peaks : computeWaveformPeaks(buffer, 480),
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
        const deltaSec = (cx - startX) / pixelsPerSecRef.current;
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
          seekToSec(Math.max(0, (ev.clientX - rect.left) / pixelsPerSecRef.current));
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
    const track = projectRef.current.tracks.find((t) => t.id === selectedClipRef.trackId);
    const clip = track?.clips.find((c) => c.id === selectedClipRef.clipId);
    setPendingDelete({
      kind: 'clip',
      trackId: selectedClipRef.trackId,
      clipId: selectedClipRef.clipId,
      name: clip?.name || 'selected clip',
    });
  };

  const handleExportWav = async () => {
    setIsExporting(true);
    try {
      if (onExportWav) {
        await onExportWav();
        return;
      }
      const target = projectRef.current;
      const rendered = await renderProjectMixdown(target, audioBufferMap.current);
      const wavBlob = encodeAudioBufferToWav(rendered);
      const safeName = (target.name || 'infinitystudio-mix').replace(/[^a-z0-9-_]+/gi, '_');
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
  const timelineWidthPx = totalBars * barSec * pixelsPerSec;
  const barWidthPx = barSec * pixelsPerSec;
  const barLabelStep = barWidthPx >= 34 ? 1 : barWidthPx >= 17 ? 2 : 4;
  const zoomPercent = Math.round((pixelsPerSec / DEFAULT_PIXELS_PER_SEC) * 100);

  const handleZoomFit = useCallback(() => {
    const desktopScroller = desktopTimelineScrollRef.current;
    const mobileRuler = mobileRulerScrollRef.current;
    const isDesktop = Boolean(desktopScroller && desktopScroller.clientWidth > 0);
    const headerW = desktopStickyHeaderRef.current?.offsetWidth || 288;
    const laneW = isDesktop
      ? Math.max(240, (desktopScroller?.clientWidth || 800) - headerW)
      : Math.max(240, mobileRuler?.clientWidth || window.innerWidth - 24);
    const spanSec = Math.max(8, maxClipEnd + 2);
    const fitPx = Math.max(MIN_PIXELS_PER_SEC, Math.min(MAX_PIXELS_PER_SEC, laneW / spanSec));
    pixelsPerSecRef.current = fitPx;
    setPixelsPerSec(fitPx);
    if (desktopScroller) desktopScroller.scrollLeft = 0;
    if (mobileRuler) {
      isProgrammaticMobileScrollRef.current = true;
      try {
        mobileRuler.scrollLeft = 0;
        mobileLaneScrollRefs.current.forEach((el) => {
          el.scrollLeft = 0;
        });
      } finally {
        isProgrammaticMobileScrollRef.current = false;
      }
    }
  }, [maxClipEnd]);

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
        onOpenSaveModal={onOpenSaveModal}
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
      <div className="px-3 sm:px-4 lg:px-6 py-2.5 border-b border-[#1E1E29] bg-[#0B0B10] flex flex-wrap items-center justify-between gap-2 w-full max-w-full">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => setNewTrackModalOpen(true)}
            className="px-3 py-1 rounded-full bg-[#F12C4C] hover:bg-[#ff3b5c] text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer transition-colors shadow-[0_2px_10px_rgba(241,44,76,0.3)]"
          >
            <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
            <span>New Track</span>
          </button>
          <button
            type="button"
            onClick={() => handleAddTrack('mic', { rack: 'vocal' })}
            className="px-2.5 py-1 rounded-full bg-[#18181D] hover:bg-[#222229] border border-[#26262E] text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <span className="w-4.5 h-4.5 rounded-full bg-[#F12C4C] inline-flex items-center justify-center shrink-0">
              <Mic className="w-2.5 h-2.5 text-white" />
            </span>
            <span>Voice/Audio</span>
          </button>
          <button
            type="button"
            onClick={() => handleAddTrack('drums', { rack: 'drums' })}
            className="px-2.5 py-1 rounded-full bg-[#18181D] hover:bg-[#222229] border border-[#26262E] text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <span className="w-4.5 h-4.5 rounded-full bg-[#FF6D00] inline-flex items-center justify-center shrink-0">
              <DrumMachineBoxIcon className="w-2.5 h-2.5 text-white" />
            </span>
            <span>Drum Machine</span>
          </button>
          <button
            type="button"
            onClick={() => handleAddTrack('synth', { rack: 'synth' })}
            className="px-2.5 py-1 rounded-full bg-[#18181D] hover:bg-[#222229] border border-[#26262E] text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <span className="w-4.5 h-4.5 rounded-full bg-[#00C853] inline-flex items-center justify-center shrink-0">
              <PianoKeysIcon className="w-2.5 h-2.5 text-white" />
            </span>
            <span>Virtual Keys</span>
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-2.5 py-1 rounded-full bg-[#18181D] hover:bg-[#222229] border border-[#26262E] text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <span className="w-4.5 h-4.5 rounded-full bg-[#9333EA] inline-flex items-center justify-center shrink-0">
              <SamplerWaveIcon className="w-2.5 h-2.5 text-white" />
            </span>
            <span>Import Track (.mp3/.wav)</span>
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

        {/* Snap to Grid, Timeline Zoom & Selected Clip Controls */}
        <div className="flex items-center gap-2 flex-wrap">
          <div
            className="inline-flex items-center gap-1 rounded-lg bg-[#18181D] border border-[#26262E] p-0.5"
            aria-label="Timeline zoom controls"
          >
            <button
              type="button"
              onClick={() => zoomTimelineTo(pixelsPerSecRef.current / 1.32)}
              disabled={pixelsPerSec <= MIN_PIXELS_PER_SEC + 0.3}
              aria-label="Zoom out timeline"
              title="Zoom Out (Ctrl + Scroll / Pinch)"
              className="h-7 w-7 rounded-md text-zinc-300 hover:text-white hover:bg-[#23232C] disabled:opacity-35 flex items-center justify-center cursor-pointer transition-colors"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => zoomTimelineTo(DEFAULT_PIXELS_PER_SEC)}
              title="Reset timeline zoom to 100%"
              className="h-7 px-1.5 rounded-md text-[11px] font-mono-tabular font-semibold text-zinc-200 hover:text-[#00E5FF] hover:bg-[#23232C] cursor-pointer transition-colors min-w-[42px] text-center"
            >
              {zoomPercent}%
            </button>
            <input
              type="range"
              min={MIN_PIXELS_PER_SEC}
              max={MAX_PIXELS_PER_SEC}
              step={1}
              value={Math.round(pixelsPerSec)}
              onChange={(e) => zoomTimelineTo(Number(e.target.value))}
              aria-label="Timeline zoom slider"
              className="hidden sm:block studio-slider w-20 mx-1"
            />
            <button
              type="button"
              onClick={() => zoomTimelineTo(pixelsPerSecRef.current * 1.32)}
              disabled={pixelsPerSec >= MAX_PIXELS_PER_SEC - 0.3}
              aria-label="Zoom in timeline"
              title="Zoom In (Ctrl + Scroll / Pinch)"
              className="h-7 w-7 rounded-md text-zinc-300 hover:text-white hover:bg-[#23232C] disabled:opacity-35 flex items-center justify-center cursor-pointer transition-colors"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleZoomFit}
              title="Fit entire song into view"
              className="h-7 px-2 rounded-md text-[10px] font-semibold text-zinc-300 hover:text-white hover:bg-[#23232C] inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              <Maximize2 className="w-3 h-3" />
              <span>Fit</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setSnapToGrid((s) => !s)}
            title="Toggle Beat Grid Snapping when dragging or nudging clips"
            className={`px-3 py-1 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
              snapToGrid
                ? 'bg-[#00E5FF]/15 border-[#00E5FF]/55 text-[#00E5FF]'
                : 'bg-[#18181D] border-[#26262E] text-zinc-400 hover:text-white'
            }`}
          >
            <Magnet className="w-3 h-3" />
            <span>Snap to Grid: {snapToGrid ? 'ON' : 'OFF'}</span>
          </button>

          {selectedClipObj ? (
            <div className="flex items-center gap-1.5 bg-[#18181D] border border-[#26262E] rounded-xl px-2.5 sm:px-3 py-1.5 sm:py-1 flex-wrap max-w-full">
              <span className="text-[11px] font-medium text-[#00E5FF] mr-0.5 truncate max-w-[130px]">
                {selectedClipObj.name}
              </span>
              <span
                className={`px-2 py-0.5 rounded-md text-[10px] font-mono-tabular font-semibold ${
                  clipPositionTooltip &&
                  clipPositionTooltip.trackId === selectedClipRef?.trackId &&
                  clipPositionTooltip.clipId === selectedClipObj.id
                    ? 'bg-[#00E5FF] text-[#09090B]'
                    : 'bg-[#111115] text-zinc-300 border border-[#26262E]'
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
                className="px-2.5 py-0.5 rounded-md bg-[#111115] hover:bg-[#00E5FF]/20 border border-[#26262E] text-[11px] font-semibold text-white inline-flex items-center gap-0.5 cursor-pointer transition-colors"
              >
                <ChevronLeft className="w-3 h-3" />
                <span>Nudge</span>
              </button>
              <button
                type="button"
                onClick={() => nudgeSelectedClip(1)}
                title={snapToGrid ? 'Nudge Right 1 Beat' : 'Nudge Right 0.1s'}
                className="px-2.5 py-0.5 rounded-md bg-[#111115] hover:bg-[#00E5FF]/20 border border-[#26262E] text-[11px] font-semibold text-white inline-flex items-center gap-0.5 cursor-pointer transition-colors"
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
                  className={`px-2.5 py-0.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-40 ${
                    splitPopoverOpen
                      ? 'bg-[#00E5FF] text-[#09090B]'
                      : 'bg-[#111115] hover:bg-[#222229] text-white border border-[#26262E]'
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
                      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
                    >
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="w-[min(360px,100%)] rounded-2xl bg-[#111115] border border-[#26262E] shadow-2xl p-4 space-y-3"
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
                          className="h-7 w-7 rounded-lg bg-[#18181D] text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {/* Quick Split at Playhead */}
                      <button
                        type="button"
                        disabled={!playheadInRange}
                        onClick={() => splitClipAtTimestamp(playheadSec)}
                        className="w-full px-3.5 py-2 rounded-lg bg-[#18181D] border border-[#26262E] hover:border-[#00E5FF]/60 disabled:opacity-40 text-[11px] font-semibold text-zinc-200 flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span>Split at Current Playhead</span>
                        <span className="font-mono-tabular text-[#00E5FF]">
                          {playheadInRange ? formatMmSsTenths(playheadSec) : 'Outside clip'}
                        </span>
                      </button>

                      {/* Interactive Timestamp Scrubber & Input */}
                      <div className="space-y-2 bg-[#16161C] border border-[#26262E] rounded-xl p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] text-zinc-400">Exact Split Time</span>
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
                          <label className="text-[10px] font-mono-tabular text-zinc-400 shrink-0">
                            Sec:
                          </label>
                          <input
                            type="number"
                            step="0.1"
                            min={Number(minSplit.toFixed(1))}
                            max={Number(maxSplit.toFixed(1))}
                            value={splitInputSec}
                            onChange={(e) => setSplitInputSec(e.target.value)}
                            className="flex-1 min-w-0 bg-[#09090B] border border-[#26262E] focus:border-[#00E5FF] rounded-lg px-2.5 py-1 text-xs font-mono-tabular text-white focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setSplitInputSec(
                                (selectedClipObj.startSec + selectedClipObj.durationSec / 2).toFixed(1)
                              )
                            }
                            className="px-2.5 py-1 rounded-md bg-[#18181D] border border-[#26262E] text-[10px] font-mono-tabular text-zinc-300 cursor-pointer"
                          >
                            1/2 Mid
                          </button>
                        </div>
                      </div>

                      {/* Part A & Part B Slice Preview */}
                      <div className="grid grid-cols-2 gap-2 text-[10px] font-mono-tabular">
                        <div className="rounded-lg bg-[#16161C] border border-[#26262E] px-2.5 py-2">
                          <div className="text-zinc-400">Part A</div>
                          <div className="text-white font-semibold mt-0.5">
                            {partADur.toFixed(1)}s len
                          </div>
                        </div>
                        <div className="rounded-lg bg-[#16161C] border border-[#26262E] px-2.5 py-2">
                          <div className="text-zinc-400">Part B</div>
                          <div className="text-[#00E5FF] font-semibold mt-0.5">
                            {partBDur.toFixed(1)}s len
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => splitClipAtTimestamp(clampedSplit)}
                        className="w-full py-2 px-3 rounded-lg bg-[#F12C4C] hover:bg-[#ff3b5c] text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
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
                className="px-2.5 py-0.5 rounded-md bg-[#111115] border border-[#26262E] text-[11px] text-zinc-300 inline-flex items-center gap-1 cursor-pointer"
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
                className="px-2.5 py-0.5 rounded-md bg-[#111115] border border-[#26262E] text-[11px] text-zinc-300 inline-flex items-center gap-1 cursor-pointer"
              >
                <span>Trim Out</span>
                <ArrowLeftToLine className="w-3 h-3 text-[#F12C4C]" />
              </button>
              <button
                type="button"
                onClick={handleDuplicateClip}
                title="Duplicate Clip"
                className="h-6 w-6 rounded-md bg-[#111115] border border-[#26262E] text-zinc-300 flex items-center justify-center cursor-pointer"
              >
                <Copy className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={handleDeleteClip}
                title="Delete Clip"
                className="h-6 w-6 rounded-md bg-[#111115] border border-[#26262E] text-zinc-300 hover:text-[#F12C4C] flex items-center justify-center cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ) : (
            <div className="text-[11px] text-zinc-400">
              Drag any clip left/right or click to Split, Trim, or Nudge
            </div>
          )}
        </div>
      </div>

      {/* Multi-Track Timeline */}
      <div className="flex-1 flex flex-col overflow-clip mx-2 sm:mx-3 lg:mx-4 my-2.5 rounded-2xl border border-[#26262E] bg-[#111115] min-w-0">
        {recordFeedback && (
          <div className="px-3 sm:px-4 lg:px-6 py-2 bg-[#00E5FF]/12 border-b border-[#00E5FF]/35 flex items-center justify-between gap-2 text-xs text-white">
            <span className="font-medium text-[#00E5FF]">{recordFeedback}</span>
            <button
              type="button"
              onClick={() => setRecordFeedback(null)}
              aria-label="Dismiss recording feedback"
              className="h-6 w-6 rounded-md text-zinc-300 hover:text-white flex items-center justify-center cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {emptyTimelineNotice && !hasAnyClips && (
          <div className="px-3 sm:px-4 lg:px-6 py-2 bg-[#F12C4C]/15 border-b border-[#F12C4C]/40 flex items-center justify-between gap-2 text-xs text-white">
            <span className="font-medium text-rose-200">
              Tap Rec to record vocals, program steps in Beat Maker, or import audio first.
            </span>
            <button
              type="button"
              onClick={() => setEmptyTimelineNotice(false)}
              aria-label="Dismiss empty timeline notice"
              className="h-6 w-6 rounded-md text-zinc-300 hover:text-white flex items-center justify-center cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {/* Mobile Stacked Track Lanes (< 768px) */}
        <div
          ref={mobileTimelineContainerRef}
          className="md:hidden w-full max-w-full divide-y divide-[#26262E]"
        >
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
            className="w-full overflow-x-auto no-scrollbar bg-[#09090B] border-b border-[#26262E]"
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
                    left: (project.loopStartBar - 1) * barSec * pixelsPerSec,
                    width: (project.loopEndBar - project.loopStartBar) * barSec * pixelsPerSec,
                  }}
                  className="absolute top-0 bottom-0 bg-[#00E5FF]/15 border-x border-[#00E5FF]/50 pointer-events-none"
                />
              )}
              {Array.from({ length: totalBars }, (_, barIdx) => (
                <div
                  key={barIdx}
                  style={{
                    left: barIdx * barSec * pixelsPerSec,
                    width: barSec * pixelsPerSec,
                  }}
                  className="absolute top-0 bottom-0 border-l border-[#26262E] pl-1.5 flex items-center text-[10px] font-mono-tabular text-zinc-400 pointer-events-none"
                >
                  {barIdx % barLabelStep === 0 ? barIdx + 1 : ''}
                </div>
              ))}
              <div
                ref={mobileRulerPlayheadRef}
                style={{ transform: `translateX(${playheadSec * pixelsPerSec}px)` }}
                className="absolute top-0 bottom-0 left-0 w-[2px] bg-[#00E5FF] z-10 pointer-events-none"
              >
                <div className="w-3 h-3 -ml-[5px] bg-[#00E5FF] rounded-full -mt-0.5 ring-2 ring-[#09090B]" />
              </div>
            </div>
          </div>

          {project.tracks.map((track) => {
            const isSelected = track.id === selectedTrack?.id;
            return (
              <div
                key={`mob_${track.id}`}
                onClick={() => handleSelectTrack(track)}
                className={`w-full max-w-full transition-colors ${isSelected ? 'bg-[#16161C]' : 'bg-transparent'}`}
              >
                {/* Mobile Full-Width Track Header */}
                <div className="px-3 py-2.5 space-y-2 border-b border-[#26262E]">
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
                        className="bg-transparent text-xs font-semibold text-white truncate flex-1 min-w-0 focus:outline-none focus:bg-[#09090B] rounded-lg px-1.5"
                      />
                    </div>

                    <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                      {(track.type === 'drums' || track.type === 'synth' || track.type === 'mic') && (
                        <button
                          type="button"
                          onClick={() => handleSelectTrack(track)}
                          className="px-2 h-7 rounded-md bg-[#18181D] border border-[#26262E] text-[10px] font-semibold text-zinc-200 hover:border-[#00E5FF]/60 cursor-pointer"
                        >
                          {track.type === 'drums' ? 'Beats' : track.type === 'synth' ? 'Piano' : 'FX'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => updateTrack(track.id, { muted: !track.muted })}
                        className={`w-7 h-7 rounded-md text-xs font-bold cursor-pointer ${
                          track.muted
                            ? 'bg-amber-400 text-[#09090B]'
                            : 'bg-[#18181D] text-zinc-400 border border-[#26262E]'
                        }`}
                      >
                        M
                      </button>
                      <button
                        type="button"
                        onClick={() => updateTrack(track.id, { solo: !track.solo })}
                        className={`w-7 h-7 rounded-md text-xs font-bold cursor-pointer ${
                          track.solo
                            ? 'bg-[#00E5FF] text-[#09090B]'
                            : 'bg-[#18181D] text-zinc-400 border border-[#26262E]'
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
                        className={`w-7 h-7 rounded-md flex items-center justify-center cursor-pointer ${
                          track.armed
                            ? 'bg-[#F12C4C] text-white'
                            : 'bg-[#18181D] text-zinc-400 border border-[#26262E]'
                        }`}
                        aria-label="Arm track"
                      >
                        <Disc className="w-3.5 h-3.5" />
                      </button>
                      {project.tracks.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setPendingDelete({ kind: 'track', trackId: track.id, name: track.name })
                          }
                          className="w-7 h-7 rounded-md text-zinc-500 hover:text-[#F12C4C] flex items-center justify-center cursor-pointer"
                          aria-label="Delete track"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div
                    className="flex flex-wrap sm:flex-nowrap items-center gap-x-2.5 gap-y-1.5 text-[11px] text-zinc-400 min-w-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex items-center gap-1.5 flex-1 min-w-[140px]">
                      <Volume2 className="w-3 h-3 text-zinc-400 shrink-0" />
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
                      <span className="font-mono-tabular w-8 text-right text-zinc-300 shrink-0">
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
                      <span className="font-mono-tabular w-5 text-right text-zinc-300 shrink-0">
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
                  data-waveform-scroller="true"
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
                  className="w-full overflow-x-auto overflow-y-hidden [touch-action:pan-x_pan-y] bg-[#0B0B0F]"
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
                      const sec = Math.max(0, (e.clientX - rect.left) / pixelsPerSec);
                      seekToSec(sec);
                    }}
                    className={`h-16 relative cursor-pointer transition-colors ${
                      dropLanePreview?.trackId === track.id
                        ? 'ring-2 ring-inset ring-[#00E5FF] bg-[#00E5FF]/12'
                        : draggingLibraryTrack
                          ? 'ring-1 ring-inset ring-[#26262E]'
                          : ''
                    }`}
                  >
                    {Array.from({ length: totalBars }, (_, barIdx) => (
                      <div
                        key={barIdx}
                        style={{ left: barIdx * barSec * pixelsPerSec }}
                        className="absolute top-0 bottom-0 border-l border-[#1C1C24] pointer-events-none"
                      />
                    ))}
                    {dropLanePreview?.trackId === track.id && (
                      <div
                        style={{ left: dropLanePreview.startSec * pixelsPerSec }}
                        className="absolute top-0 bottom-0 w-[2px] bg-[#F12C4C] z-30 pointer-events-none"
                      >
                        <div className="ml-1.5 mt-1 px-2.5 py-0.5 rounded-md bg-[#111115] border border-[#00E5FF] text-[10px] font-mono-tabular font-semibold text-[#00E5FF] whitespace-nowrap shadow-lg">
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
                      const leftPx = displayStartSec * pixelsPerSec;
                      const widthPx = Math.max(24, clip.durationSec * pixelsPerSec);
                      const clipAudioBuffer = clip.audioBlobId
                        ? audioBufferMap.current.get(clip.audioBlobId)
                        : undefined;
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
                              background: `linear-gradient(180deg, ${track.color}28 0%, ${track.color}10 100%)`,
                            }}
                            className={`absolute top-1.5 bottom-1.5 rounded-xl border overflow-hidden cursor-grab active:cursor-grabbing touch-pan-y select-none flex flex-col justify-between ${
                              isClipSelected ? 'ring-1 ring-[#00E5FF]' : ''
                            }`}
                          >
                            <div
                              className="px-2 py-0.5 text-[9px] font-semibold text-white truncate pointer-events-none border-b border-white/10"
                              style={{ backgroundColor: `${track.color}40` }}
                            >
                              {clip.name}
                            </div>
                            <ClipWaveformBars
                              clip={clip}
                              color={track.color}
                              bpm={project.bpm}
                              audioBuffer={clipAudioBuffer}
                            />
                          </div>
                          {isShowingTooltip && (
                            <div
                              style={{ left: leftPx }}
                              className="absolute top-0.5 z-30 px-2.5 py-0.5 rounded-md bg-[#111115] border border-[#00E5FF] text-[10px] font-mono-tabular font-semibold text-[#00E5FF] whitespace-nowrap pointer-events-none"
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
                              ? 'bg-[#F12C4C]/20 border-[#F12C4C]/60 text-rose-200'
                              : track.type === 'mic' && micError && track.armed
                                ? 'bg-[#F12C4C]/20 border-[#F12C4C]/60 text-rose-200'
                                : track.type === 'mic' && track.armed
                                  ? 'bg-[#18181D] border-[#F12C4C]/50 text-zinc-200'
                                  : 'bg-[#18181D] border-[#26262E] text-zinc-400'
                          }`}
                        >
                          {track.type === 'mic'
                            ? isRecording && track.armed
                              ? 'Recording live vocals with AutoPitch & FX...'
                              : micError && track.armed
                                ? `Mic: ${micError}`
                                : track.armed
                                  ? 'Track Armed — Press Rec to record live vocals'
                                  : 'Tap Arm, then press Rec to record vocals'
                            : track.type === 'drums'
                              ? 'Program steps in Beat Maker below (plays automatically)'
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
                      style={{ transform: `translateX(${playheadSec * pixelsPerSec}px)` }}
                      className="absolute top-0 bottom-0 left-0 w-[2px] bg-[#00E5FF] pointer-events-none z-10"
                    >
                      <div className="w-2 h-2 -ml-[3px] mt-0.5 rounded-full bg-white ring-1 ring-[#00E5FF]" />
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
          data-waveform-scroller="true"
          ref={desktopTimelineScrollRef}
          onWheel={() => {
            manualTimelineScrollUntilRef.current = performance.now() + 2500;
          }}
          className="hidden md:block flex-1 overflow-auto max-h-[480px]"
        >
          <div className="min-w-max flex flex-col">
            {/* Sticky Ruler Header Row */}
            <div className="sticky top-0 z-30 flex border-b border-[#26262E] bg-[#16161C]">
              <div
                ref={desktopStickyHeaderRef}
                className="w-72 lg:w-80 shrink-0 sticky left-0 z-40 h-8 border-r border-[#26262E] bg-[#16161C] px-3 flex items-center justify-between text-[10px] font-mono-tabular text-zinc-400"
              >
                <span className="inline-flex items-center gap-1.5">
                  <MultiTrackIcon className="w-3.5 h-3.5 text-[#F12C4C]" />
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
                className="shrink-0 h-8 bg-[#09090B] relative cursor-ew-resize touch-none select-none"
              >
                {/* Loop Region Highlight */}
                {project.loopEnabled && (
                  <div
                    style={{
                      left: (project.loopStartBar - 1) * barSec * pixelsPerSec,
                      width: (project.loopEndBar - project.loopStartBar) * barSec * pixelsPerSec,
                    }}
                    className="absolute top-0 bottom-0 bg-[#00E5FF]/15 border-x border-[#00E5FF]/50 pointer-events-none"
                  />
                )}

                {Array.from({ length: totalBars }, (_, barIdx) => (
                  <div
                    key={barIdx}
                    style={{
                      left: barIdx * barSec * pixelsPerSec,
                      width: barSec * pixelsPerSec,
                    }}
                    className="absolute top-0 bottom-0 border-l border-[#26262E] pl-1.5 flex items-center text-[10px] font-mono-tabular text-zinc-400 pointer-events-none"
                  >
                    {barIdx % barLabelStep === 0 ? barIdx + 1 : ''}
                  </div>
                ))}

                {/* Sticky Ruler Playhead Cap */}
                <div
                  ref={desktopRulerPlayheadRef}
                  style={{ transform: `translateX(${playheadSec * pixelsPerSec}px)` }}
                  className="absolute top-0 bottom-0 left-0 w-[2px] bg-[#00E5FF] pointer-events-none z-20"
                >
                  <div className="w-3.5 h-3.5 -ml-[6px] bg-white rounded-full mt-0.5 ring-2 ring-[#00E5FF]" />
                </div>
              </div>
            </div>

            {/* Row-Locked Track Rows + Shared Playhead Overlay */}
            <div className="relative flex flex-col">
              {project.tracks.map((track) => {
                const isSelected = track.id === selectedTrack?.id;
                const isDropTarget = dropLanePreview?.trackId === track.id;
                return (
                  <div key={track.id} className="flex h-24 shrink-0 border-b border-[#26262E]">
                    {/* Left Sticky Track Control Header (locked 1:1 to its lane) */}
                    <div
                      onClick={() => handleSelectTrack(track)}
                      className={`w-72 lg:w-80 shrink-0 sticky left-0 z-30 border-r border-[#26262E] px-3 py-2 flex flex-col justify-between cursor-pointer transition-colors ${
                        isSelected ? 'bg-[#1C1C24]' : 'bg-[#111115] hover:bg-[#16161C]'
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
                            className="bg-transparent text-xs font-semibold text-white truncate flex-1 min-w-0 focus:outline-none focus:bg-[#09090B] rounded-lg px-1.5"
                          />
                        </div>

                        <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                          {(track.type === 'drums' || track.type === 'synth' || track.type === 'mic') && (
                            <button
                              type="button"
                              onClick={() => handleSelectTrack(track)}
                              title={`Open ${track.type === 'drums' ? 'Beat Maker' : track.type === 'synth' ? 'Piano & Synth' : 'Vocal FX'}`}
                              className="px-1.5 h-6 rounded-md bg-[#18181D] border border-[#26262E] text-[10px] font-semibold text-zinc-200 hover:border-[#00E5FF]/60 cursor-pointer"
                            >
                              {track.type === 'drums' ? 'Beats' : track.type === 'synth' ? 'Piano' : 'FX'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => updateTrack(track.id, { muted: !track.muted })}
                            title="Mute Track"
                            className={`w-6 h-6 rounded-md text-[11px] font-bold cursor-pointer ${
                              track.muted
                                ? 'bg-amber-400 text-[#09090B]'
                                : 'bg-[#18181D] text-zinc-400 hover:text-white border border-[#26262E]'
                            }`}
                          >
                            M
                          </button>
                          <button
                            type="button"
                            onClick={() => updateTrack(track.id, { solo: !track.solo })}
                            title="Solo Track"
                            className={`w-6 h-6 rounded-md text-[11px] font-bold cursor-pointer ${
                              track.solo
                                ? 'bg-[#00E5FF] text-[#09090B]'
                                : 'bg-[#18181D] text-zinc-400 hover:text-white border border-[#26262E]'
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
                            className={`w-6 h-6 rounded-md text-[11px] font-bold flex items-center justify-center cursor-pointer ${
                              track.armed
                                ? 'bg-[#F12C4C] text-white'
                                : 'bg-[#18181D] text-zinc-400 hover:text-white border border-[#26262E]'
                            }`}
                          >
                            <Disc className="w-3 h-3" />
                          </button>
                          {project.tracks.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                setPendingDelete({ kind: 'track', trackId: track.id, name: track.name })
                              }
                              title="Delete Track"
                              className="w-6 h-6 rounded-md text-zinc-500 hover:text-[#F12C4C] flex items-center justify-center cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Bottom Row: Volume Fader & Pan Slider */}
                      <div
                        className="flex items-center gap-2.5 text-[10px] text-zinc-400 min-w-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex items-center gap-1.5 flex-1 min-w-0">
                          <Volume2 className="w-3 h-3 text-zinc-400 shrink-0" />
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
                          <span className="font-mono-tabular w-7 text-right text-zinc-300 shrink-0">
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
                          <span className="font-mono-tabular w-5 text-right text-zinc-300 shrink-0">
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
                          seekToSec(Math.max(0, (e.clientX - rect.left) / pixelsPerSec));
                        }
                      }}
                      className={`shrink-0 h-24 relative cursor-pointer transition-colors bg-[#0B0B0F] ${
                        isDropTarget
                          ? 'ring-2 ring-inset ring-[#00E5FF] bg-[#00E5FF]/12'
                          : draggingLibraryTrack
                            ? 'ring-1 ring-inset ring-[#26262E] hover:ring-[#00E5FF]/40'
                            : ''
                      }`}
                    >
                      {/* Vertical Bar Grid Lines */}
                      {Array.from({ length: totalBars }, (_, barIdx) => (
                        <div
                          key={barIdx}
                          style={{ left: barIdx * barSec * pixelsPerSec }}
                          className="absolute top-0 bottom-0 border-l border-[#1C1C24] pointer-events-none"
                        />
                      ))}

                      {/* Drop Target Timestamp Indicator & Glowing Badge */}
                      {isDropTarget && (
                        <div
                          style={{ left: dropLanePreview.startSec * pixelsPerSec }}
                          className="absolute top-0 bottom-0 w-[2px] bg-[#F12C4C] z-20 pointer-events-none"
                        >
                          <div className="ml-2 mt-1.5 px-3 py-1 rounded-md bg-[#111115] border border-[#00E5FF] text-[10px] font-mono-tabular font-bold text-[#00E5FF] whitespace-nowrap shadow-lg">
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
                        const leftPx = displayStartSec * pixelsPerSec;
                        const widthPx = Math.max(24, clip.durationSec * pixelsPerSec);
                        const clipAudioBuffer = clip.audioBlobId
                          ? audioBufferMap.current.get(clip.audioBlobId)
                          : undefined;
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
                                background: `linear-gradient(180deg, ${track.color}28 0%, ${track.color}10 100%)`,
                              }}
                              className={`absolute top-2 bottom-2 rounded-xl border overflow-hidden cursor-grab active:cursor-grabbing touch-pan-y select-none flex flex-col justify-between transition-shadow ${
                                isClipSelected ? 'ring-1 ring-[#00E5FF]' : ''
                              }`}
                            >
                              <div
                                className="px-2.5 py-0.5 text-[10px] font-semibold text-white truncate pointer-events-none border-b border-white/10"
                                style={{ backgroundColor: `${track.color}40` }}
                              >
                                {clip.name}
                              </div>

                              {/* High-Resolution Waveform Lines */}
                              <ClipWaveformBars
                                clip={clip}
                                color={track.color}
                                bpm={project.bpm}
                                audioBuffer={clipAudioBuffer}
                              />
                            </div>
                            {isShowingTooltip && (
                              <div
                                style={{ left: leftPx }}
                                className="absolute top-0.5 z-20 px-2.5 py-0.5 rounded-md bg-[#111115] border border-[#00E5FF] text-[10px] font-mono-tabular font-semibold text-[#00E5FF] whitespace-nowrap pointer-events-none"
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
                                ? 'bg-[#F12C4C]/20 border-[#F12C4C]/60 text-rose-200'
                                : track.type === 'mic' && micError && track.armed
                                  ? 'bg-[#F12C4C]/20 border-[#F12C4C]/60 text-rose-200'
                                  : track.type === 'mic' && track.armed
                                    ? 'bg-[#18181D] border-[#F12C4C]/50 text-zinc-200'
                                    : 'bg-[#18181D] border-[#26262E] text-zinc-400'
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
                                ? 'Program steps in Beat Maker below (plays automatically & commits to timeline)'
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
                  style={{ transform: `translateX(${playheadSec * pixelsPerSec}px)` }}
                  className="absolute top-0 bottom-0 left-0 w-[2px] bg-[#00E5FF] pointer-events-none"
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

      {/* Real-Time Bass Boost (110Hz) & Master Limiter Strip */}
      <MasterEqLimiterBar
        mastering={project.mastering}
        isVisible={isVisible}
        onChangeMastering={(next) =>
          onUpdateProject((prev) => ({
            ...prev,
            mastering: next,
          }))
        }
      />

      {/* Bottom Docked Instrument & Vocal FX Rack */}
      <div
        ref={rackSectionRef}
        className="mx-2 sm:mx-3 lg:mx-4 mb-3 rounded-2xl border border-[#26262E] bg-[#111115] min-w-0 overflow-clip"
      >
        <div className="px-3 sm:px-4 py-2 border-b border-[#26262E] flex items-center gap-1.5 overflow-x-auto no-scrollbar bg-[#09090B]">
          <button
            type="button"
            onClick={() => handleSelectRackTab('drums')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border whitespace-nowrap inline-flex items-center gap-2 cursor-pointer transition-colors ${
              rackTab === 'drums'
                ? 'bg-[#18181D] border-[#FF6D00]/60 text-white'
                : 'border-transparent text-zinc-400 hover:text-white hover:bg-[#141418]'
            }`}
          >
            <span className="w-5 h-5 rounded-full bg-[#FF6D00] inline-flex items-center justify-center shrink-0">
              <DrumMachineBoxIcon className="w-3 h-3 text-white" />
            </span>
            <span>16-Step Beat Maker</span>
          </button>
          <button
            type="button"
            onClick={() => handleSelectRackTab('synth')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border whitespace-nowrap inline-flex items-center gap-2 cursor-pointer transition-colors ${
              rackTab === 'synth'
                ? 'bg-[#18181D] border-[#00C853]/60 text-white'
                : 'border-transparent text-zinc-400 hover:text-white hover:bg-[#141418]'
            }`}
          >
            <span className="w-5 h-5 rounded-full bg-[#00C853] inline-flex items-center justify-center shrink-0">
              <PianoKeysIcon className="w-3 h-3 text-white" />
            </span>
            <span>Virtual MIDI Piano &amp; Synth</span>
          </button>
          <button
            type="button"
            onClick={() => handleSelectRackTab('vocal')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border whitespace-nowrap inline-flex items-center gap-2 cursor-pointer transition-colors ${
              rackTab === 'vocal'
                ? 'bg-[#18181D] border-[#F12C4C]/60 text-white'
                : 'border-transparent text-zinc-400 hover:text-white hover:bg-[#141418]'
            }`}
          >
            <span className="w-5 h-5 rounded-full bg-[#F12C4C] inline-flex items-center justify-center shrink-0">
              <AutoPitchWaveIcon className="w-3 h-3 text-white" />
            </span>
            <span>AutoPitch &amp; Vocal FX Rack</span>
          </button>
          <button
            type="button"
            onClick={() => handleSelectRackTab('livefx')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border whitespace-nowrap inline-flex items-center gap-2 cursor-pointer transition-colors ${
              rackTab === 'livefx'
                ? 'bg-[#18181D] border-[#00E5FF]/60 text-white'
                : 'border-transparent text-zinc-300 hover:text-white hover:bg-[#141418]'
            }`}
          >
            <span className="w-5 h-5 rounded-full bg-[#00A8E8] inline-flex items-center justify-center shrink-0">
              <Zap className="w-3 h-3 text-white" />
            </span>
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
            bpm={project.bpm}
            mastering={project.mastering}
            activeStep={activeStep}
            isPlaying={isPlaying}
            onUpdateTrack={updateTrack}
            onChangeBpm={(nextBpm) => onUpdateProject((prev) => ({ ...prev, bpm: nextBpm }))}
            onCommitDrumClip={handleCommitDrumClip}
            onTriggerLiveDropFx={handleTriggerLiveDropFx}
          />
        )}

        {rackTab === 'synth' && (
          <VirtualSynthRack
            track={
              selectedTrack?.type === 'synth'
                ? selectedTrack
                : project.tracks.find((t) => t.type === 'synth')
            }
            bpm={project.bpm}
            musicalKey={project.musicalKey}
            musicalScale={project.musicalScale}
            isRecording={isRecording}
            onUpdateTrack={updateTrack}
            onRecordMidiNote={handleRecordMidiNote}
            onSyncSynthPhrase={handleSyncSynthPhrase}
            onCommitSynthClip={handleCommitSynthClip}
            onClearSynthClips={handleClearSynthClips}
            onEnsureSynthTrack={handleEnsureSynthTrack}
            onRegisterFlushHeldNotes={(fn) => {
              flushHeldSynthNotesRef.current = fn;
            }}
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
            micInputs={micInputs}
            selectedMicDeviceId={selectedMicDeviceId}
            activeMicLabel={activeMicLabel}
            usingBluetoothMic={usingBluetoothMic}
            rawMicMode={rawMicMode}
            onSelectMicDevice={(deviceId) => {
              setSelectedMicDeviceId(deviceId);
              if (micActive) {
                void enableMic(deviceId, rawMicMode);
              }
            }}
            onToggleRawMicMode={() => {
              const next = !rawMicMode;
              setRawMicMode(next);
              if (micActive) {
                void enableMic(selectedMicDeviceId, next);
              }
            }}
            onRefreshMicInputs={() => {
              void listAudioInputs().then(setMicInputs);
            }}
            onEnableMic={() => void enableMic()}
            onDisableMic={disableMic}
            onToggleMonitor={() => setMicMonitor((m) => !m)}
            onUpdateProject={(patch) => onUpdateProject((prev) => ({ ...prev, ...patch }))}
            onUpdateTrack={updateTrack}
          />
        )}

        {rackTab === 'vocal' &&
          onTogglePlayRecording &&
          onDownloadRecordingWav &&
          onDeleteRecording && (
            <div className="px-3 sm:px-4 pb-4">
              <SavedRecordingsPanel
                compact
                title="Saved Vocal Recordings"
                recordings={savedRecordings}
                playingBlobId={playingRecordingId}
                onTogglePlay={onTogglePlayRecording}
                onDownloadWav={onDownloadRecordingWav}
                onDelete={onDeleteRecording}
              />
            </div>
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

      <NewTrackModal
        isOpen={newTrackModalOpen}
        onClose={() => setNewTrackModalOpen(false)}
        onAddTrack={handleAddTrack}
        onImportTrack={() => fileInputRef.current?.click()}
        onOpenLiveFx={() => handleSelectRackTab('livefx')}
      />

      <ConfirmDeleteModal
        isOpen={Boolean(pendingDelete)}
        title={pendingDelete?.kind === 'track' ? 'Delete Track?' : 'Delete Clip?'}
        itemName={pendingDelete?.name}
        message={
          pendingDelete?.kind === 'track'
            ? `Are you sure you want to delete track "${pendingDelete.name}" and all clips inside it?`
            : pendingDelete?.kind === 'clip'
            ? `Are you sure you want to delete "${pendingDelete.name}"?`
            : undefined
        }
        confirmLabel="Yes, Delete"
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (!pendingDelete) return;
          if (pendingDelete.kind === 'track') {
            onUpdateProject((prev) => ({
              ...prev,
              tracks: prev.tracks.filter((t) => t.id !== pendingDelete.trackId),
            }));
            if (selectedClipRef?.trackId === pendingDelete.trackId) {
              setSelectedClipRef(null);
            }
          } else {
            onUpdateProject((prev) => ({
              ...prev,
              tracks: prev.tracks.map((t) =>
                t.id === pendingDelete.trackId
                  ? { ...t, clips: t.clips.filter((c) => c.id !== pendingDelete.clipId) }
                  : t
              ),
            }));
            setSelectedClipRef(null);
          }
        }}
      />
    </div>
  );
};
