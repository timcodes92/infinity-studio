import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { audioHub } from './audio/audioContext';
import { createStarterProject, createTrack, makeId } from './audio/defaultProject';
import { globalAudio, PlaybackOwner } from './audio/globalAudioManager';
import { computeWaveformPeaks } from './audio/musicTheory';
import { analyzeChordsAndKey, detectBpmFromBuffer } from './audio/stemAnalyzer';
import { encodeAudioBufferToWav, renderProjectMixdown, triggerBlobDownload } from './audio/wavExporter';
import { GlobalMiniPlayer } from './components/GlobalMiniPlayer';
import { Header } from './components/Header';
import { MasteringDjView } from './components/masterdj/MasteringDjView';
import { ProjectsView } from './components/ProjectsView';
import { SaveProjectModal } from './components/SaveProjectModal';
import { SharedTrackLibraryBar } from './components/SharedTrackLibraryBar';
import { StemMixerView } from './components/stems/StemMixerView';
import { StudioView } from './components/studio/StudioView';
import { useOnlineStatus } from './hooks/usePWAInstall';
import { purgeLegacyIndexedDB } from './storage/projectDB';
import {
  deleteVaultProject,
  loadVaultProjects,
  renameVaultProject,
  saveProjectToVault,
} from './storage/projectVault';
import { SharedTrackEntry, StudioMode, StudioProject } from './types/studio';
import { sendStudioNotification, useStudioNotifications } from './utils/studioNotifications';

