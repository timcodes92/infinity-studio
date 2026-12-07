import React, { useEffect, useState } from 'react';
import {
  Bell,
  BellRing,
  BookmarkPlus,
  Check,
  Disc3,
  Download,
  FolderOpen,
  Menu,
  Send,
  Sliders,
  Smartphone,
  Upload,
  X,
} from 'lucide-react';
import { StudioMode } from '../types/studio';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { StudioNotificationPermission } from '../utils/studioNotifications';
import { MultiTrackIcon, StemLayersIcon } from './BandLabIcons';
import { InfinityLogo } from './InfinityLogo';

interface HeaderProps {
  activeMode: StudioMode;
  vaultCount: number;
  isExporting?: boolean;
  justSaved?: boolean;
  notificationsEnabled: boolean;
  notificationPermission: StudioNotificationPermission;
  notificationFeedback: string | null;
  onChangeMode: (mode: StudioMode) => void;
  onSaveProjectClick: () => void;
  onToggleNotifications: () => Promise<void>;
  onTestNotification: () => Promise<void>;
  onImportAudioClick: () => void;
  onExportMixdown: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  activeMode,
  vaultCount,
  isExporting = false,
  justSaved = false,
  notificationsEnabled,
  notificationPermission,
  notificationFeedback,
  onChangeMode,
  onSaveProjectClick,
  onToggleNotifications,
  onTestNotification,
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
      <header className="h-13 sm:h-14 border-b border-purple-400/15 bg-[#06050D] md:bg-[#06050D]/88 backdrop-blur-xl px-3 sm:px-4 lg:px-6 flex items-center justify-between gap-2 sm:gap-4 lg:gap-6 sticky top-0 z-40 w-full max-w-full shadow-[0_4px_24px_rgba(4,2,12,0.65)]">
        {/* Zone 1: Artist Brand Wordmark */}
        <a
          href="#studio"
          onClick={(e) => {
            e.preventDefault();
            navigateAndClose(() => onChangeMode('studio'));
          }}
          className="font-display tracking-tight text-white whitespace-nowrap min-w-0 flex items-center gap-2 sm:gap-2.5 group"
        >
          <InfinityLogo className="w-7 h-7 sm:w-8 sm:h-8 shrink-0 drop-shadow-[0_0_12px_rgba(168,85,247,0.4)] transition-transform duration-200 group-hover:scale-105" />
          <span className="truncate text-[16px] sm:text-[18px] font-extrabold tracking-tight leading-none">
            InfinityStudio
          </span>
        </a>

