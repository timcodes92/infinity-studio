import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlignLeft,
  BookmarkPlus,
  Check,
  Circle,
  Download,
  Edit3,
  FastForward,
  FileAudio,
  Gauge,
  Headphones,
  Maximize2,
  Mic,
  MicOff,
  Music2,
  Pause,
  Play,
  Repeat,
  Rewind,
  RotateCcw,
  SkipBack,
  SlidersHorizontal,
  Sparkles,
  Square,
  Upload,
  Volume2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { StemChannelBadge, StemLayersIcon } from '../BandLabIcons';
import { audioHub, CHANNEL_HEADROOM_GAIN, SINGLE_SONG_UNITY_GAIN } from '../../audio/audioContext';
import { createTrack, makeId } from '../../audio/defaultProject';
import {
  extractDroppedTrackEntry,
  isSharedTrackDragEvent,
  setDraggingSharedTrack,
  useDraggingSharedTrack,
} from '../../audio/dragTrackStore';
import { globalAudio } from '../../audio/globalAudioManager';
import { computeWaveformPeaks, transposeKey } from '../../audio/musicTheory';
import {
  analyzeChordsAndKey,
  buildSixStemGraph,
  createDemoSongBuffer,
  detectBpmFromBuffer,
  ensureStemPitchWorklet,
  SixStemGraph,
  SixStemId,
} from '../../audio/stemAnalyzer';
import {
  acquireSafeMicStream,
  AudioInputOption,
  createSafeMediaRecorder,
  isMicStreamLive,
  listAudioInputs,
  resolveBestRecordedBuffer,
  stopMediaRecorderSafely,
} from '../../audio/micEngine';
import {
  buildVocalFxChain,
  ensureAutoPitchWorklet,
  renderOfflineVocalFx,
  VocalChainController,
} from '../../audio/vocalFx';
import { encodeAudioBufferToWav, renderStemMixdown, triggerBlobDownload } from '../../audio/wavExporter';
import { sendStudioNotification } from '../../utils/studioNotifications';
import {
  AudioClip,
  MusicalKey,
  MusicalScale,
  SharedTrackEntry,
  StudioProject,
} from '../../types/studio';
import { MasterEqLimiterBar } from '../MasterEqLimiterBar';
import { ProUnlockedBadge } from '../ProUnlockedBadge';
import { SavedRecordingItem, SavedRecordingsPanel } from '../SavedRecordingsPanel';
import { WaveformCanvas } from '../WaveformCanvas';

interface StemMixerViewProps {
  project: StudioProject;
  audioBufferMap: React.MutableRefObject<Map<string, AudioBuffer>>;
  audioHydrationTick?: number;
  isAudioHydrating?: boolean;
  sharedTracks: SharedTrackEntry[];
  isVisible?: boolean;
  justSaved?: boolean;
  hasUnsavedChanges?: boolean;
  onSaveChanges?: () => void;
  onOpenSaveModal?: () => void;
  onResolveSharedBuffer: (entry: SharedTrackEntry) => Promise<AudioBuffer | null>;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject) => void;
  onRegisterAudioFile?: (file: File) => Promise<{ entry: SharedTrackEntry; buffer: AudioBuffer }>;
  onRegisterRecordedBuffer?: (blobId: string, name: string, buffer: AudioBuffer) => Promise<boolean>;
  onImmediatePersistSession?: (snapshot?: StudioProject) => void;
  onRegisterPendingFinalize?: (promise: Promise<unknown>) => void;
  onExportStemWav?: () => Promise<void>;
  savedRecordings?: SavedRecordingItem[];
  playingRecordingId?: string | null;
  onTogglePlayRecording?: (item: SavedRecordingItem) => void;
  onDownloadRecordingWav?: (item: SavedRecordingItem) => void;
  onDeleteRecording?: (item: SavedRecordingItem) => void;
  onRegisterBeforeSaveFlush?: (fn: (() => void) | null) => void;
  onExplodeStemsToStudio?: (params: {
    sourceBuffer: AudioBuffer;
    trackName: string;
    bpm: number;
    musicalKey: MusicalKey;
    musicalScale: MusicalScale;
    sourceBlobId?: string;
  }) => Promise<void>;
}

type StemId = SixStemId;

const DEFAULT_STEM_VOL: Record<StemId, number> = {
  vocals: 1,
  bass: 1,
  drums: 1,
  melody: 1,
  percussion: 1,
  backing: 1,
};

const DEFAULT_STEM_FLAGS: Record<StemId, boolean> = {
  vocals: false,
  bass: false,
  drums: false,
  melody: false,
  percussion: false,
  backing: false,
};

