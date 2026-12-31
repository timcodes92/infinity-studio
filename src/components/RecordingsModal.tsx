import React, { useEffect } from 'react';
import { Mic, X } from 'lucide-react';
import { SavedRecordingItem, SavedRecordingsPanel } from './SavedRecordingsPanel';

interface RecordingsModalProps {
  isOpen: boolean;
  recordings: SavedRecordingItem[];
  playingRecordingId: string | null;
  onClose: () => void;
  onTogglePlay: (item: SavedRecordingItem) => void;
  onDownloadWav: (item: SavedRecordingItem) => void;
  onAddToStudio: (item: SavedRecordingItem) => void;
  onDelete: (item: SavedRecordingItem) => void;
}

export const RecordingsModal: React.FC<RecordingsModalProps> = ({
  isOpen,
  recordings,
  playingRecordingId,
  onClose,
  onTogglePlay,
  onDownloadWav,
  onAddToStudio,
  onDelete,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="recordings-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[85vh] rounded-2xl bg-[#0B0B10] border border-[#1E1E29] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#1E1E29] bg-[#101018] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-9 w-9 rounded-xl bg-[#F12C4C]/15 border border-[#F12C4C]/35 flex items-center justify-center text-[#F12C4C] shrink-0">
              <Mic className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="recordings-modal-title"
                className="font-display text-sm sm:text-base font-bold text-white truncate"
              >
                Saved Recordings ({recordings.length})
              </h2>
              <p className="text-[11px] text-zinc-400 truncate">
                All your recorded vocal takes from Studio &amp; Stems
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close recordings panel"
            className="h-8 w-8 rounded-lg bg-[#161620] border border-[#242432] text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          <SavedRecordingsPanel
            recordings={recordings}
            playingBlobId={playingRecordingId}
            onTogglePlay={onTogglePlay}
            onDownloadWav={onDownloadWav}
            onAddToStudio={(item) => {
              onAddToStudio(item);
              onClose();
            }}
            onDelete={onDelete}
          />
        </div>
      </div>
    </div>
  );
};
