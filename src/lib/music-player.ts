/**
 * Background music player (Theme & Background Music → Music tab).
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
 */

import { getAmbientEngine } from "@/lib/audio";
import { getFxEngine } from "@/lib/audio-fx";
import { createPlaybackUrl, downloadTrack } from "@/lib/music-store";
import {
  findTrack,
  MUSIC_BUCKET_IS_REMOTE,
  MUSIC_TRACKS,
  siblingTrack,
  trackAssetUrl,
  type MusicTrack,
} from "@/lib/music-vault";

const VOLUME_KEY = "archive.music.volume";

export type MusicStatus = "idle" | "loading" | "playing" | "paused" | "error";

export interface MusicPlayerState {
  trackId: string | null;
  status: MusicStatus;
  volume: number;
  duration: number;
  error: string | null;
  /** True when the active source is a locally saved file. */
  offline: boolean;
}

function readVolume(): number {
  try {
    const raw = Number(localStorage.getItem(VOLUME_KEY));
    if (Number.isFinite(raw) && raw >= 0 && raw <= 1) return raw;
  } catch {
    /* private mode */
  }
  return 0.8;
}

function writeVolume(volume: number): void {
  try {
    localStorage.setItem(VOLUME_KEY, String(volume));
  } catch {
    /* private mode */
  }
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

  private state: MusicPlayerState = {
    trackId: null,
    status: "idle",
    volume: readVolume(),
    duration: 0,
    error: null,
    offline: false,
  };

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
    duration: 0,
    error: null,
    offline: false,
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
    el.volume = this.state.volume;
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
      void this.next();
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

    let url: string | null = null;
    let offline = false;
    try {
      url = await createPlaybackUrl(track.id);
      offline = url !== null;

      if (!url && !MUSIC_BUCKET_IS_REMOTE) {
        // No cloud bucket on this build: materialise the vault file now.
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
    el.volume = this.state.volume;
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
   * A streaming source failed. Download once, then retry from the local copy;
   * if that already happened, surface a real error instead of looping.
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
      await downloadTrack(track);
      await this.play(track);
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
    const next = Math.min(1, Math.max(0, volume));
    if (this.element) this.element.volume = next;
    writeVolume(next);
    this.setState({ volume: next });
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
