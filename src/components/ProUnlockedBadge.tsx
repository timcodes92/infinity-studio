import React from 'react';

interface ProUnlockedBadgeProps {
  label?: string;
}

export const ProUnlockedBadge: React.FC<ProUnlockedBadgeProps> = ({
  label = 'PRO',
}) => {
  return (
    <span className="inline-flex items-center gap-1.5 text-slate-300 font-mono-tabular text-[10px] font-semibold tracking-widest uppercase whitespace-nowrap shrink-0">
      <span className="w-1.5 h-1.5 rounded-full bg-sky-400/90" />
      <span>{label}</span>
    </span>
  );
};
