import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { audioHub } from './audio/audioContext';
import { createStarterProject, createTrack, makeId } from './audio/defaultProject';
import { globalAudio, PlaybackOwner } from './audio/globalAudioManager';
import { computeWaveformPeaks } from './audio/musicTheory';
import {
  analyzeChordsAndKey,
  detectBpmFromBuffer,
  renderSingleStemBuffer,
  SixStemId,
} from './audio/stemAnalyzer';
import { encodeAudioBufferToWav, renderProjectMixdown, triggerBlobDownload } from './audio/wavExporter';
import { GlobalMiniPlayer } from './components/GlobalMiniPlayer';
import { Header } from './components/Header';
import { MasteringDjView } from './components/masterdj/MasteringDjView';
import { MobileBottomNav } from './components/MobileBottomNav';
import { ProjectsView } from './components/ProjectsView';
import { SaveProjectModal } from './components/SaveProjectModal';
import { SharedTrackLibraryBar } from './components/SharedTrackLibraryBar';
import { StemMixerView } from './components/stems/StemMixerView';
import { StudioView } from './components/studio/StudioView';
import { useOnlineStatus } from './hooks/usePWAInstall';
import {
  clearAllAudioTracksDB,
  deleteAudioTrackFromDB,
  loadAllAudioTracksFromDB,
  loadSingleAudioTrackFromDB,
  purgeLegacyIndexedDB,
  saveAudioTrackToDB,
} from './storage/projectDB';
import {
  deleteVaultProject,
  loadActiveSessionSnapshot,
  loadVaultProjects,
  renameVaultProject,
  saveActiveSessionSnapshot,
  saveProjectToVault,
} from './storage/projectVault';
import {
  MusicalKey,
  MusicalScale,
  SharedTrackEntry,
  StudioMode,
  StudioProject,
  StudioTrack,
} from './types/studio';
import { sendStudioNotification, useStudioNotifications } from './utils/studioNotifications';

const EXPLODED_STEM_DEFS: { id: SixStemId; label: string; color: string }[] = [
  { id: 'vocals', label: 'Lead Vocals (Stem)', color: '#3B82F6' },
  { id: 'drums', label: 'Kick & Snare (Stem)', color: '#38BDF8' },
  { id: 'bass', label: 'Sub & Bass (Stem)', color: '#14B8A6' },
  { id: 'melody', label: 'Guitar / Keys (Stem)', color: '#F59E0B' },
  { id: 'percussion', label: 'Hi-Hats & Perc (Stem)', color: '#EF4444' },
  { id: 'backing', label: 'Strings & Pads (Stem)', color: '#10B981' },
];

