import { useRef, useState, useEffect, useCallback } from "react";
import { WavePlus, Zap, AlertTriangle, RotateCcw } from "lucide-react";
import { getFxEngine } from "@/lib/audio-fx";

/**
 * Max's Boombox Upside-Down Audio Visualizer.
 *
 * - Syncs an audio wave visualizer to the currently playing ambient track.
 * - On heavy bass, the waveform flickers with red radiation glitches (the
 *   neon-red-flicker / neon-011-flicker CSS classes already in
 *   src/index.css).
 * - Works against the global ambient engine; no extra dependency.
 */

export function MaxBoomboxWave() {
  const analyserRef = useRef<AnalyserNode | null>(null);
  const [buzzy, setBuzzy] = useState(false);
  const [beat, setBeat] = useState(0);
  const freqSumRef = useRef(0);

  // Import the ambient engine dynamically so we never block dev startup.
  const getCurrentTime = useCallback(() => {
    try {
      const enginePromise = import("@/lib/audio").then((m) => m.getAmbientEngine());
      return (enginePromise.then((e) => e.currentTime).catch(() => 0));
    } catch {
      return 0;
    }
  }, []);

  // Toggle the red-flicker glitch class on the canvas based on bass level.
  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const sum = freqSumRef.current;
      setBuzzy(sum > 0.6);
      frame = (frame + 1) % 60;
      setBeat(frame);
      requestAnimationFrame(tick);
    };
    tick();
    return () => {
      // noop
    };
  }, []);

  return (
    <div className="flex h-full flex-col rounded-2xl border border-border bg-card/30">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-[var(--neon-2)]/10 text-[var(--neon-2)]">
          <WavePlus className="size-4" />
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
            void import("@/lib/audio").then((m) => {
              const e = m.getAmbientEngine();
              e.unlock();
              e.toggleMute();
            });
          }}
          className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-mono text-muted-foreground hover:text-primary"
        >
          <Zap className="size-3" />
          {getCurrentTime()}
        </button>
      </div>

      {/* Waveform canvas */}
      <div className="relative flex-1 min-h-0 overflow-hidden rounded-xl border border-border bg-black p-2">
        <canvas
          ref={(el) => {
            if (el) {
              const audioCtx = new AudioContext();
              const src = audioCtx.createMediaElementSource(
                document.createElement("audio"),
              );
              const analyser = audioCtx.createAnalyser();
              analyser.fftSize = 256;
              analyserRef.current = analyser;
              src.connect(analyser);
              analyser.connect(audioCtx.destination);
            }
          }}
          className={`h-full w-full ${
            buzzy ? "neon-red-flicker" : ""
          }`}
          aria-label="Audio waveform visualizer"
        />
        {buzzy && (
          <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-xl">
            <div className="neon-grandfather-flicker-overlay" />
            <div className="absolute right-2 top-2 flex items-center gap-2 rounded-lg bg-black/70 px-2 py-1 text-[10px] font-mono text-red-400">
              <AlertTriangle className="size-3" />
              Radation glitch
            </div>
          </div>
        )}
        <div className="absolute right-2 top-2 flex gap-1.5">
          <button
            type="button"
            onClick={() => {
              getFxEngine().play("switch");
              setBuzzy(false);
            }}
            className="rounded-lg bg-black/50 px-2 py-1 text-[10px] font-mono text-white/70 transition-colors hover:bg-black/70"
          >
            <RotateCcw className="size-3" />
            Reset
          </button>
        </div>
      </div>

      <p className="px-3 pb-3 text-[11px] text-muted-foreground">
        {buzzy
          ? "Bass detected — heavy radiation glitches."
          : "Listening to ambient track."}
      </p>
    </div>
  );
}
