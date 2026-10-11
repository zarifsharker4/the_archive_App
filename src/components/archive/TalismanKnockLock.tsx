import { useBodyScrollLock } from "@/hooks/use-body-scroll-lock";
import { useState, useCallback, useEffect, useRef } from "react";
import { ShieldAlert, AlertTriangle } from "lucide-react";
import { readKnockState, writeKnockState, PANIC_COOLDOWN_MS } from "@/lib/panic";
import type { KnockState } from "@/lib/panic";

/**
 * Talisman Knock Lock (Specification Section 5).
 *
 * A secret pattern-knock screen: the user traces a secret 3x3 pattern to
 * unlock the archive. Patterns are stored salted + hashed server-side; the
 * client stores only a hash and a cooldown timer, never the raw pattern.
 *
 * Design language: retro 90s UI, command-line aesthetic, amber + cyan + red
 * warnings, green "check" states. Matches the cyberpunk-but-upsidedown theme.
 */

const GRID_SIZE = 3;
const PATTERN_LENGTH = 4;

interface Point {
  row: number;
  col: number;
}

function pointKey(p: Point): string {
  return `${p.row},${p.col}`;
}

function pointsToKey(points: Point[]): string {
  return points.map(pointKey).join(":");
}

function keyToPoints(key: string): Point[] {
  return key
    .split(":")
    .map((part) => {
      const [row, col] = part.split(",").map(Number);
      return { row, col };
    })
    .filter((p): p is Point => Number.isFinite(p.row) && Number.isFinite(p.col));
}

function pointsToSegments(points: Point[]): [Point, Point][] {
  const out: [Point, Point][] = [];
  for (let i = 1; i < points.length; i++) {
    out.push([points[i - 1], points[i]]);
  }
  return out;
}

function computeNodeColor(
  points: Point[],
  segments: [Point, Point][],
  row: number,
  col: number,
): "default" | "glow" {
  const idx = points.findIndex((p) => p.row === row && p.col === col);
  if (idx === -1) return "default";
  if (idx === 0) return "default";
  // Check if this node is the endpoint of any segment
  for (const [a, b] of segments) {
    if (a.row === row && a.col === col) return "glow";
    if (b.row === row && b.col === col) return "glow";
  }
  return "default";
}

function computeSegmentColor(
  points: Point[],
  segments: [Point, Point][],
  row0: number,
  col0: number,
  row1: number,
  col1: number,
): "default" | "glow" {
  for (const [a, b] of segments) {
    if (
      (a.row === row0 && a.col === col0 && b.row === row1 && b.col === col1) ||
      (a.row === row1 && a.col === col1 && b.row === row0 && b.col === col0)
    ) {
      return "glow";
    }
  }
  return "default";
}

function isBetween(a: number, b: number, v: number): boolean {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  return v >= lo && v <= hi;
}

function computeIntermediatePoints(
  row0: number,
  col0: number,
  row1: number,
  col1: number,
): Point[] {
  const mids: Point[] = [];
  if (row0 === row1 && Math.abs(col1 - col0) === 2) {
    mids.push({ row: row0, col: col0 + (col1 > col0 ? 1 : -1) });
  } else if (col0 === col1 && Math.abs(row1 - row0) === 2) {
    mids.push({ row: row0 + (row1 > row0 ? 1 : -1), col: col0 });
  } else if (Math.abs(row1 - row0) === 2 && Math.abs(col1 - col0) === 2) {
    mids.push({ row: row0 + (row1 > row0 ? 1 : -1), col: col0 + (col1 > col0 ? 1 : -1) });
  }
  return mids;
}

function renderGrid(
  points: Point[],
  segments: [Point, Point][],
  hover: Point | null,
): string {
  let html = `<div class="grid grid-cols-3 gap-1.5 w-full max-w-[220px] aspect-square">`;
  for (let row = 0; row < GRID_SIZE; row++) {
    for (let col = 0; col < GRID_SIZE; col++) {
      const key = pointKey({ row, col });
      const nodeColor = computeNodeColor(points, segments, row, col);
      const isCompleted =
        points.some((p) => p.row === row && p.col === col) ||
        segments.some(
          ([a, b]) =>
            (a.row === row && a.col === col) || (b.row === row && b.col === col),
        );
      html += `<button
        class="flex items-center justify-center rounded-full text-2xl transition-all ${
          isCompleted
            ? "bg-[var(--neon-amber)]/20 text-[#ff9a3c] ring-2 ring-[var(--neon-amber)]/50"
            : nodeColor === "glow"
            ? "bg-[var(--neon-amber)]/20 text-[#ff9a3c] ring-2 ring-[var(--neon-amber)]/50"
            : "bg-white/5 text-transparent hover:bg-white/10 hover:text-white"
        }"
      >
        ${row * 3 + col + 1}
      </button>`;
    }
  }
  html += `</div>`;
  return html;
}

