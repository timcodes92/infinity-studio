import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, RotateCcw, ShieldCheck, Sliders, Volume2 } from 'lucide-react';
import {
  audioHub,
  BASS_BOOST_FREQ_HZ,
  createDefaultMastering,
  MASTERING_PRESETS,
} from '../audio/audioContext';
import { MasteringPresetId, MasteringSettings } from '../types/studio';

interface MasterEqLimiterBarProps {
  mastering: MasteringSettings;
  isVisible?: boolean;
  onChangeMastering: (next: MasteringSettings) => void;
  compactMarginClass?: string;
}

const PRESET_LABELS: { id: MasteringPresetId; label: string }[] = [
  { id: 'universal', label: 'Universal' },
  { id: 'fire', label: 'Fire Punch' },
  { id: 'clarity', label: 'Clarity' },
  { id: 'tape', label: 'Warm Tape' },
];

export const MasterEqLimiterBar: React.FC<MasterEqLimiterBarProps> = React.memo(
  ({
    mastering,
    isVisible = true,
    onChangeMastering,
    compactMarginClass = 'mx-2 sm:mx-3 lg:mx-4 mb-2.5',
  }) => {
    const [expanded, setExpanded] = useState(false);
    const [meters, setMeters] = useState<{ peak: number; lufs: number; grDb: number }>({
      peak: 0,
      lufs: -60,
      grDb: 0,
    });

    useEffect(() => {
      if (!isVisible) return;
      const id = window.setInterval(() => {
        const m = audioHub.getMasterMeters();
        const peak = Math.max(m.peakL, m.peakR);
        setMeters((prev) => {
          if (
            Math.abs(prev.peak - peak) < 0.015 &&
            Math.abs(prev.lufs - m.lufs) < 0.4 &&
            Math.abs(prev.grDb - m.grDb) < 0.2
          ) {
            return prev;
          }
          return { peak, lufs: m.lufs, grDb: m.grDb };
        });
      }, 90);
      return () => window.clearInterval(id);
    }, [isVisible]);

    const applyPreset = (presetId: MasteringPresetId) => {
      onChangeMastering({
        ...MASTERING_PRESETS[presetId],
        preset: presetId,
        bypass: false,
      });
    };

    const patchMastering = (patch: Partial<MasteringSettings>) => {
      onChangeMastering({
        ...mastering,
        ...patch,
        eqLowFreq: BASS_BOOST_FREQ_HZ,
        bypass: patch.bypass !== undefined ? patch.bypass : false,
      });
    };

    const bassGain = Number.isFinite(mastering.eqLowGainDb) ? mastering.eqLowGainDb : 0;
    const peakPct = Math.min(100, Math.round(meters.peak * 100));

    return (
      <div
        className={`${compactMarginClass} studio-panel rounded-2xl border border-[#1E1E29] bg-[#0B0B10] min-w-0 overflow-clip`}
      >
        {/* Always-Visible Bass Boost & Master Limiter Quick Strip */}
        <div className="px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 flex-wrap min-w-0">
            <div className="inline-flex items-center gap-1.5 shrink-0">
              <span className="h-7 w-7 rounded-lg bg-[#F12C4C]/15 border border-[#F12C4C]/40 text-[#F12C4C] inline-flex items-center justify-center">
                <Sliders className="w-3.5 h-3.5" />
              </span>
              <div>
                <div className="text-xs font-display font-bold text-white leading-tight">
                  Bass Boost &amp; Master EQ
                </div>
                <div className="text-[10px] font-mono-tabular text-zinc-400">
                  {mastering.bypass
                    ? 'Original Bit-Clean Sound · Unmodified'
                    : `100Hz Lowshelf · Limiter (${mastering.limiterCeilingDb.toFixed(1)} dB)`}
                </div>
              </div>
            </div>

            {/* Real-Time Bass Boost Slider (-12 dB to +15 dB @ 110Hz) */}
            <div className="flex items-center gap-2 bg-[#14141C] border border-[#262634] rounded-xl px-2.5 py-1.5 min-w-[215px] sm:min-w-[260px]">
              <Volume2 className="w-3.5 h-3.5 text-[#00E5FF] shrink-0" />
              <span className="text-[11px] font-semibold text-zinc-200 whitespace-nowrap">
                Bass
              </span>
              <input
                type="range"
                min={-12}
                max={15}
                step={0.5}
                value={bassGain}
                aria-label="Bass Boost 110Hz Lowshelf Gain"
                onChange={(e) => patchMastering({ eqLowGainDb: Number(e.target.value) })}
                className="studio-slider flex-1 min-w-[85px]"
              />
              <span
                className={`font-mono-tabular text-[11px] font-bold w-12 text-right shrink-0 ${
                  bassGain > 0.2
                    ? 'text-[#00E5FF]'
                    : bassGain < -0.2
                      ? 'text-amber-300'
                      : 'text-zinc-300'
                }`}
              >
                {bassGain > 0 ? `+${bassGain.toFixed(1)}` : bassGain.toFixed(1)}dB
              </span>
            </div>

            {/* Quick Bass Boost Presets */}
            <div className="flex items-center gap-1 flex-wrap">
              <button
                type="button"
                onClick={() => onChangeMastering(createDefaultMastering())}
                className={`px-2 py-1 rounded-lg text-[10px] font-mono-tabular font-semibold border cursor-pointer transition-colors ${
                  mastering.bypass
                    ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-300'
                    : 'bg-[#14141C] border-[#262634] text-zinc-400 hover:text-white'
                }`}
              >
                Original
              </button>
              {[
                { label: '+3dB', val: 3 },
                { label: '+6dB', val: 6 },
                { label: '+10dB', val: 10 },
              ].map((q) => (
                <button
                  key={q.label}
                  type="button"
                  onClick={() =>
                    onChangeMastering({
                      ...createDefaultMastering(),
                      bypass: false,
                      eqLowGainDb: q.val,
                    })
                  }
                  className={`px-2 py-1 rounded-lg text-[10px] font-mono-tabular font-semibold border cursor-pointer transition-colors ${
                    Math.abs(bassGain - q.val) < 0.3 && !mastering.bypass
                      ? 'bg-[#00E5FF]/20 border-[#00E5FF]/60 text-[#00E5FF]'
                      : 'bg-[#14141C] border-[#262634] text-zinc-400 hover:text-white'
                  }`}
                >
                  {q.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Live Limiter Protection & Output Peak Bar */}
            <div className="hidden md:flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[#14141C] border border-[#262634]">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <div className="w-16 h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-75 ${
                    peakPct > 88 ? 'bg-[#F12C4C]' : 'bg-gradient-to-r from-emerald-400 to-[#00E5FF]'
                  }`}
                  style={{ width: `${peakPct}%` }}
                />
              </div>
              <span className="font-mono-tabular text-[10px] text-zinc-300 whitespace-nowrap">
                {meters.grDb < -0.2 ? `GR ${meters.grDb.toFixed(1)}dB` : 'CLEAN'}
              </span>
            </div>

            <button
              type="button"
              onClick={() => onChangeMastering({ ...mastering, bypass: !mastering.bypass })}
              className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors ${
                mastering.bypass
                  ? 'bg-emerald-500/15 border-emerald-400/55 text-emerald-300'
                  : 'bg-[#00E5FF]/15 border-[#00E5FF]/55 text-[#00E5FF]'
              }`}
            >
              {mastering.bypass ? 'Original (Clean)' : 'EQ + Limiter ON'}
            </button>

            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="px-2.5 py-1 rounded-lg bg-[#16161E] hover:bg-[#1E1E29] border border-[#262634] text-[11px] font-semibold text-zinc-200 inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              <span>{expanded ? 'Hide EQ' : 'Full EQ & Limiter'}</span>
              {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {/* Expanded Master EQ & Limiter Rack */}
        {expanded && (
          <div className="px-3 sm:px-4 pb-3.5 pt-2.5 border-t border-[#1E1E29] bg-[#08080D] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[10px] font-mono-tabular uppercase tracking-wider text-zinc-400 mr-1">
                  Master Profile:
                </span>
                {PRESET_LABELS.map((p) => {
                  const active = mastering.preset === p.id && !mastering.bypass;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => applyPreset(p.id)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#F12C4C] border-[#F12C4C] text-white'
                          : 'bg-[#14141C] border-[#262634] text-zinc-300 hover:text-white'
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => onChangeMastering(createDefaultMastering())}
                className="px-2.5 py-1 rounded-lg bg-[#14141C] border border-[#262634] hover:border-zinc-500 text-[11px] font-medium text-zinc-300 hover:text-white inline-flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset Defaults</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              {/* 1. Bass Boost 110Hz */}
              <div className="bg-[#111118] border border-[#222230] rounded-xl p-2.5 space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-zinc-300 font-semibold">Bass Boost (100Hz)</span>
                  <span className="font-mono-tabular font-bold text-[#00E5FF]">
                    {bassGain > 0 ? `+${bassGain.toFixed(1)}` : bassGain.toFixed(1)} dB
                  </span>
                </div>
                <input
                  type="range"
                  min={-12}
                  max={15}
                  step={0.5}
                  value={bassGain}
                  onChange={(e) => patchMastering({ eqLowGainDb: Number(e.target.value) })}
                  className="studio-slider w-full"
                />
              </div>

              {/* 2. Mid Presence */}
              <div className="bg-[#111118] border border-[#222230] rounded-xl p-2.5 space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-zinc-300 font-semibold">Mid EQ (1.4kHz)</span>
                  <span className="font-mono-tabular font-bold text-zinc-200">
                    {mastering.eqMidGainDb > 0
                      ? `+${mastering.eqMidGainDb.toFixed(1)}`
                      : mastering.eqMidGainDb.toFixed(1)}{' '}
                    dB
                  </span>
                </div>
                <input
                  type="range"
                  min={-12}
                  max={12}
                  step={0.5}
                  value={mastering.eqMidGainDb}
                  onChange={(e) => patchMastering({ eqMidGainDb: Number(e.target.value) })}
                  className="studio-slider w-full"
                />
              </div>

              {/* 3. High Shelf Air */}
              <div className="bg-[#111118] border border-[#222230] rounded-xl p-2.5 space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-zinc-300 font-semibold">High EQ (10.5kHz)</span>
                  <span className="font-mono-tabular font-bold text-zinc-200">
                    {mastering.eqHighGainDb > 0
                      ? `+${mastering.eqHighGainDb.toFixed(1)}`
                      : mastering.eqHighGainDb.toFixed(1)}{' '}
                    dB
                  </span>
                </div>
                <input
                  type="range"
                  min={-12}
                  max={12}
                  step={0.5}
                  value={mastering.eqHighGainDb}
                  onChange={(e) => patchMastering({ eqHighGainDb: Number(e.target.value) })}
                  className="studio-slider w-full"
                />
              </div>

              {/* 4. Master Limiter Drive */}
              <div className="bg-[#111118] border border-[#222230] rounded-xl p-2.5 space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-zinc-300 font-semibold">Limiter Loudness</span>
                  <span className="font-mono-tabular font-bold text-[#F12C4C]">
                    +{mastering.limiterDriveDb.toFixed(1)} dB
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={6}
                  step={0.2}
                  value={Math.min(6, mastering.limiterDriveDb)}
                  onChange={(e) => patchMastering({ limiterDriveDb: Number(e.target.value) })}
                  className="studio-slider studio-slider-crimson w-full"
                />
              </div>

              {/* 5. Limiter Ceiling & Stereo Width */}
              <div className="bg-[#111118] border border-[#222230] rounded-xl p-2.5 space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-zinc-300 font-semibold">Limiter Ceiling</span>
                  <span className="font-mono-tabular font-bold text-emerald-400">
                    {mastering.limiterCeilingDb.toFixed(1)} dB
                  </span>
                </div>
                <input
                  type="range"
                  min={-4.0}
                  max={-0.1}
                  step={0.1}
                  value={mastering.limiterCeilingDb}
                  onChange={(e) => patchMastering({ limiterCeilingDb: Number(e.target.value) })}
                  className="studio-slider w-full"
                />
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }
);

MasterEqLimiterBar.displayName = 'MasterEqLimiterBar';
