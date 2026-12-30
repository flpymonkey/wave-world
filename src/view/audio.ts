import type { AudioMap } from '../data/types';

const MUTE_KEY = 'waveworld_muted_v1';
const MUSIC_GAIN = 0.35;

const DEFAULT_AUDIO_MAP: AudioMap = {
  'Wave song': 'wave-song',
  'Wave happy song': 'wave-happy-song',
  'wilhelm-scream': 'wilhelm-scream',
  buy: 'buy',
  nobuy: 'nobuy',
  coinpickup: 'coinpickup',
  Powerup: 'powerup',
  grunt: 'grunt',
};

type AudioExt = 'm4a' | 'ogg';

function probePreferredFormat(): { primary: AudioExt; fallback: AudioExt } {
  try {
    const probe = document.createElement('audio');
    // Prefer AAC (.m4a) first for iOS Safari / WebKit reliability.
    const canM4a = probe.canPlayType('audio/mp4; codecs="mp4a.40.2"');
    if (canM4a === 'probably' || canM4a === 'maybe') {
      return { primary: 'm4a', fallback: 'ogg' };
    }
    const canOgg = probe.canPlayType('audio/ogg; codecs="vorbis"');
    if (canOgg === 'probably' || canOgg === 'maybe') {
      return { primary: 'ogg', fallback: 'm4a' };
    }
  } catch {
    // Ignore probe errors in restricted environments.
  }
  return { primary: 'm4a', fallback: 'ogg' };
}

