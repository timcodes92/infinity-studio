import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Disc,
  FolderOpen,
  Layers,
  Mic,
  Music2,
  Search,
  Sliders,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { DrumMachineBoxIcon, PianoKeysIcon, StudioTrackBadge } from './BandLabIcons';
import { SharedTrackEntry, StudioMode, StudioProject, StudioTrack } from '../types/studio';
import { normalizeLegacyProjectName } from '../storage/projectVault';

export type StudioRackTarget = 'drums' | 'synth' | 'vocal' | 'livefx';
type SearchFilter = 'all' | 'projects' | 'tracks' | 'crate' | 'tools';

interface SearchModalProps {
  isOpen: boolean;
  activeProject: StudioProject;
  vaultProjects: StudioProject[];
  sharedTracks: SharedTrackEntry[];
  onClose: () => void;
  onOpenMode: (mode: StudioMode) => void;
  onLoadProject: (proj: StudioProject) => void;
  onOpenStudioFocus: (rackTab: StudioRackTarget, trackId?: string) => void;
  onAddSharedTrackToStudio: (entry: SharedTrackEntry) => void;
  onSplitSharedTrackStems: (entry: SharedTrackEntry) => void;
  onImportAudioClick: () => void;
  onSaveProjectClick: () => void;
}

interface SearchResultItem {
  id: string;
  category: Exclude<SearchFilter, 'all'>;
  title: string;
  subtitle: string;
  keywords: string;
  score: number;
  icon: React.ReactNode;
  actionLabel: string;
  onSelect: () => void;
  secondaryAction?: {
    label: string;
    onSelect: () => void;
  };
}

function scoreMatch(query: string, title: string, subtitle: string, keywords: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const t = title.toLowerCase();
  const s = subtitle.toLowerCase();
  const k = keywords.toLowerCase();
  const terms = q.split(/\s+/).filter(Boolean);

  for (const term of terms) {
    if (!t.includes(term) && !s.includes(term) && !k.includes(term)) {
      return 0;
    }
  }

  let score = 10;
  if (t === q) score += 100;
  else if (t.startsWith(q)) score += 60;
  else if (t.includes(q)) score += 35;
  else if (s.includes(q)) score += 18;
  return score;
}

function rackForTrack(track: StudioTrack): StudioRackTarget {
  if (track.type === 'drums') return 'drums';
  if (track.type === 'synth') return 'synth';
  if (track.type === 'mic') return 'vocal';
  return 'livefx';
}

function keywordsForTrack(track: StudioTrack): string {
  const clipNames = track.clips.map((c) => c.name).join(' ');
  const typeAliases: Record<StudioTrack['type'], string> = {
    mic: 'vocals mic voice recording kurecord sauti autopitch reverb',
    drums: 'beat maker drums ngoma kick snare 808 hihat logdrum perc',
    synth: 'piano kinanda keys chords synth bass violin strings pads melody',
    audio: 'audio song beat track sample mp3 wav',
  };
  return `${track.name} ${track.type} ${track.synthPreset} ${track.drumKit} ${clipNames} ${typeAliases[track.type]}`;
}

