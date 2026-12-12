/**
 * Per-UI background music.
 *
 * Every one of the ten experiences has a default background bed. The default is
 * synthesised live (a slow, experience-tinted pad) so it needs no asset, never
 * 404s and never blocks on the network; a Dungeon Master can upload or replace
 * the track for any UI from Master Controls, and that uploaded file is stored
 * in IndexedDB and replayed by the same player.
 *
 * Everything is failure-tolerant: a missing AudioContext, a rejected autoplay
 * promise, or a corrupt stored blob degrades to "no sound" plus an inline
 * message — never a thrown error in the middle of a settings screen.
 */

import { experienceById } from "@/lib/experiences";

const DB_NAME = "archive-experience-audio";
const DB_VERSION = 1;
const STORE = "tracks";

export interface StoredExperienceTrack {
  id: string;
  name: string;
  mime: string;
  bytes: number;
  savedAt: number;
  blob: Blob;
}

export interface ExperienceAudioState {
  experienceId: string | null;
  playing: boolean;
  volume: number;
  muted: boolean;
  custom: boolean;
  loading: boolean;
  error: string | null;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("This shell has no offline storage"));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Could not open the audio store"));
    request.onblocked = () =>
      reject(new Error("The audio store is locked by another tab"));
  });
  dbPromise.catch(() => {
    dbPromise = null;
  });
  return dbPromise;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB write failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB write aborted"));
  });
}

export async function getExperienceTrack(
  experienceId: string,
): Promise<StoredExperienceTrack | null> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE, "readonly");
    const row = await requestResult(
      tx.objectStore(STORE).get(experienceId) as IDBRequest<
        StoredExperienceTrack | undefined
      >,
    );
    if (!row?.blob || row.blob.size === 0) return null;
    return row;
  } catch {
    return null;
  }
}

export async function saveExperienceTrack(
  experienceId: string,
  file: File,
): Promise<StoredExperienceTrack> {
  if (!file.type.startsWith("audio/")) {
    throw new Error("Choose an audio file (MP3, WAV, OGG or M4A)");
  }
  if (file.size === 0) throw new Error("That file is empty");
  if (file.size > 24 * 1024 * 1024) {
    throw new Error("Keep the track under 24 MB so it fits offline storage");
  }
  const record: StoredExperienceTrack = {
    id: experienceId,
    name: file.name,
    mime: file.type || "audio/mpeg",
    bytes: file.size,
    savedAt: Date.now(),
    blob: file,
  };
  const db = await openDb();
  const tx = db.transaction(STORE, "readwrite");
  tx.objectStore(STORE).put(record);
  await txDone(tx);
  return record;
}

export async function removeExperienceTrack(experienceId: string): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(experienceId);
    await txDone(tx);
  } catch {
    /* nothing stored — already the default */
  }
}

export async function listCustomTracks(): Promise<StoredExperienceTrack[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE, "readonly");
    const rows = await requestResult(
      tx.objectStore(STORE).getAll() as IDBRequest<StoredExperienceTrack[]>,
    );
    return rows ?? [];
  } catch {
    return [];
  }
}

// ── Player ────────────────────────────────────────────────────────────────

