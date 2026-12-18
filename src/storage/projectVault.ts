import { makeId } from '../audio/defaultProject';
import { StudioProject } from '../types/studio';

export const VAULT_STORAGE_KEY = 'infinity_studio_projects';
const LEGACY_VAULT_KEY = 'infinitystudio_saved_projects_v1';
const MAX_PEAK_POINTS = 80;
const MAX_CHORDS = 120;
const MAX_LYRICS_CHARS = 4000;

export function normalizeLegacyProjectName(name: string): string {
  if (/^bongo\s*session\s*0*1$/i.test((name || '').trim())) {
    return 'Session 1';
  }
  return name;
}

function compactPeaks(peaks: number[] | undefined, maxPoints = MAX_PEAK_POINTS): number[] {
  if (!Array.isArray(peaks) || peaks.length === 0 || maxPoints <= 0) return [];
  if (peaks.length <= maxPoints) {
    return peaks.map((v) => Math.round(Math.max(0, Math.min(1, Number(v) || 0)) * 100) / 100);
  }
  const sampled: number[] = [];
  const step = peaks.length / maxPoints;
  for (let i = 0; i < maxPoints; i++) {
    const idx = Math.min(peaks.length - 1, Math.floor(i * step));
    const val = Number(peaks[idx]) || 0;
    sampled.push(Math.round(Math.max(0, Math.min(1, val)) * 100) / 100);
  }
  return sampled;
}

export function compactProjectForVault(
  project: StudioProject,
  options?: { stripPeaks?: boolean }
): StudioProject {
  const stripPeaks = Boolean(options?.stripPeaks);
  const cloned = JSON.parse(JSON.stringify(project)) as StudioProject;

  return {
    ...cloned,
    updatedAt: cloned.updatedAt || Date.now(),
    tracks: (cloned.tracks || []).map((track) => ({
      ...track,
      clips: (track.clips || []).map((clip) => ({
        ...clip,
        peaks: stripPeaks ? [] : compactPeaks(clip.peaks, MAX_PEAK_POINTS),
      })),
    })),
    stemData: cloned.stemData
      ? {
          ...cloned.stemData,
          chords: Array.isArray(cloned.stemData.chords)
            ? cloned.stemData.chords.slice(0, stripPeaks ? 32 : MAX_CHORDS)
            : [],
          lyrics:
            typeof cloned.stemData.lyrics === 'string'
              ? cloned.stemData.lyrics.slice(0, stripPeaks ? 500 : MAX_LYRICS_CHARS)
              : '',
        }
      : cloned.stemData,
  };
}

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number };
  return (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22 ||
    e.code === 1014
  );
}

interface WriteVaultResult {
  ok: boolean;
  projects: StudioProject[];
  trimmedOld: boolean;
  strippedPeaks: boolean;
}

function writeVault(projects: StudioProject[]): WriteVaultResult {
  // 1. Try writing full lightweight metadata
  try {
    localStorage.setItem(VAULT_STORAGE_KEY, JSON.stringify(projects));
    return { ok: true, projects, trimmedOld: false, strippedPeaks: false };
  } catch (err) {
    if (!isQuotaError(err)) {
      return { ok: false, projects, trimmedOld: false, strippedPeaks: false };
    }
  }

  // 2. QuotaExceededError fallback: strip waveform peak arrays & long lyrics from all projects
  const stripped = projects.map((p) => compactProjectForVault(p, { stripPeaks: true }));
  try {
    localStorage.setItem(VAULT_STORAGE_KEY, JSON.stringify(stripped));
    return { ok: true, projects: stripped, trimmedOld: false, strippedPeaks: true };
  } catch {
    // Continue to trimming oldest entries if storage is still full
  }

  // 3. Progressive fallback: keep newest projects (starting with index 0, the just-saved project)
  let candidate = [...stripped];
  while (candidate.length > 1) {
    candidate = candidate.slice(0, candidate.length - 1);
    try {
      localStorage.setItem(VAULT_STORAGE_KEY, JSON.stringify(candidate));
      return { ok: true, projects: candidate, trimmedOld: true, strippedPeaks: true };
    } catch {
      // Keep trimming oldest
    }
  }

  // 4. Last-resort single ultra-minimal entry
  if (candidate.length === 1) {
    const minimal: StudioProject = {
      ...candidate[0],
      tracks: candidate[0].tracks.map((tr) => ({
        ...tr,
        clips: tr.clips.map((c) => ({ ...c, peaks: [] })),
      })),
      stemData: {
        ...candidate[0].stemData,
        chords: [],
        lyrics: '',
      },
    };
    try {
      localStorage.setItem(VAULT_STORAGE_KEY, JSON.stringify([minimal]));
      return { ok: true, projects: [minimal], trimmedOld: projects.length > 1, strippedPeaks: true };
    } catch {
      return { ok: false, projects: stripped, trimmedOld: false, strippedPeaks: true };
    }
  }

  return { ok: false, projects: [], trimmedOld: false, strippedPeaks: true };
}

