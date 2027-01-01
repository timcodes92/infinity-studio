import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { audioHub, createDefaultMastering, isLegacyDefaultMastering } from './audio/audioContext';
import { createStarterProject, createTrack, makeId } from './audio/defaultProject';
import { globalAudio, PlaybackOwner } from './audio/globalAudioManager';
import { computeWaveformPeaks } from './audio/musicTheory';
import {
  analyzeChordsAndKey,
  detectBpmFromBuffer,
  renderSingleStemBuffer,
  SixStemId,
} from './audio/stemAnalyzer';
import {
  encodeAudioBufferToWav,
  renderProjectMixdown,
  renderStemMixdown,
  triggerBlobDownload,
} from './audio/wavExporter';
import { GlobalMiniPlayer } from './components/GlobalMiniPlayer';
import { Header } from './components/Header';
import { LiveMixStatusBar } from './components/LiveMixStatusBar';
import { MobileBottomNav } from './components/MobileBottomNav';
import { ProjectsView } from './components/ProjectsView';
import { RecordingsModal } from './components/RecordingsModal';
import { SavedRecordingItem } from './components/SavedRecordingsPanel';
import { SaveProjectModal } from './components/SaveProjectModal';
import { SearchModal, StudioRackTarget } from './components/SearchModal';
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
  deleteAudioBufferFromInfinityDB,
  deleteProjectFromInfinityDB,
  listAllRecordedAudioFromInfinityDB,
  loadAllProjectsFromInfinityDB,
  loadAudioBufferFromInfinityDB,
  loadSingleProjectFromInfinityDB,
  PersistedAudioMetadata,
  pruneUnusedAudioBuffersInInfinityDB,
  purgeLegacyIndexedDB,
  renameProjectInInfinityDB,
  saveAudioBufferToInfinityDB,
  saveProjectToInfinityDB,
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

interface RawAudioEntry {
  arrayBuffer: ArrayBuffer;
  name: string;
  mimeType: string;
}

const EXPLODED_STEM_DEFS: { id: SixStemId; label: string; color: string }[] = [
  { id: 'vocals', label: 'Lead Vocals (Stem)', color: '#F12C4C' },
  { id: 'drums', label: 'Kick & Snare (Stem)', color: '#00E5FF' },
  { id: 'bass', label: 'Sub & Bass (Stem)', color: '#10B981' },
  { id: 'melody', label: 'Guitar / Keys (Stem)', color: '#F59E0B' },
  { id: 'percussion', label: 'Hi-Hats & Perc (Stem)', color: '#EC4899' },
  { id: 'backing', label: 'Strings & Pads (Stem)', color: '#3B82F6' },
];

const DELETED_PROJECTS_KEY = 'infinitystudio_deleted_projects_v1';
const DELETED_AUDIO_KEY = 'infinitystudio_deleted_audio_v1';
const LEGACY_STARTER_CLIP_NAMES = new Set(['Afrobeats Groove (4 Bars)', 'Rhodes Progression']);

function loadIdSet(key: string): Set<string> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

function saveIdSet(key: string, set: Set<string>): void {
  try {
    // Keep most recent 500 tombstones to avoid unbounded localStorage growth
    const arr = Array.from(set);
    const trimmed = arr.length > 500 ? arr.slice(arr.length - 500) : arr;
    localStorage.setItem(key, JSON.stringify(trimmed));
  } catch {
    // ignore storage errors
  }
}

function addDeletedProjectId(id: string): void {
  if (!id) return;
  const s = loadIdSet(DELETED_PROJECTS_KEY);
  s.add(id);
  saveIdSet(DELETED_PROJECTS_KEY, s);
}

function addDeletedAudioId(id: string): void {
  if (!id) return;
  const s = loadIdSet(DELETED_AUDIO_KEY);
  s.add(id);
  saveIdSet(DELETED_AUDIO_KEY, s);
}

function stripBuiltInStarterDemoClips(proj: StudioProject): { project: StudioProject; changed: boolean } {
  let changed = false;
  const hasRealAudio =
    Boolean(proj.stemData?.audioBlobId) ||
    (proj.tracks || []).some((tr) =>
      (tr.type === 'audio' || tr.type === 'mic') && tr.clips.some((c) => Boolean(c.audioBlobId))
    );
  const nextTracks = (proj.tracks || []).map((tr) => {
    if (tr.type !== 'drums' && tr.type !== 'synth') return tr;
    const hasLegacyClip = tr.clips.some((c) => LEGACY_STARTER_CLIP_NAMES.has(c.name));
    if (!hasLegacyClip) return tr;
    // Strip built-in starter Afrobeats/Rhodes clips whenever a real song is present OR
    // when the drum/synth track is still untouched with the exact starter clip name.
    const nextClips = tr.clips.filter((c) => !LEGACY_STARTER_CLIP_NAMES.has(c.name));
    if (hasRealAudio || nextClips.length !== tr.clips.length) {
      changed = true;
      return { ...tr, clips: nextClips };
    }
    return tr;
  });
  return changed ? { project: { ...proj, tracks: nextTracks }, changed: true } : { project: proj, changed: false };
}

function createBlankUserProject(name: string): StudioProject {
  const vocalTrack = createTrack('mic', 0, 'Lead Vocals');
  vocalTrack.armed = true;
  vocalTrack.autoPitch.enabled = false;
  vocalTrack.vocalFx = 'studio-clean';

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
  return ids;
}

function projectRichnessScore(proj: StudioProject): number {
  const realClips = (proj.tracks || []).reduce(
    (sum, tr) => sum + (tr.clips || []).filter((c) => Boolean(c.audioBlobId)).length,
    0
  );
  const allClips = (proj.tracks || []).reduce((sum, tr) => sum + (tr.clips || []).length, 0);
  const hasRealStem = proj.stemData?.audioBlobId ? 10 : 0;
  return hasRealStem + realClips * 5 + allClips;
}

