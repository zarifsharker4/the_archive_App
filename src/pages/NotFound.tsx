import { Ghost, Home, Volume2, VolumeX } from "lucide-react";
import { Link, useNavigate } from "react-router";
import { motion } from "framer-motion";
import { useCallback, useEffect, useRef, useState } from "react";
import { VecnaVines } from "@/components/archive/VecnaVines";

/**
 * The Upside Down 404 — every broken or unhandled public route lands here.
 *
 * Dark Upside-Down treatment: drifting spores, an optional ambient drone
 * (starts on the first interaction — browsers refuse unsolicited audio), and
 * the **Vecna's Vines** mini-game: hold to grow a biological bridge, release to
 * drop it across the gap, and walk Vecna from platform to platform.
 */

/** Ambient Upside-Down drone: a detuned dark pair + filtered noise bed. */
class UpsideDownDrone {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private stopFns: (() => void)[] = [];

  start() {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    try {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      const ctx = new Ctor();
      this.ctx = ctx;
      const master = ctx.createGain();
      master.gain.value = 0;
      master.connect(ctx.destination);
      this.master = master;
      master.gain.linearRampToValueAtTime(0.14, ctx.currentTime + 2.2);

      // Detuned low pair — the slowed heartbeat of the other side.
      const oscA = ctx.createOscillator();
      oscA.type = "sawtooth";
      oscA.frequency.value = 46;
      const oscB = ctx.createOscillator();
      oscB.type = "sawtooth";
      oscB.frequency.value = 46.7;
      const lowpass = ctx.createBiquadFilter();
      lowpass.type = "lowpass";
      lowpass.frequency.value = 240;
      lowpass.Q.value = 0.7;
      oscA.connect(lowpass);
      oscB.connect(lowpass);
      lowpass.connect(master);
      oscA.start();
      oscB.start();

      // Airy noise bed.
      const bufferSize = ctx.sampleRate * 2;
      const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) data[i] = (Math.random() * 2 - 1) * 0.5;
      const noise = ctx.createBufferSource();
      noise.buffer = noiseBuffer;
      noise.loop = true;
      const noiseFilter = ctx.createBiquadFilter();
      noiseFilter.type = "bandpass";
      noiseFilter.frequency.value = 320;
      noiseFilter.Q.value = 1.4;
      const noiseGain = ctx.createGain();
      noiseGain.gain.value = 0.05;
      noise.connect(noiseFilter);
      noiseFilter.connect(noiseGain);
      noiseGain.connect(master);
      noise.start();

      // Slow LFO wobble on the drone (the "breathing" atmosphere).
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.08;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 60;
      lfo.connect(lfoGain);
      lfoGain.connect(lowpass.frequency);
      lfo.start();

      this.stopFns = [
        () => {
          oscA.stop();
          oscB.stop();
          noise.stop();
          lfo.stop();
        },
      ];
    } catch {
      /* audio best-effort: silence beats a crash on the error page */
    }
  }

  setMuted(muted: boolean) {
    if (!this.ctx || !this.master) return;
    this.master.gain.cancelScheduledValues(this.ctx.currentTime);
    this.master.gain.linearRampToValueAtTime(
      muted ? 0 : 0.14,
      this.ctx.currentTime + 0.4,
    );
  }

  dispose() {
    try {
      this.stopFns.forEach((fn) => fn());
      void this.ctx?.close();
    } catch {
      /* already gone */
    }
    this.stopFns = [];
    this.ctx = null;
    this.master = null;
  }
}

export default function NotFound() {
  const navigate = useNavigate();
  const droneRef = useRef<UpsideDownDrone | null>(null);
  const [audioOn, setAudioOn] = useState(false);

  const startAudio = useCallback(() => {
    if (!droneRef.current) droneRef.current = new UpsideDownDrone();
    droneRef.current.start();
    setAudioOn(true);
  }, []);

  const toggleAudio = () => {
    if (!droneRef.current) {
      startAudio();
      return;
    }
    setAudioOn((on) => {
      droneRef.current?.setMuted(on);
      return !on;
    });
  };

  useEffect(() => {
    const drone = droneRef.current;
    return () => drone?.dispose();
  }, []);

  return (
    <div className="relative flex min-h-dvh flex-col overflow-hidden bg-background text-foreground">
      {/* Crimson vignette — the Upside Down press */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 z-0"
        style={{
          background:
            "radial-gradient(120% 90% at 50% 10%, transparent 40%, rgba(120,0,20,0.35) 100%)",
        }}
      />

      <header className="relative z-10 flex items-center justify-between px-5 py-5">
        <div className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-xl border border-primary/50 bg-primary/10 text-primary">
            <Ghost className="size-5" />
          </span>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-primary">
              the other side
            </p>
            <p className="text-sm font-bold tracking-tight">The Archive — Error 404</p>
          </div>
        </div>
        <button
          type="button"
          onClick={toggleAudio}
          className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 font-mono text-xs text-muted-foreground transition-colors hover:text-primary"
          aria-label={audioOn ? "Mute the ambient drone" : "Start the ambient drone"}
        >
          {audioOn ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
          {audioOn ? "atmosphere on" : "enter the atmosphere"}
        </button>
      </header>

      <main className="relative z-10 mx-auto flex w-full max-w-3xl flex-1 flex-col items-center gap-5 px-4 pb-10">
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="text-center"
        >
          <h1 className="text-7xl font-black tracking-tight text-gradient-neon sm:text-8xl">
            404
          </h1>
          <p className="mt-1 font-mono text-xs uppercase tracking-[0.35em] text-destructive">
            you crossed over into a broken route
          </p>
          <p className="mx-auto mt-3 max-w-lg text-sm leading-6 text-muted-foreground">
            That URL never existed — or Vecna tore it down. Hold to grow a vine
            from the platform's edge, release to drop it across the gap, and walk
            him onto the next platform. Miss, and the abyss takes him.
          </p>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, scale: 0.98 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ delay: 0.15, duration: 0.5 }}
          className="w-full"
        >
          <VecnaVines />
        </motion.div>

        <div className="flex flex-wrap items-center justify-center gap-3">
          <Link
            to="/"
            className="inline-flex items-center gap-2 rounded-xl border border-primary/60 bg-primary/10 px-4 py-2.5 text-sm font-semibold text-primary transition-colors hover:bg-primary/20"
          >
            <Home className="size-4" /> Back to The Archive
          </Link>
          <button
            type="button"
            onClick={() => navigate("/dashboard")}
            className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-border px-4 py-2.5 text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground"
          >
            Open The Grid
          </button>
        </div>

        <p className="text-center font-mono text-[10px] text-muted-foreground/70">
          All Rights Reserved — Main owner and creator: Zarif Sarker
        </p>
      </main>
    </div>
  );
}
