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
    <rect
      x="12"
      y="12"
      width="488"
      height="488"
      rx="108"
      fill="#0B192C"
      stroke="#1E3A5F"
      strokeWidth="12"
    />
    <g
      fill="none"
      stroke="#FFFFFF"
      strokeWidth="36"
      strokeLinecap="butt"
      strokeLinejoin="round"
    >
      <path d="M 218 368 A 110 110 0 1 1 328 258" />
      <path d="M 234 274 C 256 310 288 324 326 324 A 78 78 0 1 0 326 168" />
    </g>
    <circle cx="218" cy="258" r="42" fill="#FFFFFF" />
  </svg>
);