function hashId(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

class ExperienceAudioEngine {
  private state: ExperienceAudioState = {
    experienceId: null,
    playing: false,
    volume: 0.5,
    muted: false,
    custom: false,
    loading: false,
    error: null,
  };
  private listeners = new Set<() => void>();
  private audio: HTMLAudioElement | null = null;
  private objectUrl: string | null = null;
  private ctx: AudioContext | null = null;
  private synthGain: GainNode | null = null;
  private synthNodes: OscillatorNode[] = [];

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getSnapshot = (): ExperienceAudioState => this.state;

  private set(patch: Partial<ExperienceAudioState>) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) {
      try {
        fn();
      } catch {
        /* ignore */
      }
    }
  }

  private teardown() {
    if (this.audio) {
      try {
        this.audio.pause();
        this.audio.src = "";
      } catch {
        /* ignore */
      }
      this.audio = null;
    }
    if (this.objectUrl) {
      try {
        URL.revokeObjectURL(this.objectUrl);
      } catch {
        /* ignore */
      }
      this.objectUrl = null;
    }
    for (const node of this.synthNodes) {
      try {
        node.stop();
        node.disconnect();
      } catch {
        /* ignore */
      }
    }
    this.synthNodes = [];
    if (this.synthGain) {
      try {
        this.synthGain.disconnect();
      } catch {
        /* ignore */
      }
      this.synthGain = null;
    }
  }

  /** Start the synthesised default bed for one experience. */
  private startSynth(experienceId: string) {
    const Ctor =
      typeof window !== "undefined"
        ? window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext
        : undefined;
    if (!Ctor) throw new Error("This browser cannot play background audio");

    if (!this.ctx) this.ctx = new Ctor();
    const ctx = this.ctx;
    void ctx.resume().catch(() => undefined);

    const hash = hashId(experienceId);
    const root = 110 * Math.pow(2, (hash % 12) / 12);
    const intervals = [1, 1.5, 2.25];
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(
      this.state.muted ? 0 : this.state.volume * 0.18,
      ctx.currentTime + 2.5,
    );

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(620, ctx.currentTime);

    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.frequency.value = 0.05 + (hash % 7) * 0.01;
    lfoGain.gain.value = 220;
    lfo.connect(lfoGain).connect(filter.frequency);
    lfo.start();

    for (const ratio of intervals) {
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.value = root * ratio;
      osc.detune.value = ((hash % 9) - 4) * 3;
      osc.connect(filter);
      osc.start();
      this.synthNodes.push(osc);
    }
    filter.connect(gain).connect(ctx.destination);
    this.synthGain = gain;
    this.synthNodes.push(lfo);
  }

  async play(experienceId: string): Promise<void> {
    const def = experienceById(experienceId);
    if (!def) return;
    this.teardown();
    this.set({
      experienceId,
      loading: true,
      error: null,
      playing: false,
    });

    const stored = await getExperienceTrack(experienceId);
    if (stored) {
      try {
        const url = URL.createObjectURL(stored.blob);
        this.objectUrl = url;
        const audio = new Audio(url);
        audio.loop = true;
        audio.volume = this.state.muted ? 0 : this.state.volume;
        this.audio = audio;
        await audio.play();
        this.set({ playing: true, custom: true, loading: false });
        return;
      } catch {
        // Autoplay refusal or a broken file: fall through to the default bed.
        this.teardown();
      }
    }

    try {
      this.startSynth(experienceId);
      this.set({
        playing: true,
        custom: false,
        loading: false,
        error: null,
      });
    } catch (err) {
      this.set({
        playing: false,
        custom: false,
        loading: false,
        error:
          err instanceof Error
            ? err.message
            : "Background audio is unavailable in this shell",
      });
    }
  }

  pause(): void {
    this.teardown();
    this.set({ playing: false, loading: false });
  }

  async toggle(experienceId: string): Promise<void> {
    if (this.state.playing && this.state.experienceId === experienceId) {
      this.pause();
      return;
    }
    await this.play(experienceId);
  }

  setVolume(volume: number): void {
    const next = Math.max(0, Math.min(1, volume));
    if (this.audio) this.audio.volume = this.state.muted ? 0 : next;
    if (this.synthGain && this.ctx) {
      this.synthGain.gain.setTargetAtTime(
        this.state.muted ? 0 : next * 0.18,
        this.ctx.currentTime,
        0.15,
      );
    }
    this.set({ volume: next });
  }

  toggleMute(): void {
    const muted = !this.state.muted;
    if (this.audio) this.audio.volume = muted ? 0 : this.state.volume;
    if (this.synthGain && this.ctx) {
      this.synthGain.gain.setTargetAtTime(
        muted ? 0 : this.state.volume * 0.18,
        this.ctx.currentTime,
        0.15,
      );
    }
    this.set({ muted });
  }

  /** Drop an uploaded track and go back to the UI's default bed. */
  async revertToDefault(experienceId: string): Promise<void> {
    await removeExperienceTrack(experienceId);
    if (this.state.experienceId === experienceId) {
      await this.play(experienceId);
    }
    this.set({ custom: false });
  }
}

let engine: ExperienceAudioEngine | null = null;

export function getExperienceAudio(): ExperienceAudioEngine {
  if (!engine) engine = new ExperienceAudioEngine();
  return engine;
}

export function formatTrackSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
