import { Volume2, VolumeX } from "lucide-react";
import { useCallback } from "react";
import { getAmbientEngine } from "@/lib/audio";
import { getFxEngine } from "@/lib/audio-fx";
import { useAmbientAudio } from "@/hooks/use-ambient";
import { cn } from "@/lib/utils";

/**
 * Stealth mute toggle for the ambient background audio.
 *
 * Renders as a small speaker glyph for the top app header. The icon is driven by
 * a polled snapshot rather than the engine instance so the whole app shares one
 * engine and this component stays a pure view.
 */
export function MaxBoomboxButton({ className }: { className?: string }) {
  // Push-based: no polling timer re-rendering the header while audio switches.
  const { muted, running } = useAmbientAudio();

  const toggle = useCallback(() => {
    const engine = getAmbientEngine();
    engine.unlock();
    const next = engine.toggleMute();
    // An unmute that lands before any gesture still needs one click to start.
    if (!next) engine.unlock();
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
  const { muted, running } = useAmbientAudio();

  void running;

  const toggle = () => {
    engine.unlock();
    engine.toggleMute();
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