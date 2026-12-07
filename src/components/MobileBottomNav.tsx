import React from 'react';
import { Disc3, FolderOpen, Plus } from 'lucide-react';
import { StudioMode } from '../types/studio';
import { MultiTrackIcon, StemLayersIcon } from './BandLabIcons';

interface MobileBottomNavProps {
  activeMode: StudioMode;
  vaultCount: number;
  onChangeMode: (mode: StudioMode) => void;
  onImportAudioClick: () => void;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  activeMode,
  vaultCount,
  onChangeMode,
  onImportAudioClick,
}) => {
  return (
    <nav
      aria-label="Mobile studio navigation"
      className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-[#080614]/96 backdrop-blur-xl border-t border-purple-400/20 px-2 pb-[env(safe-area-inset-bottom)] flex items-center justify-around shadow-[0_-10px_28px_rgba(4,2,12,0.85)]"
    >
      <button
        type="button"
        onClick={() => onChangeMode('studio')}
        className={`flex-1 h-full flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
          activeMode === 'studio' ? 'text-[#E879F9]' : 'text-slate-400 hover:text-slate-200'
        }`}
      >
        <MultiTrackIcon className="w-[18px] h-[18px]" />
        <span className="text-[10px] font-semibold tracking-tight">Studio</span>
        {activeMode === 'studio' && (
          <span className="w-5 h-0.5 rounded-full bg-gradient-to-r from-[#A855F7] to-[#FF2A7A]" />
        )}
      </button>

      <button
        type="button"
        onClick={() => onChangeMode('stems')}
        className={`flex-1 h-full flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
          activeMode === 'stems' ? 'text-[#00E5FF]' : 'text-slate-400 hover:text-slate-200'
        }`}
      >
        <StemLayersIcon className="w-[18px] h-[18px]" />
        <span className="text-[10px] font-semibold tracking-tight">Stems</span>
        {activeMode === 'stems' && (
          <span className="w-5 h-0.5 rounded-full bg-[#00E5FF]" />
        )}
      </button>

      {/* Center Elevated BandLab-Style Create/Import CTA */}
      <div className="flex-1 flex items-center justify-center -mt-4">
        <button
          type="button"
          onClick={onImportAudioClick}
          aria-label="Import song or beat"
          title="Import Song / Beat"
          className="h-12 w-12 rounded-full artist-cta-gradient text-white flex items-center justify-center shadow-[0_0_20px_rgba(255,42,122,0.5)] ring-4 ring-[#06050D] active:scale-95 transition-transform cursor-pointer"
        >
          <Plus className="w-6 h-6 stroke-[2.5]" />
        </button>
      </div>

      <button
        type="button"
        onClick={() => onChangeMode('master-dj')}
        className={`flex-1 h-full flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
          activeMode === 'master-dj' ? 'text-[#FF2A7A]' : 'text-slate-400 hover:text-slate-200'
        }`}
      >
        <Disc3 className="w-[18px] h-[18px]" />
        <span className="text-[10px] font-semibold tracking-tight">Master &amp; DJ</span>
        {activeMode === 'master-dj' && (
          <span className="w-5 h-0.5 rounded-full bg-[#FF2A7A]" />
        )}
      </button>

      <button
        type="button"
        onClick={() => onChangeMode('projects')}
        className={`flex-1 h-full flex flex-col items-center justify-center gap-0.5 relative transition-colors cursor-pointer ${
          activeMode === 'projects' ? 'text-[#C084FC]' : 'text-slate-400 hover:text-slate-200'
        }`}
      >
        <div className="relative">
          <FolderOpen className="w-[18px] h-[18px]" />
          {vaultCount > 0 && (
            <span className="absolute -top-1 -right-2 min-w-[14px] h-[14px] px-1 rounded-full bg-[#A855F7] text-[8px] font-mono-tabular font-bold text-white flex items-center justify-center">
              {vaultCount}
            </span>
          )}
        </div>
        <span className="text-[10px] font-semibold tracking-tight">Vault</span>
        {activeMode === 'projects' && (
          <span className="w-5 h-0.5 rounded-full bg-[#C084FC]" />
        )}
      </button>
    </nav>
  );
};
