import { Clock, Pause, Play, RotateCcw, Timer } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

/**
 * VECNA'S CLOCK — a focus countdown built around the Archive's clock motif.
 *
 * Start / pause / reset, four presets, a second-accurate dial and a subtle
 * completion alert (a toast plus the dial's own pulse). No audio, no background
 * service: the timer lives in the tab and stops cleanly when paused or reset.
 */

const PRESETS = [
  { minutes: 5, label: "5 min" },
  { minutes: 15, label: "15 min" },
  { minutes: 25, label: "Focus 25" },
  { minutes: 45, label: "Deep 45" },
] as const;

function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${`${minutes}`.padStart(2, "0")}:${`${seconds}`.padStart(2, "0")}`;
}

export function VecnasClock() {
  const [durationMs, setDurationMs] = useState(25 * 60 * 1000);
  const [remaining, setRemaining] = useState(durationMs);
  const [running, setRunning] = useState(false);
  const [finished, setFinished] = useState(false);
  const deadlineRef = useRef<number | null>(null);

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      const deadline = deadlineRef.current;
      if (deadline === null) return;
      const left = deadline - Date.now();
      if (left <= 0) {
        setRemaining(0);
        setRunning(false);
        setFinished(true);
        deadlineRef.current = null;
        toast.success("Vecna's Clock has struck", {
          description: "The countdown reached zero. Reset when you are ready.",
        });
        return;
      }
      setRemaining(left);
    }, 250);
    return () => window.clearInterval(id);
  }, [running]);

  const start = () => {
    if (running) return;
    if (remaining <= 0) return;
    deadlineRef.current = Date.now() + remaining;
    setFinished(false);
    setRunning(true);
  };

  const pause = () => {
    if (!running) return;
    const deadline = deadlineRef.current;
    if (deadline !== null) setRemaining(Math.max(0, deadline - Date.now()));
    deadlineRef.current = null;
    setRunning(false);
  };

  const reset = (nextMs = durationMs) => {
    deadlineRef.current = null;
    setRunning(false);
    setFinished(false);
    setDurationMs(nextMs);
    setRemaining(nextMs);
  };

  const choose = (minutes: number) => {
    reset(minutes * 60 * 1000);
  };

  const progress = durationMs > 0 ? 1 - remaining / durationMs : 0;
  const circumference = 2 * Math.PI * 78;

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4 px-3 pb-10 pt-4">
      <header>
        <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-primary/80">
          countdown · focus
        </p>
        <h1 className="flex items-center gap-2 text-2xl font-black tracking-tight">
          <Clock className="size-5 text-primary" aria-hidden />
          Vecna&apos;s Clock
        </h1>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          Set a span, start the gear, and let the clock keep watch. Pause and
          resume without losing a second.
        </p>
      </header>

      <section
        aria-label="Countdown"
        className={cn(
          "rounded-2xl border p-5 transition-colors",
          finished
            ? "border-[#ff3b47]/60 bg-[#160709]"
            : "border-border bg-card/40",
        )}
      >
        <div className="flex flex-col items-center gap-4">
          <div className="relative">
            <svg
              viewBox="0 0 180 180"
              className="size-44 sm:size-52"
              role="img"
              aria-label={`${formatClock(remaining)} remaining`}
            >
              <circle
                cx="90"
                cy="90"
                r="78"
                fill="none"
                stroke="currentColor"
                className="text-border"
                strokeWidth="6"
              />
              <circle
                cx="90"
                cy="90"
                r="78"
                fill="none"
                stroke="currentColor"
                className={cn(
                  "transition-[stroke-dashoffset] duration-300 ease-linear",
                  finished ? "text-[#ff3b47]" : "text-primary",
                )}
                strokeWidth="6"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={circumference * (1 - progress)}
                transform="rotate(-90 90 90)"
              />
              {Array.from({ length: 12 }).map((_, index) => {
                const angle = (index * 30 * Math.PI) / 180;
                const inner = 64;
                const outer = 70;
                const cx = 90;
                const cy = 90;
                return (
                  <line
                    key={index}
                    x1={cx + inner * Math.sin(angle)}
                    y1={cy - inner * Math.cos(angle)}
                    x2={cx + outer * Math.sin(angle)}
                    y2={cy - outer * Math.cos(angle)}
                    stroke="currentColor"
                    className={cn(
                      index % 3 === 0 ? "text-primary/70" : "text-border",
                      running && "animate-pulse",
                    )}
                    strokeWidth={index % 3 === 0 ? 2.5 : 1.5}
                  />
                );
              })}
            </svg>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <span className="font-mono text-4xl font-black tabular-nums tracking-tight">
                {formatClock(remaining)}
              </span>
              <span className="mt-1 font-mono text-[9px] uppercase tracking-[0.28em] text-muted-foreground">
                {finished
                  ? "the clock struck"
                  : running
                    ? "watching"
                    : remaining <= 0
                      ? "idle"
                      : "held"}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={running ? pause : start}
              disabled={!running && remaining <= 0}
              className="inline-flex min-w-24 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-bold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              {running ? (
                <Pause className="size-3.5" aria-hidden />
              ) : (
                <Play className="size-3.5" aria-hidden />
              )}
              {running ? "Pause" : "Start"}
            </button>
            <button
              type="button"
              onClick={() => reset()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-3.5 py-2 text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground"
            >
              <RotateCcw className="size-3.5" aria-hidden /> Reset
            </button>
          </div>

          <div className="flex flex-wrap justify-center gap-1.5">
            {PRESETS.map((preset) => (
              <button
                key={preset.minutes}
                type="button"
                onClick={() => choose(preset.minutes)}
                aria-pressed={durationMs === preset.minutes * 60 * 1000}
                className={cn(
                  "cursor-pointer rounded-full border px-3 py-1 font-mono text-[10px] uppercase tracking-widest transition-colors",
                  durationMs === preset.minutes * 60 * 1000
                    ? "border-primary/60 bg-primary/10 text-primary"
                    : "border-border text-muted-foreground hover:border-primary/40",
                )}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      <p className="flex items-center justify-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground/70">
        <Timer className="size-3" aria-hidden /> the timer runs in this tab only
      </p>
    </div>
  );
}
