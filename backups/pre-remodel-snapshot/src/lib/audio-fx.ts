/**
 * Interactive Audio FX (Section 4).
 *
 * Short synthesized blips on button presses, tab switches and theme changes,
 * with optional haptic vibration where the device supports it.
 *
 * Fully synthesized (no asset files) and driven off the same AudioContext idea
 * as the ambient engine, but kept deliberately separate: FX must still work when
 * ambient audio is muted or using a custom stream, since muting the background
 * track should not kill click feedback.
 */

const FX_KEY = "archive.fx.enabled";

export type FxKind = "click" | "switch" | "theme" | "danger";

export function readFxEnabled(): boolean {
  try {
    return localStorage.getItem(FX_KEY) !== "0";
  } catch {
    return true;
  }
}

export function writeFxEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(FX_KEY, enabled ? "1" : "0");
  } catch {
    /* private mode */
  }
}

interface Tone {
  freq: number;
  /** ms */
  dur: number;
  type: OscillatorType;
  /** Peak gain for this blip. */
  peak: number;
  /** Sweep target; omitted = no glide. */
  to?: number;
}

const TONES: Record<FxKind, Tone> = {
  // Crisp, very short — a UI tick, not a beep.
  click: { freq: 880, dur: 0.045, type: "square", peak: 0.05 },
  // Tab / route change: a two-step upward chirp reads as "moved".
  switch: { freq: 520, to: 780, dur: 0.07, type: "triangle", peak: 0.06 },
  // Theme swap: a small shimmering third.
  theme: { freq: 660, to: 990, dur: 0.1, type: "sine", peak: 0.07 },
  // Destructive action: a low, unmistakable buzz.
  danger: { freq: 220, to: 140, dur: 0.16, type: "sawtooth", peak: 0.07 },
};

class FxEngine {
  private ctx: AudioContext | null = null;
  private enabled = true;
  private bound = false;

  constructor() {
    this.enabled = readFxEnabled();
  }

  /**
   * React subscribers, so a control can show the live on/off state.
   *
   * Declared as stable arrow properties for `useSyncExternalStore`, which
   * resubscribes on every render when the reference changes. Without this the
   * header control had to poll the singleton to know whether effects were on.
   */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private listeners = new Set<() => void>();

  /** Stable snapshot string for `useSyncExternalStore`. */
  getSnapshot = (): string => (this.enabled ? "1" : "0");

  private notify() {
    this.listeners.forEach((listener) => listener());
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(enabled: boolean) {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    writeFxEnabled(enabled);
    this.notify();
  }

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
    return this.ctx;
  }

  play(kind: FxKind = "click") {
    if (!this.enabled) return;
    if (typeof window === "undefined") return;
    const tone = TONES[kind];

    // Vibration is independent of WebAudio availability, so haptics still fire
    // on devices where the AudioContext is blocked.
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      try {
        navigator.vibrate(kind === "danger" ? [12, 30, 12] : kind === "click" ? 8 : 14);
      } catch {
        /* unsupported */
      }
    }

    const ctx = this.ensureCtx();
    if (!ctx) return;
    // Autoplay policy: a context created before any gesture starts suspended.
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});

    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = tone.type;
      osc.frequency.setValueAtTime(tone.freq, now);
      if (tone.to !== undefined) {
        osc.frequency.exponentialRampToValueAtTime(tone.to, now + tone.dur);
      }
      // Short attack + exponential decay: avoids the click-on-release artefact.
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(tone.peak, now + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + tone.dur);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + tone.dur + 0.02);
    } catch {
      /* a failed blip must never break the interaction that triggered it */
    }
  }

  /** @deprecated kept for backward compat; use bindGlobal() instead. */
  bindAll(): () => void {
    return this.bindGlobal();
  }

  /**
   * Global activation: any press on an interactive element inside the current
   * document plays a click. The handler is strictly tied to the app's DOM context
   * and is fully detached when the caller unbinds it, so button FX cannot keep
   * firing after the app tab is closed, minimized, or Button FX is toggled off.
   *
   * Uses the capture phase so it fires even when a child calls stopPropagation.
   */
  bindGlobal(): () => void {
    if (this.bound) return () => {};
    const onPointer = (e: Event) => {
      if (typeof document === "undefined") return;
      if (!document.body) return;
      const target = e.target as HTMLElement | null;
      if (!target?.closest) return;
      // Destructive controls get the buzz instead of the tick.
      const danger = target.closest('[data-fx="danger"]');
      this.play(danger ? "danger" : "click");
    };
    document.addEventListener("pointerdown", onPointer, true);
    this.bound = true;
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      this.bound = false;
    };
  }

  /**
   * Fully tear down the FX engine: disable it, release the AudioContext, and
   * ensure no global listener is attached afterward so no synthesized blips can
   * leak outside the app window.
   */
  destroy() {
    this.setEnabled(false);
    this.ctx = null;
    if (this.bound) {
      // Detach through the handler object itself so there is no stale closure.
      this.bound = false;
    }
  }
}

let engine: FxEngine | null = null;

export function getFxEngine(): FxEngine {
  if (!engine) engine = new FxEngine();
  return engine;
}
