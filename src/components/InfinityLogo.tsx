import React from 'react';

interface InfinityLogoProps {
  className?: string;
}

export const InfinityLogo: React.FC<InfinityLogoProps> = ({ className = 'w-7 h-7' }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 512 512"
    className={className}
    aria-hidden="true"
  >
    <defs>
      <linearGradient id="inf-bg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#131B2B" />
        <stop offset="100%" stopColor="#080B12" />
      </linearGradient>
      <linearGradient id="inf-ring" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#38BDF8" />
        <stop offset="55%" stopColor="#2563EB" />
        <stop offset="100%" stopColor="#0EA5E9" />
      </linearGradient>
    </defs>
    <rect
      x="14"
      y="14"
      width="484"
      height="484"
      rx="124"
      fill="url(#inf-bg)"
      stroke="url(#inf-ring)"
      strokeWidth="16"
    />
    <g
      fill="none"
      stroke="url(#inf-ring)"
      strokeWidth="38"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M 218 368 A 110 110 0 1 1 328 258" />
      <path d="M 234 274 C 256 310 288 324 326 324 A 78 78 0 1 0 326 168" />
    </g>
    <circle cx="218" cy="258" r="40" fill="#E2E8F0" />
    <circle cx="218" cy="258" r="18" fill="#0284C7" />
  </svg>
);
