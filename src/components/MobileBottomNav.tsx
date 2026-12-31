import React from 'react';
import { FolderOpen, Mic, Plus } from 'lucide-react';
import { StudioMode } from '../types/studio';
import { MultiTrackIcon, StemLayersIcon } from './BandLabIcons';

interface MobileBottomNavProps {
  activeMode: StudioMode;
  vaultCount: number;
  recordingsCount?: number;
  onChangeMode: (mode: StudioMode) => void;
  onImportAudioClick: () => void;
  onOpenRecordingsClick?: () => void;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  activeMode,
  vaultCount,
  recordingsCount = 0,
  onChangeMode,
  onImportAudioClick,
  onOpenRecordingsClick,
}) => {
  return (
    <nav
      aria-label="Mobile studio navigation"
      className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-[#060609] border-t border-[#1E1E29] px-1.5 pb-[env(safe-area-inset-bottom)] flex items-center justify-around"
    >
      <button
        type="button"
        onClick={() => onChangeMode('projects')}
        className={`flex-1 h-full flex flex-col items-center justify-center gap-0.5 relative transition-colors cursor-pointer ${
          activeMode === 'projects' ? 'text-white' : 'text-zinc-500 hover:text-zinc-200'
        }`}
      >
        <div className="relative">
          <FolderOpen className={`w-[18px] h-[18px] ${activeMode === 'projects' ? 'text-[#F12C4C]' : ''}`} />
          {vaultCount > 0 && (
            <span className="absolute -top-1 -right-2 min-w-[14px] h-[14px] px-1 rounded-full bg-[#F12C4C] text-[8px] font-mono-tabular font-bold text-white flex items-center justify-center">
              {vaultCount}
            </span>
          )}
        </div>
        <span className="text-[10px] font-semibold tracking-tight">Projects</span>
        {activeMode === 'projects' && <span className="w-5 h-0.5 rounded-full bg-[#F12C4C]" />}
      </button>

      <button
        type="button"
        onClick={() => onChangeMode('studio')}
        className={`flex-1 h-full flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
          activeMode === 'studio' ? 'text-white' : 'text-zinc-500 hover:text-zinc-200'
        }`}
      >
        <MultiTrackIcon className={`w-[18px] h-[18px] ${activeMode === 'studio' ? 'text-[#F12C4C]' : ''}`} />
        <span className="text-[10px] font-semibold tracking-tight">Studio</span>
        {activeMode === 'studio' && <span className="w-5 h-0.5 rounded-full bg-[#F12C4C]" />}
      </button>

      {/* Center BandLab Crimson Create/Import CTA */}
      <div className="flex-1 flex items-center justify-center -mt-4">
        <button
          type="button"
          onClick={onImportAudioClick}
          aria-label="Import song or beat"
          title="Import Song / Beat"
          className="h-12 w-12 rounded-full artist-cta-gradient hover:brightness-110 text-white flex items-center justify-center ring-4 ring-[#040406] active:scale-95 transition-transform cursor-pointer"
        >
          <Plus className="w-6 h-6 stroke-[2.5]" />
        </button>
      </div>

      <button
        type="button"
        onClick={() => onChangeMode('stems')}
        className={`flex-1 h-full flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
          activeMode === 'stems' ? 'text-[#00E5FF]' : 'text-zinc-500 hover:text-zinc-200'
        }`}
      >
        <StemLayersIcon className="w-[18px] h-[18px]" />
        <span className="text-[10px] font-semibold tracking-tight">Stems</span>
        {activeMode === 'stems' && <span className="w-5 h-0.5 rounded-full bg-[#00E5FF]" />}
      </button>

      {onOpenRecordingsClick && (
        <button
          type="button"
          onClick={onOpenRecordingsClick}
          className="flex-1 h-full flex flex-col items-center justify-center gap-0.5 relative transition-colors cursor-pointer text-zinc-400 hover:text-white"
        >
          <div className="relative">
            <Mic className="w-[18px] h-[18px] text-[#F12C4C]" />
            {recordingsCount > 0 && (
              <span className="absolute -top-1 -right-2 min-w-[14px] h-[14px] px-1 rounded-full bg-[#F12C4C] text-[8px] font-mono-tabular font-bold text-white flex items-center justify-center">
                {recordingsCount}
              </span>
            )}
          </div>
          <span className="text-[10px] font-semibold tracking-tight">Recordings</span>
        </button>
      )}
    </nav>
  );
};
