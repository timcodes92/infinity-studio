import React from 'react';
import { AudioLines, Disc3, FolderOpen, Layers, Plus } from 'lucide-react';
import { StudioMode } from '../types/studio';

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
      className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-[#080B12]/96 border-t border-slate-700/50 px-2 pb-[env(safe-area-inset-bottom)] flex items-center justify-around shadow-[0_-10px_24px_rgba(2,4,10,0.75)]"
    >
      <button
        type="button"
        onClick={() => onChangeMode('studio')}
        className={`flex-1 h-full flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
          activeMode === 'studio' ? 'text-sky-400' : 'text-slate-400 hover:text-slate-200'
        }`}
      >
        <AudioLines className="w-4 h-4" />
        <span className="text-[10px] font-semibold tracking-tight">Studio</span>
        {activeMode === 'studio' && (
          <span className="w-4 h-0.5 rounded-full bg-sky-400" />
        )}
      </button>

      <button
        type="button"
        onClick={() => onChangeMode('stems')}
        className={`flex-1 h-full flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
          activeMode === 'stems' ? 'text-emerald-400' : 'text-slate-400 hover:text-slate-200'
        }`}
      >
        <Layers className="w-4 h-4" />
        <span className="text-[10px] font-semibold tracking-tight">Stems</span>
        {activeMode === 'stems' && (
          <span className="w-4 h-0.5 rounded-full bg-emerald-400" />
        )}
      </button>

      {/* Center Elevated Hardware Import CTA */}
      <div className="flex-1 flex items-center justify-center -mt-4">
        <button
          type="button"
          onClick={onImportAudioClick}
          aria-label="Import song or beat"
          title="Import Song / Beat"
          className="h-12 w-12 rounded-full artist-cta-gradient text-white flex items-center justify-center shadow-[0_4px_14px_rgba(3,105,161,0.4)] ring-4 ring-[#07090E] active:scale-95 transition-transform cursor-pointer"
        >
          <Plus className="w-6 h-6 stroke-[2.5]" />
        </button>
      </div>

      <button
        type="button"
        onClick={() => onChangeMode('master-dj')}
        className={`flex-1 h-full flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
          activeMode === 'master-dj' ? 'text-amber-400' : 'text-slate-400 hover:text-slate-200'
        }`}
      >
        <Disc3 className="w-4 h-4" />
        <span className="text-[10px] font-semibold tracking-tight">Master &amp; DJ</span>
        {activeMode === 'master-dj' && (
          <span className="w-4 h-0.5 rounded-full bg-amber-400" />
        )}
      </button>

      <button
        type="button"
        onClick={() => onChangeMode('projects')}
        className={`flex-1 h-full flex flex-col items-center justify-center gap-0.5 relative transition-colors cursor-pointer ${
          activeMode === 'projects' ? 'text-blue-400' : 'text-slate-400 hover:text-slate-200'
        }`}
      >
        <div className="relative">
          <FolderOpen className="w-4 h-4" />
          {vaultCount > 0 && (
            <span className="absolute -top-1 -right-2 min-w-[14px] h-[14px] px-1 rounded-full bg-sky-600 text-[8px] font-mono-tabular font-bold text-white flex items-center justify-center">
              {vaultCount}
            </span>
          )}
        </div>
        <span className="text-[10px] font-semibold tracking-tight">Vault</span>
        {activeMode === 'projects' && (
          <span className="w-4 h-0.5 rounded-full bg-blue-400" />
        )}
      </button>
    </nav>
  );
};
