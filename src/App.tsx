import { useCallback, useEffect, useRef, useState } from 'react';
import { audioHub } from './audio/audioContext';
import { createStarterProject, createTrack, makeId } from './audio/defaultProject';
import { computeWaveformPeaks } from './audio/musicTheory';
import { analyzeChordsAndKey, detectBpmFromBuffer } from './audio/stemAnalyzer';
import { encodeAudioBufferToWav, renderProjectMixdown, triggerBlobDownload } from './audio/wavExporter';
import { Header } from './components/Header';
import { MasteringDjView } from './components/masterdj/MasteringDjView';
import { ProjectsModal } from './components/ProjectsModal';
import { StemMixerView } from './components/stems/StemMixerView';
import { StudioView } from './components/studio/StudioView';
import { useOnlineStatus } from './hooks/usePWAInstall';
import {
  deleteProjectFromDB,
  listProjectsFromDB,
  saveAudioBlobToDB,
  saveProjectToDB,
} from './storage/projectDB';
import { StudioMode, StudioProject } from './types/studio';

export default function App() {
  const [activeMode, setActiveMode] = useState<StudioMode>('studio');
  const [projects, setProjects] = useState<StudioProject[]>([]);
  const [activeProject, setActiveProject] = useState<StudioProject>(() => createStarterProject());
  const [isLoaded, setIsLoaded] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving'>('saved');
  const [projectsModalOpen, setProjectsModalOpen] = useState(false);
  const [pendingDeckTrack, setPendingDeckTrack] = useState<{
    buffer: AudioBuffer;
    name: string;
    bpm: number;
  } | null>(null);

  const audioBufferMap = useRef<Map<string, AudioBuffer>>(new Map());
  const quickImportInputRef = useRef<HTMLInputElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const [isExportingDrawer, setIsExportingDrawer] = useState(false);
  const isOnline = useOnlineStatus();

  // Load projects from IndexedDB on initial mount
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const stored = await listProjectsFromDB();
        if (cancelled) return;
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

  const handleCreateProject = async () => {
    const num = projects.length + 1;
    const fresh = createStarterProject(`Studio Session ${String(num).padStart(2, '0')}`);
    await saveProjectToDB(fresh);
    setProjects((prev) => [fresh, ...prev]);
    setActiveProject(fresh);
    setProjectsModalOpen(false);
  };

  const handleDuplicateProject = async (source: StudioProject) => {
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
    await deleteProjectFromDB(id);
    setProjects((prev) => {
      const remaining = prev.filter((p) => p.id !== id);
      if (activeProject.id === id && remaining.length > 0) {
        setActiveProject(remaining[0]);
      }
      return remaining;
    });
  };

  const handleQuickImportAudio = async (file: File) => {
    const ctx = audioHub.getContext();
    const ab = await file.arrayBuffer();
    const decoded = await ctx.decodeAudioData(ab);
    const cleanName = file.name.replace(/\.[^.]+$/, '');

    if (activeMode === 'stems') {
      const blobId = makeId('stem');
      await saveAudioBlobToDB(blobId, file, file.name);
      const bpm = detectBpmFromBuffer(decoded);
      const { key, scale, chords } = analyzeChordsAndKey(decoded, bpm);
      handleUpdateProject((prev) => ({
        ...prev,
        stemData: {
          ...prev.stemData,
          trackName: cleanName,
          audioBlobId: blobId,
          detectedBpm: bpm,
          detectedKey: key,
          detectedScale: scale,
          chords,
        },
      }));
    } else if (activeMode === 'master-dj') {
      const bpm = detectBpmFromBuffer(decoded);
      setPendingDeckTrack({ buffer: decoded, name: cleanName, bpm });
    } else {
      const blobId = makeId('imp');
      await saveAudioBlobToDB(blobId, file, file.name);
      audioBufferMap.current.set(blobId, decoded);
      const newTrack = createTrack('audio', activeProject.tracks.length, cleanName);
      newTrack.armed = false;
      newTrack.clips = [
        {
          id: makeId('clp'),
          name: file.name,
          startSec: 0,
          offsetSec: 0,
          durationSec: decoded.duration,
          sourceDurationSec: decoded.duration,
          audioBlobId: blobId,
          peaks: computeWaveformPeaks(decoded, 160),
        },
      ];
      handleUpdateProject((prev) => ({
        ...prev,
        tracks: [...prev.tracks, newTrack],
      }));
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

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-hidden bg-[#0B0D11] text-[#F1F5F9] flex flex-col">
      <Header
        activeMode={activeMode}
        isExporting={isExportingDrawer}
        onChangeMode={setActiveMode}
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

      <main className="flex-1 w-full max-w-full overflow-x-hidden">
        {activeMode === 'studio' && (
          <StudioView
            project={activeProject}
            saveStatus={saveStatus}
            audioBufferMap={audioBufferMap}
            onUpdateProject={handleUpdateProject}
          />
        )}

        {activeMode === 'stems' && (
          <StemMixerView
            project={activeProject}
            onUpdateProject={handleUpdateProject}
            onSendBufferToDj={(buffer, name, bpm) => {
              setPendingDeckTrack({ buffer, name, bpm });
              setActiveMode('master-dj');
            }}
          />
        )}

        {activeMode === 'master-dj' && (
          <MasteringDjView
            project={activeProject}
            audioBufferMap={audioBufferMap}
            pendingDeckTrack={pendingDeckTrack}
            onClearPendingDeckTrack={() => setPendingDeckTrack(null)}
            onUpdateProject={handleUpdateProject}
          />
        )}
      </main>

      <ProjectsModal
        isOpen={projectsModalOpen}
        projects={projects}
        activeProjectId={activeProject.id}
        onClose={() => setProjectsModalOpen(false)}
        onSelectProject={(proj) => setActiveProject(proj)}
        onCreateProject={handleCreateProject}
        onDuplicateProject={handleDuplicateProject}
        onDeleteProject={handleDeleteProject}
      />

      {!isOnline && (
        <div className="fixed bottom-4 left-4 z-50 rounded bg-amber-500/95 px-3 py-1.5 text-xs font-semibold text-[#0B0D11] shadow-lg">
          Offline Mode — Local IndexedDB studio active
        </div>
      )}
    </div>
  );
}