const STEM_META: { id: StemId; label: string; color: string; desc: string }[] = [
  { id: 'vocals', label: 'Lead Vocals', color: '#A855F7', desc: 'Center-channel isolation & vocal formant' },
  { id: 'bass', label: 'Sub & Bassline', color: '#00E5FF', desc: 'Low-pass sub focus (20Hz–180Hz)' },
  { id: 'drums', label: 'Kick & Snare (Drums)', color: '#38BDF8', desc: 'Punch transient & low-mid isolation' },
  { id: 'melody', label: 'Guitar / Piano / Melody', color: '#FACC15', desc: 'Midrange stereo side (300Hz–3kHz)' },
  { id: 'percussion', label: 'Hi-Hats & Sparkle', color: '#FF2A7A', desc: 'High-pass air & ticks (5kHz–16kHz)' },
  { id: 'backing', label: 'Backing / Strings / Pads', color: '#10B981', desc: 'Wide stereo ambient harmonic layer' },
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

interface StemChannelCardProps {
  stem: (typeof STEM_META)[number];
  vol: number;
  muted: boolean;
  solo: boolean;
  silencedBySolo: boolean;
  meter: number;
  onToggleMute: (id: StemId) => void;
  onToggleSolo: (id: StemId, shiftKey: boolean) => void;
  onChangeVol: (id: StemId, value: number) => void;
}

const StemChannelCard = React.memo<StemChannelCardProps>(
  ({ stem, vol, muted, solo, silencedBySolo, meter, onToggleMute, onToggleSolo, onChangeVol }) => (
    <div
      className={`bg-[#0E0E15] border rounded-2xl p-4 space-y-2.5 min-w-0 transition-colors duration-150 ${
        solo
          ? 'border-[#00E5FF]/65 shadow-[0_0_16px_rgba(0,229,255,0.16)]'
          : silencedBySolo || muted
            ? 'border-[#1E1E29]/70 opacity-55'
            : 'border-[#1E1E29] hover:border-white/20'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <StemChannelBadge stemId={stem.id} color={stem.color} />
          <div className="min-w-0">
            <div className="text-sm font-semibold text-white truncate">{stem.label}</div>
            <div className="text-[11px] text-zinc-400 truncate">{stem.desc}</div>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => onToggleMute(stem.id)}
            title={`Mute ${stem.label}`}
            className={`w-7 h-7 rounded-full text-xs font-bold transition-colors duration-150 active:scale-95 cursor-pointer ${
              muted
                ? 'bg-amber-400 text-[#09090B]'
                : 'bg-[#18181D] border border-[#26262E] text-zinc-300 hover:text-white hover:border-white/25'
            }`}
          >
            M
          </button>
          <button
            type="button"
            onClick={(e) => onToggleSolo(stem.id, e.shiftKey)}
            title={`Solo ${stem.label} (mutes all other instruments; Shift+Click to combine)`}
            className={`w-7 h-7 rounded-full text-xs font-bold transition-colors duration-150 active:scale-95 cursor-pointer ${
              solo
                ? 'bg-[#00E5FF] text-[#09090B]'
                : 'bg-[#18181D] border border-[#26262E] text-zinc-300 hover:text-white hover:border-white/25'
            }`}
          >
            S
          </button>
        </div>
      </div>

      {/* Volume Slider */}
      <div className="flex items-center gap-2.5 min-w-0">
        <input
          type="range"
          min={0}
          max={1.5}
          step={0.01}
          value={vol}
          onChange={(e) => onChangeVol(stem.id, Number(e.target.value))}
          className="studio-slider flex-1 min-w-0"
        />
        <span className="font-mono-tabular text-xs text-slate-300 w-10 text-right shrink-0">
          {Math.round(vol * 100)}%
        </span>
      </div>

      {/* Real-Time Stem Peak Meter */}
      <div className="h-1.5 w-full bg-white/[0.06] rounded-full overflow-hidden">
        <div
          className="h-full rounded-full transition-all duration-75"
          style={{
            width: `${Math.min(100, Math.round(meter * 100))}%`,
            backgroundColor: stem.color,
          }}
        />
      </div>
    </div>
  )
);
StemChannelCard.displayName = 'StemChannelCard';

export const StemMixerView: React.FC<StemMixerViewProps> = ({
  project,
  audioBufferMap,
  audioHydrationTick = 0,
  isAudioHydrating = false,
  sharedTracks,
  isVisible = true,
  justSaved = false,
  hasUnsavedChanges = false,
  onSaveChanges,
  onOpenSaveModal,
  onResolveSharedBuffer,
  onUpdateProject,
  onRegisterAudioFile,
  onRegisterRecordedBuffer,
  onImmediatePersistSession,
  onRegisterPendingFinalize,
  onExportStemWav,
  savedRecordings = [],
  playingRecordingId = null,
  onTogglePlayRecording,
  onDownloadRecordingWav,
  onDeleteRecording,
  onRegisterBeforeSaveFlush,
  onExplodeStemsToStudio,
}) => {
  const draggingLibraryTrack = useDraggingSharedTrack();
  const [dropZoneHover, setDropZoneHover] = useState<'waveform' | 'isolator' | null>(null);
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [peaks, setPeaks] = useState<number[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isExplodingStems, setIsExplodingStems] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentSec, setCurrentSec] = useState(0);

  // 6-Stem controls (initialized from persisted project.stemData)
  const [stemVol, setStemVol] = useState<Record<StemId, number>>(
    () => project.stemData.stemVol || { ...DEFAULT_STEM_VOL }
  );
  const [stemMute, setStemMute] = useState<Record<StemId, boolean>>(
    () => project.stemData.stemMute || { ...DEFAULT_STEM_FLAGS }
  );
  const [stemSolo, setStemSolo] = useState<Record<StemId, boolean>>(
    () => project.stemData.stemSolo || { ...DEFAULT_STEM_FLAGS }
  );
  const [stemMeters, setStemMeters] = useState<Record<StemId, number>>({
    vocals: 0,
    bass: 0,
    drums: 0,
    melody: 0,
    percussion: 0,
    backing: 0,
  });

  // Pitch (-12..+12), Speed (0.5x..1.5x), and Keep Key (preserve pitch on speed change)
  const [pitchSemitones, setPitchSemitones] = useState(
    () => project.stemData.pitchSemitones ?? 0
  );
  const [playbackSpeed, setPlaybackSpeed] = useState(
    () => project.stemData.playbackSpeed ?? 1.0
  );
  const [preservePitch, setPreservePitch] = useState(
    () => project.stemData.preservePitch !== false
  );

  // A/B Section Looping
  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);
  const [abLoopEnabled, setAbLoopEnabled] = useState(false);
  type StemPresetMode =
    | 'all'
    | 'karaoke'
    | 'vocals-only'
    | 'backing-vocals-only'
    | 'piano-only'
    | 'melody-only'
    | 'bass-only'
    | 'drums-only'
    | 'percussion-only'
    | 'backing-only';

  const inferStemPreset = useCallback(
    (mute: Record<StemId, boolean>, solo: Record<StemId, boolean>): StemPresetMode | null => {
      const anySolo = Object.values(solo).some(Boolean);
      const anyMute = Object.values(mute).some(Boolean);
      if (!anySolo && !anyMute) return 'all';
      if (
        !anySolo &&
        mute.vocals &&
        !mute.bass &&
        !mute.drums &&
        !mute.melody &&
        !mute.percussion &&
        !mute.backing
      ) {
        return 'karaoke';
      }
      const soloKeys = (Object.keys(solo) as StemId[]).filter((k) => solo[k]);
      if (soloKeys.length === 1) {
        const k = soloKeys[0];
        if (k === 'vocals') return 'vocals-only';
        if (k === 'bass') return 'bass-only';
        if (k === 'drums') return 'drums-only';
        if (k === 'melody') return 'piano-only';
        if (k === 'percussion') return 'percussion-only';
        if (k === 'backing') return 'backing-only';
      }
      return null;
    },
    []
  );

  const [activePreset, setActivePreset] = useState<StemPresetMode | null>(() =>
    inferStemPreset(
      project.stemData.stemMute || { ...DEFAULT_STEM_FLAGS },
      project.stemData.stemSolo || { ...DEFAULT_STEM_FLAGS }
    )
  );

  // Lyrics Mode (View synced vs Edit)
  const [editingLyrics, setEditingLyrics] = useState(false);

  // Mic vocal overdub recording state inside Stems
  const [isRecording, setIsRecording] = useState(false);
  const [micActive, setMicActive] = useState(false);
  const [micMonitor, setMicMonitor] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);
  const [recordFeedback, setRecordFeedback] = useState<string | null>(null);
  const [missingUserSongName, setMissingUserSongName] = useState<string | null>(null);
  const [micInputs, setMicInputs] = useState<AudioInputOption[]>([]);
  const [selectedMicDeviceId, setSelectedMicDeviceId] = useState<string>('auto');
  const [rawMicMode, setRawMicMode] = useState<boolean>(false);
  const [activeMicLabel, setActiveMicLabel] = useState<string>('');
  const [usingBluetoothMic, setUsingBluetoothMic] = useState<boolean>(false);

  const [waveformZoom, setWaveformZoom] = useState<number>(1);
  const waveformZoomRef = useRef<number>(1);
  waveformZoomRef.current = waveformZoom;

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const waveformScrollRef = useRef<HTMLDivElement | null>(null);
  const waveformBoxRef = useRef<HTMLDivElement | null>(null);
  const playedWaveformMaskRef = useRef<HTMLDivElement | null>(null);
  const playheadLineRef = useRef<HTMLDivElement | null>(null);
  const manualWaveformScrollUntilRef = useRef<number>(0);
  const pendingWaveformZoomAnchorRef = useRef<{
    ratio: number;
    viewportOffsetPx: number;
  } | null>(null);
  const meterScratchRef = useRef<Float32Array<ArrayBuffer> | null>(null);
  const stemGraphRef = useRef<SixStemGraph | null>(null);
  const sourceNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const overdubSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const overdubExtraNodesRef = useRef<AudioNode[]>([]);
  const overdubGainRef = useRef<GainNode | null>(null);
  const currentSecRef = useRef(0);
  const isPlayingRef = useRef(false);
  const isRecordingRef = useRef(false);
  const isScrubbingRef = useRef(false);
  const speedRef = useRef(1.0);
  const loopARef = useRef<number | null>(null);
  const loopBRef = useRef<number | null>(null);
  const abLoopRef = useRef(false);
  const rafRef = useRef<number | null>(null);
  const bgIntervalRef = useRef<number | null>(null);
  const playTokenRef = useRef(0);
  const anchorCtxTimeRef = useRef(0);
  const anchorOffsetSecRef = useRef(0);

  // Mic recording refs (dual raw hardware mic + post-FX safety backup)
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
  const recordStartSecRef = useRef(0);
  const finalizeRecordingRef = useRef<(() => Promise<void>) | null>(null);
  const micMonitorRef = useRef(micMonitor);
  micMonitorRef.current = micMonitor;
  const projectRef = useRef(project);
  projectRef.current = project;

  const stemVolRef = useRef(stemVol);
  const stemMuteRef = useRef(stemMute);
  const stemSoloRef = useRef(stemSolo);
  const pitchRef = useRef(pitchSemitones);
  const preservePitchRef = useRef(preservePitch);
  const isVisibleRef = useRef(isVisible);
  const loadedProjectIdRef = useRef(project.id);
  const trackNameRef = useRef(project.stemData.trackName);
  const audioBufferRef = useRef<AudioBuffer | null>(null);
  const autoPlayOnLoadRef = useRef(false);
  const handlePlayPauseRef = useRef<() => Promise<void>>(async () => {});
  const handleSeekRef = useRef<(sec: number) => Promise<void>>(async () => {});
  const pausePlaybackRef = useRef<() => void>(() => {});
  const launchSourceAtOffsetRef = useRef<(graph: SixStemGraph, offsetSec: number, overrideBuffer?: AudioBuffer) => void>(() => {});

  stemVolRef.current = stemVol;
  stemMuteRef.current = stemMute;
  stemSoloRef.current = stemSolo;
  pitchRef.current = pitchSemitones;
  preservePitchRef.current = preservePitch;
  isVisibleRef.current = isVisible;
  trackNameRef.current = project.stemData.trackName;
  audioBufferRef.current = audioBuffer;
  loopARef.current = loopA;
  loopBRef.current = loopB;
  abLoopRef.current = abLoopEnabled;

  useEffect(() => {
    if (!draggingLibraryTrack) {
      setDropZoneHover(null);
    }
  }, [draggingLibraryTrack]);

  // Restore saved stem mixer splits when switching active project
  useEffect(() => {
    if (loadedProjectIdRef.current !== project.id) {
      loadedProjectIdRef.current = project.id;
      const nextMute = project.stemData.stemMute || { ...DEFAULT_STEM_FLAGS };
      const nextSolo = project.stemData.stemSolo || { ...DEFAULT_STEM_FLAGS };
      setStemVol(project.stemData.stemVol || { ...DEFAULT_STEM_VOL });
      setStemMute(nextMute);
      setStemSolo(nextSolo);
      setPitchSemitones(project.stemData.pitchSemitones ?? 0);
      setPlaybackSpeed(project.stemData.playbackSpeed ?? 1.0);
      setPreservePitch(project.stemData.preservePitch !== false);
      setActivePreset(inferStemPreset(nextMute, nextSolo));
    }
  }, [project.id, project.stemData, inferStemPreset]);

  const stemPersistTimerRef = useRef<number | null>(null);

  const flushStemSettingsSync = useCallback(() => {
    if (stemPersistTimerRef.current !== null) {
      window.clearTimeout(stemPersistTimerRef.current);
      stemPersistTimerRef.current = null;
    }
    const nextStemData = {
      ...projectRef.current.stemData,
      stemVol: stemVolRef.current,
      stemMute: stemMuteRef.current,
      stemSolo: stemSoloRef.current,
      pitchSemitones: pitchRef.current,
      playbackSpeed: speedRef.current,
      preservePitch: preservePitchRef.current,
    };
    projectRef.current = { ...projectRef.current, stemData: nextStemData };
    onUpdateProject((prev) => ({
      ...prev,
      stemData: {
        ...prev.stemData,
        stemVol: stemVolRef.current,
        stemMute: stemMuteRef.current,
        stemSolo: stemSoloRef.current,
        pitchSemitones: pitchRef.current,
        playbackSpeed: speedRef.current,
        preservePitch: preservePitchRef.current,
      },
    }));
  }, [onUpdateProject]);

  // Register synchronous flush so clicking Save ALWAYS captures latest Stems faders/pitch/speed/keep-key
  useEffect(() => {
    if (!onRegisterBeforeSaveFlush) return;
    onRegisterBeforeSaveFlush(flushStemSettingsSync);
    return () => {
      onRegisterBeforeSaveFlush(null);
    };
  }, [flushStemSettingsSync, onRegisterBeforeSaveFlush]);

  // Persist stem mixer splits, pitch, speed, and keep-key into project state
  useEffect(() => {
    if (stemPersistTimerRef.current !== null) {
      window.clearTimeout(stemPersistTimerRef.current);
    }
    stemPersistTimerRef.current = window.setTimeout(() => {
      stemPersistTimerRef.current = null;
      onUpdateProject((prev) => ({
        ...prev,
        stemData: {
          ...prev.stemData,
          stemVol,
          stemMute,
          stemSolo,
          pitchSemitones,
          playbackSpeed,
          preservePitch,
        },
      }));
    }, 180);
    return () => {
      if (stemPersistTimerRef.current !== null) {
        window.clearTimeout(stemPersistTimerRef.current);
        stemPersistTimerRef.current = null;
      }
    };
  }, [stemVol, stemMute, stemSolo, pitchSemitones, playbackSpeed, preservePitch, onUpdateProject]);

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
    if (overdubSourcesRef.current.length > 0) {
      for (const s of overdubSourcesRef.current) {
        try {
          s.stop();
          s.disconnect();
        } catch {
          // ignore
        }
      }
      overdubSourcesRef.current = [];
    }
    if (overdubExtraNodesRef.current.length > 0) {
      for (const n of overdubExtraNodesRef.current) {
        try {
          n.disconnect();
        } catch {
          // ignore
        }
      }
      overdubExtraNodesRef.current = [];
    }
  }, []);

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

      // Re-resume AudioContext AFTER getUserMedia() so EarPods/mobile audio output never cuts out!
      const ctx = await audioHub.forceResumeContext();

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
  }, [disableMic, micMonitor, rawMicMode, selectedMicDeviceId]);

  // Sync live mic monitor gain
  useEffect(() => {
    if (micMonitorGainRef.current) {
      const ctx = audioHub.getContext();
      micMonitorGainRef.current.gain.setTargetAtTime(micMonitor ? 0.85 : 0, ctx.currentTime, 0.02);
    }
  }, [micMonitor]);

  // Sync Vocal FX & AutoPitch with project vocal track & key
  useEffect(() => {
    const vocalTrack =
      project.tracks.find((t) => t.armed && t.type === 'mic') ||
      project.tracks.find((t) => t.type === 'mic');
    if (vocalTrack && vocalChainRef.current) {
      vocalChainRef.current.updateFx(vocalTrack.vocalFx);
      vocalChainRef.current.updateAutoPitch(
        vocalTrack.autoPitch,
        project.musicalKey,
        project.musicalScale
      );
    }
    if (overdubGainRef.current && vocalTrack) {
      const ctx = audioHub.getContext();
      overdubGainRef.current.gain.setTargetAtTime(
        vocalTrack.muted ? 0 : vocalTrack.volume * CHANNEL_HEADROOM_GAIN,
        ctx.currentTime,
        0.02
      );
    }
  }, [project.tracks, project.musicalKey, project.musicalScale]);

  // Live mic input meter animation while mic is active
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
          const arr = micMeterScratchRef.current;
          micAnalyserRef.current.getFloatTimeDomainData(arr);
          let peak = 0;
          for (let i = 0; i < arr.length; i += 2) {
            const v = Math.abs(arr[i]);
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

  const ensureGraph = useCallback(async () => {
    const ctx = audioHub.getContext();
    if (!stemGraphRef.current) {
      try {
        await ensureStemPitchWorklet(ctx);
      } catch {
        // fallback cleanly without worklet if unavailable
      }
      if (!stemGraphRef.current) {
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
        const graph = buildSixStemGraph(ctx, pitchNode);
        // Full unity gain preserves the exact loudness, punch, beat & bass of the original song
        const unityGain = ctx.createGain();
        unityGain.gain.value = SINGLE_SONG_UNITY_GAIN;
        graph.output.connect(unityGain);
        unityGain.connect(audioHub.getMasterInput());
        stemGraphRef.current = graph;
      }
    }
    return stemGraphRef.current;
  }, []);

  const loadedStemKeyRef = useRef<string | null>(null);

  // Load stem audio from session / IndexedDB pool, waiting cleanly while IndexedDB hydrates
  useEffect(() => {
    const blobId = project.stemData.audioBlobId;
    const cachedBuf = blobId ? audioBufferMap.current.get(blobId) || null : null;
    const targetKey = `${project.id}:${blobId || '__demo__'}`;

    // Wait cleanly for IndexedDB hydration if a user track is referenced and not yet decoded
    if (blobId && !cachedBuf && isAudioHydrating) {
      setIsLoading(true);
      return;
    }

    // Avoid redundant re-init if the exact same source buffer is already loaded
    if (loadedStemKeyRef.current === targetKey && audioBufferRef.current) {
      return;
    }

    let cancelled = false;
    const initBuffer = async () => {
      setIsLoading(true);
      playTokenRef.current += 1;
      isPlayingRef.current = false;
      setIsPlaying(false);
      stopSource();
      globalAudio.clearOwner('stems');
      anchorOffsetSecRef.current = 0;
      currentSecRef.current = 0;
      setCurrentSec(0);
      try {
        const ctx = audioHub.getContext();
        let loaded: AudioBuffer | null = blobId ? audioBufferMap.current.get(blobId) || null : null;
        if (!loaded && blobId) {
          const matching = sharedTracks.find((t) => t.id === blobId);
          if (matching) {
            loaded = await onResolveSharedBuffer(matching);
          }
        }
        if (!loaded && blobId) {
          // Do NOT silently overwrite a real user song with the sample demo beat!
          if (!cancelled) {
            loadedStemKeyRef.current = targetKey;
            audioBufferRef.current = null;
            setAudioBuffer(null);
            setPeaks([]);
            setMissingUserSongName(projectRef.current.stemData.trackName || 'Your uploaded song');
          }
          return;
        }
        if (!cancelled) {
          setMissingUserSongName(null);
        }
        if (!loaded) {
          loaded = await createDemoSongBuffer(ctx.sampleRate);
        }
        if (!cancelled) {
          loadedStemKeyRef.current = targetKey;
          audioBufferRef.current = loaded;
          setAudioBuffer(loaded);
          setPeaks(computeWaveformPeaks(loaded, 720));
          const graph = await ensureGraph();
          if (!cancelled && autoPlayOnLoadRef.current) {
            autoPlayOnLoadRef.current = false;
            if (ctx.state !== 'running') {
              await audioHub.resumeContext();
            }
            if (!cancelled) {
              globalAudio.claim('stems', () => pausePlaybackRef.current(), {
                title: trackNameRef.current,
                subtitle: '6-Stem Isolator',
                returnLabel: 'Return to Mixer',
                currentSec: 0,
                durationSec: loaded.duration,
                isPlaying: true,
                onTogglePlay: () => void handlePlayPauseRef.current(),
                onSeek: (sec) => void handleSeekRef.current(sec),
              });
              isPlayingRef.current = true;
              setIsPlaying(true);
              launchSourceAtOffsetRef.current(graph, 0, loaded);
            }
          }
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };
    void initBuffer();
    return () => {
      cancelled = true;
    };
  }, [
    project.id,
    project.stemData.audioBlobId,
    audioHydrationTick,
    isAudioHydrating,
    audioBufferMap,
    sharedTracks,
    onResolveSharedBuffer,
    ensureGraph,
    stopSource,
  ]);

  const getLivePlaybackSec = useCallback(() => {
    if (!isPlayingRef.current || isScrubbingRef.current || !sourceNodeRef.current) {
      return currentSecRef.current;
    }
    const ctx = audioHub.getContext();
    const elapsedCtx = Math.max(0, ctx.currentTime - anchorCtxTimeRef.current);
    const live = anchorOffsetSecRef.current + elapsedCtx * speedRef.current;
    return audioBuffer ? Math.min(audioBuffer.duration, live) : live;
  }, [audioBuffer]);

  // Push live stem gains whenever faders / M / S change
  useEffect(() => {
    const graph = stemGraphRef.current;
    if (!graph) return;
    const hasSolo = Object.values(stemSolo).some(Boolean);
    graph.setStemLevels({
      vocals: (hasSolo ? stemSolo.vocals : !stemMute.vocals) ? stemVol.vocals : 0,
      bass: (hasSolo ? stemSolo.bass : !stemMute.bass) ? stemVol.bass : 0,
      drums: (hasSolo ? stemSolo.drums : !stemMute.drums) ? stemVol.drums : 0,
      melody: (hasSolo ? stemSolo.melody : !stemMute.melody) ? stemVol.melody : 0,
      percussion: (hasSolo ? stemSolo.percussion : !stemMute.percussion) ? stemVol.percussion : 0,
      backing: (hasSolo ? stemSolo.backing : !stemMute.backing) ? stemVol.backing : 0,
    });
  }, [stemVol, stemMute, stemSolo]);

  // Push live pitch semitones (with automatic compensation when Keep Key is enabled for Speed changes)
  useEffect(() => {
    const speedComp =
      preservePitch && Math.abs(playbackSpeed - 1) > 0.01 ? -12 * Math.log2(playbackSpeed) : 0;
    const effectiveShift = Math.max(-12, Math.min(12, pitchSemitones + speedComp));
    stemGraphRef.current?.setPitchSemitones(effectiveShift);
  }, [pitchSemitones, playbackSpeed, preservePitch]);

  // Push live playback speed and re-anchor playhead offset smoothly
  useEffect(() => {
    if (isPlayingRef.current && sourceNodeRef.current) {
      const ctx = audioHub.getContext();
      const nowPos = getLivePlaybackSec();
      anchorOffsetSecRef.current = nowPos;
      anchorCtxTimeRef.current = ctx.currentTime;
      currentSecRef.current = nowPos;
      sourceNodeRef.current.playbackRate.setValueAtTime(playbackSpeed, ctx.currentTime);
    }
    speedRef.current = playbackSpeed;
  }, [playbackSpeed, getLivePlaybackSec]);

  const launchSourceAtOffset = useCallback(
    (graph: SixStemGraph, offsetSec: number, overrideBuffer?: AudioBuffer) => {
      const targetBuf = overrideBuffer || audioBufferRef.current;
      if (!targetBuf) return;
      stopSource();
      const ctx = audioHub.getContext();
      const vols = stemVolRef.current;
      const mutes = stemMuteRef.current;
      const solos = stemSoloRef.current;
      const hasSolo = Object.values(solos).some(Boolean);

      graph.setStemLevels({
        vocals: (hasSolo ? solos.vocals : !mutes.vocals) ? vols.vocals : 0,
        bass: (hasSolo ? solos.bass : !mutes.bass) ? vols.bass : 0,
        drums: (hasSolo ? solos.drums : !mutes.drums) ? vols.drums : 0,
        melody: (hasSolo ? solos.melody : !mutes.melody) ? vols.melody : 0,
        percussion: (hasSolo ? solos.percussion : !mutes.percussion) ? vols.percussion : 0,
        backing: (hasSolo ? solos.backing : !mutes.backing) ? vols.backing : 0,
      });
      const speedComp =
        preservePitchRef.current && Math.abs(speedRef.current - 1) > 0.01
          ? -12 * Math.log2(speedRef.current)
          : 0;
      const effectiveShift = Math.max(-12, Math.min(12, pitchRef.current + speedComp));
      graph.setPitchSemitones(effectiveShift);

      const src = ctx.createBufferSource();
      src.buffer = targetBuf;
      src.playbackRate.value = speedRef.current;
      src.connect(graph.input);
      globalAudio.registerSource('stems', src);

      const maxStart = Math.max(0, targetBuf.duration - 0.05);
      const clamped = Math.max(0, Math.min(maxStart, offsetSec));
      const startCtxTime = ctx.currentTime + 0.005;
      anchorCtxTimeRef.current = startCtxTime;
      anchorOffsetSecRef.current = clamped;
      currentSecRef.current = clamped;
      setCurrentSec(clamped);

      src.start(startCtxTime, clamped);
      sourceNodeRef.current = src;

      // Schedule ALL audible recorded mic vocal tracks on top of the stems in real time
      const micTracks = projectRef.current.tracks.filter(
        (t) => t.type === 'mic' && t.clips.length > 0
      );
      const anyMicSolo = micTracks.some((t) => t.solo);
      const audibleMicTracks = micTracks.filter((t) => (anyMicSolo ? t.solo : !t.muted));
      if (audibleMicTracks.length > 0) {
        if (!overdubGainRef.current) {
          const og = ctx.createGain();
          og.connect(audioHub.getMasterInput());
          overdubGainRef.current = og;
        }
        overdubGainRef.current.gain.setValueAtTime(1.0, ctx.currentTime);
        const speed = Math.max(0.5, speedRef.current);
        for (const micTrack of audibleMicTracks) {
          const trGain = ctx.createGain();
          trGain.gain.setValueAtTime(micTrack.volume * CHANNEL_HEADROOM_GAIN, ctx.currentTime);
          if (Math.abs(micTrack.pan || 0) >= 0.005) {
            const panNode = ctx.createStereoPanner();
            panNode.pan.setValueAtTime(micTrack.pan, ctx.currentTime);
            trGain.connect(panNode);
            panNode.connect(overdubGainRef.current);
            overdubExtraNodesRef.current.push(panNode);
          } else {
            trGain.connect(overdubGainRef.current);
          }
          overdubExtraNodesRef.current.push(trGain);

          for (const clip of micTrack.clips) {
            if (!clip.audioBlobId) continue;
            const vBuf = audioBufferMap.current.get(clip.audioBlobId);
            if (!vBuf || vBuf.duration <= 0.02) continue;
            const clipDur = clip.durationSec > 0 ? clip.durationSec : vBuf.duration;
            const clipEnd = clip.startSec + clipDur;
            if (clipEnd <= clamped) continue;

            const vSrc = ctx.createBufferSource();
            vSrc.buffer = vBuf;
            vSrc.playbackRate.value = speed;
            vSrc.connect(trGain);
            globalAudio.registerSource('stems', vSrc);

            const maxBufOffset = Math.max(0, vBuf.duration - 0.015);
            if (clamped <= clip.startSec) {
              const delaySec = (clip.startSec - clamped) / speed;
              const playOffset = Math.max(0, Math.min(maxBufOffset, clip.offsetSec));
              const playDur = Math.max(0.01, Math.min(clipDur, vBuf.duration - playOffset));
              vSrc.start(startCtxTime + delaySec, playOffset, playDur);
            } else {
              const passed = clamped - clip.startSec;
              const playOffset = Math.max(0, Math.min(maxBufOffset, clip.offsetSec + passed));
              const remaining = Math.max(0.01, Math.min(clipDur - passed, vBuf.duration - playOffset));
              vSrc.start(startCtxTime, playOffset, remaining);
            }
            overdubSourcesRef.current.push(vSrc);
          }
        }
      }
    },
    [audioBufferMap, stopSource]
  );

  const startFromOffset = useCallback(
    async (offsetSec: number, overrideBuffer?: AudioBuffer) => {
      const targetBuf = overrideBuffer || audioBufferRef.current;
      if (!targetBuf) return;
      const token = ++playTokenRef.current;
      stopSource();
      const ctx = audioHub.getContext();
      if (ctx.state !== 'running') {
        await audioHub.resumeContext();
      }
      const graph = stemGraphRef.current || (await ensureGraph());
      if (token !== playTokenRef.current || !isPlayingRef.current || isScrubbingRef.current) {
        return;
      }
      launchSourceAtOffset(graph, offsetSec, targetBuf);
    },
    [ensureGraph, launchSourceAtOffset, stopSource]
  );

  const pausePlayback = useCallback(() => {
    const livePos = getLivePlaybackSec();
    playTokenRef.current += 1;
    isPlayingRef.current = false;
    setIsPlaying(false);
    stopSource();
    anchorOffsetSecRef.current = livePos;
    currentSecRef.current = livePos;
    setCurrentSec(livePos);
    globalAudio.release('stems');
    const buf = audioBufferRef.current;
    if (buf) {
      globalAudio.syncProgress('stems', livePos, buf.duration, false);
    }
  }, [getLivePlaybackSec, stopSource]);

  const zoomWaveformTo = useCallback((nextZoomRaw: number, focalClientX?: number) => {
    const clamped = Math.max(1, Math.min(8, Math.round(nextZoomRaw * 20) / 20));
    const prevZoom = waveformZoomRef.current;
    if (Math.abs(clamped - prevZoom) < 0.02) return;

    const scroller = waveformScrollRef.current;
    const box = waveformBoxRef.current;
    let ratio = audioBuffer?.duration ? currentSecRef.current / Math.max(0.01, audioBuffer.duration) : 0;
    let viewportOffsetPx = scroller ? scroller.clientWidth * 0.5 : 160;

    if (scroller && box && scroller.clientWidth > 0 && box.clientWidth > 0) {
      const scrollerRect = scroller.getBoundingClientRect();
      if (typeof focalClientX === 'number') {
        viewportOffsetPx = Math.max(0, Math.min(scroller.clientWidth, focalClientX - scrollerRect.left));
      } else {
        const playheadX = ratio * box.clientWidth - scroller.scrollLeft;
        viewportOffsetPx =
          playheadX >= 0 && playheadX <= scroller.clientWidth ? playheadX : scroller.clientWidth * 0.4;
      }
      ratio = Math.max(0, Math.min(1, (scroller.scrollLeft + viewportOffsetPx) / box.clientWidth));
    }

    manualWaveformScrollUntilRef.current = performance.now() + 1800;
    pendingWaveformZoomAnchorRef.current = { ratio, viewportOffsetPx };
    waveformZoomRef.current = clamped;
    setWaveformZoom(clamped);
  }, [audioBuffer]);

  useLayoutEffect(() => {
    const anchor = pendingWaveformZoomAnchorRef.current;
    if (!anchor) return;
    pendingWaveformZoomAnchorRef.current = null;
    const scroller = waveformScrollRef.current;
    const box = waveformBoxRef.current;
    if (!scroller || !box || scroller.clientWidth <= 0) return;
    const totalW = scroller.clientWidth * waveformZoom;
    const maxScroll = Math.max(0, totalW - scroller.clientWidth);
    const desired = Math.max(0, Math.min(maxScroll, anchor.ratio * totalW - anchor.viewportOffsetPx));
    scroller.scrollLeft = desired;
  }, [waveformZoom]);

  useEffect(() => {
    const scroller = waveformScrollRef.current;
    if (!scroller) return;

    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey && !e.altKey) return;
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.0045);
      zoomWaveformTo(waveformZoomRef.current * factor, e.clientX);
    };

    let pinchStartDist = 0;
    let pinchStartZoom = 1;

    const getPinch = (t1: Touch, t2: Touch) => ({
      dist: Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY),
      midX: (t1.clientX + t2.clientX) * 0.5,
    });

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        const { dist } = getPinch(e.touches[0], e.touches[1]);
        pinchStartDist = Math.max(12, dist);
        pinchStartZoom = waveformZoomRef.current;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      e.preventDefault();
      const { dist, midX } = getPinch(e.touches[0], e.touches[1]);
      if (pinchStartDist <= 0) {
        pinchStartDist = Math.max(12, dist);
        pinchStartZoom = waveformZoomRef.current;
        return;
      }
      zoomWaveformTo(pinchStartZoom * (dist / pinchStartDist), midX);
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        pinchStartDist = 0;
      }
    };

    scroller.addEventListener('wheel', onWheel, { passive: false });
    scroller.addEventListener('touchstart', onTouchStart, { passive: false });
    scroller.addEventListener('touchmove', onTouchMove, { passive: false });
    scroller.addEventListener('touchend', onTouchEnd, { passive: true });
    scroller.addEventListener('touchcancel', onTouchEnd, { passive: true });
    return () => {
      scroller.removeEventListener('wheel', onWheel);
      scroller.removeEventListener('touchstart', onTouchStart);
      scroller.removeEventListener('touchmove', onTouchMove);
      scroller.removeEventListener('touchend', onTouchEnd);
      scroller.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [zoomWaveformTo]);

  const syncPlayheadDom = useCallback((sec: number, dur: number) => {
    const pct = Math.max(0, Math.min(100, (sec / Math.max(0.01, dur)) * 100));
    if (playheadLineRef.current) {
      playheadLineRef.current.style.left = `${pct}%`;
    }
    if (playedWaveformMaskRef.current) {
      playedWaveformMaskRef.current.style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
    }
    const scroller = waveformScrollRef.current;
    if (
      scroller &&
      waveformZoomRef.current > 1.02 &&
      isPlayingRef.current &&
      !isScrubbingRef.current &&
      performance.now() >= manualWaveformScrollUntilRef.current
    ) {
      const totalW = scroller.scrollWidth;
      const viewW = scroller.clientWidth;
      const playheadX = (pct / 100) * totalW;
      const maxScroll = Math.max(0, totalW - viewW);
      if (playheadX < scroller.scrollLeft + 24 || playheadX > scroller.scrollLeft + viewW - 24) {
        scroller.scrollLeft = Math.max(0, Math.min(maxScroll, playheadX - viewW * 0.35));
      }
    }
  }, []);

  // Playback & Meter loop: 60fps direct playhead + throttled meters ONLY when visible;
  // lightweight 150ms background check for A-B loop & mini-player when tab is hidden
  useEffect(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (bgIntervalRef.current !== null) {
      window.clearInterval(bgIntervalRef.current);
      bgIntervalRef.current = null;
    }

    if (!isPlaying || !audioBuffer) {
      if (!isPlaying) {
        setStemMeters({ vocals: 0, bass: 0, drums: 0, melody: 0, percussion: 0, backing: 0 });
      }
      return;
    }

    const advancePlayback = (): { next: number; ended: boolean } => {
      if (!isPlayingRef.current || isScrubbingRef.current || !sourceNodeRef.current) {
        return { next: currentSecRef.current, ended: false };
      }
      const prevSec = currentSecRef.current;
      let next = getLivePlaybackSec();

      if (
        abLoopRef.current &&
        loopARef.current !== null &&
        loopBRef.current !== null &&
        loopBRef.current > loopARef.current + 0.2 &&
        prevSec < loopBRef.current &&
        next >= loopBRef.current
      ) {
        next = loopARef.current;
        if (stemGraphRef.current) {
          launchSourceAtOffset(stemGraphRef.current, next);
        } else {
          void startFromOffset(next);
        }
      } else if (next >= audioBuffer.duration - 0.03) {
        playTokenRef.current += 1;
        isPlayingRef.current = false;
        setIsPlaying(false);
        stopSource();
        anchorOffsetSecRef.current = 0;
        currentSecRef.current = 0;
        setCurrentSec(0);
        syncPlayheadDom(0, audioBuffer.duration);
        globalAudio.clearOwner('stems');
        return { next: 0, ended: true };
      }

      currentSecRef.current = next;
      globalAudio.syncProgress('stems', next, audioBuffer.duration, true);
      return { next, ended: false };
    };

    if (!isVisible) {
      bgIntervalRef.current = window.setInterval(() => {
        advancePlayback();
      }, 150);
      return () => {
        if (bgIntervalRef.current !== null) {
          window.clearInterval(bgIntervalRef.current);
          bgIntervalRef.current = null;
        }
      };
    }

    // Sync immediately upon returning to this tab
    const immediateSec = getLivePlaybackSec();
    currentSecRef.current = immediateSec;
    setCurrentSec(immediateSec);
    syncPlayheadDom(immediateSec, audioBuffer.duration);

    let lastClockUiMs = 0;
    let lastMeterUiMs = 0;

    const tick = (nowMs: number) => {
      if (!isPlayingRef.current || !isVisibleRef.current) return;
      const { next, ended } = advancePlayback();
      if (ended) return;

      syncPlayheadDom(next, audioBuffer.duration);

      if (nowMs - lastClockUiMs >= 60) {
        lastClockUiMs = nowMs;
        setCurrentSec(next);
      }

      const graph = stemGraphRef.current;
      if (graph && nowMs - lastMeterUiMs >= 45) {
        lastMeterUiMs = nowMs;
        const readPeak = (an: AnalyserNode) => {
          const needed = an.fftSize;
          if (!meterScratchRef.current || meterScratchRef.current.length !== needed) {
            meterScratchRef.current = new Float32Array(needed);
          }
          const arr = meterScratchRef.current;
          an.getFloatTimeDomainData(arr);
          let pk = 0;
          for (let i = 0; i < arr.length; i += 4) {
            const v = Math.abs(arr[i]);
            if (v > pk) pk = v;
          }
          return Math.min(1, pk * 2.2);
        };
        setStemMeters({
          vocals: readPeak(graph.analysers.vocals),
          bass: readPeak(graph.analysers.bass),
          drums: readPeak(graph.analysers.drums),
          melody: readPeak(graph.analysers.melody),
          percussion: readPeak(graph.analysers.percussion),
          backing: readPeak(graph.analysers.backing),
        });
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [
    isPlaying,
    isVisible,
    audioBuffer,
    getLivePlaybackSec,
    launchSourceAtOffset,
    startFromOffset,
    stopSource,
    syncPlayheadDom,
  ]);

  useEffect(() => {
    return () => {
      playTokenRef.current += 1;
      isPlayingRef.current = false;
      isRecordingRef.current = false;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (bgIntervalRef.current !== null) window.clearInterval(bgIntervalRef.current);
      stopSource();
      disableMic();
      stemGraphRef.current?.dispose();
      stemGraphRef.current = null;
      globalAudio.stopOwner('stems');
    };
  }, [disableMic, stopSource]);

  const finalizeRecording = useCallback(async () => {
    if (!isRecordingRef.current) return;
    isRecordingRef.current = false;
    setIsRecording(false);

    const finalizePromise = (async () => {
      const rawMr = rawMicRecorderRef.current;
      rawMicRecorderRef.current = null;
      const fxMr = mediaRecorderRef.current;
      mediaRecorderRef.current = null;
      await Promise.all([stopMediaRecorderSafely(rawMr), stopMediaRecorderSafely(fxMr)]);

      const chunks = recordedChunksRef.current;
      recordedChunksRef.current = [];
      const fxBlobs = mediaRecBlobsRef.current;
      mediaRecBlobsRef.current = [];
      const rawMicBlobs = rawMicBlobsRef.current;
      rawMicBlobsRef.current = [];

      let targetTrack =
        projectRef.current.tracks.find((t) => t.armed && t.type === 'mic') ||
        projectRef.current.tracks.find((t) => t.type === 'mic');

      const ctx = await audioHub.forceResumeContext();
      const preferPostFx = Boolean(targetTrack?.autoPitch?.enabled && fxBlobs.length > 0);
      const { buffer: rawResolvedBuf, usedRawFallback } = await resolveBestRecordedBuffer({
        ctx,
        rawMicBlobs,
        pcmChunks: chunks,
        fxBlobs,
        preferPostFx,
      });

      if (!rawResolvedBuf || rawResolvedBuf.length < 256) {
        setRecordFeedback(
          'No mic signal captured — check Mic Source (try built-in mic with EarPods) and sing/speak while Rec is active.'
        );
        window.setTimeout(() => setRecordFeedback(null), 4500);
        return;
      }

      let addedNewTrack = false;
      if (!targetTrack) {
        const freshMic = createTrack('mic', projectRef.current.tracks.length, 'Lead Vocals');
        freshMic.armed = true;
        targetTrack = freshMic;
        addedNewTrack = true;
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
      const takeName = `Vocal Take ${targetTrack.clips.length + 1} (Stems)`;
      const clip: AudioClip = {
        id: makeId('clp'),
        name: takeName,
        startSec: Math.max(0, recordStartSecRef.current),
        offsetSec: 0,
        durationSec: audioBuf.duration,
        sourceDurationSec: audioBuf.duration,
        audioBlobId: blobId,
        peaks: computeWaveformPeaks(audioBuf, 480),
      };

      const nextTracks = addedNewTrack
        ? [
            ...projectRef.current.tracks.map((t) => ({ ...t, armed: false })),
            { ...targetTrack, clips: [...targetTrack.clips, clip] },
          ]
        : projectRef.current.tracks.map((t) =>
            t.id === targetTrack!.id ? { ...t, muted: false, clips: [...t.clips, clip] } : t
          );
      const nextProj = { ...projectRef.current, tracks: nextTracks, updatedAt: Date.now() };
      projectRef.current = nextProj;

      onUpdateProject((prev) => {
        const existing =
          prev.tracks.find((t) => t.id === targetTrack!.id) ||
          prev.tracks.find((t) => t.type === 'mic');
        if (!existing) {
          const fresh = { ...targetTrack!, clips: [clip] };
          return {
            ...prev,
            tracks: [...prev.tracks.map((t) => ({ ...t, armed: false })), fresh],
          };
        }
        return {
          ...prev,
          tracks: prev.tracks.map((t) =>
            t.id === existing.id ? { ...t, muted: false, clips: [...t.clips, clip] } : t
          ),
        };
      });
      // Persist recording metadata immediately to IndexedDB & snapshot so take is never lost
      onImmediatePersistSession?.(nextProj);

      let savedToDisk = true;
      if (onRegisterRecordedBuffer) {
        savedToDisk = await onRegisterRecordedBuffer(blobId, takeName, audioBuf);
      }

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
        setRecordFeedback(
          `✓ ${takeName} recorded and saved to "${targetTrack.name}" (ready in Stems & Studio).`
        );
      }
      window.setTimeout(() => setRecordFeedback(null), 4500);
      // Release mic hardware when not monitoring so Bluetooth EarPods immediately return to stereo A2DP!
      if (!micMonitorRef.current) {
        disableMic();
      }
    })();

    onRegisterPendingFinalize?.(finalizePromise);
    await finalizePromise;
  }, [audioBufferMap, disableMic, onImmediatePersistSession, onRegisterPendingFinalize, onRegisterRecordedBuffer, onUpdateProject]);

  finalizeRecordingRef.current = finalizeRecording;

  const handlePlayPause = async () => {
    if (!audioBuffer) return;
    if (isPlayingRef.current) {
      if (isRecordingRef.current) {
        await finalizeRecording();
      }
      pausePlayback();
      return;
    }
    const ctx = audioHub.getContext();
    if (ctx.state !== 'running') {
      await audioHub.resumeContext();
    }
    globalAudio.claim('stems', pausePlayback, {
      title: trackNameRef.current,
      subtitle: '6-Stem Isolator',
      returnLabel: 'Return to Mixer',
      currentSec: currentSecRef.current,
      durationSec: audioBuffer.duration,
      isPlaying: true,
      onTogglePlay: () => void handlePlayPause(),
      onSeek: (sec) => void handleSeek(sec),
    });
    isPlayingRef.current = true;
    setIsPlaying(true);
    await startFromOffset(currentSecRef.current);
  };

  const handleStop = () => {
    if (isRecordingRef.current) {
      void finalizeRecording();
    }
    playTokenRef.current += 1;
    isPlayingRef.current = false;
    setIsPlaying(false);
    stopSource();
    anchorOffsetSecRef.current = 0;
    currentSecRef.current = 0;
    setCurrentSec(0);
    setStemMeters({ vocals: 0, bass: 0, drums: 0, melody: 0, percussion: 0, backing: 0 });
    globalAudio.clearOwner('stems');
  };

  const handleToggleRecord = async () => {
    if (!audioBuffer) return;
    const ctx = audioHub.getContext();
    if (ctx.state !== 'running') {
      await audioHub.resumeContext();
    }
    if (isRecordingRef.current) {
      await finalizeRecording();
      pausePlayback();
      return;
    }

    const interruptedBefore = audioHub.getLastInterruptedAt();
    const wasPlayingBeforeMic = isPlayingRef.current;
    const resumeSec = wasPlayingBeforeMic ? getLivePlaybackSec() : currentSecRef.current;

    if (!micActive || !isMicStreamLive(micStreamRef.current)) {
      const ok = await enableMic();
      if (!ok) {
        setRecordFeedback('Microphone blocked — please allow mic permission to record over stems.');
        window.setTimeout(() => setRecordFeedback(null), 4000);
        return;
      }
    }

    // Guarantee AudioContext is running & clock advancing AFTER mic opens
    const postMicCtx = await audioHub.forceResumeContext();
    const wasInterrupted =
      audioHub.getLastInterruptedAt() > interruptedBefore ||
      postMicCtx.state !== 'running' ||
      !sourceNodeRef.current;

    recordedChunksRef.current = [];
    mediaRecBlobsRef.current = [];
    rawMicBlobsRef.current = [];
    recordStartSecRef.current = resumeSec;

    const activeVocalTrack =
      projectRef.current.tracks.find((t) => t.armed && t.type === 'mic') ||
      projectRef.current.tracks.find((t) => t.type === 'mic');

    // Single crystal-clear MediaRecorder directly on hardware mic stream (prevents mobile session resets/static)
    if (isMicStreamLive(micStreamRef.current)) {
      rawMicRecorderRef.current = createSafeMediaRecorder(micStreamRef.current!, (blob) => {
        rawMicBlobsRef.current.push(blob);
      });
    }
    // Secondary post-FX MediaRecorder only when AutoPitch is explicitly enabled
    if (activeVocalTrack?.autoPitch?.enabled && mediaDestRef.current?.stream) {
      mediaRecorderRef.current = createSafeMediaRecorder(mediaDestRef.current.stream, (blob) => {
        mediaRecBlobsRef.current.push(blob);
      });
    }

    isRecordingRef.current = true;
    setIsRecording(true);
    setRecordFeedback(null);

    if (!wasPlayingBeforeMic) {
      globalAudio.claim('stems', () => handleStop(), {
        title: trackNameRef.current,
        subtitle: '6-Stem Isolator (REC)',
        returnLabel: 'Return to Mixer',
        currentSec: resumeSec,
        durationSec: audioBuffer.duration,
        isPlaying: true,
        onTogglePlay: () => void handleToggleRecord(),
        onSeek: (sec) => void handleSeek(sec),
      });
      isPlayingRef.current = true;
      setIsPlaying(true);
      await startFromOffset(resumeSec);
    } else if (wasInterrupted) {
      // Only re-launch if Android/iOS actually interrupted the audio context during mic open
      const graph = await ensureGraph();
      launchSourceAtOffset(graph, resumeSec);
    }
  };

  const handleSeek = async (sec: number) => {
    if (!audioBuffer) return;
    const maxSec = isPlayingRef.current
      ? Math.max(0, audioBuffer.duration - 0.06)
      : audioBuffer.duration;
    const clamped = Math.max(0, Math.min(maxSec, sec));
    anchorOffsetSecRef.current = clamped;
    anchorCtxTimeRef.current = audioHub.getContext().currentTime;
    currentSecRef.current = clamped;
    setCurrentSec(clamped);
    globalAudio.syncProgress('stems', clamped, audioBuffer.duration, isPlayingRef.current);

    if (isPlayingRef.current) {
      const ctx = audioHub.getContext();
      if (ctx.state === 'running' && stemGraphRef.current) {
        playTokenRef.current += 1;
        launchSourceAtOffset(stemGraphRef.current, clamped);
      } else {
        await startFromOffset(clamped);
      }
    }
  };

  launchSourceAtOffsetRef.current = launchSourceAtOffset;
  pausePlaybackRef.current = pausePlayback;
  handlePlayPauseRef.current = handlePlayPause;
  handleSeekRef.current = handleSeek;

  const handleDropSharedTrackOnStems = async (e: React.DragEvent<HTMLElement>) => {
    if (!isSharedTrackDragEvent(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    const entry = extractDroppedTrackEntry(e.dataTransfer, sharedTracks);
    setDraggingSharedTrack(null);
    setDropZoneHover(null);
    if (!entry) return;

    const ctx = audioHub.getContext();
    if (ctx.state !== 'running') {
      await audioHub.resumeContext();
    }

    const buf = await onResolveSharedBuffer(entry);
    if (!buf) return;

    if (entry.id === project.stemData.audioBlobId && audioBufferRef.current) {
      trackNameRef.current = entry.name;
      anchorOffsetSecRef.current = 0;
      currentSecRef.current = 0;
      setCurrentSec(0);
      globalAudio.claim('stems', pausePlayback, {
        title: entry.name,
        subtitle: '6-Stem Isolator',
        returnLabel: 'Return to Mixer',
        currentSec: 0,
        durationSec: audioBufferRef.current.duration,
        isPlaying: true,
        onTogglePlay: () => void handlePlayPauseRef.current(),
        onSeek: (sec) => void handleSeekRef.current(sec),
      });
      isPlayingRef.current = true;
      setIsPlaying(true);
      await startFromOffset(0, audioBufferRef.current);
      return;
    }

    const { key, scale, chords } = analyzeChordsAndKey(buf, entry.bpm);
    trackNameRef.current = entry.name;
    autoPlayOnLoadRef.current = true;
    setLoopA(null);
    setLoopB(null);
    setAbLoopEnabled(false);

    onUpdateProject((prev) => ({
      ...prev,
      stemData: {
        ...prev.stemData,
        trackName: entry.name,
        audioBlobId: entry.id,
        detectedBpm: entry.bpm,
        detectedKey: key,
        detectedScale: scale,
        chords,
      },
    }));
  };

  const beginWaveformScrub = (clientX: number, clientY: number, pointerType: string) => {
    const el = waveformBoxRef.current;
    if (!el || !audioBuffer) return;
    const dur = audioBuffer.duration || 1;
    const calcSec = (cx: number) => {
      const rect = el.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (cx - rect.left) / Math.max(1, rect.width)));
      return ratio * dur;
    };

    const startX = clientX;
    const startY = clientY;
    const isTouch = pointerType !== 'mouse';
    const isTouchPanZoomed = isTouch && waveformZoomRef.current > 1.02;
    let didScrub = !isTouch;
    let abortedForScroll = false;

    const enterScrub = (cx: number) => {
      isScrubbingRef.current = true;
      playTokenRef.current += 1;
      if (isPlayingRef.current) {
        stopSource();
      }
      const firstSec = calcSec(cx);
      anchorOffsetSecRef.current = firstSec;
      currentSecRef.current = firstSec;
      syncPlayheadDom(firstSec, dur);
      setCurrentSec(firstSec);
    };

    if (!isTouch) {
      enterScrub(clientX);
    }

    let scrubRaf = 0;
    let pendingClientX = clientX;

    const cleanup = () => {
      if (scrubRaf) cancelAnimationFrame(scrubRaf);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    };

    const onMove = (ev: PointerEvent) => {
      if (abortedForScroll) return;
      if (!didScrub) {
        const dx = Math.abs(ev.clientX - startX);
        const dy = Math.abs(ev.clientY - startY);
        if (isTouchPanZoomed) {
          if (dx >= 8 || dy >= 8) {
            abortedForScroll = true;
            manualWaveformScrollUntilRef.current = performance.now() + 2500;
            cleanup();
          }
          return;
        }
        if (dy >= 8 && dy >= dx) {
          abortedForScroll = true;
          cleanup();
          return;
        }
        if (dx >= 8 && dx > dy) {
          didScrub = true;
          enterScrub(ev.clientX);
        } else {
          return;
        }
      }

      pendingClientX = ev.clientX;
      if (scrubRaf) return;
      scrubRaf = requestAnimationFrame(() => {
        scrubRaf = 0;
        const nextSec = calcSec(pendingClientX);
        anchorOffsetSecRef.current = nextSec;
        currentSecRef.current = nextSec;
        syncPlayheadDom(nextSec, dur);
        setCurrentSec(nextSec);
      });
    };

    const onUp = (ev: PointerEvent) => {
      cleanup();
      if (abortedForScroll) return;
      if (isTouch && !didScrub && Math.hypot(ev.clientX - startX, ev.clientY - startY) > 10) {
        return;
      }
      isScrubbingRef.current = false;
      const finalSec = calcSec(ev.clientX);
      syncPlayheadDom(finalSec, dur);
      void handleSeek(finalSec);
    };

    const onCancel = () => {
      cleanup();
      isScrubbingRef.current = false;
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  const handleUploadTrack = async (file: File) => {
    setIsLoading(true);
    handleStop();
    try {
      let decoded: AudioBuffer;
      let blobId = `stem_${Date.now().toString(36)}`;
      let trackName = file.name.replace(/\.[^.]+$/, '');
      let bpm = 120;

      if (onRegisterAudioFile) {
        const registered = await onRegisterAudioFile(file);
        decoded = registered.buffer;
        blobId = registered.entry.id;
        trackName = registered.entry.name;
        bpm = registered.entry.bpm;
      } else {
        const ctx = audioHub.getContext();
        const ab = await file.arrayBuffer();
        decoded = await ctx.decodeAudioData(ab);
        audioBufferMap.current.set(blobId, decoded);
        bpm = detectBpmFromBuffer(decoded);
      }

      const { key, scale, chords } = analyzeChordsAndKey(decoded, bpm);

      setMissingUserSongName(null);
      setAudioBuffer(decoded);
      setPeaks(computeWaveformPeaks(decoded, 720));
      setWaveformZoom(1);
      setLoopA(null);
      setLoopB(null);
      setAbLoopEnabled(false);

      const nextStemData = {
        ...projectRef.current.stemData,
        trackName,
        audioBlobId: blobId,
        detectedBpm: bpm,
        detectedKey: key,
        detectedScale: scale,
        chords,
      };
      const nextProj = { ...projectRef.current, stemData: nextStemData, updatedAt: Date.now() };
      projectRef.current = nextProj;
      loadedStemKeyRef.current = `${projectRef.current.id}:${blobId}`;

      onUpdateProject((prev) => ({
        ...prev,
        stemData: {
          ...prev.stemData,
          trackName,
          audioBlobId: blobId,
          detectedBpm: bpm,
          detectedKey: key,
          detectedScale: scale,
          chords,
        },
      }));
      onImmediatePersistSession?.(nextProj);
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
      setPeaks(computeWaveformPeaks(demo, 720));
      setWaveformZoom(1);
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

  const applyPracticeMode = useCallback(
    (
      mode:
        | 'all'
        | 'karaoke'
        | 'vocals-only'
        | 'backing-vocals-only'
        | 'piano-only'
        | 'melody-only'
        | 'bass-only'
        | 'drums-only'
        | 'percussion-only'
        | 'backing-only'
    ) => {
      const clearFlags: Record<StemId, boolean> = {
        vocals: false,
        bass: false,
        drums: false,
        melody: false,
        percussion: false,
        backing: false,
      };
      const defaultVol: Record<StemId, number> = {
        vocals: 1,
        bass: 1,
        drums: 1,
        melody: 1,
        percussion: 1,
        backing: 1,
      };

      setActivePreset(mode);
      setStemSolo(clearFlags);
      setStemMute(clearFlags);
      setStemVol(defaultVol);

      if (mode === 'karaoke') {
        setStemMute({ ...clearFlags, vocals: true });
      } else if (mode === 'vocals-only') {
        setStemSolo({ ...clearFlags, vocals: true });
        setStemVol({ ...defaultVol, vocals: 1.15 });
      } else if (mode === 'backing-vocals-only' || mode === 'backing-only') {
        setStemSolo({ ...clearFlags, backing: true });
        setStemVol({ ...defaultVol, backing: 1.2 });
      } else if (mode === 'piano-only' || mode === 'melody-only') {
        setStemSolo({ ...clearFlags, melody: true });
        setStemVol({ ...defaultVol, melody: 1.15 });
      } else if (mode === 'bass-only') {
        setStemSolo({ ...clearFlags, bass: true });
        setStemVol({ ...defaultVol, bass: 1.25 });
      } else if (mode === 'drums-only') {
        setStemSolo({ ...clearFlags, drums: true });
        setStemVol({ ...defaultVol, drums: 1.15 });
      } else if (mode === 'percussion-only') {
        setStemSolo({ ...clearFlags, percussion: true });
        setStemVol({ ...defaultVol, percussion: 1.25 });
      }
    },
    []
  );

  const handleExportCurrentStemMix = async () => {
    flushStemSettingsSync();
    if (onExportStemWav) {
      await onExportStemWav();
      return;
    }
    if (!audioBuffer) return;
    const latest = projectRef.current;
    const snapshot: StudioProject = {
      ...latest,
      stemData: {
        ...latest.stemData,
        stemVol: stemVolRef.current,
        stemMute: stemMuteRef.current,
        stemSolo: stemSoloRef.current,
        pitchSemitones: pitchRef.current,
        playbackSpeed: speedRef.current,
        preservePitch: preservePitchRef.current,
      },
    };
    const rendered = await renderStemMixdown(snapshot, audioBuffer, audioBufferMap.current);
    const wav = encodeAudioBufferToWav(rendered);
    const safe = (snapshot.stemData.trackName || snapshot.name || 'infinity-stems').replace(/[^a-z0-9-_]+/gi, '_');
    triggerBlobDownload(wav, `${safe}_stems_mastered.wav`);
    void sendStudioNotification(
      'Export Complete',
      'Export Complete: Your studio master is ready!',
      'wav-export'
    );
  };

  const displayedSpeedShift =
    !preservePitch && Math.abs(playbackSpeed - 1) > 0.01 ? Math.round(12 * Math.log2(playbackSpeed)) : 0;
  const shiftedKey = transposeKey(project.stemData.detectedKey, pitchSemitones + displayedSpeedShift);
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

  const handleToggleStemMute = useCallback((id: StemId) => {
    setActivePreset(null);
    setStemMute((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const handleToggleStemSolo = useCallback((id: StemId, shiftKey: boolean) => {
    setActivePreset(null);
    setStemSolo((prev) => {
      const isCurrentlySolo = prev[id];
      if (shiftKey) {
        const nextVal = !isCurrentlySolo;
        if (nextVal) {
          setStemMute((m) => (m[id] ? { ...m, [id]: false } : m));
        }
        return { ...prev, [id]: nextVal };
      }
      const onlyThisAlready =
        isCurrentlySolo && Object.entries(prev).filter(([, v]) => v).length === 1;
      const cleared: Record<StemId, boolean> = {
        vocals: false,
        bass: false,
        drums: false,
        melody: false,
        percussion: false,
        backing: false,
      };
      if (onlyThisAlready) {
        return cleared;
      }
      setStemMute((m) => (m[id] ? { ...m, [id]: false } : m));
      return { ...cleared, [id]: true };
    });
  }, []);

  const handleChangeStemVol = useCallback((id: StemId, value: number) => {
    setStemVol((prev) => ({ ...prev, [id]: value }));
  }, []);

  const anyStemSolo = useMemo(() => Object.values(stemSolo).some(Boolean), [stemSolo]);
  const duration = audioBuffer?.duration || 1;
  const progressPct = Math.max(0, Math.min(100, (currentSec / duration) * 100));

  return (
    <div className="p-3 sm:p-4 lg:p-6 max-w-[1440px] mx-auto w-full max-w-full overflow-x-clip space-y-4 sm:space-y-5">
      {/* Top Track Loader & Analysis Bar */}
      <div className="studio-panel rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-3 sm:gap-4 min-w-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-11 w-11 rounded-2xl bg-[#16161C] border border-[#26262E] flex items-center justify-center shrink-0">
            <FileAudio className="w-5 h-5 text-[#00E5FF]" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="font-display text-sm sm:text-base font-bold text-white truncate max-w-full">
                {project.stemData.trackName}
              </h1>
              <ProUnlockedBadge label="6-STEM PRO" />
            </div>
            <div className="text-xs text-zinc-400 font-mono-tabular flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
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
            className="px-4 py-2 rounded-full artist-cta-gradient text-white text-xs font-bold inline-flex items-center gap-1.5 hover:brightness-110 transition-all duration-150 active:scale-95 cursor-pointer"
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
            className="px-3.5 py-2 rounded-full bg-[#18181D] hover:bg-[#22222A] border border-[#26262E] text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors duration-150 active:scale-95 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#00E5FF]" />
            <span>Load Demo Track</span>
          </button>
          {audioBuffer && (
            <>
              {onExplodeStemsToStudio && (
                <button
                  type="button"
                  disabled={isExplodingStems}
                  onClick={async () => {
                    setIsExplodingStems(true);
                    try {
                      await onExplodeStemsToStudio({
                        sourceBuffer: audioBuffer,
                        trackName: project.stemData.trackName,
                        bpm: project.stemData.detectedBpm,
                        musicalKey: project.stemData.detectedKey,
                        musicalScale: project.stemData.detectedScale,
                        sourceBlobId: project.stemData.audioBlobId,
                      });
                    } finally {
                      setIsExplodingStems(false);
                    }
                  }}
                  className="px-3.5 py-2 rounded-full bg-[#00E5FF]/15 hover:bg-[#00E5FF]/25 border border-[#00E5FF]/45 text-xs font-bold text-[#00E5FF] inline-flex items-center gap-1.5 transition-colors duration-150 active:scale-95 disabled:opacity-60 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#00E5FF]" />
                  <span>{isExplodingStems ? 'Splitting...' : 'Explode 6 Stems → Studio'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleExportCurrentStemMix}
                className="px-4 py-2 rounded-full bg-[#F12C4C]/15 hover:bg-[#F12C4C]/25 border border-[#F12C4C]/45 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors duration-150 active:scale-95 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#F12C4C]" />
                <span>Download .WAV</span>
              </button>
            </>
          )}
          {onSaveChanges && (
            <button
              type="button"
              onClick={() => {
                flushStemSettingsSync();
                onSaveChanges();
              }}
              title={`Save 6-stem mix, key/speed, mastering & vocal takes into "${project.name}"`}
              className={`px-3.5 py-2 rounded-full border text-xs font-bold inline-flex items-center gap-1.5 transition-colors duration-150 active:scale-95 cursor-pointer ${
                justSaved
                  ? 'bg-emerald-500 border-emerald-400 text-black'
                  : hasUnsavedChanges
                  ? 'bg-[#F12C4C] border-[#F12C4C] text-white hover:bg-[#ff3b5c]'
                  : 'bg-[#12121A] border-[#262634] hover:border-[#F12C4C] text-white'
              }`}
            >
              {justSaved ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>Saved!</span>
                </>
              ) : (
                <>
                  <BookmarkPlus className={`w-3.5 h-3.5 ${hasUnsavedChanges ? 'text-white' : 'text-[#F12C4C]'}`} />
                  <span>{hasUnsavedChanges ? 'Save Changes' : 'Save Project'}</span>
                </>
              )}
            </button>
          )}
          {onOpenSaveModal && (
            <button
              type="button"
              onClick={() => {
                flushStemSettingsSync();
                onOpenSaveModal();
              }}
              title={`Save "${project.name}" as a separate new copy`}
              className="px-3 py-2 rounded-full bg-[#12121A] hover:bg-[#1A1A26] border border-[#262634] hover:border-[#00E5FF]/55 text-xs font-semibold text-zinc-200 inline-flex items-center gap-1.5 transition-colors duration-150 active:scale-95 cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5 text-[#00E5FF]" />
              <span>Save As Copy</span>
            </button>
          )}
        </div>
      </div>

      {/* Waveform Scrubber + A/B Section Looping (Drop Target) */}
      <div
        onDragOver={(e) => {
          if (!isSharedTrackDragEvent(e.dataTransfer)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          if (dropZoneHover !== 'waveform') setDropZoneHover('waveform');
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) {
            setDropZoneHover((prev) => (prev === 'waveform' ? null : prev));
          }
        }}
        onDrop={(e) => void handleDropSharedTrackOnStems(e)}
        className={`studio-panel rounded-2xl p-4 sm:p-5 space-y-3.5 min-w-0 relative transition-all duration-200 ${
          dropZoneHover === 'waveform'
            ? 'ring-2 ring-[#00E5FF] border-[#00E5FF] bg-[#00E5FF]/[0.06] shadow-[0_0_24px_rgba(0,229,255,0.22)]'
            : draggingLibraryTrack
              ? 'ring-1 ring-[#00E5FF]/35'
              : ''
        }`}
      >
        {dropZoneHover === 'waveform' && (
          <div className="absolute top-3 right-3.5 z-30 px-3 py-1 rounded-full bg-[#09090B]/95 border border-[#00E5FF] text-[11px] font-mono-tabular font-bold text-[#00E5FF] shadow-lg pointer-events-none">
            Drop here to load &amp; play in 6-Stem Isolator
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
          <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => void handleSeek(0)}
              disabled={!audioBuffer || isLoading}
              title="Rewind to Start (0:00)"
              aria-label="Rewind to Start"
              className="h-9 w-9 rounded-full bg-[#18181D] border border-[#26262E] text-zinc-300 hover:text-white hover:border-white/25 inline-flex items-center justify-center disabled:opacity-50 transition-colors duration-150 active:scale-95 cursor-pointer"
            >
              <SkipBack className="w-3.5 h-3.5 fill-current" />
            </button>
            <button
              type="button"
              onClick={() => void handleSeek(getLivePlaybackSec() - 5)}
              disabled={!audioBuffer || isLoading}
              title="Step Back 5 Seconds (-5s)"
              aria-label="Step Back 5 Seconds"
              className="h-9 px-3 rounded-full bg-[#18181D] border border-[#26262E] text-zinc-300 hover:text-white hover:border-white/25 text-xs font-mono-tabular font-semibold inline-flex items-center gap-1 disabled:opacity-50 transition-colors duration-150 active:scale-95 cursor-pointer"
            >
              <Rewind className="w-3.5 h-3.5" />
              <span>5s</span>
            </button>
            <button
              type="button"
              onClick={handlePlayPause}
              disabled={!audioBuffer || isLoading}
              className="h-9 px-5 rounded-full artist-cta-gradient text-white text-xs font-bold inline-flex items-center gap-1.5 hover:brightness-110 disabled:opacity-50 transition-all duration-150 active:scale-95 cursor-pointer"
            >
              {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current" />}
              <span>{isPlaying ? 'Pause' : 'Play'}</span>
            </button>
            <button
              type="button"
              onClick={handleStop}
              className="h-9 px-3.5 rounded-full bg-[#18181D] border border-[#26262E] text-zinc-300 hover:text-white hover:border-white/25 text-xs font-medium inline-flex items-center gap-1.5 transition-colors duration-150 active:scale-95 cursor-pointer"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>Stop</span>
            </button>
            <button
              type="button"
              onClick={() => void handleSeek(getLivePlaybackSec() + 5)}
              disabled={!audioBuffer || isLoading}
              title="Step Forward 5 Seconds (+5s)"
              aria-label="Step Forward 5 Seconds"
              className="h-9 px-3 rounded-full bg-[#18181D] border border-[#26262E] text-zinc-300 hover:text-white hover:border-white/25 text-xs font-mono-tabular font-semibold inline-flex items-center gap-1 disabled:opacity-50 transition-colors duration-150 active:scale-95 cursor-pointer"
            >
              <span>5s</span>
              <FastForward className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void handleToggleRecord()}
              disabled={!audioBuffer || isLoading}
              title="Record vocals over the stems (saves directly onto Lead Vocals)"
              className={`h-9 px-3.5 rounded-full border text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 transition-colors duration-150 active:scale-95 cursor-pointer ${
                isRecording
                  ? 'bg-[#F12C4C] border-[#F12C4C] text-white'
                  : 'bg-[#F12C4C]/15 border-[#F12C4C]/45 text-[#F12C4C] hover:bg-[#F12C4C]/25'
              }`}
            >
              <Circle className={`w-3 h-3 fill-current ${isRecording ? 'animate-pulse' : ''}`} />
              <span>{isRecording ? 'Stop Rec' : 'Rec Vocals'}</span>
            </button>
            <button
              type="button"
              onClick={() => setMicMonitor((m) => !m)}
              title="Hear your live mic voice while recording"
              className={`h-9 px-3 rounded-full border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                micMonitor
                  ? 'bg-[#00E5FF]/15 border-[#00E5FF]/55 text-[#00E5FF]'
                  : 'bg-[#18181D] border-[#26262E] text-zinc-400 hover:text-white'
              }`}
            >
              <Headphones className="w-3.5 h-3.5" />
              <span>{micMonitor ? 'Monitor On' : 'Monitor'}</span>
            </button>
            <div className="font-mono-tabular text-xs text-zinc-200 bg-[#09090B] border border-[#26262E] rounded-full px-3.5 py-2">
              {formatClock(currentSec)} / {formatClock(duration)}
            </div>
          </div>

          {/* A/B Section Loop & Waveform Zoom Controls */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <div
              className="inline-flex items-center gap-1 rounded-lg bg-[#09090B] border border-[#26262E] p-0.5 mr-1"
              aria-label="Stem waveform zoom controls"
            >
              <button
                type="button"
                onClick={() => zoomWaveformTo(waveformZoomRef.current / 1.35)}
                disabled={waveformZoom <= 1.01}
                aria-label="Zoom out stem waveform"
                title="Zoom Out (Ctrl + Scroll / Pinch)"
                className="h-7 w-7 rounded-md text-zinc-300 hover:text-white hover:bg-[#1E1E26] disabled:opacity-35 flex items-center justify-center cursor-pointer transition-colors"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => zoomWaveformTo(1)}
                title="Reset waveform zoom to Fit (100%)"
                className="h-7 px-1.5 rounded-md text-[11px] font-mono-tabular font-semibold text-zinc-200 hover:text-[#00E5FF] hover:bg-[#1E1E26] cursor-pointer transition-colors min-w-[44px] text-center"
              >
                {Math.round(waveformZoom * 100)}%
              </button>
              <input
                type="range"
                min={100}
                max={800}
                step={10}
                value={Math.round(waveformZoom * 100)}
                onChange={(e) => zoomWaveformTo(Number(e.target.value) / 100)}
                aria-label="Stem waveform zoom slider"
                className="hidden sm:block studio-slider w-20 mx-1"
              />
              <button
                type="button"
                onClick={() => zoomWaveformTo(waveformZoomRef.current * 1.35)}
                disabled={waveformZoom >= 7.98}
                aria-label="Zoom in stem waveform"
                title="Zoom In (Ctrl + Scroll / Pinch)"
                className="h-7 w-7 rounded-md text-zinc-300 hover:text-white hover:bg-[#1E1E26] disabled:opacity-35 flex items-center justify-center cursor-pointer transition-colors"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              {waveformZoom > 1.02 && (
                <button
                  type="button"
                  onClick={() => zoomWaveformTo(1)}
                  title="Fit full song into view"
                  className="h-7 px-2 rounded-md text-[10px] font-semibold text-zinc-300 hover:text-white hover:bg-[#1E1E26] inline-flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <Maximize2 className="w-3 h-3" />
                  <span>Fit</span>
                </button>
              )}
            </div>

            <span className="text-[11px] text-zinc-400 mr-1">Practice Loop:</span>
            <button
              type="button"
              onClick={() => setLoopA(currentSec)}
              className={`px-3 py-1.5 rounded-full border text-xs font-mono-tabular transition-colors duration-150 active:scale-95 cursor-pointer ${
                loopA !== null
                  ? 'bg-[#00E5FF]/15 border-[#00E5FF]/50 text-[#00E5FF]'
                  : 'bg-[#18181D] border-[#26262E] text-zinc-300 hover:border-white/25'
              }`}
            >
              Set A {loopA !== null ? `(${formatClock(loopA)})` : ''}
            </button>
            <button
              type="button"
              onClick={() => setLoopB(currentSec)}
              className={`px-3 py-1.5 rounded-full border text-xs font-mono-tabular transition-colors duration-150 active:scale-95 cursor-pointer ${
                loopB !== null
                  ? 'bg-[#F12C4C]/15 border-[#F12C4C]/50 text-[#F12C4C]'
                  : 'bg-[#18181D] border-[#26262E] text-zinc-300 hover:border-white/25'
              }`}
            >
              Set B {loopB !== null ? `(${formatClock(loopB)})` : ''}
            </button>
            <button
              type="button"
              disabled={loopA === null || loopB === null}
              onClick={() => setAbLoopEnabled((v) => !v)}
              className={`px-3 py-1.5 rounded-full border text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-40 transition-colors duration-150 active:scale-95 cursor-pointer ${
                abLoopEnabled
                  ? 'bg-[#00E5FF] border-[#00E5FF] text-[#09090B]'
                  : 'bg-[#18181D] border-[#26262E] text-zinc-300 hover:border-white/25'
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
                className="p-1.5 rounded-full text-zinc-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
                title="Clear A/B Loop"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Interactive Zoomable & Scrubbable Waveform Display */}
        <div
          data-waveform-scroller="true"
          ref={waveformScrollRef}
          onScroll={() => {
            if (waveformZoomRef.current > 1.02) {
              manualWaveformScrollUntilRef.current = performance.now() + 2500;
            }
          }}
          className={`w-full rounded-xl bg-[#09090B] border border-[#26262E] overflow-y-hidden select-none ${
            waveformZoom > 1.02 ? 'overflow-x-auto touch-pan-x touch-pan-y' : 'overflow-x-hidden touch-pan-y'
          }`}
        >
          <div
            ref={waveformBoxRef}
            style={{ width: `${waveformZoom * 100}%`, minWidth: '100%' }}
            onPointerDown={(e) => {
              if (e.pointerType === 'mouse') {
                e.preventDefault();
              }
              beginWaveformScrub(e.clientX, e.clientY, e.pointerType);
            }}
            role="slider"
            aria-label="Stem track playhead"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(currentSec)}
            className="relative h-20 cursor-ew-resize select-none"
          >
            {/* A-B Shaded Region */}
            {loopA !== null && loopB !== null && loopB > loopA && (
              <div
                style={{
                  left: `${(loopA / duration) * 100}%`,
                  width: `${((loopB - loopA) / duration) * 100}%`,
                }}
                className="absolute top-0 bottom-0 bg-[#00E5FF]/15 border-x border-[#00E5FF]/60 pointer-events-none z-10"
              />
            )}

            {/* Base Unplayed High-Detail Waveform */}
            <div className="absolute inset-0 px-2 py-1.5 pointer-events-none">
              <WaveformCanvas
                peaks={peaks}
                audioBuffer={audioBuffer}
                durationSec={duration}
                color="#71717A"
                fillOpacity={0.55}
                baselineColor="rgba(255,255,255,0.14)"
                barWidth={2}
                barGap={1}
              />
            </div>

            {/* Played Artist Gradient High-Detail Waveform Overlay (clipped smoothly at 60fps) */}
            <div
              ref={playedWaveformMaskRef}
              style={{ clipPath: `inset(0 ${100 - progressPct}% 0 0)` }}
              className="absolute inset-0 px-2 py-1.5 pointer-events-none"
            >
              <WaveformCanvas
                peaks={peaks}
                audioBuffer={audioBuffer}
                durationSec={duration}
                color="#00E5FF"
                gradientStops={['#F12C4C', '#38BDF8', '#00E5FF']}
                fillOpacity={0.98}
                baselineColor="rgba(0,229,255,0.48)"
                barWidth={2}
                barGap={1}
              />
            </div>

            {/* Scrubbable Playhead Needle & Top Dot Indicator */}
            <div
              ref={playheadLineRef}
              style={{ left: `${progressPct}%` }}
              className="absolute top-0 bottom-0 w-[2px] bg-gradient-to-b from-white via-[#00E5FF] to-[#F12C4C] pointer-events-none z-20"
            >
              <div className="w-3 h-3 -ml-[5px] rounded-full bg-white mt-0.5 ring-2 ring-[#00E5FF]" />
            </div>
          </div>
        </div>

        {/* Missing User Song Warning (never silently swaps to demo beat!) */}
        {missingUserSongName && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-500/10 border border-amber-500/40 px-4 py-3 text-xs text-amber-200">
            <span>
              Audio file for <strong className="text-white">&ldquo;{missingUserSongName}&rdquo;</strong> isn&apos;t stored on this device yet. Re-import the song file to play &amp; split its stems (no sample beat was substituted).
            </span>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#09090B] font-bold cursor-pointer shrink-0"
            >
              Re-import Song
            </button>
          </div>
        )}

        {/* Vocal Overdub & Mic Recording Status Strip */}
        {(() => {
          const micTrack = project.tracks.find((t) => t.type === 'mic');
          const recordedTakeCount = micTrack
            ? micTrack.clips.filter((c) => Boolean(c.audioBlobId)).length
            : 0;
          if (!micActive && !isRecording && !micError && !recordFeedback && recordedTakeCount === 0) {
            return null;
          }
          return (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#0D0D14] border border-[#222230] px-3.5 py-2.5 text-xs">
              <div className="flex items-center gap-2.5 flex-wrap min-w-0">
                <span
                  className={`h-7 w-7 rounded-lg flex items-center justify-center shrink-0 ${
                    isRecording
                      ? 'bg-[#F12C4C] text-white'
                      : micActive
                      ? 'bg-[#00E5FF]/15 text-[#00E5FF]'
                      : 'bg-[#18181D] text-zinc-400'
                  }`}
                >
                  {micActive ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
                </span>

                {micActive && (
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-mono-tabular text-zinc-300">
                      {isRecording ? 'Recording Vocals' : 'Mic Armed'}
                    </span>
                    <div className="w-20 h-2 rounded-full bg-[#1B1B24] overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-[#00E5FF] to-[#F12C4C] transition-all duration-75"
                        style={{ width: `${Math.round(micLevel * 100)}%` }}
                      />
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-1.5">
                  <select
                    aria-label="Stems microphone input"
                    value={selectedMicDeviceId}
                    onFocus={() => void listAudioInputs().then(setMicInputs)}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSelectedMicDeviceId(nextId);
                      if (micActive) void enableMic(nextId, rawMicMode);
                    }}
                    className="h-7 px-2 rounded-lg bg-[#09090B] border border-[#26262E] text-[11px] text-zinc-200 outline-none focus:border-[#00E5FF] max-w-[180px]"
                  >
                    <option value="auto">Auto (BT-Safe Mic)</option>
                    {micInputs.map((d) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.isBluetooth ? `BT: ${d.label}` : d.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      const next = !rawMicMode;
                      setRawMicMode(next);
                      if (micActive) void enableMic(selectedMicDeviceId, next);
                    }}
                    title="BT-Safe keeps EarPods stereo & prevents dropouts. Raw disables processing for wired mics."
                    className={`h-7 px-2 rounded-lg border text-[10px] font-semibold cursor-pointer ${
                      rawMicMode
                        ? 'bg-amber-500/15 border-amber-500/50 text-amber-300'
                        : 'bg-emerald-500/15 border-emerald-500/45 text-emerald-300'
                    }`}
                  >
                    {rawMicMode ? 'Raw' : 'BT-Safe'}
                  </button>
                </div>

                {recordedTakeCount > 0 && micTrack && (
                  <span className="text-zinc-300 font-medium">
                    My Vocal Takes ({recordedTakeCount}) saved on{' '}
                    <strong className="text-white">{micTrack.name}</strong>
                  </span>
                )}

                {recordFeedback && (
                  <span className="text-emerald-400 font-semibold">{recordFeedback}</span>
                )}
                {micError && <span className="text-rose-400 font-medium">{micError}</span>}
                {micActive && usingBluetoothMic && activeMicLabel && (
                  <span className="text-amber-300 text-[11px]">
                    Using BT mic ({activeMicLabel}) — pick Phone/Laptop Mic to keep EarPods stereo.
                  </span>
                )}
              </div>

              {micTrack && recordedTakeCount > 0 && (
                <div className="flex items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateProject((prev) => ({
                        ...prev,
                        tracks: prev.tracks.map((t) =>
                          t.id === micTrack.id ? { ...t, muted: !t.muted } : t
                        ),
                      }))
                    }
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                      micTrack.muted
                        ? 'bg-amber-400 border-amber-400 text-[#09090B]'
                        : 'bg-[#18181D] border-[#2D2D38] text-zinc-200 hover:border-[#00E5FF]/50'
                    }`}
                  >
                    {micTrack.muted ? 'My Vocals Muted' : 'Hear My Vocals'}
                  </button>
                  <div className="flex items-center gap-1.5">
                    <Volume2 className="w-3.5 h-3.5 text-zinc-400" />
                    <input
                      type="range"
                      min={0}
                      max={1.25}
                      step={0.01}
                      value={micTrack.volume}
                      aria-label="Recorded vocal volume"
                      onChange={(e) => {
                        const vol = Number(e.target.value);
                        onUpdateProject((prev) => ({
                          ...prev,
                          tracks: prev.tracks.map((t) =>
                            t.id === micTrack.id ? { ...t, volume: vol } : t
                          ),
                        }));
                      }}
                      className="studio-slider w-20"
                    />
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {onTogglePlayRecording &&
          onDownloadRecordingWav &&
          onDeleteRecording && (
            <SavedRecordingsPanel
              compact
              title="Saved Vocal Recordings"
              recordings={savedRecordings}
              playingBlobId={playingRecordingId}
              onTogglePlay={onTogglePlayRecording}
              onDownloadWav={onDownloadRecordingWav}
              onDelete={onDeleteRecording}
            />
          )}
      </div>

      {/* Real-Time Bass Boost (110Hz) & Master Limiter Strip */}
      <MasterEqLimiterBar
        mastering={project.mastering}
        isVisible={isVisible}
        compactMarginClass="mx-0"
        onChangeMastering={(next) =>
          onUpdateProject((prev) => ({
            ...prev,
            mastering: next,
          }))
        }
      />

      {/* Main 12-Col Workspace: 6-Stem Mixer + Pitch/Speed + Chords & Lyrics */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5">
        {/* Left 7 Cols: 6-Channel Stem Isolator + Pitch/Speed Shifter */}
        <div className="lg:col-span-7 min-w-0 space-y-4 sm:space-y-5">
          {/* 6-Channel Precision AI Stem Isolator (Drop Target) */}
          <div
            onDragOver={(e) => {
              if (!isSharedTrackDragEvent(e.dataTransfer)) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'copy';
              if (dropZoneHover !== 'isolator') setDropZoneHover('isolator');
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                setDropZoneHover((prev) => (prev === 'isolator' ? null : prev));
              }
            }}
            onDrop={(e) => void handleDropSharedTrackOnStems(e)}
            className={`studio-panel rounded-2xl p-4 sm:p-5 space-y-4 min-w-0 relative transition-all duration-200 ${
              dropZoneHover === 'isolator'
                ? 'ring-2 ring-[#00E5FF] border-[#00E5FF] bg-[#00E5FF]/[0.06] shadow-[0_0_24px_rgba(0,229,255,0.22)]'
                : draggingLibraryTrack
                  ? 'ring-1 ring-[#00E5FF]/35'
                  : ''
            }`}
          >
            {dropZoneHover === 'isolator' && (
              <div className="absolute top-3 right-3.5 z-30 px-3 py-1 rounded-full bg-[#07090E]/95 border border-[#00E5FF] text-[11px] font-mono-tabular font-bold text-[#00E5FF] shadow-lg pointer-events-none">
                Drop here to load &amp; play stems
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="w-7 h-7 rounded-lg bg-[#00E5FF]/15 border border-[#00E5FF]/40 text-[#00E5FF] inline-flex items-center justify-center shrink-0">
                  <StemLayersIcon className="w-4 h-4" />
                </span>
                <h2 className="font-display text-sm font-bold text-white">6-Channel Stem Isolator</h2>
                <ProUnlockedBadge label="6 STEMS UNLOCKED" />
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                {(
                  [
                    { id: 'all', label: 'All Stems' },
                    { id: 'karaoke', label: 'Karaoke (No Vocals)' },
                    { id: 'vocals-only', label: 'Lead Vocals Only' },
                    { id: 'backing-vocals-only', label: 'Backing Vocals Only' },
                    { id: 'piano-only', label: 'Piano / Keys Only' },
                    { id: 'melody-only', label: 'Guitar / Melody Only' },
                    { id: 'bass-only', label: 'Bassline Only' },
                    { id: 'drums-only', label: 'Drums Only' },
                    { id: 'percussion-only', label: 'Hi-Hats & Percussion Only' },
                    { id: 'backing-only', label: 'Strings / Pads Only' },
                  ] as const
                ).map((preset) => {
                  const isActive = activePreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => applyPracticeMode(preset.id)}
                      className={`px-3 py-1.5 rounded-full border text-[11px] font-medium transition-colors duration-150 active:scale-95 cursor-pointer ${
                        isActive
                          ? 'bg-[#F12C4C] border-[#F12C4C] text-white font-bold shadow-[0_0_12px_rgba(241,44,76,0.28)]'
                          : 'bg-[#18181D] border-[#26262E] hover:border-white/25 hover:bg-[#22222A] text-zinc-200'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {STEM_META.map((stem) => {
                const muted = stemMute[stem.id];
                const solo = stemSolo[stem.id];
                const silencedBySolo = anyStemSolo && !solo;
                return (
                  <StemChannelCard
                    key={stem.id}
                    stem={stem}
                    vol={stemVol[stem.id]}
                    muted={muted}
                    solo={solo}
                    silencedBySolo={silencedBySolo}
                    meter={stemMeters[stem.id]}
                    onToggleMute={handleToggleStemMute}
                    onToggleSolo={handleToggleStemSolo}
                    onChangeVol={handleChangeStemVol}
                  />
                );
              })}
            </div>

            {/* Live Instruments Playing Now (Real-Time Instrument Activity Strip) */}
            {(() => {
              const INSTRUMENT_SHORT: Record<StemId, string> = {
                vocals: 'Lead Vocals',
                bass: 'Bass / 808',
                drums: 'Kick & Snare',
                melody: 'Guitar / Piano',
                percussion: 'Hi-Hats & Perc',
                backing: 'Strings & Pads',
              };
              const liveRows = STEM_META.map((stem) => {
                const audible = !stemMute[stem.id] && (!anyStemSolo || stemSolo[stem.id]) && stemVol[stem.id] > 0.02;
                const level = isPlaying && audible ? Math.min(1, stemMeters[stem.id]) : 0;
                const activeNow = isPlaying && audible && level >= 0.055;
                return { stem, audible, level, activeNow, shortLabel: INSTRUMENT_SHORT[stem.id] };
              });
              const passingNow = liveRows
                .filter((r) => r.activeNow)
                .sort((a, b) => b.level - a.level);

              return (
                <div className="rounded-xl bg-[#0B0B10] border border-[#1E1E29] p-3 sm:p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Volume2 className="w-3.5 h-3.5 text-[#00E5FF] shrink-0" />
                      <span className="text-xs font-bold text-white whitespace-nowrap">
                        Instruments Passing Now
                      </span>
                    </div>
                    <div className="text-[11px] font-mono-tabular text-zinc-300 truncate max-w-full">
                      {!isPlaying ? (
                        <span className="text-zinc-500">Press Play to detect active instruments</span>
                      ) : passingNow.length > 0 ? (
                        <span className="text-[#00E5FF] font-semibold">
                          {passingNow.map((r) => r.shortLabel).join(' · ')}
                        </span>
                      ) : (
                        <span className="text-zinc-400">Quiet passage — listening...</span>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {liveRows.map(({ stem, audible, level, activeNow, shortLabel }) => {
                      const pct = Math.round(level * 100);
                      return (
                        <button
                          key={`live_${stem.id}`}
                          type="button"
                          onClick={(e) => handleToggleStemSolo(stem.id, e.shiftKey)}
                          title={`Click to solo ${shortLabel}`}
                          className={`rounded-lg border px-2.5 py-2 text-left transition-colors cursor-pointer space-y-1.5 min-w-0 ${
                            activeNow
                              ? 'bg-[#14141D] text-white'
                              : 'bg-[#101016] border-[#1E1E28] text-zinc-400 hover:border-white/20'
                          }`}
                          style={
                            activeNow
                              ? {
                                  borderColor: `${stem.color}88`,
                                  boxShadow: `0 0 12px ${stem.color}22`,
                                }
                              : undefined
                          }
                        >
                          <div className="flex items-center justify-between gap-1.5 min-w-0">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{
                                  backgroundColor: activeNow ? stem.color : '#3F3F46',
                                }}
                                aria-hidden="true"
                              />
                              <span className="text-[11px] font-semibold truncate">
                                {shortLabel}
                              </span>
                            </div>
                            <span
                              className="text-[10px] font-mono-tabular shrink-0"
                              style={{ color: activeNow ? stem.color : undefined }}
                            >
                              {!audible ? 'Muted' : isPlaying ? (activeNow ? `${pct}%` : 'Idle') : 'Ready'}
                            </span>
                          </div>
                          <div className="h-1 rounded-full bg-[#1C1C26] overflow-hidden">
                            <div
                              className="h-full rounded-full transition-[width] duration-75"
                              style={{
                                width: `${pct}%`,
                                backgroundColor: stem.color,
                              }}
                            />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
          </div>

          {/* Pitch / Key Shifter & Speed / Tempo Changer */}
          <div className="studio-panel rounded-2xl p-4 sm:p-5 space-y-4 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="w-7 h-7 rounded-lg bg-[#00E5FF]/15 border border-[#00E5FF]/40 text-[#00E5FF] inline-flex items-center justify-center shrink-0">
                  <SlidersHorizontal className="w-4 h-4" />
                </span>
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
                className="px-3 py-1 rounded-full bg-[#18181D] border border-[#26262E] text-xs text-zinc-300 hover:text-white hover:border-white/25 transition-colors cursor-pointer"
              >
                Reset Both
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Pitch Shifter */}
              <div className="bg-[#111115] border border-[#26262E] rounded-xl p-4 space-y-2.5 min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="text-xs font-medium text-zinc-300 inline-flex items-center gap-1.5">
                    <Music2 className="w-3.5 h-3.5 text-[#00E5FF]" />
                    <span>Key / Pitch Shift</span>
                  </span>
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
                <div className="flex justify-between font-mono-tabular text-[10px] text-zinc-500">
                  <span>-12 st</span>
                  <button
                    type="button"
                    onClick={() => setPitchSemitones(0)}
                    className="hover:text-white transition-colors cursor-pointer"
                  >
                    Original Key
                  </button>
                  <span>+12 st</span>
                </div>
              </div>

              {/* Speed Shifter (Slow Motion & Faster Speed) */}
              <div className="bg-[#111115] border border-[#26262E] rounded-xl p-4 space-y-2.5 min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="text-xs font-medium text-zinc-300 inline-flex items-center gap-1.5">
                    <Gauge className="w-3.5 h-3.5 text-[#F12C4C]" />
                    <span>Playback Speed (Tempo)</span>
                  </span>
                  <span className="font-mono-tabular text-xs font-bold text-[#F12C4C]">
                    {playbackSpeed.toFixed(2)}x · {effectiveBpm} BPM
                  </span>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={1.5}
                  step={0.05}
                  value={playbackSpeed}
                  aria-label="Playback Speed (Tempo)"
                  onChange={(e) => setPlaybackSpeed(Number(e.target.value))}
                  className="studio-slider studio-slider-crimson w-full"
                />
                <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { value: 0.5, label: '0.5x Slow' },
                        { value: 0.75, label: '0.75x' },
                        { value: 1.0, label: '1.0x Normal' },
                        { value: 1.25, label: '1.25x' },
                        { value: 1.5, label: '1.5x Fast' },
                      ] as const
                    ).map((preset) => {
                      const isActive = Math.abs(playbackSpeed - preset.value) < 0.01;
                      return (
                        <button
                          key={preset.value}
                          type="button"
                          onClick={() => setPlaybackSpeed(preset.value)}
                          className={`px-2.5 py-1 rounded-full border font-mono-tabular text-[10px] font-semibold transition-colors duration-150 active:scale-95 cursor-pointer ${
                            isActive
                              ? 'bg-[#F12C4C] border-[#F12C4C] text-white'
                              : 'bg-[#18181D] border-[#26262E] text-zinc-300 hover:border-white/25 hover:text-white'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => setPreservePitch((v) => !v)}
                    aria-pressed={preservePitch}
                    title="Keep original vocal/instrument key when changing playback speed"
                    className={`px-2.5 py-1 rounded-full border text-[10px] font-semibold transition-colors cursor-pointer ${
                      preservePitch
                        ? 'bg-[#00E5FF]/15 border-[#00E5FF]/60 text-[#00E5FF]'
                        : 'bg-[#18181D] border-[#26262E] text-zinc-400 hover:text-white'
                    }`}
                  >
                    {preservePitch ? 'Keep Key: ON' : 'Tape Mode'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right 5 Cols: Chords Progression Timeline & Synced Lyrics Pad */}
        <div className="lg:col-span-5 min-w-0 space-y-4 sm:space-y-5">
          {/* Live Chord Progression Timeline */}
          <div className="studio-panel rounded-2xl p-4 sm:p-5 space-y-3 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 rounded-lg bg-[#00E5FF]/15 border border-[#00E5FF]/40 text-[#00E5FF] inline-flex items-center justify-center shrink-0">
                  <Music2 className="w-3.5 h-3.5" />
                </span>
                <h2 className="font-display text-sm font-bold text-white">
                  Detected Chord Progression
                </h2>
              </div>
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
                    className={`min-w-[70px] p-2.5 rounded-xl border text-center shrink-0 transition-colors duration-150 active:scale-95 cursor-pointer ${
                      isCurrent
                        ? 'bg-[#00E5FF]/15 border-[#00E5FF] text-white'
                        : 'bg-[#111115] border-[#26262E] text-zinc-300 hover:border-white/25'
                    }`}
                  >
                    <div className="font-display text-base font-bold">{ch.chord}</div>
                    <div className="font-mono-tabular text-[10px] text-zinc-400 mt-0.5">
                      {formatClock(ch.timeSec)}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Synced Lyrics Pad */}
          <div className="studio-panel rounded-2xl p-4 sm:p-5 space-y-3 min-w-0">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 rounded-lg bg-[#F12C4C]/15 border border-[#F12C4C]/40 text-[#F12C4C] inline-flex items-center justify-center shrink-0">
                  <AlignLeft className="w-3.5 h-3.5" />
                </span>
                <h2 className="font-display text-sm font-bold text-white">Synced Lyrics Pad</h2>
              </div>
              <button
                type="button"
                onClick={() => setEditingLyrics((v) => !v)}
                className="px-3 py-1 rounded-full bg-[#18181D] border border-[#26262E] hover:border-[#00E5FF]/50 text-xs font-medium text-zinc-200 transition-colors duration-150 active:scale-95 cursor-pointer"
              >
                {editingLyrics ? 'Done Editing' : 'Edit Lyrics'}
              </button>
            </div>

            {editingLyrics ? (
              <div className="space-y-2">
                <p className="text-[11px] text-zinc-400">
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
                  className="w-full rounded-xl bg-[#09090B] border border-[#26262E] p-3 text-sm text-white font-mono-tabular focus:outline-none focus:border-[#00E5FF]"
                />
              </div>
            ) : (
              <div className="h-64 overflow-y-auto rounded-xl bg-[#09090B] border border-[#26262E] p-3 space-y-1.5">
                {parsedLyrics.map((line, i) => {
                  const isActive = i === activeLyricIdx;
                  return (
                    <button
                      key={i}
                      type="button"
                      onClick={() => {
                        if (line.timeSec !== null) void handleSeek(line.timeSec);
                      }}
                      className={`w-full text-left px-3 py-1.5 rounded-lg text-sm transition-colors flex items-baseline gap-2.5 cursor-pointer ${
                        isActive
                          ? 'bg-[#00E5FF]/15 text-[#00E5FF] font-semibold'
                          : 'text-zinc-300 hover:bg-white/[0.04]'
                      }`}
                    >
                      {line.timeSec !== null && (
                        <span className="font-mono-tabular text-[11px] text-zinc-500 shrink-0">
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
