import React, { useRef, useState } from 'react';
import { AudioLines, ChevronDown, ChevronUp, Disc3, GripVertical, Layers, Library, Trash2, Upload } from 'lucide-react';
import {
  setDraggingSharedTrack,
  SHARED_TRACK_MIME,
  useDraggingSharedTrack,
} from '../audio/dragTrackStore';
import { SharedTrackEntry, StudioMode } from '../types/studio';

interface SharedTrackLibraryBarProps {
  tracks: SharedTrackEntry[];
  activeMode: StudioMode;
  onUploadFile: (file: File) => Promise<void> | void;
  onAddToStudio: (entry: SharedTrackEntry) => Promise<void> | void;
  onSplitStems: (entry: SharedTrackEntry) => Promise<void> | void;
  onLoadToDjDeck: (entry: SharedTrackEntry, deck: 'A' | 'B') => Promise<void> | void;
  onRemoveTrack: (id: string) => void;
  onClearAll: () => void;
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export const SharedTrackLibraryBar: React.FC<SharedTrackLibraryBarProps> = React.memo(({
  tracks,
  activeMode,
  onUploadFile,
  onAddToStudio,
  onSplitStems,
  onLoadToDjDeck,
  onRemoveTrack,
  onClearAll,
}) => {
  const [targetDeck, setTargetDeck] = useState<'A' | 'B'>('A');
  const [collapsed, setCollapsed] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const draggingTrack = useDraggingSharedTrack();

  const handleFilePick = async (file: File) => {
    setIsUploading(true);
    try {
      await onUploadFile(file);
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <section className="relative z-10 border-b border-[#26262E] bg-[#0D0D11] px-3 sm:px-4 lg:px-6 py-2.5 w-full max-w-full overflow-x-clip">
      <div className="max-w-[1440px] mx-auto w-full space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Library className="w-4 h-4 text-[#00E5FF] shrink-0" />
            <span className="font-display text-xs sm:text-sm font-bold text-white truncate">
              Audio Crate
            </span>
            <span className="font-mono-tabular text-[11px] text-zinc-400 shrink-0">
              · {tracks.length} {tracks.length === 1 ? 'track' : 'tracks'}
            </span>
            <span className="hidden lg:inline text-[11px] text-zinc-500">
              · Import songs or beats here to load into Studio, AI Stems, or DJ Decks
            </span>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="inline-flex items-center rounded-lg bg-[#141418] border border-[#26262E] p-0.5 text-[11px]">
              <span className="px-2 text-zinc-400 font-mono-tabular">DJ:</span>
              <button
                type="button"
                onClick={() => setTargetDeck('A')}
                className={`px-2 py-0.5 rounded-md font-mono-tabular font-bold transition-colors cursor-pointer ${
                  targetDeck === 'A'
                    ? 'bg-[#00E5FF] text-[#09090B]'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                Deck A
              </button>
              <button
                type="button"
                onClick={() => setTargetDeck('B')}
                className={`px-2 py-0.5 rounded-md font-mono-tabular font-bold transition-colors cursor-pointer ${
                  targetDeck === 'B'
                    ? 'bg-[#F12C4C] text-white'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                Deck B
              </button>
            </div>

            <button
              type="button"
              disabled={isUploading}
              onClick={() => fileRef.current?.click()}
              className="px-3 py-1.5 rounded-lg bg-[#1A1A22] border border-[#2D2D38] hover:border-[#00E5FF]/60 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-[#00E5FF]" />
              <span>{isUploading ? 'Importing...' : 'Import Audio'}</span>
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="audio/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFilePick(file);
                e.target.value = '';
              }}
            />

            {tracks.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={onClearAll}
                  title="Clear all imported tracks"
                  className="px-2.5 py-1.5 rounded-lg bg-[#1A1A22] border border-[#2D2D38] hover:border-[#F12C4C]/60 text-xs font-semibold text-zinc-300 hover:text-[#F12C4C] inline-flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCollapsed((v) => !v)}
                  aria-label={collapsed ? 'Expand audio crate' : 'Collapse audio crate'}
                  className="h-8 w-8 rounded-lg bg-[#1A1A22] border border-[#2D2D38] text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer"
                >
                  {collapsed ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
                </button>
              </>
            )}
          </div>
        </div>

        {!collapsed && tracks.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
            {tracks.map((entry) => {
              const isBeingDragged = draggingTrack?.id === entry.id;
              const allowHtmlDrag =
                typeof window === 'undefined' || !window.matchMedia('(pointer: coarse)').matches;
              return (
                <div
                  key={entry.id}
                  draggable={allowHtmlDrag}
                  onDragStart={(e) => {
                    e.dataTransfer.setData(SHARED_TRACK_MIME, entry.id);
                    e.dataTransfer.setData('text/plain', entry.id);
                    e.dataTransfer.effectAllowed = 'copy';
                    setDraggingSharedTrack(entry);
                  }}
                  onDragEnd={() => {
                    setDraggingSharedTrack(null);
                  }}
                  className={`bg-[#141419] border rounded-xl p-3 flex flex-col justify-between gap-2 min-w-0 cursor-grab active:cursor-grabbing select-none transition-colors ${
                    isBeingDragged
                      ? 'border-[#00E5FF] opacity-65'
                      : 'border-[#26262E] hover:border-[#3A3A46]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="flex items-start gap-2 min-w-0">
                      <GripVertical className="w-3.5 h-3.5 text-zinc-500 shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-white truncate">{entry.name}</div>
                        <div className="font-mono-tabular text-[10px] text-zinc-400 mt-0.5 flex items-center gap-1.5 flex-wrap">
                          <span>{entry.bpm} BPM</span>
                          <span>·</span>
                          <span>
                            {entry.musicalKey} {entry.musicalScale}
                          </span>
                          <span>·</span>
                          <span>{formatDuration(entry.durationSec)}</span>
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemoveTrack(entry.id)}
                      aria-label={`Remove ${entry.name}`}
                      className="h-7 w-7 rounded-lg flex items-center justify-center text-zinc-500 hover:text-[#F12C4C] hover:bg-[#F12C4C]/10 shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => void onAddToStudio(entry)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 border cursor-pointer transition-colors ${
                        activeMode === 'studio'
                          ? 'bg-[#F12C4C]/15 border-[#F12C4C]/55 text-white'
                          : 'bg-[#1A1A22] border-[#2A2A34] text-zinc-300 hover:text-white'
                      }`}
                    >
                      <AudioLines className="w-3 h-3 text-[#F12C4C]" />
                      <span>Studio</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void onSplitStems(entry)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 border cursor-pointer transition-colors ${
                        activeMode === 'stems'
                          ? 'bg-[#00E5FF]/15 border-[#00E5FF]/55 text-[#00E5FF]'
                          : 'bg-[#1A1A22] border-[#2A2A34] text-zinc-300 hover:text-white'
                      }`}
                    >
                      <Layers className="w-3 h-3 text-[#00E5FF]" />
                      <span>Split Stems</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void onLoadToDjDeck(entry, targetDeck)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 border cursor-pointer transition-colors ${
                        activeMode === 'master-dj'
                          ? 'bg-[#10B981]/15 border-[#10B981]/55 text-[#10B981]'
                          : 'bg-[#1A1A22] border-[#2A2A34] text-zinc-300 hover:text-white'
                      }`}
                    >
                      <Disc3 className="w-3 h-3 text-[#10B981]" />
                      <span>Deck {targetDeck}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
});

SharedTrackLibraryBar.displayName = 'SharedTrackLibraryBar';