function mergeLocalProjects(...lists: StudioProject[][]): StudioProject[] {
  const byId = new Map<string, StudioProject>();
  for (const list of lists) {
    for (const proj of list) {
      if (!proj || typeof proj.id !== 'string') continue;
      const existing = byId.get(proj.id);
      const normalized = isLegacyDefaultMastering(proj.mastering)
        ? { ...proj, mastering: createDefaultMastering() }
        : proj;
      if (!existing) {
        byId.set(proj.id, normalized);
        continue;
      }
      const existingTime = existing.updatedAt || 0;
      const nextTime = normalized.updatedAt || 0;
      if (nextTime > existingTime) {
        byId.set(proj.id, normalized);
      } else if (nextTime === existingTime) {
        const existingScore = projectRichnessScore(existing);
        const nextScore = projectRichnessScore(normalized);
        if (nextScore >= existingScore) {
          byId.set(proj.id, normalized);
        }
      }
    }
  }
  return Array.from(byId.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

function mergeProjects(...lists: StudioProject[][]): StudioProject[] {
  const byId = new Map<string, StudioProject>();
  for (const list of lists) {
    for (const proj of list) {
      if (!proj || typeof proj.id !== 'string') continue;
      const existing = byId.get(proj.id);
      const normalized = isLegacyDefaultMastering(proj.mastering)
        ? { ...proj, mastering: createDefaultMastering() }
        : proj;
      if (!existing) {
        byId.set(proj.id, normalized);
        continue;
      }
      const existingTime = existing.updatedAt || 0;
      const nextTime = normalized.updatedAt || 0;
      // Never let a slightly newer server-clock timestamp wipe out a richer local project
      if (nextTime > existingTime + 60_000) {
        byId.set(proj.id, normalized);
      } else if (existingTime > nextTime + 60_000) {
        // Keep existing (significantly newer)
      } else {
        const existingScore = projectRichnessScore(existing);
        const nextScore = projectRichnessScore(normalized);
        if (nextScore > existingScore) {
          byId.set(proj.id, normalized);
        } else if (nextScore === existingScore && nextTime >= existingTime) {
          byId.set(proj.id, normalized);
        }
      }
    }
  }
  return Array.from(byId.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

function getProjectFingerprint(proj: StudioProject): string {
  try {
    return JSON.stringify({
      name: proj.name,
      bpm: proj.bpm,
      musicalKey: proj.musicalKey,
      musicalScale: proj.musicalScale,
      loopEnabled: proj.loopEnabled,
      loopStartBar: proj.loopStartBar,
      loopEndBar: proj.loopEndBar,
      metronomeEnabled: proj.metronomeEnabled,
      micLatencyMs: proj.micLatencyMs,
      tracks: proj.tracks,
      mastering: proj.mastering,
      stemData: proj.stemData,
    });
  } catch {
    return String(proj.updatedAt || '');
  }
}

export default function App() {
  const { user, authReady, profileReady } = useAuth();
  const [activeMode, setActiveMode] = useState<StudioMode>('projects');
  const [vaultProjects, setVaultProjects] = useState<StudioProject[]>(() => {
    const deletedIds = loadIdSet(DELETED_PROJECTS_KEY);
    return loadVaultProjects()
      .filter((p) => !deletedIds.has(p.id))
      .map((p) => stripBuiltInStarterDemoClips(p).project);
  });
  // Session-only Audio Crate (never auto-reloaded from storage on fresh app launch)
  const [sharedTracks, setSharedTracks] = useState<SharedTrackEntry[]>([]);
  const [activeProject, setActiveProject] = useState<StudioProject>(() => {
    const deletedIds = loadIdSet(DELETED_PROJECTS_KEY);
    const snap = loadActiveSessionSnapshot();
    if (!snap || deletedIds.has(snap.id)) return createStarterProject();
    const withMaster = isLegacyDefaultMastering(snap.mastering)
      ? { ...snap, mastering: createDefaultMastering() }
      : snap;
    return stripBuiltInStarterDemoClips(withMaster).project;
  });
  const [savedFingerprint, setSavedFingerprint] = useState<string>(() => {
    const match = vaultProjects.find((p) => p.id === activeProject.id);
    return match ? getProjectFingerprint(match) : '';
  });
  const [isAudioHydrating, setIsAudioHydrating] = useState<boolean>(true);
  const [isSyncingCloud, setIsSyncingCloud] = useState<boolean>(false);
  const [audioHydrationTick, setAudioHydrationTick] = useState<number>(0);
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [saveModalMode, setSaveModalMode] = useState<'save' | 'save-as'>('save-as');
  const [studioSectionLabel, setStudioSectionLabel] = useState<string>('Studio · Beats');
  const [searchOpen, setSearchOpen] = useState(false);
  const [studioFocusRequest, setStudioFocusRequest] = useState<{
    nonce: number;
    rackTab: StudioRackTarget;
    trackId?: string;
  } | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const [isAutoSaving, setIsAutoSaving] = useState(false);
  const [isAppHidden, setIsAppHidden] = useState(
    () => typeof document !== 'undefined' && document.hidden
  );
  const justSavedTimerRef = useRef<number | null>(null);
  const autoSaveTimerRef = useRef<number | null>(null);
  const [vaultToast, setVaultToast] = useState<string | null>(null);
  const [recordingsModalOpen, setRecordingsModalOpen] = useState(false);
  const [persistedRecordings, setPersistedRecordings] = useState<PersistedAudioMetadata[]>([]);
  const [playingRecordingId, setPlayingRecordingId] = useState<string | null>(null);
  const recordingPreviewSrcRef = useRef<AudioBufferSourceNode | null>(null);

  const audioBufferMap = useRef<Map<string, AudioBuffer>>(new Map());
  const rawAudioBufferMap = useRef<Map<string, RawAudioEntry>>(new Map());
  const pendingAudioWritesRef = useRef<Map<string, Promise<boolean>>>(new Map());
  const pendingFinalizeRef = useRef<Promise<unknown> | null>(null);
  const stemBeforeSaveFlushRef = useRef<(() => void) | null>(null);
  const registerPendingFinalize = useCallback((promise: Promise<unknown>) => {
    const tracked = promise.finally(() => {
      if (pendingFinalizeRef.current === tracked) {
        pendingFinalizeRef.current = null;
      }
    });
    pendingFinalizeRef.current = tracked;
  }, []);
  const sharedTracksRef = useRef<SharedTrackEntry[]>(sharedTracks);
  sharedTracksRef.current = sharedTracks;
  const quickImportInputRef = useRef<HTMLInputElement | null>(null);
  const activeProjectRef = useRef<StudioProject>(activeProject);
  activeProjectRef.current = activeProject;
  const vaultProjectsRef = useRef<StudioProject[]>(vaultProjects);
  vaultProjectsRef.current = vaultProjects;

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

  // Keyboard shortcut (Cmd/Ctrl + K) to open Global Search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Load & merge user's Google Cloud projects when signed in & user profile doc exists
  useEffect(() => {
    if (!authReady || !user || !profileReady || user.emailVerified === false) return;
    let cancelled = false;
    const syncOnSignIn = async () => {
      setIsSyncingCloud(true);
      try {
        const [cloudList, dbList] = await Promise.all([
          listCloudProjects(user.uid),
          loadAllProjectsFromInfinityDB(),
        ]);
        if (cancelled) return;
        const deletedProjIds = loadIdSet(DELETED_PROJECTS_KEY);
        const deletedAudioIds = loadIdSet(DELETED_AUDIO_KEY);
        const stripDeletedClips = (p: StudioProject): StudioProject => {
          const cleaned = stripBuiltInStarterDemoClips(p).project;
          if (deletedAudioIds.size === 0) return cleaned;
          return {
            ...cleaned,
            tracks: cleaned.tracks.map((tr) => ({
              ...tr,
              clips: tr.clips.filter((c) => !c.audioBlobId || !deletedAudioIds.has(c.audioBlobId)),
            })),
          };
        };

        // Permanently retry cloud deletion for any project tombstoned locally that still lingered in Firestore
        const zombieCloudIds = cloudList
          .filter((c) => deletedProjIds.has(c.id))
          .map((c) => c.id);
        for (const zid of zombieCloudIds) {
          void deleteCloudProject(user.uid, zid).catch(() => {});
        }

        const safeCloudList = cloudList
          .filter((c) => !deletedProjIds.has(c.id))
          .map(stripDeletedClips);
        const localList = loadVaultProjects()
          .filter((p) => !deletedProjIds.has(p.id))
          .map(stripDeletedClips);
        const safeDbList = dbList
          .filter((p) => !deletedProjIds.has(p.id))
          .map(stripDeletedClips);

        // Put safeCloudList FIRST so local/IndexedDB rich projects always win ties & minor clock drift
        const merged = mergeProjects(safeCloudList, localList, safeDbList).filter(
          (p) => !deletedProjIds.has(p.id)
        );
        setVaultProjects(merged);

        // Never auto-backfill tombstoned projects back into Firestore
        const cloudIds = new Set(safeCloudList.map((c) => c.id));
        for (const lp of mergeProjects(localList, safeDbList).slice(0, 8)) {
          if (!deletedProjIds.has(lp.id) && !cloudIds.has(lp.id)) {
            try {
              await saveCloudProject(user.uid, lp);
            } catch {
              // ignore individual backfill error
            }
          }
        }
      } catch {
        // Offline or unreachable — keep local storage working cleanly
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

  // Smart Auto-Save into Projects Vault & IndexedDB whenever a real song/recording/saved project changes
  useEffect(() => {
    if (isAudioHydrating) return;
    const deletedProjIds = loadIdSet(DELETED_PROJECTS_KEY);
    if (deletedProjIds.has(activeProject.id)) return;

    const alreadyInVault = vaultProjectsRef.current.some((p) => p.id === activeProject.id);
    const hasRealAudio =
      Boolean(activeProject.stemData?.audioBlobId) ||
      activeProject.tracks.some((tr) => tr.clips.some((c) => Boolean(c.audioBlobId)));
    if (!alreadyInVault && !hasRealAudio) return;

    const currentFp = getProjectFingerprint(activeProject);
    if (alreadyInVault && currentFp === savedFingerprint) return;

    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
    }

    autoSaveTimerRef.current = window.setTimeout(() => {
      autoSaveTimerRef.current = null;
      void (async () => {
        if (pendingFinalizeRef.current) {
          try {
            await pendingFinalizeRef.current;
          } catch {
            // ignore
          }
        }
        const latest = activeProjectRef.current;
        if (!latest || loadIdSet(DELETED_PROJECTS_KEY).has(latest.id)) return;

        setIsAutoSaving(true);
        try {
          const snapshot = JSON.parse(JSON.stringify(latest)) as StudioProject;
          snapshot.updatedAt = Date.now();
          const savedDb = await saveProjectToInfinityDB(snapshot);
          const { projects: localVaultList } = saveProjectToVault(
            snapshot,
            snapshot.name?.trim() || 'Untitled Studio Session',
            { saveAsNewCopy: false }
          );
          if (savedDb || localVaultList.length > 0) {
            const others = mergeLocalProjects(
              localVaultList.filter((p) => p.id !== snapshot.id),
              vaultProjectsRef.current.filter((p) => p.id !== snapshot.id)
            );
            const nextList = [snapshot, ...others];
            vaultProjectsRef.current = nextList;
            setVaultProjects(nextList);
            if (activeProjectRef.current.id === latest.id) {
              setSavedFingerprint(getProjectFingerprint(activeProjectRef.current));
            }
          }
        } catch {
          // ignore transient auto-save write errors
        } finally {
          setIsAutoSaving(false);
        }
      })();
    }, 900);

    return () => {
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [activeProject, isAudioHydrating, savedFingerprint]);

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

    const ctx = audioHub.getContext();
    for (const [clipBlobId, info] of needed.entries()) {
      let srcBuf = audioBufferMap.current.get(info.sourceId);
      if (!srcBuf) {
        const raw = rawAudioBufferMap.current.get(info.sourceId);
        if (raw) {
          try {
            srcBuf = await ctx.decodeAudioData(raw.arrayBuffer.slice(0));
            audioBufferMap.current.set(info.sourceId, srcBuf);
          } catch {
            // ignore decode failure
          }
        }
      }
      if (!srcBuf) {
        const rec = await loadAudioBufferFromInfinityDB(info.sourceId);
        if (rec) {
          try {
            rawAudioBufferMap.current.set(info.sourceId, {
              arrayBuffer: rec.arrayBuffer.slice(0),
              name: rec.name,
              mimeType: rec.mimeType,
            });
            srcBuf = await ctx.decodeAudioData(rec.arrayBuffer.slice(0));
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

  const ensureProjectAudioHydrated = useCallback(
    async (proj: StudioProject) => {
      const neededIds = collectReferencedBlobIds(proj);
      const ctx = audioHub.getContext();
      for (const id of neededIds) {
        if (audioBufferMap.current.has(id)) continue;

        const raw = rawAudioBufferMap.current.get(id);
        if (raw) {
          try {
            const decoded = await ctx.decodeAudioData(raw.arrayBuffer.slice(0));
            audioBufferMap.current.set(id, decoded);
            continue;
          } catch {
            // fall through to IndexedDB
          }
        }

        const rec = await loadAudioBufferFromInfinityDB(id);
        if (!rec) continue;
        try {
          rawAudioBufferMap.current.set(id, {
            arrayBuffer: rec.arrayBuffer.slice(0),
            name: rec.name,
            mimeType: rec.mimeType,
          });
          const decoded = await ctx.decodeAudioData(rec.arrayBuffer.slice(0));
          audioBufferMap.current.set(id, decoded);
        } catch {
          // ignore corrupted individual buffer
        }
      }
      await hydrateVirtualStemClips(proj);
    },
    [hydrateVirtualStemClips]
  );

  // Persist every referenced audio ArrayBuffer for a project into InfinityProjectsDB
  const persistReferencedAudioForProject = useCallback(
    async (proj: StudioProject): Promise<{ allOk: boolean; missingIds: string[] }> => {
      const neededIds = collectReferencedBlobIds(proj);
      if (neededIds.size === 0) return { allOk: true, missingIds: [] };

      let allOk = true;
      const missingIds: string[] = [];

      for (const id of neededIds) {
        // Wait for any in-flight background write for this buffer to finish cleanly
        const pending = pendingAudioWritesRef.current.get(id);
        if (pending) {
          try {
            await pending;
          } catch {
            // proceed to retry/verify below
          }
        }

        // Virtual stem buffers (stem_<sourceId>_<stemId>) reconstruct deterministically from source audio
        const stemMatch = id.match(/^stem_(.+)_(vocals|bass|drums|melody|percussion|backing)$/);
        if (stemMatch) {
          const sourceId = stemMatch[1];
          const srcPending = pendingAudioWritesRef.current.get(sourceId);
          if (srcPending) {
            try {
              await srcPending;
            } catch {
              // ignore
            }
          }
          const hasSource =
            rawAudioBufferMap.current.has(sourceId) ||
            Boolean(await loadAudioBufferFromInfinityDB(sourceId));
          if (hasSource) {
            continue;
          }
        }

        const raw = rawAudioBufferMap.current.get(id);
        if (raw && raw.arrayBuffer.byteLength > 0) {
          const saved = await saveAudioBufferToInfinityDB({
            id,
            arrayBuffer: raw.arrayBuffer.slice(0),
            name: raw.name,
            mimeType: raw.mimeType,
            updatedAt: Date.now(),
          });
          if (!saved) {
            allOk = false;
            missingIds.push(id);
          }
          continue;
        }

        const existingInDb = await loadAudioBufferFromInfinityDB(id);
        if (existingInDb) {
          rawAudioBufferMap.current.set(id, {
            arrayBuffer: existingInDb.arrayBuffer.slice(0),
            name: existingInDb.name,
            mimeType: existingInDb.mimeType,
          });
          continue;
        }

        const decoded = audioBufferMap.current.get(id);
        if (decoded) {
          try {
            const wavBlob = encodeAudioBufferToWav(decoded);
            const ab = await wavBlob.arrayBuffer();
            rawAudioBufferMap.current.set(id, {
              arrayBuffer: ab.slice(0),
              name: `${id}.wav`,
              mimeType: 'audio/wav',
            });
            const saved = await saveAudioBufferToInfinityDB({
              id,
              arrayBuffer: ab.slice(0),
              name: `${id}.wav`,
              mimeType: 'audio/wav',
              updatedAt: Date.now(),
            });
            if (!saved) {
              allOk = false;
              missingIds.push(id);
            }
          } catch {
            allOk = false;
            missingIds.push(id);
          }
        } else {
          allOk = false;
          missingIds.push(id);
        }
      }
      return { allOk, missingIds };
    },
    []
  );

  const resolveLatestProjectVersion = useCallback(async (proj: StudioProject): Promise<StudioProject> => {
    const candidates: StudioProject[] = [proj];
    if (activeProjectRef.current.id === proj.id) {
      candidates.push(activeProjectRef.current);
    }
    const fromVault = vaultProjectsRef.current.find((p) => p.id === proj.id);
    if (fromVault) {
      candidates.push(fromVault);
    }
    const fullFromDb = await loadSingleProjectFromInfinityDB(proj.id);
    if (fullFromDb) {
      candidates.push(fullFromDb);
    }

    let best = candidates[0];
    for (const cand of candidates) {
      const candTime = cand.updatedAt || 0;
      const bestTime = best.updatedAt || 0;
      if (candTime > bestTime) {
        best = cand;
      } else if (candTime === bestTime) {
        const candScore = projectRichnessScore(cand);
        const bestScore = projectRichnessScore(best);
        if (
          candScore > bestScore ||
          (candScore === bestScore && (cand === activeProjectRef.current || cand === fullFromDb))
        ) {
          best = cand;
        }
      }
    }
    return best;
  }, []);

  // Load saved projects list from InfinityProjectsDB and hydrate ONLY the active session's audio
  useEffect(() => {
    let cancelled = false;

    const hydrateOnMount = async () => {
      setIsAudioHydrating(true);
      try {
        const dbProjects = await loadAllProjectsFromInfinityDB();
        if (cancelled) return;

        const storedRecs = await listAllRecordedAudioFromInfinityDB();
        if (cancelled) return;

        const deletedProjIds = loadIdSet(DELETED_PROJECTS_KEY);
        const deletedAudioIds = loadIdSet(DELETED_AUDIO_KEY);

        // Purge any tombstoned projects/audio still sitting in IndexedDB
        for (const dp of dbProjects) {
          if (deletedProjIds.has(dp.id)) {
            void deleteProjectFromInfinityDB(dp.id);
          }
        }
        for (const rec of storedRecs) {
          if (deletedAudioIds.has(rec.id)) {
            void deleteAudioBufferFromInfinityDB(rec.id);
          }
        }

        const cleanRecs = storedRecs.filter((r) => !deletedAudioIds.has(r.id));
        if (!cancelled) {
          setPersistedRecordings(cleanRecs);
        }

        const cleanProject = (p: StudioProject): StudioProject => {
          const stripped = stripBuiltInStarterDemoClips(p).project;
          if (deletedAudioIds.size === 0) return stripped;
          return {
            ...stripped,
            tracks: stripped.tracks.map((tr) => ({
              ...tr,
              clips: tr.clips.filter((c) => !c.audioBlobId || !deletedAudioIds.has(c.audioBlobId)),
            })),
          };
        };

        const localProjects = loadVaultProjects()
          .filter((p) => !deletedProjIds.has(p.id))
          .map(cleanProject);
        const safeDbProjects = dbProjects
          .filter((p) => !deletedProjIds.has(p.id))
          .map(cleanProject);
        const merged = mergeLocalProjects(localProjects, safeDbProjects).filter(
          (p) => !deletedProjIds.has(p.id)
        );
        setVaultProjects(merged);

        const preHydrateFp = getProjectFingerprint(activeProjectRef.current);
        const matchingVault = merged.find((p) => p.id === activeProjectRef.current.id);
        const wasCleanWithVault =
          Boolean(matchingVault) && getProjectFingerprint(matchingVault!) === preHydrateFp;

        await ensureProjectAudioHydrated(activeProjectRef.current);
        if (cancelled) return;

        let hydratedNext: StudioProject | null = null;
        setActiveProject((prev) => {
          const next = {
            ...prev,
            tracks: prev.tracks.map((tr) => ({
              ...tr,
              clips: tr.clips.map((c) => {
                if (c.peaks.length === 0 && c.audioBlobId) {
                  const buf = audioBufferMap.current.get(c.audioBlobId);
                  if (buf) {
                    return { ...c, peaks: computeWaveformPeaks(buf, 480) };
                  }
                }
                return c;
              }),
            })),
          };
          hydratedNext = next;
          return next;
        });
        if (wasCleanWithVault && hydratedNext) {
          setSavedFingerprint(getProjectFingerprint(hydratedNext));
        } else if (matchingVault) {
          setSavedFingerprint((curr) => curr || getProjectFingerprint(matchingVault));
        }
        setAudioHydrationTick((n) => n + 1);
      } finally {
        if (!cancelled) {
          setIsAudioHydrating(false);
        }
      }
    };

    void hydrateOnMount();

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

  // Sync active project's Mastering / Bass Boost / Limiter settings to the live Master Bus
  useEffect(() => {
    audioHub.updateMastering(activeProject.mastering);
  }, [activeProject.mastering]);

  // Fast In-Memory Project State Update (updates activeProjectRef synchronously so instant Save/Export never reads stale state)
  const handleUpdateProject = useCallback((updater: (prev: StudioProject) => StudioProject) => {
    const next = { ...updater(activeProjectRef.current), updatedAt: Date.now() };
    activeProjectRef.current = next;
    setActiveProject(next);
  }, []);

  const handleChangeMode = useCallback((mode: StudioMode) => {
    if (activeMode === 'stems' && mode !== 'stems') {
      try {
        stemBeforeSaveFlushRef.current?.();
      } catch {
        // ignore flush errors
      }
    }
    setActiveMode(mode);
  }, [activeMode]);

  const handleOpenStudioFocus = useCallback((rackTab: StudioRackTarget, trackId?: string) => {
    setActiveMode('studio');
    setStudioFocusRequest({ nonce: Date.now(), rackTab, trackId });
  }, []);

  // Save & Save As: flush pending recording/Stems state, persist full audio ArrayBuffers + project to InfinityProjectsDB + Vault + optional Cloud
  const persistProjectToVault = useCallback(
    async (projectName?: string, saveAsNewCopy = false) => {
      // Wait for any in-flight recording finalization so the take just stopped is always saved
      if (pendingFinalizeRef.current) {
        try {
          await pendingFinalizeRef.current;
        } catch {
          // ignore
        }
      }
      // Flush any debounced Stems fader/pitch/speed edits synchronously before reading ref
      try {
        stemBeforeSaveFlushRef.current?.();
      } catch {
        // ignore flush errors
      }

      const latestProj = activeProjectRef.current;
      const trimmedName = projectName?.trim() || latestProj.name.trim() || 'Untitled Studio Session';
      const alreadyInVault = vaultProjectsRef.current.some((p) => p.id === latestProj.id);
      const targetId =
        saveAsNewCopy && alreadyInVault ? makeId('proj') : latestProj.id || makeId('proj');

      const fullProjectToSave: StudioProject = {
        ...(JSON.parse(JSON.stringify(latestProj)) as StudioProject),
        id: targetId,
        name: trimmedName,
        updatedAt: Date.now(),
      };

      const [audioRes, dbSavedOk] = await Promise.all([
        persistReferencedAudioForProject(fullProjectToSave),
        saveProjectToInfinityDB(fullProjectToSave),
      ]);
      const audioSavedOk = audioRes.allOk;

      const { projects: localVaultList, ok: vaultOk } = saveProjectToVault(
        fullProjectToSave,
        trimmedName,
        { saveAsNewCopy: false }
      );

      // Keep the full unstripped saved project winning unconditionally in memory
      const others = mergeLocalProjects(
        localVaultList.filter((p) => p.id !== fullProjectToSave.id),
        vaultProjectsRef.current.filter((p) => p.id !== fullProjectToSave.id)
      );
      const mergedProjects = [fullProjectToSave, ...others];
      setVaultProjects(mergedProjects);

      activeProjectRef.current = fullProjectToSave;
      setActiveProject(fullProjectToSave);
      setSavedFingerprint(getProjectFingerprint(fullProjectToSave));
      saveActiveSessionSnapshot(fullProjectToSave);

      let syncedCloud = false;
      if (user && profileReady && user.emailVerified !== false) {
        setIsSyncingCloud(true);
        try {
          await saveCloudProject(user.uid, fullProjectToSave);
          syncedCloud = true;
        } catch {
          // Keep InfinityProjectsDB success even if offline
        } finally {
          setIsSyncingCloud(false);
        }
      }

      if (dbSavedOk || vaultOk || syncedCloud) {
        triggerJustSavedBadge();
        const clipCount = fullProjectToSave.tracks.reduce((acc, tr) => acc + tr.clips.length, 0);
        const vocalTakeCount = fullProjectToSave.tracks
          .filter((tr) => tr.type === 'mic')
          .reduce((acc, tr) => acc + tr.clips.filter((c) => Boolean(c.audioBlobId)).length, 0);
        const hasStem = Boolean(fullProjectToSave.stemData?.audioBlobId);
        const contentParts = [
          `${fullProjectToSave.tracks.length} tracks`,
          vocalTakeCount > 0 ? `${vocalTakeCount} vocal take${vocalTakeCount === 1 ? '' : 's'}` : `${clipCount} clip${clipCount === 1 ? '' : 's'}`,
          hasStem ? `Stems (${fullProjectToSave.stemData.trackName})` : 'Beats & EQ',
        ];
        const summary = contentParts.join(' · ');

        if (!audioSavedOk && audioRes.missingIds.length > 0) {
          showVaultToast(
            `Saved "${fullProjectToSave.name}", but ${audioRes.missingIds.length} audio file(s) could not be stored locally — re-import before closing.`
          );
        } else {
          const destination = syncedCloud
            ? 'Projects & Google Cloud'
            : audioSavedOk && dbSavedOk
            ? 'Projects (full audio)'
            : 'Projects';
          showVaultToast(`✓ Saved "${fullProjectToSave.name}" (${summary}) to ${destination}.`);
        }
        void sendStudioNotification(
          'Project Saved',
          `Saved ${fullProjectToSave.name} (${summary}).`,
          `project-saved-${fullProjectToSave.id}`
        );
      } else {
        showVaultToast('Could not write to storage — delete older projects to free space.');
      }
    },
    [persistReferencedAudioForProject, profileReady, showVaultToast, triggerJustSavedBadge, user]
  );

  const handleQuickSaveProject = useCallback(() => {
    void persistProjectToVault(activeProjectRef.current.name, false);
  }, [persistProjectToVault]);

  const openSaveAsModal = useCallback(() => {
    setSaveModalMode('save-as');
    setSaveModalOpen(true);
  }, []);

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
    setSavedFingerprint('');
    saveActiveSessionSnapshot(fresh);
    setActiveMode('studio');
    showVaultToast(`Started "${fresh.name}" — record vocals, build beats, or import audio.`);
  }, [showVaultToast, vaultProjects.length]);

  const handleLoadVaultProject = useCallback(
    async (proj: StudioProject, preferredMode?: 'studio' | 'stems') => {
      globalAudio.stopAll();
      audioHub.stopActivePlayback();

      // Always resolve the newest & richest version across memory & InfinityProjectsDB
      const source = await resolveLatestProjectVersion(proj);
      const parsed = JSON.parse(JSON.stringify(source)) as StudioProject;
      const withMaster: StudioProject = isLegacyDefaultMastering(parsed.mastering)
        ? { ...parsed, mastering: createDefaultMastering() }
        : parsed;
      const restored = stripBuiltInStarterDemoClips(withMaster).project;

      await ensureProjectAudioHydrated(restored);
      const neededIds = collectReferencedBlobIds(restored);
      const missingCount = Array.from(neededIds).filter(
        (id) => !audioBufferMap.current.has(id)
      ).length;

      restored.tracks = restored.tracks.map((tr) => ({
        ...tr,
        clips: tr.clips.map((clip) => {
          if (clip.peaks.length === 0 && clip.audioBlobId) {
            const buf = audioBufferMap.current.get(clip.audioBlobId);
            if (buf) {
              return { ...clip, peaks: computeWaveformPeaks(buf, 480) };
            }
          }
          return clip;
        }),
      }));

      const hasStudioRealAudio = restored.tracks.some((tr) =>
        tr.clips.some((c) => Boolean(c.audioBlobId))
      );
      const hasStemSong = Boolean(restored.stemData?.audioBlobId);
      const nextMode: StudioMode =
        preferredMode || (hasStemSong && !hasStudioRealAudio ? 'stems' : 'studio');

      activeProjectRef.current = restored;
      setActiveProject(restored);
      setSavedFingerprint(getProjectFingerprint(restored));
      saveActiveSessionSnapshot(restored);
      setAudioHydrationTick((n) => n + 1);
      setActiveMode(nextMode);

      if (missingCount > 0) {
        showVaultToast(
          `Loaded "${restored.name}" — ${missingCount} audio file(s) missing on this device (re-import to play).`
        );
      } else {
        showVaultToast(
          `Loaded "${restored.name}" in ${nextMode === 'stems' ? 'Stems' : 'Studio'} — ready to play.`
        );
      }
    },
    [ensureProjectAudioHydrated, resolveLatestProjectVersion, showVaultToast]
  );

  const handleImportProjectJson = useCallback(
    (imported: StudioProject) => {
      const nextProj: StudioProject = {
        ...imported,
        id: imported.id || makeId('proj'),
        updatedAt: Date.now(),
      };
      void saveProjectToInfinityDB(nextProj);
      const { saved, projects } = saveProjectToVault(nextProj, nextProj.name, { saveAsNewCopy: false });
      setVaultProjects(mergeProjects(projects, vaultProjectsRef.current, [nextProj]));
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
      void renameProjectInInfinityDB(id, trimmed);
      const nextVault = renameVaultProject(id, trimmed);
      setVaultProjects((prev) =>
        mergeProjects(
          nextVault,
          prev.map((p) => (p.id === id ? { ...p, name: trimmed, updatedAt: Date.now() } : p))
        )
      );
      setActiveProject((prev) => {
        const updated =
          prev.id === id ? { ...prev, name: trimmed, updatedAt: Date.now() } : prev;
        if (prev.id === id && savedFingerprint === getProjectFingerprint(prev)) {
          setSavedFingerprint(getProjectFingerprint(updated));
        }
        activeProjectRef.current = updated;
        return updated;
      });
      if (user && profileReady && user.emailVerified !== false) {
        void renameCloudProject(user.uid, id, trimmed).catch(() => {});
      }
      showVaultToast(`Renamed project to "${trimmed}".`);
    },
    [profileReady, savedFingerprint, showVaultToast, user]
  );

  const handleDeleteVaultProject = useCallback(
    (id: string) => {
      // 1. Immediately tombstone locally so reloads/cloud sync can NEVER resurrect this project
      addDeletedProjectId(id);

      // 2. Synchronously update localStorage, ref, and UI list right now
      const remainingLocal = deleteVaultProject(id);
      const remainingAll = vaultProjectsRef.current.filter((p) => p.id !== id);
      const nextList = mergeProjects(remainingLocal, remainingAll).filter((p) => p.id !== id);
      vaultProjectsRef.current = nextList;
      setVaultProjects(nextList);

      // 3. If the user deleted the currently open project, switch away immediately so unload never re-saves it
      if (activeProjectRef.current.id === id) {
        globalAudio.stopAll();
        audioHub.stopActivePlayback();
        const replacement = nextList[0] || createBlankUserProject('New Track 01');
        activeProjectRef.current = replacement;
        setActiveProject(replacement);
        setSavedFingerprint(nextList[0] ? getProjectFingerprint(nextList[0]) : '');
        saveActiveSessionSnapshot(replacement);
      }

      void (async () => {
        await deleteProjectFromInfinityDB(id);
        const deletedAudioIds = loadIdSet(DELETED_AUDIO_KEY);
        const keepIds = collectReferencedBlobIds(activeProjectRef.current);
        for (const t of sharedTracksRef.current) {
          if (!deletedAudioIds.has(t.id)) keepIds.add(t.id);
        }
        for (const rec of persistedRecordings) {
          if (!deletedAudioIds.has(rec.id)) keepIds.add(rec.id);
        }
        for (const p of nextList) {
          for (const blobId of collectReferencedBlobIds(p)) {
            if (!deletedAudioIds.has(blobId)) keepIds.add(blobId);
          }
        }
        await pruneUnusedAudioBuffersInInfinityDB(keepIds);
      })();

      if (user && profileReady && user.emailVerified !== false) {
        void deleteCloudProject(user.uid, id).catch(() => {});
      }
      showVaultToast('Project deleted.');
    },
    [persistedRecordings, profileReady, showVaultToast, user]
  );

  const exportProjectAudioWav = useCallback(
    async (proj: StudioProject, preferMode?: 'studio' | 'stems') => {
      if (pendingFinalizeRef.current) {
        try {
          await pendingFinalizeRef.current;
        } catch {
          // ignore
        }
      }
      try {
        stemBeforeSaveFlushRef.current?.();
      } catch {
        // ignore
      }

      const target =
        activeProjectRef.current.id === proj.id
          ? activeProjectRef.current
          : await resolveLatestProjectVersion(proj);

      const neededIds = collectReferencedBlobIds(target);
      const pendingWrites: Promise<boolean>[] = [];
      for (const id of neededIds) {
        const pending = pendingAudioWritesRef.current.get(id);
        if (pending) pendingWrites.push(pending);
      }
      if (pendingWrites.length > 0) {
        await Promise.allSettled(pendingWrites);
      }

      await ensureProjectAudioHydrated(target);

      const missingIds = Array.from(neededIds).filter((id) => !audioBufferMap.current.has(id));
      const anyTrackSolo = target.tracks.some((tr) => tr.solo);
      const micTracksWithClips = target.tracks.filter(
        (tr) => tr.type === 'mic' && tr.clips.some((c) => Boolean(c.audioBlobId))
      );
      const silencedVocalTracks = micTracksWithClips.filter((tr) =>
        anyTrackSolo ? !tr.solo : tr.muted
      );

      if (missingIds.length > 0) {
        showVaultToast(
          `⚠ Exporting WAV, but ${missingIds.length} audio/vocal file(s) are missing on this device.`
        );
      } else if (
        micTracksWithClips.length > 0 &&
        silencedVocalTracks.length === micTracksWithClips.length
      ) {
        showVaultToast(
          '⚠ Vocal track is muted or excluded by Solo — unmute it to hear vocals in the exported WAV.'
        );
      }

      const stemData = target.stemData;
      const stemIds: Array<'vocals' | 'bass' | 'drums' | 'melody' | 'percussion' | 'backing'> = [
        'vocals',
        'bass',
        'drums',
        'melody',
        'percussion',
        'backing',
      ];
      const hasCustomStemMix = Boolean(
        stemData &&
          (Math.abs((stemData.pitchSemitones ?? 0)) >= 0.05 ||
            Math.abs((stemData.playbackSpeed ?? 1) - 1) >= 0.01 ||
            stemIds.some(
              (id) =>
                Boolean(stemData.stemMute?.[id]) ||
                Boolean(stemData.stemSolo?.[id]) ||
                Math.abs((stemData.stemVol?.[id] ?? 1) - 1) >= 0.02
            ))
      );
      const stemBlobId = stemData?.audioBlobId;
      const stemBuf = stemBlobId ? audioBufferMap.current.get(stemBlobId) : undefined;
      const hasStudioAudioClips = target.tracks.some((tr) =>
        tr.clips.some((c) => Boolean(c.audioBlobId))
      );
      const useStemExport =
        Boolean(stemBuf) &&
        (preferMode === 'stems' ||
          (preferMode !== 'studio' && (!hasStudioAudioClips || hasCustomStemMix)));

      const rendered =
        useStemExport && stemBuf
          ? await renderStemMixdown(target, stemBuf, audioBufferMap.current)
          : await renderProjectMixdown(target, audioBufferMap.current);

      const wavBlob = encodeAudioBufferToWav(rendered);
      const safeName = (target.name || 'infinitystudio-mix').replace(/[^a-z0-9-_]+/gi, '_');
      triggerBlobDownload(wavBlob, `${safeName}_mastered.wav`);
      const hasMasteringEdit =
        Boolean(target.mastering && !target.mastering.bypass) &&
        (Math.abs(target.mastering.eqLowGainDb) >= 0.3 ||
          Math.abs(target.mastering.eqMidGainDb) >= 0.3 ||
          Math.abs(target.mastering.eqHighGainDb) >= 0.3);
      const hasAnyMixEdit =
        hasMasteringEdit ||
        hasCustomStemMix ||
        micTracksWithClips.length > 0;
      showVaultToast(
        hasAnyMixEdit
          ? `✓ Downloaded mixed song "${safeName}_mastered.wav" with all your edits!`
          : `✓ Downloaded "${safeName}_mastered.wav" (Original 0dB — adjust Bass/EQ/Stems first for a custom mix).`
      );
      void sendStudioNotification(
        'Export Complete',
        'Export Complete: Your studio master is ready!',
        'wav-export'
      );
    },
    [ensureProjectAudioHydrated, resolveLatestProjectVersion, showVaultToast]
  );

  const handleExportVaultProjectWav = useCallback(
    async (proj: StudioProject) => {
      await exportProjectAudioWav(proj);
    },
    [exportProjectAudioWav]
  );

  const resolveSharedBuffer = useCallback(async (entry: SharedTrackEntry): Promise<AudioBuffer | null> => {
    const cached = audioBufferMap.current.get(entry.id);
    if (cached) return cached;

    const ctx = audioHub.getContext();
    const raw = rawAudioBufferMap.current.get(entry.id);
    if (raw) {
      try {
        const decoded = await ctx.decodeAudioData(raw.arrayBuffer.slice(0));
        audioBufferMap.current.set(entry.id, decoded);
        return decoded;
      } catch {
        // fall through
      }
    }

    const rec = await loadAudioBufferFromInfinityDB(entry.id);
    if (!rec) return null;
    try {
      rawAudioBufferMap.current.set(entry.id, {
        arrayBuffer: rec.arrayBuffer.slice(0),
        name: rec.name,
        mimeType: rec.mimeType,
      });
      const decoded = await ctx.decodeAudioData(rec.arrayBuffer.slice(0));
      audioBufferMap.current.set(entry.id, decoded);
      return decoded;
    } catch {
      return null;
    }
  }, []);

  // Audio Crate registration: retains ArrayBuffer in memory AND immediately persists to InfinityProjectsDB
  // so imported songs survive mobile tab reloads even before clicking Save.
  const registerAudioFileToLibrary = useCallback(
    async (file: File): Promise<{ entry: SharedTrackEntry; buffer: AudioBuffer }> => {
      const ctx = audioHub.getContext();
      const ab = await file.arrayBuffer();
      const rawCopy = ab.slice(0);
      const decoded = await ctx.decodeAudioData(ab.slice(0));
      const blobId = makeId('lib');

      audioBufferMap.current.set(blobId, decoded);
      rawAudioBufferMap.current.set(blobId, {
        arrayBuffer: rawCopy,
        name: file.name,
        mimeType: file.type || 'audio/mpeg',
      });

      const writePromise = saveAudioBufferToInfinityDB({
        id: blobId,
        arrayBuffer: rawCopy.slice(0),
        name: file.name,
        mimeType: file.type || 'audio/mpeg',
        updatedAt: Date.now(),
      }).finally(() => {
        pendingAudioWritesRef.current.delete(blobId);
      });
      pendingAudioWritesRef.current.set(blobId, writePromise);

      const cleanName = file.name.replace(/\.[^.]+$/, '');
      const bpm = detectBpmFromBuffer(decoded);
      const { key, scale } = analyzeChordsAndKey(decoded, bpm);
      const peaks = computeWaveformPeaks(decoded, 480);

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
      setAudioHydrationTick((n) => n + 1);
      return { entry, buffer: decoded };
    },
    []
  );

  // Immediately persist recorded vocal takes (aud_*) to memory & InfinityProjectsDB
  // and track the write in pendingAudioWritesRef so Save / Export never races ahead of disk flush.
  const registerRecordedAudioBuffer = useCallback(
    async (blobId: string, name: string, buffer: AudioBuffer): Promise<boolean> => {
      audioBufferMap.current.set(blobId, buffer);
      const writePromise = (async () => {
        try {
          const wavBlob = encodeAudioBufferToWav(buffer);
          const ab = await wavBlob.arrayBuffer();
          const rawCopy = ab.slice(0);
          rawAudioBufferMap.current.set(blobId, {
            arrayBuffer: rawCopy,
            name: `${name}.wav`,
            mimeType: 'audio/wav',
          });
          const ok = await saveAudioBufferToInfinityDB({
            id: blobId,
            arrayBuffer: rawCopy.slice(0),
            name: `${name}.wav`,
            mimeType: 'audio/wav',
            updatedAt: Date.now(),
          });
          if (ok) {
            setPersistedRecordings((prev) => [
              {
                id: blobId,
                name: `${name}.wav`,
                mimeType: 'audio/wav',
                updatedAt: Date.now(),
                byteLength: rawCopy.byteLength,
              },
              ...prev.filter((r) => r.id !== blobId),
            ]);
          }
          return ok;
        } catch {
          return false;
        }
      })().finally(() => {
        if (pendingAudioWritesRef.current.get(blobId) === writePromise) {
          pendingAudioWritesRef.current.delete(blobId);
        }
      });
      pendingAudioWritesRef.current.set(blobId, writePromise);
      return writePromise;
    },
    []
  );

  // Immediately write active session snapshot + InfinityProjectsDB record (used right after recording stops)
  const handleImmediatePersistSession = useCallback((snapshot?: StudioProject) => {
    const target = snapshot ? { ...snapshot, updatedAt: Date.now() } : { ...activeProjectRef.current, updatedAt: Date.now() };
    activeProjectRef.current = target;
    saveActiveSessionSnapshot(target);
    void saveProjectToInfinityDB(target);
  }, []);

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
          peaks: entry.peaks.length > 0 ? entry.peaks : computeWaveformPeaks(buffer, 480),
        },
      ];
      const shouldAlsoLinkToStems = !activeProjectRef.current.stemData?.audioBlobId;
      const stemUpdate = shouldAlsoLinkToStems
        ? (() => {
            const { key, scale, chords } = analyzeChordsAndKey(buffer, entry.bpm);
            return {
              ...activeProjectRef.current.stemData,
              trackName: entry.name,
              audioBlobId: entry.id,
              detectedBpm: entry.bpm,
              detectedKey: key,
              detectedScale: scale,
              chords,
            };
          })()
        : activeProjectRef.current.stemData;

      const nextProj: StudioProject = {
        ...activeProjectRef.current,
        updatedAt: Date.now(),
        tracks: [...activeProjectRef.current.tracks, newTrack],
        stemData: stemUpdate,
      };
      activeProjectRef.current = nextProj;
      saveActiveSessionSnapshot(nextProj);
      void saveProjectToInfinityDB(nextProj);
      handleUpdateProject((prev) => ({
        ...prev,
        tracks: [...prev.tracks, newTrack],
        stemData: shouldAlsoLinkToStems ? stemUpdate : prev.stemData,
      }));
      showVaultToast(
        shouldAlsoLinkToStems
          ? `✓ "${entry.name}" is LIVE in Studio & Stems — ready to mix!`
          : `✓ Added "${entry.name}" to Studio!`
      );
      if (activeMode !== 'studio') {
        setActiveMode('studio');
      }
    },
    [activeMode, handleUpdateProject, resolveSharedBuffer, showVaultToast]
  );

  const handleUseStudioSongInStems = useCallback(async () => {
    const clip = activeProjectRef.current.tracks
      .filter((t) => t.type === 'audio')
      .flatMap((t) => t.clips)
      .find((c) => Boolean(c.audioBlobId));
    if (!clip?.audioBlobId) return;
    let buffer = audioBufferMap.current.get(clip.audioBlobId);
    if (!buffer) {
      await ensureProjectAudioHydrated(activeProjectRef.current);
      buffer = audioBufferMap.current.get(clip.audioBlobId);
    }
    if (!buffer) {
      showVaultToast('Could not load song audio — please re-import it in Stems.');
      return;
    }
    const cleanName = (clip.name || activeProjectRef.current.name).replace(/\.[^.]+$/, '');
    const bpm = detectBpmFromBuffer(buffer);
    const { key, scale, chords } = analyzeChordsAndKey(buffer, bpm);
    handleUpdateProject((prev) => ({
      ...prev,
      stemData: {
        ...prev.stemData,
        trackName: cleanName,
        audioBlobId: clip.audioBlobId,
        detectedBpm: bpm,
        detectedKey: key,
        detectedScale: scale,
        chords,
      },
    }));
    setAudioHydrationTick((n) => n + 1);
    showVaultToast(`✓ "${cleanName}" is now LIVE in Stems!`);
  }, [ensureProjectAudioHydrated, handleUpdateProject, showVaultToast]);

  const handleSplitStemsFromLibrary = useCallback(
    async (entry: SharedTrackEntry) => {
      const buffer = await resolveSharedBuffer(entry);
      if (!buffer) return;
      const { key, scale, chords } = analyzeChordsAndKey(buffer, entry.bpm);
      const nextProj: StudioProject = {
        ...activeProjectRef.current,
        updatedAt: Date.now(),
        stemData: {
          ...activeProjectRef.current.stemData,
          trackName: entry.name,
          audioBlobId: entry.id,
          detectedBpm: entry.bpm,
          detectedKey: key,
          detectedScale: scale,
          chords,
        },
      };
      activeProjectRef.current = nextProj;
      saveActiveSessionSnapshot(nextProj);
      void saveProjectToInfinityDB(nextProj);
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
          const peaks = computeWaveformPeaks(stemBuf, 480);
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

  const handleDeleteLibraryTrack = useCallback((id: string) => {
    setSharedTracks((prev) => prev.filter((t) => t.id !== id));
    const activeReferenced = collectReferencedBlobIds(activeProjectRef.current);
    if (!activeReferenced.has(id)) {
      audioBufferMap.current.delete(id);
      rawAudioBufferMap.current.delete(id);
    }
  }, []);

  const handleClearAllLibraryTracks = useCallback(() => {
    const activeReferenced = collectReferencedBlobIds(activeProjectRef.current);
    for (const track of sharedTracks) {
      if (!activeReferenced.has(track.id)) {
        audioBufferMap.current.delete(track.id);
        rawAudioBufferMap.current.delete(track.id);
      }
    }
    setSharedTracks([]);
    showVaultToast('Cleared session Audio Crate.');
  }, [sharedTracks, showVaultToast]);

  const handleQuickImportAudio = async (file: File) => {
    const { entry } = await registerAudioFileToLibrary(file);

    if (activeMode === 'stems') {
      await handleSplitStemsFromLibrary(entry);
    } else {
      await handleAddLibraryTrackToStudio(entry);
    }
  };

  const stopRecordingPreview = useCallback(() => {
    if (recordingPreviewSrcRef.current) {
      try {
        recordingPreviewSrcRef.current.onended = null;
        recordingPreviewSrcRef.current.stop();
        recordingPreviewSrcRef.current.disconnect();
      } catch {
        // ignore
      }
      recordingPreviewSrcRef.current = null;
    }
    setPlayingRecordingId(null);
  }, []);

  const resolveRecordingBuffer = useCallback(async (blobId: string): Promise<AudioBuffer | null> => {
    const cached = audioBufferMap.current.get(blobId);
    if (cached) return cached;
    const ctx = audioHub.getContext();
    const raw = rawAudioBufferMap.current.get(blobId);
    if (raw) {
      try {
        const decoded = await ctx.decodeAudioData(raw.arrayBuffer.slice(0));
        audioBufferMap.current.set(blobId, decoded);
        return decoded;
      } catch {
        // fall through
      }
    }
    const rec = await loadAudioBufferFromInfinityDB(blobId);
    if (!rec) return null;
    try {
      rawAudioBufferMap.current.set(blobId, {
        arrayBuffer: rec.arrayBuffer.slice(0),
        name: rec.name,
        mimeType: rec.mimeType,
      });
      const decoded = await ctx.decodeAudioData(rec.arrayBuffer.slice(0));
      audioBufferMap.current.set(blobId, decoded);
      return decoded;
    } catch {
      return null;
    }
  }, []);

  const savedRecordings = useMemo<SavedRecordingItem[]>(() => {
    const byId = new Map<string, SavedRecordingItem>();

    // Index all mic clips across active + vault projects so names & durations are always accurate
    const allProjects = [
      activeProject,
      ...vaultProjects.filter((p) => p.id !== activeProject.id),
    ];
    for (const proj of allProjects) {
      for (const tr of proj.tracks || []) {
        if (tr.type !== 'mic') continue;
        for (const clip of tr.clips || []) {
          if (!clip.audioBlobId) continue;
          if (!byId.has(clip.audioBlobId)) {
            byId.set(clip.audioBlobId, {
              blobId: clip.audioBlobId,
              name: clip.name || 'Vocal Take',
              durationSec: clip.durationSec || clip.sourceDurationSec,
              updatedAt: proj.updatedAt || 0,
              projectName: proj.name,
              trackName: tr.name,
            });
          }
        }
      }
    }

    // Merge persisted aud_* records from InfinityProjectsDB so no recording is ever hidden
    for (const rec of persistedRecordings) {
      const existing = byId.get(rec.id);
      const cleanName = rec.name.replace(/\.wav$/i, '');
      const cachedBuf = audioBufferMap.current.get(rec.id);
      if (existing) {
        existing.updatedAt = Math.max(existing.updatedAt, rec.updatedAt);
        existing.byteLength = rec.byteLength;
        if (!existing.durationSec && cachedBuf) existing.durationSec = cachedBuf.duration;
      } else {
        byId.set(rec.id, {
          blobId: rec.id,
          name: cleanName || 'Vocal Take',
          durationSec: cachedBuf?.duration,
          updatedAt: rec.updatedAt,
          byteLength: rec.byteLength,
        });
      }
    }

    return Array.from(byId.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  }, [activeProject, persistedRecordings, vaultProjects]);

  const handleTogglePlayRecording = useCallback(
    async (item: SavedRecordingItem) => {
      if (playingRecordingId === item.blobId) {
        stopRecordingPreview();
        return;
      }
      stopRecordingPreview();
      globalAudio.stopAll();
      const buf = await resolveRecordingBuffer(item.blobId);
      if (!buf) {
        showVaultToast(`Could not load audio for "${item.name}" on this device.`);
        return;
      }
      const ctx = await audioHub.forceResumeContext();
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.onended = () => {
        if (recordingPreviewSrcRef.current === src) {
          recordingPreviewSrcRef.current = null;
          setPlayingRecordingId(null);
        }
      };
      recordingPreviewSrcRef.current = src;
      setPlayingRecordingId(item.blobId);
      src.start(0);
    },
    [playingRecordingId, resolveRecordingBuffer, showVaultToast, stopRecordingPreview]
  );

  const handleDownloadRecordingWav = useCallback(
    async (item: SavedRecordingItem) => {
      const buf = await resolveRecordingBuffer(item.blobId);
      if (!buf) {
        showVaultToast(`Could not load audio for "${item.name}" to download.`);
        return;
      }
      const wav = encodeAudioBufferToWav(buf);
      const safe = (item.name || 'vocal-take').replace(/[^a-z0-9-_]+/gi, '_');
      triggerBlobDownload(wav, `${safe}.wav`);
    },
    [resolveRecordingBuffer, showVaultToast]
  );

  const handleAddRecordingToStudio = useCallback(
    async (item: SavedRecordingItem) => {
      const buf = await resolveRecordingBuffer(item.blobId);
      if (!buf) {
        showVaultToast(`Could not load "${item.name}" on this device.`);
        return;
      }
      const existingMic = activeProjectRef.current.tracks.find((t) => t.type === 'mic');
      const clip = {
        id: makeId('clp'),
        name: item.name,
        startSec: 0,
        offsetSec: 0,
        durationSec: buf.duration,
        sourceDurationSec: buf.duration,
        audioBlobId: item.blobId,
        peaks: computeWaveformPeaks(buf, 480),
      };
      handleUpdateProject((prev) => {
        if (existingMic) {
          return {
            ...prev,
            tracks: prev.tracks.map((t) =>
              t.id === existingMic.id ? { ...t, muted: false, clips: [...t.clips, clip] } : t
            ),
          };
        }
        const freshMic = createTrack('mic', prev.tracks.length, 'Lead Vocals');
        freshMic.clips = [clip];
        return {
          ...prev,
          tracks: [...prev.tracks, freshMic],
        };
      });
      setActiveMode('studio');
      showVaultToast(`Added "${item.name}" to Studio.`);
    },
    [handleUpdateProject, resolveRecordingBuffer, showVaultToast]
  );

  const handleDeleteRecording = useCallback(
    (item: SavedRecordingItem) => {
      if (playingRecordingId === item.blobId) {
        stopRecordingPreview();
      }
      // 1. Tombstone immediately so reloads / cloud sync / background writes can NEVER bring it back
      addDeletedAudioId(item.blobId);
      pendingAudioWritesRef.current.delete(item.blobId);
      audioBufferMap.current.delete(item.blobId);
      rawAudioBufferMap.current.delete(item.blobId);
      setPersistedRecordings((prev) => prev.filter((r) => r.id !== item.blobId));
      setSharedTracks((prev) => prev.filter((t) => t.id !== item.blobId));

      // 2. Remove matching clips from active project AND persist snapshot immediately
      const cleanedActive: StudioProject = {
        ...activeProjectRef.current,
        updatedAt: Date.now(),
        tracks: activeProjectRef.current.tracks.map((t) => ({
          ...t,
          clips: t.clips.filter((c) => c.audioBlobId !== item.blobId),
        })),
      };
      activeProjectRef.current = cleanedActive;
      setActiveProject(cleanedActive);
      saveActiveSessionSnapshot(cleanedActive);
      void saveProjectToInfinityDB(cleanedActive);

      // 3. Remove matching clips from all saved vault projects across IndexedDB, localStorage & Cloud
      const nextVault = vaultProjectsRef.current.map((p) => {
        const hasRef = p.tracks.some((t) =>
          t.clips.some((c) => c.audioBlobId === item.blobId)
        );
        if (!hasRef) return p;
        const updated: StudioProject = {
          ...p,
          updatedAt: Date.now(),
          tracks: p.tracks.map((t) => ({
            ...t,
            clips: t.clips.filter((c) => c.audioBlobId !== item.blobId),
          })),
        };
        void saveProjectToInfinityDB(updated);
        saveProjectToVault(updated, updated.name, { saveAsNewCopy: false });
        if (user && profileReady && user.emailVerified !== false) {
          void saveCloudProject(user.uid, updated).catch(() => {});
        }
        return updated;
      });
      vaultProjectsRef.current = nextVault;
      setVaultProjects(nextVault);

      void deleteAudioBufferFromInfinityDB(item.blobId);
      showVaultToast(`Deleted recording "${item.name}".`);
    },
    [playingRecordingId, profileReady, showVaultToast, stopRecordingPreview, user]
  );

  const handleQuickExportMixdown = async () => {
    setIsExportingDrawer(true);
    try {
      if (pendingFinalizeRef.current) {
        try {
          await pendingFinalizeRef.current;
        } catch {
          // ignore
        }
      }
      try {
        stemBeforeSaveFlushRef.current?.();
      } catch {
        // ignore
      }
      await exportProjectAudioWav(
        activeProjectRef.current,
        activeMode === 'stems' ? 'stems' : activeMode === 'studio' ? 'studio' : undefined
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
      : null;
  const showMiniPlayer =
    Boolean(miniSnapshot.owner) &&
    miniSnapshot.owner !== currentTabOwner &&
    !miniSnapshot.dismissed;

  const isActiveInVault = vaultProjects.some((p) => p.id === activeProject.id);
  const hasUnsavedChanges =
    !isActiveInVault || getProjectFingerprint(activeProject) !== savedFingerprint;
  const effectiveSaveStatus: 'saved' | 'saving' | 'unsaved' = isAutoSaving
    ? 'saving'
    : hasUnsavedChanges
    ? 'unsaved'
    : 'saved';

  const studioSongClipForStems = activeProject.tracks
    .filter((t) => t.type === 'audio')
    .flatMap((t) => t.clips)
    .find((c) => Boolean(c.audioBlobId));
  const availableStudioSong =
    studioSongClipForStems && !activeProject.stemData?.audioBlobId
      ? {
          name: (studioSongClipForStems.name || activeProject.name).replace(/\.[^.]+$/, ''),
          onUse: () => void handleUseStudioSongInStems(),
        }
      : null;

  const currentLocationLabel =
    activeMode === 'projects'
      ? 'Projects'
      : activeMode === 'stems'
      ? 'Stems'
      : studioSectionLabel || 'Studio';

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip bg-[#040406] text-zinc-100 flex flex-col relative">
      <Header
        activeMode={activeMode}
        currentLocationLabel={currentLocationLabel}
        projectName={activeProject.name}
        projectBpm={activeProject.bpm}
        projectKeyLabel={`${activeProject.musicalKey} ${activeProject.musicalScale}`}
        vaultCount={vaultProjects.length}
        recordingsCount={savedRecordings.length}
        isExporting={isExportingDrawer}
        justSaved={justSaved}
        hasUnsavedChanges={hasUnsavedChanges}
        notificationsEnabled={notificationsEnabled}
        notificationPermission={notificationPermission}
        notificationFeedback={notificationFeedback}
        onChangeMode={handleChangeMode}
        onNewProject={handleNewProject}
        onSaveProjectClick={handleQuickSaveProject}
        onOpenSaveAsModal={openSaveAsModal}
        onToggleNotifications={toggleNotifications}
        onTestNotification={triggerTestNotification}
        onImportAudioClick={() => quickImportInputRef.current?.click()}
        onExportMixdown={() => void handleQuickExportMixdown()}
        onOpenSearchClick={() => setSearchOpen(true)}
        onOpenRecordingsClick={() => setRecordingsModalOpen(true)}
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
        onRemoveTrack={handleDeleteLibraryTrack}
        onClearAll={handleClearAllLibraryTracks}
      />

      <main
        className={`flex-1 flex flex-col w-full max-w-full overflow-x-clip ${
          showMiniPlayer ? 'pb-40 md:pb-20' : 'pb-20 md:pb-0'
        }`}
      >
        <div className={activeMode === 'studio' ? 'flex-1 flex flex-col min-w-0' : 'hidden'}>
          <LiveMixStatusBar
            mode="studio"
            project={activeProject}
            saveStatus={effectiveSaveStatus}
            justSaved={justSaved}
            isExporting={isExportingDrawer}
            onImportAudio={() => quickImportInputRef.current?.click()}
            onDownloadMix={() => void handleQuickExportMixdown()}
            onSaveNow={handleQuickSaveProject}
          />
          <StudioView
            project={activeProject}
            saveStatus={effectiveSaveStatus}
            justSaved={justSaved}
            audioBufferMap={audioBufferMap}
            audioHydrationTick={audioHydrationTick}
            sharedTracks={sharedTracks}
            isVisible={activeMode === 'studio' && !isAppHidden}
            onSaveChanges={handleQuickSaveProject}
            onOpenSaveModal={openSaveAsModal}
            onResolveSharedBuffer={resolveSharedBuffer}
            onUpdateProject={handleUpdateProject}
            onRegisterAudioFile={registerAudioFileToLibrary}
            onRegisterRecordedBuffer={registerRecordedAudioBuffer}
            onImmediatePersistSession={handleImmediatePersistSession}
            onRegisterPendingFinalize={registerPendingFinalize}
            savedRecordings={savedRecordings}
            playingRecordingId={playingRecordingId}
            onTogglePlayRecording={(item) => void handleTogglePlayRecording(item)}
            onDownloadRecordingWav={(item) => void handleDownloadRecordingWav(item)}
            onDeleteRecording={handleDeleteRecording}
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
            onExportWav={() => exportProjectAudioWav(activeProjectRef.current, 'studio')}
            onActiveSectionChange={setStudioSectionLabel}
            focusRequest={studioFocusRequest}
          />
        </div>

        <div className={activeMode === 'stems' ? 'flex-1 flex flex-col min-w-0' : 'hidden'}>
          <LiveMixStatusBar
            mode="stems"
            project={activeProject}
            saveStatus={effectiveSaveStatus}
            justSaved={justSaved}
            isExporting={isExportingDrawer}
            onImportAudio={() => quickImportInputRef.current?.click()}
            onDownloadMix={() => void handleQuickExportMixdown()}
            onSaveNow={handleQuickSaveProject}
            availableStudioSong={availableStudioSong}
          />
          <StemMixerView
            project={activeProject}
            audioBufferMap={audioBufferMap}
            audioHydrationTick={audioHydrationTick}
            isAudioHydrating={isAudioHydrating}
            sharedTracks={sharedTracks}
            onResolveSharedBuffer={resolveSharedBuffer}
            isVisible={activeMode === 'stems' && !isAppHidden}
            justSaved={justSaved}
            hasUnsavedChanges={hasUnsavedChanges}
            onSaveChanges={handleQuickSaveProject}
            onOpenSaveModal={openSaveAsModal}
            onUpdateProject={handleUpdateProject}
            onRegisterAudioFile={registerAudioFileToLibrary}
            onRegisterRecordedBuffer={registerRecordedAudioBuffer}
            onImmediatePersistSession={handleImmediatePersistSession}
            onRegisterPendingFinalize={registerPendingFinalize}
            onExportStemWav={() => exportProjectAudioWav(activeProjectRef.current, 'stems')}
            savedRecordings={savedRecordings}
            playingRecordingId={playingRecordingId}
            onTogglePlayRecording={(item) => void handleTogglePlayRecording(item)}
            onDownloadRecordingWav={(item) => void handleDownloadRecordingWav(item)}
            onDeleteRecording={handleDeleteRecording}
            onRegisterBeforeSaveFlush={(fn) => {
              stemBeforeSaveFlushRef.current = fn;
            }}
            onExplodeStemsToStudio={handleExplodeStemsToStudio}
          />
        </div>

        <div className={activeMode === 'projects' ? 'flex-1 flex flex-col min-w-0' : 'hidden'}>
          <ProjectsView
            vaultProjects={vaultProjects}
            activeProject={activeProject}
            savedRecordings={savedRecordings}
            playingRecordingId={playingRecordingId}
            onTogglePlayRecording={(item) => void handleTogglePlayRecording(item)}
            onDownloadRecordingWav={(item) => void handleDownloadRecordingWav(item)}
            onAddRecordingToStudio={(item) => void handleAddRecordingToStudio(item)}
            onDeleteRecording={handleDeleteRecording}
            justSaved={justSaved}
            hasUnsavedChanges={hasUnsavedChanges}
            isSyncingCloud={isSyncingCloud}
            onSaveNow={handleQuickSaveProject}
            onOpenSaveModal={openSaveAsModal}
            onNewProject={handleNewProject}
            onOpenStudio={() => setActiveMode('studio')}
            onImportAudioClick={() => quickImportInputRef.current?.click()}
            onImportProjectJson={handleImportProjectJson}
            onLoadProjectInStudio={(proj) => void handleLoadVaultProject(proj, 'studio')}
            onLoadProjectInStems={(proj) => void handleLoadVaultProject(proj, 'stems')}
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
        recordingsCount={savedRecordings.length}
        onChangeMode={handleChangeMode}
        onImportAudioClick={() => quickImportInputRef.current?.click()}
        onOpenRecordingsClick={() => setRecordingsModalOpen(true)}
      />

      <RecordingsModal
        isOpen={recordingsModalOpen}
        recordings={savedRecordings}
        playingRecordingId={playingRecordingId}
        onClose={() => setRecordingsModalOpen(false)}
        onTogglePlay={(item) => void handleTogglePlayRecording(item)}
        onDownloadWav={(item) => void handleDownloadRecordingWav(item)}
        onAddToStudio={(item) => void handleAddRecordingToStudio(item)}
        onDelete={handleDeleteRecording}
      />

      <SaveProjectModal
        isOpen={saveModalOpen}
        mode={saveModalMode}
        project={activeProject}
        isAlreadyInVault={isActiveInVault}
        isSignedIn={Boolean(user)}
        onClose={() => setSaveModalOpen(false)}
        onConfirmSave={handleConfirmSaveProject}
      />

      <SearchModal
        isOpen={searchOpen}
        activeProject={activeProject}
        vaultProjects={vaultProjects}
        sharedTracks={sharedTracks}
        onClose={() => setSearchOpen(false)}
        onOpenMode={handleChangeMode}
        onLoadProject={(proj) => void handleLoadVaultProject(proj)}
        onOpenStudioFocus={handleOpenStudioFocus}
        onAddSharedTrackToStudio={(entry) => void handleAddLibraryTrackToStudio(entry)}
        onSplitSharedTrackStems={(entry) => void handleSplitStemsFromLibrary(entry)}
        onImportAudioClick={() => quickImportInputRef.current?.click()}
        onSaveProjectClick={handleQuickSaveProject}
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
