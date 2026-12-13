import React from 'react';
import {
  BookmarkCheck,
  Download,
  Drum,
  FolderPlus,
  HelpCircle,
  Layers,
  Mic,
  Sliders,
  Upload,
  X,
} from 'lucide-react';

interface HelpModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const HELP_SECTIONS = [
  {
    icon: FolderPlus,
    accent: '#F12C4C',
    title: '1. Start a Project & Open Studio',
    steps: [
      'Open the Projects tab anytime to see your workspace hub.',
      'Click "+ New Project" to start a fresh beat & vocal session, or click "Open Studio" to jump straight into your active timeline.',
      'Sign in with Google inside the 3-line menu (≡) or Projects Hub to save your projects safely to your personal Cloud Vault.',
    ],
  },
  {
    icon: Upload,
    accent: '#00E5FF',
    title: '2. Import Music & Beats',
    steps: [
      'Click "Import Song / Beat" (or the + button on mobile) to load any MP3, WAV, M4A, or OGG file.',
      'Your imported tracks appear in the session Audio Crate at the top and can be dragged or loaded directly into Multi-Track Studio or AI 6-Stem Mixer.',
    ],
  },
  {
    icon: Mic,
    accent: '#F12C4C',
    title: '3. Record Live Vocals with AutoPitch & FX',
    steps: [
      'In Multi-Track Studio, make sure your Vocal Mic track is Armed (red ARM button) and click "Enable Mic".',
      'Choose a Vocal FX preset (Studio Clean, Warm Radio, Heavy Reverb, etc.) and turn on AutoPitch locked to your song key.',
      'Press the red "Rec" button on the transport bar to record directly onto the timeline. Press "Rec" again to stop and save the take.',
    ],
  },
  {
    icon: Drum,
    accent: '#10B981',
    title: '4. Beat Maker (16-Step Sequencer)',
    steps: [
      'Select any Beat Maker / Drums track in Multi-Track Studio and tap steps across Kick, 808, Snare, Log Drum, Hi-Hats, and Clap.',
      'Pick a genre kit (Afrobeats, Amapiano, Trap, Drill, Hip-Hop) or adjust Swing.',
      'Your steps play automatically with the project and export in .WAV — or click "Send Beat to Timeline" to place editable clips.',
    ],
  },
  {
    icon: Layers,
    accent: '#00E5FF',
    title: '5. AI 6-Stem Mixer (Moises Mode)',
    steps: [
      'Switch to AI Stem Mixer to separate any song into Vocals, Drums, Bass, Melody, Percussion, and Backing.',
      'Mute or Solo individual stems, adjust Pitch (semitones) and Speed without changing pitch, or click "Explode Stems to Studio".',
    ],
  },
  {
    icon: Sliders,
    accent: '#F59E0B',
    title: '6. Bass Boost (110Hz), Master EQ & Limiter',
    steps: [
      'Open the Bass Boost & Master Limiter strip inside Multi-Track Studio or AI Stem Mixer to boost sub-bass (-12dB to +15dB at 110Hz) in real time.',
      'Expand EQ & Master to tune Mid/High bands, switch Mastering Profiles (Universal, Fire, Clarity, Tape), and shape punch through the crystal-clear master brickwall limiter.',
    ],
  },
  {
    icon: BookmarkCheck,
    accent: '#10B981',
    title: '7. Save & Download Your Music',
    steps: [
      'Click "Save" or "Save As" to store your complete project—including track positions, splits, Beat Maker patterns, Bass/EQ settings, and full audio files—inside InfinityProjectsDB (plus Google Cloud sync when signed in).',
      'Click "Export .WAV" (or "Download .WAV" on any project card) to render and download your mastered audio file to your phone or PC.',
    ],
  },
];

export const HelpModal: React.FC<HelpModalProps> = ({ isOpen, onClose }) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 sm:p-5">
      <div className="w-full max-w-2xl max-h-[88vh] rounded-2xl bg-[#111115] border border-[#26262E] shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-[#26262E] bg-[#16161C] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl bg-[#F12C4C]/15 border border-[#F12C4C]/35 flex items-center justify-center text-[#F12C4C]">
              <HelpCircle className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display text-base sm:text-lg font-bold text-white">
                How to Use InfinityStudio
              </h2>
              <p className="text-[11px] text-zinc-400">
                Quick-start guide for Recording, Beats, AI Stems, Mastering &amp; Saving
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close help guide"
            className="h-8 w-8 rounded-full bg-[#1E1E26] border border-[#2D2D38] text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3">
          {HELP_SECTIONS.map((sec) => {
            const Icon = sec.icon;
            return (
              <div
                key={sec.title}
                className="rounded-xl bg-[#16161C] border border-[#26262E] p-3.5 sm:p-4 space-y-2"
              >
                <div className="flex items-center gap-2.5">
                  <span
                    className="h-7 w-7 rounded-lg flex items-center justify-center shrink-0"
                    style={{ backgroundColor: `${sec.accent}20`, color: sec.accent }}
                  >
                    <Icon className="w-4 h-4" />
                  </span>
                  <h3 className="font-display text-sm font-bold text-white">{sec.title}</h3>
                </div>
                <ul className="space-y-1.5 pl-9 text-xs text-zinc-300 leading-relaxed list-disc">
                  {sec.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>

        <div className="px-5 py-3.5 border-t border-[#26262E] bg-[#16161C] flex items-center justify-between gap-3 shrink-0">
          <span className="inline-flex items-center gap-1.5 text-[11px] text-zinc-400">
            <Download className="w-3.5 h-3.5 text-[#00E5FF]" />
            <span>Tip: Sign in with Google to back up your projects across sessions.</span>
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-[#F12C4C] hover:bg-[#ff3b5c] text-white text-xs font-bold cursor-pointer transition-colors shrink-0"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
};