        {/* Zone 2: Desktop Mode Links (>= 768px) */}
        <nav className="hidden md:flex flex-1 min-w-0 items-center gap-1.5 lg:gap-2 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => onChangeMode('studio')}
            className={`px-3.5 py-1.5 rounded-full text-xs lg:text-sm font-medium whitespace-nowrap shrink-0 border transition-all duration-200 active:scale-95 inline-flex items-center gap-1.5 cursor-pointer ${
              activeMode === 'studio'
                ? 'bg-gradient-to-r from-[#8B5CF6]/25 to-[#FF2A7A]/20 border-[#D946EF]/60 text-white shadow-[0_0_18px_rgba(217,70,239,0.28)]'
                : 'border-transparent text-slate-400 hover:text-white hover:bg-purple-500/10'
            }`}
          >
            <MultiTrackIcon className="w-3.5 h-3.5 text-[#D946EF]" />
            <span>Multi-Track Studio</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeMode('stems')}
            className={`px-3.5 py-1.5 rounded-full text-xs lg:text-sm font-medium whitespace-nowrap shrink-0 border transition-all duration-200 active:scale-95 inline-flex items-center gap-1.5 cursor-pointer ${
              activeMode === 'stems'
                ? 'bg-[#00E5FF]/15 border-[#00E5FF]/55 text-white shadow-[0_0_18px_rgba(0,229,255,0.25)]'
                : 'border-transparent text-slate-400 hover:text-white hover:bg-purple-500/10'
            }`}
          >
            <StemLayersIcon className="w-3.5 h-3.5 text-[#00E5FF]" />
            <span>AI Stem Mixer</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeMode('master-dj')}
            className={`px-3.5 py-1.5 rounded-full text-xs lg:text-sm font-medium whitespace-nowrap shrink-0 border transition-all duration-200 active:scale-95 inline-flex items-center gap-1.5 cursor-pointer ${
              activeMode === 'master-dj'
                ? 'bg-[#FF2A7A]/18 border-[#FF2A7A]/55 text-white shadow-[0_0_18px_rgba(255,42,122,0.28)]'
                : 'border-transparent text-slate-400 hover:text-white hover:bg-purple-500/10'
            }`}
          >
            <Disc3 className="w-3.5 h-3.5 text-[#FF2A7A]" />
            <span>Mastering &amp; DJ</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeMode('projects')}
            className={`px-3.5 py-1.5 rounded-full text-xs lg:text-sm font-medium whitespace-nowrap shrink-0 border transition-all duration-200 active:scale-95 inline-flex items-center gap-1.5 cursor-pointer ${
              activeMode === 'projects'
                ? 'bg-[#A855F7]/20 border-[#A855F7]/60 text-white shadow-[0_0_18px_rgba(168,85,247,0.28)]'
                : 'border-transparent text-slate-400 hover:text-white hover:bg-purple-500/10'
            }`}
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>Projects</span>
            {vaultCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-purple-400/20 text-[10px] font-mono-tabular text-purple-100">
                {vaultCount}
              </span>
            )}
          </button>
        </nav>

        {/* Zone 3: Desktop Save Project, Notifications Toggle & Install CTA */}
        <div className="hidden md:flex items-center gap-2 shrink-0 relative">
          <button
            type="button"
            onClick={onSaveProjectClick}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold whitespace-nowrap shrink-0 transition-all duration-200 active:scale-95 cursor-pointer ${
              justSaved
                ? 'bg-gradient-to-r from-emerald-400 to-teal-300 text-[#06050D] shadow-[0_0_18px_rgba(52,211,153,0.4)]'
                : 'artist-cta-gradient hover:brightness-110 text-white shadow-[0_0_20px_rgba(217,70,239,0.38)]'
            }`}
          >
            {justSaved ? (
              <>
                <Check className="w-3.5 h-3.5" />
                <span>Saved!</span>
              </>
            ) : (
              <>
                <BookmarkPlus className="w-3.5 h-3.5" />
                <span>Save Project</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => void onToggleNotifications()}
            title={
              notificationPermission === 'denied'
                ? 'Browser blocked notifications — enable in site settings'
                : notificationsEnabled
                ? 'Smart Studio Notifications Enabled (Click to pause)'
                : 'Enable Web Push Notifications'
            }
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-semibold whitespace-nowrap shrink-0 transition-all duration-200 active:scale-95 cursor-pointer backdrop-blur-md ${
              notificationsEnabled
                ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-300 hover:bg-emerald-500/25 shadow-[0_0_14px_rgba(52,211,153,0.18)]'
                : 'bg-[#120E24] border-purple-400/20 text-slate-200 hover:border-[#00E5FF]/50 hover:text-white'
            }`}
          >
            {notificationsEnabled ? (
              <BellRing className="w-3.5 h-3.5 text-emerald-300" />
            ) : (
              <Bell className="w-3.5 h-3.5 text-amber-400" />
            )}
            <span className="hidden xl:inline">
              {notificationsEnabled ? 'Alerts On' : 'Enable Notifications'}
            </span>
          </button>

          {!isInstalled ? (
            <button
              type="button"
              onClick={handleInstallClick}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#00E5FF]/10 border border-[#00E5FF]/40 text-[#00E5FF] hover:bg-[#00E5FF]/20 text-xs font-semibold whitespace-nowrap shrink-0 transition-all duration-200 active:scale-95 cursor-pointer shadow-[0_0_16px_rgba(0,229,255,0.18)]"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Install Studio App</span>
              <span className="lg:hidden">Install</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onChangeMode('projects')}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#120E24] border border-purple-400/20 text-slate-200 hover:bg-purple-500/15 text-xs font-semibold whitespace-nowrap shrink-0 transition-all duration-200 active:scale-95 cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Projects Vault</span>
            </button>
          )}

          {notificationFeedback && (
            <div className="absolute right-0 top-12 z-50 px-3.5 py-2 rounded-2xl bg-[#110D24]/95 backdrop-blur-xl border border-[#00E5FF]/45 text-[11px] font-medium text-white shadow-[0_12px_28px_rgba(0,0,0,0.65)] whitespace-nowrap">
              {notificationFeedback}
            </div>
          )}
        </div>

        {/* Mobile Quick Save + Hamburger Menu Button (< 768px) */}
        <div className="md:hidden flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onSaveProjectClick}
            className={`h-9 px-3 rounded-full text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition-all duration-200 active:scale-95 ${
              justSaved
                ? 'bg-gradient-to-r from-emerald-400 to-teal-300 text-[#06050D] shadow-[0_0_14px_rgba(52,211,153,0.4)]'
                : 'artist-cta-gradient hover:brightness-110 text-white shadow-[0_0_16px_rgba(217,70,239,0.4)]'
            }`}
          >
            {justSaved ? (
              <>
                <Check className="w-3.5 h-3.5" />
                <span>Saved!</span>
              </>
            ) : (
              <>
                <BookmarkPlus className="w-3.5 h-3.5" />
                <span>Save</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open navigation menu"
            aria-expanded={drawerOpen}
            className="h-9 w-9 rounded-full bg-[#141028] border border-purple-400/25 text-white hover:border-[#00E5FF]/50 flex items-center justify-center shrink-0 cursor-pointer transition-all duration-200 active:scale-95"
          >
            <Menu className="w-4 h-4" />
          </button>
        </div>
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
          className="absolute inset-0 bg-[#05030B]/80"
        />

        {/* Slide-out Panel */}
        <aside
          className={`absolute top-0 right-0 bottom-0 w-[85vw] max-w-[320px] rounded-l-3xl bg-[#100C22] border-l border-purple-400/20 shadow-[0_0_48px_rgba(4,2,12,0.85)] flex flex-col transition-transform duration-200 ease-out ${
            drawerOpen ? 'translate-x-0' : 'translate-x-full'
          }`}
        >
          {/* Drawer Header */}
          <div className="h-14 px-4 border-b border-white/10 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2.5">
              <InfinityLogo className="w-7 h-7 shrink-0" />
              <span className="font-display text-base font-bold text-white">InfinityStudio</span>
              <span className="px-2 py-0.5 rounded-full bg-[#00E5FF]/15 border border-[#00E5FF]/35 text-[9px] font-mono-tabular font-bold text-[#00E5FF]">
                PRO
              </span>
            </div>
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              aria-label="Close navigation menu"
              className="h-9 w-9 rounded-full bg-white/[0.05] border border-white/10 text-slate-300 hover:text-white flex items-center justify-center cursor-pointer transition-all duration-200 active:scale-95"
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
                className={`w-full min-h-[48px] px-4 py-3 rounded-2xl border flex items-center gap-3 text-left text-sm font-semibold transition-all duration-200 active:scale-[0.99] cursor-pointer ${
                  activeMode === 'studio'
                    ? 'bg-[#A855F7]/20 border-[#D946EF]/60 text-white shadow-[0_0_18px_rgba(217,70,239,0.25)]'
                    : 'bg-[#080614]/75 border-purple-400/15 text-slate-200 hover:border-purple-300/35'
                }`}
              >
                <MultiTrackIcon className="w-5 h-5 text-[#D946EF] shrink-0" />
                <span>Multi-Track Studio</span>
              </button>

              <button
                type="button"
                onClick={() => navigateAndClose(() => onChangeMode('stems'))}
                className={`w-full min-h-[48px] px-4 py-3 rounded-2xl border flex items-center gap-3 text-left text-sm font-semibold transition-all duration-200 active:scale-[0.99] cursor-pointer ${
                  activeMode === 'stems'
                    ? 'bg-[#00E5FF]/15 border-[#00E5FF]/60 text-white shadow-[0_0_18px_rgba(0,229,255,0.2)]'
                    : 'bg-[#080614]/75 border-purple-400/15 text-slate-200 hover:border-purple-300/35'
                }`}
              >
                <StemLayersIcon className="w-5 h-5 text-[#00E5FF] shrink-0" />
                <span>AI Stem Mixer (6-Stem)</span>
              </button>

              <button
                type="button"
                onClick={() => navigateAndClose(() => onChangeMode('master-dj'))}
                className={`w-full min-h-[48px] px-4 py-3 rounded-2xl border flex items-center gap-3 text-left text-sm font-semibold transition-all duration-200 active:scale-[0.99] cursor-pointer ${
                  activeMode === 'master-dj'
                    ? 'bg-[#FF2A7A]/15 border-[#FF2A7A]/60 text-white shadow-[0_0_18px_rgba(255,42,122,0.22)]'
                    : 'bg-[#080614]/75 border-purple-400/15 text-slate-200 hover:border-purple-300/35'
                }`}
              >
                <Disc3 className="w-5 h-5 text-[#FF2A7A] shrink-0" />
                <span>Mastering &amp; DJ Console</span>
              </button>

              <button
                type="button"
                onClick={() => navigateAndClose(() => onChangeMode('projects'))}
                className={`w-full min-h-[48px] px-4 py-3 rounded-2xl border flex items-center justify-between gap-3 text-left text-sm font-semibold transition-all duration-200 active:scale-[0.99] cursor-pointer ${
                  activeMode === 'projects'
                    ? 'bg-[#A855F7]/20 border-[#A855F7]/60 text-white shadow-[0_0_18px_rgba(168,85,247,0.24)]'
                    : 'bg-[#080614]/75 border-purple-400/15 text-slate-200 hover:border-purple-300/35'
                }`}
              >
                <span className="flex items-center gap-3">
                  <FolderOpen className="w-5 h-5 text-amber-400 shrink-0" />
                  <span>Saved Projects Vault</span>
                </span>
                <span className="px-2 py-0.5 rounded-full bg-purple-500/20 text-[11px] font-mono-tabular text-slate-200">
                  {vaultCount}
                </span>
              </button>
            </div>

            <div className="space-y-2 pt-3 border-t border-purple-400/15">
              <div className="px-1 text-[10px] font-mono-tabular uppercase tracking-wider text-slate-500">
                Vault, Alerts &amp; Audio Tools
              </div>

              <button
                type="button"
                onClick={() => navigateAndClose(onSaveProjectClick)}
                className={`w-full min-h-[48px] px-4 py-3 rounded-2xl border flex items-center gap-3 text-left text-sm font-semibold transition-all duration-200 active:scale-[0.99] cursor-pointer ${
                  justSaved
                    ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                    : 'artist-cta-gradient border-transparent text-white'
                }`}
              >
                {justSaved ? (
                  <Check className="w-5 h-5 text-emerald-300 shrink-0" />
                ) : (
                  <BookmarkPlus className="w-5 h-5 text-white shrink-0" />
                )}
                <span>{justSaved ? '✓ Saved!' : 'Save Current Project'}</span>
              </button>

              <button
                type="button"
                onClick={() => void onToggleNotifications()}
                className={`w-full min-h-[48px] px-4 py-3 rounded-2xl border flex items-center gap-3 text-left text-sm font-semibold transition-all duration-200 active:scale-[0.99] cursor-pointer ${
                  notificationsEnabled
                    ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-300'
                    : 'bg-[#080614]/75 border-purple-400/15 hover:border-[#00E5FF]/40 text-slate-200'
                }`}
              >
                {notificationsEnabled ? (
                  <BellRing className="w-5 h-5 text-emerald-300 shrink-0" />
                ) : (
                  <Bell className="w-5 h-5 text-amber-400 shrink-0" />
                )}
                <span>
                  {notificationsEnabled ? 'Notifications Enabled' : 'Enable Notifications'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => void onTestNotification()}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl bg-[#080614]/75 border border-purple-400/15 hover:border-[#00E5FF]/40 text-slate-300 flex items-center gap-3 text-left text-xs font-semibold transition-all duration-200 active:scale-[0.99] cursor-pointer"
              >
                <Send className="w-4 h-4 text-[#00E5FF] shrink-0" />
                <span>Test Push Notification</span>
              </button>

              {notificationFeedback && (
                <div className="px-3.5 py-2.5 rounded-2xl bg-[#080614]/90 border border-[#00E5FF]/30 text-[11px] text-[#00E5FF]">
                  {notificationFeedback}
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  onImportAudioClick();
                }}
                className="w-full min-h-[48px] px-4 py-3 rounded-2xl bg-[#080614]/75 border border-purple-400/15 hover:border-[#00E5FF]/40 text-slate-200 flex items-center gap-3 text-left text-sm font-semibold transition-all duration-200 active:scale-[0.99] cursor-pointer"
              >
                <Upload className="w-5 h-5 text-[#00E5FF] shrink-0" />
                <span>Import Song / Beat (.mp3/.wav)</span>
              </button>

              <button
                type="button"
                disabled={isExporting}
                onClick={() => navigateAndClose(onExportMixdown)}
                className="w-full min-h-[48px] px-4 py-3 rounded-2xl bg-[#080614]/75 border border-purple-400/15 hover:border-[#FF2A7A]/40 text-white flex items-center gap-3 text-left text-sm font-semibold transition-all duration-200 active:scale-[0.99] disabled:opacity-50 cursor-pointer"
              >
                <Download className="w-5 h-5 text-emerald-400 shrink-0" />
                <span>{isExporting ? 'Rendering Mixdown...' : 'Export Mixdown (.WAV)'}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleInstallClick()}
                className="w-full min-h-[48px] px-4 py-3 rounded-2xl bg-[#00E5FF]/10 border border-[#00E5FF]/40 hover:bg-[#00E5FF]/20 text-[#00E5FF] flex items-center gap-3 text-left text-sm font-semibold transition-all duration-200 active:scale-[0.99] cursor-pointer shadow-[0_0_16px_rgba(0,229,255,0.15)]"
              >
                <Smartphone className="w-5 h-5 shrink-0" />
                <span>{isInstalled ? 'App Installed (Offline Ready)' : 'Install App'}</span>
              </button>
            </div>
          </div>

          {/* Drawer Footer */}
          <div className="p-4 border-t border-purple-400/15 flex items-center justify-between text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <Sliders className="w-3.5 h-3.5 text-[#00E5FF]" />
              <span>All Pro Features Unlocked</span>
            </span>
          </div>
        </aside>
      </div>

      {showInstallModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#05030B]/80 backdrop-blur-md p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#110D24]/95 border border-purple-400/30 p-6 shadow-[0_24px_64px_rgba(4,2,12,0.8)]">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg font-bold text-white">Install InfinityStudio PWA</h3>
              <button
                type="button"
                onClick={() => setShowInstallModal(false)}
                className="h-8 w-8 rounded-full bg-white/[0.04] border border-white/10 text-slate-400 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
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
                className="px-5 py-2 rounded-full bg-gradient-to-r from-[#00E5FF] to-[#38BDF8] text-[#07090E] text-xs font-bold hover:brightness-110 transition-all duration-200 active:scale-95 cursor-pointer shadow-[0_0_16px_rgba(0,229,255,0.3)]"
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
