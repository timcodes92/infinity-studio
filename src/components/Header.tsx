import React, { useState } from 'react';
import { Download, FolderOpen, X } from 'lucide-react';
import { StudioMode } from '../types/studio';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface HeaderProps {
  activeMode: StudioMode;
  onChangeMode: (mode: StudioMode) => void;
  onOpenProjects: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  activeMode,
  onChangeMode,
  onOpenProjects,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showInstallModal, setShowInstallModal] = useState(false);

  const handleInstallClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) return;
    }
    setShowInstallModal(true);
  };

  return (
    <>
      <header className="h-14 border-b border-white/[0.08] bg-[#0B0D11]/95 backdrop-blur-md px-3 sm:px-4 lg:px-6 flex items-center justify-between gap-3 sm:gap-5 lg:gap-8 sticky top-0 z-40 w-full max-w-full">
        {/* Zone 1: Single-line Brand wordmark */}
        <a
          href="#studio"
          onClick={(e) => {
            e.preventDefault();
            onChangeMode('studio');
          }}
          className="font-display text-base sm:text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0 flex items-center gap-2"
        >
          <span className="inline-flex h-6 w-6 items-center justify-center rounded bg-[#151820] border border-white/10">
            <span className="flex items-end gap-[2px] h-3.5">
              <span className="w-[2.5px] h-2 bg-[#00E5FF] rounded-xs" />
              <span className="w-[2.5px] h-3.5 bg-[#E12B38] rounded-xs" />
              <span className="w-[2.5px] h-2.5 bg-[#00E5FF] rounded-xs" />
            </span>
          </span>
          <span>InfinityStudio</span>
        </a>

        {/* Zone 2: Concise single-line mode links (scrollable cleanly on narrow phones) */}
        <nav className="flex-1 min-w-0 flex items-center gap-3.5 sm:gap-5 lg:gap-6 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => onChangeMode('studio')}
            className={`text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 py-1.5 border-b-2 transition-colors cursor-pointer ${
              activeMode === 'studio'
                ? 'text-white border-[#E12B38]'
                : 'text-slate-400 border-transparent hover:text-white'
            }`}
          >
            <span className="sm:hidden">Studio</span>
            <span className="hidden sm:inline">Multi-Track Studio</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeMode('stems')}
            className={`text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 py-1.5 border-b-2 transition-colors cursor-pointer ${
              activeMode === 'stems'
                ? 'text-white border-[#00E5FF]'
                : 'text-slate-400 border-transparent hover:text-white'
            }`}
          >
            <span className="sm:hidden">Stems</span>
            <span className="hidden sm:inline">AI Stem Mixer</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeMode('master-dj')}
            className={`text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 py-1.5 border-b-2 transition-colors cursor-pointer ${
              activeMode === 'master-dj'
                ? 'text-white border-[#E12B38]'
                : 'text-slate-400 border-transparent hover:text-white'
            }`}
          >
            <span className="sm:hidden">DJ &amp; Master</span>
            <span className="hidden sm:inline">Mastering &amp; DJ</span>
          </button>
          <button
            type="button"
            onClick={onOpenProjects}
            className="text-xs sm:text-sm font-medium text-slate-400 hover:text-white whitespace-nowrap shrink-0 py-1.5 border-b-2 border-transparent transition-colors inline-flex items-center gap-1 cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>Projects</span>
          </button>
        </nav>

        {/* Zone 3: Primary Install Studio App CTA */}
        <div className="flex items-center shrink-0">
          {!isInstalled ? (
            <button
              type="button"
              onClick={handleInstallClick}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 rounded bg-[#00E5FF]/10 border border-[#00E5FF]/40 text-[#00E5FF] hover:bg-[#00E5FF]/20 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="sm:hidden">Install</span>
              <span className="hidden sm:inline">Install Studio App</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenProjects}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 rounded bg-[#151820] border border-white/15 text-slate-200 hover:bg-white/10 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span className="sm:hidden">Library</span>
              <span className="hidden sm:inline">Studio Library</span>
            </button>
          )}
        </div>
      </header>

      {showInstallModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-lg bg-[#151820] border border-white/12 p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg font-bold text-white">Install InfinityStudio PWA</h3>
              <button
                type="button"
                onClick={() => setShowInstallModal(false)}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
                aria-label="Close install dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {isIOS ? (
              <div className="space-y-3 text-sm text-slate-300 leading-relaxed">
                <p>Install InfinityStudio directly to your iPhone or iPad Home Screen for offline studio sessions:</p>
                <ol className="list-decimal list-inside space-y-1.5 text-slate-200">
                  <li>Tap the <strong>Share</strong> icon in Safari&apos;s toolbar.</li>
                  <li>Scroll down and tap <strong>Add to Home Screen</strong>.</li>
                  <li>Confirm <strong>InfinityStudio</strong> to launch in standalone full-screen mode.</li>
                </ol>
              </div>
            ) : (
              <div className="space-y-3 text-sm text-slate-300 leading-relaxed">
                <p>
                  InfinityStudio is configured with a verified Service Worker and Web App Manifest for full offline studio caching.
                </p>
                <p className="text-slate-400 text-xs">
                  To install as a desktop or mobile app when outside an embedded frame, open the app in a standalone Chrome, Edge, or Safari tab and click the browser&apos;s install icon in the address bar.
                </p>
              </div>
            )}
            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setShowInstallModal(false)}
                className="px-4 py-2 rounded bg-[#00E5FF] text-[#0B0D11] text-xs font-bold hover:bg-[#33EBFF] transition-colors cursor-pointer"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
