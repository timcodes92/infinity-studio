import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { audioHub, createDefaultMastering } from './audio/audioContext';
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
import { useAuth } from './context/AuthContext';
import { testConnection } from './firebase';
import { useOnlineStatus } from './hooks/usePWAInstall';
import {
  deleteCloudProject,
  listCloudProjects,
  renameCloudProject,
  saveCloudProject,
} from './storage/cloudProjects';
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
  { id: 'vocals', label: 'Lead Vocals (Stem)', color: '#F12C4C' },
  { id: 'drums', label: 'Kick & Snare (Stem)', color: '#00E5FF' },
  { id: 'bass', label: 'Sub & Bass (Stem)', color: '#10B981' },
  { id: 'melody', label: 'Guitar / Keys (Stem)', color: '#F59E0B' },
  { id: 'percussion', label: 'Hi-Hats & Perc (Stem)', color: '#EC4899' },
  { id: 'backing', label: 'Strings & Pads (Stem)', color: '#3B82F6' },
];

function createBlankUserProject(name: string): StudioProject {
  const vocalTrack = createTrack('mic', 0, 'Lead Vocals');
  vocalTrack.armed = true;
  vocalTrack.autoPitch.enabled = true;
  vocalTrack.vocalFx = 'warm-radio';

  const drumTrack = createTrack('drums', 1, 'Beat Maker');
  drumTrack.armed = false;

  const synthTrack = createTrack('synth', 2, 'Keys & Chords');
  synthTrack.armed = false;

  return {
    id: makeId('proj'),
    name,
    updatedAt: Date.now(),
    bpm: 108,
    musicalKey: 'A',
    musicalScale: 'Minor',
    loopEnabled: false,
    loopStartBar: 1,
    loopEndBar: 5,
    metronomeEnabled: false,
    micLatencyMs: 0,
    tracks: [vocalTrack, drumTrack, synthTrack],
    mastering: createDefaultMastering(),
    stemData: {
      trackName: 'No Track Loaded',
      detectedBpm: 108,
      detectedKey: 'A',
      detectedScale: 'Minor',
      chords: [],
      lyrics: '',
    },
  };
}

function collectReferencedBlobIds(proj: StudioProject): Set<string> {
  const ids = new Set<string>();
  for (const tr of proj.tracks) {
    for (const clip of tr.clips) {
      if (!clip.audioBlobId) continue;
      ids.add(clip.audioBlobId);
      const m = clip.audioBlobId.match(/^stem_(.+)_(vocals|bass|drums|melody|percussion|backing)$/);
      if (m) ids.add(m[1]);
    }
  }
  if (proj.stemData?.audioBlobId) ids.add(proj.stemData.audioBlobId);
  if (proj.djDecks?.deckA?.blobId) ids.add(proj.djDecks.deckA.blobId);
  if (proj.djDecks?.deckB?.blobId) ids.add(proj.djDecks.deckB.blobId);
  return ids;
}

