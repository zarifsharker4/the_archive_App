import { Volume2, VolumeX } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { getAmbientEngine } from "@/lib/audio";
import { getFxEngine } from "@/lib/audio-fx";
import { cn } from "@/lib/utils";

/**
 * Stealth mute toggle for the ambient background audio.
 *
 * Renders as a small speaker glyph for the top app header. The icon is driven by
 * a polled snapshot rather than the engine instance so the whole app shares one
 * engine and this component stays a pure view.
 */
export function MaxBoomboxButton({ className }: { className?: string }) {
  const [muted, setMuted] = useState(() => getAmbientEngine().isMuted);
  const [running, setRunning] = useState(() => getAmbientEngine().isRunning);

  // Poll: the engine mutates outside React (autoplay unlock, first gesture), so
  // there is no store to subscribe to. Cheap, and only runs while mounted.
  useEffect(() => {
    const id = window.setInterval(() => {
      const engine = getAmbientEngine();
      setMuted((prev) => (prev === engine.isMuted ? prev : engine.isMuted));
      setRunning((prev) => (prev === engine.isRunning ? prev : engine.isRunning));
    }, 500);
    return () => window.clearInterval(id);
  }, []);

  const toggle = useCallback(() => {
    const engine = getAmbientEngine();
    engine.unlock();
    const next = engine.toggleMute();
    // An unmute that lands before any gesture still needs one click to start.
    if (!next) engine.unlock();
    setMuted(next);
    setRunning(engine.isRunning);
    getFxEngine().play("switch");
  }, []);

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={muted ? "Unmute ambient audio" : "Mute ambient audio"}
      aria-pressed={!muted}
      title={
        muted
          ? "Ambient audio muted"
          : getAmbientEngine().isUsingCustomTrack
            ? "Mute ambient audio (custom track)"
            : "Mute ambient audio"
      }
      className={cn(
        "flex size-9 items-center justify-center rounded-xl border border-border/70 text-muted-foreground transition-colors",
        "hover:border-primary/50 hover:text-foreground",
        running && !muted && "text-primary",
        className,
      )}
    >
      {muted ? (
        <VolumeX className="size-4" aria-hidden />
      ) : (
        <Volume2 className="size-4" aria-hidden />
      )}
    </button>
  );
}

export function AmbientMuteButton({
  color,
  size,
}: {
  color?: "ghost" | "default" | "secondary";
  size?: "sm" | "icon" | "default";
}) {
  const engine = getAmbientEngine();
  const [muted, setMuted] = useState(() => engine.isMuted);
  const [running, setRunning] = useState(() => engine.isRunning);

  useEffect(() => {
    const id = window.setInterval(() => {
      const e = getAmbientEngine();
      setMuted((p) => (p === e.isMuted ? p : e.isMuted));
      setRunning((p) => (p === e.isRunning ? p : e.isRunning));
    }, 500);
    return () => window.clearInterval(id);
  }, []);

  const toggle = () => {
    engine.unlock();
    const next = engine.toggleMute();
    setMuted(next);
    setRunning(engine.isRunning);
    getFxEngine().play("switch");
  };

  return (
    <button
      type="button"
      onClick={toggle}
      className={
        color === "ghost"
          ? "flex size-9 items-center justify-center rounded-xl border border-border/70 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          : size === "icon"
            ? "flex size-9 items-center justify-center rounded-xl border border-border/70 text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
            : ""
      }
    >
      {muted ? <VolumeX className="size-4" aria-hidden /> : <Volume2 className="size-4" aria-hidden />}
    </button>
  );
}