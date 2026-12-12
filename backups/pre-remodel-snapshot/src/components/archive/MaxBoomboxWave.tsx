import { useEffect, useRef, useState } from "react";
import { AudioWaveform, RotateCcw, Zap } from "lucide-react";
import { getAmbientEngine } from "@/lib/audio";
import { getFxEngine } from "@/lib/audio-fx";
import { useAmbientAudio } from "@/hooks/use-ambient";

/**
 * Max's Boombox — Upside-Down audio visualizer.
 *
 * Renders a synthetic waveform that tracks the shared ambient engine's
 * running/muted state.
 *
 * Rewritten for stability: the previous version created a brand-new
 * `AudioContext` inside the canvas `ref` callback (which re-runs on every
 * render), rendered a *Promise* as a React child, and ran an animation loop
 * with no cleanup while calling `setState` on every frame — together enough to
 * lock the browser up. This version has one cancelling loop, no AudioContext
 * churn, and throttled state updates.
 */
export function MaxBoomboxWave() {
  const { muted, running } = useAmbientAudio();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [bass, setBass] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    let phase = 0;
    let lastFlip = 0;
    const w = canvas.width;
    const h = canvas.height;

    const loop = (now: number) => {
      ctx.fillStyle = "rgba(0,0,0,0.35)";
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = muted ? "rgba(255,255,255,0.25)" : "rgba(0,240,255,0.9)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 4) {
        const y =
          h / 2 +
          Math.sin((x / w) * Math.PI * 6 + phase) *
            (h / 4) *
            (running ? 1 : 0.25);
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      phase += 0.08;
      // Throttled: the flicker flag flips ~2×/sec instead of re-rendering the
      // whole app on every animation frame.
      if (now - lastFlip > 450) {
        lastFlip = now;
        setBass(Math.abs(Math.sin(phase)) > 0.6);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [muted, running]);

  return (
    <div className="flex h-full flex-col rounded-2xl border border-border bg-card/30">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-[var(--neon-2)]/10 text-[var(--neon-2)]">
          <AudioWaveform className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">Max's Boombox</p>
          <p className="truncate text-[11px] text-muted-foreground">
            Upside-Down Audio Visualizer
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            const engine = getAmbientEngine();
            engine.unlock();
            engine.toggleMute();
          }}
          aria-label={muted ? "Unmute ambient audio" : "Mute ambient audio"}
          className="flex items-center gap-1 rounded-lg px-2 py-1 font-mono text-[11px] text-muted-foreground hover:text-primary"
        >
          <Zap className="size-3" />
          {muted ? "muted" : "live"}
        </button>
      </div>

      <div className="relative min-h-0 flex-1 overflow-hidden rounded-xl border border-border bg-black p-2">
        <canvas
          ref={canvasRef}
          width={480}
          height={160}
          className={`h-full w-full ${bass && !muted ? "neon-red-flicker" : ""}`}
          aria-label="Audio waveform visualizer"
        />
        {bass && !muted && (
          <div className="pointer-events-none absolute left-2 top-2 rounded-lg bg-black/70 px-2 py-1 font-mono text-[10px] text-red-400">
            bass detected
          </div>
        )}
        <div className="absolute right-2 top-2">
          <button
            type="button"
            onClick={() => {
              getFxEngine().play("switch");
              setBass(false);
            }}
            className="rounded-lg bg-black/50 px-2 py-1 font-mono text-[10px] text-white/70 transition-colors hover:bg-black/70"
          >
            <RotateCcw className="size-3" />
            Reset
          </button>
        </div>
      </div>

      <p className="px-3 pb-3 text-[11px] text-muted-foreground">
        {muted
          ? "Ambient audio is muted — unmute to visualize the track."
          : "Tracking the ambient track."}
      </p>
    </div>
  );
}
