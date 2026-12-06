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
    <section className="relative z-10 flex-1 px-3 sm:px-4 lg:px-6 py-5 sm:py-7 w-full max-w-full overflow-x-hidden">
      <div className="max-w-[1440px] mx-auto space-y-6">
        {/* Vault Header */}
        <div className="rounded-2xl bg-white/[0.03] backdrop-blur-xl border border-white/10 shadow-[0_12px_36px_rgba(0,0,0,0.45)] p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-3 flex-wrap">
              <div className="h-10 w-10 rounded-xl bg-[#00E5FF]/15 border border-[#00E5FF]/40 flex items-center justify-center text-[#00E5FF] shrink-0 shadow-[0_0_16px_rgba(0,229,255,0.2)]">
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
              className={`px-4 py-2 rounded-full text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-all duration-200 active:scale-95 ${
                justSaved
                  ? 'bg-gradient-to-r from-emerald-400 to-teal-300 text-[#07090E] shadow-[0_0_18px_rgba(52,211,153,0.4)]'
                  : 'bg-gradient-to-r from-[#00E5FF] to-[#38BDF8] hover:brightness-110 text-[#07090E] shadow-[0_0_18px_rgba(0,229,255,0.3)]'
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
              className="px-4 py-2 rounded-full bg-white/[0.04] border border-white/10 hover:border-[#00E5FF]/45 text-slate-200 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-all duration-200 active:scale-95"
            >
              <Edit3 className="w-3.5 h-3.5 text-[#00E5FF]" />
              <span>Save Copy As...</span>
            </button>

            <button
              type="button"
              onClick={onNewBlankSession}
              className="px-4 py-2 rounded-full bg-white/[0.04] border border-white/10 hover:border-white/25 text-slate-200 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-all duration-200 active:scale-95"
            >
              <Plus className="w-4 h-4 text-[#FF2A5F]" />
              <span>New Blank Session</span>
            </button>

            <button
              type="button"
              onClick={() => void onToggleNotifications()}
              className={`px-4 py-2 rounded-full border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-all duration-200 active:scale-95 ${
                notificationsEnabled
                  ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-300 hover:bg-emerald-500/25 shadow-[0_0_14px_rgba(52,211,153,0.18)]'
                  : 'bg-white/[0.04] border-white/10 text-slate-200 hover:border-[#00E5FF]/50'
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
              className="px-3.5 py-2 rounded-full bg-white/[0.04] border border-white/10 hover:border-[#00E5FF]/45 text-slate-300 hover:text-[#00E5FF] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-all duration-200 active:scale-95"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Test Notification</span>
            </button>
          </div>
        </div>

        {/* Notification Status / Feedback Banner */}
        {(notificationFeedback || notificationPermission === 'denied') && (
          <div className="rounded-2xl bg-white/[0.03] backdrop-blur-xl border border-[#00E5FF]/35 px-4 py-3 flex items-center justify-between gap-3 text-xs text-slate-200">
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
        <div className="rounded-2xl bg-white/[0.03] backdrop-blur-xl border border-white/10 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="h-2.5 w-2.5 rounded-full bg-[#00E5FF] shrink-0 shadow-[0_0_10px_#00E5FF]" />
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
            className={`px-3.5 py-1.5 rounded-full border text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-all duration-200 active:scale-95 ${
              justSaved
                ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                : 'bg-[#FF2A5F]/15 border-[#FF2A5F]/45 hover:bg-[#FF2A5F]/25 text-white'
            }`}
          >
            {justSaved ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-300" />
                <span>✓ Saved!</span>
              </>
            ) : (
              <>
                <BookmarkPlus className="w-3.5 h-3.5 text-[#FF2A5F]" />
                <span>{isCurrentActiveInVault ? 'Save Changes' : 'Save Session Now'}</span>
              </>
            )}
          </button>
        </div>

        {/* Vault Project Cards Grid */}
        {vaultProjects.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/15 bg-white/[0.02] backdrop-blur-xl p-8 sm:p-12 text-center space-y-4">
            <div className="mx-auto h-12 w-12 rounded-2xl bg-white/[0.04] border border-white/10 flex items-center justify-center text-[#00E5FF]">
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
                className="px-5 py-2 rounded-full bg-gradient-to-r from-[#00E5FF] to-[#38BDF8] hover:brightness-110 text-[#07090E] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-all duration-200 active:scale-95 shadow-[0_0_18px_rgba(0,229,255,0.3)]"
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
                  className={`rounded-2xl bg-white/[0.03] backdrop-blur-xl border p-4 sm:p-5 flex flex-col justify-between gap-4 transition-all duration-200 ${
                    isActive
                      ? 'border-[#00E5FF]/55 shadow-[0_12px_36px_rgba(0,0,0,0.45),0_0_24px_rgba(0,229,255,0.14)]'
                      : 'border-white/10 hover:border-white/25 hover:bg-white/[0.04] shadow-[0_10px_28px_rgba(0,0,0,0.4)]'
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
                            className="flex-1 min-w-0 px-3 py-1.5 rounded-xl bg-[#07090E]/80 border border-[#00E5FF] text-sm font-semibold text-white outline-none"
                          />
                          <button
                            type="submit"
                            aria-label="Save project name"
                            className="h-8 w-8 rounded-full bg-[#00E5FF] text-[#07090E] flex items-center justify-center shrink-0 cursor-pointer"
                          >
                            <Check className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenamingId(null)}
                            aria-label="Cancel rename"
                            className="h-8 w-8 rounded-full bg-[#07090E]/80 border border-white/10 text-slate-400 hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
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
                                <span className="px-2 py-0.5 rounded-full bg-[#00E5FF]/15 border border-[#00E5FF]/40 text-[10px] font-mono-tabular font-bold text-[#00E5FF]">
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
                    <div className="grid grid-cols-3 gap-2 rounded-xl bg-[#07090E]/75 border border-white/10 p-3">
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
                  <div className="pt-3 border-t border-white/10 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => onLoadProjectInStudio(proj)}
                      className="col-span-2 px-4 py-2 rounded-full bg-gradient-to-r from-[#FF2A5F] to-[#E11D48] hover:brightness-110 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all duration-200 active:scale-[0.98] shadow-[0_0_16px_rgba(255,42,95,0.28)]"
                    >
                      <AudioLines className="w-3.5 h-3.5" />
                      <span>Open / Load in Studio</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => startRename(proj)}
                      className="px-3 py-2 rounded-full bg-[#07090E]/75 border border-white/10 hover:border-white/25 text-slate-200 hover:text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all duration-200 active:scale-95"
                    >
                      <Edit3 className="w-3.5 h-3.5 text-[#00E5FF]" />
                      <span>Rename</span>
                    </button>

                    <button
                      type="button"
                      disabled={isExporting}
                      onClick={() => void handleExportCard(proj)}
                      className="px-3 py-2 rounded-full bg-[#07090E]/75 border border-white/10 hover:border-[#00E5FF]/45 text-slate-200 hover:text-[#00E5FF] text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer transition-all duration-200 active:scale-95"
                    >
                      <Download className="w-3.5 h-3.5 text-emerald-400" />
                      <span>{isExporting ? 'Exporting...' : 'Export .WAV'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onDeleteProject(proj.id)}
                      className="col-span-2 px-3 py-1.5 rounded-full bg-[#07090E]/60 border border-white/[0.08] hover:border-rose-500/50 hover:bg-rose-500/10 text-slate-400 hover:text-rose-300 text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all duration-200"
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