function mergeProjects(local: StudioProject[], cloud: StudioProject[]): StudioProject[] {
  const byId = new Map<string, StudioProject>();
  for (const p of local) {
    byId.set(p.id, p);
  }
  for (const cp of cloud) {
    const existing = byId.get(cp.id);
    if (!existing || (cp.updatedAt || 0) >= (existing.updatedAt || 0)) {
      byId.set(cp.id, cp);
    }
  }
  return Array.from(byId.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export default function App() {
  const { user, authReady, profileReady } = useAuth();
  const [activeMode, setActiveMode] = useState<StudioMode>('projects');
  const [vaultProjects, setVaultProjects] = useState<StudioProject[]>(() => loadVaultProjects());
  const [sharedTracks, setSharedTracks] = useState<SharedTrackEntry[]>([]);
  const [activeProject, setActiveProject] = useState<StudioProject>(
    () => loadActiveSessionSnapshot() || createStarterProject()
  );
  const [isAudioHydrating, setIsAudioHydrating] = useState<boolean>(true);
  const [isSyncingCloud, setIsSyncingCloud] = useState<boolean>(false);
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

  // Verify Firestore connection once on mount
  useEffect(() => {
    void testConnection();
  }, []);

  // Load & merge user's Google Cloud projects when signed in & user profile doc exists
  useEffect(() => {
    if (!authReady || !user || !profileReady || user.emailVerified === false) return;
    let cancelled = false;
    const syncOnSignIn = async () => {
      setIsSyncingCloud(true);
      try {
        const cloudList = await listCloudProjects(user.uid);
        if (cancelled) return;
        const localList = loadVaultProjects();
        const merged = mergeProjects(localList, cloudList);
        setVaultProjects(merged);
        // Backfill local-only projects up to cloud cleanly
        const cloudIds = new Set(cloudList.map((c) => c.id));
        for (const lp of localList.slice(0, 8)) {
          if (!cloudIds.has(lp.id)) {
            try {
              await saveCloudProject(user.uid, lp);
            } catch {
              // ignore individual backfill error
            }
          }
        }
      } catch {
        // Offline or unreachable — keep local vault working cleanly
      } finally {
        if (!cancelled) setIsSyncingCloud(false);
      }
    };
    void syncOnSignIn();
    return () => {
      cancelled = true;
    };
  }, [authReady, profileReady, user]);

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
      let srcBuf = audioBufferMap.current.get(info.sourceId);
      if (!srcBuf) {
        const rec = await loadSingleAudioTrackFromDB(info.sourceId);
        if (rec) {
          try {
            const ctx = audioHub.getContext();
            srcBuf = await ctx.decodeAudioData(await rec.fileBlob.arrayBuffer());
            audioBufferMap.current.set(info.sourceId, srcBuf);
          } catch {
            // ignore corrupted source
          }
        }
      }
      if (!srcBuf) continue;
      try {
        const stemBuf = await renderSingleStemBuffer(srcBuf, info.stemId);
        audioBufferMap.current.set(clipBlobId, stemBuf);
      } catch {
        // ignore individual stem reconstruction error
      }
      await new Promise((r) => window.setTimeout(r, 8));
    }
  }, []);

  // Hydrate ONLY referenced blobs on startup so the app opens fast and stays lightweight
  useEffect(() => {
    let cancelled = false;

    const hydratePersistedAudio = async () => {
      setIsAudioHydrating(true);
      try {
        const records = await loadAllAudioTracksFromDB();
        if (cancelled) return;

        // Immediately surface imported songs in SharedTrackLibraryBar (without decoding every file upfront)
        const libraryEntries = records
          .map((r) => r.entry)
          .filter((e) => !e.id.startsWith('aud_'));
        setSharedTracks(libraryEntries);

        const neededIds = collectReferencedBlobIds(activeProjectRef.current);
        const ctx = audioHub.getContext();
        for (const rec of records) {
          if (cancelled) return;
          if (!neededIds.has(rec.id)) continue;
          if (!audioBufferMap.current.has(rec.id)) {
            try {
              const ab = await rec.fileBlob.arrayBuffer();
              const decoded = await ctx.decodeAudioData(ab);
              audioBufferMap.current.set(rec.id, decoded);
            } catch {
              // ignore corrupted individual blob
            }
            await new Promise((r) => window.setTimeout(r, 8));
          }
        }

        if (!cancelled) {
          await hydrateVirtualStemClips(activeProjectRef.current);
          setActiveProject((prev) => ({
            ...prev,
            tracks: prev.tracks.map((tr) => ({
              ...tr,
              clips: tr.clips.map((c) => {
                if (c.peaks.length === 0 && c.audioBlobId) {
                  const buf = audioBufferMap.current.get(c.audioBlobId);
                  if (buf) {
                    return { ...c, peaks: computeWaveformPeaks(buf, 120) };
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

  // Fast In-Memory Project State Update (keeps activeProjectRef immediately fresh for instant saves)
  const handleUpdateProject = useCallback((updater: (prev: StudioProject) => StudioProject) => {
    setActiveProject((prev) => {
      const next = { ...updater(prev), updatedAt: Date.now() };
      activeProjectRef.current = next;
      return next;
    });
  }, []);

  const handleChangeMode = useCallback((mode: StudioMode) => {
    setActiveMode(mode);
  }, []);

  const persistProjectToVault = useCallback(
    async (projectName?: string, saveAsNewCopy = false) => {
      const latestProj = activeProjectRef.current;
      const { saved, projects, ok, trimmedOld } = saveProjectToVault(
        latestProj,
        projectName ?? latestProj.name,
        { saveAsNewCopy }
      );
      setVaultProjects(projects);
      const nextActive = {
        ...latestProj,
        id: saved.id,
        name: saved.name,
        updatedAt: saved.updatedAt,
      };
      activeProjectRef.current = nextActive;
      setActiveProject(nextActive);
      saveActiveSessionSnapshot(nextActive);

      let syncedCloud = false;
      if (user && profileReady && user.emailVerified !== false) {
        setIsSyncingCloud(true);
        try {
          await saveCloudProject(user.uid, nextActive);
          syncedCloud = true;
        } catch {
          // Keep local vault success even if offline
        } finally {
          setIsSyncingCloud(false);
        }
      }

      if (ok || syncedCloud) {
        triggerJustSavedBadge();
        showVaultToast(
          syncedCloud
            ? `✓ Saved "${saved.name}" to Google Cloud & Projects.`
            : trimmedOld
            ? `✓ Saved "${saved.name}" (trimmed older storage items for space).`
            : `✓ Saved "${saved.name}" to My Projects.`
        );
        void sendStudioNotification(
          'Project Saved',
          `Project Saved: ${saved.name} is safely stored.`,
          `project-saved-${saved.id}`
        );
      } else {
        showVaultToast('Could not write to storage — remove older projects to free space.');
      }
    },
    [profileReady, showVaultToast, triggerJustSavedBadge, user]
  );

  const handleQuickSaveProject = useCallback(() => {
    void persistProjectToVault(activeProjectRef.current.name, false);
  }, [persistProjectToVault]);

  const handleConfirmSaveProject = useCallback(
    (projectName: string, saveAsNewCopy: boolean) => {
      void persistProjectToVault(projectName, saveAsNewCopy);
      setSaveModalOpen(false);
    },
    [persistProjectToVault]
  );

  const handleNewProject = useCallback(() => {
    globalAudio.stopAll();
    audioHub.stopActivePlayback();
    const num = vaultProjects.length + 1;
    const fresh = createBlankUserProject(`New Track ${String(num).padStart(2, '0')}`);
    activeProjectRef.current = fresh;
    setActiveProject(fresh);
    saveActiveSessionSnapshot(fresh);
    setActiveMode('studio');
    showVaultToast(`Started "${fresh.name}" — record vocals, build beats, or import audio.`);
  }, [showVaultToast, vaultProjects.length]);

  const ensureProjectAudioHydrated = useCallback(async (proj: StudioProject) => {
    const neededIds = collectReferencedBlobIds(proj);
    const ctx = audioHub.getContext();
    for (const id of neededIds) {
      if (audioBufferMap.current.has(id)) continue;
      const rec = await loadSingleAudioTrackFromDB(id);
      if (!rec) continue;
      try {
        const decoded = await ctx.decodeAudioData(await rec.fileBlob.arrayBuffer());
        audioBufferMap.current.set(id, decoded);
      } catch {
        // ignore corrupted individual blob
      }
    }
    await hydrateVirtualStemClips(proj);
  }, [hydrateVirtualStemClips]);

  const handleLoadVaultProject = useCallback(
    async (proj: StudioProject) => {
      globalAudio.stopAll();
      audioHub.stopActivePlayback();
      const restored = JSON.parse(JSON.stringify(proj)) as StudioProject;
      await ensureProjectAudioHydrated(restored);
      restored.tracks = restored.tracks.map((tr) => ({
        ...tr,
        clips: tr.clips.map((clip) => {
          if (clip.peaks.length === 0 && clip.audioBlobId) {
            const buf = audioBufferMap.current.get(clip.audioBlobId);
            if (buf) {
              return { ...clip, peaks: computeWaveformPeaks(buf, 120) };
            }
          }
          return clip;
        }),
      }));
      activeProjectRef.current = restored;
      setActiveProject(restored);
      saveActiveSessionSnapshot(restored);
      setAudioHydrationTick((n) => n + 1);
      setActiveMode('studio');
      showVaultToast(`Opened "${restored.name}" in Studio.`);
    },
    [ensureProjectAudioHydrated, showVaultToast]
  );

  const handleImportProjectJson = useCallback(
    (imported: StudioProject) => {
      const nextProj: StudioProject = {
        ...imported,
        id: imported.id || makeId('proj'),
        updatedAt: Date.now(),
      };
      const { saved, projects } = saveProjectToVault(nextProj, nextProj.name, { saveAsNewCopy: false });
      setVaultProjects(projects);
      if (user && profileReady && user.emailVerified !== false) {
        void saveCloudProject(user.uid, nextProj).catch(() => {});
      }
      void handleLoadVaultProject({ ...nextProj, id: saved.id, name: saved.name });
    },
    [handleLoadVaultProject, profileReady, user]
  );

  const handleRenameVaultProject = useCallback(
    (id: string, newName: string) => {
      const trimmed = newName.trim();
      if (!trimmed) return;
      const next = renameVaultProject(id, trimmed);
      setVaultProjects(next);
      setActiveProject((prev) => {
        const updated =
          prev.id === id ? { ...prev, name: trimmed, updatedAt: Date.now() } : prev;
        activeProjectRef.current = updated;
        return updated;
      });
      if (user && profileReady && user.emailVerified !== false) {
        void renameCloudProject(user.uid, id, trimmed).catch(() => {});
      }
      showVaultToast(`Renamed project to "${trimmed}".`);
    },
    [profileReady, showVaultToast, user]
  );

  const handleDeleteVaultProject = useCallback(
    (id: string) => {
      const next = deleteVaultProject(id);
      setVaultProjects(next);
      if (user && profileReady && user.emailVerified !== false) {
        void deleteCloudProject(user.uid, id).catch(() => {});
      }
      showVaultToast('Project deleted.');
    },
    [profileReady, showVaultToast, user]
  );

  const handleExportVaultProjectWav = useCallback(
    async (proj: StudioProject) => {
      await ensureProjectAudioHydrated(proj);
      const rendered = await renderProjectMixdown(proj, audioBufferMap.current);
      const wavBlob = encodeAudioBufferToWav(rendered);
      const safeName = (proj.name || 'infinitystudio-mix').replace(/[^a-z0-9-_]+/gi, '_');
      triggerBlobDownload(wavBlob, `${safeName}_mastered.wav`);
      void sendStudioNotification(
        'Export Complete',
        'Export Complete: Your studio master is ready!',
        'wav-export'
      );
    },
    [ensureProjectAudioHydrated]
  );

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
      const peaks = computeWaveformPeaks(decoded, 120);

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

  // Persist recorded vocal takes (aud_*) in IndexedDB so mic recordings survive closing/reopening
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
          bpm: activeProjectRef.current.bpm,
          musicalKey: activeProjectRef.current.musicalKey,
          musicalScale: activeProjectRef.current.musicalScale,
          peaks: [],
          addedAt: Date.now(),
        };
        await saveAudioTrackToDB(takeEntry, wavBlob);
      } catch {
        // ignore persistence error for mic takes
      }
    },
    []
  );

  const handleAddLibraryTrackToStudio = useCallback(
    async (entry: SharedTrackEntry) => {
      const buffer = await resolveSharedBuffer(entry);
      if (!buffer) return;
      const newTrack = createTrack('audio', activeProjectRef.current.tracks.length, entry.name);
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
          peaks: entry.peaks.length > 0 ? entry.peaks : computeWaveformPeaks(buffer, 120),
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
    [activeMode, handleUpdateProject, resolveSharedBuffer]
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
          const peaks = computeWaveformPeaks(stemBuf, 120);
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
      showVaultToast(`Exploded "${trackName}" into 6 editable Studio tracks!`);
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
            const stemMatch = c.audioBlobId.match(
              /^stem_(.+)_(vocals|bass|drums|melody|percussion|backing)$/
            );
            if (stemMatch && removedIds.has(stemMatch[1])) return false;
            return true;
          }),
        })),
        stemData:
          proj.stemData.audioBlobId && removedIds.has(proj.stemData.audioBlobId)
            ? {
                ...proj.stemData,
                trackName: 'No Track Loaded',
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
      const current = activeProjectRef.current;
      await ensureProjectAudioHydrated(current);
      const rendered = await renderProjectMixdown(current, audioBufferMap.current);
      const wavBlob = encodeAudioBufferToWav(rendered);
      const safeName = (current.name || 'infinitystudio-mix').replace(/[^a-z0-9-_]+/gi, '_');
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
    <div className="min-h-screen w-full max-w-full overflow-x-clip bg-[#040406] text-zinc-100 flex flex-col relative">
      <Header
        activeMode={activeMode}
        projectName={activeProject.name}
        projectBpm={activeProject.bpm}
        projectKeyLabel={`${activeProject.musicalKey} ${activeProject.musicalScale}`}
        vaultCount={vaultProjects.length}
        isExporting={isExportingDrawer}
        justSaved={justSaved}
        notificationsEnabled={notificationsEnabled}
        notificationPermission={notificationPermission}
        notificationFeedback={notificationFeedback}
        onChangeMode={handleChangeMode}
        onNewProject={handleNewProject}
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
            onOpenSaveModal={() => setSaveModalOpen(true)}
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
            justSaved={justSaved}
            onSaveChanges={handleQuickSaveProject}
            onOpenSaveModal={() => setSaveModalOpen(true)}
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
            justSaved={justSaved}
            onSaveChanges={handleQuickSaveProject}
            onOpenSaveModal={() => setSaveModalOpen(true)}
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
            isSyncingCloud={isSyncingCloud}
            onSaveNow={handleQuickSaveProject}
            onOpenSaveModal={() => setSaveModalOpen(true)}
            onNewProject={handleNewProject}
            onOpenStudio={() => setActiveMode('studio')}
            onImportAudioClick={() => quickImportInputRef.current?.click()}
            onImportProjectJson={handleImportProjectJson}
            onLoadProjectInStudio={(proj) => void handleLoadVaultProject(proj)}
            onRenameProject={handleRenameVaultProject}
            onExportProjectWav={handleExportVaultProjectWav}
            onDeleteProject={handleDeleteVaultProject}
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
        isSignedIn={Boolean(user)}
        onClose={() => setSaveModalOpen(false)}
        onConfirmSave={handleConfirmSaveProject}
      />

      {vaultToast && (
        <div
          className={`fixed ${
            showMiniPlayer ? 'bottom-36 md:bottom-20' : 'bottom-20 md:bottom-4'
          } right-4 z-50 rounded-xl bg-[#18181D] border border-[#00E5FF]/45 px-4 py-2.5 text-xs font-semibold text-white shadow-xl transition-all duration-200`}
        >
          {vaultToast}
        </div>
      )}

      {!isOnline && (
        <div
          className={`fixed ${
            showMiniPlayer ? 'bottom-36 md:bottom-20' : 'bottom-20 md:bottom-4'
          } left-4 z-50 rounded-full bg-amber-500 px-3.5 py-1.5 text-xs font-bold text-[#09090B] shadow-lg`}
        >
          Offline Mode — Session audio engine active
        </div>
      )}
    </div>
  );
}
