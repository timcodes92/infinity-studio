import React, { useState } from 'react';
import {
  AudioLines,
  Bell,
  BellRing,
  BookmarkPlus,
  CalendarClock,
  Check,
  Download,
  Edit3,
  FolderHeart,
  Layers,
  Music,
  Plus,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { StudioProject } from '../types/studio';
import { StudioNotificationPermission } from '../utils/studioNotifications';

interface ProjectsViewProps {
  vaultProjects: StudioProject[];
  activeProject: StudioProject;
  justSaved?: boolean;
  notificationsEnabled: boolean;
  notificationPermission: StudioNotificationPermission;
  notificationFeedback: string | null;
  onSaveNow: () => void;
  onOpenSaveModal: () => void;
  onNewBlankSession: () => void;
  onLoadProjectInStudio: (project: StudioProject) => void;
  onRenameProject: (id: string, newName: string) => void;
  onExportProjectWav: (project: StudioProject) => Promise<void>;
  onDeleteProject: (id: string) => void;
  onToggleNotifications: () => Promise<void>;
  onTestNotification: () => Promise<void>;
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
  justSaved = false,
  notificationsEnabled,
  notificationPermission,
  notificationFeedback,
  onSaveNow,
  onOpenSaveModal,
  onNewBlankSession,
  onLoadProjectInStudio,
  onRenameProject,
  onExportProjectWav,
  onDeleteProject,
  onToggleNotifications,
  onTestNotification,
}) => {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [exportingId, setExportingId] = useState<string | null>(null);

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

  const isCurrentActiveInVault = vaultProjects.some((p) => p.id === activeProject.id);

  return (
    <section className="flex-1 bg-[#0B0D11] px-3 sm:px-4 lg:px-6 py-5 sm:py-7 w-full max-w-full overflow-x-hidden">
      <div className="max-w-[1440px] mx-auto space-y-6">
        {/* Vault Header */}
        <div className="rounded-xl bg-[#11141B] border border-white/[0.08] p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <div className="h-9 w-9 rounded-lg bg-[#00E5FF]/15 border border-[#00E5FF]/40 flex items-center justify-center text-[#00E5FF] shrink-0">
                <FolderHeart className="w-5 h-5" />
              </div>
              <div>
                <h1 className="font-display text-lg sm:text-xl font-bold text-white tracking-tight">
                  Saved Projects Vault
                </h1>
                <p className="text-xs text-slate-400">
                  Arrangements, BPM, Musical Key, Beat Maker patterns, Vocal FX, and Mastering presets stored as lightweight JSON.
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onSaveNow}
              className={`px-4 py-2 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                justSaved
                  ? 'bg-emerald-400 text-[#0B0D11]'
                  : 'bg-[#00E5FF] hover:bg-[#33EBFF] text-[#0B0D11]'
              }`}
            >
              {justSaved ? (
                <>
                  <Check className="w-4 h-4" />
                  <span>✓ Saved!</span>
                </>
              ) : (
                <>
                  <BookmarkPlus className="w-4 h-4" />
                  <span>Save Current Project</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onOpenSaveModal}
              className="px-3.5 py-2 rounded-lg bg-[#151820] border border-white/12 hover:border-[#00E5FF]/45 text-slate-200 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Edit3 className="w-3.5 h-3.5 text-[#00E5FF]" />
              <span>Save Copy As...</span>
            </button>

            <button
              type="button"
              onClick={onNewBlankSession}
              className="px-3.5 py-2 rounded-lg bg-[#151820] border border-white/12 hover:border-white/25 text-slate-200 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Plus className="w-4 h-4 text-[#E12B38]" />
              <span>New Blank Session</span>
            </button>

            <button
              type="button"
              onClick={() => void onToggleNotifications()}
              className={`px-3.5 py-2 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                notificationsEnabled
                  ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-300 hover:bg-emerald-500/25'
                  : 'bg-[#151820] border-white/12 text-slate-200 hover:border-[#00E5FF]/50'
              }`}
            >
              {notificationsEnabled ? (
                <BellRing className="w-3.5 h-3.5 text-emerald-300" />
              ) : (
                <Bell className="w-3.5 h-3.5 text-amber-400" />
              )}
              <span>{notificationsEnabled ? 'Notifications On' : 'Enable Notifications'}</span>
            </button>

            <button
              type="button"
              onClick={() => void onTestNotification()}
              className="px-3 py-2 rounded-lg bg-[#151820] border border-white/12 hover:border-[#00E5FF]/45 text-slate-300 hover:text-[#00E5FF] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Test Notification</span>
            </button>
          </div>
        </div>

        {/* Notification Status / Feedback Banner */}
        {(notificationFeedback || notificationPermission === 'denied') && (
          <div className="rounded-lg bg-[#151820] border border-[#00E5FF]/30 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-slate-200">
            <div className="flex items-center gap-2">
              <BellRing className="w-4 h-4 text-[#00E5FF] shrink-0" />
              <span>
                {notificationFeedback ||
                  'Browser notifications are currently blocked. Enable them in your browser site permissions to receive Save & Export alerts.'}
              </span>
            </div>
          </div>
        )}

        {/* Active Unsaved Session Banner */}
        <div className="rounded-xl bg-[#151820]/80 border border-white/[0.08] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="h-2.5 w-2.5 rounded-full bg-[#00E5FF] shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white truncate">
                Active Studio Session: <span className="text-[#00E5FF]">{activeProject.name}</span>
              </div>
              <div className="text-[11px] font-mono-tabular text-slate-400 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                <span>{activeProject.bpm} BPM</span>
                <span>
                  {activeProject.musicalKey} {activeProject.musicalScale}
                </span>
                <span>{activeProject.tracks.length} tracks</span>
                <span>
                  {isCurrentActiveInVault ? 'Linked to Vault' : 'Not saved to Vault yet'}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onSaveNow}
            className={`px-3 py-1.5 rounded-md border text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
              justSaved
                ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                : 'bg-[#E12B38]/15 border-[#E12B38]/45 hover:bg-[#E12B38]/25 text-white'
            }`}
          >
            {justSaved ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-300" />
                <span>✓ Saved!</span>
              </>
            ) : (
              <>
                <BookmarkPlus className="w-3.5 h-3.5 text-[#E12B38]" />
                <span>{isCurrentActiveInVault ? 'Save Changes' : 'Save Session Now'}</span>
              </>
            )}
          </button>
        </div>

        {/* Vault Project Cards Grid */}
        {vaultProjects.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/15 bg-[#11141B]/60 p-8 sm:p-12 text-center space-y-4">
            <div className="mx-auto h-12 w-12 rounded-xl bg-[#151820] border border-white/10 flex items-center justify-center text-[#00E5FF]">
              <FolderHeart className="w-6 h-6" />
            </div>
            <div className="max-w-md mx-auto space-y-1.5">
              <h2 className="font-display text-base font-bold text-white">
                Your Projects Vault is Empty
              </h2>
              <p className="text-xs text-slate-400 leading-relaxed">
                Click <strong className="text-white">Save Project</strong> in the top bar anytime to store your track arrangement, Beat Maker patterns, Vocal FX, Key, BPM, and Mastering rack cleanly in local storage.
              </p>
            </div>
            <div>
              <button
                type="button"
                onClick={onSaveNow}
                className="px-4 py-2 rounded-lg bg-[#00E5FF] hover:bg-[#33EBFF] text-[#0B0D11] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <BookmarkPlus className="w-4 h-4" />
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

              return (
                <article
                  key={proj.id}
                  className={`rounded-xl bg-[#151820] border p-4 sm:p-5 flex flex-col justify-between gap-4 transition-colors ${
                    isActive
                      ? 'border-[#00E5FF]/60 shadow-[0_0_24px_rgba(0,229,255,0.08)]'
                      : 'border-white/[0.08] hover:border-white/20'
                  }`}
                >
                  {/* Card Top: Title + Rename */}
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
                            className="flex-1 min-w-0 px-2.5 py-1.5 rounded bg-[#0B0D11] border border-[#00E5FF] text-sm font-semibold text-white outline-none"
                          />
                          <button
                            type="submit"
                            aria-label="Save project name"
                            className="h-8 w-8 rounded bg-[#00E5FF] text-[#0B0D11] flex items-center justify-center shrink-0 cursor-pointer"
                          >
                            <Check className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenamingId(null)}
                            aria-label="Cancel rename"
                            className="h-8 w-8 rounded bg-[#0B0D11] border border-white/10 text-slate-400 hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </form>
                      ) : (
                        <>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h3 className="font-display text-base font-bold text-white truncate">
                                {proj.name}
                              </h3>
                              {isActive && (
                                <span className="px-1.5 py-0.5 rounded bg-[#00E5FF]/15 border border-[#00E5FF]/40 text-[10px] font-mono-tabular font-bold text-[#00E5FF]">
                                  ACTIVE
                                </span>
                              )}
                            </div>
                            <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-400 font-mono-tabular">
                              <CalendarClock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                              <span>Saved {formatSavedDate(proj.updatedAt)}</span>
                            </div>
                          </div>
                        </>
                      )}
                    </div>

                    {/* Metadata Grid: BPM, Key, Track Count */}
                    <div className="grid grid-cols-3 gap-2 rounded-lg bg-[#0B0D11] border border-white/[0.06] p-2.5">
                      <div>
                        <div className="text-[10px] font-mono-tabular uppercase text-slate-500">
                          BPM
                        </div>
                        <div className="text-xs font-mono-tabular font-bold text-[#00E5FF] mt-0.5">
                          {proj.bpm}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] font-mono-tabular uppercase text-slate-500 flex items-center gap-1">
                          <Music className="w-2.5 h-2.5" />
                          <span>Key</span>
                        </div>
                        <div className="text-xs font-mono-tabular font-bold text-white mt-0.5 truncate">
                          {proj.musicalKey} {proj.musicalScale}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] font-mono-tabular uppercase text-slate-500 flex items-center gap-1">
                          <Layers className="w-2.5 h-2.5" />
                          <span>Tracks</span>
                        </div>
                        <div className="text-xs font-mono-tabular font-bold text-slate-200 mt-0.5">
                          {proj.tracks.length} ({totalClips} clips)
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span>Mastering Preset: <strong className="text-slate-200 capitalize">{proj.mastering.preset}</strong></span>
                      <span className="truncate max-w-[160px] text-slate-500">
                        {proj.stemData.trackName}
                      </span>
                    </div>
                  </div>

                  {/* Card Actions: Open / Load, Rename, Export .WAV, Delete */}
                  <div className="pt-3 border-t border-white/[0.08] grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => onLoadProjectInStudio(proj)}
                      className="col-span-2 px-3 py-2 rounded-lg bg-[#E12B38] hover:bg-[#f03846] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <AudioLines className="w-3.5 h-3.5" />
                      <span>Open / Load in Studio</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => startRename(proj)}
                      className="px-2.5 py-2 rounded-lg bg-[#0B0D11] border border-white/10 hover:border-white/25 text-slate-200 hover:text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Edit3 className="w-3.5 h-3.5 text-[#00E5FF]" />
                      <span>Rename</span>
                    </button>

                    <button
                      type="button"
                      disabled={isExporting}
                      onClick={() => void handleExportCard(proj)}
                      className="px-2.5 py-2 rounded-lg bg-[#0B0D11] border border-white/10 hover:border-[#00E5FF]/45 text-slate-200 hover:text-[#00E5FF] text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer transition-colors"
                    >
                      <Download className="w-3.5 h-3.5 text-emerald-400" />
                      <span>{isExporting ? 'Exporting...' : 'Export .WAV'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onDeleteProject(proj.id)}
                      className="col-span-2 px-2.5 py-1.5 rounded-lg bg-[#0B0D11]/80 border border-white/[0.06] hover:border-rose-500/50 hover:bg-rose-500/10 text-slate-400 hover:text-rose-300 text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete Project</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};
