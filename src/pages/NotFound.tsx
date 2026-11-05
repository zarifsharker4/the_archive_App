import { Ghost, Home, Volume2, VolumeX } from "lucide-react";
import { Link, useNavigate } from "react-router";
import { motion } from "framer-motion";
import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * The Upside Down 404 — every broken or unhandled public route lands here.
 *
 * Dark Upside-Down treatment: drifting spores, an ambient atmospheric drone
 * (starts on the first interaction — browsers refuse unsolicited audio), and
 * an embedded mini-game: **Vecna's Vines — Tentacle Navigator**.
 *
 * Game rules: a vine grows unceasingly from the left gate. Steer it with your
 * pointer (mouse or touch) to navigate the spore field and reach the reality
 * rift on the right — without touching a Vecna node. Each hazard withers one
 * of the vine's three lives; escaping ends the curse.
 */

interface VecnaNode {
  x: number;
  y: number;
  r: number;
  pulse: number;
}

interface Spore {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  phase: number;
}

interface VineNode {
  x: number;
  y: number;
}

const START = { x: 0, y: 0.5 }; // fraction of canvas
const GOAL = { x: 1, y: 0.5 };
const GROW_SPEED = 120; // px/s at 60fps baseline
const STEER_RATE = 3.4; // rad/s steering authority
const NODE_COUNT = 9;

function randomNodes(w: number, h: number): VecnaNode[] {
  const nodes: VecnaNode[] = [];
  for (let i = 0; i < NODE_COUNT; i++) {
    nodes.push({
      x: w * (0.18 + 0.62 * ((i + 0.5) / NODE_COUNT) + (Math.random() - 0.5) * 0.06),
      y: h * (0.15 + Math.random() * 0.7),
      r: 16 + Math.random() * 14,
      pulse: Math.random() * Math.PI * 2,
    });
  }
  return nodes;
}

function randomSpores(w: number, h: number): Spore[] {
  const spores: Spore[] = [];
  for (let i = 0; i < 34; i++) {
    spores.push({
      x: Math.random() * w,
      y: Math.random() * h,
      r: 1 + Math.random() * 2.6,
      vx: (Math.random() - 0.5) * 12,
      vy: -8 - Math.random() * 10,
      phase: Math.random() * Math.PI * 2,
    });
  }
  return spores;
}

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

interface GameState {
  lives: number;
  escaped: boolean;
}

