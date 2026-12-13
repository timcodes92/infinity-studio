import React, { useEffect, useState } from 'react';
import { BookmarkPlus, Check, Music2, X } from 'lucide-react';
import { StudioProject } from '../types/studio';

interface SaveProjectModalProps {
  isOpen: boolean;
  project: StudioProject;
  isAlreadyInVault: boolean;
  isSignedIn: boolean;
  onClose: () => void;
  onConfirmSave: (projectName: string, saveAsNewCopy: boolean) => void;
}

export const SaveProjectModal: React.FC<SaveProjectModalProps> = ({
  isOpen,
  project,
  isAlreadyInVault,
  isSignedIn,
  onClose,
  onConfirmSave,
}) => {
  const [name, setName] = useState(project.name);
  const [saveAsNewCopy, setSaveAsNewCopy] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setName(project.name || 'Untitled Studio Session');
      setSaveAsNewCopy(isAlreadyInVault);
    }
  }, [isOpen, isAlreadyInVault, project.name]);

  if (!isOpen) return null;

  const clipCount = project.tracks.reduce((acc, tr) => acc + tr.clips.length, 0);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onConfirmSave(name.trim() || 'Untitled Studio Session', saveAsNewCopy);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl bg-[#0B0B10] border border-[#1E1E29] shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-[#1E1E29] bg-[#101018] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl bg-[#F12C4C]/15 border border-[#F12C4C]/35 flex items-center justify-center text-[#F12C4C]">
              <BookmarkPlus className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-display text-base font-bold text-white">
                {isAlreadyInVault ? 'Save As / Rename Project' : 'Save Project'}
              </h3>
              <p className="text-[11px] text-zinc-400">
                {isSignedIn
                  ? 'Saves full audio & edits to InfinityProjectsDB + Google Cloud'
                  : 'Saves full audio & edits to InfinityProjectsDB on this device'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close save dialog"
            className="h-8 w-8 rounded-lg bg-[#161620] border border-[#242432] text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div>
            <label
              htmlFor="save-project-name"
              className="block text-xs font-semibold text-zinc-300 mb-1.5"
            >
              Project Title
            </label>
            <input
              id="save-project-name"
              type="text"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Midnight Bongo Beat v2"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#040406] border border-[#222230] focus:border-[#F12C4C] outline-none text-sm text-white placeholder:text-zinc-600"
            />
          </div>

          <div className="grid grid-cols-3 gap-2 rounded-xl bg-[#101018] border border-[#1E1E29] p-3 text-center">
            <div>
              <div className="text-[10px] font-mono-tabular uppercase text-zinc-500">Tempo</div>
              <div className="text-xs font-mono-tabular font-bold text-[#00E5FF] mt-0.5">
                {project.bpm} BPM
              </div>
            </div>
            <div>
              <div className="text-[10px] font-mono-tabular uppercase text-zinc-500">Key</div>
              <div className="text-xs font-mono-tabular font-bold text-white mt-0.5">
                {project.musicalKey} {project.musicalScale}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-mono-tabular uppercase text-zinc-500">Tracks / Clips</div>
              <div className="text-xs font-mono-tabular font-bold text-zinc-200 mt-0.5">
                {project.tracks.length} / {clipCount}
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-[#101018] border border-[#1E1E29] px-3 py-2.5 text-[11px] text-zinc-400 flex items-start gap-2">
            <Music2 className="w-3.5 h-3.5 text-[#F12C4C] shrink-0 mt-0.5" />
            <span>
              Preserves Studio tracks &amp; audio, Beat Maker patterns, Vocal FX, AI 6-Stem mix, 110Hz Bass Boost, Master EQ &amp; Limiter ({project.mastering.preset}).
            </span>
          </div>

          {isAlreadyInVault && (
            <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={saveAsNewCopy}
                onChange={(e) => setSaveAsNewCopy(e.target.checked)}
                className="rounded border-[#26262E] bg-[#09090B] accent-[#F12C4C]"
              />
              <span>Save as a new separate copy</span>
            </label>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-[#26262E] bg-[#16161C] flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-[#1E1E26] border border-[#2D2D38] text-xs font-semibold text-zinc-300 hover:text-white cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="px-5 py-2 rounded-lg bg-[#F12C4C] hover:bg-[#ff3b5c] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <Check className="w-3.5 h-3.5" />
            <span>Save Project</span>
          </button>
        </div>
      </form>
    </div>
  );
};
