/**
 * Background music player (Themes, Music, UI & Scaling Presets → Music tab).
 *
 * One `<audio>` element lives outside React, owned by this singleton, so a
 * track keeps playing while the router swaps every screen in the shell. The
 * engine is the only writer of playback state; components subscribe with
 * `useMusicPlayer()` / `useMusicProgress()`.
 *
 * Source resolution, in order:
 *   1. the offline copy in IndexedDB (blob URL) — works with the radio off;
 *   2. the app's own cloud bucket URL — streamed, then downloaded automatically
 *      on the first failure so the next play is offline;
 *   3. the bundled stem renderer, when this build has no bucket mount.
 *
 * Media Session metadata + action handlers make it a real background player on
 * Android/iOS lock screens, and the ambient drone is suspended for the duration
 * so two engines never fight over the speakers.
 *
 * Loudness is routed through the Web Audio API once a track starts:
 *
 *   <audio> → MediaElementSource → GainNode → limiter → destination
 *
 * That GainNode is what makes the 10× (1000%) boost real — it is applied to the
 * samples, not to a label. The limiter after it keeps a 10× signal from turning
 * into hard digital clipping. Without Web Audio the element volume still works,
 * but the ceiling stays at 100% (boost is refused rather than faked).
 */

import { getAmbientEngine } from "@/lib/audio";
import { getFxEngine } from "@/lib/audio-fx";
import { createPlaybackUrl, downloadTrack } from "@/lib/music-store";
import {
  cloudTrackUrl,
  findTrack,
  MUSIC_BUCKET_IS_REMOTE,
  MUSIC_TRACKS,
  siblingTrack,
  trackAssetUrl,
  type MusicTrack,
} from "@/lib/music-vault";

const VOLUME_KEY = "archive.music.volume";
const BOOST_KEY = "archive.music.boost";
const LOOP_KEY = "archive.music.loop";
const AUTO_NEXT_KEY = "archive.music.auto-next";

/** Hard ceiling of the extended range: 10× unity gain. */
export const MUSIC_MAX_GAIN = 10;

export type MusicStatus = "idle" | "loading" | "playing" | "paused" | "error";

/**
 * Repeat behaviour, independent of auto-advance:
 *   off — stop at the end of the track;
 *   all — advance to the next track forever (a continuous radio loop);
 *   one — replay the same track seamlessly, without re-resolving its source.
 */
export type MusicLoopMode = "off" | "all" | "one";

export interface MusicPlayerState {
  trackId: string | null;
  status: MusicStatus;
  /** 0…1 normally; 0…MUSIC_MAX_GAIN while `boost` is on. */
  volume: number;
  /** True when the extended (up to 1000%) gain range is active. */
  boost: boolean;
  duration: number;
  error: string | null;
  /** True when the active source is a locally saved file. */
  offline: boolean;
  loopMode: MusicLoopMode;
  /** Auto-play the next track when the current one ends (independent toggle). */
  autoNext: boolean;
}

function readVolume(): number {
  try {
    const raw = Number(localStorage.getItem(VOLUME_KEY));
    if (Number.isFinite(raw) && raw >= 0 && raw <= MUSIC_MAX_GAIN) return raw;
  } catch {
    /* private mode */
  }
  return 0.8;
}

function readBoost(): boolean {
  try {
    return localStorage.getItem(BOOST_KEY) === "1";
  } catch {
    return false;
  }
}

function writeVolume(volume: number): void {
  try {
    localStorage.setItem(VOLUME_KEY, String(volume));
  } catch {
    /* private mode */
  }
}

function readLoopMode(): MusicLoopMode {
  try {
    const raw = localStorage.getItem(LOOP_KEY);
    if (raw === "off" || raw === "all" || raw === "one") return raw;
  } catch {
    /* private mode */
  }
  return "off";
}

