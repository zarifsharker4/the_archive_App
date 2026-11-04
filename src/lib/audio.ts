/**
 * Background Audio Engine.
 *
 * Single source of truth for the ambient background audio player. Sources, in
 * priority order:
 *
 *   1. **The official catalogue's default track** (`defaultAmbientTrackUrl()`):
 *      the cloud master uploaded through Themes, Music, UI & Scaling Presets → Music
 *      (Convex Storage) when one exists, otherwise the ambient loop bundled in
 *      `public/audio/ambient-drone.mp3`.
 *   2. **Local bundled track** — `ambient-drone.mp3`, shipped inside
 *      `public/audio/`. It starts without any external request or CORS
 *      dependency.
 *   3. **Custom track URL** — a user-supplied http(s) stream or media file set
 *      in Settings, played through an `<audio loop>` element.
 *   4. **Synthesized drone** — the fallback only when the chosen source cannot
 *      be decoded. Built with the Web Audio API (three detuned oscillators +
 *      slow filter LFO) so the loop is genuinely seamless.
 *
 * It used to default to an unrelated third-party YouTube video, which is why
 * "the wrong random music" played on every screen: the bed started before the
 * user had chosen anything, and what it started with was not from the official
 * list. An empty track selection now means *the catalogue default*, resolved at
 * play time so a newly uploaded cloud master is picked up without a reload.
 *
 * Browsers block audio until a user gesture, so nothing is created until
 * `unlock()` is called from a real interaction. Mute state persists per device.
 */

import { defaultAmbientTrackUrl } from "@/lib/music-vault";

const MUTE_KEY = "archive.audio.muted";
const TRACK_KEY = "archive.audio.track";

/**
 * Sentinel for "no explicit choice". The real URL is resolved per playback from
 * `defaultAmbientTrackUrl()`, because a signed cloud URL must never be persisted
 * (it expires) and a newly uploaded master should take effect immediately.
 */
export const DEFAULT_TRACK_URL = "";

const LOCAL_TRACK = "/audio/ambient-drone.mp3";
/** Saved preferences from before the broken second asset was removed. */
const LEGACY_LOCAL_TRACK = "/audio/stranger-kids.mp3";

function isLocalTrack(value: string): boolean {
  return value === LOCAL_TRACK || value === LEGACY_LOCAL_TRACK;
}

export function readMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeMuted(muted: boolean): void {
  try {
    localStorage.setItem(MUTE_KEY, muted ? "1" : "0");
  } catch {
    /* private mode */
  }
}

export function readTrack(): string {
  try {
    return localStorage.getItem(TRACK_KEY) ?? "";
  } catch {
    return "";
  }
}

export function isValidTrackUrl(
  raw: string,
): { ok: true; url: string } | { ok: false; error: string } {
  const url = raw.trim();
  if (!url) return { ok: true, url: "" };
  if (isLocalTrack(url)) {
    return { ok: true, url: LOCAL_TRACK };
  }
  if (url.startsWith("/")) {
    return { ok: true, url };
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, error: "That is not a valid URL" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "Only http:// or https:// links are supported" };
  }
  return { ok: true, url };
}

export function writeTrack(url: string): void {
  try {
    if (url) localStorage.setItem(TRACK_KEY, url);
    else localStorage.removeItem(TRACK_KEY);
  } catch {
    /* private mode */
  }
}

export type ResolvedTrack =
  | { kind: "local"; url: string }
  | { kind: "youtube"; url: string }
  | { kind: "custom"; url: string }
  | { kind: "drone" }
  | { kind: "error"; error: string };

