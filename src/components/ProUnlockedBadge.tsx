import React from 'react';

interface ProUnlockedBadgeProps {
  label?: string;
}

export const ProUnlockedBadge: React.FC<ProUnlockedBadgeProps> = ({
  label = 'PRO UNLOCKED',
}) => {
  return (
    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full border border-[#00E5FF]/35 bg-[#00E5FF]/10 backdrop-blur-md text-[#00E5FF] font-mono-tabular text-[10px] font-semibold tracking-wider whitespace-nowrap shrink-0 shadow-[0_0_12px_rgba(0,229,255,0.18)]">
      {label}
    </span>
  );
};