function readAutoNext(): boolean {
  try {
    const raw = localStorage.getItem(AUTO_NEXT_KEY);
    if (raw === "0") return false;
    if (raw === "1") return true;
  } catch {
    /* private mode */
  }
  // Default on: background music that stops after one track is rarely what a
  // user wants, and the Music tab exposes a one-tap toggle to turn it off.
  return true;
}

class MusicPlayer {
  private element: HTMLAudioElement | null = null;
  private objectUrl: string | null = null;
  private requestToken = 0;
  private progress = 0;
  private fallbackAttempted = new Set<string>();
  private lastTrackId: string | null = null;
  /** Set after the element has been started once inside a real gesture. */
  private primed = false;
  /** True while the silent priming clip is the element's source. */
  private priming = false;
  /** Invalidates a priming `play()` that settles after a real track starts. */
  private primeToken = 0;

  /** Web Audio graph: element → source → gain → limiter → speakers. */
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;
  /** Set once this browser refuses the graph, so boost is refused, not faked. */
  private graphFailed = false;

  private state: MusicPlayerState = (() => {
    // The stored volume may be a boosted value, so the ceiling comes from the
    // persisted mode rather than from a fixed 0…1 clamp.
    const boost = readBoost();
    const stored = readVolume();
    return {
      trackId: null,
      status: "idle",
      volume: Math.min(boost ? MUSIC_MAX_GAIN : 1, stored),
      boost,
      duration: 0,
      error: null,
      offline: false,
      loopMode: readLoopMode(),
      autoNext: readAutoNext(),
    };
  })();

  private listeners = new Set<() => void>();
  private progressListeners = new Set<() => void>();

