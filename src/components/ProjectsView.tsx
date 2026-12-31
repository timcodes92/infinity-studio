import React, { useRef, useState } from 'react';
import {
  AudioLines,
  BookmarkPlus,
  CalendarClock,
  Check,
  Cloud,
  Download,
  Edit3,
  FileJson,
  FolderOpen,
  Layers,
  LogIn,
  LogOut,
  Music,
  Play,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { StudioProject } from '../types/studio';
import { triggerBlobDownload } from '../audio/wavExporter';
import { AuthErrorNotice } from './AuthErrorNotice';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { SavedRecordingItem, SavedRecordingsPanel } from './SavedRecordingsPanel';

interface ProjectsViewProps {
  vaultProjects: StudioProject[];
  activeProject: StudioProject;
  savedRecordings?: SavedRecordingItem[];
  playingRecordingId?: string | null;
  onTogglePlayRecording?: (item: SavedRecordingItem) => void;
  onDownloadRecordingWav?: (item: SavedRecordingItem) => void;
  onAddRecordingToStudio?: (item: SavedRecordingItem) => void;
  onDeleteRecording?: (item: SavedRecordingItem) => void;
  justSaved?: boolean;
  hasUnsavedChanges?: boolean;
  isSyncingCloud?: boolean;
  onSaveNow: () => void;
  onOpenSaveModal: () => void;
  onNewProject: () => void;
  onOpenStudio: () => void;
  onImportAudioClick: () => void;
  onImportProjectJson: (project: StudioProject) => void;
  onLoadProjectInStudio: (project: StudioProject) => void;
  onLoadProjectInStems?: (project: StudioProject) => void;
  onRenameProject: (id: string, newName: string) => void;
  onExportProjectWav: (project: StudioProject) => Promise<void>;
  onDeleteProject: (id: string) => void;
}

function formatSavedDate(ts: number): string {
  try {
    return new Date(ts).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return 'Recently';
  }
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  vaultProjects,
  activeProject,
  savedRecordings = [],
  playingRecordingId = null,
  onTogglePlayRecording,
  onDownloadRecordingWav,
  onAddRecordingToStudio,
  onDeleteRecording,
  justSaved = false,
  hasUnsavedChanges = false,
  isSyncingCloud = false,
  onSaveNow,
  onOpenSaveModal,
  onNewProject,
  onOpenStudio,
  onImportAudioClick,
  onImportProjectJson,
  onLoadProjectInStudio,
  onLoadProjectInStems,
  onRenameProject,
  onExportProjectWav,
  onDeleteProject,
}) => {
  const { user, isSigningIn, signInWithGoogle, signOutUser } = useAuth();
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [jsonImportError, setJsonImportError] = useState<string | null>(null);
  const [pendingDeleteProject, setPendingDeleteProject] = useState<StudioProject | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);

  const startRename = (proj: StudioProject) => {
    setRenamingId(proj.id);
    setRenameDraft(proj.name);
  };

  const commitRename = (id: string) => {
    const trimmed = renameDraft.trim();
    if (trimmed) {
      onRenameProject(id, trimmed);
    }
    setRenamingId(null);
    setRenameDraft('');
  };

  const handleExportCard = async (proj: StudioProject) => {
    setExportingId(proj.id);
    try {
      await onExportProjectWav(proj);
    } finally {
      setExportingId(null);
    }
  };

  const handleDownloadJson = (proj: StudioProject) => {
    const safeName = (proj.name || 'infinitystudio-project').replace(/[^a-z0-9-_]+/gi, '_');
    const blob = new Blob([JSON.stringify(proj, null, 2)], { type: 'application/json' });
    triggerBlobDownload(blob, `${safeName}.infinity.json`);
  };

  const handleJsonFile = async (file: File) => {
    setJsonImportError(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as StudioProject;
      if (!parsed || typeof parsed.name !== 'string' || !Array.isArray(parsed.tracks)) {
        setJsonImportError('Invalid project file. Select a valid .infinity.json export.');
        return;
      }
      onImportProjectJson(parsed);
    } catch {
      setJsonImportError('Could not read that project file.');
    }
  };

  const isCurrentActiveInVault = vaultProjects.some((p) => p.id === activeProject.id);

  return (
    <section className="relative z-10 flex-1 px-3 sm:px-4 lg:px-6 py-4 sm:py-6 w-full max-w-full overflow-x-clip">
      <div className="max-w-[1440px] mx-auto space-y-5">
        {/* BandLab-Style Start Here / Studio Launch Hero */}
        <div className="studio-panel rounded-2xl p-4 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-2 min-w-0">
            <div className="inline-flex items-center gap-2 text-[11px] font-mono-tabular uppercase tracking-wider text-[#00E5FF]">
              <span className="h-2 w-2 rounded-full bg-[#F12C4C] shadow-[0_0_8px_#F12C4C]" />
              <span>Start Here · BandLab × Moises Studio Hub</span>
            </div>
            <h1 className="font-display text-xl sm:text-2xl font-extrabold text-white tracking-tight">
              Create, Record, Separate Stems &amp; Save Your Music
            </h1>
            <p className="text-xs sm:text-sm text-zinc-400 max-w-2xl leading-relaxed">
              Start a new beat &amp; vocal session, import audio tracks, save your projects locally or to Google Cloud, and download mastered .WAV mixes anytime.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onNewProject}
              className="h-10 px-4 sm:px-5 rounded-xl artist-cta-gradient hover:brightness-110 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer transition-all"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              <span>+ New Project</span>
            </button>

            <button
              type="button"
              onClick={onOpenStudio}
              className="h-10 px-4 sm:px-5 rounded-xl bg-[#00E5FF] hover:bg-[#33ecff] shadow-[0_0_16px_rgba(0,229,255,0.25)] text-[#040406] text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer transition-all"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>Open Studio</span>
            </button>

            <button
              type="button"
              onClick={onImportAudioClick}
              className="h-10 px-4 rounded-xl bg-[#12121A] border border-[#242432] hover:border-[#00E5FF]/60 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors"
            >
              <Upload className="w-4 h-4 text-[#00E5FF]" />
              <span>Import Audio</span>
            </button>

            <button
              type="button"
              onClick={() => void handleExportCard(activeProject)}
              disabled={exportingId === activeProject.id}
              className="h-10 px-4 rounded-xl bg-[#12121A] border border-[#242432] hover:border-emerald-500/60 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors disabled:opacity-50"
            >
              <Download className="w-4 h-4 text-emerald-400" />
              <span>{exportingId === activeProject.id ? 'Rendering...' : 'Download .WAV'}</span>
            </button>
          </div>
        </div>

        {/* Dedicated Saved Recordings Section (Above the Fold) */}
        {onTogglePlayRecording && onDownloadRecordingWav && onDeleteRecording && (
          <div id="saved-recordings" className="scroll-mt-20">
            <SavedRecordingsPanel
              recordings={savedRecordings}
              playingBlobId={playingRecordingId}
              onTogglePlay={onTogglePlayRecording}
              onDownloadWav={onDownloadRecordingWav}
              onAddToStudio={onAddRecordingToStudio}
              onDelete={onDeleteRecording}
            />
          </div>
        )}

        {/* Google Account Cloud Sync Bar + Active Session Save Strip */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Active Session Card */}
          <div className="lg:col-span-7 studio-panel rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="h-10 w-10 rounded-xl bg-[#18181D] border border-[#2A2A34] flex items-center justify-center text-[#F12C4C] shrink-0">
                <AudioLines className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-white truncate">
                  Active Project: <span className="text-[#00E5FF]">{activeProject.name}</span>
                </div>
                <div className="text-[11px] font-mono-tabular text-zinc-400 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 mt-0.5">
                  <span>{activeProject.bpm} BPM</span>
                  <span>·</span>
                  <span>
                    {activeProject.musicalKey} {activeProject.musicalScale}
                  </span>
                  <span>·</span>
                  <span>{activeProject.tracks.length} tracks</span>
                  <span>·</span>
                  <span className={isCurrentActiveInVault && !hasUnsavedChanges ? 'text-emerald-400' : 'text-amber-400'}>
                    {isCurrentActiveInVault && !hasUnsavedChanges ? 'All Edits Saved' : 'Unsaved Edits'}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <button
                type="button"
                onClick={onSaveNow}
                title={`Save tracks, recordings, beats, stems & EQ into "${activeProject.name}"`}
                className={`h-9 px-3.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  justSaved
                    ? 'bg-emerald-500 text-black'
                    : 'bg-[#F12C4C] hover:bg-[#ff3b5c] text-white'
                }`}
              >
                {justSaved ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>Saved!</span>
                  </>
                ) : (
                  <>
                    <BookmarkPlus className="w-3.5 h-3.5" />
                    <span>{isCurrentActiveInVault && hasUnsavedChanges ? 'Save Updates' : 'Save Project'}</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={onOpenSaveModal}
                title="Save as a separate new project copy"
                className="h-9 px-3 rounded-lg bg-[#18181D] border border-[#2D2D38] hover:border-zinc-500 text-zinc-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5 text-[#00E5FF]" />
                <span>Save As Copy...</span>
              </button>
            </div>
          </div>

          {/* Google Account Sync Card */}
          <div className="lg:col-span-5 studio-panel rounded-2xl p-4 flex flex-col justify-center gap-2.5">
            {user ? (
              <div className="flex items-center justify-between gap-2.5 w-full min-w-0">
                <div className="flex items-center gap-3 min-w-0">
                  {user.photoURL ? (
                    <img
                      src={user.photoURL}
                      alt={user.displayName || 'Artist'}
                      className="w-10 h-10 rounded-xl object-cover shrink-0 border border-[#2D2D38]"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-xl bg-[#F12C4C] text-white font-bold flex items-center justify-center shrink-0">
                      {(user.displayName || user.email || 'A')[0].toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white truncate">
                      {user.displayName || 'Google Artist'}
                    </div>
                    <div className="text-[11px] text-zinc-400 truncate">{user.email}</div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-[11px] font-mono-tabular text-emerald-400 inline-flex items-center gap-1">
                    <Cloud className="w-3.5 h-3.5" />
                    <span>{isSyncingCloud ? 'Syncing...' : 'Synced'}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void signOutUser()}
                    title="Sign Out"
                    aria-label="Sign Out"
                    className="h-8 w-8 rounded-lg bg-[#18181D] border border-[#2D2D38] hover:border-rose-500/50 text-zinc-300 hover:text-white inline-flex items-center justify-center cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3 w-full">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-white">Sign in with Google</div>
                  <div className="text-[11px] text-zinc-400 truncate">
                    Keep your real artist profile &amp; projects backed up online
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isSigningIn}
                  onClick={() => void signInWithGoogle()}
                  className="h-9 px-3.5 rounded-lg bg-white hover:bg-zinc-100 text-[#09090B] text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-60"
                >
                  <LogIn className="w-3.5 h-3.5 text-[#F12C4C]" />
                  <span>{isSigningIn ? 'Signing in...' : 'Google Sign In'}</span>
                </button>
              </div>
            )}

            <AuthErrorNotice />
          </div>
        </div>

        {/* Projects Section Header + Backup Import/Export */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex items-center gap-2">
            <FolderOpen className="w-4 h-4 text-[#F12C4C]" />
            <h2 className="font-display text-base font-bold text-white">
              My Projects ({vaultProjects.length})
            </h2>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => jsonInputRef.current?.click()}
              className="h-8 px-3 rounded-lg bg-[#18181D] border border-[#26262E] hover:border-[#00E5FF]/50 text-xs font-semibold text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <FileJson className="w-3.5 h-3.5 text-[#00E5FF]" />
              <span>Import Project (.json)</span>
            </button>
            <input
              ref={jsonInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleJsonFile(file);
                e.target.value = '';
              }}
            />
          </div>
        </div>

        {jsonImportError && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/35 px-4 py-2.5 text-xs text-rose-300 flex items-center justify-between">
            <span>{jsonImportError}</span>
            <button
              type="button"
              onClick={() => setJsonImportError(null)}
              className="text-rose-200 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Saved Project Cards */}
        {vaultProjects.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#2A2A34] bg-[#111115] p-8 sm:p-12 text-center space-y-4">
            <div className="mx-auto h-12 w-12 rounded-xl bg-[#18181D] border border-[#2A2A34] flex items-center justify-center text-[#F12C4C]">
              <FolderOpen className="w-6 h-6" />
            </div>
            <div className="max-w-md mx-auto space-y-1.5">
              <h3 className="font-display text-base font-bold text-white">No Saved Projects Yet</h3>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Click <strong className="text-white">+ New Project</strong> to create a song, or save your current active studio session so you can reopen and download it anytime.
              </p>
            </div>
            <div className="flex items-center justify-center gap-2.5 flex-wrap">
              <button
                type="button"
                onClick={onNewProject}
                className="h-9 px-4 rounded-lg bg-[#F12C4C] hover:bg-[#ff3b5c] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>+ New Project</span>
              </button>
              <button
                type="button"
                onClick={onSaveNow}
                className="h-9 px-4 rounded-lg bg-[#18181D] border border-[#2D2D38] hover:border-[#00E5FF]/50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <BookmarkPlus className="w-4 h-4 text-[#00E5FF]" />
                <span>Save &ldquo;{activeProject.name}&rdquo;</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {vaultProjects.map((proj) => {
              const isActive = proj.id === activeProject.id;
              const isRenaming = renamingId === proj.id;
              const isExporting = exportingId === proj.id;
              const totalClips = proj.tracks.reduce((sum, tr) => sum + tr.clips.length, 0);
              const vocalTakeCount = proj.tracks
                .filter((tr) => tr.type === 'mic')
                .reduce((sum, tr) => sum + tr.clips.filter((c) => Boolean(c.audioBlobId)).length, 0);
              const audioTrackCount = proj.tracks
                .filter((tr) => tr.type === 'audio')
                .reduce((sum, tr) => sum + tr.clips.filter((c) => Boolean(c.audioBlobId)).length, 0);
              const hasStemSong = Boolean(proj.stemData?.audioBlobId);
              const stemTrackName = proj.stemData?.trackName;
              const contentParts: string[] = [];
              if (vocalTakeCount > 0) {
                contentParts.push(`${vocalTakeCount} vocal ${vocalTakeCount === 1 ? 'take' : 'takes'}`);
              }
              if (audioTrackCount > 0) {
                contentParts.push(`${audioTrackCount} audio ${audioTrackCount === 1 ? 'song' : 'songs'}`);
              }
              if (hasStemSong) {
                contentParts.push(stemTrackName ? `Stems: ${stemTrackName}` : 'Stems song');
              }
              const hasRealAudio = contentParts.length > 0;

              return (
                <article
                  key={proj.id}
                  className={`studio-panel rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-4 transition-colors ${
                    isActive
                      ? 'border-[#F12C4C]/75'
                      : 'hover:border-[#323244]'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      {isRenaming ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            commitRename(proj.id);
                          }}
                          className="flex-1 flex items-center gap-1.5"
                        >
                          <input
                            type="text"
                            autoFocus
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') {
                                setRenamingId(null);
                                setRenameDraft('');
                              }
                            }}
                            className="flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-[#09090B] border border-[#F12C4C] text-sm font-semibold text-white outline-none"
                          />
                          <button
                            type="submit"
                            aria-label="Save project name"
                            className="h-8 w-8 rounded-lg bg-[#F12C4C] text-white flex items-center justify-center shrink-0 cursor-pointer"
                          >
                            <Check className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenamingId(null)}
                            aria-label="Cancel rename"
                            className="h-8 w-8 rounded-lg bg-[#18181D] border border-[#2D2D38] text-zinc-400 hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </form>
                      ) : (
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="font-display text-base font-bold text-white truncate">
                              {proj.name}
                            </h3>
                            {isActive && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-mono-tabular font-bold text-[#00E5FF]">
                                <span className="h-1.5 w-1.5 rounded-full bg-[#00E5FF]" />
                                ACTIVE
                              </span>
                            )}
                          </div>
                          <div className="mt-1 flex items-center gap-1.5 text-[11px] text-zinc-400 font-mono-tabular">
                            <CalendarClock className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                            <span>Saved {formatSavedDate(proj.updatedAt)}</span>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-3 gap-2 rounded-xl bg-[#16161C] border border-[#26262E] p-3">
                      <div>
                        <div className="text-[10px] font-mono-tabular uppercase text-zinc-500">BPM</div>
                        <div className="text-xs font-mono-tabular font-bold text-[#00E5FF] mt-0.5">
                          {proj.bpm}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] font-mono-tabular uppercase text-zinc-500 flex items-center gap-1">
                          <Music className="w-2.5 h-2.5" />
                          <span>Key</span>
                        </div>
                        <div className="text-xs font-mono-tabular font-bold text-white mt-0.5 truncate">
                          {proj.musicalKey} {proj.musicalScale}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] font-mono-tabular uppercase text-zinc-500 flex items-center gap-1">
                          <Layers className="w-2.5 h-2.5" />
                          <span>Tracks</span>
                        </div>
                        <div className="text-xs font-mono-tabular font-bold text-zinc-200 mt-0.5">
                          {proj.tracks.length} ({totalClips} clips)
                        </div>
                      </div>
                    </div>
                    <div className="text-[11px] font-mono-tabular flex flex-wrap items-center gap-x-2 gap-y-1">
                      {hasRealAudio ? (
                        <span className="text-emerald-400 truncate">
                          {contentParts.join(' · ')}
                        </span>
                      ) : (
                        <span className="text-zinc-500">Sample beat only</span>
                      )}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-[#26262E] grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => onLoadProjectInStudio(proj)}
                      className={`${
                        hasStemSong && onLoadProjectInStems ? '' : 'col-span-2'
                      } h-9 px-3 rounded-lg bg-[#F12C4C] hover:bg-[#ff3b5c] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors`}
                    >
                      <AudioLines className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">Open in Studio</span>
                    </button>

                    {hasStemSong && onLoadProjectInStems && (
                      <button
                        type="button"
                        onClick={() => onLoadProjectInStems(proj)}
                        className="h-9 px-3 rounded-lg bg-[#00E5FF] hover:bg-[#33ecff] text-[#040406] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <Layers className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">Open in Stems</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isExporting}
                      onClick={() => void handleExportCard(proj)}
                      className="h-9 px-3 rounded-lg bg-[#18181D] border border-[#2D2D38] hover:border-emerald-500/60 text-zinc-200 hover:text-emerald-300 text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5 text-emerald-400" />
                      <span>{isExporting ? 'Rendering...' : 'Download .WAV'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDownloadJson(proj)}
                      className="h-9 px-3 rounded-lg bg-[#18181D] border border-[#2D2D38] hover:border-[#00E5FF]/60 text-zinc-200 hover:text-[#00E5FF] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <FileJson className="w-3.5 h-3.5 text-[#00E5FF]" />
                      <span>Export .JSON</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => startRename(proj)}
                      className="h-8 px-3 rounded-lg bg-[#18181D] border border-[#26262E] text-zinc-300 hover:text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5 text-[#00E5FF]" />
                      <span>Rename</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPendingDeleteProject(proj)}
                      className="h-8 px-3 rounded-lg bg-[#18181D] border border-[#26262E] hover:border-rose-500/50 text-zinc-400 hover:text-rose-300 text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      <ConfirmDeleteModal
        isOpen={Boolean(pendingDeleteProject)}
        title="Delete Project?"
        itemName={pendingDeleteProject?.name}
        message={
          pendingDeleteProject
            ? `Are you sure you want to delete "${pendingDeleteProject.name}" from your Projects Vault?`
            : undefined
        }
        confirmLabel="Yes, Delete"
        onCancel={() => setPendingDeleteProject(null)}
        onConfirm={() => {
          if (pendingDeleteProject) {
            onDeleteProject(pendingDeleteProject.id);
          }
        }}
      />
    </section>
  );
};
