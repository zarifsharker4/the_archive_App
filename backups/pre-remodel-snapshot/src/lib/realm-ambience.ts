/**
 * The Upside Down ambience engine.
 *
 * While the alternate "Upside Down" UI active, this engine owns the speakers:
 * the standard background music bed is suspended (`getAmbientEngine()` handles
 * that through its music-handoff API) and a low, eerie, suspenseful ambience is
 * synthesized with the Web Audio API instead — no standard background track
 * plays, and no new audio asset ships with the app:
 *
 *   • radio static — a looping noise buffer through a slowly wandering
 *     bandpass filter;
 *   • a low detuned sub-drone with a very slow gain swell;
 *   • distant creepy "whispers" — sparse, panned noise swells with a resonant
 *     formant sweep;
 *   • vinyl crackle — sparse random high-passed pops.
 *
 * Everything fades in and out so the mode transition never clicks. Browsers
 * gate audio behind a user gesture, but activation is always triggered from a
 * real interaction (the settings card or the floating switch), so the context
 * is created inside that gesture.
 */

import { isRealmAmbienceEnabled, isUpsideDown } from "@/lib/realm";

class RealmAmbienceEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  /** Continuous sources (static, drone). Stopped on teardown. */
  private sources: AudioScheduledSourceNode[] = [];
  private whisperTimer: ReturnType<typeof setTimeout> | null = null;
  private crackleTimer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  /** Invalidates a pending teardown fade when the mode flips quickly. */
  private teardownToken = 0;

  get isActive(): boolean {
    return this.running;
  }

  /** Start the eerie bed. No-op while already running. */
  start(): void {
    if (this.running) return;
    // Hard invariant, enforced at the engine and not only by its caller: the
    // eerie bed can never play outside the Upside Down, and never when the
    // device preference (`archive.realm.ambience`) is off. Checking both here
    // means no future caller can leak the bed across pages or ignore the
    // switch — the guard is the contract, not a convention.
    if (!isUpsideDown()) return;
    if (!isRealmAmbienceEnabled()) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});

    this.running = true;
    this.teardownToken += 1;

    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, ctx.currentTime);
    master.gain.linearRampToValueAtTime(0.6, ctx.currentTime + 2);
    master.connect(ctx.destination);
    this.master = master;

    this.noiseBuffer = createNoiseBuffer(ctx, 2);

    this.startStatic(ctx, master);
    this.startDrone(ctx, master);
    this.scheduleWhisper(ctx, master);
    this.scheduleCrackle(ctx, master);
  }

  /**
   * Fade the bed out and tear the graph down. No-op while already off.
   *
   * `immediate` silences the bed in a few milliseconds instead of the musical
   * 1.4-second fade — used when the user flips the ambience switch off, where
   * "off" has to mean silent now, not silent in a moment.
   */
  stop(immediate = false): void {
    if (!this.running) return;
    this.running = false;
    this.teardownToken += 1;
    const token = this.teardownToken;
    const fadeSeconds = immediate ? 0.03 : 1.4;
    if (this.whisperTimer !== null) {
      clearTimeout(this.whisperTimer);
      this.whisperTimer = null;
    }
    if (this.crackleTimer !== null) {
      clearTimeout(this.crackleTimer);
      this.crackleTimer = null;
    }

    const ctx = this.ctx;
    const master = this.master;
    if (ctx && master) {
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setValueAtTime(master.gain.value, ctx.currentTime);
      master.gain.linearRampToValueAtTime(0.0001, ctx.currentTime + fadeSeconds);
    }

    // Let the fade finish, then release the graph — unless the user flipped
    // the mode back on in the meantime (the token check guards that race).
    setTimeout(() => {
      if (token !== this.teardownToken || this.running) return;
      this.teardown();
    }, Math.ceil(fadeSeconds * 1000) + (immediate ? 10 : 200));
  }

  private teardown(): void {
    this.sources.forEach((source) => {
      try {
        source.stop();
      } catch {
        /* already stopped */
      }
      try {
        source.disconnect();
      } catch {
        /* already disconnected */
      }
    });
    this.sources = [];
    try {
      if (this.ctx && this.ctx.state !== "closed") void this.ctx.close();
    } catch {
      /* already closed */
    }
    this.ctx = null;
    this.master = null;
    this.noiseBuffer = null;
  }

  /**
   * Radio static: looping noise through a bandpass whose center frequency
   * drifts on a slow LFO — an untuned receiver, not white noise.
   */
  private startStatic(ctx: AudioContext, master: GainNode): void {
    if (!this.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const band = ctx.createBiquadFilter();
    band.type = "bandpass";
    band.frequency.value = 700;
    band.Q.value = 0.7;

    const lfo = ctx.createOscillator();
    lfo.type = "sine";
    lfo.frequency.value = 0.07;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 420;
    lfo.connect(lfoGain).connect(band.frequency);
    lfo.start();

    const gain = ctx.createGain();
    gain.gain.value = 0.05;

    src.connect(band).connect(gain).connect(master);
    src.start();
    this.sources.push(src, lfo);
  }

  /** The low sub-drone: two detuned sines under a slow-breathing gain LFO. */
  private startDrone(ctx: AudioContext, master: GainNode): void {
    const low = ctx.createBiquadFilter();
    low.type = "lowpass";
    low.frequency.value = 160;

    const gain = ctx.createGain();
    gain.gain.value = 0.3;

    const breathe = ctx.createOscillator();
    breathe.type = "sine";
    breathe.frequency.value = 0.05;
    const breatheGain = ctx.createGain();
    breatheGain.gain.value = 0.1;
    breathe.connect(breatheGain).connect(gain.gain);
    breathe.start();

    const o1 = ctx.createOscillator();
    o1.type = "sine";
    o1.frequency.value = 52;
    const o2 = ctx.createOscillator();
    o2.type = "sine";
    o2.frequency.value = 52.6;
    const o3 = ctx.createOscillator();
    o3.type = "triangle";
    o3.frequency.value = 103.5;
    const o3Gain = ctx.createGain();
    o3Gain.gain.value = 0.25;

    o1.connect(low);
    o2.connect(low);
    o3.connect(o3Gain).connect(low);
    low.connect(gain).connect(master);

    o1.start();
    o2.start();
    o3.start();
    this.sources.push(o1, o2, o3, breathe);
  }

  /**
   * Distant whispers: every 9–22 s a short panned noise swell with a resonant
   * sweep across the formant range — unintelligible, but shaped like a voice.
   */
  private scheduleWhisper(ctx: AudioContext, master: GainNode): void {
    const tick = () => {
      if (!this.running) return;
      const when = ctx.currentTime + 0.05;
      const duration = 1.1 + Math.random() * 1.6;
      if (this.noiseBuffer) {
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        src.loop = true;

        const formant = ctx.createBiquadFilter();
        formant.type = "bandpass";
        formant.Q.value = 6;
        formant.frequency.setValueAtTime(320 + Math.random() * 260, when);
        formant.frequency.exponentialRampToValueAtTime(
          900 + Math.random() * 900,
          when + duration * 0.7,
        );

        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.0001, when);
        gain.gain.exponentialRampToValueAtTime(0.05, when + duration * 0.4);
        gain.gain.exponentialRampToValueAtTime(0.0001, when + duration);

        const pan = createPanner(ctx, Math.random() * 1.7 - 0.85);
        if (pan) {
          src.connect(formant).connect(gain).connect(pan);
          pan.connect(master);
        } else {
          src.connect(formant).connect(gain).connect(master);
        }

        src.start(when);
        src.stop(when + duration + 0.1);
        src.onended = () => {
          try {
            src.disconnect();
          } catch {
            /* already disconnected */
          }
        };
      }
      this.whisperTimer = setTimeout(tick, 9000 + Math.random() * 13000);
    };
    this.whisperTimer = setTimeout(tick, 4000 + Math.random() * 6000);
  }

  /** Vinyl crackle: sparse, sharp high-passed pops at random intervals. */
  private scheduleCrackle(ctx: AudioContext, master: GainNode): void {
    const tick = () => {
      if (!this.running) return;
      const pops = Math.random() < 0.35 ? 2 : 1;
      for (let i = 0; i < pops; i += 1) {
        const when = ctx.currentTime + 0.02 + i * (0.04 + Math.random() * 0.08);
        if (!this.noiseBuffer) break;
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuffer;

        const hp = ctx.createBiquadFilter();
        hp.type = "highpass";
        hp.frequency.value = 1800 + Math.random() * 4200;

        const gain = ctx.createGain();
        const peak = 0.02 + Math.random() * 0.05;
        gain.gain.setValueAtTime(0.0001, when);
        gain.gain.exponentialRampToValueAtTime(peak, when + 0.004);
        gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.05 + Math.random() * 0.03);

        src.connect(hp).connect(gain).connect(master);
        src.start(when, Math.random() * 1.5, 0.12);
        src.onended = () => {
          try {
            src.disconnect();
          } catch {
            /* already disconnected */
          }
        };
      }
      this.crackleTimer = setTimeout(tick, 400 + Math.random() * 2800);
    };
    this.crackleTimer = setTimeout(tick, 1000 + Math.random() * 2000);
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
}

function createNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
  return buffer;
}

/** StereoPanner when available, `undefined` otherwise (gain connects direct). */
function createPanner(ctx: AudioContext, pan: number): StereoPannerNode | undefined {
  if (typeof ctx.createStereoPanner !== "function") return undefined;
  try {
    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    return panner;
  } catch {
    return undefined;
  }
}

let instance: RealmAmbienceEngine | null = null;

export function getRealmAmbience(): RealmAmbienceEngine {
  if (!instance) instance = new RealmAmbienceEngine();
  return instance;
}