  /** Stable for `useSyncExternalStore` — arrow properties, never rebound. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): MusicPlayerState => this.state;

  getServerSnapshot = (): MusicPlayerState => ({
    trackId: null,
    status: "idle",
    volume: 0.8,
    boost: false,
    duration: 0,
    error: null,
    offline: false,
    loopMode: "off",
    autoNext: true,
  });

  subscribeProgress = (listener: () => void): (() => void) => {
    this.progressListeners.add(listener);
    return () => {
      this.progressListeners.delete(listener);
    };
  };

  getProgressSnapshot = (): number => this.progress;

  getServerProgressSnapshot = (): number => 0;

  private setState(patch: Partial<MusicPlayerState>): void {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  private setProgress(seconds: number): void {
    const next = Number.isFinite(seconds)
      ? Math.max(0, Math.floor(seconds))
      : 0;
    if (next === this.progress) return;
    this.progress = next;
    this.progressListeners.forEach((listener) => listener());
  }

  private ensureElement(): HTMLAudioElement {
    if (this.element) return this.element;
    const el = document.createElement("audio");
    el.preload = "auto";
    el.volume = Math.min(1, this.state.volume);
    // CRITICAL for the boost graph: the cloud masters live on the Convex
    // storage origin, so they are cross-origin media. Without `crossOrigin`,
    // `createMediaElementSource` receives an opaque (tainted) stream and
    // renders **silence at every volume**. Convex storage answers with
    // `access-control-allow-origin`, so an anonymous CORS load is clean and
    // the GainNode gets real samples to scale.
    el.crossOrigin = "anonymous";
    el.muted = false;
    // iOS: keep the element inline-capable, and never let WebKit hand it to
    // the fullscreen media player when the screen locks.
    el.setAttribute("playsinline", "true");
    el.setAttribute("webkit-playsinline", "true");
    el.setAttribute("x-webkit-airplay", "allow");
    el.setAttribute("aria-hidden", "true");
    el.style.display = "none";

    el.addEventListener("loadedmetadata", () => {
      if (Number.isFinite(el.duration) && el.duration > 0) {
        this.setState({ duration: el.duration });
      }
    });
    el.addEventListener("durationchange", () => {
      if (Number.isFinite(el.duration) && el.duration > 0) {
        this.setState({ duration: el.duration });
      }
    });
    el.addEventListener("timeupdate", () => {
      this.setProgress(el.currentTime);
      this.syncPositionState();
    });
    el.addEventListener("play", () => {
      if (this.priming) return;
      // A context suspended by the platform (tab hidden, iOS lock) is revived
      // on every real play, or boosted sessions would come back silent.
      this.resumeGraph();
      this.setState({ status: "playing", error: null });
      this.syncPlaybackState("playing");
    });
    el.addEventListener("pause", () => {
      if (this.priming) return;
      // Switching sources pauses too; only a real user pause is reported.
      if (this.state.status === "playing") {
        this.setState({ status: "paused" });
        this.syncPlaybackState("paused");
      }
    });
    el.addEventListener("ended", () => {
      void this.handleEnded();
    });
    el.addEventListener("error", () => {
      if (this.priming) return;
      void this.handleMediaError();
    });

    document.body.appendChild(el);
    this.element = el;
    return el;
  }

  /**
   * Build the gain graph exactly once per element.
   *
   * `createMediaElementSource` may only be called once for a media element, so
   * this is guarded by `this.ctx` and never rebuilt. Failure is remembered: a
   * browser without Web Audio simply keeps the element's 100% ceiling.
   */
  private ensureGraph(el: HTMLAudioElement): void {
    if (this.ctx || this.graphFailed) return;
    const Ctor: typeof AudioContext | undefined =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctor) {
      this.graphFailed = true;
      return;
    }
    try {
      const ctx = new Ctor();
      const source = ctx.createMediaElementSource(el);
      const gain = ctx.createGain();
      // A real brick-wall limiter, not decoration: 10× on an already-mastered
      // track would otherwise square off into painful digital clipping.
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -1.5;
      limiter.knee.value = 0;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.25;
      source.connect(gain);
      gain.connect(limiter);
      limiter.connect(ctx.destination);
      this.ctx = ctx;
      this.gain = gain;
      this.applyGain();
    } catch {
      // Media element already bound to another context, or no Web Audio at
      // all. Keep playing through the element at its native ceiling.
      this.graphFailed = true;
      this.ctx = null;
      this.gain = null;
    }
  }

  /** A context created before a gesture starts suspended; retry on interaction. */
  private resumeGraph(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== "suspended") return;
    void ctx.resume().catch(() => {
      /* the next gesture retries */
    });
  }

  /**
   * Push `state.volume` into the audio path.
   *
   * With the graph present the GainNode is the single source of loudness and the
   * element stays at unity, so 1000% is literally a gain of 10. Without it the
   * element is clamped to 1 — standard volume still works, boosts do not.
   */
  private applyGain(): void {
    const ceiling = this.state.boost ? MUSIC_MAX_GAIN : 1;
    const target = Math.min(ceiling, Math.max(0, this.state.volume));
    const el = this.element;
    if (this.gain) {
      if (el) {
        el.volume = 1;
        el.muted = false;
      }
      // A short ramp instead of a jump: dragging the slider (or the pen
      // doubling its range) glides instead of clicking.
      const now = this.ctx?.currentTime ?? 0;
      try {
        this.gain.gain.setTargetAtTime(target, now, 0.015);
      } catch {
        this.gain.gain.value = target;
      }
      return;
    }
    if (el) {
      el.muted = false;
      el.volume = Math.min(1, target);
    }
  }

  /**
   * Drop the Web Audio graph and hand playback back to a **fresh** element.
   *
   * Routing a media element through `createMediaElementSource` is a one-way
   * door: that element can never play through its own output again, even after
   * the context closes. So switching the 10× range off rebuilds the element,
   * restores the current source and position, and resumes the previous state —
   * native playback, native volume ceiling, no lingering silent graph.
   */
  private restoreNativeOutput(): void {
    const old = this.element;
    const ctx = this.ctx;
    const src = old ? old.currentSrc || old.getAttribute("src") || "" : "";
    const position = old?.currentTime ?? 0;
    const wasPlaying = this.state.status === "playing";

    this.ctx = null;
    this.gain = null;

    if (old) {
      try {
        old.pause();
      } catch {
        /* already stopped */
      }
      try {
        old.removeAttribute("src");
        old.load();
      } catch {
        /* torn down */
      }
      old.remove();
    }
    this.element = null;
    if (ctx) void ctx.close().catch(() => undefined);

    const fresh = this.ensureElement();
    this.applyGain();
    if (!src) return;

    fresh.src = src;
    const resume = () => {
      try {
        if (Number.isFinite(position) && position > 0) {
          fresh.currentTime = position;
        }
      } catch {
        /* not seekable yet */
      }
      this.applyGain();
      if (wasPlaying) {
        void fresh.play().catch(() => {
          this.setState({ status: "paused" });
        });
      }
    };
    fresh.addEventListener("loadedmetadata", resume, { once: true });
  }

  /**
   * iOS/WebKit only lets an element start audio inside a user gesture. `play()`
   * resolves its source asynchronously (IndexedDB first), so by the time the
   * real source is assigned the gesture is gone. Starting the same element on
   * a silent clip synchronously in the click unlocks it for the rest of the
   * session — the standard media-element unlocking pattern.
   */
  private primeElement(el: HTMLAudioElement): void {
    if (this.primed) return;
    this.primed = true;
    const token = ++this.primeToken;
    this.priming = true;
    try {
      el.src =
        "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";
      const started = el.play();
      const settle = (pause: boolean) => {
        // A real source superseded the priming clip — do not touch the element.
        if (token !== this.primeToken) return;
        this.priming = false;
        if (!pause) return;
        try {
          el.pause();
        } catch {
          /* no source yet */
        }
      };
      if (started && typeof started.then === "function") {
        started.then(
          () => settle(true),
          () => settle(false),
        );
      } else {
        settle(false);
      }
    } catch {
      /* the real play() call reports the failure with a useful message */
    }
  }

  private releaseObjectUrl(): void {
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
  }

  private fail(message: string): void {
    this.setState({ status: "error", error: message });
    this.syncPlaybackState("none");
  }

  /**
   * End of a track: honour Repeat One, Repeat All, or auto-play next.
   *
   * Before this existed every ended event advanced blindly to the next
   * catalogue entry, so a single uploaded track could never loop and the last
   * track wrapped to the first one no matter what the user had chosen.
   */
  private async handleEnded(): Promise<void> {
    const el = this.element;
    if (this.state.loopMode === "one") {
      // Replay in place: no source re-resolution, so the loop is seamless.
      try {
        if (el) {
          el.currentTime = 0;
          this.setProgress(0);
          await el.play();
        }
        this.setState({ status: "playing", error: null });
        return;
      } catch {
        // Some shells refuse a programmatic replay at the very end; fall
        // through to a full re-play of the same track instead.
        const current = findTrack(this.state.trackId);
        if (current) {
          await this.play(current);
          return;
        }
      }
    }

    if (this.state.loopMode === "all" || this.state.autoNext) {
      await this.next();
      return;
    }

    // No repeat and no auto-advance: park on the finished track.
    this.setProgress(this.state.duration);
    this.setState({ status: "paused" });
    this.syncPlaybackState("paused");
  }

  /** Play a track, resolving the best available source. */
  async play(track: MusicTrack): Promise<void> {
    const token = ++this.requestToken;
    // Must happen synchronously inside the caller's click, before any await.
    const el = this.ensureElement();
    this.primeElement(el);
    getAmbientEngine().suspendForMusic();
    this.setState({
      trackId: track.id,
      status: "loading",
      error: null,
      duration: track.durationSec,
    });
    this.setProgress(0);

    try {
      el.pause();
    } catch {
      /* no source yet */
    }
    this.releaseObjectUrl();

    // Source resolution, in order:
    //   1. the real cloud master (streamed immediately — nothing is downloaded
    //      first, so an upload plays the moment it is tapped);
    //   2. the locally saved copy in IndexedDB, when this device is offline or
    //      the cloud master is missing;
    //   3. the build's bucket mount / bundled stem.
    //
    // Downloading before playing was the second half of the "wrong track"
    // bug: every play blocked on a full transfer, and any transfer failure
    // silently rendered a synthetic stem that sounded like a default loop.
    let url: string | null = null;
    let offline = false;
    const cloud = cloudTrackUrl(track.id);
    const online =
      typeof navigator === "undefined" || navigator.onLine !== false;

    try {
      if (cloud && online) {
        url = cloud;
        offline = false;
      } else {
        url = await createPlaybackUrl(track.id);
        offline = url !== null;
      }

      if (!url && cloud) {
        url = cloud;
        offline = false;
      }

      if (!url && !MUSIC_BUCKET_IS_REMOTE) {
        // No cloud master and no remote bucket on this build: materialise the
        // vault file once so the track can stream from the same-origin mount.
        await downloadTrack(track);
        url = await createPlaybackUrl(track.id);
        offline = url !== null;
      }
    } catch {
      url = null;
    }

    // A fast second tap supersedes this request.
    if (token !== this.requestToken) {
      if (url?.startsWith("blob:")) URL.revokeObjectURL(url);
      return;
    }

    if (!url) {
      url = trackAssetUrl(track);
      offline = false;
    }
    if (url.startsWith("blob:")) this.objectUrl = url;

    this.lastTrackId = track.id;
    // Hand the element over to the real source: any in-flight priming
    // play()/pause() must no longer touch it.
    this.primeToken += 1;
    this.priming = false;
    el.src = url;
    // The Web Audio graph is built lazily, only for a boosted session: plain
    // playback keeps the bare element path (and its platform background-audio
    // behaviour) exactly as before.
    if (this.state.boost) this.ensureGraph(el);
    this.applyGain();
    this.resumeGraph();
    this.setState({ offline });
    this.updateMediaSession(track);

    try {
      await el.play();
      this.fallbackAttempted.delete(track.id);
      this.setState({ status: "playing", error: null });
      getFxEngine().play("switch");
    } catch (error) {
      if (token !== this.requestToken) return;
      this.fail(
        error instanceof Error && error.name === "NotAllowedError"
          ? "Tap play again to allow audio in this shell"
          : "Playback could not start — download this track for offline play",
      );
    }
  }

  /**
   * Start playback from a copy already on this device.
   *
   * `url` comes from `createPlaybackUrl()` and is a blob URL the caller released
   * ownership of. Returns false when the element refuses it, so the caller can
   * still try the network path.
   */
  private async playSavedCopy(track: MusicTrack, url: string): Promise<boolean> {
    const el = this.element;
    if (!el) {
      if (url.startsWith("blob:")) URL.revokeObjectURL(url);
      return false;
    }
    // Supersede any in-flight source resolution and reclaim the previous blob.
    this.requestToken += 1;
    this.primeToken += 1;
    this.priming = false;
    this.releaseObjectUrl();
    if (url.startsWith("blob:")) this.objectUrl = url;
    el.src = url;
    if (this.state.boost) this.ensureGraph(el);
    this.applyGain();
    this.resumeGraph();
    this.setState({ offline: true, duration: track.durationSec });
    this.updateMediaSession(track);
    try {
      await el.play();
      this.fallbackAttempted.delete(track.id);
      this.setState({ status: "playing", error: null });
      getFxEngine().play("switch");
      return true;
    } catch {
      return false;
    }
  }

  /**
   * A streaming source failed. The documented chain is cloud → IndexedDB copy →
   * bundled stem, so an existing device copy is tried *before* another transfer;
   * if a download already happened, surface a real error instead of looping.
   */
  private async handleMediaError(): Promise<void> {
    const track = findTrack(this.state.trackId);
    if (!track) return;
    if (this.state.offline) {
      this.fail("This saved file could not be played on this device");
      return;
    }
    if (this.fallbackAttempted.has(track.id)) {
      this.fail(
        "The vault stream is unreachable — download this track to keep it offline",
      );
      return;
    }
    this.fallbackAttempted.add(track.id);
    this.setState({ status: "loading", error: null });
    try {
      // 1. Replay the copy already saved on this device, if there is one.
      const saved = await createPlaybackUrl(track.id);
      if (saved && (await this.playSavedCopy(track, saved))) return;

      // 2. No usable local copy: download once (bucket, else bundled render)
      //    and play that file directly. Re-resolving the track would hand back
      //    the cloud URL that just failed.
      await downloadTrack(track);
      const downloaded = await createPlaybackUrl(track.id);
      if (downloaded && (await this.playSavedCopy(track, downloaded))) return;
      this.fail("The vault stream and the offline renderer both failed");
    } catch {
      this.fail("The vault stream and the offline renderer both failed");
    }
  }

  async next(): Promise<void> {
    const current = findTrack(this.state.trackId);
    if (!current) return;
    const next = siblingTrack(current.id, 1);
    if (next) await this.play(next);
  }

  async previous(): Promise<void> {
    const current = findTrack(this.state.trackId);
    if (!current) return;
    // Standard media behaviour: restart the track, then step back.
    if (this.progress > 4) {
      this.seek(0);
      return;
    }
    const previous = siblingTrack(current.id, -1);
    if (previous) await this.play(previous);
  }

  toggle(): void {
    const el = this.element;
    if (!el || !this.state.trackId) {
      const fallback = findTrack(this.lastTrackId) ?? MUSIC_TRACKS[0];
      if (fallback) void this.play(fallback);
      return;
    }
    if (this.state.status === "playing") {
      el.pause();
      return;
    }
    if (this.state.status === "paused") {
      this.resumeGraph();
      void el.play().catch(() => this.fail("Playback could not resume"));
      return;
    }
    if (this.state.status === "loading") return;
    const track = findTrack(this.state.trackId);
    if (track) void this.play(track);
  }

  seek(seconds: number): void {
    const el = this.element;
    if (!el) return;
    const duration =
      Number.isFinite(el.duration) && el.duration > 0
        ? el.duration
        : this.state.duration;
    const target = Math.min(Math.max(0, seconds), duration || seconds);
    try {
      el.currentTime = target;
      this.setProgress(target);
      this.syncPositionState();
    } catch {
      /* not seekable yet */
    }
  }

  setVolume(volume: number): void {
    const ceiling = this.state.boost ? MUSIC_MAX_GAIN : 1;
    const next = Math.min(
      ceiling,
      Math.max(0, Number.isFinite(volume) ? volume : 0),
    );
    writeVolume(next);
    this.setState({ volume: next });
    this.applyGain();
    this.resumeGraph();
  }

  /**
   * Turn the 10× gain range on or off.
   *
   * Switching it off clamps the live value to 100% in the same tick — before
   * React re-renders and before it is persisted — so an extended value can never
   * survive into standard mode or overflow the slider's range.
   *
   * Returns false when the browser has no usable Web Audio graph, which is the
   * only case where a boost would be a label with no effect behind it.
   */
  setBoost(boost: boolean): boolean {
    if (boost) {
      if (this.graphFailed) return false;
      const el = this.ensureElement();
      this.ensureGraph(el);
      if (!this.gain) return false;
      this.resumeGraph();
    }

    const ceiling = boost ? MUSIC_MAX_GAIN : 1;
    const next = Math.min(ceiling, Math.max(0, this.state.volume));
    writeVolume(next);
    try {
      localStorage.setItem(BOOST_KEY, boost ? "1" : "0");
    } catch {
      /* private mode */
    }
    this.setState({ boost, volume: next });
    this.applyGain();
    // Off: clamp (above) *and* give the element its own output back, so a
    // standard session is never held hostage by a graph that could go silent.
    if (!boost) this.restoreNativeOutput();
    return true;
  }

  /** Set the repeat mode and persist it for the next launch. */
  setLoopMode(mode: MusicLoopMode): void {
    try {
      localStorage.setItem(LOOP_KEY, mode);
    } catch {
      /* private mode */
    }
    this.setState({ loopMode: mode });
  }

  /** off → all → one → off, for a single-button repeat control. */
  cycleLoopMode(): void {
    const order: MusicLoopMode[] = ["off", "all", "one"];
    const index = order.indexOf(this.state.loopMode);
    this.setLoopMode(order[(index + 1) % order.length]);
  }

  /** Toggle automatic advance to the next track at the end of one. */
  setAutoNext(autoNext: boolean): void {
    try {
      localStorage.setItem(AUTO_NEXT_KEY, autoNext ? "1" : "0");
    } catch {
      /* private mode */
    }
    this.setState({ autoNext });
  }

  /** Stop playback, release the source and give the ambient bed back. */
  stop(): void {
    this.requestToken += 1;
    if (this.element) {
      try {
        this.element.pause();
        this.element.removeAttribute("src");
        this.element.load();
      } catch {
        /* already torn down */
      }
    }
    this.releaseObjectUrl();
    this.fallbackAttempted.clear();
    this.setProgress(0);
    this.setState({
      trackId: null,
      status: "idle",
      duration: 0,
      error: null,
      offline: false,
    });
    this.clearMediaSession();
    getAmbientEngine().resumeAfterMusic();
  }

  private updateMediaSession(track: MusicTrack): void {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator))
      return;
    const session = navigator.mediaSession;
    try {
      session.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: "The Archive · Cloud Audio Vault",
        artwork: [
          {
            src: "/icons/icon-192x192.png",
            sizes: "192x192",
            type: "image/png",
          },
          {
            src: "/icons/icon-512x512.png",
            sizes: "512x512",
            type: "image/png",
          },
        ],
      });
      session.setActionHandler("play", () => {
        this.toggle();
      });
      session.setActionHandler("pause", () => {
        this.element?.pause();
      });
      session.setActionHandler("nexttrack", () => {
        void this.next();
      });
      session.setActionHandler("previoustrack", () => {
        void this.previous();
      });
      session.setActionHandler("seekto", (details) => {
        if (typeof details.seekTime === "number") this.seek(details.seekTime);
      });
      session.setActionHandler("seekbackward", (details) => {
        this.seek(this.progress - (details.seekOffset ?? 10));
      });
      session.setActionHandler("seekforward", (details) => {
        this.seek(this.progress + (details.seekOffset ?? 10));
      });
    } catch {
      /* Media Session is an enhancement; playback still works */
    }
  }

  private syncPlaybackState(state: MediaSessionPlaybackState): void {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator))
      return;
    try {
      navigator.mediaSession.playbackState = state;
    } catch {
      /* unsupported */
    }
  }

  private syncPositionState(): void {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator))
      return;
    const el = this.element;
    if (!el) return;
    const duration =
      Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
    if (duration <= 0) return;
    try {
      navigator.mediaSession.setPositionState({
        duration,
        playbackRate: el.playbackRate || 1,
        position: Math.min(duration, Math.max(0, el.currentTime)),
      });
    } catch {
      /* position state is advisory */
    }
  }

  private clearMediaSession(): void {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator))
      return;
    try {
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.playbackState = "none";
      for (const action of [
        "play",
        "pause",
        "nexttrack",
        "previoustrack",
        "seekto",
        "seekbackward",
        "seekforward",
      ] as MediaSessionAction[]) {
        navigator.mediaSession.setActionHandler(action, null);
      }
    } catch {
      /* unsupported */
    }
  }
}

let player: MusicPlayer | null = null;

export function getMusicPlayer(): MusicPlayer {
  if (!player) player = new MusicPlayer();
  return player;
}
