import React, { useState } from 'react';
import { Check, Copy, ExternalLink, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface AuthErrorNoticeProps {
  className?: string;
}

export const AuthErrorNotice: React.FC<AuthErrorNoticeProps> = ({ className = '' }) => {
  const { authError, authErrorCode, authHost, firebaseConsoleAuthUrl, clearAuthError } = useAuth();
  const [copiedHost, setCopiedHost] = useState(false);

  if (!authError) return null;

  const isEmbeddedIframe = typeof window !== 'undefined' && window.self !== window.top;
  const showOpenFullTab =
    isEmbeddedIframe &&
    (authErrorCode === 'popup-blocked' ||
      authErrorCode === 'iframe-restricted' ||
      authErrorCode === 'unauthorized-domain');

  const handleCopyHost = async () => {
    if (!authHost) return;
    try {
      await navigator.clipboard.writeText(authHost);
      setCopiedHost(true);
      setTimeout(() => setCopiedHost(false), 2000);
    } catch {
      // Clipboard blocked in some embedded contexts; user can still read authHost directly
    }
  };

  return (
    <div
      className={`rounded-xl bg-[#16161C] border border-rose-500/45 p-3 text-[11px] text-rose-200 space-y-2.5 ${className}`}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="leading-relaxed font-medium">{authError}</span>
        <button
          type="button"
          onClick={clearAuthError}
          aria-label="Dismiss sign-in notice"
          className="text-rose-200 hover:text-white shrink-0 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {authErrorCode === 'unauthorized-domain' && authHost && (
        <div className="rounded-lg bg-[#0D0D12] border border-[#262632] p-2.5 space-y-2 text-zinc-200">
          <div className="text-[10px] font-mono-tabular uppercase tracking-wider text-[#00E5FF]">
            Quick Fix (1-Time Setup)
          </div>
          <ol className="list-decimal list-inside space-y-1 text-[11px] text-zinc-300 leading-relaxed">
            <li>Copy this domain name:</li>
          </ol>

          <div className="flex items-center justify-between gap-2 rounded-lg bg-[#16161E] border border-[#2C2C3A] px-2.5 py-1.5">
            <code className="text-[11px] font-mono-tabular text-white truncate">{authHost}</code>
            <button
              type="button"
              onClick={() => void handleCopyHost()}
              className="px-2 py-1 rounded bg-[#242432] hover:bg-[#323244] text-[10px] font-bold text-[#00E5FF] inline-flex items-center gap-1 shrink-0 cursor-pointer"
            >
              {copiedHost ? (
                <>
                  <Check className="w-3 h-3 text-emerald-400" />
                  <span className="text-emerald-400">Copied!</span>
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" />
                  <span>Copy Domain</span>
                </>
              )}
            </button>
          </div>

          <ol start={2} className="list-decimal list-inside space-y-1 text-[11px] text-zinc-300 leading-relaxed">
            <li>
              Open Firebase Auth Settings, scroll to <strong>Authorized domains</strong>, click{' '}
              <strong>Add domain</strong>, paste &amp; save.
            </li>
            <li>Return here and tap Google Sign In again.</li>
          </ol>

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <a
              href={firebaseConsoleAuthUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#00E5FF] text-[#040406] text-[11px] font-bold hover:bg-[#33ecff]"
            >
              <ExternalLink className="w-3 h-3" />
              <span>Open Firebase Auth Settings</span>
            </a>

            {showOpenFullTab && (
              <a
                href={window.location.href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white text-[#040406] text-[11px] font-bold hover:bg-zinc-100"
              >
                <ExternalLink className="w-3 h-3" />
                <span>Open in Full Browser Tab</span>
              </a>
            )}
          </div>
        </div>
      )}

      {authErrorCode !== 'unauthorized-domain' && showOpenFullTab && (
        <a
          href={window.location.href}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white text-[#040406] text-[11px] font-bold hover:bg-zinc-100"
        >
          <ExternalLink className="w-3 h-3" />
          <span>Open in Full Browser Tab</span>
        </a>
      )}
    </div>
  );
};
