import { motion, useMotionValue } from "framer-motion";
import { useEffect, useRef, useState } from "react";
import { getFxEngine } from "@/lib/audio-fx";
import {
  readSwitchPosition,
  setUpsideDown,
  writeSwitchPosition,
} from "@/lib/realm";

/**
 * The floating Upside Down toggle switch.
 *
 * This switch renders **only** while the Upside Down UI is active — it does not
 * exist anywhere in the default UI. It docks top-center and is fully draggable:
 * the user can tap and slide it anywhere on the screen (framer-motion drag with
 * viewport bounds), the parked position persists for the session, and a plain
 * tap — never a completed drag — toggles the mode OFF, instantly reverting the
 * interface to the default "Right Side Up" UI and removing the switch itself.
 */
export function UpsideDownSwitch() {
  // Read the parked position once (lazy state, not a ref: refs must never be
  // read during render) and clamp it before the first paint so a position
  // saved by a differently-sized window can never render off-screen.
  const [initialPosition] = useState(readSwitchPosition);
  const x = useMotionValue(initialPosition?.x ?? 0);
  const y = useMotionValue(initialPosition?.y ?? 0);
  const constraintsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const clamped = clampToViewport(x.get(), y.get());
    x.set(clamped.x);
    y.set(clamped.y);
  }, [x, y]);

  return (
    <>
      {/* The drag bounds: a full-viewport plane the switch can never leave. */}
      <div
        ref={constraintsRef}
        aria-hidden
        className="pointer-events-none fixed inset-0 z-[79]"
      />
      <motion.div
        role="switch"
        aria-checked="true"
        aria-label="Upside Down mode — tap to leave, or drag to move"
        tabIndex={0}
        drag
        dragConstraints={constraintsRef}
        dragMomentum={false}
        dragElastic={0.08}
        initial={{ opacity: 0, scale: 0.85 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.85 }}
        transition={{ duration: 0.35, ease: "easeOut" }}
        style={{ x, y }}
        whileDrag={{ scale: 1.08 }}
        className="realm-switch fixed left-1/2 top-3 z-[80] -ml-14 flex w-28 cursor-grab touch-none select-none items-center justify-center rounded-full px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-rose-100 active:cursor-grabbing"
        onDragEnd={() => writeSwitchPosition({ x: x.get(), y: y.get() })}
        onTap={() => {
          setUpsideDown(false);
          getFxEngine().play("switch");
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            setUpsideDown(false);
            getFxEngine().play("switch");
          }
        }}
      >
        <span className="pointer-events-none flex items-center gap-2">
          <motion.span
            aria-hidden
            className="realm-switch-knob inline-block size-4 rounded-full"
            animate={{ rotate: 360 }}
            transition={{ duration: 24, ease: "linear", repeat: Infinity }}
          />
          Upside Down · drag
        </span>
      </motion.div>
    </>
  );
}

/** Keep a dragged position on screen across window sizes. */
function clampToViewport(x: number, y: number): { x: number; y: number } {
  const maxX = window.innerWidth / 2 - 80;
  const maxY = window.innerHeight - 80;
  return {
    x: Math.max(-maxX, Math.min(maxX, x)),
    y: Math.max(-4, Math.min(maxY, y)),
  };
}
