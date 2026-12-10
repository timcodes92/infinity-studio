import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  BookmarkPlus,
  Check,
  Disc,
  Disc3,
  Download,
  Edit3,
  FastForward,
  Gauge,
  Maximize2,
  Pause,
  Play,
  Radio,
  Rewind,
  RotateCcw,
  SkipBack,
  Sliders,
  Upload,
  Waves,
  Zap,
} from 'lucide-react';
import { audioHub, MASTERING_PRESETS } from '../../audio/audioContext';
import {
  createDJDeckDSP,
  DJDeckDSP,
  triggerAirhornFX,
  triggerSirenFX,
} from '../../audio/djEngine';
import { globalAudio } from '../../audio/globalAudioManager';
import { computeWaveformPeaks } from '../../audio/musicTheory';
import {
  createDemoDeckBBuffer,
  createDemoSongBuffer,
  detectBpmFromBuffer,
} from '../../audio/stemAnalyzer';
import { encodeAudioBufferToWav, renderProjectMixdown, triggerBlobDownload } from '../../audio/wavExporter';
import { sendStudioNotification } from '../../utils/studioNotifications';
import {
  extractDroppedTrackEntry,
  isSharedTrackDragEvent,
  setDraggingSharedTrack,
  useDraggingSharedTrack,
} from '../../audio/dragTrackStore';
import {
  DJDeckPersistedState,
  MasteringPresetId,
  MasteringSettings,
  SharedTrackEntry,
  StudioProject,
} from '../../types/studio';
import { OrganicWaveform } from '../OrganicWaveform';
import { ProUnlockedBadge } from '../ProUnlockedBadge';

interface MasteringDjViewProps {
  project: StudioProject;
  audioBufferMap: React.MutableRefObject<Map<string, AudioBuffer>>;
  audioHydrationTick?: number;
  isAudioHydrating?: boolean;
  sharedTracks: SharedTrackEntry[];
  pendingDeckTrack: {
    buffer: AudioBuffer;
    name: string;
    bpm: number;
    targetDeck?: 'A' | 'B';
    blobId?: string;
  } | null;
  isVisible?: boolean;
  justSaved?: boolean;
  onSaveChanges?: () => void;
  onOpenSaveModal?: () => void;
  onResolveSharedBuffer: (entry: SharedTrackEntry) => Promise<AudioBuffer | null>;
  onClearPendingDeckTrack: () => void;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject) => void;
  onRegisterAudioFile?: (file: File) => Promise<{ entry: SharedTrackEntry; buffer: AudioBuffer }>;
}

interface DeckUIState {
  name: string;
  bpm: number;
  duration: number;
  position: number;
  isPlaying: boolean;
  rate: number; // 0.84 to 1.16
  gain: number;
  eqLow: number; // -24 to +12
  eqMid: number;
  eqHigh: number;
  killLow: boolean;
  killMid: boolean;
  killHigh: boolean;
  echoActive: boolean;
  peaks: number[];
}

function makeInitialDeck(label: string): DeckUIState {
  return {
    name: label,
    bpm: 108,
    duration: 0,
    position: 0,
    isPlaying: false,
    rate: 1.0,
    gain: 0.9,
    eqLow: 0,
    eqMid: 0,
    eqHigh: 0,
    killLow: false,
    killMid: false,
    killHigh: false,
    echoActive: false,
    peaks: [],
  };
}

