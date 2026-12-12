import { useCallback, useEffect, useRef, useState } from "react";
import { ScanSearch, AlertTriangle, Activity, RotateCcw } from "lucide-react";
import { getFxEngine } from "@/lib/audio-fx";

/**
 * Demogorgon Radar & Activity Heatmap (workstream 4c).
 *
 * Rotates a radar widget on the dashboard. When a security failure or a
 * report lands, it pulses "Demogorgon Activity Detected in Sector 7" to
 * draw the owner's attention — the same animation family as the
 * neon-red-flicker / clock-flicker Easter-egg circuits in src/index.css.
 */

export interface Sector {
  x: number;
  y: number;
  active: boolean;
  heat: number;
}

const SECTORS = 16;

function makeSectors(): Sector[] {
  return Array.from({ length: SECTORS }, (_, i) => ({
    x: (i / SECTORS) * 2 - 1,
    y: 0,
    active: false,
    heat: 0,
  }));
}

export function DemogorgonRadar() {
  const radarRef = useRef<HTMLCanvasElement | null>(null);
  const [sectors, setSectors] = useState<Sector[]>(makeSectors());
  const [alert, setAlert] = useState(false);
  const [reported, setReported] = useState(false);

  const markActivity = useCallback(() => {
    setAlert(true);
    const fx = getFxEngine();
    fx.play("danger");
    setSectors((s) =>
      s.map((sec) => ({
        ...sec,
        active: true,
        heat: Math.min(sec.heat + 1, 1),
      }))
    );
  }, []);

  // Security-failure / report pulse driving.
  useEffect(() => {
    if (!reported) return;
    const id = window.setInterval(() => {
      markActivity();
    }, 3500);
    return () => window.clearInterval(id);
  }, [reported, markActivity]);

  // Live mirrors for the animation loop. The loop must not depend on React
  // state: it used to list `sectors`/`alert` in its deps AND call
  // `setScanPhase` every frame, so every frame tore down the effect (whose
  // cleanup was a no-op) and started another animation loop — an exponential
  // runaway that locked the browser up within a second.
  const sectorsRef = useRef(sectors);
  const alertRef = useRef(alert);
  // Mirror state into the refs from an effect — never during render.
  useEffect(() => {
    sectorsRef.current = sectors;
    alertRef.current = alert;
  });

  // Rotating radar draw — one loop for the lifetime of the widget.
  useEffect(() => {
    const canvas = radarRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let raf = 0;
    let scanPhase = 0;

    const size = Math.min(canvas.width, canvas.height);
    const cx = size / 2;
    const cy = size / 2;
    const r = size / 2 - 8;

    const drawSector = (i: number, active: boolean, heat: number) => {
      const angle = (i / SECTORS) * Math.PI * 2 - Math.PI / 2;
      const x1 = cx + Math.cos(angle) * r;
      const y1 = cy + Math.sin(angle) * r;
      const x2 = cx + Math.cos(angle) * (r * 0.55);
      const y2 = cy + Math.sin(angle) * (r * 0.55);

      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.closePath();
      ctx.fillStyle = active
        ? `hsl(${120 + heat * 60}, 100%, ${40 + heat * 25}%)`
        : "rgba(255,255,255,0.06)";
      ctx.fill();
    };

    const loop = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      // Beam angle is a local variable, not React state.
      scanPhase = (scanPhase + 1) % 360;

      // Concentric rings.
      ctx.strokeStyle = "rgba(255,255,255,0.08)";
      ctx.lineWidth = 1;
      for (let ring = 1; ring <= 3; ring++) {
        ctx.beginPath();
        ctx.arc(cx, cy, r * (ring / 3), 0, Math.PI * 2);
        ctx.stroke();
      }

      // Rotating scan beam.
      const beamAngle = ((scanPhase / 360) * Math.PI * 2 - Math.PI / 2);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(beamAngle) * r, cy + Math.sin(beamAngle) * r);
      ctx.strokeStyle = "rgba(0, 240, 255, 0.25)";
      ctx.lineWidth = 2;
      ctx.stroke();

      // Sectors.
      const current = sectorsRef.current;
      for (let i = 0; i < SECTORS; i++) {
        const sec = current[i];
        drawSector(i, sec?.active ?? false, sec?.heat ?? 0);
      }

      // Center dot.
      ctx.beginPath();
      ctx.arc(cx, cy, 4, 0, Math.PI * 2);
      ctx.fillStyle = alertRef.current ? "#ff1e2d" : "#ff9aa1";
      ctx.fill();

      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const report = () => {
    setReported(true);
    markActivity();
  };

  // Reset clears the alert, stops the repeating pulse interval (derived from
  // `reported`) and zeroes the heatmap — the button's label promised this but
  // it used to only play a click sound.
  const reset = () => {
    setReported(false);
    setAlert(false);
    setSectors(makeSectors());
    getFxEngine().play("switch");
  };

  return (
    <div className="relative flex h-full flex-col rounded-2xl border border-border bg-card/30">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-[var(--neon-2)]/10 text-[var(--neon-2)]">
          <ScanSearch className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">Demogorgon Radar</p>
          <p className="truncate text-[11px] text-muted-foreground">
            Activity heatmap
          </p>
        </div>
        <button
          type="button"
          onClick={reset}
          className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-mono text-muted-foreground hover:text-primary"
        >
          <RotateCcw className="size-3" />
          Reset
        </button>
      </div>

      <div className="flex flex-1 flex-col justify-center p-3">
        <canvas
          ref={radarRef}
          className="mx-auto h-auto w-full max-w-md rounded-xl border border-border"
          width={320}
          height={320}
          aria-label="Demogorgon radar activity heatmap"
        />
        {alert && (
          <div className="pointer-events-none absolute inset-x-0 top-2 flex justify-center">
            <div className="neon-red-flicker pointer-events-auto flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-1.5 text-xs font-mono text-red-300">
              <AlertTriangle className="size-3" />
              Demogorgon Activity Detected in Sector 7
            </div>
          </div>
        )}
        <button
          type="button"
          onClick={report}
          disabled={alert}
          className="mt-2 w-full rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-300 transition-colors hover:bg-red-500/20 disabled:opacity-50"
        >
          <Activity className="size-3.5" />
          {alert ? "Active" : "Report security failure"}
        </button>
        <p className="mt-1 text-[11px] text-muted-foreground">
          {alert
            ? "Pulse — check the grid before it spreads."
            : "Tasked on every account. Nothing detected."}
        </p>
      </div>
    </div>
  );
}
