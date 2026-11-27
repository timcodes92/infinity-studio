import React from 'react';
import { Copy, FolderPlus, Music2, Trash2, X } from 'lucide-react';
import { StudioProject } from '../types/studio';

interface ProjectsModalProps {
  isOpen: boolean;
  projects: StudioProject[];
  activeProjectId: string;
  onClose: () => void;
  onSelectProject: (project: StudioProject) => void;
  onCreateProject: () => void;
  onDuplicateProject: (project: StudioProject) => void;
  onDeleteProject: (id: string) => void;
}

export const ProjectsModal: React.FC<ProjectsModalProps> = ({
  isOpen,
  projects,
  activeProjectId,
  onClose,
  onSelectProject,
  onCreateProject,
  onDuplicateProject,
  onDeleteProject,
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-3 sm:p-4">
      <div className="w-full max-w-2xl rounded-lg bg-[#151820] border border-white/12 shadow-2xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-2.5">
          <div className="min-w-0">
            <h2 className="font-display text-base font-bold text-white">Session Studio Projects</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Fast in-memory studio workspace · cleared cleanly on browser close or refresh
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onCreateProject}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#00E5FF] text-[#0B0D11] text-xs font-bold hover:bg-[#33EBFF] transition-colors cursor-pointer"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              <span>New Session</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white cursor-pointer"
              aria-label="Close projects modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="max-h-[60vh] overflow-y-auto divide-y divide-white/[0.06]">
          {projects.map((p) => {
            const isActive = p.id === activeProjectId;
            return (
              <div
                key={p.id}
                className={`px-4 sm:px-5 py-3.5 flex items-center justify-between gap-2.5 sm:gap-4 transition-colors ${
                  isActive ? 'bg-[#00E5FF]/[0.06]' : 'hover:bg-white/[0.03]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectProject(p);
                    onClose();
                  }}
                  className="flex items-center gap-3 text-left min-w-0 flex-1 cursor-pointer"
                >
                  <div className="h-9 w-9 rounded bg-[#0B0D11] border border-white/10 flex items-center justify-center shrink-0">
                    <Music2 className={`w-4 h-4 ${isActive ? 'text-[#00E5FF]' : 'text-slate-400'}`} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-white truncate">
                      {p.name} {isActive && <span className="text-[#00E5FF] text-xs font-normal">(Open)</span>}
                    </div>
                    <div className="text-xs text-slate-400 font-mono-tabular flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                      <span>{p.bpm} BPM</span>
                      <span>·</span>
                      <span>
                        {p.musicalKey} {p.musicalScale}
                      </span>
                      <span>·</span>
                      <span>{p.tracks.length} tracks</span>
                      <span>·</span>
                      <span>{new Date(p.updatedAt).toLocaleDateString()}</span>
                    </div>
                  </div>
                </button>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onDuplicateProject(p)}
                    title="Duplicate Project"
                    className="p-2 rounded bg-[#0B0D11] border border-white/10 text-slate-300 hover:text-white hover:border-white/25 transition-colors cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                  {projects.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onDeleteProject(p.id)}
                      title="Delete Project"
                      className="p-2 rounded bg-[#0B0D11] border border-white/10 text-slate-400 hover:text-[#E12B38] hover:border-[#E12B38]/40 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
