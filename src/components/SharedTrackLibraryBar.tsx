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
    <section className="border-b border-white/[0.08] bg-[#0E1117] px-3 sm:px-4 lg:px-6 py-2.5 w-full max-w-full overflow-x-hidden">
      <div className="max-w-[1440px] mx-auto w-full space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Library className="w-4 h-4 text-[#00E5FF] shrink-0" />
            <span className="font-display text-xs sm:text-sm font-bold text-white truncate">
              Shared Track Library
            </span>
            <span className="font-mono-tabular text-[11px] text-slate-400 bg-[#151820] border border-white/10 rounded px-1.5 py-0.5 shrink-0">
              {tracks.length} {tracks.length === 1 ? 'track' : 'tracks'}
            </span>
            <span className="hidden lg:inline text-[11px] text-slate-500">
              Session-only memory · Drag any song card into Studio Lanes, Stem Waveform, or DJ Decks A/B
            </span>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="inline-flex items-center rounded bg-[#151820] border border-white/10 p-0.5 text-[11px]">
              <span className="px-1.5 text-slate-400 font-mono-tabular">Target:</span>
              <button
                type="button"
                onClick={() => setTargetDeck('A')}
                className={`px-2 py-0.5 rounded-xs font-mono-tabular font-bold cursor-pointer ${
                  targetDeck === 'A'
                    ? 'bg-[#00E5FF] text-[#0B0D11]'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Deck A
              </button>
              <button
                type="button"
                onClick={() => setTargetDeck('B')}
                className={`px-2 py-0.5 rounded-xs font-mono-tabular font-bold cursor-pointer ${
                  targetDeck === 'B'
                    ? 'bg-[#E12B38] text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Deck B
              </button>
            </div>

            <button
              type="button"
              disabled={isUploading}
              onClick={() => fileRef.current?.click()}
              className="px-2.5 py-1.5 rounded bg-[#00E5FF] hover:bg-[#33EBFF] disabled:opacity-50 text-[#0B0D11] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{isUploading ? 'Importing...' : 'Import to Library'}</span>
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
                  title="Clear all imported tracks from session memory"
                  className="px-2.5 py-1.5 rounded bg-[#E12B38]/15 hover:bg-[#E12B38]/30 border border-[#E12B38]/45 text-xs font-semibold text-[#FF7B85] hover:text-white inline-flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear All</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCollapsed((v) => !v)}
                  aria-label={collapsed ? 'Expand shared track library' : 'Collapse shared track library'}
                  className="p-1.5 rounded bg-[#151820] border border-white/10 text-slate-300 hover:text-white cursor-pointer"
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
              return (
              <div
                key={entry.id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData(SHARED_TRACK_MIME, entry.id);
                  e.dataTransfer.setData('text/plain', entry.id);
                  e.dataTransfer.effectAllowed = 'copy';
                  setDraggingSharedTrack(entry);
                }}
                onDragEnd={() => {
                  setDraggingSharedTrack(null);
                }}
                title="Drag card into Studio Track Lane, 6-Stem Isolator, or DJ Deck A / B"
                className={`bg-[#151820] border rounded-md p-2.5 flex flex-col justify-between gap-2 min-w-0 cursor-grab active:cursor-grabbing transition-all select-none ${
                  isBeingDragged
                    ? 'border-[#00E5FF] opacity-65 ring-1 ring-[#00E5FF]/60 shadow-[0_0_14px_rgba(0,229,255,0.25)]'
                    : 'border-white/[0.08] hover:border-white/25'
                }`}
              >
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="flex items-start gap-1.5 min-w-0">
                    <GripVertical className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white truncate">{entry.name}</div>
                      <div className="font-mono-tabular text-[10px] text-slate-400 mt-0.5 flex items-center gap-1.5 flex-wrap">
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
                    title="Remove from Shared Library"
                    aria-label={`Remove ${entry.name}`}
                    className="p-1 text-slate-500 hover:text-[#E12B38] shrink-0 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() => void onAddToStudio(entry)}
                    className={`px-2 py-1 rounded text-[11px] font-semibold inline-flex items-center gap-1 border transition-colors cursor-pointer ${
                      activeMode === 'studio'
                        ? 'bg-[#E12B38]/15 border-[#E12B38]/50 text-white hover:bg-[#E12B38]/30'
                        : 'bg-[#0B0D11] border-white/10 text-slate-200 hover:border-[#E12B38]/50'
                    }`}
                  >
                    <AudioLines className="w-3 h-3 text-[#E12B38]" />
                    <span>Add to Studio</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void onSplitStems(entry)}
                    className={`px-2 py-1 rounded text-[11px] font-semibold inline-flex items-center gap-1 border transition-colors cursor-pointer ${
                      activeMode === 'stems'
                        ? 'bg-[#00E5FF]/15 border-[#00E5FF]/50 text-[#00E5FF] hover:bg-[#00E5FF]/25'
                        : 'bg-[#0B0D11] border-white/10 text-slate-200 hover:border-[#00E5FF]/50'
                    }`}
                  >
                    <Layers className="w-3 h-3 text-[#00E5FF]" />
                    <span>Split Stems</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void onLoadToDjDeck(entry, targetDeck)}
                    className={`px-2 py-1 rounded text-[11px] font-semibold inline-flex items-center gap-1 border transition-colors cursor-pointer ${
                      activeMode === 'master-dj'
                        ? 'bg-amber-500/15 border-amber-400/50 text-amber-300 hover:bg-amber-500/25'
                        : 'bg-[#0B0D11] border-white/10 text-slate-200 hover:border-amber-400/50'
                    }`}
                  >
                    <Disc3 className="w-3 h-3 text-amber-400" />
                    <span>Load to DJ Deck {targetDeck}</span>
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
