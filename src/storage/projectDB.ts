import { StudioProject } from '../types/studio';
import { normalizeLegacyProjectName } from './projectVault';

const DB_NAME = 'InfinityProjectsDB';
const DB_VERSION = 1;
const PROJECTS_STORE = 'projects';
const PROJECT_AUDIO_STORE = 'projectAudio';
const LEGACY_DB_NAMES = ['SautiLabStudioDB', 'InfinityStudioAudioDB'];

export interface PersistedProjectAudioRecord {
  id: string;
  arrayBuffer: ArrayBuffer;
  name: string;
  mimeType: string;
  updatedAt: number;
}

export function purgeLegacyIndexedDB(): void {
  try {
    if (typeof window !== 'undefined' && 'indexedDB' in window) {
      for (const legacyName of LEGACY_DB_NAMES) {
        window.indexedDB.deleteDatabase(legacyName);
      }
    }
  } catch {
    // Ignore cleanup errors in restricted browser frames
  }
}

function openInfinityProjectsDB(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof window === 'undefined' || !('indexedDB' in window)) {
        resolve(null);
        return;
      }
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(PROJECTS_STORE)) {
          db.createObjectStore(PROJECTS_STORE, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(PROJECT_AUDIO_STORE)) {
          db.createObjectStore(PROJECT_AUDIO_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveProjectToInfinityDB(project: StudioProject): Promise<boolean> {
  const db = await openInfinityProjectsDB();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(PROJECTS_STORE, 'readwrite');
      const store = tx.objectStore(PROJECTS_STORE);
      const clone = JSON.parse(JSON.stringify(project)) as StudioProject;
      clone.updatedAt = clone.updatedAt || Date.now();
      store.put(clone);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function loadAllProjectsFromInfinityDB(): Promise<StudioProject[]> {
  const db = await openInfinityProjectsDB();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(PROJECTS_STORE, 'readonly');
      const store = tx.objectStore(PROJECTS_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const raw = Array.isArray(req.result) ? (req.result as StudioProject[]) : [];
        const valid = raw
          .filter((p) => Boolean(p && typeof p.id === 'string' && Array.isArray(p.tracks)))
          .map((p) => {
            const nextName = normalizeLegacyProjectName(p.name);
            return nextName !== p.name ? { ...p, name: nextName } : p;
          })
          .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        db.close();
        resolve(valid);
      };
      req.onerror = () => {
        db.close();
        resolve([]);
      };
    } catch {
      db.close();
      resolve([]);
    }
  });
}

export async function loadSingleProjectFromInfinityDB(id: string): Promise<StudioProject | null> {
  const db = await openInfinityProjectsDB();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(PROJECTS_STORE, 'readonly');
      const store = tx.objectStore(PROJECTS_STORE);
      const req = store.get(id);
      req.onsuccess = () => {
        db.close();
        const proj = req.result as StudioProject | undefined;
        if (proj && typeof proj.id === 'string' && Array.isArray(proj.tracks)) {
          const nextName = normalizeLegacyProjectName(proj.name);
          resolve(nextName !== proj.name ? { ...proj, name: nextName } : proj);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function renameProjectInInfinityDB(id: string, newName: string): Promise<void> {
  const trimmed = newName.trim();
  if (!trimmed) return;
  const existing = await loadSingleProjectFromInfinityDB(id);
  if (!existing) return;
  await saveProjectToInfinityDB({
    ...existing,
    name: trimmed,
    updatedAt: Date.now(),
  });
}

export async function deleteProjectFromInfinityDB(id: string): Promise<void> {
  const db = await openInfinityProjectsDB();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(PROJECTS_STORE, 'readwrite');
      tx.objectStore(PROJECTS_STORE).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function saveAudioBufferToInfinityDB(
  record: PersistedProjectAudioRecord
): Promise<boolean> {
  if (!record.id || !record.arrayBuffer || record.arrayBuffer.byteLength === 0) return false;
  const db = await openInfinityProjectsDB();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(PROJECT_AUDIO_STORE, 'readwrite');
      const store = tx.objectStore(PROJECT_AUDIO_STORE);
      store.put({
        id: record.id,
        arrayBuffer: record.arrayBuffer.slice(0),
        name: record.name || 'Track Audio',
        mimeType: record.mimeType || 'audio/wav',
        updatedAt: record.updatedAt || Date.now(),
      } satisfies PersistedProjectAudioRecord);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function loadAudioBufferFromInfinityDB(
  id: string
): Promise<PersistedProjectAudioRecord | null> {
  const db = await openInfinityProjectsDB();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(PROJECT_AUDIO_STORE, 'readonly');
      const store = tx.objectStore(PROJECT_AUDIO_STORE);
      const req = store.get(id);
      req.onsuccess = () => {
        db.close();
        const rec = req.result as PersistedProjectAudioRecord | undefined;
        if (rec && rec.arrayBuffer instanceof ArrayBuffer && rec.arrayBuffer.byteLength > 0) {
          resolve(rec);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function pruneUnusedAudioBuffersInInfinityDB(
  keepIds: Set<string>
): Promise<void> {
  const db = await openInfinityProjectsDB();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(PROJECT_AUDIO_STORE, 'readwrite');
      const store = tx.objectStore(PROJECT_AUDIO_STORE);
      const keysReq = store.getAllKeys();
      keysReq.onsuccess = () => {
        const keys = Array.isArray(keysReq.result) ? keysReq.result : [];
        for (const k of keys) {
          const id = String(k);
          if (!keepIds.has(id)) {
            store.delete(k);
          }
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export interface PersistedAudioMetadata {
  id: string;
  name: string;
  mimeType: string;
  updatedAt: number;
  byteLength: number;
}

export async function listAllRecordedAudioFromInfinityDB(): Promise<PersistedAudioMetadata[]> {
  const db = await openInfinityProjectsDB();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(PROJECT_AUDIO_STORE, 'readonly');
      const store = tx.objectStore(PROJECT_AUDIO_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as PersistedProjectAudioRecord[]) : [];
        const recordings: PersistedAudioMetadata[] = rows
          .filter((r) => Boolean(r && typeof r.id === 'string' && r.id.startsWith('aud_')))
          .map((r) => ({
            id: r.id,
            name: r.name || 'Vocal Take',
            mimeType: r.mimeType || 'audio/wav',
            updatedAt: r.updatedAt || 0,
            byteLength: r.arrayBuffer instanceof ArrayBuffer ? r.arrayBuffer.byteLength : 0,
          }))
          .sort((a, b) => b.updatedAt - a.updatedAt);
        db.close();
        resolve(recordings);
      };
      req.onerror = () => {
        db.close();
        resolve([]);
      };
    } catch {
      db.close();
      resolve([]);
    }
  });
}

export async function deleteAudioBufferFromInfinityDB(id: string): Promise<boolean> {
  if (!id) return false;
  const db = await openInfinityProjectsDB();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(PROJECT_AUDIO_STORE, 'readwrite');
      tx.objectStore(PROJECT_AUDIO_STORE).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

