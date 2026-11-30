import { makeId } from '../audio/defaultProject';
import { StudioProject } from '../types/studio';

const VAULT_STORAGE_KEY = 'infinitystudio_saved_projects_v1';
const MAX_PEAK_POINTS = 160;

function compactPeaks(peaks: number[] | undefined): number[] {
  if (!Array.isArray(peaks) || peaks.length === 0) return [];
  if (peaks.length <= MAX_PEAK_POINTS) {
    return peaks.map((v) => Math.round(Math.max(0, Math.min(1, Number(v) || 0)) * 1000) / 1000);
  }
  const sampled: number[] = [];
  const step = peaks.length / MAX_PEAK_POINTS;
  for (let i = 0; i < MAX_PEAK_POINTS; i++) {
    const idx = Math.min(peaks.length - 1, Math.floor(i * step));
    const val = Number(peaks[idx]) || 0;
    sampled.push(Math.round(Math.max(0, Math.min(1, val)) * 1000) / 1000);
  }
  return sampled;
}

export function compactProjectForVault(project: StudioProject): StudioProject {
  const cloned = JSON.parse(JSON.stringify(project)) as StudioProject;
  return {
    ...cloned,
    updatedAt: cloned.updatedAt || Date.now(),
    tracks: (cloned.tracks || []).map((track) => ({
      ...track,
      clips: (track.clips || []).map((clip) => ({
        ...clip,
        peaks: compactPeaks(clip.peaks),
      })),
    })),
  };
}

function writeVault(projects: StudioProject[]): void {
  try {
    localStorage.setItem(VAULT_STORAGE_KEY, JSON.stringify(projects));
  } catch {
    // Ignore storage quota errors gracefully without crashing the studio
  }
}

export function loadVaultProjects(): StudioProject[] {
  try {
    const raw = localStorage.getItem(VAULT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is StudioProject => Boolean(item && typeof item.id === 'string' && Array.isArray(item.tracks)))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  } catch {
    return [];
  }
}

export function saveProjectToVault(
  project: StudioProject,
  customName?: string,
  options?: { saveAsNewCopy?: boolean }
): { saved: StudioProject; projects: StudioProject[] } {
  const existing = loadVaultProjects();
  const trimmedName = customName?.trim() || project.name.trim() || 'Untitled Studio Session';
  const alreadyInVault = existing.some((p) => p.id === project.id);

  const targetId =
    options?.saveAsNewCopy && alreadyInVault ? makeId('proj') : project.id || makeId('proj');

  const compact = compactProjectForVault({
    ...project,
    id: targetId,
    name: trimmedName,
    updatedAt: Date.now(),
  });

  const next = [compact, ...existing.filter((p) => p.id !== compact.id)].sort(
    (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)
  );
  writeVault(next);
  return { saved: compact, projects: next };
}

export function renameVaultProject(id: string, newName: string): StudioProject[] {
  const trimmed = newName.trim();
  const existing = loadVaultProjects();
  if (!trimmed) return existing;
  const next = existing
    .map((p) => (p.id === id ? { ...p, name: trimmed, updatedAt: Date.now() } : p))
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  writeVault(next);
  return next;
}

export function deleteVaultProject(id: string): StudioProject[] {
  const existing = loadVaultProjects();
  const next = existing.filter((p) => p.id !== id);
  writeVault(next);
  return next;
}
