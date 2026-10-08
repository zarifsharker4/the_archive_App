/**
 * Background Audio Engine.
 *
 * Continuous looping ambient sound for The Archive, with two sources:
 *
 *   1. **Custom track** — a user-supplied URL (radio stream or audio file) set
 *      in Settings, played through an `<audio loop>` element.
 *   2. **Synthesized drone** — the default. Generated with the Web Audio API
 *      (three detuned oscillators through a low-pass with a slow LFO), so the
 *      app ships no audio asset and the loop is genuinely seamless rather than
 *      an <audio> file that clicks at the seam.
 *
 * Browsers block audio until a user gesture, so nothing is created until
 * `unlock()` is called from a real interaction. Mute state persists per device.
 */

const MUTE_KEY = "archive.audio.muted";
const TRACK_KEY = "archive.audio.track";
const LOCAL_TRACK = "/audio/ambient-drone.mp3";
const LOCAL_TRACK_ALT = "/audio/stranger-kids.mp3";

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

export function isValidTrackUrl(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  const url = raw.trim();
  if (!url) return { ok: true, url: "" };
  if (url === "/audio/ambient-drone.mp3" || url === "/audio/stranger-kids.mp3") {
    return { ok: true, url };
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

/** Local-encoded fallback track that ships inside the repo as
 * `public/audio/ambient-drone.mp3` (no external CORS dependency). The input may
 * be either of the two local paths; the returned value is always the real
 * asset path the player will load.
 */
function resolveLocalTrack(raw?: string): string | undefined {
  const v = (raw ?? "").trim();
  if (v === "/audio/ambient-drone.mp3" || v === "/audio/stranger-kids.mp3") {
    return v;
  }
  if (v === "stranger") return LOCAL_TRACK_ALT;
  if (v === "drone" || v === "") return LOCAL_TRACK;
  return undefined;
}

/** Local-encoded fallback track that ships inside the repo as
 * `public/audio/ambient-drone.mp3` (no external CORS dependency). The input may
 * be either of the two local paths; the returned value is always the real
 * asset path the player will load.
 */
function resolveLocalTrack(raw?: string): string | undefined {
  const v = (raw ?? "").trim();
  if (v === "/audio/ambient-drone.mp3" || v === "/audio/stranger-kids.mp3") {
    return v;
  }
  if (v === "stranger") return LOCAL_TRACK_ALT;
  if (v === "drone" || v === "") return LOCAL_TRACK;
  return undefined;
}

export class AmbientEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private nodes: AudioNode[] = [];
  private el: HTMLAudioElement | null = null;
  private muted = false;
  private track = "";
  private started = false;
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

  /**
   * Stable string snapshot for `useSyncExternalStore`: muting or starting the
   * engine changes it, nothing else does, so React re-renders exactly once per
   * real state change instead of on a polling timer.
   */
  getSnapshot = (): string => `${this.muted ? 1 : 0}${this.isRunning ? 1 : 0}`;

  constructor(onStateChange?: () => void) {
    this.onStateChange = onStateChange ?? null;
    this.muted = readMuted();
    this.track = readTrack();
  }

  get isMuted(): boolean {
    return this.muted;
  }

  get currentTrack(): string {
    return this.track;
  }

  /** True once audio is actually running (post-gesture). */
  get isRunning(): boolean {
    return this.started && !this.muted;
  }

  get isUsingCustomTrack(): boolean {
    return Boolean(this.track && resolveLocalTrack(this.track) === undefined);
  }

  get currentTrack(): string {
    return this.track || "built-in ambient drone";
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    writeMuted(muted);
    // The audio graph can legitimately throw (a context the browser has
    // limited, a stream element it refuses to play). A failure has to leave the
    // mute flag consistent and the control responsive — never wedge the click
    // that called it.
    try {
      this.applyGain();
      // Unmuting after a previous stop still needs the graph running. Doing it
      // here (rather than on the next gesture) is what stopped the mute toggle
      // from appearing to hang while it waited for another interaction.
      if (!muted && this.unlocked && !this.started) {
        this.start();
        return;
      }
    } catch {
      /* silent audio is acceptable; a frozen toggle is not */
    }
    this.notify();
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  setTrack(url: string) {
    this.track = url;
    writeTrack(url);
    // Switching source tears down the current one and rebuilds. Wrapped so an
    // unreachable stream can never leave the settings panel stuck mid-swap.
    try {
      this.stop();
      if (this.unlocked) this.start();
    } catch {
      this.started = false;
    }
    this.notify();
  }

  private unlocked = false;

  /**
   * Call from a user gesture. Idempotent, and also binds a one-shot listener so
   * the engine starts automatically on the first click anywhere.
   */
  unlock() {
    if (this.unlocked) return;
    this.unlocked = true;
    try {
      if (!this.started && !this.muted) this.start();
    } catch {
      /* autoplay policy or a blocked context: stay silent */
    }
  }

  /** Auto-start on the first interaction, once. */
  bindAutoUnlock(): () => void {
    if (this.unlockBound) return () => {};
    this.unlockBound = true;
    const handler = () => {
      this.unlock();
      window.removeEventListener("pointerdown", handler);
      window.removeEventListener("keydown", handler);
      this.unlockBound = false;
    };
    window.addEventListener("pointerdown", handler, { once: false });
    window.addEventListener("keydown", handler, { once: false });
    return () => {
      window.removeEventListener("pointerdown", handler);
      window.removeEventListener("keydown", handler);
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

  /** Built lazily: AudioContext construction before a gesture throws. */
  private ensureCtx(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor: typeof AudioContext | undefined =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      this.ctx = new Ctor();
    } catch {
      return null;
    }
    this.master = this.ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(this.ctx.destination);
    return this.ctx;
  }

  start() {
    if (this.started) return;
    if (typeof window === "undefined") return;

    try {
      if (this.track) {
        this.startTrack();
      } else {
        this.startDrone();
      }
      this.started = true;
      this.applyGain();
    } catch {
      // A blocked codec/context must not leave the engine half-started, which
      // is what made the mute button look frozen after a failed switch.
      this.started = false;
    }
    this.notify();
  }

  private startTrack() {
    const raw = this.track.trim();
    const local = resolveLocalTrack(raw);
    const src =
      local
        ? new URL(local, window.location.origin).toString()
        : raw.startsWith("/")
          ? new URL(raw, window.location.origin).toString()
          : raw;
    this.startTrackElement(src);
  }

  private startTrackElement(src: string) {
    if (typeof Audio === "undefined") return;
    const el = new Audio(src);
    el.loop = true;
    el.preload = "auto";
    el.crossOrigin = "anonymous";
    el.volume = this.muted ? 0 : 0.55;
    el.play().catch(() => {
      /* autoplay blocked or unreachable stream — stays silent, no crash */
    });
    this.el = el;
  }

  /** Three detuned oscillators + slow filter LFO: an endless, seamless drone. */
  private startDrone() {
    const ctx = this.ensureCtx();
    if (!ctx || !this.master) return;
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 420;
    filter.Q.value = 0.7;
    filter.connect(this.master);

    const freqs = [55, 82.41, 110];
    const gains = [0.34, 0.2, 0.14];
    for (let i = 0; i < freqs.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? "sine" : "triangle";
      osc.frequency.value = freqs[i];
      // Detune gives the slow beating that stops it sounding like a test tone.
      osc.detune.value = i * 6 - 6;
      const g = ctx.createGain();
      g.gain.value = gains[i];
      osc.connect(g).connect(filter);
      osc.start();
      this.nodes.push(osc, g);
    }

    // Slow filter sweep — the "breathing" of the ambience.
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.045;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 180;
    lfo.connect(lfoGain).connect(filter.frequency);
    lfo.start();
    this.nodes.push(lfo, lfoGain, filter);
  }

  stop() {
    for (const n of this.nodes) {
      const stoppable = n as OscillatorNode;
      try {
        stoppable.stop?.();
      } catch {
        /* already stopped */
      }
      try {
        n.disconnect();
      } catch {
        /* already disconnected */
      }
    }
    this.nodes = [];
    if (this.el) {
      this.el.pause();
      this.el.src = "";
      this.el = null;
    }
    // The AudioContext is intentionally kept alive: closing and re-creating a
    // context on every track/mute change leaked output streams and could hit
    // the browser's hard context limit, after which audio (and the UI waiting
    // on it) froze. Silence the master bus instead — `start()` ramps it back.
    if (this.master && this.ctx) {
      try {
        this.master.gain.cancelScheduledValues(this.ctx.currentTime);
        this.master.gain.setValueAtTime(0, this.ctx.currentTime);
      } catch {
        /* the context was closed out from under us */
      }
    }
    this.started = false;
    this.notify();
  }

  private notify() {
    this.onStateChange?.();
    // Snapshot the set: a listener may unsubscribe while we iterate.
    for (const listener of Array.from(this.listeners)) {
      try {
        listener();
      } catch {
        /* a broken subscriber must never stall an audio transition */
      }
    }
  }
}

let engine: AmbientEngine | null = null;

/** App-wide singleton. Created lazily so SSR/tests never touch WebAudio. */
export function getAmbientEngine(onStateChange?: () => void): AmbientEngine {
  if (!engine) engine = new AmbientEngine(onStateChange);
  else if (onStateChange) engine.onStateChange = onStateChange;
  return engine;
}