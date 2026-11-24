import React from 'react';

interface ProUnlockedBadgeProps {
  label?: string;
}

export const ProUnlockedBadge: React.FC<ProUnlockedBadgeProps> = ({
  label = 'PRO UNLOCKED',
}) => {
  return (
    <span className="inline-flex items-center px-1.5 py-0.5 rounded-sm border border-[#00E5FF]/35 bg-[#00E5FF]/10 text-[#00E5FF] font-mono-tabular text-[10px] font-semibold tracking-wider whitespace-nowrap shrink-0">
      {label}
    </span>
  );
};
