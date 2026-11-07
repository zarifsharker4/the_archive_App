import { motion } from "framer-motion";
import { RotateCcw, Trophy } from "lucide-react";
import { useEffect, useRef, useState } from "react";

/**
 * Vecna's Vines — the Upside Down bridge game.
 *
 * A calm, casual take on the one-touch "stick hero" loop, themed after Vecna:
 *
 *   • Vecna stands at the right edge of a dark platform, facing a gap.
 *   • Hold anywhere (pointer, touch, Space or Enter) and a biological
 *     black-and-red vine grows straight up out of the platform's edge.
 *   • Release and the vine swings down to the right, bridging the gap.
 *   • Vine tip lands anywhere on the next platform → Vecna walks over, the
 *     score goes up and the camera scrolls to the new platform.
 *   • Too short or too long → the vine drops into the abyss, Vecna falls
 *     straight down, and a clean game-over card offers a retry.
 *
 * Gaps and platform widths are randomised each round but stay in a narrow,
 * forgiving band relative to the canvas so the game stays relaxing rather than
 * punishing. Best score is kept on the device.
 */

const BEST_KEY = "archive.vecna-vines.best";

interface Platform {
  x: number;
  w: number;
}

type Phase = "idle" | "growing" | "falling" | "walking" | "panning" | "dead";

const easeInOut = (t: number) =>
  t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

/**
 * The tier shown in the HUD. It names what the player is feeling, not an
 * internal number: the first fifteen landings stay "calm", then the curve
 * steps up through three readable bands.
 */
function difficulty(score: number): { label: string; tone: string } {
  if (score < 8) return { label: "calm", tone: "text-rose-200/60" };
  if (score < 16) return { label: "steady", tone: "text-rose-200/70" };
  if (score < 28) return { label: "tense", tone: "text-amber-300/80" };
  return { label: "nightmare", tone: "text-rose-400" };
}

