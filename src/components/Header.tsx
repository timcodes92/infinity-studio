import React, { useEffect, useState } from 'react';
import {
  AudioLines,
  Disc3,
  Download,
  FolderOpen,
  Layers,
  Menu,
  Sliders,
  Smartphone,
  Upload,
  X,
} from 'lucide-react';
import { StudioMode } from '../types/studio';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface HeaderProps {
  activeMode: StudioMode;
  isExporting?: boolean;
  onChangeMode: (mode: StudioMode) => void;
  onOpenProjects: () => void;
  onImportAudioClick: () => void;
  onExportMixdown: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  activeMode,
  isExporting = false,
  onChangeMode,
  onOpenProjects,
  onImportAudioClick,
  onExportMixdown,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showInstallModal, setShowInstallModal] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen]);

  const handleInstallClick = async () => {
    setDrawerOpen(false);
    if (isInstallable) {
      const accepted = await install();
      if (accepted) return;
    }
    setShowInstallModal(true);
  };

  const navigateAndClose = (action: () => void) => {
    setDrawerOpen(false);
    action();
  };

  return (
    <>
      <header className="h-14 border-b border-white/[0.08] bg-[#0B0D11]/95 backdrop-blur-md px-3 sm:px-4 lg:px-6 flex items-center justify-between gap-3 sm:gap-5 lg:gap-8 sticky top-0 z-40 w-full max-w-full">
        {/* Zone 1: Single-line Brand wordmark */}
        <a
          href="#studio"
          onClick={(e) => {
            e.preventDefault();
            navigateAndClose(() => onChangeMode('studio'));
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

        {/* Zone 2: Desktop Mode Links (>= 768px unchanged) */}
        <nav className="hidden md:flex flex-1 min-w-0 items-center gap-5 lg:gap-6 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => onChangeMode('studio')}
            className={`text-sm font-medium whitespace-nowrap shrink-0 py-1.5 border-b-2 transition-colors cursor-pointer ${
              activeMode === 'studio'
                ? 'text-white border-[#E12B38]'
                : 'text-slate-400 border-transparent hover:text-white'
            }`}
          >
            Multi-Track Studio
          </button>
          <button
            type="button"
            onClick={() => onChangeMode('stems')}
            className={`text-sm font-medium whitespace-nowrap shrink-0 py-1.5 border-b-2 transition-colors cursor-pointer ${
              activeMode === 'stems'
                ? 'text-white border-[#00E5FF]'
                : 'text-slate-400 border-transparent hover:text-white'
            }`}
          >
            AI Stem Mixer
          </button>
          <button
            type="button"
            onClick={() => onChangeMode('master-dj')}
            className={`text-sm font-medium whitespace-nowrap shrink-0 py-1.5 border-b-2 transition-colors cursor-pointer ${
              activeMode === 'master-dj'
                ? 'text-white border-[#E12B38]'
                : 'text-slate-400 border-transparent hover:text-white'
            }`}
          >
            Mastering &amp; DJ
          </button>
          <button
            type="button"
            onClick={onOpenProjects}
            className="text-sm font-medium text-slate-400 hover:text-white whitespace-nowrap shrink-0 py-1.5 border-b-2 border-transparent transition-colors inline-flex items-center gap-1 cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>Projects</span>
          </button>
        </nav>

        {/* Zone 3: Desktop Install CTA (>= 768px) */}
        <div className="hidden md:flex items-center shrink-0">
          {!isInstalled ? (
            <button
              type="button"
              onClick={handleInstallClick}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-[#00E5FF]/10 border border-[#00E5FF]/40 text-[#00E5FF] hover:bg-[#00E5FF]/20 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Install Studio App</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenProjects}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-[#151820] border border-white/15 text-slate-200 hover:bg-white/10 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Studio Library</span>
            </button>
          )}
        </div>

        {/* Mobile Hamburger Menu Button (< 768px) */}
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          aria-label="Open navigation menu"
          aria-expanded={drawerOpen}
          className="md:hidden h-10 w-10 rounded-md bg-[#151820] border border-white/12 text-white hover:border-[#00E5FF]/50 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
        >
          <Menu className="w-5 h-5" />
        </button>
      </header>

      {/* Mobile Slide-Out Navigation Drawer (< 768px) */}
      <div
        className={`md:hidden fixed inset-0 z-50 transition-opacity duration-200 ${
          drawerOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
        aria-hidden={!drawerOpen}
      >
        {/* Backdrop */}
        <div
          onClick={() => setDrawerOpen(false)}
          className="absolute inset-0 bg-black/75 backdrop-blur-xs"
        />

        {/* Slide-out Panel */}
        <aside
          className={`absolute top-0 right-0 bottom-0 w-[85vw] max-w-[320px] bg-[#11141B] border-l border-white/12 shadow-2xl flex flex-col transition-transform duration-200 ease-out ${
            drawerOpen ? 'translate-x-0' : 'translate-x-full'
          }`}
        >
          {/* Drawer Header */}
          <div className="h-14 px-4 border-b border-white/[0.08] flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2">
              <span className="font-display text-base font-bold text-white">InfinityStudio</span>
              <span className="px-1.5 py-0.5 rounded-xs bg-[#00E5FF]/15 border border-[#00E5FF]/35 text-[9px] font-mono-tabular font-bold text-[#00E5FF]">
                PRO
              </span>
            </div>
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              aria-label="Close navigation menu"
              className="h-9 w-9 rounded-md bg-[#151820] border border-white/10 text-slate-300 hover:text-white flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Drawer Links & Quick Actions */}
          <div className="flex-1 overflow-y-auto p-4 space-y-5">
            <div className="space-y-2">
              <div className="px-1 text-[10px] font-mono-tabular uppercase tracking-wider text-slate-500">
                Studio Workspaces
              </div>

              <button
                type="button"
                onClick={() => navigateAndClose(() => onChangeMode('studio'))}
                className={`w-full min-h-[48px] px-3.5 py-3 rounded-lg border flex items-center gap-3 text-left text-sm font-semibold transition-colors cursor-pointer ${
                  activeMode === 'studio'
                    ? 'bg-[#E12B38]/15 border-[#E12B38]/60 text-white'
                    : 'bg-[#151820] border-white/[0.08] text-slate-200 hover:border-white/20'
                }`}
              >
                <AudioLines className="w-5 h-5 text-[#E12B38] shrink-0" />
                <span>Multi-Track Studio</span>
              </button>

              <button
                type="button"
                onClick={() => navigateAndClose(() => onChangeMode('stems'))}
                className={`w-full min-h-[48px] px-3.5 py-3 rounded-lg border flex items-center gap-3 text-left text-sm font-semibold transition-colors cursor-pointer ${
                  activeMode === 'stems'
                    ? 'bg-[#00E5FF]/15 border-[#00E5FF]/60 text-white'
                    : 'bg-[#151820] border-white/[0.08] text-slate-200 hover:border-white/20'
                }`}
              >
                <Layers className="w-5 h-5 text-[#00E5FF] shrink-0" />
                <span>AI Stem Mixer (6-Stem)</span>
              </button>

              <button
                type="button"
                onClick={() => navigateAndClose(() => onChangeMode('master-dj'))}
                className={`w-full min-h-[48px] px-3.5 py-3 rounded-lg border flex items-center gap-3 text-left text-sm font-semibold transition-colors cursor-pointer ${
                  activeMode === 'master-dj'
                    ? 'bg-[#E12B38]/15 border-[#E12B38]/60 text-white'
                    : 'bg-[#151820] border-white/[0.08] text-slate-200 hover:border-white/20'
                }`}
              >
                <Disc3 className="w-5 h-5 text-[#E12B38] shrink-0" />
                <span>Mastering &amp; DJ Console</span>
              </button>
            </div>

            <div className="space-y-2 pt-2 border-t border-white/[0.08]">
              <div className="px-1 text-[10px] font-mono-tabular uppercase tracking-wider text-slate-500">
                Session &amp; Audio Tools
              </div>

              <button
                type="button"
                onClick={() => navigateAndClose(onOpenProjects)}
                className="w-full min-h-[48px] px-3.5 py-3 rounded-lg bg-[#151820] border border-white/[0.08] hover:border-white/20 text-slate-200 flex items-center gap-3 text-left text-sm font-semibold transition-colors cursor-pointer"
              >
                <FolderOpen className="w-5 h-5 text-amber-400 shrink-0" />
                <span>Saved Projects</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  onImportAudioClick();
                }}
                className="w-full min-h-[48px] px-3.5 py-3 rounded-lg bg-[#151820] border border-white/[0.08] hover:border-[#00E5FF]/40 text-slate-200 flex items-center gap-3 text-left text-sm font-semibold transition-colors cursor-pointer"
              >
                <Upload className="w-5 h-5 text-[#00E5FF] shrink-0" />
                <span>Import Song / Beat (.mp3/.wav)</span>
              </button>

              <button
                type="button"
                disabled={isExporting}
                onClick={() => navigateAndClose(onExportMixdown)}
                className="w-full min-h-[48px] px-3.5 py-3 rounded-lg bg-[#E12B38]/15 border border-[#E12B38]/40 hover:bg-[#E12B38]/25 text-white flex items-center gap-3 text-left text-sm font-semibold transition-colors disabled:opacity-50 cursor-pointer"
              >
                <Download className="w-5 h-5 text-[#E12B38] shrink-0" />
                <span>{isExporting ? 'Rendering Mixdown...' : 'Export Mixdown (.WAV)'}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleInstallClick()}
                className="w-full min-h-[48px] px-3.5 py-3 rounded-lg bg-[#00E5FF]/10 border border-[#00E5FF]/40 hover:bg-[#00E5FF]/20 text-[#00E5FF] flex items-center gap-3 text-left text-sm font-semibold transition-colors cursor-pointer"
              >
                <Smartphone className="w-5 h-5 shrink-0" />
                <span>{isInstalled ? 'App Installed (Offline Ready)' : 'Install App'}</span>
              </button>
            </div>
          </div>

          {/* Drawer Footer */}
          <div className="p-4 border-t border-white/[0.08] flex items-center justify-between text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <Sliders className="w-3.5 h-3.5 text-[#00E5FF]" />
              <span>All Pro Features Unlocked</span>
            </span>
          </div>
        </aside>
      </div>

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

