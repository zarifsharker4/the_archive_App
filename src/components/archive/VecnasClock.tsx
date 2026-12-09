import { Clock, Music2, Pause, Play, RotateCcw, ShieldCheck, Timer, TimerReset } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useAmbientAudio } from "@/hooks/use-ambient";
import { getAmbientEngine } from "@/lib/audio";
import {
  BARRIER_DESTINATIONS,
  formatBarrierLeft,
  readBarrier,
  startBarrier,
  stopBarrier,
  subscribeBarrier,
} from "@/lib/focus-barrier";
import { cn } from "@/lib/utils";

/**
 * VECNA'S CLOCK — a focus countdown, now part of the Workspace.
 *
 * Three additions over the old Grid timer:
 *   1. a fully custom duration (minutes + seconds), beside the four presets;
 *   2. an app background-music switch (the Archive's own ambient bed), which
 *      unlocks on the same tap that starts it because browsers need a gesture;
 *   3. a FOCUS BARRIER: pick the rooms that stay shut and how long the seal
 *      lasts, and the router refuses to enter them until it lifts. Zcode is the
 *      default so the "block Zcode while I work" case needs one tap.
 *
 * The timer itself still runs in this tab only.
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
  const [customMinutes, setCustomMinutes] = useState("25");
  const [customSeconds, setCustomSeconds] = useState("0");
  const deadlineRef = useRef<number | null>(null);

  const ambient = useAmbientAudio();
  const [barrier, setBarrier] = useState(() => readBarrier());
  const [sealed, setSealed] = useState<string[]>([BARRIER_DESTINATIONS[0].path]);
  const [sealMinutes, setSealMinutes] = useState("60");

  useEffect(() => subscribeBarrier(() => setBarrier(readBarrier())), []);

  // Keep the barrier's countdown honest in the UI.
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!barrier.active || barrier.endsAt === null) return;
    const id = window.setInterval(() => setTick((value) => value + 1), 1000);
    return () => window.clearInterval(id);
  }, [barrier.active, barrier.endsAt]);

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
    const minutes = Math.floor(nextMs / 60_000);
    const seconds = Math.round((nextMs % 60_000) / 1000);
    setCustomMinutes(String(minutes));
    setCustomSeconds(String(seconds));
  };

  const choose = (minutes: number) => reset(minutes * 60 * 1000);

  const applyCustom = () => {
    const minutes = Math.max(0, Math.min(600, Number(customMinutes) || 0));
    const seconds = Math.max(0, Math.min(59, Number(customSeconds) || 0));
    const total = (minutes * 60 + seconds) * 1000;
    if (total < 5_000) {
      toast.error("Give the clock at least five seconds.");
      return;
    }
    reset(total);
    toast.success("Custom timer set", { description: `${minutes}m ${seconds}s` });
  };

  const toggleMusic = () => {
    const engine = getAmbientEngine();
    engine.unlock();
    if (ambient.muted) {
      engine.toggleMute();
      toast.success("Background music on", {
        description: "The ambient bed plays while the clock watches.",
      });
    } else {
      engine.toggleMute();
      toast.info("Background music off");
    }
  };

  const toggleSeal = (path: string) => {
    setSealed((current) =>
      current.includes(path) ? current.filter((entry) => entry !== path) : [...current, path],
    );
  };

  const armBarrier = () => {
    const minutes = Math.max(1, Math.min(600, Number(sealMinutes) || 60));
    startBarrier(sealed, minutes);
    setBarrier(readBarrier());
    toast.success("Focus barrier armed", {
      description: `${sealed.length} room${sealed.length === 1 ? "" : "s"} sealed for ${minutes} min.`,
    });
  };

  const liftBarrier = () => {
    stopBarrier();
    setBarrier(readBarrier());
    toast.info("Focus barrier lifted");
  };

  const progress = durationMs > 0 ? 1 - remaining / durationMs : 0;
  const circumference = 2 * Math.PI * 78;

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4 px-3 pb-10 pt-4">
      <header>
        <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-primary/80">
          workspace · countdown · focus
        </p>
        <h1 className="flex items-center gap-2 text-2xl font-black tracking-tight">
          <Clock className="size-5 text-primary" aria-hidden />
          Vecna&apos;s Clock
        </h1>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          Set any span, start the gear, keep the music going and seal the rooms you
          do not want to wander into.
        </p>
      </header>

      <section
        aria-label="Countdown"
        className={cn(
          "rounded-2xl border p-5 transition-colors",
          finished ? "border-[#ff3b47]/60 bg-[#160709]" : "border-border bg-card/40",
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
            <button
              type="button"
              onClick={toggleMusic}
              aria-pressed={!ambient.muted}
              className={cn(
                "inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors",
                ambient.muted
                  ? "border-border text-muted-foreground hover:text-foreground"
                  : "border-primary/60 bg-primary/10 text-primary",
              )}
            >
              <Music2 className="size-3.5" aria-hidden />
              {ambient.muted ? "Music off" : "Music on"}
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

          {/* ── Custom timer ─────────────────────────────────────────── */}
          <div className="w-full rounded-xl border border-border/70 bg-background/40 p-3">
            <p className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
              <TimerReset className="size-3" aria-hidden /> custom timer
            </p>
            <div className="mt-2 flex flex-wrap items-end gap-2">
              <label className="w-20 space-y-1">
                <span className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
                  minutes
                </span>
                <input
                  type="number"
                  min={0}
                  max={600}
                  value={customMinutes}
                  onChange={(event) => setCustomMinutes(event.target.value.slice(0, 3))}
                  aria-label="Custom minutes"
                  className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 font-mono text-sm outline-none focus:border-primary/70"
                />
              </label>
              <label className="w-20 space-y-1">
                <span className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
                  seconds
                </span>
                <input
                  type="number"
                  min={0}
                  max={59}
                  value={customSeconds}
                  onChange={(event) => setCustomSeconds(event.target.value.slice(0, 2))}
                  aria-label="Custom seconds"
                  className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 font-mono text-sm outline-none focus:border-primary/70"
                />
              </label>
              <button
                type="button"
                onClick={applyCustom}
                className="cursor-pointer rounded-lg border border-primary/60 bg-primary/10 px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-primary transition-colors hover:bg-primary/20"
              >
                Set timer
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* ── Focus barrier ────────────────────────────────────────────── */}
      <section
        aria-label="Focus barrier"
        className={cn(
          "rounded-2xl border p-4",
          barrier.active ? "border-[#ff3b47]/50 bg-[#12070a]" : "border-border bg-card/40",
        )}
      >
        <div className="flex items-start gap-2">
          <ShieldCheck
            className={cn("mt-0.5 size-4 shrink-0", barrier.active ? "text-[#ff6b74]" : "text-muted-foreground")}
            aria-hidden
          />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold">Focus barrier</p>
            <p className="mt-0.5 text-[11px] leading-5 text-muted-foreground">
              Seal the rooms you must not enter. The router refuses them until the
              barrier lifts.
              {barrier.active && (
                <span className="ml-1 font-mono text-[#ff6b74]">
                  Active · {formatBarrierLeft(barrier)} left
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="mt-3 grid gap-1.5 sm:grid-cols-2">
          {BARRIER_DESTINATIONS.map((destination) => {
            const on = sealed.includes(destination.path);
            return (
              <button
                key={destination.path}
                type="button"
                onClick={() => toggleSeal(destination.path)}
                aria-pressed={on}
                className={cn(
                  "flex cursor-pointer items-center gap-2 rounded-xl border px-2.5 py-2 text-left transition-colors",
                  on
                    ? "border-[#ff3b47]/50 bg-[#ff3b47]/10"
                    : "border-border hover:border-primary/40",
                )}
              >
                <span
                  className={cn(
                    "grid size-4 shrink-0 place-items-center rounded border font-mono text-[9px]",
                    on ? "border-[#ff3b47] bg-[#ff3b47] text-black" : "border-border",
                  )}
                  aria-hidden
                >
                  {on ? "✓" : ""}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12px] font-semibold">
                    {destination.label}
                  </span>
                  <span className="block truncate font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
                    {destination.note}
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2">
            <span className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
              hold for
            </span>
            <input
              type="number"
              min={1}
              max={600}
              value={sealMinutes}
              onChange={(event) => setSealMinutes(event.target.value.slice(0, 3))}
              aria-label="Barrier minutes"
              className="w-16 rounded-lg border border-border bg-background px-2 py-1.5 font-mono text-xs outline-none focus:border-primary/70"
            />
            <span className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
              min
            </span>
          </label>
          {barrier.active ? (
            <button
              type="button"
              onClick={liftBarrier}
              className="cursor-pointer rounded-lg border border-border px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground transition-colors hover:text-foreground"
            >
              Lift barrier
            </button>
          ) : (
            <button
              type="button"
              onClick={armBarrier}
              disabled={sealed.length === 0}
              className="cursor-pointer rounded-lg bg-[#ff3b47] px-3 py-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-black transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              Arm barrier
            </button>
          )}
        </div>
        {barrier.active && (
          <p className="mt-2 truncate font-mono text-[10px] text-[#ff8a92]">
            sealed: {barrier.blocked.join(" · ")}
          </p>
        )}
      </section>

      <p className="flex items-center justify-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground/70">
        <Timer className="size-3" aria-hidden /> the timer runs in this tab only
      </p>
    </div>
  );
}