export function resolveTrackSpec(raw?: string): ResolvedTrack {
  const v = (raw ?? "").trim();
  if (isLocalTrack(v)) {
    return { kind: "local", url: LOCAL_TRACK };
  }
  if (v === "stranger") return { kind: "local", url: LOCAL_TRACK };
  if (v === "drone") return { kind: "drone" };
  // Empty means "the catalogue default" and is resolved by the engine through
  // `effectiveSpec()`; a root-relative path is an in-app asset.
  if (v === "") return { kind: "drone" };
  if (v.startsWith("/")) return { kind: "local", url: v };

  let parsed: URL;
  try {
    parsed = new URL(v);
  } catch {
    return { kind: "error", error: "That is not a valid URL" };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === "youtube.com" ||
    host === "www.youtube.com" ||
    host === "youtu.be"
  ) {
    let videoId = "";
    if (host === "youtube.com" || host === "www.youtube.com") {
      const path = parsed.pathname.toLowerCase();
      if (path.startsWith("/watch")) {
        videoId = parsed.searchParams.get("v") ?? "";
      } else if (path.startsWith("/shorts/")) {
        videoId = parsed.pathname.split("/").pop() ?? "";
      } else if (path.startsWith("/embed/")) {
        videoId = parsed.pathname.split("/").pop() ?? "";
      }
    } else if (host === "youtu.be") {
      videoId = parsed.pathname.split("/").pop() ?? "";
    }
    if (!videoId) {
      return {
        kind: "error",
        error: "Could not find a YouTube video ID in that link",
      };
    }
    return {
      kind: "youtube",
      url: `https://www.youtube.com/watch?v=${videoId}`,
    };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      kind: "error",
      error: "Only http:// or https:// links are supported",
    };
  }

  return { kind: "custom", url: v };
}

/**
 * Local-encoded fallback track that ships inside the repo as
 * `public/audio/` assets (no external CORS dependency). The input may be
 * either of the two local paths, a nick like `stranger`/`drone`, or empty; the
 * returned value is always the real asset path the player will load, or
 * `undefined` for a non-local (custom) URL.
 */
export function resolveLocalTrack(raw?: string): string | undefined {
  const v = (raw ?? "").trim();
  if (isLocalTrack(v)) {
    return LOCAL_TRACK;
  }
  if (v === "stranger") return LOCAL_TRACK;
  if (v === "drone" || v === "") return LOCAL_TRACK;
  return undefined;
}