export default function NotFound() {
  const navigate = useNavigate();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const droneRef = useRef<UpsideDownDrone | null>(null);
  const [audioOn, setAudioOn] = useState(false);
  const [game, setGame] = useState<GameState>({ lives: 3, escaped: false });
  const gameRef = useRef<GameState>({ lives: 3, escaped: false });
  const pointerRef = useRef<{ y: number; active: boolean }>({ y: 0.5, active: false });
  const [restartKey, setRestartKey] = useState(0);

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

  // ── The canvas game loop ───────────────────────────────────────────────
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    let last = performance.now();
    let w = 0;
    let h = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = rect.width;
      h = rect.height;
      canvas.width = Math.max(1, Math.floor(w * dpr));
      canvas.height = Math.max(1, Math.floor(h * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);

    let nodes: VecnaNode[] = [];
    let spores: Spore[] = [];
    let vine: VineNode[] = [];
    let vineAngle = 0;
    let distanceTravelled = 0;

    const resetRun = () => {
      resize();
      nodes = randomNodes(w, h);
      spores = randomSpores(w, h);
      vine = [{ x: 0, y: h * START.y }];
      vineAngle = 0;
      distanceTravelled = 0;
    };
    resetRun();

    const step = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const state = gameRef.current;

      // Spores keep drifting through the whole scene regardless of state.
      for (const s of spores) {
        s.x += s.vx * dt + Math.sin(now * 0.0006 + s.phase) * 12 * dt;
        s.y += s.vy * dt;
        if (s.y < -10) {
          s.y = h + 10;
          s.x = Math.random() * w;
        }
      }

      if (!state.escaped && state.lives > 0) {
        // Steer toward the pointer.
        const targetY = pointerRef.current.active ? pointerRef.current.y * h : vine[vine.length - 1].y;
        const head = vine[vine.length - 1];
        const desired = Math.atan2(targetY - head.y, GROW_SPEED * 1.6);
        const diff = Math.atan2(Math.sin(desired - vineAngle), Math.cos(desired - vineAngle));
        vineAngle += Math.max(-STEER_RATE * dt, Math.min(STEER_RATE * dt, diff));

        // Grow.
        const speed = GROW_SPEED * (1 + distanceTravelled / (w * 6));
        const nx = head.x + Math.cos(vineAngle) * speed * dt;
        const ny = head.y + Math.sin(vineAngle) * speed * dt;
        distanceTravelled += speed * dt;
        if (distanceTravelled % 14 < speed * dt) vine.push({ x: nx, y: ny });

        // Bounds: thorn walls wither on contact (nothing leaves the Upside Down).
        if (nx < 0 || nx > w || ny < 24 || ny > h - 24) {
          state.lives -= 1;
          setGame({ lives: state.lives, escaped: false });
          resetRun();
        } else {
          vine[vine.length - 1] = { x: nx, y: ny };
          // Vecna nodes: hit → lose a life.
          for (const node of nodes) {
            const d = Math.hypot(nx - node.x, ny - node.y);
            if (d < node.r + 6) {
              state.lives -= 1;
              setGame({ lives: state.lives, escaped: false });
              resetRun();
              break;
            }
          }
          // Escape through the rift.
          if (nx >= w - 30 && Math.abs(ny - h * GOAL.y) < h * 0.3) {
            state.escaped = true;
            setGame({ lives: state.lives, escaped: true });
          }
        }
      }

      // ── Paint ──
      ctx.clearRect(0, 0, w, h);

      // Ground fog gradient.
      const fog = ctx.createLinearGradient(0, h, 0, 0);
      fog.addColorStop(0, "rgba(70,10,20,0.28)");
      fog.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = fog;
      ctx.fillRect(0, 0, w, h);

      // Spores.
      for (const s of spores) {
        ctx.save();
        ctx.globalAlpha = 0.25 + 0.3 * Math.abs(Math.sin(now * 0.001 + s.phase));
        ctx.fillStyle = "#9be8d8";
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Left gate + right rift.
      const gateY = h * START.y;
      ctx.strokeStyle = "rgba(184,15,36,0.8)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, gateY, 26, -Math.PI / 2, Math.PI / 2);
      ctx.stroke();
      const riftY = h * GOAL.y;
      const riftPulse = 0.6 + 0.4 * Math.sin(now * 0.004);
      ctx.save();
      ctx.shadowColor = "#00e0ff";
      ctx.shadowBlur = 22 * riftPulse;
      ctx.strokeStyle = `rgba(0,224,255,${0.5 + 0.4 * riftPulse})`;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.ellipse(w - 18, riftY, 22, h * 0.28, 0, 0, Math.PI * 2);
      ctx.stroke(); // portal
      ctx.restore();

      // Vecna nodes: thorned flowers.
      for (const node of nodes) {
        const pulse = 0.75 + 0.25 * Math.sin(now * 0.002 + node.pulse);
        ctx.save();
        ctx.strokeStyle = `rgba(184,15,36,${0.55 * pulse})`;
        ctx.lineWidth = 2;
        for (let a = 0; a < 12; a++) {
          const ang = (a / 12) * Math.PI * 2 + now * 0.0004;
          ctx.beginPath();
          ctx.moveTo(node.x + Math.cos(ang) * node.r * 0.6, node.y + Math.sin(ang) * node.r * 0.6);
          ctx.lineTo(node.x + Math.cos(ang + 0.3) * node.r * 1.25, node.y + Math.sin(ang + 0.3) * node.r * 1.25);
          ctx.stroke();
        }
        ctx.fillStyle = `rgba(184,15,36,${0.5 * pulse})`;
        ctx.beginPath();
        ctx.arc(node.x, node.y, node.r * 0.55, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // The vine itself — organic tapering stroke.
      ctx.save();
      ctx.lineCap = "round";
      ctx.strokeStyle = "#e0425c";
      ctx.shadowColor = "rgba(224,66,92,0.6)";
      ctx.shadowBlur = 10;
      for (let i = 1; i < vine.length; i++) {
        const t = i / vine.length;
        ctx.lineWidth = 2 + 4 * t;
        ctx.globalAlpha = 0.5 + 0.5 * t;
        ctx.beginPath();
        ctx.moveTo(vine[i - 1].x, vine[i - 1].y);
        ctx.lineTo(vine[i].x, vine[i].y);
        ctx.stroke();
      }
      ctx.restore();

      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);

    // Pointer capture (mouse + touch).
    const readPointer = (clientY: number) => {
      const rect = canvas.getBoundingClientRect();
      pointerRef.current = { y: (clientY - rect.top) / rect.height, active: true };
    };
    const onMove = (e: MouseEvent) => readPointer(e.clientY);
    const onTouch = (e: TouchEvent) => {
      if (e.touches[0]) readPointer(e.touches[0].clientY);
    };
    canvas.addEventListener("mousemove", onMove);
    canvas.addEventListener("touchmove", onTouch, { passive: true });
    canvas.addEventListener("touchstart", onTouch, { passive: true });

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      canvas.removeEventListener("mousemove", onMove);
      canvas.removeEventListener("touchmove", onTouch);
      canvas.removeEventListener("touchstart", onTouch);
    };
  }, [restartKey]);

  const restart = () => {
    gameRef.current = { lives: 3, escaped: false };
    setGame({ lives: 3, escaped: false });
    setRestartKey((k) => k + 1);
  };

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
            That URL never existed — or Vecna tore it down. Deal with it here:
            grow a vine through the spore field, slip past the Vecna nodes, and
            escape through the rift back to reality.
          </p>
        </motion.div>

        {/* The mini-game */}
        <motion.div
          initial={{ opacity: 0, scale: 0.98 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ delay: 0.15, duration: 0.5 }}
          className="w-full"
        >
          <canvas
            key={restartKey}
            ref={canvasRef}
            className="h-[46dvh] min-h-[300px] w-full cursor-none rounded-2xl border border-border bg-black/50"
            aria-label="Vecna's Vines mini-game: steer the vine with your mouse to escape the Upside Down"
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-muted-foreground">
            <span>
              Vecna's Vines — Tentacle Navigator · move your pointer to steer
            </span>
            <span className="flex items-center gap-3">
              <span>
                lives:{" "}
                <span className={cn(game.lives > 1 ? "text-primary" : "text-destructive")}>
                  {"❤".repeat(Math.max(0, game.lives)) || "—"}
                </span>
              </span>
              <button
                type="button"
                onClick={restart}
                className="cursor-pointer rounded-md border border-border px-2 py-1 hover:text-foreground"
              >
                replant
              </button>
            </span>
          </div>
        </motion.div>

        {game.escaped && (
          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="rounded-xl border border-emerald-400/40 bg-emerald-400/10 px-4 py-3 text-center text-sm text-emerald-300"
          >
            You escaped the Upside Down — the rift let you through! Replant to
            play again, or head back to reality below.
          </motion.p>
        )}

        {game.lives <= 0 && (
          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-center text-sm text-destructive"
          >
            The vine withered — Vecna keeps you… hit <strong>replant</strong> to
            grow another.
          </motion.p>
        )}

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
