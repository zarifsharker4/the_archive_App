import { useQuery } from "convex/react";
import { ArrowLeft, AudioLines, Pause, Play, Volume2, VolumeX } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { api } from "@/convex/_generated/api";
import { cn } from "@/lib/utils";

/**
 * The packaged fallback. `public/audio/golden-brown.mp3` is served from
 * `/audio/golden-brown.mp3` on web and resolves inside the Capacitor /
 * Electron bundle without a network request. When neither the uploaded master
 * nor this file exists, the page says so — it never throws.
 */
const FALLBACK_SRC = "/audio/golden-brown.mp3";

type PlaybackState =
  | "loading"
  | "playing"
  | "paused"
  | "blocked"
  | "missing"
  | "error";

/**
 * The slim launcher that sits at the very bottom of The Grid.
 *
 * Deliberately low: one short row of tracking-out mono type, not a card — the
 * manifesto is the destination, this is only the door.
 */
export function BeyondTheGateButton({ className }: { className?: string }) {
  return (
    <Link
      to="/beyond-the-gate"
      className={cn(
        "flex h-9 items-center justify-center gap-2 rounded-lg border border-border/80 bg-card/40 px-4 font-mono text-[10px] font-bold uppercase tracking-[0.35em] text-muted-foreground transition-colors hover:border-primary/50 hover:bg-primary/5 hover:text-primary",
        className,
      )}
    >
      <AudioLines className="size-3.5 shrink-0" aria-hidden />
      Beyond the Gate
    </Link>
  );
}

/**
 * BEYOND THE GATE — the brand manifesto, read with the owner's music file
 * playing underneath it.
 *
 * Audio resolution, in order:
 *   1. The master uploaded from Master Controls → "Beyond The Gate Music File"
 *      (Convex Storage, public read, so guests hear it too).
 *   2. The packaged `/audio/golden-brown.mp3`, when that file is present.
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
  const remoteUrl = cloud?.url ?? null;
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [state, setState] = useState<PlaybackState>("loading");
  const [muted, setMuted] = useState(false);
  const [usingFallback, setUsingFallback] = useState(true);

  useEffect(() => {
    const candidates = [remoteUrl, FALLBACK_SRC].filter(
      (value): value is string => typeof value === "string" && value.length > 0,
    );

    const audio = new Audio();
    audio.loop = true;
    audio.preload = "auto";
    audio.volume = 0.3;
    audioRef.current = audio;

    let disposed = false;
    let index = 0;

    const onPlaying = () => {
      if (!disposed) setState("playing");
    };
    const onPause = () => {
      if (!disposed) setState((prev) => (prev === "error" || prev === "missing" ? prev : "paused"));
    };
    const onError = () => {
      if (disposed) return;
      // This candidate cannot be decoded or fetched — move to the next one.
      index += 1;
      void startCandidate(index);
    };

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
          index += 1;
          void startCandidate(index);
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
      : "Golden Brown";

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
            aria-label={state === "playing" ? "Pause the manifesto track" : "Play the manifesto track"}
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
            aria-label={muted ? "Unmute the manifesto track" : "Mute the manifesto track"}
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
          The Archive
        </p>
        <h1 className="mt-3 text-3xl font-black tracking-tight sm:text-4xl">
          BEYOND THE GATE
        </h1>
        <p className="mt-2 font-mono text-[11px] leading-5 text-muted-foreground">
          At the ICT lab / when the gates were shut and nothing could cross
        </p>

        <div className="mt-8 space-y-5 text-[15px] leading-7 text-foreground/85">
          <p>Dear reader,</p>

          <p>
            I started building The Archive because of a situation that
            frustrated me more than almost anything else. I was sitting in an
            ICT lab—or at a computer that was not mine—with work I had made
            right in front of me. I just wanted to send that file or useful
            thing over to my own device. To do it cleanly, I needed a social
            media account or chat app I usually use. Yet on that machine, inside
            that lab, those sites were blocked, signed out, or out of reach when
            I needed them most.
          </p>

          <p>
            Being stuck like that is exhausting. Your own work is sitting right
            there on the screen, you know it belongs to you, and still you
            cannot easily bring it to your own device because an outside
            platform is in the way. A blocked network, a missing login, or an
            awkward step stops something simple before it even starts.
          </p>

          <p>
            One day, hitting that same wall again, I thought about building an
            archive. Not a noisy social feed full of distractions, and not
            another place where useful work gets buried. I wanted a space I
            could reach and shape myself, keep my files and notes in order,
            connect the tools I actually use, and get things done without
            depending on a blocked site first.
          </p>

          <p>
            At first it was only an idea born out of annoyance. Then came the
            late nights—testing things on my own, fixing bugs, changing what did
            not work, and pushing updates step by step until it was actually
            live and usable.
          </p>

          <p>
            I did not build this to chase crowds or copy loud websites. I wanted
            something calmer, more direct, and built around real utility rather
            than empty polish. Every time a rough idea turned into something I
            could actually open and use, that old lab wall felt a little less
            heavy.
          </p>

          <p>
            Whenever you find yourself blocked by a restricted network or a
            broken transfer while trying to move your own work forward, you will
            already understand why this exists.
          </p>

          <p>And that&apos;s why The Archive came live.</p>

          <p className="pt-2">Yours,</p>
          <p className="font-semibold text-foreground">The Archive</p>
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