export default function App() {
  const [activeMode, setActiveMode] = useState<StudioMode>('studio');
  const [vaultProjects, setVaultProjects] = useState<StudioProject[]>(() => loadVaultProjects());
  const [sharedTracks, setSharedTracks] = useState<SharedTrackEntry[]>([]);
  const [activeProject, setActiveProject] = useState<StudioProject>(
    () => loadActiveSessionSnapshot() || createStarterProject()
  );
  const [isAudioHydrating, setIsAudioHydrating] = useState<boolean>(true);
  const [audioHydrationTick, setAudioHydrationTick] = useState<number>(0);
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [isAppHidden, setIsAppHidden] = useState(
    () => typeof document !== 'undefined' && document.hidden
  );
  const justSavedTimerRef = useRef<number | null>(null);
  const [vaultToast, setVaultToast] = useState<string | null>(null);
  const [pendingDeckTrack, setPendingDeckTrack] = useState<{
    buffer: AudioBuffer;
    name: string;
    bpm: number;
    targetDeck?: 'A' | 'B';
    blobId?: string;
  } | null>(null);

  const audioBufferMap = useRef<Map<string, AudioBuffer>>(new Map());
  const quickImportInputRef = useRef<HTMLInputElement | null>(null);
  const activeProjectRef = useRef<StudioProject>(activeProject);
  activeProjectRef.current = activeProject;
  const [isExportingDrawer, setIsExportingDrawer] = useState(false);
  const isOnline = useOnlineStatus();
  const miniSnapshot = useSyncExternalStore(globalAudio.subscribe, globalAudio.getSnapshot);
  const {
    permission: notificationPermission,
    enabled: notificationsEnabled,
    feedback: notificationFeedback,
    toggleNotifications,
    triggerTestNotification,
  } = useStudioNotifications();

  const showVaultToast = useCallback((msg: string) => {
    setVaultToast(msg);
    window.setTimeout(() => {
      setVaultToast((curr) => (curr === msg ? null : curr));
    }, 3500);
  }, []);

  const triggerJustSavedBadge = useCallback(() => {
    setJustSaved(true);
    if (justSavedTimerRef.current !== null) {
      window.clearTimeout(justSavedTimerRef.current);
    }
    justSavedTimerRef.current = window.setTimeout(() => {
      justSavedTimerRef.current = null;
      setJustSaved(false);
    }, 2600);
  }, []);

  // Auto-save active working session snapshot across reloads/reopens
  useEffect(() => {
    const t = window.setTimeout(() => {
      saveActiveSessionSnapshot(activeProject);
    }, 220);
    return () => window.clearTimeout(t);
  }, [activeProject]);

  // Helper to rebuild deterministic exploded stem buffers (stem_<sourceId>_<stemId>) if referenced
  const hydrateVirtualStemClips = useCallback(async (proj: StudioProject) => {
    const needed = new Map<string, { sourceId: string; stemId: SixStemId }>();
    for (const tr of proj.tracks) {
      for (const clip of tr.clips) {
        if (!clip.audioBlobId || audioBufferMap.current.has(clip.audioBlobId)) continue;
        const m = clip.audioBlobId.match(/^stem_(.+)_(vocals|bass|drums|melody|percussion|backing)$/);
        if (m) {
          needed.set(clip.audioBlobId, { sourceId: m[1], stemId: m[2] as SixStemId });
        }
      }
    }
    if (needed.size === 0) return;
    for (const [clipBlobId, info] of needed.entries()) {
      const srcBuf = audioBufferMap.current.get(info.sourceId);
      if (!srcBuf) continue;
      try {
        const stemBuf = await renderSingleStemBuffer(srcBuf, info.stemId);
        audioBufferMap.current.set(clipBlobId, stemBuf);
      } catch {
        // ignore individual stem reconstruction error
      }
      await new Promise((r) => window.setTimeout(r, 12));
    }
  }, []);

  // Hydrate persisted audio library from IndexedDB on startup & configure clean background suspension
  useEffect(() => {
    let cancelled = false;

    const hydratePersistedAudio = async () => {
      setIsAudioHydrating(true);
      try {
        const records = await loadAllAudioTracksFromDB();
        if (cancelled) return;

        // Immediately surface imported songs in SharedTrackLibraryBar (filtering out internal mic take entries)
        const libraryEntries = records
          .map((r) => r.entry)
          .filter((e) => !e.id.startsWith('aud_'));
        setSharedTracks(libraryEntries);

        const ctx = audioHub.getContext();
        for (const rec of records) {
          if (cancelled) return;
          if (!audioBufferMap.current.has(rec.id)) {
            try {
              const ab = await rec.fileBlob.arrayBuffer();
              const decoded = await ctx.decodeAudioData(ab);
              audioBufferMap.current.set(rec.id, decoded);
            } catch {
              // ignore corrupted individual blob
            }
            await new Promise((r) => window.setTimeout(r, 12));
          }
        }

        if (!cancelled) {
          await hydrateVirtualStemClips(activeProject);
          // Refresh any missing clip waveforms cleanly once buffers are loaded
          setActiveProject((prev) => ({
            ...prev,
            tracks: prev.tracks.map((tr) => ({
              ...tr,
              clips: tr.clips.map((c) => {
                if (c.peaks.length === 0 && c.audioBlobId) {
                  const buf = audioBufferMap.current.get(c.audioBlobId);
                  if (buf) {
                    return { ...c, peaks: computeWaveformPeaks(buf, 280) };
                  }
                }
                return c;
              }),
            })),
          }));
          setAudioHydrationTick((n) => n + 1);
        }
      } finally {
        if (!cancelled) {
          setIsAudioHydrating(false);
        }
      }
    };

    void hydratePersistedAudio();

    const idleId = window.setTimeout(() => {
      purgeLegacyIndexedDB();
    }, 800);

    const pauseAndSuspendAudioForBackground = () => {
      setIsAppHidden(true);
      globalAudio.pauseAllForBackground();
      void audioHub.suspendContext();
    };

    const handleVisibilityChange = () => {
      if (document.hidden || document.visibilityState === 'hidden') {
        pauseAndSuspendAudioForBackground();
      } else {
        setIsAppHidden(false);
      }
    };

    const handlePageHide = () => {
      pauseAndSuspendAudioForBackground();
    };

    const handlePageShow = () => {
      setIsAppHidden(typeof document !== 'undefined' && document.hidden);
    };

    const handleSessionUnload = () => {
      saveActiveSessionSnapshot(activeProjectRef.current);
      globalAudio.stopAll();
      void audioHub.suspendContext();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('pageshow', handlePageShow);
    window.addEventListener('beforeunload', handleSessionUnload);
    return () => {
      cancelled = true;
      window.clearTimeout(idleId);
      if (justSavedTimerRef.current !== null) {
        window.clearTimeout(justSavedTimerRef.current);
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener('beforeunload', handleSessionUnload);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync active project's Mastering Rack settings to the live Master Bus
  useEffect(() => {
    audioHub.updateMastering(activeProject.mastering);
  }, [activeProject.mastering]);

  // Fast In-Memory Project State Update
  const handleUpdateProject = useCallback((updater: (prev: StudioProject) => StudioProject) => {
    setActiveProject((prev) => ({ ...updater(prev), updatedAt: Date.now() }));
  }, []);

  const handleChangeMode = useCallback((mode: StudioMode) => {
    setActiveMode(mode);
  }, []);

  const persistProjectToVault = useCallback(
    (projectName?: string, saveAsNewCopy = false) => {
      const { saved, projects, ok, trimmedOld } = saveProjectToVault(
        activeProject,
        projectName ?? activeProject.name,
        { saveAsNewCopy }
      );
      setVaultProjects(projects);
      setActiveProject((prev) => ({
        ...prev,
        id: saved.id,
        name: saved.name,
        updatedAt: saved.updatedAt,
      }));
      if (ok) {
        triggerJustSavedBadge();
        showVaultToast(
          trimmedOld
            ? `✓ Saved "${saved.name}" (trimmed older storage items for space).`
            : `✓ Saved! "${saved.name}" is in Projects Vault.`
        );
        void sendStudioNotification(
          'Project Saved',
          `Project Saved: ${saved.name} is safely stored in your vault.`,
          `project-saved-${saved.id}`
        );
      } else {
        showVaultToast('Could not write to browser storage — clear older projects to free space.');
      }
    },
    [activeProject, showVaultToast, triggerJustSavedBadge]
  );

  const handleQuickSaveProject = useCallback(() => {
    persistProjectToVault(activeProject.name, false);
  }, [activeProject.name, persistProjectToVault]);

  const handleConfirmSaveProject = useCallback(
    (projectName: string, saveAsNewCopy: boolean) => {
      persistProjectToVault(projectName, saveAsNewCopy);
      setSaveModalOpen(false);
    },
    [persistProjectToVault]
  );

  const handleNewBlankSession = useCallback(() => {
    globalAudio.stopAll();
    audioHub.stopActivePlayback();
    const num = vaultProjects.length + 1;
    const fresh = createStarterProject(`Studio Session ${String(num).padStart(2, '0')}`);
    setActiveProject(fresh);
    setActiveMode('studio');
  }, [vaultProjects.length]);

  const handleLoadVaultProject = useCallback(
    async (proj: StudioProject) => {
      globalAudio.stopAll();
      audioHub.stopActivePlayback();
      const restored = JSON.parse(JSON.stringify(proj)) as StudioProject;
      await hydrateVirtualStemClips(restored);
      restored.tracks = restored.tracks.map((tr) => ({
        ...tr,
        clips: tr.clips.map((clip) => {
          if (clip.peaks.length === 0 && clip.audioBlobId) {
            const buf = audioBufferMap.current.get(clip.audioBlobId);
            if (buf) {
              return { ...clip, peaks: computeWaveformPeaks(buf, 280) };
            }
          }
          return clip;
        }),
      }));
      setActiveProject(restored);
      setAudioHydrationTick((n) => n + 1);
      setActiveMode('studio');
      showVaultToast(`Loaded "${restored.name}" in Multi-Track Studio.`);
    },
    [hydrateVirtualStemClips, showVaultToast]
  );

  const handleRenameVaultProject = useCallback(
    (id: string, newName: string) => {
      const next = renameVaultProject(id, newName);
      setVaultProjects(next);
      setActiveProject((prev) =>
        prev.id === id ? { ...prev, name: newName.trim() || prev.name, updatedAt: Date.now() } : prev
      );
      showVaultToast(`Renamed project to "${newName.trim()}".`);
    },
    [showVaultToast]
  );

  const handleDeleteVaultProject = useCallback(
    (id: string) => {
      const next = deleteVaultProject(id);
      setVaultProjects(next);
      showVaultToast('Project deleted from Vault.');
    },
    [showVaultToast]
  );

  const handleExportVaultProjectWav = useCallback(async (proj: StudioProject) => {
    await hydrateVirtualStemClips(proj);
    const rendered = await renderProjectMixdown(proj, audioBufferMap.current);
    const wavBlob = encodeAudioBufferToWav(rendered);
    const safeName = (proj.name || 'infinitystudio-mix').replace(/[^a-z0-9-_]+/gi, '_');
    triggerBlobDownload(wavBlob, `${safeName}_mastered.wav`);
    void sendStudioNotification(
      'Export Complete',
      'Export Complete: Your studio master is ready!',
      'wav-export'
    );
  }, [hydrateVirtualStemClips]);

  const resolveSharedBuffer = useCallback(async (entry: SharedTrackEntry): Promise<AudioBuffer | null> => {
    const cached = audioBufferMap.current.get(entry.id);
    if (cached) return cached;
    const rec = await loadSingleAudioTrackFromDB(entry.id);
    if (!rec) return null;
    try {
      const ctx = audioHub.getContext();
      const decoded = await ctx.decodeAudioData(await rec.fileBlob.arrayBuffer());
      audioBufferMap.current.set(entry.id, decoded);
      return decoded;
    } catch {
      return null;
    }
  }, []);

  const registerAudioFileToLibrary = useCallback(
    async (file: File): Promise<{ entry: SharedTrackEntry; buffer: AudioBuffer }> => {
      const ctx = audioHub.getContext();
      const ab = await file.arrayBuffer();
      const decoded = await ctx.decodeAudioData(ab);
      const blobId = makeId('lib');
      audioBufferMap.current.set(blobId, decoded);

      const cleanName = file.name.replace(/\.[^.]+$/, '');
      const bpm = detectBpmFromBuffer(decoded);
      const { key, scale } = analyzeChordsAndKey(decoded, bpm);
      const peaks = computeWaveformPeaks(decoded, 280);

      const entry: SharedTrackEntry = {
        id: blobId,
        name: cleanName,
        fileName: file.name,
        durationSec: decoded.duration,
        bpm,
        musicalKey: key,
        musicalScale: scale,
        peaks,
        addedAt: Date.now(),
      };
      setSharedTracks((prev) => [entry, ...prev]);
      void saveAudioTrackToDB(entry, file);
      setAudioHydrationTick((n) => n + 1);
      return { entry, buffer: decoded };
    },
    []
  );

  // Persist recorded vocal takes (aud_*) in IndexedDB so mic recordings also survive closing/reopening
  const registerRecordedAudioBuffer = useCallback(
    async (blobId: string, name: string, buffer: AudioBuffer) => {
      audioBufferMap.current.set(blobId, buffer);
      try {
        const wavBlob = encodeAudioBufferToWav(buffer);
        const takeEntry: SharedTrackEntry = {
          id: blobId,
          name,
          fileName: `${name}.wav`,
          durationSec: buffer.duration,
          bpm: activeProject.bpm,
          musicalKey: activeProject.musicalKey,
          musicalScale: activeProject.musicalScale,
          peaks: [],
          addedAt: Date.now(),
        };
        await saveAudioTrackToDB(takeEntry, wavBlob);
      } catch {
        // ignore persistence error for mic takes
      }
    },
    [activeProject.bpm, activeProject.musicalKey, activeProject.musicalScale]
  );

  const handleAddLibraryTrackToStudio = useCallback(
    async (entry: SharedTrackEntry) => {
      const buffer = await resolveSharedBuffer(entry);
      if (!buffer) return;
      const newTrack = createTrack('audio', activeProject.tracks.length, entry.name);
      newTrack.armed = false;
      newTrack.clips = [
        {
          id: makeId('clp'),
          name: entry.fileName || entry.name,
          startSec: 0,
          offsetSec: 0,
          durationSec: buffer.duration,
          sourceDurationSec: buffer.duration,
          audioBlobId: entry.id,
          peaks: entry.peaks.length > 0 ? entry.peaks : computeWaveformPeaks(buffer, 280),
        },
      ];
      handleUpdateProject((prev) => ({
        ...prev,
        tracks: [...prev.tracks, newTrack],
      }));
      if (activeMode !== 'studio') {
        setActiveMode('studio');
      }
    },
    [activeMode, activeProject.tracks.length, handleUpdateProject, resolveSharedBuffer]
  );

  const handleSplitStemsFromLibrary = useCallback(
    async (entry: SharedTrackEntry) => {
      const buffer = await resolveSharedBuffer(entry);
      if (!buffer) return;
      const { key, scale, chords } = analyzeChordsAndKey(buffer, entry.bpm);
      handleUpdateProject((prev) => ({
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
      if (activeMode !== 'stems') {
        setActiveMode('stems');
      }
    },
    [activeMode, handleUpdateProject, resolveSharedBuffer]
  );

  // Signature Unique Feature: Explode any song into 6 aligned, color-coded editable Studio tracks
  const handleExplodeStemsToStudio = useCallback(
    async (params: {
      sourceBuffer: AudioBuffer;
      trackName: string;
      bpm: number;
      musicalKey: MusicalKey;
      musicalScale: MusicalScale;
      sourceBlobId?: string;
    }) => {
      const { sourceBuffer, trackName, bpm, musicalKey, musicalScale, sourceBlobId } = params;
      const baseKey = sourceBlobId || makeId('src');

      const stemResults = await Promise.all(
        EXPLODED_STEM_DEFS.map(async (def, idx) => {
          const stemBuf = await renderSingleStemBuffer(sourceBuffer, def.id);
          const stemBlobId = sourceBlobId ? `stem_${baseKey}_${def.id}` : makeId('stem');
          audioBufferMap.current.set(stemBlobId, stemBuf);
          const peaks = computeWaveformPeaks(stemBuf, 280);
          const track: StudioTrack = createTrack(
            'audio',
            idx,
            `${trackName.slice(0, 16)} · ${def.label.replace(' (Stem)', '')}`
          );
          track.color = def.color;
          track.armed = false;
          track.clips = [
            {
              id: makeId('clp'),
              name: `${def.label} — ${trackName}`,
              startSec: 0,
              offsetSec: 0,
              durationSec: stemBuf.duration,
              sourceDurationSec: stemBuf.duration,
              audioBlobId: stemBlobId,
              peaks,
            },
          ];
          return track;
        })
      );

      handleUpdateProject((prev) => ({
        ...prev,
        bpm: bpm || prev.bpm,
        musicalKey,
        musicalScale,
        tracks: [...prev.tracks, ...stemResults],
      }));
      setAudioHydrationTick((n) => n + 1);
      setActiveMode('studio');
      showVaultToast(`Exploded "${trackName}" into 6 editable Studio stem tracks!`);
    },
    [handleUpdateProject, showVaultToast]
  );

  const handleLoadLibraryTrackToDeck = useCallback(
    async (entry: SharedTrackEntry, deck: 'A' | 'B') => {
      const buffer = await resolveSharedBuffer(entry);
      if (!buffer) return;
      if (activeMode !== 'master-dj') {
        setActiveMode('master-dj');
      }
      setPendingDeckTrack({
        buffer,
        name: entry.name,
        bpm: entry.bpm,
        targetDeck: deck,
        blobId: entry.id,
      });
    },
    [activeMode, resolveSharedBuffer]
  );

  const handleDeleteLibraryTrack = useCallback((id: string) => {
    audioBufferMap.current.delete(id);
    setSharedTracks((prev) => prev.filter((t) => t.id !== id));
    void deleteAudioTrackFromDB(id);
  }, []);

  const handleClearAllLibraryTracks = useCallback(() => {
    globalAudio.stopAll();
    const removedIds = new Set(sharedTracks.map((t) => t.id));
    removedIds.forEach((id) => audioBufferMap.current.delete(id));
    setSharedTracks([]);
    void clearAllAudioTracksDB();
    if (removedIds.size > 0) {
      handleUpdateProject((proj) => ({
        ...proj,
        tracks: proj.tracks.map((tr) => ({
          ...tr,
          clips: tr.clips.filter((c) => {
            if (!c.audioBlobId) return true;
            if (removedIds.has(c.audioBlobId)) return false;
            const stemMatch = c.audioBlobId.match(/^stem_(.+)_(vocals|bass|drums|melody|percussion|backing)$/);
            if (stemMatch && removedIds.has(stemMatch[1])) return false;
            return true;
          }),
        })),
        stemData:
          proj.stemData.audioBlobId && removedIds.has(proj.stemData.audioBlobId)
            ? {
                ...proj.stemData,
                trackName: 'InfinityStudio Demo — Midnight Groove',
                audioBlobId: undefined,
              }
            : proj.stemData,
        djDecks: proj.djDecks
          ? {
              deckA:
                proj.djDecks.deckA?.blobId && removedIds.has(proj.djDecks.deckA.blobId)
                  ? undefined
                  : proj.djDecks.deckA,
              deckB:
                proj.djDecks.deckB?.blobId && removedIds.has(proj.djDecks.deckB.blobId)
                  ? undefined
                  : proj.djDecks.deckB,
            }
          : undefined,
      }));
    }
  }, [handleUpdateProject, sharedTracks]);

  const handleQuickImportAudio = async (file: File) => {
    const { entry, buffer } = await registerAudioFileToLibrary(file);

    if (activeMode === 'stems') {
      await handleSplitStemsFromLibrary(entry);
    } else if (activeMode === 'master-dj') {
      setPendingDeckTrack({
        buffer,
        name: entry.name,
        bpm: entry.bpm,
        targetDeck: 'A',
        blobId: entry.id,
      });
    } else {
      await handleAddLibraryTrackToStudio(entry);
    }
  };

  const handleQuickExportMixdown = async () => {
    setIsExportingDrawer(true);
    try {
      const rendered = await renderProjectMixdown(activeProject, audioBufferMap.current);
      const wavBlob = encodeAudioBufferToWav(rendered);
      const safeName = (activeProject.name || 'infinitystudio-mix').replace(/[^a-z0-9-_]+/gi, '_');
      triggerBlobDownload(wavBlob, `${safeName}_mastered.wav`);
      void sendStudioNotification(
        'Export Complete',
        'Export Complete: Your studio master is ready!',
        'wav-export'
      );
    } finally {
      setIsExportingDrawer(false);
    }
  };

  const currentTabOwner: PlaybackOwner | null =
    activeMode === 'studio'
      ? 'studio'
      : activeMode === 'stems'
      ? 'stems'
      : activeMode === 'master-dj'
      ? 'dj'
      : null;
  const showMiniPlayer =
    Boolean(miniSnapshot.owner) &&
    miniSnapshot.owner !== currentTabOwner &&
    !miniSnapshot.dismissed;

  const isActiveInVault = vaultProjects.some((p) => p.id === activeProject.id);

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip bg-gradient-to-br from-[#07090E] via-[#0B0F17] to-[#080B12] text-slate-100 flex flex-col relative">
      {/* Matte Slate Ambient Wave Mesh (desktop-only zero-lag decorative curves) */}
      <svg
        aria-hidden="true"
        viewBox="0 0 1440 900"
        preserveAspectRatio="none"
        className="pointer-events-none fixed inset-0 z-0 w-full h-full hidden md:block opacity-45"
      >
        <defs>
          <linearGradient id="silk-wave-1" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#1E3A8A" stopOpacity="0.14" />
            <stop offset="50%" stopColor="#0369A1" stopOpacity="0.1" />
            <stop offset="100%" stopColor="#0F766E" stopOpacity="0.08" />
          </linearGradient>
          <linearGradient id="silk-wave-2" x1="100%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#0284C7" stopOpacity="0.06" />
            <stop offset="55%" stopColor="#1D4ED8" stopOpacity="0.09" />
            <stop offset="100%" stopColor="#334155" stopOpacity="0.08" />
          </linearGradient>
        </defs>
        <path
          d="M0,180 C340,60 660,310 1040,140 C1230,55 1350,115 1440,165 L1440,0 L0,0 Z"
          fill="url(#silk-wave-1)"
        />
        <path
          d="M0,740 C280,620 620,830 980,680 C1200,590 1340,690 1440,730 L1440,900 L0,900 Z"
          fill="url(#silk-wave-2)"
        />
      </svg>
      <Header
        activeMode={activeMode}
        vaultCount={vaultProjects.length}
        isExporting={isExportingDrawer}
        justSaved={justSaved}
        notificationsEnabled={notificationsEnabled}
        notificationPermission={notificationPermission}
        notificationFeedback={notificationFeedback}
        onChangeMode={handleChangeMode}
        onSaveProjectClick={handleQuickSaveProject}
        onToggleNotifications={toggleNotifications}
        onTestNotification={triggerTestNotification}
        onImportAudioClick={() => quickImportInputRef.current?.click()}
        onExportMixdown={() => void handleQuickExportMixdown()}
      />
      <input
        ref={quickImportInputRef}
        type="file"
        accept="audio/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleQuickImportAudio(f);
          e.target.value = '';
        }}
      />

      <SharedTrackLibraryBar
        tracks={sharedTracks}
        activeMode={activeMode}
        onUploadFile={async (file) => {
          await registerAudioFileToLibrary(file);
        }}
        onAddToStudio={handleAddLibraryTrackToStudio}
        onSplitStems={handleSplitStemsFromLibrary}
        onLoadToDjDeck={handleLoadLibraryTrackToDeck}
        onRemoveTrack={handleDeleteLibraryTrack}
        onClearAll={handleClearAllLibraryTracks}
      />

      <main
        className={`flex-1 flex flex-col w-full max-w-full overflow-x-clip ${
          showMiniPlayer ? 'pb-40 md:pb-20' : 'pb-20 md:pb-0'
        }`}
      >
        <div className={activeMode === 'studio' ? 'flex-1 flex flex-col min-w-0' : 'hidden'}>
          <StudioView
            project={activeProject}
            saveStatus="saved"
            justSaved={justSaved}
            audioBufferMap={audioBufferMap}
            audioHydrationTick={audioHydrationTick}
            sharedTracks={sharedTracks}
            isVisible={activeMode === 'studio' && !isAppHidden}
            onSaveChanges={handleQuickSaveProject}
            onResolveSharedBuffer={resolveSharedBuffer}
            onUpdateProject={handleUpdateProject}
            onRegisterAudioFile={registerAudioFileToLibrary}
            onRegisterRecordedBuffer={registerRecordedAudioBuffer}
            onExplodeTrackToStems={async (entry) => {
              const buf = await resolveSharedBuffer(entry);
              if (!buf) return;
              await handleExplodeStemsToStudio({
                sourceBuffer: buf,
                trackName: entry.name,
                bpm: entry.bpm,
                musicalKey: entry.musicalKey,
                musicalScale: entry.musicalScale,
                sourceBlobId: entry.id,
              });
            }}
          />
        </div>

        <div className={activeMode === 'stems' ? 'flex-1 flex flex-col min-w-0' : 'hidden'}>
          <StemMixerView
            project={activeProject}
            audioBufferMap={audioBufferMap}
            audioHydrationTick={audioHydrationTick}
            isAudioHydrating={isAudioHydrating}
            sharedTracks={sharedTracks}
            onResolveSharedBuffer={resolveSharedBuffer}
            isVisible={activeMode === 'stems' && !isAppHidden}
            onUpdateProject={handleUpdateProject}
            onRegisterAudioFile={registerAudioFileToLibrary}
            onSendBufferToDj={(buffer, name, bpm, blobId) => {
              setPendingDeckTrack({ buffer, name, bpm, targetDeck: 'A', blobId });
              setActiveMode('master-dj');
            }}
            onExplodeStemsToStudio={handleExplodeStemsToStudio}
          />
        </div>

        <div className={activeMode === 'master-dj' ? 'flex-1 flex flex-col min-w-0' : 'hidden'}>
          <MasteringDjView
            project={activeProject}
            audioBufferMap={audioBufferMap}
            audioHydrationTick={audioHydrationTick}
            isAudioHydrating={isAudioHydrating}
            sharedTracks={sharedTracks}
            onResolveSharedBuffer={resolveSharedBuffer}
            pendingDeckTrack={pendingDeckTrack}
            isVisible={activeMode === 'master-dj' && !isAppHidden}
            onClearPendingDeckTrack={() => setPendingDeckTrack(null)}
            onUpdateProject={handleUpdateProject}
            onRegisterAudioFile={registerAudioFileToLibrary}
          />
        </div>

        <div className={activeMode === 'projects' ? 'flex-1 flex flex-col min-w-0' : 'hidden'}>
          <ProjectsView
            vaultProjects={vaultProjects}
            activeProject={activeProject}
            justSaved={justSaved}
            notificationsEnabled={notificationsEnabled}
            notificationPermission={notificationPermission}
            notificationFeedback={notificationFeedback}
            onSaveNow={handleQuickSaveProject}
            onOpenSaveModal={() => setSaveModalOpen(true)}
            onNewBlankSession={handleNewBlankSession}
            onLoadProjectInStudio={(proj) => void handleLoadVaultProject(proj)}
            onRenameProject={handleRenameVaultProject}
            onExportProjectWav={handleExportVaultProjectWav}
            onDeleteProject={handleDeleteVaultProject}
            onToggleNotifications={toggleNotifications}
            onTestNotification={triggerTestNotification}
          />
        </div>
      </main>

      <GlobalMiniPlayer activeMode={activeMode} onReturnToMode={handleChangeMode} />

      <MobileBottomNav
        activeMode={activeMode}
        vaultCount={vaultProjects.length}
        onChangeMode={handleChangeMode}
        onImportAudioClick={() => quickImportInputRef.current?.click()}
      />

      <SaveProjectModal
        isOpen={saveModalOpen}
        project={activeProject}
        isAlreadyInVault={isActiveInVault}
        onClose={() => setSaveModalOpen(false)}
        onConfirmSave={handleConfirmSaveProject}
      />

      {vaultToast && (
        <div
          className={`fixed ${
            showMiniPlayer ? 'bottom-36 md:bottom-20' : 'bottom-20 md:bottom-4'
          } right-4 z-50 rounded-2xl bg-[#0F1522]/95 md:backdrop-blur-xl border border-sky-500/35 px-4 py-2.5 text-xs font-semibold text-slate-100 shadow-[0_12px_28px_rgba(2,4,10,0.75)] transition-all duration-200`}
        >
          {vaultToast}
        </div>
      )}

      {!isOnline && (
        <div
          className={`fixed ${
            showMiniPlayer ? 'bottom-36 md:bottom-20' : 'bottom-20 md:bottom-4'
          } left-4 z-50 rounded-full bg-amber-500/95 px-3.5 py-1.5 text-xs font-bold text-[#07090E] shadow-lg`}
        >
          Offline Mode — Session audio engine active
        </div>
      )}
    </div>
  );
}