export function VecnaVines() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [restartKey, setRestartKey] = useState(0);
  const [score, setScore] = useState(0);
  // Read the stored best score during the initial render instead of setting
  // state from an effect (which would cascade an extra render pass).
  const [best, setBest] = useState(() => {
    try {
      const stored = Number(window.localStorage.getItem(BEST_KEY) ?? "0");
      return Number.isFinite(stored) && stored > 0 ? Math.floor(stored) : 0;
    } catch {
      return 0;
    }
  });
  const [finalScore, setFinalScore] = useState(0);
  const [over, setOver] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let width = 0;
    let height = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(240, rect.width);
      height = Math.max(260, rect.height);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const ground = () => height * 0.68;
    const unit = () => Math.min(width, height * 1.8);
    const pivotScreen = () => Math.min(width * 0.32, 300);

    let current: Platform = { x: 0, w: 0 };
    let next: Platform = { x: 0, w: 0 };
    let gap = 0;
    let maxLen = 0;
    let growRate = 240;
    let cameraX = 0;
    let vineLen = 0;
    let angle = 0;
    let phase: Phase = "idle";
    let fallT = 0;
    let walkT = 0;
    let walkDur = 0.5;
    let walkFrom = 0;
    let walkTo = 0;
    let panT = 0;
    let panDur = 0.42;
    let panFrom = 0;
    let panTo = 0;
    let deadY = 0;
    let deadVy = 0;
    let time = 0;
    let scoreLocal = 0;
    let finished = false;

    const spores = Array.from({ length: 38 }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: 0.8 + Math.random() * 2.2,
      phase: Math.random() * Math.PI * 2,
      speed: 0.006 + Math.random() * 0.018,
    }));

    /**
     * Difficulty curve.
     *
     * Casual is a promise, not a suggestion: every round before the 15th
     * landing uses the same narrow, forgiving bands — a 10–20% unit gap and an
     * 8–16% unit platform. From 15 onward the game starts tightening, but only
     * gradually and with a hard floor, so a long run is a reward rather than an
     * instant wall. `progress` eases 0 → 1 across the next forty landings.
     */
    const spawnNext = () => {
      const u = unit();
      const progress = Math.max(0, Math.min(1, (scoreLocal - 15) / 40));
      const gapMin = 0.1 + progress * 0.05;
      const gapMax = 0.2 + progress * 0.11;
      const widthMin = 0.08 - progress * 0.03;
      const widthMax = 0.16 - progress * 0.06;

      gap = u * (gapMin + Math.random() * Math.max(0.02, gapMax - gapMin));
      const nextW = Math.max(
        46 - progress * 12,
        u * (widthMin + Math.random() * Math.max(0.02, widthMax - widthMin)),
      );
      next = { x: current.x + current.w + gap, w: nextW };
      maxLen = Math.min(gap + next.w + u * 0.12, ground() - 8);
      // Slightly brisker growth and camera after the casual tier: the challenge
      // comes from timing, not from hiding the target off-screen.
      growRate = Math.max(
        150,
        Math.min(310, ground() * (0.9 + progress * 0.12)),
      );
      panDur = 0.42 - progress * 0.14;
    };

    const layout = () => {
      const u = unit();
      current = {
        x: Math.max(16, width * 0.05),
        w: Math.max(92, Math.min(u * 0.3, 260)),
      };
      cameraX = current.x + current.w - pivotScreen();
      spawnNext();
      vineLen = 0;
      angle = 0;
      phase = "idle";
      fallT = 0;
      walkT = 0;
      panT = 0;
      deadY = 0;
      deadVy = 0;
      scoreLocal = 0;
      finished = false;
    };

    layout();

    const begin = () => {
      if (phase !== "idle" || finished) return;
      vineLen = 0;
      angle = 0;
      phase = "growing";
    };

    const release = () => {
      if (phase !== "growing") return;
      phase = "falling";
      fallT = 0;
    };

    const resolveLanding = () => {
      const pivot = current.x + current.w;
      const tip = pivot + vineLen;
      // A tip anywhere on the platform's top surface bridges the gap. The two
      // extra pixels keep a visually-perfect landing from being punished.
      const landed = tip >= next.x - 2 && tip <= next.x + next.w + 2;
      if (landed) {
        walkFrom = pivot - 14;
        walkTo = next.x + Math.min(26, Math.max(10, next.w * 0.4));
        walkDur = Math.max(
          0.32,
          Math.min(0.85, Math.abs(walkTo - walkFrom) / 300),
        );
        walkT = 0;
        phase = "walking";
        scoreLocal += 1;
        setScore(scoreLocal);
      } else {
        phase = "dead";
        deadY = 0;
        deadVy = 140;
      }
    };

    const update = (dt: number) => {
      if (phase === "growing") {
        vineLen = Math.min(maxLen, vineLen + growRate * dt);
        if (vineLen >= maxLen) release();
      } else if (phase === "falling") {
        fallT = Math.min(1, fallT + dt / 0.3);
        angle = (Math.PI / 2) * (1 - Math.pow(1 - fallT, 2));
        if (fallT >= 1) resolveLanding();
      } else if (phase === "walking") {
        walkT = Math.min(1, walkT + dt / walkDur);
        if (walkT >= 1) {
          phase = "panning";
          panT = 0;
          panFrom = cameraX;
          panTo = next.x + next.w - pivotScreen();
        }
      } else if (phase === "panning") {
        panT = Math.min(1, panT + dt / panDur);
        cameraX = panFrom + (panTo - panFrom) * easeInOut(panT);
        if (panT >= 1) {
          current = next;
          spawnNext();
          vineLen = 0;
          angle = 0;
          phase = "idle";
        }
      } else if (phase === "dead") {
        deadVy += 1500 * dt;
        deadY += deadVy * dt;
        if (!finished && deadY > height * 0.4) {
          finished = true;
          setFinalScore(scoreLocal);
          try {
            const stored = Number(window.localStorage.getItem(BEST_KEY) ?? "0");
            const prior = Number.isFinite(stored) ? Math.floor(stored) : 0;
            if (scoreLocal > prior) {
              window.localStorage.setItem(BEST_KEY, String(scoreLocal));
            }
            setBest(Math.max(prior, scoreLocal));
          } catch {
            setBest((prior) => Math.max(prior, scoreLocal));
          }
          setOver(true);
        }
      }
    };

    const vecnaX = () => {
      if (phase === "walking") {
        return walkFrom + (walkTo - walkFrom) * easeInOut(walkT);
      }
      // While the camera pans, Vecna is already standing on the new platform.
      if (phase === "panning") return walkTo;
      return current.x + current.w - 14;
    };

    const drawPlatform = (platform: Platform, isNext: boolean) => {
      const sx = platform.x - cameraX;
      const gy = ground();
      const grad = ctx.createLinearGradient(0, gy, 0, height);
      grad.addColorStop(0, "#1c0710");
      grad.addColorStop(0.55, "#0d030a");
      grad.addColorStop(1, "#030105");
      ctx.fillStyle = grad;
      ctx.fillRect(sx, gy, platform.w, height - gy);

      ctx.save();
      ctx.shadowColor = "rgba(255,45,85,0.75)";
      ctx.shadowBlur = isNext ? 22 : 14;
      ctx.strokeStyle = isNext
        ? `rgba(255,80,110,${0.7 + 0.3 * Math.sin(time * 3)})`
        : "rgba(214,44,78,0.9)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(sx, gy);
      ctx.lineTo(sx + platform.w, gy);
      ctx.stroke();
      ctx.restore();

      // Dripping biological tendrils under the slab.
      ctx.strokeStyle = "rgba(190,20,55,0.42)";
      ctx.lineWidth = 1.4;
      for (let i = 1; i <= 4; i += 1) {
        const tx = sx + (platform.w * i) / 5;
        const sway = Math.sin(time * 1.4 + i * 1.7) * 4;
        const len = 16 + Math.abs(Math.sin(time * 0.9 + i)) * 26;
        ctx.beginPath();
        ctx.moveTo(tx, gy);
        ctx.bezierCurveTo(
          tx + sway,
          gy + len * 0.4,
          tx - sway,
          gy + len * 0.75,
          tx + sway * 0.5,
          gy + len,
        );
        ctx.stroke();
      }

      // Faint nodules on the top edge.
      for (let i = 0; i < 3; i += 1) {
        const nx = sx + platform.w * (0.2 + i * 0.3);
        const pulse = 0.5 + 0.5 * Math.sin(time * 2 + i);
        ctx.fillStyle = `rgba(255,60,95,${0.25 + 0.35 * pulse})`;
        ctx.beginPath();
        ctx.arc(nx, gy, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const drawVine = () => {
      if (vineLen < 0.8) return;
      const pivotX = current.x + current.w - cameraX;
      const gy = ground();
      const segments = Math.max(6, Math.min(40, Math.floor(vineLen / 9)));
      const points: { x: number; y: number }[] = [];
      for (let i = 0; i <= segments; i += 1) {
        const t = i / segments;
        const along = vineLen * t;
        const wobble =
          Math.sin(time * 3.2 + t * 7) * (1 + 2 * t) * (1 - fallT * 0.3);
        points.push({
          x:
            pivotX +
            Math.sin(angle) * along +
            Math.cos(angle) * wobble * 0.35,
          y:
            gy -
            Math.cos(angle) * along +
            Math.sin(angle) * wobble * 0.35,
        });
      }

      const passes = [
        { width: 11, color: "rgba(52,2,16,0.95)", blur: 20 },
        { width: 6, color: "#b3122f", blur: 14 },
        { width: 2.2, color: "#ff6478", blur: 8 },
      ];
      for (const pass of passes) {
        ctx.save();
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.shadowColor = "rgba(255,30,70,0.75)";
        ctx.shadowBlur = pass.blur;
        ctx.strokeStyle = pass.color;
        ctx.lineWidth = pass.width;
        ctx.beginPath();
        points.forEach((point, i) => {
          if (i === 0) ctx.moveTo(point.x, point.y);
          else ctx.lineTo(point.x, point.y);
        });
        ctx.stroke();
        ctx.restore();
      }

      // Thorns along the length.
      ctx.strokeStyle = "rgba(20,1,6,0.9)";
      ctx.lineWidth = 1.6;
      const normal = { x: Math.cos(angle), y: Math.sin(angle) };
      for (let i = 2; i < points.length; i += 4) {
        const point = points[i];
        const dir = i % 8 === 2 ? 1 : -1;
        const len = 4 + (i % 3);
        ctx.beginPath();
        ctx.moveTo(point.x, point.y);
        ctx.lineTo(point.x + normal.x * len * dir, point.y + normal.y * len * dir);
        ctx.stroke();
      }

      // Pulsating bulb while growing.
      if (phase === "growing") {
        const tip = points[points.length - 1];
        const pulse = 0.6 + 0.4 * Math.sin(time * 8);
        ctx.save();
        ctx.shadowColor = "rgba(255,40,80,0.9)";
        ctx.shadowBlur = 18 * pulse;
        ctx.fillStyle = `rgba(255,70,100,${0.7 * pulse})`;
        ctx.beginPath();
        ctx.arc(tip.x, tip.y, 4 + 2 * pulse, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    };

    const drawVecna = (
      x: number,
      yOffset: number,
      walking: boolean,
      rotation: number,
    ) => {
      const scale = Math.max(0.72, Math.min(1.18, height / 420));
      const feet = ground() + yOffset;
      ctx.save();
      ctx.translate(x - cameraX, feet);
      ctx.rotate(rotation);
      ctx.scale(scale, scale);

      const aura = ctx.createRadialGradient(0, -46, 3, 0, -46, 76);
      aura.addColorStop(0, "rgba(255,20,60,0.2)");
      aura.addColorStop(1, "rgba(255,20,60,0)");
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(0, -46, 76, 0, Math.PI * 2);
      ctx.fill();

      const bob = walking ? Math.sin(time * 16) * 2.2 : Math.sin(time * 2) * 0.8;
      ctx.translate(0, bob);

      const flesh = "#0a0205";
      const rim = "rgba(255,70,95,0.55)";
      ctx.fillStyle = flesh;
      ctx.strokeStyle = rim;
      ctx.lineWidth = 2;

      // Legs.
      ctx.beginPath();
      ctx.moveTo(-5, 0);
      ctx.lineTo(-8, -26);
      ctx.lineTo(-4, -47);
      ctx.moveTo(6, 0);
      ctx.lineTo(9, -26);
      ctx.lineTo(5, -47);
      ctx.stroke();

      // Torso.
      ctx.beginPath();
      ctx.moveTo(-5, -46);
      ctx.lineTo(-9, -79);
      ctx.lineTo(0, -93);
      ctx.lineTo(9, -79);
      ctx.lineTo(5, -46);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Head.
      ctx.beginPath();
      ctx.ellipse(0, -103, 9, 11, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Glowing eyes.
      ctx.save();
      ctx.shadowColor = "#ff2b4a";
      ctx.shadowBlur = 12;
      ctx.fillStyle = "#ff3355";
      ctx.beginPath();
      ctx.arc(-3.4, -105, 1.7, 0, Math.PI * 2);
      ctx.arc(3.4, -105, 1.7, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Clawed arms.
      ctx.strokeStyle = rim;
      ctx.beginPath();
      ctx.moveTo(-8, -78);
      ctx.lineTo(-19, -62);
      ctx.lineTo(-16, -47);
      ctx.moveTo(8, -78);
      ctx.lineTo(20, -64);
      ctx.lineTo(18, -50);
      ctx.stroke();
      for (const [hx, hy, dir] of [
        [-16, -47, -1],
        [18, -50, 1],
      ] as const) {
        for (let i = -1; i <= 1; i += 1) {
          ctx.beginPath();
          ctx.moveTo(hx, hy);
          ctx.lineTo(hx + dir * 5 + i * 2, hy + 6 + Math.abs(i));
          ctx.stroke();
        }
      }

      // Tendrils trailing from the back.
      ctx.strokeStyle = "rgba(203,28,64,0.65)";
      ctx.lineWidth = 1.6;
      for (let i = 0; i < 3; i += 1) {
        const sway = Math.sin(time * 2.4 + i) * 4;
        ctx.beginPath();
        ctx.moveTo(-2 - i * 2, -88 + i * 5);
        ctx.bezierCurveTo(
          -14 - i * 3 + sway,
          -94 + i * 6,
          -20 - i * 2 - sway,
          -70 + i * 7,
          -13 - i * 4,
          -52 + i * 8,
        );
        ctx.stroke();
      }

      ctx.restore();
    };

    const draw = () => {
      const gy = ground();
      const sky = ctx.createLinearGradient(0, 0, 0, height);
      sky.addColorStop(0, "#080103");
      sky.addColorStop(0.5, "#1a0309");
      sky.addColorStop(1, "#2b040d");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, width, height);

      const glow = ctx.createRadialGradient(
        width * 0.45,
        gy,
        12,
        width * 0.45,
        gy,
        width * 0.75,
      );
      glow.addColorStop(0, "rgba(190,10,40,0.24)");
      glow.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, width, height);

      // Drifting spores.
      for (const spore of spores) {
        const sx = (((spore.x + time * spore.speed) % 1) + 1) % 1;
        const sy = ((((spore.y - time * spore.speed * 0.8) % 1) + 1) % 1) * gy;
        ctx.globalAlpha =
          0.2 + 0.4 * Math.abs(Math.sin(time * 0.9 + spore.phase));
        ctx.fillStyle = "#ff5170";
        ctx.beginPath();
        ctx.arc(sx * width, sy, spore.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Abyss mist.
      const mist = ctx.createLinearGradient(0, gy - 26, 0, gy + 30);
      mist.addColorStop(0, "rgba(120,5,28,0)");
      mist.addColorStop(0.6, "rgba(120,5,28,0.22)");
      mist.addColorStop(1, "rgba(120,5,28,0)");
      ctx.fillStyle = mist;
      ctx.fillRect(0, gy - 26, width, 56);

      drawPlatform(next, true);
      drawPlatform(current, false);
      drawVine();

      const yOffset = phase === "dead" ? deadY : 0;
      const rotation = phase === "dead" ? Math.min(0.5, deadY / 700) : 0;
      drawVecna(
        vecnaX(),
        yOffset,
        phase === "walking",
        rotation,
      );

      // Vignette keeps the edges dark and the action centered.
      const vignette = ctx.createRadialGradient(
        width / 2,
        height * 0.5,
        height * 0.25,
        width / 2,
        height * 0.5,
        Math.max(width, height) * 0.72,
      );
      vignette.addColorStop(0, "rgba(0,0,0,0)");
      vignette.addColorStop(1, "rgba(0,0,0,0.55)");
      ctx.fillStyle = vignette;
      ctx.fillRect(0, 0, width, height);
    };

    let raf = 0;
    let last = performance.now();
    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      time += dt;
      update(dt);
      draw();
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    const onPointerDown = (event: PointerEvent) => {
      event.preventDefault();
      canvas.focus({ preventScroll: true });
      begin();
    };
    const onPointerUp = () => release();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== "Space" && event.code !== "Enter") return;
      if (event.repeat) return;
      event.preventDefault();
      begin();
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code !== "Space" && event.code !== "Enter") return;
      release();
    };
    const onResize = () => {
      resize();
      cameraX = current.x + current.w - pivotScreen();
    };
    const onBlur = () => release();

    canvas.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("resize", onResize);
    window.addEventListener("blur", onBlur);

    return () => {
      cancelAnimationFrame(raf);
      canvas.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("blur", onBlur);
    };
  }, [restartKey]);

  const retry = () => {
    setOver(false);
    setScore(0);
    setFinalScore(0);
    setRestartKey((key) => key + 1);
  };

  return (
    <div className="relative w-full">
      <canvas
        key={restartKey}
        ref={canvasRef}
        tabIndex={0}
        aria-label="Vecna's Vines: hold to grow a vine, release to bridge the gap and walk to the next platform"
        className="block h-[46dvh] min-h-[320px] w-full cursor-pointer touch-none select-none rounded-2xl border border-rose-950/80 bg-black/60 outline-none focus-visible:border-rose-500/60"
      />

      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-3">
        <span className="flex items-center gap-2">
          <span className="rounded-lg border border-rose-500/30 bg-black/50 px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.28em] text-rose-200/70">
            vecna vines
          </span>
          <span
            className={
              "rounded-lg border border-rose-500/25 bg-black/50 px-2 py-1 font-mono text-[9px] uppercase tracking-[0.16em] " +
              difficulty(score).tone
            }
            aria-label={`Difficulty ${difficulty(score).label}`}
          >
            {difficulty(score).label}
          </span>
        </span>
        <span className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-black/50 px-2.5 py-1 font-mono text-[11px] text-rose-100">
          score {score}
          <span className="text-rose-300/60">·</span>
          <Trophy className="size-3 text-amber-300/80" aria-hidden />
          {best}
        </span>
      </div>

      {!over && score === 0 && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 p-3 text-center">
          <p className="inline-block rounded-lg border border-rose-500/25 bg-black/55 px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.2em] text-rose-200/70">
            hold to grow · release to bridge
          </p>
        </div>
      )}

      {over && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.25 }}
          className="absolute inset-0 z-10 grid place-items-center rounded-2xl bg-black/75 p-4 backdrop-blur-sm"
        >
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.3 }}
            className="w-full max-w-xs rounded-2xl border border-rose-500/40 bg-[#0b0205]/95 p-5 text-center"
          >
            <p className="font-mono text-[10px] uppercase tracking-[0.32em] text-rose-400">
              the abyss took him
            </p>
            <h3 className="mt-1.5 text-2xl font-black tracking-tight text-rose-50">
              Game Over
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-rose-200/60">
              The vine didn't land on the platform, so Vecna fell into the gap.
            </p>
            <div className="mt-4 flex items-center justify-center gap-5 font-mono text-sm text-rose-100">
              <span>
                score <strong className="text-rose-50">{finalScore}</strong>
              </span>
              <span className="text-rose-300/60">
                best <strong className="text-amber-200">{best}</strong>
              </span>
            </div>
            <button
              type="button"
              onClick={retry}
              className="mt-4 inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-rose-500/60 bg-rose-500/15 px-4 py-2.5 text-sm font-semibold text-rose-50 transition-colors hover:bg-rose-500/25"
            >
              <RotateCcw className="size-4" aria-hidden />
              Grow again
            </button>
          </motion.div>
        </motion.div>
      )}

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-muted-foreground">
        <span>hold anywhere or Space · release to drop the vine</span>
        <span>land on the platform · calm until 15, then it tightens</span>
      </div>
    </div>
  );
}