function readMuted(): boolean {
  try {
    return window.localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeMuted(muted: boolean): void {
  try {
    window.localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
  } catch {
    // Ignore private-mode / quota errors.
  }
}

function createAudioContext(): AudioContext | null {
  try {
    const w = window as unknown as {
      AudioContext?: typeof AudioContext;
      webkitAudioContext?: typeof AudioContext;
    };
    const Ctor = w.AudioContext ?? w.webkitAudioContext;
    if (!Ctor) return null;
    return new Ctor();
  } catch {
    return null;
  }
}

export class AudioManager {
  private readonly audioMap: AudioMap;
  private readonly formats: { primary: AudioExt; fallback: AudioExt };
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private readonly rawBuffers = new Map<string, ArrayBuffer>();
  private readonly decodedBuffers = new Map<string, AudioBuffer>();
  private readonly fetchPromises = new Map<string, Promise<ArrayBuffer | null>>();
  private readonly decodingKeys = new Set<string>();
  private musicSource: AudioBufferSourceNode | null = null;
  private musicGainNode: GainNode | null = null;
  private unlocked = false;
  private paused = false;
  private muted: boolean;
  private screamPlayed = false;
  private shouldLoopMusic = true;

  constructor(audioMap?: AudioMap) {
    this.audioMap = { ...DEFAULT_AUDIO_MAP, ...(audioMap ?? {}) };
    this.formats = probePreferredFormat();
    this.muted = readMuted();
    this.preloadRawAssets();
  }

  private resolveStem(clipName: string): string {
    return this.audioMap[clipName] ?? clipName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  }

  private preloadRawAssets(): void {
    const stems = new Set(Object.values(this.audioMap));
    // Skip unused menu track so mobile initial fetch stays lean.
    stems.delete('wave-happy-song');
    for (const stem of stems) {
      void this.fetchStem(stem);
    }
  }

  private fetchStem(stem: string): Promise<ArrayBuffer | null> {
    const existing = this.fetchPromises.get(stem);
    if (existing) return existing;

    const promise = (async (): Promise<ArrayBuffer | null> => {
      const tryExt = async (ext: AudioExt): Promise<ArrayBuffer | null> => {
        try {
          const res = await fetch(`./audio/${stem}.${ext}`);
          if (!res.ok) return null;
          return await res.arrayBuffer();
        } catch {
          return null;
        }
      };

      const primaryBuf = await tryExt(this.formats.primary);
      if (primaryBuf) {
        this.rawBuffers.set(stem, primaryBuf);
        if (this.ctx && this.unlocked) {
          void this.decodeStem(stem);
        }
        return primaryBuf;
      }
      const fallbackBuf = await tryExt(this.formats.fallback);
      if (fallbackBuf) {
        this.rawBuffers.set(stem, fallbackBuf);
        if (this.ctx && this.unlocked) {
          void this.decodeStem(stem);
        }
        return fallbackBuf;
      }
      return null;
    })();

    this.fetchPromises.set(stem, promise);
    return promise;
  }

  private async fetchStemUrl(url: string): Promise<ArrayBuffer | null> {
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      return await res.arrayBuffer();
    } catch {
      return null;
    }
  }

  private async decodeStem(stem: string): Promise<AudioBuffer | null> {
    const cached = this.decodedBuffers.get(stem);
    if (cached) return cached;
    if (!this.ctx || this.decodingKeys.has(stem)) return null;

    let raw = this.rawBuffers.get(stem);
    if (!raw) {
      raw = (await this.fetchStem(stem)) ?? undefined;
    }
    if (!raw || !this.ctx) return null;

    this.decodingKeys.add(stem);
    try {
      let decoded: AudioBuffer;
      try {
        // Slice before decoding so original ArrayBuffer stays intact across retries.
        decoded = await this.ctx.decodeAudioData(raw.slice(0));
      } catch {
        const altExt = this.formats.fallback;
        if (!altExt) return null;
        const altRaw = await this.fetchStemUrl(`./audio/${stem}.${altExt}`);
        if (!altRaw || !this.ctx) return null;
        this.rawBuffers.set(stem, altRaw);
        decoded = await this.ctx.decodeAudioData(altRaw.slice(0));
      }
      this.decodedBuffers.set(stem, decoded);
      if (stem === this.resolveStem('Wave song') && this.shouldLoopMusic && !this.musicSource) {
        this.startMusicLoop();
      }
      return decoded;
    } catch {
      return null;
    } finally {
      this.decodingKeys.delete(stem);
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    writeMuted(this.muted);
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setValueAtTime(this.muted ? 0 : 1, this.ctx.currentTime);
    }
    return this.muted;
  }

  unlock(): void {
    if (!this.ctx) {
      this.ctx = createAudioContext();
      if (!this.ctx) return;
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 1;
      this.masterGain.connect(this.ctx.destination);
    }

    try {
      if (this.ctx.state !== 'running' && !this.paused) {
        void this.ctx.resume().catch(() => {});
      }
      // iOS Safari unlock: play a silent 1-sample buffer synchronously inside gesture.
      if (!this.unlocked) {
        const silent = this.ctx.createBuffer(1, 1, 22050);
        const src = this.ctx.createBufferSource();
        src.buffer = silent;
        src.connect(this.ctx.destination);
        src.start(0);
        this.unlocked = true;

        for (const stem of new Set(Object.values(this.audioMap))) {
          if (stem !== 'wave-happy-song') {
            void this.decodeStem(stem);
          }
        }
      }
    } catch {
      // Never throw when audio hardware/context is unavailable.
    }

    if (this.shouldLoopMusic && !this.musicSource) {
      this.startMusicLoop();
    }
  }

  private startMusicLoop(restartFromZero = false): void {
    if (!this.ctx || !this.masterGain || !this.unlocked) return;
    const stem = this.resolveStem('Wave song');
    const buf = this.decodedBuffers.get(stem);
    if (!buf) {
      void this.decodeStem(stem);
      return;
    }

    if (this.musicSource && !restartFromZero) return;
    this.stopMusic();

    try {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const gain = this.ctx.createGain();
      gain.gain.value = MUSIC_GAIN;
      src.connect(gain);
      gain.connect(this.masterGain);
      src.start(0);
      this.musicSource = src;
      this.musicGainNode = gain;
    } catch {
      // Ignore playback errors in blocked environments.
    }
  }

  private stopMusic(): void {
    if (this.musicSource) {
      try {
        this.musicSource.stop();
        this.musicSource.disconnect();
      } catch {
        // Already stopped.
      }
      this.musicSource = null;
    }
    if (this.musicGainNode) {
      try {
        this.musicGainNode.disconnect();
      } catch {
        // Already disconnected.
      }
      this.musicGainNode = null;
    }
  }

  onRunStart(): void {
    this.screamPlayed = false;
    this.shouldLoopMusic = true;
    this.startMusicLoop(true);
  }

  onShopOpen(): void {
    if (!this.screamPlayed) {
      this.screamPlayed = true;
      this.playSfx('wilhelm-scream', 0.65);
    }
  }

  playSfx(clipName: string, volume = 0.7): void {
    if (this.muted || this.paused || !this.ctx || !this.masterGain || !this.unlocked) {
      return;
    }
    const stem = this.resolveStem(clipName);
    const buf = this.decodedBuffers.get(stem);
    if (!buf) {
      void this.decodeStem(stem);
      return;
    }
    try {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const gain = this.ctx.createGain();
      gain.gain.value = volume;
      src.connect(gain);
      gain.connect(this.masterGain);
      src.start(0);
    } catch {
      // Silently skip on decode/playback constraints.
    }
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    if (!this.ctx || !this.unlocked) return;
    try {
      if (paused && this.ctx.state === 'running') {
        void this.ctx.suspend().catch(() => {});
      } else if (!paused && this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
    } catch {
      // Ignore WebAudio state errors.
    }
  }

  destroy(): void {
    this.stopMusic();
    if (this.ctx) {
      try {
        void this.ctx.close().catch(() => {});
      } catch {
        // Ignore close errors.
      }
      this.ctx = null;
    }
  }
}
