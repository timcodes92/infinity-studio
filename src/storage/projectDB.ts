// Session-only memory architecture: heavy IndexedDB audio persistence is intentionally disabled
// for instant startup, zero device storage bloat, and clean session privacy.

const LEGACY_DB_NAME = 'SautiLabStudioDB';

export function purgeLegacyIndexedDB(): void {
  try {
    if (typeof window !== 'undefined' && 'indexedDB' in window) {
      window.indexedDB.deleteDatabase(LEGACY_DB_NAME);
    }
  } catch {
    // ignore cleanup errors in restricted browser frames
  }
}