function formatDurationShort(sec: number): string {
  const safe = Math.max(0, Math.round(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const SearchModal: React.FC<SearchModalProps> = ({
  isOpen,
  activeProject,
  vaultProjects,
  sharedTracks,
  onClose,
  onOpenMode,
  onLoadProject,
  onOpenStudioFocus,
  onAddSharedTrackToStudio,
  onSplitSharedTrackStems,
  onImportAudioClick,
  onSaveProjectClick,
}) => {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<SearchFilter>('all');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setFilter('all');
    setHighlightedIndex(0);
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [isOpen]);

  const results = useMemo<SearchResultItem[]>(() => {
    if (!isOpen) return [];
    const items: SearchResultItem[] = [];

    // 1. Projects (Active + Saved Vault)
    const seenProjectIds = new Set<string>();
    const allProjects: { proj: StudioProject; isCurrent: boolean }[] = [
      { proj: activeProject, isCurrent: true },
    ];
    for (const vp of vaultProjects) {
      if (vp.id !== activeProject.id) {
        allProjects.push({ proj: vp, isCurrent: false });
      }
    }

    for (const { proj, isCurrent } of allProjects) {
      if (seenProjectIds.has(proj.id)) continue;
      seenProjectIds.add(proj.id);
      const trackCount = proj.tracks?.length || 0;
      const stemInfo = proj.stemData?.trackName && proj.stemData.trackName !== 'No Track Loaded'
        ? ` · ${proj.stemData.trackName}`
        : '';
      const displayProjName = normalizeLegacyProjectName(proj.name);
      const subtitle = `${isCurrent ? 'Current session' : 'Saved project'} · ${proj.bpm} BPM · ${proj.musicalKey} ${proj.musicalScale} · ${trackCount} tracks${stemInfo}`;
      const keywords = `${displayProjName} project session ${proj.bpm} ${proj.musicalKey} ${proj.musicalScale} ${proj.stemData?.trackName || ''}`;
      const score = scoreMatch(query, displayProjName, subtitle, keywords) + (isCurrent ? 4 : 2);
      if (score > 0) {
        items.push({
          id: `proj_${proj.id}`,
          category: 'projects',
          title: displayProjName,
          subtitle,
          keywords,
          score,
          icon: (
            <span className="w-8 h-8 rounded-full bg-[#F12C4C]/18 border border-[#F12C4C]/40 flex items-center justify-center shrink-0 text-[#F12C4C]">
              <FolderOpen className="w-4 h-4" />
            </span>
          ),
          actionLabel: isCurrent ? 'Studio' : 'Open',
          onSelect: () => {
            onClose();
            if (isCurrent) {
              onOpenMode('studio');
            } else {
              onLoadProject(proj);
            }
          },
        });
      }
    }

    // 2. Tracks in Active Session
    for (const track of activeProject.tracks) {
      const clipLabel =
        track.clips.length > 0
          ? `${track.clips.length} clip${track.clips.length === 1 ? '' : 's'}`
          : 'Ready';
      const typeLabel =
        track.type === 'mic'
          ? 'Vocals'
          : track.type === 'drums'
          ? 'Beat Maker'
          : track.type === 'synth'
          ? 'Piano & Synth'
          : 'Audio';
      const subtitle = `${typeLabel} track in ${normalizeLegacyProjectName(activeProject.name)} · ${clipLabel}${track.muted ? ' · Muted' : ''}`;
      const keywords = keywordsForTrack(track);
      const score = scoreMatch(query, track.name, subtitle, keywords) + 3;
      if (score > 0) {
        items.push({
          id: `track_${track.id}`,
          category: 'tracks',
          title: track.name,
          subtitle,
          keywords,
          score,
          icon: <StudioTrackBadge type={track.type} color={track.color} size="sm" />,
          actionLabel: 'Select',
          onSelect: () => {
            onClose();
            onOpenStudioFocus(rackForTrack(track), track.id);
          },
        });
      }
    }

    // 3. Imported Audio Crate Songs / Beats
    for (const entry of sharedTracks) {
      const subtitle = `Audio Crate · ${formatDurationShort(entry.durationSec)} · ${entry.bpm} BPM · ${entry.musicalKey} ${entry.musicalScale}`;
      const keywords = `${entry.name} ${entry.fileName} song wimbo beat audio mp3 wav ${entry.bpm} ${entry.musicalKey} ${entry.musicalScale}`;
      const score = scoreMatch(query, entry.name, subtitle, keywords) + 3;
      if (score > 0) {
        items.push({
          id: `crate_${entry.id}`,
          category: 'crate',
          title: entry.name,
          subtitle,
          keywords,
          score,
          icon: (
            <span className="w-8 h-8 rounded-full bg-[#00E5FF]/18 border border-[#00E5FF]/40 flex items-center justify-center shrink-0 text-[#00E5FF]">
              <Music2 className="w-4 h-4" />
            </span>
          ),
          actionLabel: 'Studio',
          onSelect: () => {
            onClose();
            onAddSharedTrackToStudio(entry);
          },
          secondaryAction: {
            label: 'Stems',
            onSelect: () => {
              onClose();
              onSplitSharedTrackStems(entry);
            },
          },
        });
      }
    }

    // 4. Studio Instruments, Stems & Actions
    const toolEntries: Omit<SearchResultItem, 'score'>[] = [
      {
        id: 'tool_beats',
        category: 'tools',
        title: 'Beat Maker (16-Step Drums)',
        subtitle: 'Studio · Beats · Kick, 808, Snare, Log Drum & Kits',
        keywords: 'beat beats drums drum machine ngoma 808 kick snare amapiano afrobeats trap',
        icon: (
          <span className="w-8 h-8 rounded-full bg-[#FF6D00] flex items-center justify-center shrink-0 text-white">
            <DrumMachineBoxIcon className="w-4 h-4" />
          </span>
        ),
        actionLabel: 'Open',
        onSelect: () => {
          onClose();
          onOpenStudioFocus('drums');
        },
      },
      {
        id: 'tool_piano',
        category: 'tools',
        title: 'Virtual MIDI Piano & Synth',
        subtitle: 'Studio · Piano · Grand Piano, Rhodes, 808 Sub, Warm Pad',
        keywords: 'piano kinanda keys keyboard chords synth melody bass violin strings pad',
        icon: (
          <span className="w-8 h-8 rounded-full bg-[#00C853] flex items-center justify-center shrink-0 text-white">
            <PianoKeysIcon className="w-4 h-4" />
          </span>
        ),
        actionLabel: 'Open',
        onSelect: () => {
          onClose();
          onOpenStudioFocus('synth');
        },
      },
      {
        id: 'tool_vocals',
        category: 'tools',
        title: 'Vocals & AutoPitch FX Rack',
        subtitle: 'Studio · Vocals · Record mic, AutoPitch & Vocal chains',
        keywords: 'vocals vocal mic record kurecord sauti autopitch reverb voice',
        icon: (
          <span className="w-8 h-8 rounded-full bg-[#F12C4C] flex items-center justify-center shrink-0 text-white">
            <Mic className="w-4 h-4" />
          </span>
        ),
        actionLabel: 'Open',
        onSelect: () => {
          onClose();
          onOpenStudioFocus('vocal');
        },
      },
      {
        id: 'tool_stems',
        category: 'tools',
        title: '6-Stem Isolator (Stems)',
        subtitle: 'Stems · Vocals, Bass, Kick & Snare, Guitar/Piano, Hi-Hats, Strings/Pads',
        keywords: 'stems stem split isolator separate vocals bass drums guitar piano violin strings pads moises',
        icon: (
          <span className="w-8 h-8 rounded-full bg-[#00E5FF]/20 border border-[#00E5FF]/45 flex items-center justify-center shrink-0 text-[#00E5FF]">
            <Layers className="w-4 h-4" />
          </span>
        ),
        actionLabel: 'Open',
        onSelect: () => {
          onClose();
          onOpenMode('stems');
        },
      },
      {
        id: 'tool_livefx',
        category: 'tools',
        title: 'Live FX XY & Master EQ',
        subtitle: 'Studio · Live FX · Real-time Filter, Echo, Bass Boost & Limiter',
        keywords: 'live fx filter echo bass boost eq limiter mastering punch',
        icon: (
          <span className="w-8 h-8 rounded-full bg-[#00A8E8] flex items-center justify-center shrink-0 text-white">
            <Zap className="w-4 h-4" />
          </span>
        ),
        actionLabel: 'Open',
        onSelect: () => {
          onClose();
          onOpenStudioFocus('livefx');
        },
      },
      {
        id: 'tool_projects',
        category: 'tools',
        title: 'Projects Vault',
        subtitle: `Projects · View all ${vaultProjects.length} saved sessions & exports`,
        keywords: 'projects vault saved sessions list miradi export wav',
        icon: (
          <span className="w-8 h-8 rounded-full bg-[#1E1E29] border border-[#2E2E3A] flex items-center justify-center shrink-0 text-zinc-200">
            <Disc className="w-4 h-4" />
          </span>
        ),
        actionLabel: 'Open',
        onSelect: () => {
          onClose();
          onOpenMode('projects');
        },
      },
      {
        id: 'tool_import',
        category: 'tools',
        title: 'Import Song or Beat',
        subtitle: 'Upload MP3, WAV, M4A or OGG from your device',
        keywords: 'import upload song beat audio mp3 wav file pakia wimbo',
        icon: (
          <span className="w-8 h-8 rounded-full bg-[#1E1E29] border border-[#2E2E3A] flex items-center justify-center shrink-0 text-[#00E5FF]">
            <Upload className="w-4 h-4" />
          </span>
        ),
        actionLabel: 'Import',
        onSelect: () => {
          onClose();
          onImportAudioClick();
        },
      },
      {
        id: 'tool_save',
        category: 'tools',
        title: 'Save Current Project',
        subtitle: `Save "${normalizeLegacyProjectName(activeProject.name)}" tracks, takes, beats & EQ`,
        keywords: 'save project hifadhi backup cloud',
        icon: (
          <span className="w-8 h-8 rounded-full bg-[#1E1E29] border border-[#2E2E3A] flex items-center justify-center shrink-0 text-emerald-400">
            <BookmarkPlus className="w-4 h-4" />
          </span>
        ),
        actionLabel: 'Save',
        onSelect: () => {
          onClose();
          onSaveProjectClick();
        },
      },
    ];

    for (const tool of toolEntries) {
      const score = scoreMatch(query, tool.title, tool.subtitle, tool.keywords);
      if (score > 0) {
        items.push({ ...tool, score });
      }
    }

    const filtered = filter === 'all' ? items : items.filter((item) => item.category === filter);
    if (query.trim()) {
      filtered.sort((a, b) => b.score - a.score);
    }
    return filtered;
  }, [
    isOpen,
    query,
    filter,
    activeProject,
    vaultProjects,
    sharedTracks,
    onClose,
    onOpenMode,
    onLoadProject,
    onOpenStudioFocus,
    onAddSharedTrackToStudio,
    onSplitSharedTrackStems,
    onImportAudioClick,
    onSaveProjectClick,
  ]);

  useEffect(() => {
    setHighlightedIndex(0);
  }, [query, filter]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (results.length === 0) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setHighlightedIndex((prev) => (prev + 1) % results.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setHighlightedIndex((prev) => (prev - 1 + results.length) % results.length);
      } else if (e.key === 'Enter') {
        const active = results[highlightedIndex] || results[0];
        if (active) {
          e.preventDefault();
          active.onSelect();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, results, highlightedIndex, onClose]);

  useEffect(() => {
    if (!listRef.current) return;
    const el = listRef.current.querySelector(`[data-search-idx="${highlightedIndex}"]`);
    if (el instanceof HTMLElement) {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [highlightedIndex]);

  if (!isOpen) return null;

  const filterTabs: { id: SearchFilter; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'projects', label: 'Projects' },
    { id: 'tracks', label: 'Tracks' },
    { id: 'crate', label: 'Audio Crate' },
    { id: 'tools', label: 'Tools' },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/80 backdrop-blur-sm p-3 sm:p-6 pt-6 sm:pt-16"
      role="dialog"
      aria-modal="true"
      aria-label="Search projects, tracks, and studio tools"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-2xl bg-[#0B0B10] border border-[#26262E] shadow-2xl overflow-hidden flex flex-col max-h-[84vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input Header */}
        <div className="p-3 sm:p-4 border-b border-[#1E1E29] flex items-center gap-2.5">
          <Search className="w-4 h-4 sm:w-5 sm:h-5 text-[#00E5FF] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search projects, tracks, songs, piano, beats, stems..."
            aria-label="Search query"
            className="flex-1 min-w-0 bg-transparent text-sm sm:text-base text-white placeholder-zinc-500 focus:outline-none"
          />
          {query.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
              className="min-h-[36px] min-w-[36px] rounded-lg text-zinc-400 hover:text-white hover:bg-[#18181D] flex items-center justify-center cursor-pointer transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="min-h-[36px] px-2.5 rounded-lg bg-[#141418] border border-[#26262E] text-xs font-semibold text-zinc-300 hover:text-white hover:border-[#3F3F46] cursor-pointer transition-colors whitespace-nowrap"
          >
            Close
          </button>
        </div>

        {/* Category Filter Tabs */}
        <div className="px-3 sm:px-4 py-2 border-b border-[#1E1E29] bg-[#08080C] flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {filterTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                filter === tab.id
                  ? 'bg-[#181822] text-white border border-[#00E5FF]/50'
                  : 'text-zinc-400 hover:text-white hover:bg-[#141418] border border-transparent'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Results List */}
        <div ref={listRef} className="flex-1 overflow-y-auto p-2 sm:p-3 space-y-1">
          {results.length === 0 ? (
            <div className="py-10 px-4 text-center space-y-2">
              <Sliders className="w-6 h-6 text-zinc-600 mx-auto" />
              <p className="text-sm font-semibold text-zinc-300">
                No matches for &ldquo;{query}&rdquo;
              </p>
              <p className="text-xs text-zinc-500">
                Try searching a project name, track like Lead Vocals, or tools like Piano, Beats, or Stems.
              </p>
            </div>
          ) : (
            results.map((item, idx) => {
              const isHighlighted = idx === highlightedIndex;
              return (
                <div
                  key={item.id}
                  data-search-idx={idx}
                  onMouseEnter={() => setHighlightedIndex(idx)}
                  className={`rounded-xl border transition-colors flex items-center gap-2 p-2 sm:px-3 min-h-[52px] ${
                    isHighlighted
                      ? 'bg-[#161620] border-[#00E5FF]/40'
                      : 'bg-transparent border-transparent hover:bg-[#13131A]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={item.onSelect}
                    className="flex-1 min-w-0 flex items-center gap-3 text-left cursor-pointer py-1"
                  >
                    {item.icon}
                    <div className="flex-1 min-w-0">
                      <div className="text-xs sm:text-sm font-semibold text-white truncate">
                        {item.title}
                      </div>
                      <div className="text-[11px] text-zinc-400 truncate">
                        {item.subtitle}
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {item.secondaryAction && (
                      <button
                        type="button"
                        onClick={item.secondaryAction.onSelect}
                        className="min-h-[36px] px-2.5 rounded-lg bg-[#141418] border border-[#2A2A35] hover:border-[#00E5FF]/60 text-[11px] font-semibold text-[#00E5FF] cursor-pointer transition-colors whitespace-nowrap"
                      >
                        {item.secondaryAction.label}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={item.onSelect}
                      className="min-h-[36px] px-2.5 rounded-lg bg-[#1A1A24] border border-[#2A2A35] hover:border-white/30 text-[11px] font-semibold text-zinc-200 cursor-pointer transition-colors whitespace-nowrap"
                    >
                      {item.actionLabel}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer Keyboard Hint */}
        <div className="hidden sm:flex items-center justify-between px-4 py-2 border-t border-[#1E1E29] bg-[#08080C] text-[11px] text-zinc-500">
          <span>{results.length} result{results.length === 1 ? '' : 's'}</span>
          <span>Up/Down to navigate · Enter to open · Esc to close</span>
        </div>
      </div>
    </div>
  );
};
