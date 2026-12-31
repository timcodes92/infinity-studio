import React, { useState } from 'react';
import { AudioLines, Download, Mic, Play, Square, Trash2 } from 'lucide-react';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';

export interface SavedRecordingItem {
  blobId: string;
  name: string;
  durationSec?: number;
  updatedAt: number;
  projectName?: string;
  trackName?: string;
  byteLength?: number;
}

interface SavedRecordingsPanelProps {
  recordings: SavedRecordingItem[];
  playingBlobId: string | null;
  onTogglePlay: (item: SavedRecordingItem) => void;
  onDownloadWav: (item: SavedRecordingItem) => void;
  onAddToStudio?: (item: SavedRecordingItem) => void;
  onDelete: (item: SavedRecordingItem) => void;
  compact?: boolean;
  title?: string;
  emptyHint?: string;
}

function formatDuration(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '--:--';
  const total = Math.max(0, Math.floor(sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatSavedTime(ts: number): string {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export const SavedRecordingsPanel: React.FC<SavedRecordingsPanelProps> = ({
  recordings,
  playingBlobId,
  onTogglePlay,
  onDownloadWav,
  onAddToStudio,
  onDelete,
  compact = false,
  title = 'Saved Recordings',
  emptyHint = 'Hit Record in Studio or Stems to capture vocals — every take you record appears right here.',
}) => {
  const [pendingDelete, setPendingDelete] = useState<SavedRecordingItem | null>(null);

  return (
    <div className={compact ? 'space-y-2 pt-2 border-t border-[#1E1E29]' : 'space-y-3'}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Mic className="w-4 h-4 text-[#F12C4C] shrink-0" />
          <h3 className={`font-display font-bold text-white truncate ${compact ? 'text-xs' : 'text-base'}`}>
            {title} ({recordings.length})
          </h3>
        </div>
        {!compact && (
          <span className="text-[11px] text-zinc-400 hidden sm:inline">
            Stored on this device — play, download .WAV, or load into Studio
          </span>
        )}
      </div>

      {recordings.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#2A2A34] bg-[#0D0D14] px-4 py-5 text-center space-y-1">
          <div className="text-xs font-semibold text-zinc-200">No Saved Recordings Yet</div>
          <p className="text-[11px] text-zinc-400 max-w-md mx-auto leading-relaxed">{emptyHint}</p>
        </div>
      ) : (
        <div className={compact ? 'grid grid-cols-1 md:grid-cols-2 gap-2' : 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5'}>
          {recordings.map((item) => {
            const isPlayingThis = playingBlobId === item.blobId;
            return (
              <div
                key={item.blobId}
                className={`rounded-xl border p-2.5 sm:p-3 flex items-center justify-between gap-2.5 min-w-0 transition-colors ${
                  isPlayingThis
                    ? 'bg-[#F12C4C]/10 border-[#F12C4C]/60'
                    : 'bg-[#0E0E15] border-[#1E1E29] hover:border-[#323244]'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => onTogglePlay(item)}
                    aria-label={isPlayingThis ? `Stop ${item.name}` : `Play ${item.name}`}
                    className={`h-9 w-9 rounded-lg flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                      isPlayingThis
                        ? 'bg-[#F12C4C] text-white'
                        : 'bg-[#18181D] border border-[#2D2D38] text-[#00E5FF] hover:border-[#00E5FF]'
                    }`}
                  >
                    {isPlayingThis ? <Square className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current" />}
                  </button>

                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white truncate">{item.name}</div>
                    <div className="font-mono-tabular text-[10px] text-zinc-400 flex items-center gap-1.5 flex-wrap mt-0.5">
                      <span>{formatDuration(item.durationSec)}</span>
                      {item.projectName && (
                        <>
                          <span>·</span>
                          <span className="truncate max-w-[110px] text-zinc-300">{item.projectName}</span>
                        </>
                      )}
                      {item.updatedAt > 0 && (
                        <>
                          <span>·</span>
                          <span>{formatSavedTime(item.updatedAt)}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {onAddToStudio && (
                    <button
                      type="button"
                      onClick={() => onAddToStudio(item)}
                      title="Add this recording to Studio"
                      aria-label={`Add ${item.name} to Studio`}
                      className="h-8 px-2 rounded-lg bg-[#18181D] border border-[#2D2D38] hover:border-[#00E5FF]/60 text-zinc-200 hover:text-[#00E5FF] text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <AudioLines className="w-3 h-3" />
                      <span className="hidden sm:inline">Studio</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onDownloadWav(item)}
                    title="Download recording as .WAV"
                    aria-label={`Download ${item.name} as WAV`}
                    className="h-8 w-8 rounded-lg bg-[#18181D] border border-[#2D2D38] hover:border-emerald-500/60 text-emerald-400 flex items-center justify-center cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingDelete(item)}
                    title="Delete recording"
                    aria-label={`Delete ${item.name}`}
                    className="h-8 w-8 rounded-lg bg-[#18181D] border border-[#2D2D38] hover:border-rose-500/60 text-zinc-400 hover:text-rose-400 flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDeleteModal
        isOpen={Boolean(pendingDelete)}
        title="Delete Recording?"
        itemName={pendingDelete?.name}
        message={
          pendingDelete
            ? `Are you sure you want to delete "${pendingDelete.name}" permanently?`
            : undefined
        }
        confirmLabel="Yes, Delete"
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) {
            onDelete(pendingDelete);
          }
        }}
      />
    </div>
  );
};
