import { useEffect, useRef } from "react";

/**
 * Floating Upside-Down spores.
 *
 * A full-viewport canvas of pale spores drifting slowly across the screen. The
 * field lives entirely on its own compositor layer (`pointer-events: none`), so
 * it can never intercept a tap or a scroll — but it listens on the window for
 * pointer movement and every spore within the influence radius is pushed away,
 * so touching or mousing through the mode visibly disturbs the air.
 *
 * Subtlety beats spectacle: a few dozen soft glowing motes of varying depth,
 * wrapped at the viewport edges, with `prefers-reduced-motion` users getting a
 * single calm static frame instead of animation.
 */
export function SporeField({
  /** Spore density proxy; modest by default so phones stay at 60fps. */
  maxSpores = 56,
}: {
  maxSpores?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let width = 0;
    let height = 0;
    let frame = 0;
    let disposed = false;

    interface Spore {
      x: number;
      y: number;
      vx: number;
      vy: number;
      radius: number;
      depth: number; // 0 near → 1 far
      crimson: boolean;
      phase: number;
    }

    let spores: Spore[] = [];
    const pointer = { x: -9999, y: -9999 };

    const seed = () => {
      const count = Math.round(
        Math.min(maxSpores, (window.innerWidth * window.innerHeight) / 26000) || 24,
      );
      spores = Array.from({ length: count }, () => {
        const depth = Math.random();
        return {
          x: Math.random() * width,
          y: Math.random() * height,
          vx: 0,
          vy: 0,
          radius: 0.8 + (1 - depth) * 2.2,
          depth,
          crimson: Math.random() < 0.14,
          phase: Math.random() * Math.PI * 2,
        };
      });
    };

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (spores.length === 0) seed();
    };

    // Every spore drifts slowly upward-left with its own lazy wobble and a
    // depth-scaled speed, so the field reads as three-dimensional haze.
    const drawFrame = () => {
      ctx.clearRect(0, 0, width, height);
      for (const s of spores) {
        const speed = 0.22 + (1 - s.depth) * 0.34;
        const baseVx = -speed * 0.35 + Math.sin(s.phase) * 0.03;
        const baseVy = -speed * 0.6 + Math.cos(s.phase * 1.7) * 0.02;

        // Idle forces dominate; impulses (repulsion) decay over ~1s.
        s.vx += (baseVx - s.vx) * 0.03;
        s.vy += (baseVy - s.vy) * 0.03;

        // Touch / pointer repulsion: push nearby spores straight out of the
        // cursor's way, harder the closer they are.
        const dx = s.x - pointer.x;
        const dy = s.y - pointer.y;
        const dist = Math.hypot(dx, dy);
        const influence = 140;
        if (dist < influence && dist > 0.001) {
          const force = (1 - dist / influence) * 1.6 * (1.25 - s.depth);
          s.vx += (dx / dist) * force;
          s.vy += (dy / dist) * force;
        }

        s.x += s.vx;
        s.y += s.vy;

        // Wrap gently at the edges so the haze never thins out.
        if (s.x < -8) s.x = width + 8;
        if (s.x > width + 8) s.x = -8;
        if (s.y < -8) s.y = height + 8;
        if (s.y > height + 8) s.y = -8;

        const twinkle = 0.55 + 0.45 * Math.sin(s.phase + s.x * 0.01 + s.y * 0.013);
        const baseAlpha = (0.16 + (1 - s.depth) * 0.3) * twinkle;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
        ctx.fillStyle = s.crimson
          ? `rgba(255, 88, 110, ${baseAlpha.toFixed(3)})`
          : `rgba(196, 226, 208, ${baseAlpha.toFixed(3)})`;
        ctx.shadowColor = s.crimson
          ? "rgba(255, 60, 90, 0.55)"
          : "rgba(150, 235, 190, 0.4)";
        ctx.shadowBlur = (1 - s.depth) * 7 + 2;
        ctx.fill();
        ctx.shadowBlur = 0;
      }
    };

    const loop = () => {
      if (disposed) return;
      drawFrame();
      frame = window.requestAnimationFrame(loop);
    };

    const onPointerMove = (event: PointerEvent) => {
      pointer.x = event.clientX;
      pointer.y = event.clientY;
    };
    const onPointerLeave = () => {
      pointer.x = -9999;
      pointer.y = -9999;
    };

    resize();
    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerdown", onPointerMove, { passive: true });
    window.addEventListener("pointerleave", onPointerLeave);

    if (reducedMotion) {
      drawFrame();
    } else {
      frame = window.requestAnimationFrame(loop);
    }

    return () => {
      disposed = true;
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onPointerMove);
      window.removeEventListener("pointerleave", onPointerLeave);
    };
  }, [maxSpores]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className="pointer-events-none fixed inset-0 z-[61]"
    />
  );
}
