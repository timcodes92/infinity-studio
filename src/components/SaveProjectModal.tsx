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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#05070B]/75 backdrop-blur-md p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl bg-[#0D111A]/95 backdrop-blur-2xl border border-white/10 shadow-[0_24px_64px_rgba(0,0,0,0.8)] overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between bg-white/[0.03]">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl bg-[#00E5FF]/15 border border-[#00E5FF]/40 flex items-center justify-center text-[#00E5FF] shadow-[0_0_14px_rgba(0,229,255,0.2)]">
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
            className="h-8 w-8 rounded-full bg-white/[0.05] border border-white/10 text-slate-400 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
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
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#07090E]/80 border border-white/15 focus:border-[#00E5FF] outline-none text-sm text-white placeholder:text-slate-500 transition-colors"
            />
          </div>

          <div className="grid grid-cols-3 gap-2 rounded-xl bg-[#07090E]/80 border border-white/10 p-3 text-center">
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

          <div className="rounded-xl bg-[#07090E]/70 border border-white/[0.08] px-3 py-2.5 text-[11px] text-slate-400 flex items-start gap-2">
            <Music2 className="w-3.5 h-3.5 text-[#FF2A5F] shrink-0 mt-0.5" />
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
                className="rounded border-white/20 bg-[#07090E] accent-[#00E5FF]"
              />
              <span>Save as a new separate project copy</span>
            </label>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-white/10 bg-white/[0.02] flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-full bg-white/[0.04] border border-white/10 text-xs font-semibold text-slate-300 hover:text-white cursor-pointer transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="px-5 py-2 rounded-full bg-gradient-to-r from-[#00E5FF] to-[#38BDF8] hover:brightness-110 text-[#07090E] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-all duration-200 active:scale-95 shadow-[0_0_18px_rgba(0,229,255,0.3)]"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Save to Projects Vault</span>
          </button>
        </div>
      </form>
    </div>
  );
};
