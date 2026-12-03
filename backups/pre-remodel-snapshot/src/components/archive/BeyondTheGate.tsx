import { useQuery } from "convex/react";
import {
  ArrowLeft,
  ArrowUpRight,
  AudioLines,
  Megaphone,
  Pause,
  Play,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { api } from "@/convex/_generated/api";
import {
  DEFAULT_GATE_MANIFESTO,
  isExternalHref,
  type GateManifestoConfig,
} from "@/lib/gate-manifesto";
import { cn } from "@/lib/utils";

/**
 * Packaged fallbacks, in order. `golden-brown.mp3` is the preferred master when
 * an operator drops it into `public/audio`; `ambient-drone.mp3` ships with the
 * repo, so the page always has a playable track even before a Master upload.
 */
const FALLBACK_SOURCES = [
  "/audio/golden-brown.mp3",
  "/audio/ambient-drone.mp3",
] as const;

type PlaybackState =
  | "loading"
  | "playing"
  | "paused"
  | "blocked"
  | "missing"
  | "error";

type ManifestoConfig = GateManifestoConfig & {
  isCustom?: boolean;
  updatedAt?: number | null;
};

/** A safe destination renderer: internal routes use the router, external URLs
 *  open in a new tab with `noopener`, and an empty href renders nothing. */
function SlotLink({
  href,
  className,
  children,
}: {
  href: string;
  className?: string;
  children: React.ReactNode;
}) {
  if (!href) return <span className={className}>{children}</span>;
  if (isExternalHref(href)) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className={className}
      >
        {children}
      </a>
    );
  }
  return (
    <Link to={href} className={className}>
      {children}
    </Link>
  );
}

/**
 * The bottom slot under The Grid.
 *
 * Default: the slim `BEYOND THE GATE` manifesto button. When the Dungeon
 * Master enables a Featured Ad in Master Controls, that ad replaces the button
 * in the same slot. Both layouts collapse to a single column on phones, use
 * `min-w-0` and truncation, and can never overflow their container.
 */
export function BeyondTheGateButton({ className }: { className?: string }) {
  const query = useQuery(api.gateManifesto.get);
  const config: ManifestoConfig = query ?? DEFAULT_GATE_MANIFESTO;

  if (config.featuredAdEnabled) {
    return (
      <div
        className={cn(
          "flex w-full min-w-0 flex-col gap-3 rounded-xl border border-[var(--neon-2)]/40 bg-gradient-to-r from-[var(--neon-2)]/10 via-card/60 to-card/40 p-3 sm:flex-row sm:items-center",
          className,
        )}
        aria-label="Featured slot"
      >
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-[var(--neon-2)]/50 bg-[var(--neon-2)]/10 text-[var(--neon-2)]">
            <Megaphone className="size-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              {config.adBadge && (
                <span className="rounded-full bg-[var(--neon-2)]/15 px-2 py-0.5 font-mono text-[9px] font-bold uppercase tracking-[0.18em] text-[var(--neon-2)]">
                  {config.adBadge}
                </span>
              )}
              <p className="min-w-0 truncate text-sm font-semibold">
                {config.adTitle}
              </p>
            </div>
            {config.adCopy && (
              <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                {config.adCopy}
              </p>
            )}
          </div>
        </div>
        {config.adHref && (
          <SlotLink
            href={config.adHref}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[var(--neon-2)]/50 bg-[var(--neon-2)]/10 px-3 py-2 font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-[var(--neon-2)] transition-colors hover:bg-[var(--neon-2)]/20"
          >
            {config.adCtaLabel || "Open"}
            <ArrowUpRight className="size-3.5" aria-hidden />
          </SlotLink>
        )}
      </div>
    );
  }

  if (!config.buttonEnabled) return null;

  return (
    <SlotLink
      href={config.buttonHref || DEFAULT_GATE_MANIFESTO.buttonHref}
      className={cn(
        "flex h-9 items-center justify-center gap-2 rounded-lg border border-border/80 bg-card/40 px-4 font-mono text-[10px] font-bold uppercase tracking-[0.35em] text-muted-foreground transition-colors hover:border-primary/50 hover:bg-primary/5 hover:text-primary",
        className,
      )}
    >
      <AudioLines className="size-3.5 shrink-0" aria-hidden />
      <span className="truncate">
        {config.buttonLabel || DEFAULT_GATE_MANIFESTO.buttonLabel}
      </span>
    </SlotLink>
  );
}

