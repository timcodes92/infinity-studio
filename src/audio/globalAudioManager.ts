export type PlaybackOwner = 'studio' | 'stems' | 'dj';

class GlobalAudioManager {
  private activeOwner: PlaybackOwner | null = null;
  private stopCallback: (() => void) | null = null;
  private sourcesByOwner: Record<PlaybackOwner, Set<AudioBufferSourceNode>> = {
    studio: new Set(),
    stems: new Set(),
    dj: new Set(),
  };

  public claim(owner: PlaybackOwner, onStop: () => void): void {
    if (this.activeOwner && this.activeOwner !== owner) {
      this.stopOwner(this.activeOwner);
    }
    this.activeOwner = owner;
    this.stopCallback = onStop;
  }

  public release(owner: PlaybackOwner): void {
    if (this.activeOwner === owner) {
      this.activeOwner = null;
      this.stopCallback = null;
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
  }

  public getActiveOwner(): PlaybackOwner | null {
    return this.activeOwner;
  }
}

export const globalAudio = new GlobalAudioManager();
