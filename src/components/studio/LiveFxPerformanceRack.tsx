import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Layers, Lock, RotateCcw, Sparkles, Unlock, Wand2, Zap } from 'lucide-react';
import { audioHub } from '../../audio/audioContext';
import { SharedTrackEntry, StudioProject } from '../../types/studio';

interface LiveFxPerformanceRackProps {
  project: StudioProject;
  sharedTracks: SharedTrackEntry[];
  onGenerateHarmonicGroove: (sourceTrack?: SharedTrackEntry) => void;
  onExplodeTrackToStems?: (entry: SharedTrackEntry) => Promise<void>;
}

export const LiveFxPerformanceRack: React.FC<LiveFxPerformanceRackProps> = ({
  project,
  sharedTracks,
  onGenerateHarmonicGroove,
  onExplodeTrackToStems,
}) => {
  // Normalized pad coordinates: x in [0..1] (0.5 = flat/open), y in [0..1] (0 = dry)
  const [padPos, setPadPos] = useState<{ x: number; y: number }>({ x: 0.5, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [holdLatch, setHoldLatch] = useState(false);
  const [activeScene, setActiveScene] = useState<'flat' | 'subdrop' | 'radio' | 'dubecho' | null>('flat');
  const [isExploding, setIsExploding] = useState(false);
  const [selectedLibraryId, setSelectedLibraryId] = useState<string>(() => sharedTracks[0]?.id || '');
  const padRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (sharedTracks.length > 0 && !sharedTracks.some((t) => t.id === selectedLibraryId)) {
      setSelectedLibraryId(sharedTracks[0].id);
    }
  }, [sharedTracks, selectedLibraryId]);

  const applyXyToEngine = useCallback(
    (x: number, y: number) => {
      const clampedX = Math.max(0, Math.min(1, x));
      const clampedY = Math.max(0, Math.min(1, y));
      const beatSec = 60 / Math.max(40, project.bpm);
      const eighthDelay = Math.max(0.08, Math.min(0.65, beatSec * 0.5));

      // Center deadzone [0.44..0.56] & dry bottom [y < 0.06] keeps audio 100% pure & unmodified
      const inCenter = clampedX >= 0.44 && clampedX <= 0.56;
      if (inCenter && clampedY < 0.06) {
        audioHub.resetPerformanceFx();
        return;
      }

      if (inCenter) {
        audioHub.setPerformanceFx({
          filterType: 'allpass',
          filterFreq: 18000,
          filterQ: 1.0,
          delayMix: clampedY * 0.65,
          delayTimeSec: eighthDelay,
        });
      } else if (clampedX < 0.44) {
        // Left side: smooth Lowpass sweep from 160Hz (far left) -> 12kHz (near center)
        const ratio = clampedX / 0.44;
        const freq = 160 * Math.pow(75, ratio);
        audioHub.setPerformanceFx({
          filterType: 'lowpass',
          filterFreq: freq,
          filterQ: 1.0 + clampedY * 5.0,
          delayMix: clampedY * 0.6,
          delayTimeSec: eighthDelay,
        });
      } else {
        // Right side: crisp Highpass sweep from 120Hz (near center) -> 3.6kHz (far right)
        const ratio = (clampedX - 0.56) / 0.44;
        const freq = 120 * Math.pow(30, ratio);
        audioHub.setPerformanceFx({
          filterType: 'highpass',
          filterFreq: freq,
          filterQ: 1.0 + clampedY * 5.0,
          delayMix: clampedY * 0.6,
          delayTimeSec: eighthDelay,
        });
      }
    },
    [project.bpm]
  );

  // Cleanly reset Master Live FX if component unmounts so audio never stays filtered unintentionally
  useEffect(() => {
    return () => {
      audioHub.resetPerformanceFx();
    };
  }, []);

  const updateFromClientPos = useCallback(
    (clientX: number, clientY: number) => {
      const el = padRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const x = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      const y = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / Math.max(1, rect.height)));
      setPadPos({ x, y });
      setActiveScene(null);
      applyXyToEngine(x, y);
    },
    [applyXyToEngine]
  );

  const resetFlat = useCallback(() => {
    setPadPos({ x: 0.5, y: 0 });
    setActiveScene('flat');
    audioHub.resetPerformanceFx();
  }, []);

  const triggerScene = (scene: 'flat' | 'subdrop' | 'radio' | 'dubecho') => {
    if (scene === 'flat') {
      resetFlat();
      return;
    }
    setHoldLatch(true);
    setActiveScene(scene);
    if (scene === 'subdrop') {
      setPadPos({ x: 0.14, y: 0.3 });
      applyXyToEngine(0.14, 0.3);
    } else if (scene === 'radio') {
      setPadPos({ x: 0.8, y: 0.22 });
      applyXyToEngine(0.8, 0.22);
    } else if (scene === 'dubecho') {
      setPadPos({ x: 0.5, y: 0.72 });
      applyXyToEngine(0.5, 0.72);
    }
  };

  const selectedLibraryEntry = sharedTracks.find((t) => t.id === selectedLibraryId) || sharedTracks[0];

  const handleExplodeClick = async () => {
    if (!selectedLibraryEntry || !onExplodeTrackToStems) return;
    setIsExploding(true);
    try {
      await onExplodeTrackToStems(selectedLibraryEntry);
    } finally {
      setIsExploding(false);
    }
  };

  const filterBadgeText =
    padPos.x < 0.44
      ? `LPF ${Math.round(160 * Math.pow(75, padPos.x / 0.44))} Hz`
      : padPos.x > 0.56
        ? `HPF ${Math.round(120 * Math.pow(30, (padPos.x - 0.56) / 0.44))} Hz`
        : 'CLEAN BYPASS';

  return (
    <div className="p-3 sm:p-4 grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Left 7 Cols: Interactive XY Performance Remix Pad */}
      <div className="lg:col-span-7 bg-[#16161C] border border-[#26262E] rounded-2xl p-3.5 sm:p-4 space-y-3 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap min-w-0">
            <Zap className="w-4 h-4 text-[#00E5FF] shrink-0" />
            <span className="font-display text-xs sm:text-sm font-bold text-white">
              Infinity Live FX Performance XY Pad
            </span>
            <span className="font-mono-tabular text-[10px] text-[#00E5FF] whitespace-nowrap">
              · {filterBadgeText} · ECHO {Math.round(padPos.y * 100)}%
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setHoldLatch((v) => !v)}
              className={`px-3 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 border cursor-pointer transition-colors ${
                holdLatch
                  ? 'bg-amber-400/20 border-amber-400/60 text-amber-300'
                  : 'bg-[#18181D] border-[#26262E] text-zinc-300 hover:text-white'
              }`}
              title="Keep XY FX latched after releasing pointer"
            >
              {holdLatch ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
              <span>{holdLatch ? 'Latch ON' : 'Momentary'}</span>
            </button>
            <button
              type="button"
              onClick={resetFlat}
              className="px-3 py-1 rounded-lg bg-[#18181D] hover:bg-[#222229] border border-[#26262E] text-[11px] font-semibold text-zinc-200 inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset Clean</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-stretch">
          {/* Touch / Drag XY Surface */}
          <div
            ref={padRef}
            onPointerDown={(e) => {
              e.preventDefault();
              setIsDragging(true);
              updateFromClientPos(e.clientX, e.clientY);
              const onMove = (ev: PointerEvent) => updateFromClientPos(ev.clientX, ev.clientY);
              const onUp = () => {
                setIsDragging(false);
                window.removeEventListener('pointermove', onMove);
                window.removeEventListener('pointerup', onUp);
                window.removeEventListener('pointercancel', onUp);
                if (!holdLatch) {
                  resetFlat();
                }
              };
              window.addEventListener('pointermove', onMove);
              window.addEventListener('pointerup', onUp);
              window.addEventListener('pointercancel', onUp);
            }}
            className={`sm:col-span-8 relative h-44 rounded-2xl border overflow-hidden cursor-crosshair touch-none select-none transition-colors ${
              isDragging
                ? 'border-[#F12C4C] bg-[#0F0F14]'
                : 'border-[#26262E] bg-[#09090B]'
            }`}
          >
            {/* Grid crosshairs */}
            <div className="absolute inset-y-0 left-1/2 w-px bg-[#26262E] pointer-events-none" />
            <div className="absolute inset-x-0 top-1/2 h-px bg-[#26262E] pointer-events-none" />
            <div className="absolute top-2 left-2.5 sm:left-3 text-[9px] sm:text-[10px] font-mono-tabular text-[#00E5FF]/85 pointer-events-none max-w-[46%] truncate">
              <span className="sm:hidden">← LPF + ECHO ↑</span>
              <span className="hidden sm:inline">← WARM LOWPASS + ECHO ↑</span>
            </div>
            <div className="absolute top-2 right-2.5 sm:right-3 text-[9px] sm:text-[10px] font-mono-tabular text-[#F12C4C]/85 pointer-events-none max-w-[46%] truncate text-right">
              <span className="sm:hidden">HPF SWEEP →</span>
              <span className="hidden sm:inline">HIGHPASS SWEEP →</span>
            </div>
            <div className="absolute bottom-2 left-1/2 -translate-x-1/2 text-[9px] sm:text-[10px] font-mono-tabular text-zinc-500 pointer-events-none whitespace-nowrap">
              CENTER = CLEAN DRY
            </div>

            {/* Glowing Cursor Puck */}
            <div
              style={{
                left: `${padPos.x * 100}%`,
                top: `${(1 - padPos.y) * 100}%`,
              }}
              className="absolute -translate-x-1/2 -translate-y-1/2 pointer-events-none transition-transform duration-75"
            >
              <div className="w-6 h-6 rounded-full bg-[#F12C4C]/30 border-2 border-[#00E5FF] flex items-center justify-center">
                <div className="w-2 h-2 rounded-full bg-white" />
              </div>
            </div>
          </div>

          {/* 4 Instant Scene Triggers */}
          <div className="sm:col-span-4 grid grid-cols-2 sm:grid-cols-1 gap-2">
            {[
              { id: 'subdrop' as const, label: 'Deep Sub Filter', color: 'border-[#00E5FF]/60 text-[#00E5FF]' },
              { id: 'radio' as const, label: 'Phone Vocal Cut', color: 'border-[#F12C4C]/60 text-[#F12C4C]' },
              { id: 'dubecho' as const, label: 'BPM Space Echo', color: 'border-amber-400/60 text-amber-300' },
              { id: 'flat' as const, label: 'Pure Bypass (Flat)', color: 'border-emerald-400/60 text-emerald-300' },
            ].map((sc) => (
              <button
                key={sc.id}
                type="button"
                onClick={() => triggerScene(sc.id)}
                className={`px-3 py-2 rounded-xl border text-xs font-semibold text-left cursor-pointer transition-colors ${
                  activeScene === sc.id
                    ? `bg-[#18181D] ${sc.color}`
                    : 'bg-[#111115] border-[#26262E] text-zinc-300 hover:border-zinc-500'
                }`}
              >
                {sc.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Right 5 Cols: Smart Harmonic Groove Match + Stem-to-Studio Exploder */}
      <div className="lg:col-span-5 bg-[#16161C] border border-[#26262E] rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-3 min-w-0">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Wand2 className="w-4 h-4 text-[#F12C4C]" />
              <span className="font-display text-xs sm:text-sm font-bold text-white">
                AI Song Remix &amp; Groove Engine
              </span>
            </div>
            <span className="font-mono-tabular text-[10px] text-zinc-400">
              {project.bpm} BPM · {project.musicalKey} {project.musicalScale}
            </span>
          </div>

          <p className="text-[11px] text-zinc-400 leading-relaxed">
            Instantly generate a key-locked Rhodes &amp; 808 bassline pocket matched to your song&apos;s exact BPM and key, or explode any imported audio file into 6 separate timeline stem tracks.
          </p>

          {sharedTracks.length > 0 && (
            <div className="space-y-1">
              <label className="text-[10px] font-mono-tabular text-zinc-400">
                Source Song from Library:
              </label>
              <select
                value={selectedLibraryEntry?.id || ''}
                onChange={(e) => setSelectedLibraryId(e.target.value)}
                className="w-full rounded-lg bg-[#09090B] border border-[#26262E] px-3 py-1.5 text-xs text-white focus:outline-none focus:border-[#00E5FF]"
              >
                {sharedTracks.map((t) => (
                  <option key={t.id} value={t.id} className="bg-[#111115] text-white">
                    {t.name} ({t.bpm} BPM · {t.musicalKey} {t.musicalScale})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2">
          <button
            type="button"
            onClick={() => onGenerateHarmonicGroove(selectedLibraryEntry)}
            className="w-full py-2.5 px-4 rounded-xl bg-[#F12C4C] hover:bg-[#ff3b5c] text-white text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>
              {selectedLibraryEntry
                ? `Match "${selectedLibraryEntry.name.slice(0, 18)}" Key & Groove`
                : `Generate ${project.musicalKey} ${project.musicalScale} Groove`}
            </span>
          </button>

          {selectedLibraryEntry && onExplodeTrackToStems && (
            <button
              type="button"
              disabled={isExploding}
              onClick={() => void handleExplodeClick()}
              className="w-full py-2.5 px-4 rounded-xl bg-[#00E5FF] hover:bg-[#33ecff] disabled:opacity-60 text-[#09090B] text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>{isExploding ? 'Splitting 6 Stems...' : 'Explode Song → 6 Studio Stem Tracks'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
