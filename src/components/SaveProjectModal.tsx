import React, { useEffect, useState } from 'react';
import { BookmarkPlus, Music2, Sparkles, X } from 'lucide-react';
import { StudioProject } from '../types/studio';

interface SaveProjectModalProps {
  isOpen: boolean;
  project: StudioProject;
  isAlreadyInVault: boolean;
  onClose: () => void;
  onConfirmSave: (projectName: string, saveAsNewCopy: boolean) => void;
}

export const SaveProjectModal: React.FC<SaveProjectModalProps> = ({
  isOpen,
  project,
  isAlreadyInVault,
  onClose,
  onConfirmSave,
}) => {
  const [name, setName] = useState(project.name);
  const [saveAsNewCopy, setSaveAsNewCopy] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setName(project.name || 'Untitled Studio Session');
      setSaveAsNewCopy(false);
    }
  }, [isOpen, project.name]);

  if (!isOpen) return null;

  const clipCount = project.tracks.reduce((acc, tr) => acc + tr.clips.length, 0);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onConfirmSave(name.trim() || 'Untitled Studio Session', saveAsNewCopy);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-xl bg-[#151820] border border-white/12 shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between bg-[#11141B]">
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-[#00E5FF]/15 border border-[#00E5FF]/40 flex items-center justify-center text-[#00E5FF]">
              <BookmarkPlus className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-display text-base font-bold text-white">Save Project to Vault</h3>
              <p className="text-[11px] text-slate-400">
                Lightweight JSON metadata saved locally — audio files stay session-only
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close save dialog"
            className="p-1.5 rounded bg-white/5 text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div>
            <label
              htmlFor="save-project-name"
              className="block text-xs font-semibold text-slate-300 mb-1.5"
            >
              Project Title
            </label>
            <input
              id="save-project-name"
              type="text"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Lagos Midnight Beat v2"
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/15 focus:border-[#00E5FF] outline-none text-sm text-white placeholder:text-slate-500"
            />
          </div>

          <div className="grid grid-cols-3 gap-2 rounded-lg bg-[#0B0D11] border border-white/[0.08] p-3 text-center">
            <div>
              <div className="text-[10px] font-mono-tabular uppercase text-slate-500">Tempo</div>
              <div className="text-xs font-mono-tabular font-bold text-[#00E5FF] mt-0.5">
                {project.bpm} BPM
              </div>
            </div>
            <div>
              <div className="text-[10px] font-mono-tabular uppercase text-slate-500">Key</div>
              <div className="text-xs font-mono-tabular font-bold text-white mt-0.5">
                {project.musicalKey} {project.musicalScale}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-mono-tabular uppercase text-slate-500">Tracks / Clips</div>
              <div className="text-xs font-mono-tabular font-bold text-slate-200 mt-0.5">
                {project.tracks.length} / {clipCount}
              </div>
            </div>
          </div>

          <div className="rounded-lg bg-[#0B0D11]/80 border border-white/[0.06] px-3 py-2 text-[11px] text-slate-400 flex items-start gap-2">
            <Music2 className="w-3.5 h-3.5 text-[#E12B38] shrink-0 mt-0.5" />
            <span>
              Saves track arrangement, Beat Maker step patterns, Vocal FX chains, Mastering rack ({project.mastering.preset}), and key/BPM.
            </span>
          </div>

          {isAlreadyInVault && (
            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={saveAsNewCopy}
                onChange={(e) => setSaveAsNewCopy(e.target.checked)}
                className="rounded border-white/20 bg-[#0B0D11] accent-[#00E5FF]"
              />
              <span>Save as a new separate project copy</span>
            </label>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-white/[0.08] bg-[#11141B] flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-lg bg-[#151820] border border-white/10 text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-[#00E5FF] hover:bg-[#33EBFF] text-[#0B0D11] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Save to Projects Vault</span>
          </button>
        </div>
      </form>
    </div>
  );
};
