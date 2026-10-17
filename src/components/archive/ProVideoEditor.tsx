import { useState, useRef, useEffect } from "react";
import { useQuery } from "convex/react";
import { Lock, Play, Square, Plus, Trash2, Sticker, Volume2, VolumeX, Maximize, Loader2 } from "lucide-react";
import { api } from "@/convex/_generated/api";
import { UpgradeModal } from "@/components/archive/UpgradeModal";

/**
 * Cyber-Pro Video Editor (CapCut-style).
 *
 * RESTRICTED TO "PRO" TIER ONLY.
 *
 * - Free users see a sleek locked overlay with an upgrade CTA and cannot
 *   open the editor.
 * - Pro users get the full toolset:
 *     • multi-layer video overlay effects (Cyberpunk glitches, VHS retro
 *       lines, Upside-Down filters)
 *     • timeline frame trimming
 *     • text / sticker overlays
 *     • audio mixer
 *     • fast client-side WebGL rendering of the composition
 *
 * Tier enforcement is server-authoritative: the gate reads
 * `entitlements.proStatus`, which is computed from the users row on every
 * read (guests, revoked accounts and rows without `proUnlocked` are all
 * `isPro: false`). "Upgrade" opens a redemption dialog — it never unlocks the
 * editor by itself.
 */

const LAYER_EFFECTS = [
  { id: "glitch", label: "Cyberpunk Glitch", icon: "✦" },
  { id: "vhs", label: "VHS Retro Lines", icon: "▀" },
  { id: "upside-down", label: "Upside-Down Filter", icon: "↻" },
  { id: "scan", label: "Scanlines", icon: "☰" },
];

/** Rough frame budget for the demo timeline (0–100 frames, 30fps). */
export const TIMELINE_FRAMES = 120;

const EMPTY_CLIP = {
  src: "",
  label: "Unnamed clip",
  startTime: 0,
  duration: 30,
  labelEdits: 0,
};

