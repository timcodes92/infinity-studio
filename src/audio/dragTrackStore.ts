import { useSyncExternalStore } from 'react';
import { SharedTrackEntry } from '../types/studio';

export const SHARED_TRACK_MIME = 'application/x-infinitystudio-track';

let currentDraggedTrack: SharedTrackEntry | null = null;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((fn) => fn());
}

export function setDraggingSharedTrack(entry: SharedTrackEntry | null): void {
  if (currentDraggedTrack === entry) return;
  currentDraggedTrack = entry;
  emit();
}

export function getDraggingSharedTrack(): SharedTrackEntry | null {
  return currentDraggedTrack;
}

export function useDraggingSharedTrack(): SharedTrackEntry | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => currentDraggedTrack
  );
}

export function extractDroppedTrackEntry(
  dataTransfer: DataTransfer,
  sharedTracks: SharedTrackEntry[]
): SharedTrackEntry | null {
  const id =
    dataTransfer.getData(SHARED_TRACK_MIME) ||
    dataTransfer.getData('text/plain');
  if (id) {
    const matched = sharedTracks.find((t) => t.id === id);
    if (matched) return matched;
  }
  return currentDraggedTrack;
}

export function isSharedTrackDragEvent(dataTransfer: DataTransfer | null): boolean {
  if (currentDraggedTrack) return true;
  if (!dataTransfer) return false;
  return (
    Array.from(dataTransfer.types || []).includes(SHARED_TRACK_MIME) ||
    Array.from(dataTransfer.types || []).includes('text/plain')
  );
}
