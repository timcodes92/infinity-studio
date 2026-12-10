import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { StudioProject } from '../types/studio';
import { createDefaultMastering } from '../audio/audioContext';
import { makeId } from '../audio/defaultProject';

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned && SAFE_ID_REGEX.test(cleaned) ? cleaned : makeId('proj');
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function stripUndefinedDeep<T>(val: T): T {
  if (Array.isArray(val)) {
    return val.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return val;
}

function compactPeaks(peaks: number[] | undefined, maxPoints = 40): number[] {
  if (!Array.isArray(peaks) || peaks.length === 0) return [];
  if (peaks.length <= maxPoints) {
    return peaks.map((p) => Math.round(clamp(Number(p) || 0, 0, 1) * 100) / 100);
  }
  const out: number[] = [];
  const step = peaks.length / maxPoints;
  for (let i = 0; i < maxPoints; i++) {
    const idx = Math.min(peaks.length - 1, Math.floor(i * step));
    out.push(Math.round(clamp(Number(peaks[idx]) || 0, 0, 1) * 100) / 100);
  }
  return out;
}

function buildCloudPayload(project: StudioProject, uid: string) {
  const safeId = sanitizeId(project.id);
  const safeTracks = (project.tracks || []).slice(0, 24).map((tr) => ({
    ...tr,
    id: sanitizeId(tr.id || makeId('trk')),
    name: (tr.name || 'Track').slice(0, 64),
    clips: (tr.clips || []).slice(0, 32).map((c) => ({
      ...c,
      id: sanitizeId(c.id || makeId('clip')),
      name: (c.name || 'Clip').slice(0, 80),
      peaks: compactPeaks(c.peaks, 40),
      synthNotes: Array.isArray(c.synthNotes) ? c.synthNotes.slice(0, 256) : undefined,
    })),
  }));

  const clipCount = clamp(
    safeTracks.reduce((sum, tr) => sum + tr.clips.length, 0),
    0,
    512
  );

  const safeStemData = {
    trackName: ((project.stemData?.trackName || 'No Track Loaded').trim() || 'No Track Loaded').slice(0, 120),
    ...(project.stemData?.audioBlobId ? { audioBlobId: project.stemData.audioBlobId } : {}),
    detectedBpm: clamp(Number(project.stemData?.detectedBpm ?? project.bpm ?? 112), 40, 240),
    detectedKey: ((project.stemData?.detectedKey || project.musicalKey || 'A').trim() || 'A').slice(0, 8),
    detectedScale: ((project.stemData?.detectedScale || project.musicalScale || 'Minor').trim() || 'Minor').slice(0, 32),
    chords: Array.isArray(project.stemData?.chords) ? project.stemData.chords.slice(0, 80) : [],
    lyrics: typeof project.stemData?.lyrics === 'string' ? project.stemData.lyrics.slice(0, 2500) : '',
    ...(project.stemData?.stemVol ? { stemVol: project.stemData.stemVol } : {}),
    ...(project.stemData?.stemMute ? { stemMute: project.stemData.stemMute } : {}),
    ...(project.stemData?.stemSolo ? { stemSolo: project.stemData.stemSolo } : {}),
    ...(project.stemData?.pitchSemitones !== undefined
      ? { pitchSemitones: clamp(Number(project.stemData.pitchSemitones), -12, 12) }
      : {}),
    ...(project.stemData?.playbackSpeed !== undefined
      ? { playbackSpeed: clamp(Number(project.stemData.playbackSpeed), 0.5, 1.5) }
      : {}),
  };

  return stripUndefinedDeep({
    id: safeId,
    ownerId: uid,
    name: (project.name || 'Untitled Project').trim().slice(0, 120) || 'Untitled Project',
    bpm: clamp(Number(project.bpm) || 112, 40, 240),
    musicalKey: ((project.musicalKey || 'A').trim() || 'A').slice(0, 8),
    musicalScale: ((project.musicalScale || 'Minor').trim() || 'Minor').slice(0, 32),
    loopEnabled: Boolean(project.loopEnabled),
    loopStartBar: clamp(Number(project.loopStartBar) || 1, 1, 256),
    loopEndBar: clamp(Number(project.loopEndBar) || 5, 1, 256),
    metronomeEnabled: Boolean(project.metronomeEnabled),
    micLatencyMs: clamp(Number(project.micLatencyMs) || 35, 0, 500),
    tracks: safeTracks,
    mastering: project.mastering || createDefaultMastering(),
    stemData: safeStemData,
    ...(project.djDecks ? { djDecks: project.djDecks } : {}),
    trackCount: clamp(safeTracks.length, 0, 24),
    clipCount,
  });
}

function toTimestampMs(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number') return val;
  if (val && typeof val === 'object' && 'seconds' in (val as Record<string, unknown>)) {
    const sec = Number((val as { seconds?: number }).seconds) || 0;
    return sec * 1000;
  }
  return Date.now();
}

export async function listCloudProjects(uid: string): Promise<StudioProject[]> {
  const path = `users/${uid}/projects`;
  try {
    const q = query(collection(db, 'users', uid, 'projects'), where('ownerId', '==', uid), limit(40));
    const snap = await getDocs(q);
    const items: StudioProject[] = [];
    snap.forEach((docSnap) => {
      const data = docSnap.data();
      if (!data || typeof data.id !== 'string' || !Array.isArray(data.tracks)) return;
      items.push({
        id: data.id,
        name: data.name || 'Untitled Project',
        updatedAt: toTimestampMs(data.updatedAt),
        bpm: Number(data.bpm) || 112,
        musicalKey: data.musicalKey || 'A',
        musicalScale: data.musicalScale || 'Minor',
        loopEnabled: Boolean(data.loopEnabled),
        loopStartBar: Number(data.loopStartBar) || 1,
        loopEndBar: Number(data.loopEndBar) || 5,
        metronomeEnabled: Boolean(data.metronomeEnabled),
        micLatencyMs: Number(data.micLatencyMs) || 35,
        tracks: data.tracks,
        mastering: data.mastering,
        stemData: data.stemData,
        djDecks: data.djDecks,
      });
    });
    return items.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveCloudProject(uid: string, project: StudioProject): Promise<StudioProject> {
  const payload = buildCloudPayload(project, uid);
  const path = `users/${uid}/projects/${payload.id}`;
  const docRef = doc(db, 'users', uid, 'projects', payload.id);

  try {
    const existingSnap = await getDoc(docRef);
    if (!existingSnap.exists()) {
      await setDoc(docRef, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const updatePayload = stripUndefinedDeep({
        name: payload.name,
        bpm: payload.bpm,
        musicalKey: payload.musicalKey,
        musicalScale: payload.musicalScale,
        loopEnabled: payload.loopEnabled,
        loopStartBar: payload.loopStartBar,
        loopEndBar: payload.loopEndBar,
        metronomeEnabled: payload.metronomeEnabled,
        micLatencyMs: payload.micLatencyMs,
        tracks: payload.tracks,
        mastering: payload.mastering,
        stemData: payload.stemData,
        ...(payload.djDecks ? { djDecks: payload.djDecks } : {}),
        trackCount: payload.trackCount,
        clipCount: payload.clipCount,
        updatedAt: serverTimestamp(),
      });
      await updateDoc(docRef, updatePayload);
    }

    return {
      ...project,
      id: payload.id,
      name: payload.name,
      updatedAt: Date.now(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function renameCloudProject(uid: string, projectId: string, newName: string): Promise<void> {
  const safeId = sanitizeId(projectId);
  const trimmed = newName.trim().slice(0, 120);
  if (!trimmed) return;
  const path = `users/${uid}/projects/${safeId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'projects', safeId), {
      name: trimmed,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteCloudProject(uid: string, projectId: string): Promise<void> {
  const safeId = sanitizeId(projectId);
  const path = `users/${uid}/projects/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'projects', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}