export default function App() {
  const [activeMode, setActiveMode] = useState<StudioMode>('studio');
  const [initialStarter] = useState<StudioProject>(() => createStarterProject());
  const [vaultProjects, setVaultProjects] = useState<StudioProject[]>(() => loadVaultProjects());
  const [sharedTracks, setSharedTracks] = useState<SharedTrackEntry[]>([]);
  const [activeProject, setActiveProject] = useState<StudioProject>(() => initialStarter);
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

  // Clean up legacy IndexedDB, suspend/pause audio cleanly on minimize/screen-lock/tab-switch,
  // and clear session-only buffers on browser close/refresh
  useEffect(() => {
    const idleId = window.setTimeout(() => {
      purgeLegacyIndexedDB();
    }, 300);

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
      globalAudio.stopAll();
      void audioHub.suspendContext();
      audioBufferMap.current.clear();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('pageshow', handlePageShow);
    window.addEventListener('beforeunload', handleSessionUnload);
    return () => {
      window.clearTimeout(idleId);
      if (justSavedTimerRef.current !== null) {
        window.clearTimeout(justSavedTimerRef.current);
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener('beforeunload', handleSessionUnload);
    };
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
    (proj: StudioProject) => {
      globalAudio.stopAll();
      audioHub.stopActivePlayback();
      const restored = JSON.parse(JSON.stringify(proj)) as StudioProject;
      restored.tracks = restored.tracks.map((tr) => ({
        ...tr,
        clips: tr.clips.map((clip) => {
          if (clip.peaks.length === 0 && clip.audioBlobId) {
            const buf = audioBufferMap.current.get(clip.audioBlobId);
            if (buf) {
              return { ...clip, peaks: computeWaveformPeaks(buf, 80) };
            }
          }
          return clip;
        }),
      }));
      setActiveProject(restored);
      setActiveMode('studio');
      showVaultToast(`Loaded "${restored.name}" in Multi-Track Studio.`);
    },
    [showVaultToast]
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
    const rendered = await renderProjectMixdown(proj, audioBufferMap.current);
    const wavBlob = encodeAudioBufferToWav(rendered);
    const safeName = (proj.name || 'infinitystudio-mix').replace(/[^a-z0-9-_]+/gi, '_');
    triggerBlobDownload(wavBlob, `${safeName}_mastered.wav`);
    void sendStudioNotification(
      'Export Complete',
      'Export Complete: Your studio master is ready!',
      'wav-export'
    );
  }, []);

  const resolveSharedBuffer = useCallback(async (entry: SharedTrackEntry): Promise<AudioBuffer | null> => {
    return audioBufferMap.current.get(entry.id) || null;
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
      const peaks = computeWaveformPeaks(decoded, 160);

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
      return { entry, buffer: decoded };
    },
    []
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
          peaks: entry.peaks.length > 0 ? entry.peaks : computeWaveformPeaks(buffer, 160),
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
  }, []);

  const handleClearAllLibraryTracks = useCallback(() => {
    globalAudio.stopAll();
    const removedIds = new Set(sharedTracks.map((t) => t.id));
    removedIds.forEach((id) => audioBufferMap.current.delete(id));
    setSharedTracks([]);
    if (removedIds.size > 0) {
      handleUpdateProject((proj) => ({
        ...proj,
        tracks: proj.tracks.map((tr) => ({
          ...tr,
          clips: tr.clips.filter((c) => !c.audioBlobId || !removedIds.has(c.audioBlobId)),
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
    <div className="min-h-screen w-full max-w-full overflow-x-hidden bg-[#0B0D11] text-[#F1F5F9] flex flex-col">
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
        className={`flex-1 flex flex-col w-full max-w-full overflow-x-hidden ${
          showMiniPlayer ? 'pb-24 sm:pb-20' : ''
        }`}
      >
        <div className={activeMode === 'studio' ? 'flex-1 flex flex-col min-w-0' : 'hidden'}>
          <StudioView
            project={activeProject}
            saveStatus="saved"
            justSaved={justSaved}
            audioBufferMap={audioBufferMap}
            sharedTracks={sharedTracks}
            isVisible={activeMode === 'studio' && !isAppHidden}
            onSaveChanges={handleQuickSaveProject}
            onResolveSharedBuffer={resolveSharedBuffer}
            onUpdateProject={handleUpdateProject}
            onRegisterAudioFile={registerAudioFileToLibrary}
          />
        </div>

        <div className={activeMode === 'stems' ? 'flex-1 flex flex-col min-w-0' : 'hidden'}>
          <StemMixerView
            project={activeProject}
            audioBufferMap={audioBufferMap}
            sharedTracks={sharedTracks}
            onResolveSharedBuffer={resolveSharedBuffer}
            isVisible={activeMode === 'stems' && !isAppHidden}
            onUpdateProject={handleUpdateProject}
            onRegisterAudioFile={registerAudioFileToLibrary}
            onSendBufferToDj={(buffer, name, bpm, blobId) => {
              setPendingDeckTrack({ buffer, name, bpm, targetDeck: 'A', blobId });
              setActiveMode('master-dj');
            }}
          />
        </div>

        <div className={activeMode === 'master-dj' ? 'flex-1 flex flex-col min-w-0' : 'hidden'}>
          <MasteringDjView
            project={activeProject}
            audioBufferMap={audioBufferMap}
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
            onLoadProjectInStudio={handleLoadVaultProject}
            onRenameProject={handleRenameVaultProject}
            onExportProjectWav={handleExportVaultProjectWav}
            onDeleteProject={handleDeleteVaultProject}
            onToggleNotifications={toggleNotifications}
            onTestNotification={triggerTestNotification}
          />
        </div>
      </main>

      <GlobalMiniPlayer activeMode={activeMode} onReturnToMode={handleChangeMode} />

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
            showMiniPlayer ? 'bottom-24 sm:bottom-20' : 'bottom-4'
          } right-4 z-50 rounded-lg bg-[#151820] border border-[#00E5FF]/50 px-3.5 py-2 text-xs font-semibold text-white shadow-xl`}
        >
          {vaultToast}
        </div>
      )}

      {!isOnline && (
        <div
          className={`fixed ${
            showMiniPlayer ? 'bottom-24 sm:bottom-20' : 'bottom-4'
          } left-4 z-50 rounded bg-amber-500/95 px-3 py-1.5 text-xs font-semibold text-[#0B0D11] shadow-lg`}
        >
          Offline Mode — Session audio engine active
        </div>
      )}
    </div>
  );
}
