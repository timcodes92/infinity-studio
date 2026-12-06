import { SharedTrackEntry } from '../types/studio';

const DB_NAME = 'InfinityStudioAudioDB';
const DB_VERSION = 1;
const STORE_NAME = 'audioTracks';
const LEGACY_DB_NAME = 'SautiLabStudioDB';

export interface PersistedAudioRecord {
  id: string;
  entry: SharedTrackEntry;
  fileBlob: Blob;
}

export function purgeLegacyIndexedDB(): void {
  try {
    if (typeof window !== 'undefined' && 'indexedDB' in window) {
      window.indexedDB.deleteDatabase(LEGACY_DB_NAME);
    }
  } catch {
    // ignore cleanup errors in restricted browser frames
  }
}

function openAudioDB(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof window === 'undefined' || !('indexedDB' in window)) {
        resolve(null);
        return;
      }
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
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

export async function saveAudioTrackToDB(
  entry: SharedTrackEntry,
  fileBlob: Blob
): Promise<boolean> {
  const db = await openAudioDB();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const record: PersistedAudioRecord = {
        id: entry.id,
        entry,
        fileBlob,
      };
      store.put(record);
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

export async function loadAllAudioTracksFromDB(): Promise<PersistedAudioRecord[]> {
  const db = await openAudioDB();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const raw = Array.isArray(req.result) ? (req.result as PersistedAudioRecord[]) : [];
        const valid = raw
          .filter((r) => Boolean(r && r.id && r.entry && r.fileBlob))
          .sort((a, b) => (b.entry.addedAt || 0) - (a.entry.addedAt || 0));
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

export async function loadSingleAudioTrackFromDB(id: string): Promise<PersistedAudioRecord | null> {
  const db = await openAudioDB();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(id);
      req.onsuccess = () => {
        db.close();
        const rec = req.result as PersistedAudioRecord | undefined;
        resolve(rec && rec.fileBlob ? rec : null);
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

export async function deleteAudioTrackFromDB(id: string): Promise<void> {
  const db = await openAudioDB();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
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

export async function clearAllAudioTracksDB(): Promise<void> {
  const db = await openAudioDB();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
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
