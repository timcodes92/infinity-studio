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
import { ProjectsModal } from './components/ProjectsModal';
import { SharedTrackLibraryBar } from './components/SharedTrackLibraryBar';
import { StemMixerView } from './components/stems/StemMixerView';
import { StudioView } from './components/studio/StudioView';
import { useOnlineStatus } from './hooks/usePWAInstall';
import {
  deleteProjectFromDB,
  deleteSharedTrackFromDB,
  getAudioBlobFromDB,
  listProjectsFromDB,
  listSharedTracksFromDB,
  saveAudioBlobToDB,
  saveProjectToDB,
  saveSharedTrackToDB,
} from './storage/projectDB';
import { SharedTrackEntry, StudioMode, StudioProject } from './types/studio';

export default function App() {
  const [activeMode, setActiveMode] = useState<StudioMode>('studio');
  const [projects, setProjects] = useState<StudioProject[]>([]);
  const [sharedTracks, setSharedTracks] = useState<SharedTrackEntry[]>([]);
  const [activeProject, setActiveProject] = useState<StudioProject>(() => createStarterProject());
  const [isLoaded, setIsLoaded] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving'>('saved');
  const [projectsModalOpen, setProjectsModalOpen] = useState(false);
  const [pendingDeckTrack, setPendingDeckTrack] = useState<{
    buffer: AudioBuffer;
    name: string;
    bpm: number;
    targetDeck?: 'A' | 'B';
    blobId?: string;
  } | null>(null);

  const audioBufferMap = useRef<Map<string, AudioBuffer>>(new Map());
  const quickImportInputRef = useRef<HTMLInputElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const [isExportingDrawer, setIsExportingDrawer] = useState(false);
  const isOnline = useOnlineStatus();
  const miniSnapshot = useSyncExternalStore(globalAudio.subscribe, globalAudio.getSnapshot);

  // Load projects and shared track library from IndexedDB on initial mount
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const [stored, library] = await Promise.all([
          listProjectsFromDB(),
          listSharedTracksFromDB().catch(() => []),
        ]);
        if (cancelled) return;
        setSharedTracks(library);
        if (stored.length > 0) {
          setProjects(stored);
          setActiveProject(stored[0]);
        } else {
          const starter = createStarterProject();
          await saveProjectToDB(starter);
          if (!cancelled) {
            setProjects([starter]);
            setActiveProject(starter);
          }
        }
      } catch {
        const starter = createStarterProject();
        if (!cancelled) {
          setProjects([starter]);
          setActiveProject(starter);
        }
      } finally {
        if (!cancelled) setIsLoaded(true);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  // Sync active project's Mastering Rack settings to the live Master Bus
  useEffect(() => {
    audioHub.updateMastering(activeProject.mastering);
  }, [activeProject.mastering]);

  // Debounced IndexedDB Auto-Save
  const handleUpdateProject = useCallback((updater: (prev: StudioProject) => StudioProject) => {
    setSaveStatus('saving');
    setActiveProject((prev) => {
      const updated = { ...updater(prev), updatedAt: Date.now() };
      setProjects((list) => {
        const exists = list.some((p) => p.id === updated.id);
        return exists ? list.map((p) => (p.id === updated.id ? updated : p)) : [updated, ...list];
      });

      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        void saveProjectToDB(updated).then(() => setSaveStatus('saved'));
      }, 350);

      return updated;
    });
  }, []);

  const handleChangeMode = useCallback((mode: StudioMode) => {
    setActiveMode(mode);
  }, []);

  const handleCreateProject = async () => {
    globalAudio.stopAll();
    const num = projects.length + 1;
    const fresh = createStarterProject(`Studio Session ${String(num).padStart(2, '0')}`);
    await saveProjectToDB(fresh);
    setProjects((prev) => [fresh, ...prev]);
    setActiveProject(fresh);
    setProjectsModalOpen(false);
  };

  const handleDuplicateProject = async (source: StudioProject) => {
    globalAudio.stopAll();
    const copy: StudioProject = {
      ...JSON.parse(JSON.stringify(source)),
      id: makeId('proj'),
      name: `${source.name} (Copy)`,
      updatedAt: Date.now(),
    };
    await saveProjectToDB(copy);
    setProjects((prev) => [copy, ...prev]);
    setActiveProject(copy);
  };

  const handleDeleteProject = async (id: string) => {
    if (activeProject.id === id) {
      globalAudio.stopAll();
    }
    await deleteProjectFromDB(id);
    setProjects((prev) => {
      const remaining = prev.filter((p) => p.id !== id);
      if (activeProject.id === id && remaining.length > 0) {
        setActiveProject(remaining[0]);
      }
      return remaining;
    });
  };

  const resolveSharedBuffer = useCallback(async (entry: SharedTrackEntry): Promise<AudioBuffer | null> => {
    const cached = audioBufferMap.current.get(entry.id);
    if (cached) return cached;
    const rec = await getAudioBlobFromDB(entry.id);
    if (!rec) return null;
    const ctx = audioHub.getContext();
    const ab = await rec.blob.arrayBuffer();
    const decoded = await ctx.decodeAudioData(ab);
    audioBufferMap.current.set(entry.id, decoded);
    return decoded;
  }, []);

  const registerAudioFileToLibrary = useCallback(
    async (file: File): Promise<{ entry: SharedTrackEntry; buffer: AudioBuffer }> => {
      const ctx = audioHub.getContext();
      const ab = await file.arrayBuffer();
      const decoded = await ctx.decodeAudioData(ab);
      const blobId = makeId('lib');
      await saveAudioBlobToDB(blobId, file, file.name);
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
      await saveSharedTrackToDB(entry);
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
    setSharedTracks((prev) => prev.filter((t) => t.id !== id));
    void deleteSharedTrackFromDB(id);
  }, []);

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
    } finally {
      setIsExportingDrawer(false);
    }
  };

  if (!isLoaded) {
    return (
      <div className="min-h-screen bg-[#0B0D11] flex items-center justify-center">
        <div className="text-sm font-mono-tabular text-slate-400">Loading InfinityStudio...</div>
      </div>
    );
  }

  const currentTabOwner: PlaybackOwner =
    activeMode === 'studio' ? 'studio' : activeMode === 'stems' ? 'stems' : 'dj';
  const showMiniPlayer =
    Boolean(miniSnapshot.owner) &&
    miniSnapshot.owner !== currentTabOwner &&
    !miniSnapshot.dismissed;

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-hidden bg-[#0B0D11] text-[#F1F5F9] flex flex-col">
      <Header
        activeMode={activeMode}
        isExporting={isExportingDrawer}
        onChangeMode={handleChangeMode}
        onOpenProjects={() => setProjectsModalOpen(true)}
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
      />

      <main
        className={`flex-1 flex flex-col w-full max-w-full overflow-x-hidden ${
          showMiniPlayer ? 'pb-24 sm:pb-20' : ''
        }`}
      >
        <div className={activeMode === 'studio' ? 'flex-1 flex flex-col min-w-0' : 'hidden'}>
          <StudioView
            project={activeProject}
            saveStatus={saveStatus}
            audioBufferMap={audioBufferMap}
            sharedTracks={sharedTracks}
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
            isVisible={activeMode === 'stems'}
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
            isVisible={activeMode === 'master-dj'}
            onClearPendingDeckTrack={() => setPendingDeckTrack(null)}
            onUpdateProject={handleUpdateProject}
            onRegisterAudioFile={registerAudioFileToLibrary}
          />
        </div>
      </main>

      <GlobalMiniPlayer activeMode={activeMode} onReturnToMode={handleChangeMode} />

      <ProjectsModal
        isOpen={projectsModalOpen}
        projects={projects}
        activeProjectId={activeProject.id}
        onClose={() => setProjectsModalOpen(false)}
        onSelectProject={(proj) => {
          audioHub.stopActivePlayback();
          setActiveProject(proj);
        }}
        onCreateProject={handleCreateProject}
        onDuplicateProject={handleDuplicateProject}
        onDeleteProject={handleDeleteProject}
      />

      {!isOnline && (
        <div
          className={`fixed ${
            showMiniPlayer ? 'bottom-24 sm:bottom-20' : 'bottom-4'
          } left-4 z-50 rounded bg-amber-500/95 px-3 py-1.5 text-xs font-semibold text-[#0B0D11] shadow-lg`}
        >
          Offline Mode — Local IndexedDB studio active
        </div>
      )}
    </div>
  );
}
