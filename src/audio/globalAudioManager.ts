export type PlaybackOwner = 'studio' | 'stems' | 'dj';

export interface GlobalPlaybackSnapshot {
  owner: PlaybackOwner | null;
  isPlaying: boolean;
  title: string;
  subtitle: string;
  returnLabel: string;
  currentSec: number;
  durationSec: number;
  dismissed: boolean;
  onTogglePlay?: () => void;
  onSeek?: (sec: number) => void;
}

const INITIAL_SNAPSHOT: GlobalPlaybackSnapshot = {
  owner: null,
  isPlaying: false,
  title: '',
  subtitle: '',
  returnLabel: '',
  currentSec: 0,
  durationSec: 0,
  dismissed: true,
};

type SnapshotListener = () => void;

class GlobalAudioManager {
  private activeOwner: PlaybackOwner | null = null;
  private stopCallback: (() => void) | null = null;
  private sourcesByOwner: Record<PlaybackOwner, Set<AudioBufferSourceNode>> = {
    studio: new Set(),
    stems: new Set(),
    dj: new Set(),
  };
  private snapshot: GlobalPlaybackSnapshot = { ...INITIAL_SNAPSHOT };
  private listeners: Set<SnapshotListener> = new Set();

  public subscribe = (listener: SnapshotListener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  public getSnapshot = (): GlobalPlaybackSnapshot => {
    return this.snapshot;
  };

  private emit() {
    this.listeners.forEach((fn) => fn());
  }

  public claim(
    owner: PlaybackOwner,
    onStop: () => void,
    meta?: Partial<Omit<GlobalPlaybackSnapshot, 'owner' | 'dismissed'>>
  ): void {
    if (this.activeOwner && this.activeOwner !== owner) {
      this.stopOwner(this.activeOwner);
    }
    this.activeOwner = owner;
    this.stopCallback = onStop;
    this.snapshot = {
      ...this.snapshot,
      ...meta,
      owner,
      isPlaying: meta?.isPlaying ?? true,
      dismissed: false,
    };
    this.emit();
  }

  public updateMeta(
    owner: PlaybackOwner,
    meta: Partial<Omit<GlobalPlaybackSnapshot, 'owner'>>
  ): void {
    if (this.activeOwner !== owner) return;
    this.snapshot = {
      ...this.snapshot,
      ...meta,
    };
    this.emit();
  }

  public syncProgress(
    owner: PlaybackOwner,
    currentSec: number,
    durationSec: number,
    isPlaying: boolean
  ): void {
    if (this.activeOwner !== owner && this.snapshot.owner !== owner) return;
    if (
      Math.abs(this.snapshot.currentSec - currentSec) < 0.04 &&
      this.snapshot.durationSec === durationSec &&
      this.snapshot.isPlaying === isPlaying
    ) {
      return;
    }
    this.snapshot = {
      ...this.snapshot,
      currentSec,
      durationSec,
      isPlaying,
      dismissed: isPlaying ? false : this.snapshot.dismissed,
    };
    this.emit();
  }

  public release(owner: PlaybackOwner): void {
    if (this.activeOwner === owner) {
      this.activeOwner = null;
      this.stopCallback = null;
      this.snapshot = {
        ...this.snapshot,
        isPlaying: false,
      };
      this.emit();
    }
  }

  public clearOwner(owner: PlaybackOwner): void {
    if (this.activeOwner === owner || this.snapshot.owner === owner) {
      this.activeOwner = null;
      this.stopCallback = null;
      this.snapshot = { ...INITIAL_SNAPSHOT };
      this.emit();
    }
  }

  public dismissStopped(): void {
    if (!this.snapshot.isPlaying) {
      this.stopAll();
      this.snapshot = { ...INITIAL_SNAPSHOT };
      this.emit();
    }
  }

  public registerSource(owner: PlaybackOwner, src: AudioBufferSourceNode): void {
    this.sourcesByOwner[owner].add(src);
    const cleanup = () => {
      this.sourcesByOwner[owner].delete(src);
    };
    try {
      src.addEventListener('ended', cleanup, { once: true });
    } catch {
      src.onended = cleanup;
    }
  }

  public stopSourcesForOwner(owner: PlaybackOwner): void {
    const bucket = this.sourcesByOwner[owner];
    if (bucket.size === 0) return;
    const nodes = Array.from(bucket);
    bucket.clear();
    for (const src of nodes) {
      try {
        src.stop();
      } catch {
        // ignore if already stopped
      }
      try {
        src.disconnect();
      } catch {
        // ignore
      }
    }
  }

  public stopOwner(owner: PlaybackOwner): void {
    if (this.activeOwner === owner && this.stopCallback) {
      const cb = this.stopCallback;
      this.activeOwner = null;
      this.stopCallback = null;
      try {
        cb();
      } catch {
        // ignore
      }
    }
    this.stopSourcesForOwner(owner);
    if (this.snapshot.owner === owner) {
      this.snapshot = {
        ...this.snapshot,
        isPlaying: false,
      };
      this.emit();
    }
  }

  public stopAll(): void {
    if (this.stopCallback) {
      const cb = this.stopCallback;
      this.activeOwner = null;
      this.stopCallback = null;
      try {
        cb();
      } catch {
        // ignore
      }
    }
    this.stopSourcesForOwner('studio');
    this.stopSourcesForOwner('stems');
    this.stopSourcesForOwner('dj');
    this.activeOwner = null;
    this.snapshot = { ...INITIAL_SNAPSHOT };
    this.emit();
  }

  public pauseAllForBackground(): void {
    if (this.activeOwner) {
      this.stopOwner(this.activeOwner);
    }
    this.stopSourcesForOwner('studio');
    this.stopSourcesForOwner('stems');
    this.stopSourcesForOwner('dj');
    if (this.snapshot.isPlaying) {
      this.snapshot = {
        ...this.snapshot,
        isPlaying: false,
      };
      this.emit();
    }
  }

  public getActiveOwner(): PlaybackOwner | null {
    return this.activeOwner;
  }
}

export const globalAudio = new GlobalAudioManager();