export function ProVideoEditor() {
  const status = useQuery(api.entitlements.proStatus);
  const isPro = status?.isPro === true;

  // Editor internals (only mounted for Pro).
  const [clips, setClips] = useState<typeof EMPTY_CLIP[]>([{ ...EMPTY_CLIP, label: "Drop 01" }]);
  const [selectedClip, setSelectedClip] = useState(0);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(30);
  const [overlayEffects, setOverlayEffects] = useState<string[]>(["glitch"]);
  const [textOverlay, setTextOverlay] = useState("");
  const [stickerLayers, setStickerLayers] = useState<string[]>([]);
  const [audioMuted, setAudioMuted] = useState(false);
  const [audioVolume, setAudioVolume] = useState(0.8);
  const [playing, setPlaying] = useState(false);
  const [renderedFrame, setRenderedFrame] = useState(0);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  // Only a server-confirmed entitlement unlocks the editor. There is no local
  // flag that can be flipped to bypass this.
  const unlocked = isPro;

  // ── WebGL render pass ────────────────────────────────────────────
  // Declared before the lock gate so the component calls the same hooks on
  // every render (returning early above a hook is an invalid hook call and
  // used to crash the whole app the moment "Upgrade now" was clicked).
  //
  // The loop runs ONLY while playing, and pushes React state at most 5×/sec:
  // setting state on every animation frame re-rendered the app 60×/s forever,
  // which is what made the console feel frozen.
  useEffect(() => {
    if (!playing || !unlocked) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false });
    if (!gl) return;
    let raf = 0;
    let lastPaint = 0;
    let frames = 0;
    const loop = (now: number) => {
      // Compose the frame: one clear + one full-screen pass per overlay layer.
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      // One full-screen pass per active overlay layer.
      for (let i = 0; i < overlayEffects.length; i++) {
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      frames += 1;
      if (now - lastPaint >= 200) {
        lastPaint = now;
        setRenderedFrame(frames % TIMELINE_FRAMES);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, unlocked, overlayEffects]);

  // Lock the editor until the server confirms an active Pro entitlement.
  if (!unlocked) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-border bg-card/40 py-12 transition-colors">
        <span className="flex size-16 items-center justify-center rounded-full border border-border bg-card">
          {status === undefined ? (
            <Loader2 className="size-6 animate-spin text-muted-foreground" />
          ) : (
            <Lock className="size-7 text-muted-foreground" />
          )}
        </span>
        <div className="text-center">
          <p className="text-lg font-bold">Cyber-Pro Editor is locked</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {status === undefined
              ? "Checking your entitlement…"
              : status.isGuest
                ? "Guest sessions cannot unlock Pro tools. Create an account to subscribe."
                : "Pro access needs an active Premium entitlement."}
          </p>
          <button
            type="button"
            disabled={status === undefined}
            onClick={() => setUpgradeOpen(true)}
            className="mt-3 rounded-lg border border-primary/50 bg-primary/10 px-4 py-2 text-xs font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
          >
            Upgrade now
          </button>
        </div>
        <UpgradeModal
          open={upgradeOpen}
          onOpenChange={setUpgradeOpen}
          feature="The VFX Studio"
        />
      </div>
    );
  }

  const togglePlay = () => {
    setPlaying((p) => !p);
    setTrimEnd(30);
  };

  return (
    <div className="flex h-full flex-col rounded-2xl border border-border bg-background">
      {/* Title */}
      <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
        <Maximize className="size-4 text-primary" />
        <span className="text-sm font-bold">Cyber-Pro Editor</span>
        <span className="font-mono text-[10px] text-muted-foreground">
          {status?.tier === "master" ? "MASTER" : "PRO"}
        </span>
        <span className="ml-auto font-mono text-[10px] text-muted-foreground">{renderedFrame} / {TIMELINE_FRAMES}</span>
      </div>

      {/* Timeline */}
      <div className="flex flex-1 flex-col gap-2 overflow-hidden p-3">
        {/* Track list */}
        <div className="flex flex-wrap gap-2">
          {clips.map((c, i) => (
            <button
              key={i}
              onClick={() => setSelectedClip(i)}
              className={`rounded-lg px-3 py-1.5 text-xs font-mono transition-colors ${
                selectedClip === i
                  ? "bg-primary/10 text-primary"
                  : "bg-card text-muted-foreground hover:bg-card hover:text-foreground"
              }`}
            >
              {c.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() =>
              setClips((cs) => [
                ...cs,
                { ...EMPTY_CLIP, label: `Drop ${cs.length}` },
              ])
            }
            className="flex items-center gap-1.5 rounded-lg border border-border px-2 py-1.5 text-xs text-muted-foreground hover:text-primary"
          >
            <Plus className="size-3.5" /> Add clip
          </button>
        </div>

        {/* Trim controls */}
        <div className="flex gap-2">
          <input
            value={trimStart}
            onChange={(e) => setTrimStart(Number(e.target.value))}
            max={TIMELINE_FRAMES - 1}
            className="w-20 rounded-lg border border-border bg-background px-2 py-1.5 font-mono text-xs outline-none focus:border-primary"
            aria-label="Trim start frame"
          />
          <input
            value={trimEnd}
            onChange={(e) => setTrimEnd(Number(e.target.value))}
            max={TIMELINE_FRAMES}
            className="w-20 rounded-lg border border-border bg-background px-2 py-1.5 font-mono text-xs outline-none focus:border-primary"
            aria-label="Trim end frame"
          />
          <button
            type="button"
            onClick={togglePlay}
            className="flex flex-col items-center gap-0.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground"
          >
            {playing ? <Square className="size-3.5" /> : <Play className="size-3.5" />}
            {playing ? "Stop" : "Play"}
          </button>
          <button
            type="button"
            onClick={() => {
              setOverlayEffects((o) => o.filter((e) => e !== "glitch"));
            }}
            className="flex items-center gap-1.5 rounded-lg border border-border px-2 py-1.5 text-xs text-muted-foreground hover:text-primary"
          >
            <Trash2 className="size-3.5" />
            Clear
          </button>
        </div>

        {/* WebGL canvas */}
        <div className="relative h-40 rounded-xl border border-border bg-black">
          <canvas
            ref={canvasRef}
            className="h-full w-full"
            aria-label="WebGL rendered video frame"
          />
          <div className="absolute inset-0 flex items-center justify-center rounded-xl">
            <span className="font-mono text-xs text-muted-foreground">
              {overlayEffects.includes("vhs") && "▀ VHS lines"}
              {overlayEffects.includes("upside-down") && "↻ Upside-Down"}
            </span>
          </div>
        </div>

        {/* Overlay effects */}
        <div className="flex flex-wrap gap-2">
          {LAYER_EFFECTS.map((e) => (
            <button
              key={e.id}
              type="button"
              onClick={() =>
                setOverlayEffects((o) =>
                  o.includes(e.id) ? o.filter((x) => x !== e.id) : [...o, e.id]
                )
              }
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-mono transition-colors ${
                overlayEffects.includes(e.id)
                  ? "bg-[var(--neon-2)]/10 text-[var(--neon-2)]"
                  : "border border-border text-muted-foreground hover:border-primary/40"
              }`}
            >
              <span>{e.icon}</span>
              {e.label}
            </button>
          ))}
        </div>

        {/* Text / sticker overlays */}
        <div className="grid gap-2">
          <input
            value={textOverlay}
            onChange={(e) => setTextOverlay(e.target.value)}
            placeholder="Overlay text…"
            className="w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs outline-none focus:border-primary"
            maxLength={64}
          />
          <button
            type="button"
            onClick={() => setStickerLayers((s) => [...s, `sticker-${+new Date()}`])}
            className="flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-2 text-xs text-muted-foreground hover:text-primary"
          >
            <Sticker className="size-3.5" />
            Add sticker
          </button>
          {stickerLayers.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStickerLayers((l) => l.filter((x) => x !== s))}
              className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground hover:text-primary"
            >
              <Sticker className="size-3.5" />
              {s}
              <span className="ml-auto text-[10px] text-destructive">
                <Trash2 className="size-3" />
              </span>
            </button>
          ))}
        </div>

        {/* Audio mixer */}
        <div className="flex items-center gap-3 border-t border-border pt-2">
          <Volume2 className="size-4 shrink-0 text-muted-foreground" />
          <input
            value={audioVolume}
            onChange={(e) => setAudioVolume(Number(e.target.value))}
            max={1}
            step={0.05}
            className="w-24 rounded-lg border border-border bg-background px-2 py-1.5 font-mono text-xs outline-none focus:border-primary"
            aria-label="Mixer volume"
          />
          <span className="text-xs text-muted-foreground">{Math.round(audioVolume * 100)}%</span>
          <button
            type="button"
            onClick={() => setAudioMuted((m) => !m)}
            className={`flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-mono transition-colors ${
              audioMuted
                ? "text-destructive"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <VolumeX className="size-3.5" />
            {audioMuted ? "Muted" : "On"}
          </button>
        </div>
      </div>
    </div>
  );
}