export const MasteringDjView: React.FC<MasteringDjViewProps> = ({
  project,
  audioBufferMap,
  audioHydrationTick = 0,
  isAudioHydrating = false,
  sharedTracks,
  pendingDeckTrack,
  isVisible = true,
  justSaved = false,
  onSaveChanges,
  onOpenSaveModal,
  onResolveSharedBuffer,
  onClearPendingDeckTrack,
  onUpdateProject,
  onRegisterAudioFile,
}) => {
  const m = project.mastering;
  const draggingLibraryTrack = useDraggingSharedTrack();
  const [dropDeckHover, setDropDeckHover] = useState<'A' | 'B' | null>(null);

  useEffect(() => {
    if (!draggingLibraryTrack) {
      setDropDeckHover(null);
    }
  }, [draggingLibraryTrack]);

  // Live Master Meters
  const [meters, setMeters] = useState({ peakL: 0, peakR: 0, lufs: -60, grDb: 0 });
  const [isExporting, setIsExporting] = useState(false);

  // Dual-Deck DJ State
  const [deckA, setDeckA] = useState<DeckUIState>(() => makeInitialDeck('Deck A — Empty'));
  const [deckB, setDeckB] = useState<DeckUIState>(() => makeInitialDeck('Deck B — Empty'));
  const [crossfader, setCrossfader] = useState(() => project.djDecks?.crossfader ?? 0.5); // 0 = A, 1 = B

  const deckABufferRef = useRef<AudioBuffer | null>(null);
  const deckBBufferRef = useRef<AudioBuffer | null>(null);
  const deckASourceRef = useRef<AudioBufferSourceNode | null>(null);
  const deckBSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const deckADspRef = useRef<DJDeckDSP | null>(null);
  const deckBDspRef = useRef<DJDeckDSP | null>(null);

  const deckARef = useRef(deckA);
  const deckBRef = useRef(deckB);
  const crossfaderRef = useRef(crossfader);
  deckARef.current = deckA;
  deckBRef.current = deckB;
  crossfaderRef.current = crossfader;

  const isVisibleRef = useRef(isVisible);
  isVisibleRef.current = isVisible;

  const primaryDeckRef = useRef<'A' | 'B'>('A');
  const deckBlobIdRef = useRef<{ A?: string; B?: string }>({});
  const deckLoadVersionRef = useRef<{ A: number; B: number }>({ A: 0, B: 0 });
  const hydratedProjectIdRef = useRef<string | null>(project.id);
  const deckPersistTimerRef = useRef<number | null>(null);

  const deckPlayTokenRef = useRef<{ A: number; B: number }>({ A: 0, B: 0 });
  const deckScrubbingRef = useRef<{ A: boolean; B: boolean }>({ A: false, B: false });
  const deckAnchorCtxTimeRef = useRef<{ A: number; B: number }>({ A: 0, B: 0 });
  const deckAnchorOffsetRef = useRef<{ A: number; B: number }>({ A: 0, B: 0 });
  const vinylBrakeTimerRef = useRef<{ A: number | null; B: number | null }>({ A: null, B: null });
  const deckPlayheadRef = useRef<{ A: HTMLDivElement | null; B: HTMLDivElement | null }>({ A: null, B: null });
  const deckPlayedMaskRef = useRef<{ A: HTMLDivElement | null; B: HTMLDivElement | null }>({ A: null, B: null });
  const deckPlatterRef = useRef<{ A: HTMLDivElement | null; B: HTMLDivElement | null }>({ A: null, B: null });
  const lastMeterZeroRef = useRef(true);

  const fileInputARef = useRef<HTMLInputElement | null>(null);
  const fileInputBRef = useRef<HTMLInputElement | null>(null);

  const buildDeckEntry = useCallback(
    (deck: 'A' | 'B', snapshot?: Partial<DJDeckPersistedState>): DJDeckPersistedState => {
      const ui = deck === 'A' ? deckARef.current : deckBRef.current;
      const blobId = snapshot?.blobId ?? deckBlobIdRef.current[deck];
      return {
        ...(blobId ? { blobId } : {}),
        name: snapshot?.name ?? ui.name,
        bpm: snapshot?.bpm ?? ui.bpm,
        rate: snapshot?.rate ?? ui.rate,
        gain: snapshot?.gain ?? ui.gain,
        eqLow: snapshot?.eqLow ?? ui.eqLow,
        eqMid: snapshot?.eqMid ?? ui.eqMid,
        eqHigh: snapshot?.eqHigh ?? ui.eqHigh,
        killLow: snapshot?.killLow ?? ui.killLow,
        killMid: snapshot?.killMid ?? ui.killMid,
        killHigh: snapshot?.killHigh ?? ui.killHigh,
      };
    },
    []
  );

  const persistDeckToProject = useCallback(
    (deck: 'A' | 'B', snapshot?: Partial<DJDeckPersistedState>) => {
      const entry = buildDeckEntry(deck, snapshot);
      onUpdateProject((prev) => ({
        ...prev,
        djDecks: {
          ...prev.djDecks,
          [deck === 'A' ? 'deckA' : 'deckB']: entry,
          crossfader: crossfaderRef.current,
        },
      }));
    },
    [buildDeckEntry, onUpdateProject]
  );

  const flushDjStateSync = useCallback(() => {
    if (deckPersistTimerRef.current) {
      window.clearTimeout(deckPersistTimerRef.current);
      deckPersistTimerRef.current = null;
    }
    const nextA = buildDeckEntry('A');
    const nextB = buildDeckEntry('B');
    onUpdateProject((prev) => ({
      ...prev,
      djDecks: {
        ...prev.djDecks,
        deckA: nextA,
        deckB: nextB,
        crossfader: crossfaderRef.current,
      },
    }));
  }, [buildDeckEntry, onUpdateProject]);

  const schedulePersistDecks = useCallback(() => {
    if (deckPersistTimerRef.current) window.clearTimeout(deckPersistTimerRef.current);
    deckPersistTimerRef.current = window.setTimeout(() => {
      deckPersistTimerRef.current = null;
      flushDjStateSync();
    }, 220);
  }, [flushDjStateSync]);

  // Restore saved crossfader when switching active project
  useEffect(() => {
    if (hydratedProjectIdRef.current !== project.id) {
      hydratedProjectIdRef.current = project.id;
      setCrossfader(project.djDecks?.crossfader ?? 0.5);
    }
  }, [project.id, project.djDecks?.crossfader]);

  const stopDeckSource = useCallback((deck: 'A' | 'B') => {
    const timer = vinylBrakeTimerRef.current[deck];
    if (timer !== null) {
      window.clearTimeout(timer);
      vinylBrakeTimerRef.current[deck] = null;
    }
    const srcRef = deck === 'A' ? deckASourceRef : deckBSourceRef;
    if (srcRef.current) {
      try {
        srcRef.current.stop();
        srcRef.current.disconnect();
      } catch {
        // ignore
      }
      srcRef.current = null;
    }
  }, []);

  const getLiveDeckPosition = useCallback((deck: 'A' | 'B') => {
    const state = deck === 'A' ? deckARef.current : deckBRef.current;
    const src = deck === 'A' ? deckASourceRef.current : deckBSourceRef.current;
    const buf = deck === 'A' ? deckABufferRef.current : deckBBufferRef.current;
    if (!state.isPlaying || deckScrubbingRef.current[deck] || !src) {
      return state.position;
    }
    const ctx = audioHub.getContext();
    const elapsed = Math.max(0, ctx.currentTime - deckAnchorCtxTimeRef.current[deck]);
    const live = deckAnchorOffsetRef.current[deck] + elapsed * state.rate;
    return buf ? Math.min(buf.duration, live) : live;
  }, []);

  const updateMastering = (patch: Partial<MasteringSettings>) => {
    onUpdateProject((prev) => ({
      ...prev,
      mastering: { ...prev.mastering, ...patch },
    }));
  };

  const applyMasteringPreset = (preset: MasteringPresetId) => {
    onUpdateProject((prev) => ({
      ...prev,
      mastering: {
        ...prev.mastering,
        preset,
        bypass: false,
        ...MASTERING_PRESETS[preset],
      },
    }));
  };

  const syncDeckDom = useCallback((deck: 'A' | 'B', pos: number, dur: number) => {
    const pct = dur > 0 ? Math.min(100, Math.max(0, (pos / dur) * 100)) : 0;
    const ph = deckPlayheadRef.current[deck];
    if (ph) ph.style.left = `${pct}%`;
    const mask = deckPlayedMaskRef.current[deck];
    if (mask) mask.style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
    const platter = deckPlatterRef.current[deck];
    if (platter) platter.style.transform = `rotate(${(pos * 140) % 360}deg)`;
  }, []);

  // Master Bus Meters + DJ Deck position loop:
  // - Zero RAF/meter updates when tab is hidden (only 150ms background track-end & mini-player sync if a deck is playing)
  // - 60fps direct playhead/platter refs + throttled React state ONLY when visible and a deck is playing
  // - Lightweight idle meter check (120ms, skipped when silent) when visible & decks paused
  useEffect(() => {
    const anyPlaying = deckA.isPlaying || deckB.isPlaying;

    const advancePlayingDecks = (updateReactState: boolean) => {
      let endedA = false;
      let endedB = false;

      if (deckARef.current.isPlaying && !deckScrubbingRef.current.A && deckASourceRef.current) {
        const liveA = getLiveDeckPosition('A');
        const durA = deckABufferRef.current?.duration || deckARef.current.duration;
        if (durA > 0 && liveA >= durA - 0.03) {
          endedA = true;
          deckPlayTokenRef.current.A += 1;
          stopDeckSource('A');
          deckAnchorOffsetRef.current.A = 0;
          deckARef.current = { ...deckARef.current, position: 0, isPlaying: false };
          setDeckA((prev) => ({ ...prev, position: 0, isPlaying: false }));
          syncDeckDom('A', 0, durA);
          if (!deckBRef.current.isPlaying) {
            globalAudio.clearOwner('dj');
          } else {
            primaryDeckRef.current = 'B';
            globalAudio.updateMeta('dj', {
              title: `Deck B: ${deckBRef.current.name}`,
              currentSec: getLiveDeckPosition('B'),
              durationSec: deckBBufferRef.current?.duration || deckBRef.current.duration || 1,
            });
          }
        } else {
          deckARef.current = { ...deckARef.current, position: liveA };
          syncDeckDom('A', liveA, durA);
          if (updateReactState) {
            setDeckA((prev) => ({ ...prev, position: liveA }));
          }
        }
      }

      if (deckBRef.current.isPlaying && !deckScrubbingRef.current.B && deckBSourceRef.current) {
        const liveB = getLiveDeckPosition('B');
        const durB = deckBBufferRef.current?.duration || deckBRef.current.duration;
        if (durB > 0 && liveB >= durB - 0.03) {
          endedB = true;
          deckPlayTokenRef.current.B += 1;
          stopDeckSource('B');
          deckAnchorOffsetRef.current.B = 0;
          deckBRef.current = { ...deckBRef.current, position: 0, isPlaying: false };
          setDeckB((prev) => ({ ...prev, position: 0, isPlaying: false }));
          syncDeckDom('B', 0, durB);
          if (!deckARef.current.isPlaying) {
            globalAudio.clearOwner('dj');
          } else {
            primaryDeckRef.current = 'A';
            globalAudio.updateMeta('dj', {
              title: `Deck A: ${deckARef.current.name}`,
              currentSec: getLiveDeckPosition('A'),
              durationSec: deckABufferRef.current?.duration || deckARef.current.duration || 1,
            });
          }
        } else {
          deckBRef.current = { ...deckBRef.current, position: liveB };
          syncDeckDom('B', liveB, durB);
          if (updateReactState) {
            setDeckB((prev) => ({ ...prev, position: liveB }));
          }
        }
      }

      const aPlaying = deckARef.current.isPlaying;
      const bPlaying = deckBRef.current.isPlaying;
      if ((aPlaying || bPlaying) && !endedA && !endedB) {
        const activeDeck: 'A' | 'B' =
          primaryDeckRef.current === 'A' ? (aPlaying ? 'A' : 'B') : bPlaying ? 'B' : 'A';
        const pos = getLiveDeckPosition(activeDeck);
        const dur =
          (activeDeck === 'A' ? deckABufferRef.current?.duration : deckBBufferRef.current?.duration) ||
          (activeDeck === 'A' ? deckARef.current.duration : deckBRef.current.duration) ||
          1;
        globalAudio.syncProgress('dj', pos, dur, true);
      }
    };

    if (!isVisible) {
      if (!anyPlaying) return;
      const bgId = window.setInterval(() => {
        advancePlayingDecks(false);
      }, 150);
      return () => window.clearInterval(bgId);
    }

    const pushMetersIfChanged = () => {
      const next = audioHub.getMasterMeters();
      const isSilent = next.peakL < 0.002 && next.peakR < 0.002 && next.grDb > -0.05;
      if (isSilent && lastMeterZeroRef.current) return;
      lastMeterZeroRef.current = isSilent;
      setMeters(isSilent ? { peakL: 0, peakR: 0, lufs: -60, grDb: 0 } : next);
    };

    // Sync immediately upon returning to this tab
    if (deckARef.current.isPlaying) {
      const posA = getLiveDeckPosition('A');
      syncDeckDom('A', posA, deckABufferRef.current?.duration || deckARef.current.duration);
      setDeckA((prev) => ({ ...prev, position: posA }));
    }
    if (deckBRef.current.isPlaying) {
      const posB = getLiveDeckPosition('B');
      syncDeckDom('B', posB, deckBBufferRef.current?.duration || deckBRef.current.duration);
      setDeckB((prev) => ({ ...prev, position: posB }));
    }
    pushMetersIfChanged();

    if (!anyPlaying) {
      // Idle / cross-tab audio: poll meters gently (no RAF spin, skipped when silent)
      const idleId = window.setInterval(pushMetersIfChanged, 250);
      return () => window.clearInterval(idleId);
    }

    let rafId = 0;
    let lastPosUiMs = 0;
    let lastMeterUiMs = 0;

    const loop = (nowMs: number) => {
      if (!isVisibleRef.current) return;
      const shouldUpdatePos = nowMs - lastPosUiMs >= 50;
      if (shouldUpdatePos) lastPosUiMs = nowMs;
      advancePlayingDecks(shouldUpdatePos);

      if (nowMs - lastMeterUiMs >= 45) {
        lastMeterUiMs = nowMs;
        pushMetersIfChanged();
      }
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [isVisible, deckA.isPlaying, deckB.isPlaying, getLiveDeckPosition, stopDeckSource, syncDeckDom]);

  // Clean up both DJ decks only on component unmount
  useEffect(() => {
    return () => {
      if (deckPersistTimerRef.current) window.clearTimeout(deckPersistTimerRef.current);
      deckPlayTokenRef.current.A += 1;
      deckPlayTokenRef.current.B += 1;
      stopDeckSource('A');
      stopDeckSource('B');
      globalAudio.stopOwner('dj');
    };
  }, [stopDeckSource]);

  const ensureDeckDsp = useCallback((deck: 'A' | 'B'): DJDeckDSP => {
    const ctx = audioHub.getContext();
    const ref = deck === 'A' ? deckADspRef : deckBDspRef;
    if (!ref.current) {
      ref.current = createDJDeckDSP(ctx, audioHub.getMasterInput());
    }
    return ref.current;
  }, []);

  // Apply Crossfader + Deck EQs/Kills in real time
  useEffect(() => {
    const ctx = audioHub.getContext();
    const gainA = Math.cos(crossfader * Math.PI * 0.5);
    const gainB = Math.sin(crossfader * Math.PI * 0.5);

    if (deckADspRef.current) {
      const d = deckADspRef.current;
      d.crossfadeGain.gain.setTargetAtTime(deckA.echoActive ? 0 : gainA, ctx.currentTime, 0.02);
      d.gainNode.gain.setTargetAtTime(deckA.gain, ctx.currentTime, 0.02);
      d.lowEq.gain.setTargetAtTime(deckA.killLow ? -42 : deckA.eqLow, ctx.currentTime, 0.02);
      d.midEq.gain.setTargetAtTime(deckA.killMid ? -42 : deckA.eqMid, ctx.currentTime, 0.02);
      d.highEq.gain.setTargetAtTime(deckA.killHigh ? -42 : deckA.eqHigh, ctx.currentTime, 0.02);
      d.delaySend.gain.setTargetAtTime(deckA.echoActive ? 0.85 : 0, ctx.currentTime, 0.02);
    }

    if (deckBDspRef.current) {
      const d = deckBDspRef.current;
      d.crossfadeGain.gain.setTargetAtTime(deckB.echoActive ? 0 : gainB, ctx.currentTime, 0.02);
      d.gainNode.gain.setTargetAtTime(deckB.gain, ctx.currentTime, 0.02);
      d.lowEq.gain.setTargetAtTime(deckB.killLow ? -42 : deckB.eqLow, ctx.currentTime, 0.02);
      d.midEq.gain.setTargetAtTime(deckB.killMid ? -42 : deckB.eqMid, ctx.currentTime, 0.02);
      d.highEq.gain.setTargetAtTime(deckB.killHigh ? -42 : deckB.eqHigh, ctx.currentTime, 0.02);
      d.delaySend.gain.setTargetAtTime(deckB.echoActive ? 0.85 : 0, ctx.currentTime, 0.02);
    }
  }, [crossfader, deckA, deckB]);

  const stopAllDecks = useCallback(() => {
    deckPlayTokenRef.current.A += 1;
    deckPlayTokenRef.current.B += 1;
    if (vinylBrakeTimerRef.current.A !== null) {
      window.clearTimeout(vinylBrakeTimerRef.current.A);
      vinylBrakeTimerRef.current.A = null;
    }
    if (vinylBrakeTimerRef.current.B !== null) {
      window.clearTimeout(vinylBrakeTimerRef.current.B);
      vinylBrakeTimerRef.current.B = null;
    }
    const posA = getLiveDeckPosition('A');
    const posB = getLiveDeckPosition('B');
    stopDeckSource('A');
    stopDeckSource('B');
    deckAnchorOffsetRef.current.A = posA;
    deckAnchorOffsetRef.current.B = posB;
    deckARef.current = { ...deckARef.current, isPlaying: false, position: posA };
    deckBRef.current = { ...deckBRef.current, isPlaying: false, position: posB };
    setDeckA((prev) => ({ ...prev, isPlaying: false, position: posA }));
    setDeckB((prev) => ({ ...prev, isPlaying: false, position: posB }));
    globalAudio.release('dj');
    const activeDeck = primaryDeckRef.current;
    const pos = activeDeck === 'A' ? posA : posB;
    const dur =
      (activeDeck === 'A' ? deckABufferRef.current?.duration : deckBBufferRef.current?.duration) ||
      (activeDeck === 'A' ? deckARef.current.duration : deckBRef.current.duration) ||
      1;
    globalAudio.syncProgress('dj', pos, dur, false);
  }, [getLiveDeckPosition, stopDeckSource]);

  const loadBufferIntoDeck = useCallback(
    (
      deck: 'A' | 'B',
      buf: AudioBuffer,
      name: string,
      bpm?: number,
      opts?: { blobId?: string; saved?: DJDeckPersistedState }
    ) => {
      const detected = bpm || detectBpmFromBuffer(buf);
      const peaks = computeWaveformPeaks(buf, 280);
      deckLoadVersionRef.current[deck] += 1;
      deckPlayTokenRef.current[deck] += 1;
      stopDeckSource(deck);
      deckAnchorOffsetRef.current[deck] = 0;

      if (opts?.blobId !== undefined) {
        deckBlobIdRef.current[deck] = opts.blobId;
      }

      const patch: Partial<DeckUIState> = {
        name,
        bpm: detected,
        duration: buf.duration,
        position: 0,
        isPlaying: false,
        peaks,
        echoActive: false,
        ...(opts?.saved
          ? {
              rate: opts.saved.rate ?? 1.0,
              gain: opts.saved.gain ?? 0.9,
              eqLow: opts.saved.eqLow ?? 0,
              eqMid: opts.saved.eqMid ?? 0,
              eqHigh: opts.saved.eqHigh ?? 0,
              killLow: opts.saved.killLow ?? false,
              killMid: opts.saved.killMid ?? false,
              killHigh: opts.saved.killHigh ?? false,
            }
          : {}),
      };

      if (deck === 'A') {
        deckABufferRef.current = buf;
        setDeckA((prev) => {
          const next = { ...prev, ...patch };
          deckARef.current = next;
          return next;
        });
      } else {
        deckBBufferRef.current = buf;
        setDeckB((prev) => {
          const next = { ...prev, ...patch };
          deckBRef.current = next;
          return next;
        });
      }
    },
    [stopDeckSource]
  );

  // Load pending track sent from Mode 2 Stem Mixer or Shared Track Library
  useEffect(() => {
    if (pendingDeckTrack) {
      const targetDeck = pendingDeckTrack.targetDeck || 'A';
      loadBufferIntoDeck(
        targetDeck,
        pendingDeckTrack.buffer,
        pendingDeckTrack.name,
        pendingDeckTrack.bpm,
        { blobId: pendingDeckTrack.blobId }
      );
      if (pendingDeckTrack.blobId) {
        audioBufferMap.current.set(pendingDeckTrack.blobId, pendingDeckTrack.buffer);
        persistDeckToProject(targetDeck, {
          blobId: pendingDeckTrack.blobId,
          name: pendingDeckTrack.name,
          bpm: pendingDeckTrack.bpm,
        });
      }
      onClearPendingDeckTrack();
    }
  }, [pendingDeckTrack, audioBufferMap, loadBufferIntoDeck, onClearPendingDeckTrack, persistDeckToProject]);

  // Hydrate Deck A & Deck B from saved project.djDecks (IndexedDB / media pool) or fall back to Demo tracks
  const hydratedDeckKeysRef = useRef<{ A?: string; B?: string }>({});
  useEffect(() => {
    let cancelled = false;
    const ctx = audioHub.getContext();

    const hydrateDeck = async (deck: 'A' | 'B') => {
      const saved = deck === 'A' ? project.djDecks?.deckA : project.djDecks?.deckB;
      const desiredKey = `${project.id}:${saved?.blobId || '__demo__'}`;
      const existingBuf = deck === 'A' ? deckABufferRef.current : deckBBufferRef.current;

      if (saved?.blobId) {
        let buf = audioBufferMap.current.get(saved.blobId) || null;
        if (!buf && isAudioHydrating) {
          // Wait for IndexedDB hydration instead of playing synthetic demo audio over saved deck
          return;
        }
        if (!buf) {
          const match = sharedTracks.find((t) => t.id === saved.blobId);
          if (match) {
            buf = await onResolveSharedBuffer(match);
          }
        }
        if (buf) {
          if (hydratedDeckKeysRef.current[deck] === desiredKey && existingBuf === buf) {
            return;
          }
          const startVer = deckLoadVersionRef.current[deck];
          if (!cancelled && deckLoadVersionRef.current[deck] === startVer) {
            hydratedDeckKeysRef.current[deck] = desiredKey;
            loadBufferIntoDeck(deck, buf, saved.name, saved.bpm, {
              blobId: saved.blobId,
              saved,
            });
          }
          return;
        }
      }

      if (hydratedDeckKeysRef.current[deck] === desiredKey && existingBuf) {
        return;
      }
      const startVer = deckLoadVersionRef.current[deck];
      const demoBuf =
        deck === 'A'
          ? await createDemoSongBuffer(ctx.sampleRate)
          : await createDemoDeckBBuffer(ctx.sampleRate);
      if (!cancelled && deckLoadVersionRef.current[deck] === startVer) {
        hydratedDeckKeysRef.current[deck] = desiredKey;
        deckBlobIdRef.current[deck] = undefined;
        loadBufferIntoDeck(
          deck,
          demoBuf,
          saved?.name || (deck === 'A' ? 'Midnight Groove (Demo)' : 'Amapiano Sunset (Demo)'),
          saved?.bpm || (deck === 'A' ? 108 : 114),
          saved ? { saved } : undefined
        );
      }
    };

    void hydrateDeck('A');
    void hydrateDeck('B');

    return () => {
      cancelled = true;
    };
  }, [
    project.id,
    project.djDecks,
    audioHydrationTick,
    isAudioHydrating,
    audioBufferMap,
    sharedTracks,
    onResolveSharedBuffer,
    loadBufferIntoDeck,
  ]);

  const launchDeckSourceAtOffset = useCallback(
    (deck: 'A' | 'B', offsetSec: number) => {
      const ctx = audioHub.getContext();
      const dsp = ensureDeckDsp(deck);
      const stateRef = deck === 'A' ? deckARef : deckBRef;
      const setState = deck === 'A' ? setDeckA : setDeckB;
      const buf = deck === 'A' ? deckABufferRef.current : deckBBufferRef.current;
      const srcRef = deck === 'A' ? deckASourceRef : deckBSourceRef;
      if (!buf) return;

      stopDeckSource(deck);

      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = stateRef.current.rate;
      src.connect(dsp.gainNode);
      globalAudio.registerSource('dj', src);

      const maxStart = Math.max(0, buf.duration - 0.05);
      const pos = Math.max(0, Math.min(maxStart, offsetSec));
      const startAt = ctx.currentTime + 0.005;
      deckAnchorCtxTimeRef.current[deck] = startAt;
      deckAnchorOffsetRef.current[deck] = pos;

      src.start(startAt, pos);
      srcRef.current = src;
      stateRef.current = { ...stateRef.current, position: pos, isPlaying: true, echoActive: false };
      setState((prev) => ({ ...prev, position: pos, isPlaying: true, echoActive: false }));
    },
    [ensureDeckDsp, stopDeckSource]
  );

  const togglePlayPrimaryFromMiniPlayerRef = useRef<() => void>(() => {});
  const seekPrimaryFromMiniPlayerRef = useRef<(sec: number) => void>(() => {});

  const claimDjOwner = useCallback(
    (deck: 'A' | 'B') => {
      primaryDeckRef.current = deck;
      const buf = deck === 'A' ? deckABufferRef.current : deckBBufferRef.current;
      const state = deck === 'A' ? deckARef.current : deckBRef.current;
      globalAudio.claim('dj', stopAllDecks, {
        title: `Deck ${deck}: ${state.name}`,
        subtitle: 'Dual-Deck DJ Console',
        returnLabel: 'Return to Deck',
        currentSec: state.position,
        durationSec: buf?.duration || state.duration || 1,
        isPlaying: true,
        onTogglePlay: () => togglePlayPrimaryFromMiniPlayerRef.current(),
        onSeek: (sec: number) => seekPrimaryFromMiniPlayerRef.current(sec),
      });
    },
    [stopAllDecks]
  );

  const togglePlayDeck = async (deck: 'A' | 'B') => {
    const stateRef = deck === 'A' ? deckARef : deckBRef;
    const otherRef = deck === 'A' ? deckBRef : deckARef;
    const setState = deck === 'A' ? setDeckA : setDeckB;
    const buf = deck === 'A' ? deckABufferRef.current : deckBBufferRef.current;
    if (!buf) return;

    if (stateRef.current.isPlaying) {
      const livePos = getLiveDeckPosition(deck);
      deckPlayTokenRef.current[deck] += 1;
      stopDeckSource(deck);
      deckAnchorOffsetRef.current[deck] = livePos;
      stateRef.current = { ...stateRef.current, isPlaying: false, position: livePos };
      setState((prev) => ({ ...prev, isPlaying: false, position: livePos }));
      if (!otherRef.current.isPlaying) {
        globalAudio.release('dj');
        globalAudio.syncProgress('dj', livePos, buf.duration || stateRef.current.duration || 1, false);
      } else {
        const otherDeck: 'A' | 'B' = deck === 'A' ? 'B' : 'A';
        primaryDeckRef.current = otherDeck;
        const otherBuf = otherDeck === 'A' ? deckABufferRef.current : deckBBufferRef.current;
        globalAudio.updateMeta('dj', {
          title: `Deck ${otherDeck}: ${otherRef.current.name}`,
          currentSec: getLiveDeckPosition(otherDeck),
          durationSec: otherBuf?.duration || otherRef.current.duration || 1,
        });
      }
      return;
    }

    const token = ++deckPlayTokenRef.current[deck];
    const ctx = audioHub.getContext();
    if (ctx.state !== 'running') {
      await audioHub.resumeContext();
    }
    if (
      (typeof document !== 'undefined' && document.hidden) ||
      token !== deckPlayTokenRef.current[deck] ||
      deckScrubbingRef.current[deck]
    ) {
      return;
    }
    claimDjOwner(deck);
    launchDeckSourceAtOffset(deck, stateRef.current.position);
  };

  const seekDeck = useCallback(
    async (deck: 'A' | 'B', targetSec: number) => {
      const buf = deck === 'A' ? deckABufferRef.current : deckBBufferRef.current;
      if (!buf) return;
      const stateRef = deck === 'A' ? deckARef : deckBRef;
      const setState = deck === 'A' ? setDeckA : setDeckB;
      const maxSec = stateRef.current.isPlaying
        ? Math.max(0, buf.duration - 0.06)
        : buf.duration;
      const clamped = Math.max(0, Math.min(maxSec, targetSec));
      const ctx = audioHub.getContext();

      deckAnchorOffsetRef.current[deck] = clamped;
      deckAnchorCtxTimeRef.current[deck] = ctx.currentTime;
      stateRef.current = { ...stateRef.current, position: clamped };
      setState((prev) => ({ ...prev, position: clamped }));

      if (primaryDeckRef.current === deck || (!deckARef.current.isPlaying && !deckBRef.current.isPlaying)) {
        globalAudio.syncProgress('dj', clamped, buf.duration || 1, stateRef.current.isPlaying);
      }

      if (stateRef.current.isPlaying) {
        const token = ++deckPlayTokenRef.current[deck];
        if (ctx.state !== 'running') {
          await audioHub.resumeContext();
        }
        if (token !== deckPlayTokenRef.current[deck] || !stateRef.current.isPlaying || deckScrubbingRef.current[deck]) {
          return;
        }
        claimDjOwner(deck);
        launchDeckSourceAtOffset(deck, clamped);
      }
    },
    [claimDjOwner, launchDeckSourceAtOffset]
  );

  togglePlayPrimaryFromMiniPlayerRef.current = () => {
    if (deckARef.current.isPlaying || deckBRef.current.isPlaying) {
      stopAllDecks();
    } else {
      void togglePlayDeck(primaryDeckRef.current);
    }
  };
  seekPrimaryFromMiniPlayerRef.current = (sec: number) => {
    const targetDeck: 'A' | 'B' =
      deckARef.current.isPlaying && !deckBRef.current.isPlaying
        ? 'A'
        : deckBRef.current.isPlaying && !deckARef.current.isPlaying
          ? 'B'
          : primaryDeckRef.current;
    void seekDeck(targetDeck, sec);
  };

  const beginDeckScrub = useCallback(
    (deck: 'A' | 'B', clientX: number, clientY: number, pointerType: string, el: HTMLElement | null) => {
      const buf = deck === 'A' ? deckABufferRef.current : deckBBufferRef.current;
      if (!el || !buf || buf.duration <= 0) return;

      const calcSec = (cx: number) => {
        const rect = el.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (cx - rect.left) / Math.max(1, rect.width)));
        return ratio * buf.duration;
      };

      const stateRef = deck === 'A' ? deckARef : deckBRef;
      const setState = deck === 'A' ? setDeckA : setDeckB;
      const startX = clientX;
      const startY = clientY;
      const isTouch = pointerType !== 'mouse';
      let didScrub = !isTouch;
      let abortedForScroll = false;

      const enterScrub = (cx: number) => {
        deckScrubbingRef.current[deck] = true;
        deckPlayTokenRef.current[deck] += 1;
        if (stateRef.current.isPlaying) {
          stopDeckSource(deck);
        }
        const firstSec = calcSec(cx);
        deckAnchorOffsetRef.current[deck] = firstSec;
        syncDeckDom(deck, firstSec, buf.duration);
        setState((prev) => ({ ...prev, position: firstSec }));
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
          deckAnchorOffsetRef.current[deck] = nextSec;
          syncDeckDom(deck, nextSec, buf.duration);
          setState((prev) => ({ ...prev, position: nextSec }));
        });
      };

      const onUp = (ev: PointerEvent) => {
        cleanup();
        if (abortedForScroll) return;
        if (isTouch && !didScrub && Math.hypot(ev.clientX - startX, ev.clientY - startY) > 10) {
          return;
        }
        deckScrubbingRef.current[deck] = false;
        const finalSec = calcSec(ev.clientX);
        syncDeckDom(deck, finalSec, buf.duration);
        void seekDeck(deck, finalSec);
      };

      const onCancel = () => {
        cleanup();
        deckScrubbingRef.current[deck] = false;
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
    },
    [seekDeck, stopDeckSource, syncDeckDom]
  );

  const cueDeck = (deck: 'A' | 'B') => {
    const otherRef = deck === 'A' ? deckBRef : deckARef;
    const setState = deck === 'A' ? setDeckA : setDeckB;
    const stateRef = deck === 'A' ? deckARef : deckBRef;
    deckPlayTokenRef.current[deck] += 1;
    stopDeckSource(deck);
    deckAnchorOffsetRef.current[deck] = 0;
    stateRef.current = { ...stateRef.current, isPlaying: false, position: 0, echoActive: false };
    setState((prev) => ({ ...prev, isPlaying: false, position: 0, echoActive: false }));
    if (!otherRef.current.isPlaying) {
      globalAudio.clearOwner('dj');
    } else {
      const otherDeck: 'A' | 'B' = deck === 'A' ? 'B' : 'A';
      primaryDeckRef.current = otherDeck;
      const otherBuf = otherDeck === 'A' ? deckABufferRef.current : deckBBufferRef.current;
      globalAudio.updateMeta('dj', {
        title: `Deck ${otherDeck}: ${otherRef.current.name}`,
        currentSec: getLiveDeckPosition(otherDeck),
        durationSec: otherBuf?.duration || otherRef.current.duration || 1,
      });
    }
  };

  const handleVinylBrake = (deck: 'A' | 'B') => {
    const ctx = audioHub.getContext();
    const srcRef = deck === 'A' ? deckASourceRef : deckBSourceRef;
    const src = srcRef.current;
    const stateRef = deck === 'A' ? deckARef : deckBRef;
    const setState = deck === 'A' ? setDeckA : setDeckB;
    const otherRef = deck === 'A' ? deckBRef : deckARef;
    if (!src) return;
    const livePos = getLiveDeckPosition(deck);
    deckAnchorOffsetRef.current[deck] = livePos;
    deckAnchorCtxTimeRef.current[deck] = ctx.currentTime;

    src.playbackRate.setValueAtTime(src.playbackRate.value, ctx.currentTime);
    src.playbackRate.exponentialRampToValueAtTime(0.02, ctx.currentTime + 0.85);
    const existingTimer = vinylBrakeTimerRef.current[deck];
    if (existingTimer !== null) window.clearTimeout(existingTimer);
    vinylBrakeTimerRef.current[deck] = window.setTimeout(() => {
      vinylBrakeTimerRef.current[deck] = null;
      try {
        src.stop();
        src.disconnect();
      } catch {
        // ignore
      }
      if (srcRef.current === src) {
        srcRef.current = null;
      }
      stateRef.current = { ...stateRef.current, isPlaying: false };
      setState((prev) => ({ ...prev, isPlaying: false }));
      if (!otherRef.current.isPlaying) {
        globalAudio.release('dj');
        const buf = deck === 'A' ? deckABufferRef.current : deckBBufferRef.current;
        globalAudio.syncProgress('dj', stateRef.current.position, buf?.duration || stateRef.current.duration || 1, false);
      }
    }, 880);
  };

  const handleEchoOut = (deck: 'A' | 'B') => {
    const setState = deck === 'A' ? setDeckA : setDeckB;
    setState((prev) => ({ ...prev, echoActive: !prev.echoActive }));
  };

  const handleUploadDeckFile = async (deck: 'A' | 'B', file: File) => {
    if (onRegisterAudioFile) {
      const registered = await onRegisterAudioFile(file);
      loadBufferIntoDeck(deck, registered.buffer, registered.entry.name, registered.entry.bpm, {
        blobId: registered.entry.id,
      });
      persistDeckToProject(deck, {
        blobId: registered.entry.id,
        name: registered.entry.name,
        bpm: registered.entry.bpm,
      });
      return;
    }
    const ctx = audioHub.getContext();
    const ab = await file.arrayBuffer();
    const decoded = await ctx.decodeAudioData(ab);
    const blobId = `dj_${Date.now().toString(36)}`;
    audioBufferMap.current.set(blobId, decoded);
    const name = file.name.replace(/\.[^.]+$/, '');
    const bpm = detectBpmFromBuffer(decoded);
    loadBufferIntoDeck(deck, decoded, name, bpm, { blobId });
    persistDeckToProject(deck, { blobId, name, bpm });
  };

  const handleLoadStudioMixToDeck = async (deck: 'A' | 'B') => {
    const rendered = await renderProjectMixdown(project, audioBufferMap.current);
    const mixName = `${project.name} (Mixdown)`;
    const blobId = `djmix_${project.id}_${deck.toLowerCase()}`;
    audioBufferMap.current.set(blobId, rendered);
    loadBufferIntoDeck(deck, rendered, mixName, project.bpm, { blobId });
    persistDeckToProject(deck, { blobId, name: mixName, bpm: project.bpm });
  };

  const handleExportMasterWav = async () => {
    setIsExporting(true);
    try {
      const rendered = await renderProjectMixdown(project, audioBufferMap.current);
      const wav = encodeAudioBufferToWav(rendered);
      const safeName = (project.name || 'infinitystudio-master').replace(/[^a-z0-9-_]+/gi, '_');
      triggerBlobDownload(wav, `${safeName}_master_suite.wav`);
      void sendStudioNotification(
        'Export Complete',
        'Export Complete: Your studio master is ready!',
        'wav-export'
      );
    } finally {
      setIsExporting(false);
    }
  };

  const handleDropTrackOnDeck = async (deckId: 'A' | 'B', e: React.DragEvent<HTMLDivElement>) => {
    if (!isSharedTrackDragEvent(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    const entry = extractDroppedTrackEntry(e.dataTransfer, sharedTracks);
    setDraggingSharedTrack(null);
    setDropDeckHover(null);
    if (!entry) return;

    const buffer = await onResolveSharedBuffer(entry);
    if (!buffer) return;
    loadBufferIntoDeck(deckId, buffer, entry.name, entry.bpm, { blobId: entry.id });
    persistDeckToProject(deckId, { blobId: entry.id, name: entry.name, bpm: entry.bpm });
  };

  const renderDeck = (
    deckId: 'A' | 'B',
    state: DeckUIState,
    setState: React.Dispatch<React.SetStateAction<DeckUIState>>,
    srcRef: React.MutableRefObject<AudioBufferSourceNode | null>,
    fileRef: React.RefObject<HTMLInputElement | null>
  ) => {
    const accent = deckId === 'A' ? '#00E5FF' : '#FF2A7A';
    const deckWaveStops: [string, string, string] =
      deckId === 'A' ? ['#A855F7', '#00E5FF', '#38BDF8'] : ['#A855F7', '#FF2A7A', '#FB7185'];
    const effectiveBpm = (state.bpm * state.rate).toFixed(1);
    const spinDeg = (state.position * 140) % 360;
    const isDropTarget = dropDeckHover === deckId;

    return (
      <div
        onDragOver={(e) => {
          if (!isSharedTrackDragEvent(e.dataTransfer)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          if (dropDeckHover !== deckId) setDropDeckHover(deckId);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) {
            setDropDeckHover((prev) => (prev === deckId ? null : prev));
          }
        }}
        onDrop={(e) => void handleDropTrackOnDeck(deckId, e)}
        className={`bg-[#0E0E15] border rounded-2xl p-4 sm:p-5 space-y-4 min-w-0 relative transition-colors duration-150 ${
          isDropTarget
            ? deckId === 'A'
              ? 'border-[#00E5FF] ring-2 ring-[#00E5FF]/70 bg-[#00E5FF]/[0.06]'
              : 'border-[#F12C4C] ring-2 ring-[#F12C4C]/70 bg-[#F12C4C]/[0.06]'
            : draggingLibraryTrack
              ? 'border-white/25'
              : 'border-[#1E1E29]'
        }`}
      >
        {isDropTarget && (
          <div
            style={{ borderColor: accent, color: accent }}
            className="absolute top-3 right-3.5 z-30 px-3 py-1 rounded-full bg-[#09090B]/95 border text-[11px] font-mono-tabular font-bold shadow-lg pointer-events-none"
          >
            Drop here to load to Deck {deckId}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`font-mono-tabular text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                  deckId === 'A' ? 'text-[#09090B]' : 'text-white'
                }`}
                style={{ backgroundColor: accent }}
              >
                DECK {deckId}
              </span>
              <span className="text-sm font-semibold text-white truncate">{state.name}</span>
            </div>
            <div className="font-mono-tabular text-[11px] text-zinc-400 mt-1">
              {effectiveBpm} BPM · {state.position.toFixed(1)}s / {state.duration.toFixed(1)}s
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="px-3 py-1.5 rounded-full bg-[#18181D] border border-[#26262E] hover:border-white/25 text-xs text-zinc-200 inline-flex items-center gap-1 transition-colors duration-150 active:scale-95 cursor-pointer"
            >
              <Upload className="w-3 h-3" />
              <span>Load</span>
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="audio/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleUploadDeckFile(deckId, f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => void handleLoadStudioMixToDeck(deckId)}
              className="px-3 py-1.5 rounded-full bg-[#18181D] border border-[#26262E] hover:border-[#00E5FF]/50 text-xs text-zinc-200 transition-colors duration-150 active:scale-95 cursor-pointer"
            >
              Studio Mix
            </button>
          </div>
        </div>

        {/* Platter + Waveform */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4">
          <div
            ref={(el) => {
              deckPlatterRef.current[deckId] = el;
            }}
            style={{
              transform: `rotate(${spinDeg}deg)`,
              boxShadow: `inset 0 0 16px rgba(0,0,0,0.8), 0 0 16px ${accent}20`,
            }}
            className="w-20 h-20 sm:w-24 sm:h-24 mx-auto sm:mx-0 rounded-full bg-gradient-to-b from-[#1E1E26] to-[#09090B] border-2 border-[#26262E] flex items-center justify-center shrink-0 relative will-change-transform"
          >
            <Disc3 className="w-12 h-12 sm:w-16 sm:h-16 text-zinc-600" />
            <div
              className="absolute top-1.5 sm:top-2 w-1.5 h-3 rounded-full"
              style={{ backgroundColor: accent, boxShadow: `0 0 8px ${accent}` }}
            />
          </div>

          <div className="flex-1 min-w-0 space-y-2.5">
            {/* Interactive Click & Drag Scrubbable Deck Waveform */}
            <div
              role="slider"
              aria-label={`Deck ${deckId} track position`}
              aria-valuemin={0}
              aria-valuemax={Math.round(state.duration)}
              aria-valuenow={Math.round(state.position)}
              onPointerDown={(e) => {
                if (state.duration <= 0) return;
                if (e.pointerType === 'mouse') {
                  e.preventDefault();
                }
                beginDeckScrub(deckId, e.clientX, e.clientY, e.pointerType, e.currentTarget);
              }}
              className="h-14 rounded-xl bg-[#09090B] border border-[#26262E] overflow-hidden relative cursor-ew-resize touch-pan-y select-none flex items-center"
            >
              {state.peaks.length > 0 ? (
                <>
                  <div className="absolute inset-0 px-1.5 py-1 pointer-events-none">
                    <OrganicWaveform
                      peaks={state.peaks}
                      color="#52525B"
                      fillOpacity={0.36}
                      strokeOpacity={0.55}
                      strokeWidth={0.9}
                      baselineColor="rgba(255,255,255,0.12)"
                      targetPoints={96}
                    />
                  </div>
                  <div
                    ref={(el) => {
                      deckPlayedMaskRef.current[deckId] = el;
                    }}
                    style={{
                      clipPath: `inset(0 ${
                        100 -
                        (state.duration > 0
                          ? Math.min(100, Math.max(0, (state.position / state.duration) * 100))
                          : 0)
                      }% 0 0)`,
                    }}
                    className="absolute inset-0 px-1.5 py-1 pointer-events-none"
                  >
                    <OrganicWaveform
                      peaks={state.peaks}
                      color={accent}
                      gradientStops={deckWaveStops}
                      fillOpacity={0.94}
                      strokeOpacity={1}
                      strokeWidth={1.05}
                      baselineColor={accent}
                      targetPoints={96}
                    />
                  </div>
                </>
              ) : (
                <span className="text-xs text-slate-500 mx-auto pointer-events-none">No track loaded</span>
              )}

              {state.duration > 0 && (
                <div
                  ref={(el) => {
                    deckPlayheadRef.current[deckId] = el;
                  }}
                  style={{
                    left: `${Math.min(100, Math.max(0, (state.position / state.duration) * 100))}%`,
                    boxShadow: `0 0 10px ${accent}, 0 0 4px #FFFFFF`,
                  }}
                  className="absolute top-0 bottom-0 w-[2px] bg-white pointer-events-none z-20"
                >
                  <div
                    style={{
                      boxShadow: `0 0 0 2px ${accent}, 0 0 8px ${accent}`,
                    }}
                    className="w-2.5 h-2.5 -ml-[4px] rounded-full bg-white mt-0.5"
                  />
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => void seekDeck(deckId, 0)}
                disabled={state.duration === 0}
                title={`Rewind Deck ${deckId} to Start (0:00)`}
                aria-label={`Rewind Deck ${deckId} to Start`}
                className="px-2.5 py-1.5 rounded-full bg-[#18181D] border border-[#26262E] text-xs font-semibold text-zinc-200 hover:text-white hover:border-white/25 disabled:opacity-40 inline-flex items-center justify-center transition-colors duration-150 active:scale-95 cursor-pointer"
              >
                <SkipBack className="w-3.5 h-3.5 fill-current" />
              </button>
              <button
                type="button"
                onClick={() => void seekDeck(deckId, getLiveDeckPosition(deckId) - 5)}
                disabled={state.duration === 0}
                title={`Step Back Deck ${deckId} 5 Seconds (-5s)`}
                aria-label={`Step Back Deck ${deckId} 5 Seconds`}
                className="px-2.5 py-1.5 rounded-full bg-[#18181D] border border-[#26262E] text-[11px] font-mono-tabular font-semibold text-zinc-200 hover:text-white hover:border-white/25 disabled:opacity-40 inline-flex items-center gap-0.5 transition-colors duration-150 active:scale-95 cursor-pointer"
              >
                <Rewind className="w-3 h-3" />
                <span>5s</span>
              </button>
              <button
                type="button"
                onClick={() => void togglePlayDeck(deckId)}
                disabled={state.duration === 0}
                className={`flex-1 min-w-[76px] py-1.5 px-3 rounded-full text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-40 transition-all duration-150 active:scale-95 cursor-pointer ${
                  deckId === 'A' ? 'text-[#09090B]' : 'text-white'
                }`}
                style={{ backgroundColor: accent }}
              >
                {state.isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 fill-current" />}
                <span>{state.isPlaying ? 'Pause' : 'Play'}</span>
              </button>
              <button
                type="button"
                onClick={() => void seekDeck(deckId, getLiveDeckPosition(deckId) + 5)}
                disabled={state.duration === 0}
                title={`Step Forward Deck ${deckId} 5 Seconds (+5s)`}
                aria-label={`Step Forward Deck ${deckId} 5 Seconds`}
                className="px-2.5 py-1.5 rounded-full bg-[#18181D] border border-[#26262E] text-[11px] font-mono-tabular font-semibold text-zinc-200 hover:text-white hover:border-white/25 disabled:opacity-40 inline-flex items-center gap-0.5 transition-colors duration-150 active:scale-95 cursor-pointer"
              >
                <span>5s</span>
                <FastForward className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => cueDeck(deckId)}
                disabled={state.duration === 0}
                title={`Cue Deck ${deckId} (Stop & Return to 0:00)`}
                className="px-3 py-1.5 rounded-full bg-[#18181D] border border-[#26262E] text-xs font-semibold text-white hover:border-white/25 disabled:opacity-40 transition-colors duration-150 active:scale-95 cursor-pointer"
              >
                CUE
              </button>
              <button
                type="button"
                onClick={() => {
                  const other = deckId === 'A' ? deckB : deckA;
                  if (other.bpm > 0 && state.bpm > 0) {
                    const targetRate = Math.max(0.84, Math.min(1.16, (other.bpm * other.rate) / state.bpm));
                    if (state.isPlaying) {
                      const live = getLiveDeckPosition(deckId);
                      deckAnchorOffsetRef.current[deckId] = live;
                      deckAnchorCtxTimeRef.current[deckId] = audioHub.getContext().currentTime;
                    }
                    setState((prev) => ({ ...prev, rate: targetRate }));
                    if (srcRef.current) {
                      srcRef.current.playbackRate.value = targetRate;
                    }
                    schedulePersistDecks();
                  }
                }}
                className="px-3 py-1.5 rounded-full bg-[#18181D] border border-[#26262E] text-xs font-semibold text-zinc-200 hover:border-[#00E5FF] transition-colors duration-150 active:scale-95 cursor-pointer"
              >
                SYNC
              </button>
            </div>
          </div>
        </div>

        {/* Pitch / Tempo + 3-Band EQ & Kill Switches */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2.5 border-t border-[#26262E]">
          <div className="space-y-2">
            <div className="flex justify-between text-[11px] text-slate-400">
              <span>Tempo / Pitch</span>
              <span className="font-mono-tabular text-white">
                {((state.rate - 1) * 100).toFixed(1)}%
              </span>
            </div>
            <input
              type="range"
              min={0.84}
              max={1.16}
              step={0.005}
              value={state.rate}
              onChange={(e) => {
                const r = Number(e.target.value);
                if (state.isPlaying) {
                  const live = getLiveDeckPosition(deckId);
                  deckAnchorOffsetRef.current[deckId] = live;
                  deckAnchorCtxTimeRef.current[deckId] = audioHub.getContext().currentTime;
                }
                setState((prev) => ({ ...prev, rate: r }));
                if (srcRef.current) {
                  srcRef.current.playbackRate.value = r;
                }
                schedulePersistDecks();
              }}
              className="studio-slider w-full"
            />
            <div className="flex justify-between text-[11px] text-slate-400 pt-1">
              <span>Channel Gain</span>
              <span className="font-mono-tabular text-white">{Math.round(state.gain * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={1.2}
              step={0.01}
              value={state.gain}
              onChange={(e) => {
                const val = Number(e.target.value);
                setState((prev) => ({ ...prev, gain: val }));
                schedulePersistDecks();
              }}
              className="studio-slider w-full"
            />
          </div>

          <div className="space-y-2 min-w-0">
            {[
              { label: 'HIGH', val: state.eqHigh, kill: state.killHigh, keyVal: 'eqHigh', keyKill: 'killHigh' },
              { label: 'MID', val: state.eqMid, kill: state.killMid, keyVal: 'eqMid', keyKill: 'killMid' },
              { label: 'LOW', val: state.eqLow, kill: state.killLow, keyVal: 'eqLow', keyKill: 'killLow' },
            ].map((band) => (
              <div key={band.label} className="flex items-center gap-2 min-w-0">
                <span className="font-mono-tabular text-[10px] text-slate-400 w-8 shrink-0">{band.label}</span>
                <input
                  type="range"
                  min={-24}
                  max={12}
                  step={0.5}
                  value={band.val}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setState((prev) => ({ ...prev, [band.keyVal]: val }));
                    schedulePersistDecks();
                  }}
                  className="studio-slider flex-1 min-w-0"
                />
                <button
                  type="button"
                  onClick={() => {
                    setState((prev) => {
                      const nextVal = !prev[band.keyKill as keyof DeckUIState];
                      const updated = { ...prev, [band.keyKill]: nextVal };
                      if (deckId === 'A') deckARef.current = updated;
                      else deckBRef.current = updated;
                      return updated;
                    });
                    schedulePersistDecks();
                  }}
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 transition-colors duration-150 active:scale-95 cursor-pointer ${
                    band.kill
                      ? 'bg-[#F12C4C] text-white'
                      : 'bg-[#15151E] border border-[#242432] text-zinc-400 hover:text-white'
                  }`}
                >
                  KILL
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Deck Pad FX: Vinyl Brake & Echo Out */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => handleVinylBrake(deckId)}
            className="py-1.5 px-3 rounded-full bg-[#18181D] border border-[#26262E] hover:border-[#F12C4C] text-xs font-semibold text-zinc-200 inline-flex items-center justify-center gap-1.5 transition-colors duration-150 active:scale-95 cursor-pointer"
          >
            <Disc className="w-3.5 h-3.5 text-[#F12C4C]" />
            <span>Vinyl Brake</span>
          </button>
          <button
            type="button"
            onClick={() => handleEchoOut(deckId)}
            className={`py-1.5 px-3 rounded-full border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors duration-150 active:scale-95 cursor-pointer ${
              state.echoActive
                ? 'bg-[#00E5FF] border-[#00E5FF] text-[#09090B]'
                : 'bg-[#18181D] border-[#26262E] hover:border-[#00E5FF] text-zinc-200'
            }`}
          >
            <Waves className={`w-3.5 h-3.5 ${state.echoActive ? 'text-[#09090B]' : 'text-[#00E5FF]'}`} />
            <span>Echo Out</span>
          </button>
        </div>
      </div>
    );
  };

  const lufsPct = Math.max(0, Math.min(100, ((meters.lufs + 60) / 60) * 100));

  return (
    <div className="p-3 sm:p-4 lg:p-6 max-w-[1440px] mx-auto w-full max-w-full overflow-x-clip space-y-4 sm:space-y-6">
      {/* Section 1: Pro Mastering Rack */}
      <section className="studio-panel rounded-2xl p-4 sm:p-5 space-y-5 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4 border-b border-[#26262E] pb-4">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="w-7 h-7 rounded-lg bg-[#00E5FF]/15 border border-[#00E5FF]/40 text-[#00E5FF] inline-flex items-center justify-center shrink-0">
                <Sliders className="w-4 h-4" />
              </span>
              <h1 className="font-display text-base sm:text-lg font-bold text-white">Pro Mastering Bus Rack</h1>
              <ProUnlockedBadge label="MASTERING PRO" />
            </div>
            <p className="text-xs text-zinc-400">
              Real-time 3-band parametric EQ, dynamics compressor, mid-side stereo imager &amp; brickwall limiter
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {(['universal', 'fire', 'clarity', 'tape'] as MasteringPresetId[]).map((pid) => (
              <button
                key={pid}
                type="button"
                onClick={() => applyMasteringPreset(pid)}
                className={`px-3.5 py-1.5 rounded-full border text-xs font-semibold capitalize transition-colors duration-150 active:scale-95 cursor-pointer ${
                  m.preset === pid && !m.bypass
                    ? 'bg-[#F12C4C] border-[#F12C4C] text-white'
                    : 'bg-[#18181D] border-[#26262E] text-zinc-300 hover:border-white/25 hover:text-white'
                }`}
              >
                {pid}
              </button>
            ))}
            <button
              type="button"
              onClick={() => updateMastering({ bypass: !m.bypass })}
              className={`px-3.5 py-1.5 rounded-full border text-xs font-semibold transition-colors duration-150 active:scale-95 cursor-pointer ${
                m.bypass
                  ? 'bg-[#F12C4C] border-[#F12C4C] text-white'
                  : 'bg-[#18181D] border-[#26262E] text-zinc-300 hover:border-white/25'
              }`}
            >
              {m.bypass ? 'Bypassed' : 'Bypass'}
            </button>
            <button
              type="button"
              onClick={handleExportMasterWav}
              disabled={isExporting}
              className="px-4 py-1.5 rounded-full artist-cta-gradient hover:brightness-110 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 transition-all duration-150 active:scale-95 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isExporting ? 'Rendering .WAV...' : 'Offline Mixdown (.WAV)'}</span>
            </button>
            {onSaveChanges && (
              <button
                type="button"
                onClick={() => {
                  flushDjStateSync();
                  onSaveChanges();
                }}
                className={`px-3.5 py-1.5 rounded-full border text-xs font-bold inline-flex items-center gap-1.5 transition-colors duration-150 active:scale-95 cursor-pointer ${
                  justSaved
                    ? 'bg-emerald-500 border-emerald-400 text-black'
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
                    <BookmarkPlus className="w-3.5 h-3.5 text-[#F12C4C]" />
                    <span>Save Master</span>
                  </>
                )}
              </button>
            )}
            {onOpenSaveModal && (
              <button
                type="button"
                onClick={() => {
                  flushDjStateSync();
                  onOpenSaveModal();
                }}
                className="px-3 py-1.5 rounded-full bg-[#12121A] hover:bg-[#1A1A26] border border-[#262634] hover:border-[#00E5FF]/55 text-xs font-semibold text-zinc-200 inline-flex items-center gap-1.5 transition-colors duration-150 active:scale-95 cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5 text-[#00E5FF]" />
                <span>Save As</span>
              </button>
            )}
          </div>
        </div>

        {/* 4 Mastering Modules + Live Stereo LUFS Meter */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
          {/* 3-Band Parametric EQ */}
          <div className="bg-[#111115] border border-[#26262E] rounded-2xl p-4 space-y-2.5 min-w-0">
            <div className="flex items-center justify-between">
              <span className="text-xs font-display font-bold text-white inline-flex items-center gap-1.5">
                <Sliders className="w-3.5 h-3.5 text-[#00E5FF]" />
                <span>3-Band EQ</span>
              </span>
              <button
                type="button"
                onClick={() =>
                  updateMastering({ eqLowGainDb: 0, eqMidGainDb: 0, eqHighGainDb: 0 })
                }
                className="px-2 py-0.5 rounded-full bg-[#18181D] border border-[#26262E] text-[11px] text-zinc-400 hover:text-white transition-colors cursor-pointer"
              >
                Flat
              </button>
            </div>
            {[
              { label: `Low (${m.eqLowFreq}Hz)`, val: m.eqLowGainDb, key: 'eqLowGainDb' },
              { label: `Mid (${m.eqMidFreq}Hz)`, val: m.eqMidGainDb, key: 'eqMidGainDb' },
              { label: `High (${(m.eqHighFreq / 1000).toFixed(1)}kHz)`, val: m.eqHighGainDb, key: 'eqHighGainDb' },
            ].map((b) => (
              <div key={b.key} className="space-y-1">
                <div className="flex justify-between text-[11px] text-zinc-400">
                  <span>{b.label}</span>
                  <span className="font-mono-tabular text-[#00E5FF]">
                    {b.val > 0 ? `+${b.val.toFixed(1)}` : b.val.toFixed(1)} dB
                  </span>
                </div>
                <input
                  type="range"
                  min={-12}
                  max={12}
                  step={0.5}
                  value={b.val}
                  onChange={(e) => updateMastering({ [b.key]: Number(e.target.value) })}
                  className="studio-slider w-full"
                />
              </div>
            ))}
          </div>

          {/* Dynamics Compressor */}
          <div className="bg-[#111115] border border-[#26262E] rounded-2xl p-4 space-y-2.5 min-w-0">
            <div className="flex items-center justify-between">
              <span className="text-xs font-display font-bold text-white inline-flex items-center gap-1.5">
                <Gauge className="w-3.5 h-3.5 text-[#F12C4C]" />
                <span>Compressor</span>
              </span>
              <span className="font-mono-tabular text-[11px] text-[#F12C4C]">
                GR {meters.grDb.toFixed(1)} dB
              </span>
            </div>
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] text-zinc-400">
                <span>Threshold</span>
                <span className="font-mono-tabular text-white">{m.compThresholdDb} dB</span>
              </div>
              <input
                type="range"
                min={-40}
                max={0}
                step={1}
                value={m.compThresholdDb}
                onChange={(e) => updateMastering({ compThresholdDb: Number(e.target.value) })}
                className="studio-slider w-full"
              />
            </div>
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] text-zinc-400">
                <span>Ratio</span>
                <span className="font-mono-tabular text-white">{m.compRatio.toFixed(1)}:1</span>
              </div>
              <input
                type="range"
                min={1}
                max={12}
                step={0.5}
                value={m.compRatio}
                onChange={(e) => updateMastering({ compRatio: Number(e.target.value) })}
                className="studio-slider w-full"
              />
            </div>
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] text-zinc-400">
                <span>Attack / Release</span>
                <span className="font-mono-tabular text-white">
                  {m.compAttackMs} / {m.compReleaseMs}ms
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={80}
                step={1}
                value={m.compAttackMs}
                onChange={(e) => updateMastering({ compAttackMs: Number(e.target.value) })}
                className="studio-slider w-full"
              />
            </div>
          </div>

          {/* Stereo Imager */}
          <div className="bg-[#111115] border border-[#26262E] rounded-2xl p-4 space-y-3 min-w-0">
            <div className="flex items-center justify-between">
              <span className="text-xs font-display font-bold text-white inline-flex items-center gap-1.5">
                <Maximize2 className="w-3.5 h-3.5 text-[#00E5FF]" />
                <span>Stereo Imager</span>
              </span>
              <span className="font-mono-tabular text-xs text-[#00E5FF]">{m.stereoWidth}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={200}
              step={5}
              value={m.stereoWidth}
              onChange={(e) => updateMastering({ stereoWidth: Number(e.target.value) })}
              className="studio-slider w-full"
            />
            <div className="flex justify-between text-[10px] font-mono-tabular text-zinc-500">
              <span>0% Mono</span>
              <button
                type="button"
                onClick={() => updateMastering({ stereoWidth: 100 })}
                className="px-2 py-0.5 rounded-full bg-[#18181D] border border-[#26262E] hover:text-white transition-colors cursor-pointer"
              >
                100%
              </button>
              <span>200% Wide</span>
            </div>
          </div>

          {/* Brickwall Limiter */}
          <div className="bg-[#111115] border border-[#26262E] rounded-2xl p-4 space-y-3 min-w-0">
            <div className="flex items-center justify-between">
              <span className="text-xs font-display font-bold text-white inline-flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-[#F12C4C]" />
                <span>Brickwall Limiter</span>
              </span>
              <span className="font-mono-tabular text-[11px] text-[#F12C4C]">
                {m.limiterCeilingDb.toFixed(1)} dBTP
              </span>
            </div>
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] text-zinc-400">
                <span>Input Drive</span>
                <span className="font-mono-tabular text-white">+{m.limiterDriveDb.toFixed(1)} dB</span>
              </div>
              <input
                type="range"
                min={0}
                max={12}
                step={0.5}
                value={m.limiterDriveDb}
                onChange={(e) => updateMastering({ limiterDriveDb: Number(e.target.value) })}
                className="studio-slider studio-slider-crimson w-full"
              />
            </div>
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] text-zinc-400">
                <span>Ceiling</span>
                <span className="font-mono-tabular text-white">{m.limiterCeilingDb.toFixed(1)} dB</span>
              </div>
              <input
                type="range"
                min={-6}
                max={-0.1}
                step={0.1}
                value={m.limiterCeilingDb}
                onChange={(e) => updateMastering({ limiterCeilingDb: Number(e.target.value) })}
                className="studio-slider w-full"
              />
            </div>
          </div>

          {/* Live Stereo LUFS / Peak Meters */}
          <div className="bg-[#111115] border border-[#26262E] rounded-2xl p-4 flex flex-col justify-between space-y-2.5 min-w-0">
            <div className="flex items-center justify-between">
              <span className="text-xs font-display font-bold text-white inline-flex items-center gap-1.5">
                <BarChart3 className="w-3.5 h-3.5 text-[#00E5FF]" />
                <span>Master Meters</span>
              </span>
              <span className="font-mono-tabular text-xs font-bold text-[#00E5FF]">
                {meters.lufs.toFixed(1)} LUFS
              </span>
            </div>

            <div className="space-y-2">
              <div className="space-y-1">
                <div className="flex justify-between text-[10px] font-mono-tabular text-zinc-400">
                  <span>CH L</span>
                  <span>{(meters.peakL * 100).toFixed(0)}%</span>
                </div>
                <div className="h-2.5 bg-white/[0.06] rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-75 ${
                      meters.peakL > 0.92 ? 'bg-[#F12C4C]' : 'bg-gradient-to-r from-[#00E5FF] to-[#10B981]'
                    }`}
                    style={{ width: `${Math.min(100, meters.peakL * 100)}%` }}
                  />
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-[10px] font-mono-tabular text-zinc-400">
                  <span>CH R</span>
                  <span>{(meters.peakR * 100).toFixed(0)}%</span>
                </div>
                <div className="h-2.5 bg-white/[0.06] rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-75 ${
                      meters.peakR > 0.92 ? 'bg-[#F12C4C]' : 'bg-gradient-to-r from-[#00E5FF] to-[#10B981]'
                    }`}
                    style={{ width: `${Math.min(100, meters.peakR * 100)}%` }}
                  />
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-[10px] font-mono-tabular text-zinc-400">
                  <span>LOUDNESS</span>
                  <span>{meters.lufs > -9 ? 'HOT' : 'NOMINAL'}</span>
                </div>
                <div className="h-2 bg-white/[0.06] rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#00E5FF] to-[#10B981] transition-all duration-75"
                    style={{ width: `${lufsPct}%` }}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: Dual-Deck DJ Crossfader & Pad FX */}
      <section className="studio-panel rounded-2xl p-4 sm:p-5 space-y-5 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="w-7 h-7 rounded-lg bg-[#F12C4C]/15 border border-[#F12C4C]/40 text-[#F12C4C] inline-flex items-center justify-center shrink-0">
              <Disc3 className="w-4 h-4" />
            </span>
            <h2 className="font-display text-base sm:text-lg font-bold text-white">Dual-Deck DJ Performance Console</h2>
            <ProUnlockedBadge label="DJ PRO" />
          </div>

          {/* Pad FX Bank & DJ Save */}
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] font-medium text-zinc-400 mr-1">Pad FX:</span>
            <button
              type="button"
              onClick={triggerAirhornFX}
              className="px-3.5 py-1.5 rounded-full bg-[#F12C4C]/15 border border-[#F12C4C]/50 hover:bg-[#F12C4C] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors duration-150 active:scale-95 cursor-pointer"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>Airhorn</span>
            </button>
            <button
              type="button"
              onClick={triggerSirenFX}
              className="px-3.5 py-1.5 rounded-full bg-[#00E5FF]/15 border border-[#00E5FF]/50 hover:bg-[#00E5FF] hover:text-[#040406] text-[#00E5FF] text-xs font-bold inline-flex items-center gap-1.5 transition-colors duration-150 active:scale-95 cursor-pointer"
            >
              <Radio className="w-3.5 h-3.5" />
              <span>Dub Siren</span>
            </button>
            {onSaveChanges && (
              <button
                type="button"
                onClick={() => {
                  flushDjStateSync();
                  onSaveChanges();
                }}
                className={`px-3.5 py-1.5 rounded-full border text-xs font-bold inline-flex items-center gap-1.5 transition-colors duration-150 active:scale-95 cursor-pointer ${
                  justSaved
                    ? 'bg-emerald-500 border-emerald-400 text-black'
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
                    <BookmarkPlus className="w-3.5 h-3.5 text-[#F12C4C]" />
                    <span>Save DJ Mix</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5 min-w-0">
          {renderDeck('A', deckA, setDeckA, deckASourceRef, fileInputARef)}
          {renderDeck('B', deckB, setDeckB, deckBSourceRef, fileInputBRef)}
        </div>

        {/* Center Crossfader */}
        <div className="bg-[#0E0E15] border border-[#1E1E29] rounded-2xl p-4 w-full max-w-xl mx-auto space-y-2.5">
          <div className="flex items-center justify-between gap-1.5 flex-wrap text-[11px] sm:text-xs font-mono-tabular">
            <span className="text-[#00E5FF] font-bold">DECK A ({Math.round((1 - crossfader) * 100)}%)</span>
            <button
              type="button"
              onClick={() => {
                crossfaderRef.current = 0.5;
                setCrossfader(0.5);
                schedulePersistDecks();
              }}
              className="px-2.5 py-1 rounded-full bg-[#15151E] border border-[#242432] text-zinc-300 hover:text-white inline-flex items-center gap-1 text-[11px] transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Center</span>
            </button>
            <span className="text-[#F12C4C] font-bold">DECK B ({Math.round(crossfader * 100)}%)</span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={crossfader}
            onChange={(e) => {
              const nextCf = Number(e.target.value);
              crossfaderRef.current = nextCf;
              setCrossfader(nextCf);
              schedulePersistDecks();
            }}
            aria-label="DJ Crossfader"
            className="studio-slider w-full"
          />
        </div>
      </section>
    </div>
  );
};
