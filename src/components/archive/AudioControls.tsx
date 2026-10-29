import { Music4, Volume2, VolumeX, Zap } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { getAmbientEngine } from "@/lib/audio";
import { getFxEngine } from "@/lib/audio-fx";
import { useAmbientAudio } from "@/hooks/use-ambient";
import { useAudioFx } from "@/hooks/use-audio-fx";
import { cn } from "@/lib/utils";

/** How long the header audio icon must be held to open the dual controls. */
const LONG_PRESS_MS = 1000;

/**
 * The header's audio control, with two gestures:
 *
 *   • **tap / click** — toggles the interface sound effects (the click blips and
 *     haptics), which is the control people reach for most often;
 *   • **hold for one second** — opens the dual panel where sound effects and the
 *     background music can be switched independently.
 *
 * A single button used to do neither reliably: one tap muted the ambient bed and
 * there was no way to silence the effects without opening Settings. The two
 * gestures are separated by a pointer timer rather than a click handler, so a
 * long hold never *also* fires the tap action, and a keyboard user gets the tap
 * action on Enter/Space.
 */
export function AmbientMuteButton({
  className,
  color,
  size,
}: {
  className?: string;
  color?: "ghost" | "default" | "secondary";
  size?: "sm" | "icon" | "default";
}) {
  void color;
  void size;

  const ambient = getAmbientEngine();
  const { muted } = useAmbientAudio();
  const { enabled: fxOn } = useAudioFx();
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<{ top: number; right: number } | null>(
    null,
  );
  const holdTimer = useRef<number | null>(null);
  /** Set while a long press is in progress, so the release is not a tap. */
  const held = useRef(false);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const clearHold = useCallback(() => {
    if (holdTimer.current !== null) {
      window.clearTimeout(holdTimer.current);
      holdTimer.current = null;
    }
  }, []);

  useEffect(() => clearHold, [clearHold]);

  const openPanel = useCallback(() => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) {
      setAnchor({
        top: Math.round(rect.bottom + 8),
        right: Math.max(8, Math.round(window.innerWidth - rect.right)),
      });
    }
    setOpen(true);
    getFxEngine().play("switch");
  }, []);

  const toggleFx = useCallback(() => {
    const fx = getFxEngine();
    if (fxOn) {
      fx.setEnabled(false);
      return;
    }
    // Enable first, so the confirmation blip is actually audible.
    fx.setEnabled(true);
    fx.play("click");
  }, [fxOn]);

  const toggleMusic = useCallback(() => {
    ambient.unlock();
    ambient.toggleMute();
    getFxEngine().play("switch");
  }, [ambient]);

  const onPointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    // Ignore secondary buttons (right-click opens the browser menu).
    if (event.button !== 0) return;
    held.current = false;
    clearHold();
    holdTimer.current = window.setTimeout(() => {
      held.current = true;
      holdTimer.current = null;
      openPanel();
    }, LONG_PRESS_MS);
  };

  const onPointerUp = () => {
    const wasHold = held.current;
    clearHold();
    held.current = false;
    if (!wasHold) toggleFx();
  };

  const onPointerCancel = () => {
    clearHold();
    held.current = false;
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={
          fxOn ? "Sound effects on — hold for audio options" : "Sound effects off — hold for audio options"
        }
        aria-pressed={fxOn}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={
          fxOn
            ? "Tap: sound effects on · Hold: audio options"
            : "Tap: sound effects off · Hold: audio options"
        }
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onPointerLeave={onPointerCancel}
        onContextMenu={(event) => event.preventDefault()}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          // Keyboard cannot hold: Enter/Space opens the panel, which exposes
          // both switches and is the more useful of the two gestures.
          openPanel();
        }}
        className={cn(
          "relative flex size-9 select-none items-center justify-center rounded-xl border border-border/70 text-muted-foreground transition-colors",
          "hover:border-primary/50 hover:text-foreground",
          fxOn && "text-primary",
          className,
        )}
      >
        {fxOn ? (
          <Volume2 className="size-4" aria-hidden />
        ) : (
          <VolumeX className="size-4" aria-hidden />
        )}
        {/* Background music still playing while effects are off. */}
        {!muted && (
          <span
            aria-hidden
            className="absolute bottom-1 right-1 size-1.5 rounded-full bg-[var(--neon-2)]"
          />
        )}
      </button>

      {open && (
        <>
          <div
            className="fixed inset-0 z-[190] bg-black/20"
            aria-hidden
            onPointerDown={() => setOpen(false)}
          />
          <div
            role="dialog"
            aria-label="Audio controls"
            className="glass fixed z-[200] w-64 rounded-2xl border border-border p-3 shadow-2xl"
            style={{ top: anchor?.top ?? 64, right: anchor?.right ?? 12 }}
          >
            <p className="mb-2 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              Audio
            </p>

            <AudioSwitch
              icon={<Zap className="size-3.5" />}
              label="Sound effects"
              hint="Clicks + haptics"
              on={fxOn}
              onClick={toggleFx}
            />
            <AudioSwitch
              icon={<Music4 className="size-3.5" />}
              label="Background music"
              hint={muted ? "Muted" : "Playing"}
              on={!muted}
              onClick={toggleMusic}
            />

            <p className="mt-2 font-mono text-[10px] leading-4 text-muted-foreground/80">
              Tap the icon: sound effects · Hold 1s: this panel
            </p>
          </div>
        </>
      )}
    </>
  );
}

function AudioSwitch({
  icon,
  label,
  hint,
  on,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  hint: string;
  on: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={onClick}
      className={cn(
        "mb-1.5 flex w-full items-center gap-2 rounded-xl border px-2.5 py-2 text-left text-xs transition-colors",
        on ? "border-primary/50 bg-primary/10" : "border-border bg-card/50",
      )}
    >
      <span className={on ? "text-primary" : "text-muted-foreground"}>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{label}</span>
        <span className="block font-mono text-[10px] text-muted-foreground">
          {hint}
        </span>
      </span>
      <span
        aria-hidden
        className={cn(
          "relative h-5 w-9 shrink-0 rounded-full transition-colors",
          on ? "bg-primary/70" : "bg-muted",
        )}
      >
        <span
          className={cn(
            "absolute top-0.5 size-4 rounded-full bg-background transition-all",
            on ? "left-[1.125rem]" : "left-0.5",
          )}
        />
      </span>
    </button>
  );
}

/** Stealth mute toggle for the ambient background audio. */
export function MaxBoomboxButton({ className }: { className?: string }) {
  const { muted, running } = useAmbientAudio();

  const toggle = useCallback(() => {
    const engine = getAmbientEngine();
    engine.unlock();
    const next = engine.toggleMute();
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
