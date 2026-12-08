import React, { useRef, useSyncExternalStore } from 'react';
import { ArrowUpRight, Pause, Play, Radio, X } from 'lucide-react';
import { globalAudio, PlaybackOwner } from '../audio/globalAudioManager';
import { StudioMode } from '../types/studio';

interface GlobalMiniPlayerProps {
  activeMode: StudioMode;
  onReturnToMode: (mode: StudioMode) => void;
}

function ownerToMode(owner: PlaybackOwner): StudioMode {
  if (owner === 'studio') return 'studio';
  if (owner === 'stems') return 'stems';
  return 'master-dj';
}

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export const GlobalMiniPlayer: React.FC<GlobalMiniPlayerProps> = ({
  activeMode,
  onReturnToMode,
}) => {
  const snapshot = useSyncExternalStore(globalAudio.subscribe, globalAudio.getSnapshot);
  const trackBarRef = useRef<HTMLDivElement | null>(null);

  const currentTabOwner: PlaybackOwner | null =
    activeMode === 'studio'
      ? 'studio'
      : activeMode === 'stems'
      ? 'stems'
      : activeMode === 'master-dj'
      ? 'dj'
      : null;

  if (!snapshot.owner || snapshot.owner === currentTabOwner || snapshot.dismissed) {
    return null;
  }

  const targetMode = ownerToMode(snapshot.owner);
  const duration = Math.max(0.01, snapshot.durationSec || 1);
  const pct = Math.max(0, Math.min(100, (snapshot.currentSec / duration) * 100));

  const beginScrub = (clientX: number) => {
    const el = trackBarRef.current;
    if (!el || !snapshot.onSeek) return;
    const seekAtClientX = (cx: number) => {
      const rect = el.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (cx - rect.left) / Math.max(1, rect.width)));
      snapshot.onSeek?.(ratio * duration);
    };

    seekAtClientX(clientX);

    const onMove = (ev: PointerEvent) => {
      seekAtClientX(ev.clientX);
    };
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      seekAtClientX(ev.clientX);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  return (
    <div className="fixed bottom-16 md:bottom-0 left-0 right-0 z-40 border-t border-[#26262E] bg-[#111115] px-3 sm:px-5 py-2.5 w-full max-w-full">
      <div className="max-w-[1440px] mx-auto flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 min-w-0">
        <div className="flex items-center justify-between gap-2.5 min-w-0 sm:w-64 lg:w-72 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => snapshot.onTogglePlay?.()}
              aria-label={snapshot.isPlaying ? 'Pause background audio' : 'Play background audio'}
              className="h-9 w-9 rounded-full bg-[#F12C4C] hover:bg-[#ff3b5c] text-white flex items-center justify-center shrink-0 cursor-pointer"
            >
              {snapshot.isPlaying ? (
                <Pause className="w-4 h-4" />
              ) : (
                <Play className="w-4 h-4 fill-current" />
              )}
            </button>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-[10px] font-mono-tabular uppercase tracking-wider text-[#00E5FF]">
                <Radio className={`w-3 h-3 shrink-0 ${snapshot.isPlaying ? 'animate-pulse text-[#F12C4C]' : ''}`} />
                <span className="truncate">{snapshot.subtitle}</span>
              </div>
              <div className="text-xs font-semibold text-white truncate">
                {snapshot.title || 'Active Session Audio'}
              </div>
            </div>
          </div>

          <div className="flex sm:hidden items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onReturnToMode(targetMode)}
              className="px-3 py-1.5 rounded-lg bg-[#1A1A22] border border-[#2D2D38] text-[11px] font-semibold text-[#00E5FF] inline-flex items-center gap-1 cursor-pointer"
            >
              <span>{snapshot.returnLabel}</span>
              <ArrowUpRight className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => globalAudio.stopAll()}
              aria-label="Stop and close mini player"
              className="h-8 w-8 rounded-lg bg-[#1A1A22] border border-[#2D2D38] text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2.5 flex-1 min-w-0">
          <span className="font-mono-tabular text-[11px] text-zinc-300 w-10 text-right shrink-0">
            {formatTime(snapshot.currentSec)}
          </span>
          <div
            ref={trackBarRef}
            role="slider"
            aria-label="Background playback progress"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(snapshot.currentSec)}
            onPointerDown={(e) => {
              e.preventDefault();
              beginScrub(e.clientX);
            }}
            className="flex-1 h-4 flex items-center cursor-ew-resize touch-none select-none"
          >
            <div className="w-full h-1.5 rounded-full bg-[#26262E] relative overflow-visible">
              <div
                style={{ width: `${pct}%` }}
                className="h-full rounded-full bg-gradient-to-r from-[#F12C4C] to-[#00E5FF] pointer-events-none"
              />
              <div
                style={{ left: `${pct}%` }}
                className="absolute top-1/2 -translate-y-1/2 -ml-1.5 w-3.5 h-3.5 rounded-full bg-white ring-2 ring-[#00E5FF] pointer-events-none"
              />
            </div>
          </div>
          <span className="font-mono-tabular text-[11px] text-zinc-400 w-10 shrink-0">
            {formatTime(duration)}
          </span>
        </div>

        <div className="hidden sm:flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onReturnToMode(targetMode)}
            className="px-3 py-1.5 rounded-lg bg-[#1A1A22] border border-[#2D2D38] hover:border-[#00E5FF]/50 text-xs font-semibold text-[#00E5FF] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <span>{snapshot.returnLabel}</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => globalAudio.stopAll()}
            title="Stop Background Audio"
            aria-label="Stop and close mini player"
            className="h-8 w-8 rounded-lg bg-[#1A1A22] border border-[#2D2D38] text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