export class AmbientEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private nodes: Array<AudioNode | HTMLAudioElement | HTMLIFrameElement> = [];
  private el: HTMLAudioElement | null = null;
  private ytPlayer: HTMLIFrameElement | null = null;
  private muted = false;
  private track = "";
  private started = false;
  /**
   * Set while the Themes, Music, UI & Scaling Presets player owns the speakers. The
   * ambient bed must not restart on the next pointerdown mid-track, so this is
   * checked by every start path and is not a persisted mute.
   */
  private suppressed = false;
  private unlockBound = false;
  /** Public so the singleton can be re-wired after first construction. */
  onStateChange: (() => void) | null = null;

  /**
   * React subscribers. Declared as an arrow property so the reference is
   * stable for `useSyncExternalStore`, which resubscribes on every render
   * otherwise.
   */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private listeners = new Set<() => void>();

  /** Stable string snapshot for `useSyncExternalStore`. */
  getSnapshot = (): string => `${this.muted ? 1 : 0}${this.isRunning ? 1 : 0}`;

  constructor() {
    this.setTrack(readTrack());
    this.muted = readMuted();
  }

  get isMuted(): boolean {
    return this.muted;
  }

  get currentTrack(): string {
    const resolved = resolveTrackSpec(this.effectiveSpec());
    if (resolved.kind === "local") return resolved.url;
    if (resolved.kind === "youtube") return resolved.url;
    if (resolved.kind === "custom") return resolved.url;
    if (resolved.kind === "drone") return "built-in ambient drone";
    return "built-in ambient drone";
  }

  /** The spec actually played: the user's pick, else the catalogue default. */
  private effectiveSpec(): string {
    const chosen = this.track.trim();
    if (chosen) return chosen;
    return defaultAmbientTrackUrl();
  }

  /** True once audio is actually running (post-gesture). */
  get isRunning(): boolean {
    return this.started && !this.muted;
  }

  get isUsingCustomTrack(): boolean {
    const resolved = resolveTrackSpec(this.effectiveSpec());
    return resolved.kind !== "local" && resolved.kind !== "drone";
  }

  /**
   * Re-resolve the default source after the cloud library loads.
   *
   * Only affects a device that never picked a track: a chosen custom track is
   * left playing untouched. This is what swaps the bundled loop for the real
   * catalogue master as soon as its signed URL is known.
   */
  refreshDefaultSource() {
    if (this.track.trim() || !this.started) return;
    try {
      this.stop();
      if (this.unlocked && !this.muted && !this.suppressed) this.start();
    } catch {
      /* autoplay policy — the next gesture retries */
    }
    this.notify();
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    writeMuted(muted);
    try {
      this.applyGain();
      if (!muted && this.unlocked && !this.started && !this.suppressed) {
        this.start();
        return;
      }
    } catch {
      /* silent audio is acceptable; a frozen toggle is not */
    }
    this.notify();
  }

  /**
   * Hand the audio session to the Music Vault player. Unlike `setMuted`, this
   * persists nothing: closing the player restores the ambient bed exactly as
   * the user left it.
   */
  suspendForMusic() {
    this.suppressed = true;
    if (this.started) {
      try {
        this.stop();
      } catch {
        /* already stopped */
      }
    }
    this.notify();
  }

  /** Give the ambient bed back after the vault player is closed. */
  resumeAfterMusic() {
    this.suppressed = false;
    try {
      if (this.unlocked && !this.muted && !this.started) this.start();
    } catch {
      /* autoplay policy — the next gesture retries */
    }
    this.notify();
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  setTrack(raw: string) {
    const resolved = resolveTrackSpec(raw);
    const stored =
      resolved.kind === "local" ||
      resolved.kind === "youtube" ||
      resolved.kind === "custom"
        ? resolved.url
        : raw.trim();
    this.track = stored;
    writeTrack(stored);
    try {
      this.stop();
      if (this.unlocked) this.start();
    } catch {
      this.started = false;
    }
    this.notify();
  }

  private unlocked = false;

  unlock() {
    if (this.unlocked) return;
    this.unlocked = true;
    try {
      if (!this.started && !this.muted && !this.suppressed) this.start();
    } catch {
      /* autoplay policy or a blocked context: stay silent */
    }
  }

  bindAutoUnlock(): () => void {
    if (this.unlockBound) return () => {};
    this.unlockBound = true;
    window.addEventListener("pointerdown", this.autoUnlockHandler, false);
    window.addEventListener("keydown", this.autoUnlockHandler, false);
    return () => {
      window.removeEventListener("pointerdown", this.autoUnlockHandler, false);
      window.removeEventListener("keydown", this.autoUnlockHandler, false);
      this.unlockBound = false;
    };
  }

  private applyGain() {
    const target = this.muted ? 0 : 1;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(target, this.ctx.currentTime, 0.08);
    }
    if (this.el) this.el.muted = this.muted;
  }

  private youtubeEmbedUrl(): string | null {
    const resolved = resolveTrackSpec(this.effectiveSpec());
    if (resolved.kind !== "youtube") return null;
    let parsed: URL;
    try {
      parsed = new URL(resolved.url);
    } catch {
      return null;
    }
    const host = parsed.hostname.toLowerCase();
    let videoId = "";
    if (host === "youtube.com" || host === "www.youtube.com") {
      const path = parsed.pathname.toLowerCase();
      if (path.startsWith("/watch")) {
        videoId = parsed.searchParams.get("v") ?? "";
      } else if (path.startsWith("/shorts/")) {
        videoId = parsed.pathname.split("/").pop() ?? "";
      } else if (path.startsWith("/embed/")) {
        videoId = parsed.pathname.split("/").pop() ?? "";
      }
    } else if (host === "youtu.be") {
      videoId = parsed.pathname.split("/").pop() ?? "";
    }
    if (!videoId) return null;
    return `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?autoplay=1&controls=0&disablekb=1&loop=1&modestbranding=1&rel=0&mute=1&playsinline=1`;
  }

  private attachYoutubePlayer() {
    this.detachYoutubePlayer();
    const embed = this.youtubeEmbedUrl();
    if (!embed) return;
    const iframe = document.createElement("iframe");
    iframe.src = embed;
    iframe.title = "Background audio embed";
    iframe.setAttribute(
      "allow",
      "autoplay; encrypted-media; picture-in-picture",
    );
    iframe.setAttribute("allowfullscreen", "false");
    iframe.hidden = true;
    iframe.loading = "lazy";
    document.body.appendChild(iframe);
    this.ytPlayer = iframe;
    this.nodes.push(iframe);
  }

  private detachYoutubePlayer() {
    if (this.ytPlayer) {
      const idx = this.nodes.indexOf(this.ytPlayer);
      if (idx >= 0) this.nodes.splice(idx, 1);
      this.ytPlayer.remove();
      this.ytPlayer = null;
    }
  }

  private startDrone() {
    this.ctx = this.ensureCtx();
    if (!this.ctx) return;
    this.master = this.ctx.createGain();
    this.master.connect(this.ctx.destination);
    this.applyGain();
    const o1 = this.ctx.createOscillator();
    const o2 = this.ctx.createOscillator();
    const o3 = this.ctx.createOscillator();
    const lfo = this.ctx.createOscillator();
    const lfoGain = this.ctx.createGain();

    o1.type = "sine";
    o1.frequency.value = 110;
    o2.type = "sine";
    o2.frequency.value = 110.6;
    o3.type = "sine";
    o3.frequency.value = 109.4;

    lfo.type = "sine";
    lfo.frequency.value = 0.15;
    lfoGain.gain.value = 6;
    lfo.connect(lfoGain);
    lfoGain.connect(o1.frequency);
    lfoGain.connect(o2.frequency);
    lfoGain.connect(o3.frequency);

    const master = this.master;
    const blend = this.ctx!.createGain();
    blend.gain.value = 0.18;
    o1.connect(blend);
    o2.connect(blend);
    o3.connect(blend);
    blend.connect(master!);

    o1.start();
    o2.start();
    o3.start();
    lfo.start();
    this.nodes = [o1, o2, o3, lfo, lfoGain, blend];
    this.started = true;
  }

  private startAudioElement() {
    this.stop();
    const el = document.createElement("audio");
    el.loop = true;
    el.muted = this.muted;
    el.volume = 0.9;
    el.setAttribute("playsinline", "");
    el.setAttribute("preload", "auto");
    el.src = this.effectiveSpec();
    el.addEventListener(
      "error",
      () => {
        this.stop();
        this.startDrone();
      },
      { once: true },
    );
    el.addEventListener(
      "canplaythrough",
      () => {
        if (!this.started) {
          el.play().catch(() => {});
        }
      },
      { once: true },
    );
    try {
      el.play().catch(() => {});
    } catch {
      /* autoplay policy */
    }
    this.nodes = [el];
    this.el = el;
    this.started = true;
  }

  private selectSource() {
    const resolved = resolveTrackSpec(this.effectiveSpec());
    if (resolved.kind === "error") {
      this.startDrone();
      return;
    }
    if (resolved.kind === "youtube") {
      this.attachYoutubePlayer();
      this.started = true;
      return;
    }
    this.startAudioElement();
  }

  private start() {
    if (this.started || this.suppressed) return;
    this.selectSource();
  }

  private stop() {
    this.detachYoutubePlayer();
    this.nodes.forEach((n) => {
      try {
        if ("stop" in n) {
          (n as { stop: () => void }).stop();
        }
        if ("disconnect" in n) {
          (n as { disconnect: () => void }).disconnect();
        }
      } catch {
        /* already stopped */
      }
    });
    this.nodes = [];
    try {
      if (this.ctx && this.ctx.state !== "closed") this.ctx.close();
    } catch {
      /* already closed */
    }
    this.ctx = null;
    this.master = null;
    if (this.el) {
      this.el.pause();
      this.el.src = "";
      this.el.load();
    }
    this.el = null;
    this.started = false;
  }

  private ensureCtx(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor: typeof AudioContext | undefined =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctor) return null;
    try {
      this.ctx = new Ctor();
    } catch {
      return null;
    }
    return this.ctx;
  }

  private notify() {
    this.listeners.forEach((l) => l());
    if (this.onStateChange) this.onStateChange();
  }

  destroy() {
    this.stop();
    this.unlocked = false;
    this.started = false;
    this.suppressed = false;
    if (this.unlockBound) {
      window.removeEventListener("pointerdown", this.autoUnlockHandler, false);
      window.removeEventListener("keydown", this.autoUnlockHandler, false);
      this.unlockBound = false;
    }
    this.listeners.clear();
    this.notify();
  }

  private autoUnlockHandler = (() => {
    this.unlock();
    this.unlockBound = false;
  }) as EventListener & { destroy?: () => void };
}

let instance: AmbientEngine | null = null;

export function getAmbientEngine(): AmbientEngine {
  if (!instance) instance = new AmbientEngine();
  return instance;
}