/**
 * BEYOND THE GATE — the editable brand manifesto, read with the owner's music
 * file playing underneath it.
 *
 * Copy resolution: the `gateManifesto` row saved in Master Controls wins; with
 * no row (or before it loads) the shipped defaults render, so the page is never
 * blank.
 *
 * Audio resolution, in order:
 *   1. The master uploaded from Master Controls → "Beyond The Gate Music File"
 *      (Convex Storage, public read, so guests hear it too).
 *   2. Packaged `/audio/golden-brown.mp3`, then `/audio/ambient-drone.mp3`.
 *   3. Nothing — the page states plainly that no track is available.
 *
 * Playback rules:
 *   - Try to start on mount (ambient loop, quiet volume).
 *   - If the browser blocks autoplay, arm one-shot gesture listeners (click /
 *     tap / key / wheel / scroll) and start on the first real interaction.
 *     Every `play()` promise is caught, so a refusal is a state change, never
 *     an unhandled rejection.
 *   - On unmount — leaving the view for any reason — stop the track, rewind it
 *     and detach the source, so the manifesto can never keep playing on
 *     another screen.
 */
export function BeyondTheGatePage() {
  const cloud = useQuery(api.gateMusic.get);
  const manifestoQuery = useQuery(api.gateManifesto.get);
  const config: ManifestoConfig = manifestoQuery ?? DEFAULT_GATE_MANIFESTO;

  const remoteUrl = cloud?.url ?? null;
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [state, setState] = useState<PlaybackState>("loading");
  const [muted, setMuted] = useState(false);
  const [usingFallback, setUsingFallback] = useState(true);

  useEffect(() => {
    const candidates = [remoteUrl, ...FALLBACK_SOURCES].filter(
      (value): value is string => typeof value === "string" && value.length > 0,
    );

    const audio = new Audio();
    audio.loop = true;
    audio.preload = "auto";
    audio.volume = 0.3;
    audioRef.current = audio;

    let disposed = false;
    let index = 0;
    // Guards the error-event / play() race so a 404 on the preferred packaged
    // track advances exactly once and never skips the playable fallback.
    let errorIndexHandled = -1;

    const onPlaying = () => {
      if (!disposed) setState("playing");
    };
    const onPause = () => {
      if (!disposed) {
        setState((prev) =>
          prev === "error" || prev === "missing" ? prev : "paused",
        );
      }
    };
    const failCandidate = () => {
      if (disposed || errorIndexHandled === index) return;
      errorIndexHandled = index;
      // This candidate cannot be decoded or fetched — move to the next one.
      index += 1;
      void startCandidate(index);
    };

    const onError = () => failCandidate();

    const gestureEvents = [
      "pointerdown",
      "keydown",
      "touchstart",
      "wheel",
      "scroll",
    ] as const;

    const removeGestureListeners = () => {
      for (const event of gestureEvents) {
        window.removeEventListener(event, onGesture);
      }
    };

    function onGesture() {
      void attempt().then((started) => {
        if (started) removeGestureListeners();
      });
    }

    async function attempt(): Promise<boolean> {
      if (disposed || index >= candidates.length) return false;
      try {
        await audio.play();
        if (!disposed) setState("playing");
        return true;
      } catch {
        if (disposed) return false;
        // A decode/fetch failure is reported by the element's own error event;
        // a blocked autoplay policy leaves `audio.error` null.
        if (audio.error) {
          failCandidate();
        } else {
          setState("blocked");
        }
        return false;
      }
    }

    async function startCandidate(nextIndex: number) {
      if (disposed) return;
      if (nextIndex >= candidates.length) {
        setState("missing");
        removeGestureListeners();
        return;
      }
      index = nextIndex;
      setUsingFallback(nextIndex > 0);
      audio.src = candidates[nextIndex];
      audio.load();
      const started = await attempt();
      if (!started) armGestureListeners();
    }

    function armGestureListeners() {
      for (const event of gestureEvents) {
        window.addEventListener(event, onGesture, { passive: true });
      }
    }

    audio.addEventListener("playing", onPlaying);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("error", onError);

    void startCandidate(0);
    armGestureListeners();

    return () => {
      disposed = true;
      removeGestureListeners();
      audio.removeEventListener("playing", onPlaying);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("error", onError);
      try {
        audio.pause();
        audio.currentTime = 0;
        audio.removeAttribute("src");
        audio.load();
      } catch {
        /* the element may already be detached — nothing to release */
      }
      audio.srcObject = null;
      audioRef.current = null;
    };
  }, [remoteUrl]);

  const togglePlayback = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!audio.paused) {
      audio.pause();
      return;
    }
    audio
      .play()
      .then(() => setState("playing"))
      .catch(() => setState(audio.error ? "error" : "blocked"));
  }, []);

  const toggleMute = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const next = !audio.muted;
    audio.muted = next;
    setMuted(next);
  }, []);

  const trackLabel =
    remoteUrl && !usingFallback
      ? (cloud?.fileName ?? "Beyond The Gate track")
      : "Ambient Drone";

  const status =
    state === "playing"
      ? `${trackLabel} · ambient loop`
      : state === "paused"
        ? `${trackLabel} · paused`
        : state === "blocked"
          ? `Tap anywhere to start ${trackLabel}`
          : state === "missing"
            ? cloud === undefined
              ? "Locating the manifesto track…"
              : "No music file yet — upload one in Master Controls → Beyond The Gate Music File"
            : state === "error"
              ? "The track could not be played — check the uploaded audio file"
              : "Loading the manifesto track…";

  const missing = state === "missing" || state === "error";

  const paragraphs = (config.body || DEFAULT_GATE_MANIFESTO.body)
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);

  return (
    <div className="min-h-dvh bg-background text-foreground">
      {/* Minimal audio control bar — play / pause / mute plus the live status. */}
      <div className="sticky top-0 z-20 border-b border-border/60 bg-background/90 backdrop-blur-xl">
        <div className="mx-auto flex w-full max-w-2xl items-center gap-2 px-4 py-2">
          <Link
            to="/dashboard"
            className="flex items-center gap-1.5 rounded-md px-1.5 py-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground transition-colors hover:text-primary"
          >
            <ArrowLeft className="size-3.5" aria-hidden />
            Grid
          </Link>
          <span className="h-6 w-px bg-border/70" aria-hidden />
          <button
            type="button"
            onClick={togglePlayback}
            disabled={missing}
            aria-label={
              state === "playing"
                ? "Pause the manifesto track"
                : "Play the manifesto track"
            }
            className="flex size-8 shrink-0 items-center justify-center rounded-full border border-border bg-card/60 text-foreground transition-colors hover:border-primary/60 hover:text-primary disabled:opacity-40"
          >
            {state === "playing" ? (
              <Pause className="size-3.5" aria-hidden />
            ) : (
              <Play className="size-3.5" aria-hidden />
            )}
          </button>
          <button
            type="button"
            onClick={toggleMute}
            disabled={missing}
            aria-label={
              muted ? "Unmute the manifesto track" : "Mute the manifesto track"
            }
            aria-pressed={muted}
            className={cn(
              "flex size-8 shrink-0 items-center justify-center rounded-full border border-border bg-card/60 transition-colors hover:border-primary/60 hover:text-primary disabled:opacity-40",
              muted ? "text-muted-foreground" : "text-foreground",
            )}
          >
            {muted ? (
              <VolumeX className="size-3.5" aria-hidden />
            ) : (
              <Volume2 className="size-3.5" aria-hidden />
            )}
          </button>
          <p
            className="min-w-0 flex-1 truncate font-mono text-[10px] text-muted-foreground"
            role="status"
            aria-live="polite"
          >
            {status}
            {!remoteUrl && !missing && usingFallback ? " · packaged track" : ""}
          </p>
        </div>
      </div>

      <article className="mx-auto w-full max-w-2xl px-5 pb-24 pt-10 sm:px-8">
        <p className="font-mono text-[10px] uppercase tracking-[0.4em] text-primary/80">
          {config.eyebrow}
        </p>
        <h1 className="mt-3 text-3xl font-black tracking-tight sm:text-4xl">
          {config.title}
        </h1>
        <p className="mt-2 font-mono text-[11px] leading-5 text-muted-foreground">
          {config.subtitle}
        </p>

        <div className="mt-8 space-y-5 text-[15px] leading-7 text-foreground/85">
          {paragraphs.map((paragraph, index) => (
            <p key={`${index}-${paragraph.slice(0, 24)}`}>{paragraph}</p>
          ))}

          {config.closingLabel && (
            <p className="pt-2">{config.closingLabel}</p>
          )}
          {config.signature && (
            <p className="font-semibold text-foreground">{config.signature}</p>
          )}
        </div>

        <div className="mt-10 border-t border-border/60 pt-5">
          <Link
            to="/dashboard"
            className="inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground transition-colors hover:text-primary"
          >
            <ArrowLeft className="size-3.5" aria-hidden />
            Back to The Grid
          </Link>
        </div>
      </article>
    </div>
  );
}