function parseVaultArray(raw: string | null): StudioProject[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is StudioProject => Boolean(item && typeof item.id === 'string' && Array.isArray(item.tracks)))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  } catch {
    return [];
  }
}

export function loadVaultProjects(): StudioProject[] {
  try {
    const current = parseVaultArray(localStorage.getItem(VAULT_STORAGE_KEY));
    if (current.length > 0) {
      let migrated = false;
      const normalized = current.map((p) => {
        const nextName = normalizeLegacyProjectName(p.name);
        if (nextName !== p.name) {
          migrated = true;
          return { ...p, name: nextName };
        }
        return p;
      });
      if (migrated) {
        writeVault(normalized);
      }
      return normalized;
    }

    // Seamless one-time migration from legacy key if present
    const legacy = parseVaultArray(localStorage.getItem(LEGACY_VAULT_KEY));
    if (legacy.length > 0) {
      const compactLegacy = legacy.map((p) =>
        compactProjectForVault({ ...p, name: normalizeLegacyProjectName(p.name) })
      );
      writeVault(compactLegacy);
      return compactLegacy;
    }
    return [];
  } catch {
    return [];
  }
}

export function saveProjectToVault(
  project: StudioProject,
  customName?: string,
  options?: { saveAsNewCopy?: boolean }
): {
  saved: StudioProject;
  projects: StudioProject[];
  ok: boolean;
  trimmedOld: boolean;
  strippedPeaks: boolean;
} {
  const existing = loadVaultProjects();
  const trimmedName = customName?.trim() || project.name.trim() || 'Untitled Studio Session';
  const alreadyInVault = existing.some((p) => p.id === project.id);

  const targetId =
    options?.saveAsNewCopy && alreadyInVault ? makeId('proj') : project.id || makeId('proj');

  const compact = compactProjectForVault({
    ...project,
    id: targetId,
    name: trimmedName,
    updatedAt: project.updatedAt || Date.now(),
  });

  const next = [compact, ...existing.filter((p) => p.id !== compact.id)].sort(
    (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)
  );
  const res = writeVault(next);
  return {
    saved: compact,
    projects: res.projects,
    ok: res.ok,
    trimmedOld: res.trimmedOld,
    strippedPeaks: res.strippedPeaks,
  };
}

export function renameVaultProject(id: string, newName: string): StudioProject[] {
  const trimmed = newName.trim();
  const existing = loadVaultProjects();
  if (!trimmed) return existing;
  const next = existing
    .map((p) => (p.id === id ? { ...p, name: trimmed, updatedAt: Date.now() } : p))
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const res = writeVault(next);
  return res.projects;
}

export function deleteVaultProject(id: string): StudioProject[] {
  const existing = loadVaultProjects();
  const next = existing.filter((p) => p.id !== id);
  const res = writeVault(next);
  return res.projects;
}

const ACTIVE_SESSION_KEY = 'infinitystudio_active_session_v1';
const LOOP_DEFAULT_MIGRATED_KEY = 'infinitystudio_loop_default_off_v1';

export function loadActiveSessionSnapshot(): StudioProject | null {
  try {
    const raw = localStorage.getItem(ACTIVE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StudioProject;
    if (!parsed || typeof parsed.id !== 'string' || !Array.isArray(parsed.tracks)) {
      return null;
    }
    if (!localStorage.getItem(LOOP_DEFAULT_MIGRATED_KEY)) {
      localStorage.setItem(LOOP_DEFAULT_MIGRATED_KEY, '1');
      if (parsed.loopEnabled && parsed.loopStartBar === 1 && parsed.loopEndBar === 5) {
        parsed.loopEnabled = false;
        saveActiveSessionSnapshot(parsed);
      }
    }
    const normalizedName = normalizeLegacyProjectName(parsed.name);
    if (normalizedName !== parsed.name) {
      parsed.name = normalizedName;
      saveActiveSessionSnapshot(parsed);
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveActiveSessionSnapshot(project: StudioProject): void {
  const compact = compactProjectForVault(project);
  try {
    localStorage.setItem(ACTIVE_SESSION_KEY, JSON.stringify(compact));
  } catch (err) {
    if (isQuotaError(err)) {
      try {
        const stripped = compactProjectForVault(project, { stripPeaks: true });
        localStorage.setItem(ACTIVE_SESSION_KEY, JSON.stringify(stripped));
      } catch {
        // ignore quota errors on non-critical autosave
      }
    }
  }
}