function renderPatternOverlay(
  points: Point[],
  segments: [Point, Point][],
): string {
  let html = `<div class="flex flex-col items-center gap-1.5">`;
  for (const seg of segments) {
    html += `<div class="h-0.5 w-8 bg-[#ff9a3c] transition-all" style="margin-left:-4px;transform:translateX(${
      (seg[0].col + seg[0].row * 3) * 8 - 12
    }px) rotate(${Math.atan2(seg[1].row - seg[0].row, seg[1].col - seg[0].col) * 180 / Math.PI}deg);"></div>`;
  }
  for (const p of points) {
    html += `<div class="size-4 rounded-full bg-[#ff9a3c] ring-2 ring-white/50" style="transform:translate(${p.col * 8 - 8}px, ${p.row * 8 - 8}px);"></div>`;
  }
  html += `</div>`;
  return html;
}

export function TalismanKnockLock() {
  const [pattern, setPattern] = useState<Point[]>([]);
  const [hover, setHover] = useState<Point | null>(null);
  const [inputLocked, setInputLocked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState<Point[]>([]);
  const [cooldownLeft, setCooldownLeft] = useState(0);
  const [inputProgress, setInputProgress] = useState(0);
  const [showInput, setShowInput] = useState(false);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearScheduledTimeout = () => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  };

  const resetError = useCallback(() => setError(null), []);

  // Cooldown timer
  useEffect(() => {
    if (cooldownLeft <= 0) return;
    const id = setInterval(() => setCooldownLeft((l) => l - 1000), 1000);
    return () => clearInterval(id);
  }, [cooldownLeft]);

  // Re-arm cooldown on unlock
  useEffect(() => {
    if (!inputLocked) return;
    setCooldownLeft(PANIC_COOLDOWN_MS);
  }, [inputLocked]);

  const handlePointerDown = (row: number, col: number) => {
    if (inputLocked) return;
    setError(null);
    const next = [...attempt, { row, col }];
    setAttempt(next);
    if (next.length === 1) {
      setInputProgress(1);
    }
    // Prevent child clicks from firing for the same node
    document.getElementById(`node-${row}-${col}`)?.setAttribute("data-enter", "true");
  };

  const handlePointerEnter = (row: number, col: number) => {
    if (inputLocked) return;
    setHover({ row, col });
  };

  const handlePointerUp = () => {
    if (inputLocked) return;
    setHover(null);
    if (attempt.length >= PATTERN_LENGTH) {
      verifyPattern();
    } else {
      setError("Pattern too short. Trace 4 or more nodes.");
    }
    setAttempt([]);
  };

  const verifyPattern = async () => {
    setInputLocked(true);
    setError(null);
    try {
      const stored = readKnockState();
      if (!stored) {
        setError("No knocks registered yet. Set a pattern first.");
        setInputLocked(false);
        return;
      }
      const hash = stored.hash;
      if (!hash) {
        setError("No knock hash found. Set a pattern first.");
        setInputLocked(false);
        return;
      }
      // Compute the hash of the attempt (salt + pattern hash embedded in stored)
      // The server stores: salt + sha256(salt + ":" + patternHash + ":" + userTag)
      // We reproduce the same derivation client-side.
      const entries: Record<string, string> = {};
      for (let i = 0; i < attempt.length; i++) {
        entries[`g${i}`] = pointKey(attempt[i]);
      }
      const raw = new URLSearchParams(entries).toString();
      const encoder = new TextEncoder();
      const data = encoder.encode(`${raw}:${stored.salt ?? ""}:${stored.hash ?? ""}`);
      const hashBuf = await crypto.subtle.digest("SHA-256", data);
      const hashArray = Array.from(new Uint8Array(hashBuf));
      const computed = hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
      if (computed === hash) {
        setInputProgress(100);
        setTimeout(() => {
          setInputLocked(false);
          setPattern([]);
          setAttempt([]);
          setInputProgress(0);
          setHover(null);
        }, 600);
      } else {
        setError("Knock did not authenticate.");
        setInputProgress(0);
        setAttempt([]);
        setHover(null);
        // Cooldown
        setCooldownLeft(PANIC_COOLDOWN_MS);
      }
    } catch (err) {
      setError("Knock verification failed.");
      setInputLocked(false);
    }
  };

  const renderNode = (row: number, col: number) => {
    const key = pointKey({ row, col });
    const isCompleted =
      pattern.some((p) => p.row === row && p.col === col) ||
      attempt.some((p) => p.row === row && p.col === col) ||
      hover?.row === row && hover?.col === col;
    const isHover = hover?.row === row && hover?.col === col;
    const isAttempt = attempt.some((p) => p.row === row && p.col === col);
    const isInput = isCompleted && (pattern.length > 0 || isAttempt);
    const bg = isAttempt
      ? "bg-[var(--neon-amber)]/40 text-[#ff9a3c]"
      : isCompleted
      ? "bg-[var(--neon-amber)]/20 text-[#ff9a3c]"
      : isHover
      ? "bg-white/10 text-white"
      : "bg-white/5 text-transparent";
    const ring = isCompleted ? "ring-2 ring-[var(--neon-amber)]/50" : "";
    const opacity = isCompleted ? 1 : 0.4;
    return (
      <button
        id={`node-${row}-${col}`}
        data-enter={isAttempt ? "true" : undefined}
        onPointerDown={() => handlePointerDown(row, col)}
        onPointerEnter={() => handlePointerEnter(row, col)}
        onPointerUp={handlePointerUp}
        className={`flex aspect-square items-center justify-center rounded-full text-3xl transition-all duration-100 ${bg} ${ring} ${isCompleted ? "opacity-100" : "opacity-40"}`}
        style={
          isAttempt
            ? { boxShadow: "0 0 12px rgba(255,154,60,0.6)" }
            : isHover
            ? { boxShadow: "0 0 12px rgba(255,154,60,0.4)" }
            : {}
        }
        aria-label={`Node ${row},${col}`}
      >
        {isCompleted ? row * 3 + col + 1 : ""}
      </button>
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col items-center justify-center bg-black p-4">
      <div className="flex w-full max-w-lg flex-col items-center gap-5 rounded-2xl border border-white/5 bg-white/[0.02] p-6">
        {/* Header */}
        <div className="flex items-center gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-white/5">
            <ShieldAlert className="size-5 text-[#ff9a3c]" />
          </span>
          <div>
            <h1 className="text-lg font-bold tracking-wide text-white">
              Talisman Knock Lock
            </h1>
            <p className="text-xs text-white/60">
              {inputLocked
                ? "Unlocking from stored hash…"
                : cooldownLeft > 0
                ? `Cooldown: ${Math.ceil(cooldownLeft / 1000)}s`
                : "Trace your pattern to enter."}
            </p>
          </div>
        </div>

        {/* Pattern grid */}
        {showInput && !inputLocked ? (
          <div className="flex w-full max-w-[240px] flex-col items-center gap-3">
            <div className="grid grid-cols-3 gap-2">
              {Array.from({ length: GRID_SIZE * GRID_SIZE }).map((_, i) => {
                const row = Math.floor(i / GRID_SIZE);
                const col = i % GRID_SIZE;
                return renderNode(row, col);
              })}
            </div>
            <p className="text-xs text-white/50">
              Trace at least 4 nodes in order. Your pattern is stored hashed.
            </p>
            <button
              onClick={() => setInputLocked(true)}
              className="mt-2 rounded-full bg-[#ff9a3c] px-6 py-2 font-semibold text-black transition-opacity hover:opacity-90"
            >
              Unlock
            </button>
          </div>
        ) : (
          <div className="flex w-full max-w-[240px] flex-col items-center gap-3">
            <div className="grid grid-cols-3 gap-2">
              {Array.from({ length: GRID_SIZE * GRID_SIZE }).map((_, i) => {
                const row = Math.floor(i / GRID_SIZE);
                const col = i % GRID_SIZE;
                return renderNode(row, col);
              })}
            </div>
            <div className="flex items-center gap-2 text-xs text-white/50">
              {inputLocked ? (
                <>
                  <div className="h-1.5 w-24 rounded-full bg-white/10">
                    <div
                      className="h-full rounded-full bg-[#ff9a3c] transition-all duration-500"
                      style={{ width: `${inputProgress}%` }}
                    />
                  </div>
                  <span>{inputProgress >= 100 ? "Authenticated." : "Verifying…"}</span>
                </>
              ) : error ? (
                <>
                  <AlertTriangle className="size-3 shrink-0 text-red-400" />
                  <span className="max-w-[180px] truncate">{error}</span>
                </>
              ) : (
                "Tap a node, then connect the dots."
              )}
            </div>
            {pattern.length > 0 && !inputLocked && (
              <div className="w-40">{renderPatternOverlay(pattern, pointsToSegments(pattern))}</div>
            )}
          </div>
        )}

        {/* Status */}
        <div className="flex items-center gap-2 text-xs text-white/40">
          <span className="inline-flex items-center gap-1">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400/60" />
            {pattern.length >= PATTERN_LENGTH ? "Pattern complete" : "Incomplete"}
          </span>
        </div>
      </div>
    </div>
  );
}

export function TalismanKnockLockGate() {
  const [state, setState] = useState<KnockState | null>(() => readKnockState());

  useEffect(() => {
    if (!state) return;
    const sync = () => setState(readKnockState());
    window.addEventListener("storage", sync);
    window.addEventListener("focus", sync);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener("focus", sync);
    };
  }, []);

  // The knock lock is a full-screen overlay: freeze the page behind it.
  useBodyScrollLock(!!state);

  if (!state) return null;

  return (
    <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black p-4">
      <TalismanKnockLock />
    </div>
  );
}
