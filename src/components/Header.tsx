import React, { useEffect, useState } from 'react';
import {
  Bell,
  BellRing,
  BookmarkPlus,
  Check,
  Cloud,
  Disc3,
  Download,
  ExternalLink,
  FolderOpen,
  HelpCircle,
  LogIn,
  LogOut,
  Menu,
  Plus,
  Send,
  Sliders,
  Smartphone,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { StudioMode } from '../types/studio';
import { StudioNotificationPermission } from '../utils/studioNotifications';
import { MultiTrackIcon, StemLayersIcon } from './BandLabIcons';
import { HelpModal } from './HelpModal';
import { InfinityLogo } from './InfinityLogo';

interface HeaderProps {
  activeMode: StudioMode;
  projectName: string;
  projectBpm: number;
  projectKeyLabel: string;
  vaultCount: number;
  isExporting?: boolean;
  justSaved?: boolean;
  notificationsEnabled: boolean;
  notificationPermission: StudioNotificationPermission;
  notificationFeedback: string | null;
  onChangeMode: (mode: StudioMode) => void;
  onNewProject: () => void;
  onSaveProjectClick: () => void;
  onToggleNotifications: () => Promise<void>;
  onTestNotification: () => Promise<void>;
  onImportAudioClick: () => void;
  onExportMixdown: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  activeMode,
  projectName,
  projectBpm,
  projectKeyLabel,
  vaultCount,
  isExporting = false,
  justSaved = false,
  notificationsEnabled,
  notificationPermission,
  notificationFeedback,
  onChangeMode,
  onNewProject,
  onSaveProjectClick,
  onToggleNotifications,
  onTestNotification,
  onImportAudioClick,
  onExportMixdown,
}) => {
  const { user, isSigningIn, authError, authErrorCode, clearAuthError, signInWithGoogle, signOutUser } = useAuth();
  const isEmbeddedIframe = typeof window !== 'undefined' && window.self !== window.top;
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showInstallModal, setShowInstallModal] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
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

  const tickerSegment = (
    <div className="flex items-center gap-6 px-4 text-[11px] font-mono-tabular whitespace-nowrap text-zinc-400">
      <span className="inline-flex items-center gap-1.5 text-zinc-200 font-semibold">
        <span className="h-1.5 w-1.5 rounded-full bg-[#F12C4C]" />
        SESSION: {projectName}
      </span>
      <span className="text-[#00E5FF]">
        {projectBpm} BPM · {projectKeyLabel}
      </span>
      <span>16-STEP BEAT MAKER + AUTOPITCH VOCALS</span>
      <span className="text-emerald-400">AI 6-STEM MIXER &amp; MASTERING READY</span>
      <span>{user ? `CLOUD SYNC: ${user.displayName || user.email}` : 'LOCAL VAULT ACTIVE'}</span>
    </div>
  );

  return (
    <>
      <header className="sticky top-0 z-40 w-full max-w-full bg-[#060609] border-b border-[#1E1E29]">
        {/* Top Row: Clean Brand + Desktop Tabs + Actions + 3-Line Menu */}
        <div className="h-13 sm:h-14 px-3 sm:px-4 lg:px-6 flex items-center justify-between gap-2 sm:gap-4">
          {/* Zone 1: Clean Brand Wordmark (InfinityStudio only) */}
          <a
            href="#studio"
            onClick={(e) => {
              e.preventDefault();
              navigateAndClose(() => onChangeMode('projects'));
            }}
            className="font-display tracking-tight text-white whitespace-nowrap min-w-0 flex items-center gap-2 sm:gap-2.5 group shrink-0"
          >
            <InfinityLogo className="w-7 h-7 sm:w-8 sm:h-8 shrink-0 transition-transform duration-150 group-hover:scale-105" />
            <span className="text-[16px] sm:text-[18px] font-extrabold tracking-tight leading-none">
              InfinityStudio
            </span>
          </a>

          {/* Zone 2: Desktop Mode Links (>= 768px) */}
          <nav className="hidden md:flex flex-1 min-w-0 items-center justify-center gap-1 lg:gap-1.5">
            <button
              type="button"
              onClick={() => onChangeMode('projects')}
              className={`px-3 py-1.5 rounded-lg text-xs lg:text-sm font-semibold whitespace-nowrap shrink-0 border transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                activeMode === 'projects'
                  ? 'bg-[#18181D] border-[#F12C4C]/60 text-white'
                  : 'border-transparent text-zinc-400 hover:text-white hover:bg-[#141418]'
              }`}
            >
              <FolderOpen className="w-3.5 h-3.5 text-[#F12C4C]" />
              <span>Projects</span>
              {vaultCount > 0 && (
                <span className="px-1.5 py-0.2 rounded bg-[#26262E] text-[10px] font-mono-tabular text-zinc-200">
                  {vaultCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => onChangeMode('studio')}
              className={`px-3 py-1.5 rounded-lg text-xs lg:text-sm font-semibold whitespace-nowrap shrink-0 border transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                activeMode === 'studio'
                  ? 'bg-[#18181D] border-[#F12C4C]/60 text-white'
                  : 'border-transparent text-zinc-400 hover:text-white hover:bg-[#141418]'
              }`}
            >
              <MultiTrackIcon className="w-3.5 h-3.5 text-[#F12C4C]" />
              <span>Studio</span>
            </button>

            <button
              type="button"
              onClick={() => onChangeMode('stems')}
              className={`px-3 py-1.5 rounded-lg text-xs lg:text-sm font-semibold whitespace-nowrap shrink-0 border transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                activeMode === 'stems'
                  ? 'bg-[#18181D] border-[#00E5FF]/60 text-white'
                  : 'border-transparent text-zinc-400 hover:text-white hover:bg-[#141418]'
              }`}
            >
              <StemLayersIcon className="w-3.5 h-3.5 text-[#00E5FF]" />
              <span>AI Stems</span>
            </button>

            <button
              type="button"
              onClick={() => onChangeMode('master-dj')}
              className={`px-3 py-1.5 rounded-lg text-xs lg:text-sm font-semibold whitespace-nowrap shrink-0 border transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                activeMode === 'master-dj'
                  ? 'bg-[#18181D] border-[#10B981]/60 text-white'
                  : 'border-transparent text-zinc-400 hover:text-white hover:bg-[#141418]'
              }`}
            >
              <Disc3 className="w-3.5 h-3.5 text-[#10B981]" />
              <span>Master &amp; DJ</span>
            </button>
          </nav>

          {/* Zone 3: Quick Actions + Google User Chip + 3-Line Menu (Desktop & Mobile) */}
          <div className="flex items-center gap-2 shrink-0 relative">
            {/* Desktop Save CTA */}
            <button
              type="button"
              onClick={onSaveProjectClick}
              className={`h-8 sm:h-9 px-3 sm:px-3.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                justSaved
                  ? 'bg-emerald-500 text-black'
                  : 'bg-[#F12C4C] hover:bg-[#ff3b5c] text-white'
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
                  <span>{activeMode === 'projects' ? 'Save' : 'Save Project'}</span>
                </>
              )}
            </button>

            {/* Google Sign-In / Profile Chip */}
            <div className="hidden sm:flex items-center">
              {user ? (
                <button
                  type="button"
                  onClick={() => setDrawerOpen(true)}
                  title={`Signed in as ${user.displayName || user.email}`}
                  className="h-9 pl-1.5 pr-3 rounded-lg bg-[#141418] border border-[#26262E] hover:border-[#3F3F46] text-xs font-medium text-zinc-200 inline-flex items-center gap-2 cursor-pointer transition-colors max-w-[170px]"
                >
                  {user.photoURL ? (
                    <img
                      src={user.photoURL}
                      alt={user.displayName || 'Artist'}
                      className="w-6 h-6 rounded-md object-cover shrink-0"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <span className="w-6 h-6 rounded-md bg-[#F12C4C] text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                      {(user.displayName || user.email || 'A')[0].toUpperCase()}
                    </span>
                  )}
                  <span className="truncate">{user.displayName?.split(' ')[0] || 'Artist'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isSigningIn}
                  onClick={() => void signInWithGoogle()}
                  className="h-9 px-3 rounded-lg bg-[#141418] border border-[#26262E] hover:border-[#00E5FF]/60 text-xs font-semibold text-zinc-100 inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                >
                  <LogIn className="w-3.5 h-3.5 text-[#00E5FF]" />
                  <span>{isSigningIn ? 'Signing in...' : 'Sign In'}</span>
                </button>
              )}
            </div>

            {/* Desktop Help Shortcut */}
            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              aria-label="Open English Help Guide"
              title="How to use InfinityStudio"
              className="hidden sm:inline-flex h-9 w-9 rounded-lg bg-[#141418] border border-[#26262E] hover:border-[#00E5FF]/50 text-zinc-300 hover:text-white items-center justify-center shrink-0 cursor-pointer transition-colors"
            >
              <HelpCircle className="w-4 h-4" />
            </button>

            {/* 3-Line Menu Button (Available on BOTH Mobile and Desktop) */}
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open menu and help"
              aria-expanded={drawerOpen}
              className="h-8 w-8 sm:h-9 sm:w-9 rounded-lg bg-[#141418] border border-[#26262E] hover:border-[#F12C4C]/60 text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
            >
              <Menu className="w-4 h-4" />
            </button>

            {notificationFeedback && (
              <div className="hidden md:block absolute right-0 top-12 z-50 px-3 py-2 rounded-lg bg-[#18181D] border border-[#00E5FF]/45 text-[11px] font-medium text-white shadow-xl whitespace-nowrap">
                {notificationFeedback}
              </div>
            )}

            {authError && !drawerOpen && (
              <div className="absolute right-0 top-12 z-50 w-[min(90vw,340px)] rounded-xl bg-[#16161C] border border-rose-500/45 p-3 text-[11px] text-rose-200 shadow-2xl space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <span className="leading-relaxed">{authError}</span>
                  <button
                    type="button"
                    onClick={clearAuthError}
                    aria-label="Close sign-in error"
                    className="text-rose-200 hover:text-white shrink-0 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                {isEmbeddedIframe &&
                  (authErrorCode === 'popup-blocked' ||
                    authErrorCode === 'iframe-restricted' ||
                    authErrorCode === 'unauthorized-domain') && (
                    <a
                      href={window.location.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white text-[#040406] text-[11px] font-bold hover:bg-zinc-100"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>Open in Full Browser Tab</span>
                    </a>
                  )}
              </div>
            )}
          </div>
        </div>

        {/* Smooth Seamless Top Ticker Bar (never freezes or clips mid-scroll) */}
        <div className="h-7 bg-[#09090E] border-t border-[#171721] overflow-hidden flex items-center studio-marquee-wrap">
          <div key={activeMode} className="studio-marquee-track">
            {tickerSegment}
            {tickerSegment}
          </div>
        </div>
      </header>

      {/* Slide-Out Menu Drawer (Mobile + Desktop) */}
      <div
        className={`fixed inset-0 z-50 transition-opacity duration-150 ${
          drawerOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
        aria-hidden={!drawerOpen}
      >
        <div
          onClick={() => setDrawerOpen(false)}
          className="absolute inset-0 bg-black/80"
        />

        <aside
          className={`absolute top-0 right-0 bottom-0 w-[86vw] max-w-[340px] bg-[#0B0B10] border-l border-[#1E1E29] shadow-2xl flex flex-col transition-transform duration-150 ease-out ${
            drawerOpen ? 'translate-x-0' : 'translate-x-full'
          }`}
        >
          <div className="h-14 px-4 border-b border-[#26262E] flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2.5">
              <InfinityLogo className="w-7 h-7 shrink-0" />
              <span className="font-display text-base font-bold text-white">InfinityStudio</span>
            </div>
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              aria-label="Close navigation menu"
              className="h-8 w-8 rounded-lg bg-[#1A1A20] border border-[#2A2A34] text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-5">
            {/* Google Account Card */}
            <div className="rounded-xl bg-[#16161C] border border-[#26262E] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-mono-tabular uppercase tracking-wider text-zinc-400">
                  Artist Account
                </span>
                {user && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-mono-tabular text-emerald-400">
                    <Cloud className="w-3 h-3" />
                    Cloud Sync On
                  </span>
                )}
              </div>

              {user ? (
                <div className="flex items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {user.photoURL ? (
                      <img
                        src={user.photoURL}
                        alt={user.displayName || 'Artist'}
                        className="w-9 h-9 rounded-lg object-cover shrink-0 border border-[#2E2E38]"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-lg bg-[#F12C4C] text-white font-bold flex items-center justify-center shrink-0">
                        {(user.displayName || user.email || 'A')[0].toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-white truncate">
                        {user.displayName || 'Studio Artist'}
                      </div>
                      <div className="text-[11px] text-zinc-400 truncate">{user.email}</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void signOutUser()}
                    className="h-8 px-2.5 rounded-lg bg-[#1E1E26] border border-[#2D2D38] hover:border-rose-500/50 text-xs text-zinc-300 hover:text-white inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sign Out</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    Sign in with Google to back up your projects and sync your artist profile.
                  </p>
                  <button
                    type="button"
                    disabled={isSigningIn}
                    onClick={() => void signInWithGoogle()}
                    className="w-full h-10 rounded-lg bg-white hover:bg-zinc-100 text-[#09090B] text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-60"
                  >
                    <LogIn className="w-4 h-4 text-[#F12C4C]" />
                    <span>{isSigningIn ? 'Connecting Google...' : 'Sign in with Google'}</span>
                  </button>
                </div>
              )}

              {authError && (
                <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 p-2.5 text-[11px] text-rose-200 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <span className="leading-relaxed">{authError}</span>
                    <button
                      type="button"
                      onClick={clearAuthError}
                      className="text-rose-200 hover:text-white shrink-0 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {isEmbeddedIframe &&
                    (authErrorCode === 'popup-blocked' ||
                      authErrorCode === 'iframe-restricted' ||
                      authErrorCode === 'unauthorized-domain') && (
                      <a
                        href={window.location.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white text-[#040406] text-[11px] font-bold hover:bg-zinc-100"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>Open in Full Browser Tab</span>
                      </a>
                    )}
                </div>
              )}
            </div>

            {/* Help & User Guide (English Only) */}
            <button
              type="button"
              onClick={() => navigateAndClose(() => setHelpOpen(true))}
              className="w-full min-h-[46px] px-3.5 py-2.5 rounded-xl bg-[#00E5FF]/10 border border-[#00E5FF]/40 hover:bg-[#00E5FF]/15 text-white flex items-center justify-between gap-3 text-left text-sm font-bold cursor-pointer transition-colors"
            >
              <span className="flex items-center gap-2.5">
                <HelpCircle className="w-5 h-5 text-[#00E5FF] shrink-0" />
                <span>Help: How to Use App</span>
              </span>
              <span className="text-[10px] font-mono-tabular text-[#00E5FF] uppercase">English</span>
            </button>

            {/* Quick Start & File Tools */}
            <div className="space-y-2">
              <div className="px-1 text-[10px] font-mono-tabular uppercase tracking-wider text-zinc-500">
                Create, Save &amp; Export
              </div>

              <button
                type="button"
                onClick={() => navigateAndClose(onNewProject)}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#F12C4C] hover:bg-[#ff3b5c] text-white flex items-center gap-3 text-left text-sm font-bold cursor-pointer transition-colors"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>+ New Project</span>
              </button>

              <button
                type="button"
                onClick={() => navigateAndClose(onSaveProjectClick)}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#16161C] border border-[#26262E] hover:border-[#F12C4C]/50 text-zinc-100 flex items-center gap-3 text-left text-sm font-semibold cursor-pointer transition-colors"
              >
                <BookmarkPlus className="w-4 h-4 text-[#F12C4C] shrink-0" />
                <span>{justSaved ? 'Saved!' : 'Save Current Project'}</span>
              </button>

              <button
                type="button"
                onClick={() => navigateAndClose(onImportAudioClick)}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#16161C] border border-[#26262E] hover:border-[#00E5FF]/50 text-zinc-100 flex items-center gap-3 text-left text-sm font-semibold cursor-pointer transition-colors"
              >
                <Upload className="w-4 h-4 text-[#00E5FF] shrink-0" />
                <span>Import Song / Beat (.mp3/.wav)</span>
              </button>

              <button
                type="button"
                disabled={isExporting}
                onClick={() => navigateAndClose(onExportMixdown)}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#16161C] border border-[#26262E] hover:border-emerald-500/50 text-zinc-100 flex items-center gap-3 text-left text-sm font-semibold disabled:opacity-50 cursor-pointer transition-colors"
              >
                <Download className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>{isExporting ? 'Rendering Mixdown...' : 'Export & Download (.WAV)'}</span>
              </button>
            </div>

            {/* Workspaces */}
            <div className="space-y-2 pt-3 border-t border-[#26262E]">
              <div className="px-1 text-[10px] font-mono-tabular uppercase tracking-wider text-zinc-500">
                Workspaces
              </div>

              <button
                type="button"
                onClick={() => navigateAndClose(() => onChangeMode('projects'))}
                className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border flex items-center justify-between text-left text-sm font-semibold cursor-pointer transition-colors ${
                  activeMode === 'projects'
                    ? 'bg-[#1D1D24] border-[#F12C4C]/60 text-white'
                    : 'bg-[#16161C] border-[#26262E] text-zinc-300 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <FolderOpen className="w-4 h-4 text-[#F12C4C]" />
                  <span>Projects Hub</span>
                </span>
                <span className="px-2 py-0.5 rounded bg-[#26262E] text-[11px] font-mono-tabular">
                  {vaultCount}
                </span>
              </button>

              <button
                type="button"
                onClick={() => navigateAndClose(() => onChangeMode('studio'))}
                className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border flex items-center gap-2.5 text-left text-sm font-semibold cursor-pointer transition-colors ${
                  activeMode === 'studio'
                    ? 'bg-[#1D1D24] border-[#F12C4C]/60 text-white'
                    : 'bg-[#16161C] border-[#26262E] text-zinc-300 hover:text-white'
                }`}
              >
                <MultiTrackIcon className="w-4 h-4 text-[#F12C4C]" />
                <span>Open Studio (DAW)</span>
              </button>

              <button
                type="button"
                onClick={() => navigateAndClose(() => onChangeMode('stems'))}
                className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border flex items-center gap-2.5 text-left text-sm font-semibold cursor-pointer transition-colors ${
                  activeMode === 'stems'
                    ? 'bg-[#1D1D24] border-[#00E5FF]/60 text-white'
                    : 'bg-[#16161C] border-[#26262E] text-zinc-300 hover:text-white'
                }`}
              >
                <StemLayersIcon className="w-4 h-4 text-[#00E5FF]" />
                <span>AI 6-Stem Mixer</span>
              </button>

              <button
                type="button"
                onClick={() => navigateAndClose(() => onChangeMode('master-dj'))}
                className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border flex items-center gap-2.5 text-left text-sm font-semibold cursor-pointer transition-colors ${
                  activeMode === 'master-dj'
                    ? 'bg-[#1D1D24] border-[#10B981]/60 text-white'
                    : 'bg-[#16161C] border-[#26262E] text-zinc-300 hover:text-white'
                }`}
              >
                <Disc3 className="w-4 h-4 text-[#10B981]" />
                <span>Mastering &amp; DJ</span>
              </button>
            </div>

            {/* Alerts & Install */}
            <div className="space-y-2 pt-3 border-t border-[#26262E]">
              <button
                type="button"
                onClick={() => void onToggleNotifications()}
                className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#16161C] border border-[#26262E] text-zinc-200 flex items-center gap-2.5 text-left text-xs font-semibold cursor-pointer"
              >
                {notificationsEnabled ? (
                  <BellRing className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <Bell className="w-4 h-4 text-amber-400 shrink-0" />
                )}
                <span>
                  {notificationPermission === 'denied'
                    ? 'Notifications Blocked in Browser'
                    : notificationsEnabled
                    ? 'Notifications Enabled'
                    : 'Enable Notifications'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => void onTestNotification()}
                className="w-full min-h-[40px] px-3.5 py-2 rounded-xl bg-[#16161C] border border-[#26262E] text-zinc-300 flex items-center gap-2.5 text-left text-xs font-medium cursor-pointer"
              >
                <Send className="w-3.5 h-3.5 text-[#00E5FF] shrink-0" />
                <span>Test Push Alert</span>
              </button>

              <button
                type="button"
                onClick={() => void handleInstallClick()}
                className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#16161C] border border-[#26262E] text-[#00E5FF] flex items-center gap-2.5 text-left text-xs font-semibold cursor-pointer"
              >
                <Smartphone className="w-4 h-4 shrink-0" />
                <span>{isInstalled ? 'App Installed (Offline Ready)' : 'Install Studio App'}</span>
              </button>
            </div>
          </div>

          <div className="p-3.5 border-t border-[#26262E] flex items-center justify-between text-[11px] text-zinc-500">
            <span className="inline-flex items-center gap-1.5">
              <Sliders className="w-3.5 h-3.5 text-[#F12C4C]" />
              <span>InfinityStudio DAW &amp; Stems</span>
            </span>
          </div>
        </aside>
      </div>

      <HelpModal isOpen={helpOpen} onClose={() => setHelpOpen(false)} />

      {showInstallModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#111115] border border-[#26262E] p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg font-bold text-white">Install InfinityStudio</h3>
              <button
                type="button"
                onClick={() => setShowInstallModal(false)}
                className="h-8 w-8 rounded-lg bg-[#1A1A20] border border-[#2A2A34] text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer"
                aria-label="Close install dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {isIOS ? (
              <div className="space-y-3 text-sm text-zinc-300 leading-relaxed">
                <p>Install InfinityStudio directly to your iPhone or iPad Home Screen:</p>
                <ol className="list-decimal list-inside space-y-1.5 text-zinc-200">
                  <li>Tap the <strong>Share</strong> icon in Safari&apos;s toolbar.</li>
                  <li>Scroll down and tap <strong>Add to Home Screen</strong>.</li>
                  <li>Confirm <strong>InfinityStudio</strong> to launch full-screen.</li>
                </ol>
              </div>
            ) : (
              <div className="space-y-3 text-sm text-zinc-300 leading-relaxed">
                <p>
                  InfinityStudio supports offline PWA installation on Chrome, Edge, and Android.
                </p>
                <p className="text-zinc-400 text-xs">
                  Open this page in your browser and select Install App from the address bar or browser menu.
                </p>
              </div>
            )}
            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setShowInstallModal(false)}
                className="px-5 py-2 rounded-lg bg-[#F12C4C] text-white text-xs font-bold hover:bg-[#ff3b5c] cursor-pointer"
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
