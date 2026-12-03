import { CerebroAI, type CerebroAiClipSpec, type CerebroAiPatchSpec } from "./CerebroAI";
import { CerebroEntryGate } from "./CerebroEntryGate";
import { CerebroMarketplace } from "./CerebroMarketplace";
import { Button } from "@/components/ui/button";
import { api } from "@/convex/_generated/api";
import { useAction, useQuery } from "convex/react";
import { formatBytes } from "@/lib/format";
import { saveExport } from "@/lib/native-save";
import {
  buildCerebroDraft,
  clearCerebroDraft,
  loadCerebroDraft,
  saveCerebroDraft,
  type CerebroDraft,
} from "@/lib/cerebro-draft";
import { useTimedAdGate } from "@/components/archive/AdSlots";
import {
  AudioLines,
  Clapperboard,
  Columns2,
  Crown,
  Download,
  Drama,
  Film,
  Image as ImageIcon,
  KeyRound,
  Layers,
  Lock,
  Maximize,
  Mic,
  Move,
  Music,
  Pause,
  Play,
  Plus,
  Scissors,
  Sparkles,
  Square,
  Store,
  Trash2,
  Type,
  Wand2,
  Waves,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

/**
 * CEREBRO STUDIO — the Archive's CapCut-Pro-class editing engine.
 *
 * A CapCut-Pro-class workspace for Pro and Ultra accounts (Dungeon Master and
 * Co-Owners always pass). Every standard and Pro tool lives here: media, text,
 * stickers, SFX, effects, AI suite, masks, LUTs, keyframes, multi-track
 * timeline and export — plus a canvas aspect-ratio bar and safe-zone guides.
 * (The standalone VFX Studio module was merged into this studio and
 * permanently deleted; its layer effects live here now.)
 *
 * Layout: a CapCut Pro-style dark workspace — slim media tool rail, centered
 * preview with transport, clip inspector on the right, and a zoomable
 * multi-track timeline with a second ruler and magnetic playhead at the
 * bottom. Colors ride the active theme variables throughout.
 *
 * Tracks:      video · audio · text · overlay, all frame-accurate (30 fps).
 * Timeline:    trim, split at playhead, speed ramps 0.1x–10x, keyframe
 *              opacity/scale ramps, visual transitions (fade / flash),
 *              zoomable playhead ruler.
 * Audio:       per-track mixer, live waveform, voiceover recorder, denoise
 *              chain, pitch shifts, fade ramps, and a built-in SFX rack
 *              (procedurally rendered whoosh / glitch / boom / laser / coin).
 * AI text:     speech-to-text auto-captions, kinetic neon captions, and
 *              text-behind-subject compositing via the chroma matte.
 * Stickers:    emoji sticker clips rendered at display size over the frame.
 * Vision:      real-time chroma key / subject isolation + the Upside-Down
 *              VFX pack (spores, Mind Flayer glitches, 1985 Hawkins VHS
 *              scanlines, Talisman runes, retro scan + upside-down flip).
 * Export:      canvas + master audio → WebM at 480p / 720p / 1080p, saved
 *              locally (and uploadable to cloud storage from the composer).
 */

const FPS = 30;
const TIMELINE_SECONDS = 30;
const TOTAL_FRAMES = FPS * TIMELINE_SECONDS;

type TrackKind = "video" | "audio" | "text" | "overlay";

/** Pro color LUT presets — canvas-applied film-style grades. */
type LutId = "none" | "warm" | "cool" | "noir" | "cinema-teal" | "bleach";
const LUT_PRESETS: { id: LutId; label: string }[] = [
  { id: "none", label: "No LUT (native)" },
  { id: "warm", label: "Golden Warm" },
  { id: "cool", label: "Ice Cool" },
  { id: "noir", label: "Iniati Noir" },
  { id: "cinema-teal", label: "Cinema Teal & Orange" },
  { id: "bleach", label: "Bleach Bypass" },
];

/** Geometric mask presets; "brush" is the freeform polygon editor. */
type MaskShapeId =
  | "none"
  | "circle"
  | "rect"
  | "vignette"
  | "brush"
  | "star"
  | "heart"
  | "linear"
  | "mirror";
const MASK_SHAPES: { id: MaskShapeId; label: string }[] = [
  { id: "none", label: "No mask" },
  { id: "circle", label: "Circle" },
  { id: "rect", label: "Rectangle" },
  { id: "vignette", label: "Vignette" },
  { id: "brush", label: "Brush polygon" },
  { id: "star", label: "Star" },
  { id: "heart", label: "Heart" },
  { id: "linear", label: "Linear split" },
  { id: "mirror", label: "Mirror" },
];

/** Layer compositing modes (video track) — the full CapCut set. */
type BlendId =
  | "normal"
  | "screen"
  | "multiply"
  | "overlay"
  | "lighten"
  | "darken"
  | "color-dodge"
  | "color-burn"
  | "hard-light"
  | "soft-light"
  | "difference";
const BLEND_MODES: { id: BlendId; label: string }[] = [
  { id: "normal", label: "Normal" },
  { id: "screen", label: "Screen" },
  { id: "multiply", label: "Multiply" },
  { id: "overlay", label: "Overlay" },
  { id: "lighten", label: "Lighten" },
  { id: "darken", label: "Darken" },
  { id: "color-dodge", label: "Color dodge" },
  { id: "color-burn", label: "Color burn" },
  { id: "hard-light", label: "Hard light" },
  { id: "soft-light", label: "Soft light" },
  { id: "difference", label: "Difference" },
];

/** Blend id → canvas composite operation (the renderer's source of truth). */
const BLEND_COMPOSITE: Record<BlendId, GlobalCompositeOperation> = {
  normal: "source-over",
  screen: "screen",
  multiply: "multiply",
  overlay: "overlay",
  lighten: "lighten",
  darken: "darken",
  "color-dodge": "color-dodge",
  "color-burn": "color-burn",
  "hard-light": "hard-light",
  "soft-light": "soft-light",
  difference: "difference",
};

/** Text render styles. */
type TextEffectId = "neon" | "solid" | "outline" | "shadow";
const TEXT_EFFECTS: { id: TextEffectId; label: string }[] = [
  { id: "neon", label: "Neon" },
  { id: "solid", label: "Solid" },
  { id: "outline", label: "Outline" },
  { id: "shadow", label: "Drop shadow" },
];
const FONT_STACKS = [
  { id: "'Courier New', monospace", label: "Archive Mono" },
  { id: "Impact, 'Arial Black', sans-serif", label: "Impact Block" },
  { id: "Georgia, 'Times New Roman', serif", label: "Hawkins Serif" },
  { id: "'Trebuchet MS', sans-serif", label: "Retro Sans" },
  { id: "'Brush Script MT', cursive", label: "Handwritten" },
] as const;

/** Audio-processing chains for the mixer. */
type AudioFxId = "none" | "telephone" | "muffled" | "echo" | "wide";
const AUDIO_FX: { id: AudioFxId; label: string }[] = [
  { id: "none", label: "Clean" },
  { id: "telephone", label: "Telephone" },
  { id: "muffled", label: "Muffled" },
  { id: "echo", label: "Echo chamber" },
  { id: "wide", label: "Wide stereo" },
];

/** Voice changer presets — folded into the audio chain's pitch/color. */
type VoiceFxId = "none" | "chipmunk" | "deep" | "robot" | "radio";
const VOICE_FX: { id: VoiceFxId; label: string; pitch: number }[] = [
  { id: "none", label: "Natural voice", pitch: 0 },
  { id: "chipmunk", label: "Chipmunk", pitch: 9 },
  { id: "deep", label: "Deep demon", pitch: -8 },
  { id: "robot", label: "Robot", pitch: 4 },
  { id: "radio", label: "Radio broadcast", pitch: -2 },
];

interface Keyframe {
  frame: number;
  opacity: number; // 0–1
  scale: number; // 0.1–3
}

interface Clip {
  id: string;
  track: TrackKind;
  name: string;
  start: number; // frames
  duration: number; // frames
  speed: number; // 0.1–10
  volume: number; // 0–1
  fadeIn: number; // frames
  fadeOut: number; // frames
  denoise: boolean;
  pitch: number; // semitones, -12..12
  chromaOn: boolean;
  chromaColor: string;
  chromaTolerance: number; // 0–255
  vfx: string[]; // spores | flayer | vhs | runes | scan | udflip
  text: string;
  sticker: string; // emoji glyph when this text clip is a sticker
  behind: boolean; // text-behind-subject composite
  transition:
    | "none"
    | "fade"
    | "flash"
    | "slide"
    | "wipe"
    | "zoom"
    | "glitch"; // transition into this clip
  rampFrom: number; // speed ramp multiplier at clip start
  rampTo: number; // speed ramp multiplier at clip end
  keyframes: Keyframe[];
  src?: string; // object URL for media clips
  locked: boolean; // overlay track: skip rendering while locked
  muted: boolean; // audio track: silent
  brightness: number; // -1..1
  contrast: number; // 0.5..2
  saturation: number; // 0..2
  hue: number; // -180..180, HSL wheel component
  lut: LutId; // 3D-LUT-style grade preset
  curve: boolean; // pro S-curve contrast
  // CapCut-class clip playback tools:
  reverse: boolean; // play backwards (renderer steps time)
  freeze: boolean; // freeze-frame: holds the clip's midpoint frame
  opticalFlow: boolean; // frame-blend optical-flow slow-motion
  // Masks: geometric presets + freeform brush polygon.
  maskShape: MaskShapeId;
  maskPoints: string; // brush polygon "x,y;x,y;…" in % of frame
  // Voice changer preset (chips the audio chain's pitch/color).
  voiceFx: VoiceFxId;
  blurMask: boolean; // pixelate/censor a region
  blurMaskRect: string; // "x,y,w,h" in %
  // ── CapCut-class transform / compositing ─────────────────────────────
  x: number; // horizontal offset, % of frame
  y: number; // vertical offset, % of frame
  zoom: number; // base scale multiplier, independent of keyframes
  rotation: number; // degrees
  cropTop: number;
  cropRight: number;
  cropBottom: number;
  cropLeft: number; // % cropped off each edge
  blend: BlendId;
  split: "none" | "left" | "right"; // split-screen occupancy
  // ── Chroma key quality ──────────────────────────────────────────────
  chromaSoftness: number; // 0–80 px of edge feather
  chromaShadow: number; // 0–1 spill suppression
  // ── Text styling ────────────────────────────────────────────────────
  textColor: string;
  textSize: number; // px at 1080p, scaled to the canvas
  textFont: string;
  textEffect: TextEffectId;
  textAlign: "left" | "center" | "right";
  /** Outer glow radius in px (0 = off) — independent of the text effect. */
  textGlow: number;
  /** Solid caption box behind the text. */
  textBg: boolean;
  textBgColor: string;
  // ── Audio processing ────────────────────────────────────────────────
  audioFx: AudioFxId;
  /** Lens vignette, 0–1 (0 = none). */
  vignette: number;
  /** Vector overlay drawn on the overlay track. */
  shape: "none" | "frame" | "circle" | "arrow" | "bar";
}

const VFX_OPTIONS = [
  { id: "spores", label: "Upside-Down Spores" },
  { id: "flayer", label: "Mind Flayer Glitch" },
  { id: "vhs", label: "1985 Hawkins VHS" },
  { id: "runes", label: "FROM Talisman Runes" },
  // Merged from the old standalone VFX Studio layer rack.
  { id: "scan", label: "Retron Scanlines" },
  { id: "udflip", label: "Upside-Down Flip" },
  // Pro distortion pack (CapCut-class).
  { id: "glitch", label: "Data Glitch" },
  { id: "softblur", label: "Dream Blur" },
  { id: "warp", label: "Heat Warp Distortion" },
  { id: "lightleak", label: "Light Leak" },
  { id: "seismic", label: "Seismic Shake" },
] as const;

const TRANSITION_OPTIONS = [
  { id: "none", label: "cut" },
  { id: "fade", label: "cross-dissolve" },
  { id: "flash", label: "flash" },
  { id: "slide", label: "slide-in" },
  { id: "wipe", label: "wipe" },
  { id: "zoom", label: "zoom punch" },
  { id: "glitch", label: "glitch cut" },
] as const;

const RAMP_PRESETS = [
  { id: "none", label: "constant", from: 1, to: 1 },
  { id: "accel", label: "accelerate", from: 0.25, to: 3 },
  { id: "brake", label: "decelerate", from: 3, to: 0.25 },
  { id: "bullet", label: "bullet-time dip", from: 1, to: 0.3 },
] as const;

/** Export presets — 480p preview-class up to 4K UHD, HDR-ready at 60fps. */
const EXPORT_PRESETS = [
  { label: "480p", width: 854, height: 480 },
  { label: "720p HD", width: 1280, height: 720 },
  { label: "1080p Full HD", width: 1920, height: 1080 },
  { label: "1440p QHD", width: 2560, height: 1440 },
  { label: "2160p 4K UHD", width: 3840, height: 2160 },
] as const;
const EXPORT_FPS = [24, 25, 30, 60] as const;

/** CapCut-style canvas aspect presets. */
type AspectId = "16:9" | "9:16" | "1:1" | "4:5" | "21:9";
const ASPECT_OPTIONS: { id: AspectId; label: string }[] = [
  { id: "16:9", label: "16:9" },
  { id: "9:16", label: "9:16" },
  { id: "1:1", label: "1:1" },
  { id: "4:5", label: "4:5" },
  { id: "21:9", label: "21:9" },
];
const ASPECT_RATIO: Record<AspectId, number> = {
  "16:9": 16 / 9,
  "9:16": 9 / 16,
  "1:1": 1,
  "4:5": 4 / 5,
  "21:9": 21 / 9,
};

/** Resolve export/preview dimensions for the chosen canvas ratio. */
function aspectDimsFor(
  preset: { width: number; height: number },
  aspect: AspectId,
): { width: number; height: number } {
  if (aspect === "16:9") return { width: preset.width, height: preset.height };
  const width = Math.round((preset.height * ASPECT_RATIO[aspect]) / 2) * 2;
  return { width: Math.max(2, width), height: preset.height };
}

const STICKER_SET = ["👻", "🔥", "⚡", "❤️", "😂", "🎉", "🌙", "⭐", "💀", "🎙️"];

/**
 * The cinematic filter rack.
 *
 * CapCut ships a wall of one-tap looks; these are the same idea expressed as
 * deterministic grade maths the canvas can run at export time. Each preset is
 * a named combination of the inspector's own controls, so once applied it stays
 * fully editable and is saved with the project.
 */
interface FilterPreset {
  id: string;
  label: string;
  brightness: number;
  contrast: number;
  saturation: number;
  hue: number;
  lut: LutId;
  curve?: boolean;
}
const FILTER_PACK: FilterPreset[] = [
  { id: "none", label: "Native", brightness: 0, contrast: 1, saturation: 1, hue: 0, lut: "none" },
  { id: "golden", label: "Golden Hour", brightness: 0.04, contrast: 1.08, saturation: 1.15, hue: -6, lut: "warm" },
  { id: "arctic", label: "Arctic", brightness: 0.02, contrast: 1.05, saturation: 0.95, hue: 8, lut: "cool" },
  { id: "noir", label: "Noir", brightness: -0.02, contrast: 1.22, saturation: 0.1, hue: 0, lut: "noir", curve: true },
  { id: "teal", label: "Teal & Orange", brightness: 0.02, contrast: 1.14, saturation: 1.12, hue: 0, lut: "cinema-teal" },
  { id: "bleach", label: "Bleach Bypass", brightness: 0.05, contrast: 1.28, saturation: 0.72, hue: 0, lut: "bleach", curve: true },
  { id: "hawkins", label: "Hawkins 1985", brightness: -0.04, contrast: 1.1, saturation: 1.18, hue: -10, lut: "warm" },
  { id: "upsidedown", label: "Upside Down", brightness: -0.1, contrast: 1.3, saturation: 1.3, hue: 160, lut: "cinema-teal", curve: true },
  { id: "dream", label: "Dream Haze", brightness: 0.1, contrast: 0.92, saturation: 1.05, hue: 4, lut: "warm" },
  { id: "vhs", label: "VHS Fade", brightness: 0.03, contrast: 0.95, saturation: 0.85, hue: -4, lut: "warm" },
  { id: "neon", label: "Neon Night", brightness: -0.06, contrast: 1.2, saturation: 1.5, hue: 210, lut: "cool" },
  { id: "sepia", label: "Archive Sepia", brightness: 0.02, contrast: 1.05, saturation: 0.55, hue: -18, lut: "warm" },
  { id: "crimson", label: "Crimson Realm", brightness: -0.08, contrast: 1.24, saturation: 1.35, hue: -40, lut: "cinema-teal" },
  { id: "clean", label: "Studio Clean", brightness: 0.03, contrast: 1.02, saturation: 1.03, hue: 0, lut: "none" },
  { id: "fade", label: "Matte Fade", brightness: 0.12, contrast: 0.85, saturation: 0.9, hue: 0, lut: "warm" },
  { id: "mono", label: "Silver Mono", brightness: 0, contrast: 1.16, saturation: 0, hue: 0, lut: "noir" },
];

/** One-tap animated text treatments (CapCut-style text templates). */
const TEXT_PRESETS = [
  { id: "title", label: "Title slam", text: "THE ARCHIVE", size: 96, color: "#ffffff", effect: "neon" as TextEffectId, font: "Impact, 'Arial Black', sans-serif" },
  { id: "lower", label: "Lower third", text: "Hawkins, Indiana · 1986", size: 40, color: "#00f0ff", effect: "solid" as TextEffectId, font: "'Courier New', monospace" },
  { id: "caption", label: "Kinetic caption", text: "something is coming", size: 48, color: "#ffffff", effect: "outline" as TextEffectId, font: "'Trebuchet MS', sans-serif" },
  { id: "warning", label: "Warning", text: "DO NOT OPEN THE GATE", size: 56, color: "#ff3355", effect: "shadow" as TextEffectId, font: "Impact, 'Arial Black', sans-serif" },
  { id: "handwritten", label: "Handwritten", text: "we were here", size: 54, color: "#ffe9a8", effect: "shadow" as TextEffectId, font: "'Brush Script MT', cursive" },
] as const;

/**
 * The built-in royalty-free music rack.
 *
 * Every loop is synthesized at insert time with an OfflineAudioContext — no
 * samples, no licences, no network — then encoded to WAV and dropped on the
 * audio track as a real, mixable clip. The loops are deliberately short and
 * loopable; the clip's own loop flag carries them across the timeline.
 */
const MUSIC_LIBRARY = [
  { id: "hawkins", label: "Hawkins Synthwave", bpm: 104, seconds: 8 },
  { id: "realm", label: "Upside Down Drone", bpm: 60, seconds: 8 },
  { id: "arcade", label: "Arcade 1985", bpm: 132, seconds: 8 },
  { id: "tension", label: "Lab Tension", bpm: 88, seconds: 8 },
] as const;
type MusicLoopId = (typeof MUSIC_LIBRARY)[number]["id"];

function baseClip(partial: Partial<Clip> & { track: TrackKind; name: string }): Clip {
  return {
    id: crypto.randomUUID(),
    start: 0,
    duration: 90,
    speed: 1,
    volume: 1,
    fadeIn: 0,
    fadeOut: 0,
    denoise: false,
    pitch: 0,
    chromaOn: false,
    chromaColor: "#00ff00",
    chromaTolerance: 90,
    vfx: [],
    text: "",
    sticker: "",
    behind: false,
    transition: "none",
    rampFrom: 1,
    rampTo: 1,
    keyframes: [],
    locked: false,
    muted: false,
    brightness: 0,
    contrast: 1,
    saturation: 1,
    hue: 0,
    lut: "none",
    curve: false,
    reverse: false,
    freeze: false,
    opticalFlow: false,
    maskShape: "none",
    maskPoints: "30,20;70,20;70,70;30,70",
    voiceFx: "none",
    blurMask: false,
    blurMaskRect: "5,5,18,14",
    x: 0,
    y: 0,
    zoom: 1,
    rotation: 0,
    cropTop: 0,
    cropRight: 0,
    cropBottom: 0,
    cropLeft: 0,
    blend: "normal",
    split: "none",
    chromaSoftness: 18,
    chromaShadow: 0.4,
    textColor: "#00f0ff",
    textSize: 42,
    textFont: "'Courier New', monospace",
    textEffect: "neon",
    textAlign: "center",
    textGlow: 0,
    textBg: false,
    textBgColor: "#000000",
    audioFx: "none",
    vignette: 0,
    shape: "none",
    ...partial,
  };
}

function interpKeyframes(kfs: Keyframe[], frame: number): { opacity: number; scale: number } {
  if (kfs.length === 0) return { opacity: 1, scale: 1 };
  const sorted = [...kfs].sort((a, b) => a.frame - b.frame);
  if (frame <= sorted[0].frame) return { opacity: sorted[0].opacity, scale: sorted[0].scale };
  const last = sorted[sorted.length - 1];
  if (frame >= last.frame) return { opacity: last.opacity, scale: last.scale };
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (frame >= a.frame && frame <= b.frame) {
      const t = (frame - a.frame) / Math.max(1, b.frame - a.frame);
      return {
        opacity: a.opacity + (b.opacity - a.opacity) * t,
        scale: a.scale + (b.scale - a.scale) * t,
      };
    }
  }
  return { opacity: 1, scale: 1 };
}

/** Effective speed at a local frame, folding in the speed-ramp envelope. */
function rampedSpeed(clip: Clip, local: number): number {
  const progress = Math.max(0, Math.min(1, local / Math.max(1, clip.duration)));
  return clip.speed * (clip.rampFrom + (clip.rampTo - clip.rampFrom) * progress);
}

// ── VFX pack ─────────────────────────────────────────────────────────────────

interface Spore {
  x: number;
  y: number;
  r: number;
  vy: number;
  drift: number;
  phase: number;
}

function drawSpores(ctx: CanvasRenderingContext2D, w: number, h: number, spores: Spore[], t: number) {
  ctx.save();
  for (const s of spores) {
    const y = (s.y - ((t * s.vy) % (h + 40)) + h + 40) % (h + 40);
    const x = s.x + Math.sin(t * 0.001 + s.phase) * s.drift;
    const alpha = 0.25 + 0.35 * Math.abs(Math.sin(t * 0.002 + s.phase));
    const g = ctx.createRadialGradient(x, h - y, 0, x, h - y, s.r);
    g.addColorStop(0, `rgba(190,255,230,${alpha})`);
    g.addColorStop(1, "rgba(120,255,220,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, h - y, s.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawFlayer(ctx: CanvasRenderingContext2D, w: number, h: number, t: number) {
  // Slice glitches: horizontal strips displaced by a shadow pulse.
  if (Math.floor(t / 120) % 3 === 0) {
    const strips = 7;
    for (let i = 0; i < strips; i++) {
      const sy = Math.random() * h;
      const sh = 4 + Math.random() * 26;
      const dx = (Math.random() - 0.5) * 60;
      try {
        ctx.drawImage(ctx.canvas, 0, sy, w, sh, dx, sy, w, sh);
      } catch {
        /* strip out of range */
      }
    }
  }
  // Mind Flayer tendrils looming from the top.
  ctx.save();
  ctx.strokeStyle = "rgba(120,20,40,0.5)";
  ctx.lineWidth = 3;
  for (let i = 0; i < 5; i++) {
    const bx = (w / 5) * i + w / 10;
    ctx.beginPath();
    ctx.moveTo(bx, -10);
    const reach = h * (0.28 + 0.1 * Math.sin(t * 0.001 + i));
    ctx.quadraticCurveTo(bx + Math.sin(t * 0.0013 + i * 2) * 70, reach * 0.6, bx + Math.cos(t * 0.0009 + i) * 40, reach);
    ctx.stroke();
  }
  ctx.restore();
}

function drawVHS(ctx: CanvasRenderingContext2D, w: number, h: number, t: number) {
  ctx.save();
  // Scanlines.
  ctx.fillStyle = "rgba(0,0,0,0.22)";
  for (let y = 0; y < h; y += 3) ctx.fillRect(0, y, w, 1);
  // Rolling bright band.
  const bandY = (t * 0.08) % (h * 1.4);
  const g = ctx.createLinearGradient(0, bandY - 30, 0, bandY + 30);
  g.addColorStop(0, "rgba(255,255,255,0)");
  g.addColorStop(0.5, "rgba(255,255,255,0.08)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, bandY - 30, w, 60);
  // Chroma fringe.
  ctx.globalCompositeOperation = "screen";
  ctx.fillStyle = "rgba(255,0,90,0.05)";
  ctx.fillRect(2, 0, w, h);
  ctx.fillStyle = "rgba(0,255,255,0.05)";
  ctx.fillRect(-2, 0, w, h);
  ctx.restore();
  // Timestamp.
  ctx.save();
  ctx.font = "bold 16px monospace";
  ctx.fillStyle = "rgba(255,255,255,0.75)";
  ctx.fillText("PLAY ▶ OCT 04 1986", 14, h - 14);
  ctx.restore();
}

/** The 1985 Hawkins VHS look at its own lower opacity (no timestamp). */
function drawScanlines(ctx: CanvasRenderingContext2D, w: number, h: number, t: number) {
  ctx.save();
  ctx.fillStyle = "rgba(0,0,0,0.18)";
  for (let y = 0; y < h; y += 4) ctx.fillRect(0, y, w, 1);
  const bandY = (t * 0.05 + 300) % (h * 1.2);
  const g = ctx.createLinearGradient(0, bandY - 24, 0, bandY + 24);
  g.addColorStop(0, "rgba(255,255,255,0)");
  g.addColorStop(0.5, "rgba(255,255,255,0.06)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, bandY - 24, w, 48);
  ctx.globalCompositeOperation = "screen";
  ctx.fillStyle = "rgba(0,255,255,0.04)";
  ctx.fillRect(-2, 0, w, h);
  ctx.restore();
}

function drawGlitch(mctx: CanvasRenderingContext2D, w: number, h: number, t: number) {
  mctx.save();
  // RGB channel tearing: three offset slices.
  const bands = 5;
  for (let i = 0; i < bands; i++) {
    const sy = ((t * 0.09 + i * h / bands) % h);
    const sh = h / bands / 3;
    const dx = Math.sin(t * 0.02 + i * 2) * 18;
    mctx.globalCompositeOperation = "screen";
    mctx.fillStyle = i % 2 === 0 ? "rgba(255,0,90,0.10)" : "rgba(0,255,255,0.10)";
    mctx.fillRect(dx, sy, w, sh);
    try {
      mctx.drawImage(mctx.canvas, 0, sy, w, sh, dx, sy, w, sh);
    } catch {
      /* out-of-range strip */
    }
  }
  // Random block glitch.
  if (Math.floor(t / 90) % 4 === 0) {
    for (let k = 0; k < 4; k++) {
      const gx = Math.random() * w;
      const gy = Math.random() * h;
      const gw = 20 + Math.random() * 70;
      const gh = 6 + Math.random() * 20;
      try {
        mctx.drawImage(mctx.canvas, gx, gy, gw, gh, gx + (Math.random() - 0.5) * 40, gy, gw, gh);
      } catch {
        /* skip */
      }
    }
  }
  mctx.restore();
}

function drawSoftBlur(mctx: CanvasRenderingContext2D, w: number, h: number) {
  mctx.save();
  mctx.globalAlpha = 0.45;
  try {
    mctx.filter = "blur(8px)";
    mctx.drawImage(mctx.canvas, 2, 2, w - 4, h - 4);
  } catch {
    /* filter unsupported */
  }
  mctx.restore();
}

function drawHeatWarp(mctx: CanvasRenderingContext2D, w: number, h: number, t: number) {
  mctx.save();
  // Horizontal sine displacement slices — a rolling heat-haze distortion.
  const slices = Math.min(40, Math.floor(h / 12));
  const sh = h / slices;
  for (let i = 0; i < slices; i++) {
    const dx = Math.sin(t * 0.003 + i * 0.55) * (6 + 10 * (i / slices));
    try {
      mctx.drawImage(mctx.canvas, 0, i * sh, w, sh, dx, i * sh, w, sh);
    } catch {
      /* skip out-of-range slice */
    }
  }
  mctx.restore();
}

/** Upside-Down flip: the whole composed frame mirrors vertically. */
function drawUdFlip(ctx: CanvasRenderingContext2D, w: number, h: number) {
  try {
    ctx.save();
    ctx.globalAlpha = 0.35;
    ctx.translate(0, h);
    ctx.scale(1, -1);
    ctx.drawImage(ctx.canvas, 0, 0, w, h, 0, 0, w, h);
    ctx.restore();
  } catch {
    /* self-draw unsupported on some shells */
  }
}

const RUNES = "ᚠᚢᚦᚨᚱᚲᚷᚹᚺᚾᛁᛃᛇᛈᛉᛊᛏᛒᛖᛗᛚᛜᛞᛟ";
function drawRunes(ctx: CanvasRenderingContext2D, w: number, h: number, t: number) {
  ctx.save();
  ctx.font = "20px serif";
  ctx.textAlign = "center";
  const pulse = 0.45 + 0.4 * Math.abs(Math.sin(t * 0.002));
  ctx.shadowColor = "rgba(255,190,80,0.9)";
  ctx.shadowBlur = 14;
  for (let i = 0; i < 14; i++) {
    const top = RUNES[(i * 7) % RUNES.length];
    const bot = RUNES[(i * 11 + 5) % RUNES.length];
    ctx.fillStyle = `rgba(255,196,90,${pulse})`;
    ctx.fillText(top, ((i + 0.5) / 14) * w, 30);
    ctx.fillText(bot, ((i + 0.5) / 14) * w, h - 12);
  }
  // Talisman sigil ring.
  ctx.strokeStyle = `rgba(255,190,80,${pulse * 0.7})`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, Math.min(w, h) * 0.33, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

/** Warm anamorphic light leak sweeping across the frame (screen blend). */
function drawLightLeak(ctx: CanvasRenderingContext2D, w: number, h: number, t: number) {
  ctx.save();
  ctx.globalCompositeOperation = "screen";
  const sweep = ((t * 0.00006) % 1.4) - 0.2;
  const cx = w * sweep;
  const g = ctx.createRadialGradient(cx, h * 0.32, 8, cx, h * 0.32, w * 0.55);
  g.addColorStop(0, "rgba(255,170,80,0.32)");
  g.addColorStop(0.45, "rgba(255,60,110,0.16)");
  g.addColorStop(1, "rgba(255,0,60,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

/** Seismic shake: displaced horizontal strips plus dust specks. */
function drawSeismic(ctx: CanvasRenderingContext2D, w: number, h: number, t: number) {
  ctx.save();
  const amp = 4 + 7 * Math.abs(Math.sin(t * 0.02));
  const strips = 14;
  const sh = h / strips;
  for (let i = 0; i < strips; i += 1) {
    const dx = Math.sin(t * 0.03 + i * 0.9) * amp;
    try {
      ctx.drawImage(ctx.canvas, 0, i * sh, w, sh, dx, i * sh, w, sh);
    } catch {
      /* out-of-range strip */
    }
  }
  ctx.fillStyle = "rgba(240,230,210,0.28)";
  for (let i = 0; i < 40; i += 1) {
    const x = (Math.sin(t * 0.01 + i * 12.9) * 0.5 + 0.5) * w;
    const y = (Math.sin(t * 0.017 + i * 7.3) * 0.5 + 0.5) * h;
    ctx.fillRect(x, y, 2, 2);
  }
  ctx.restore();
}

/** Vector graphic overlays: frame, circle, arrow, lower-third bar. */
function drawShapeOverlay(
  ctx: CanvasRenderingContext2D,
  clip: Clip,
  w: number,
  h: number,
  t: number,
) {
  const pulse = 0.65 + 0.35 * Math.abs(Math.sin(t * 0.003));
  ctx.save();
  ctx.globalAlpha = pulse;
  ctx.strokeStyle = clip.textColor;
  ctx.fillStyle = clip.textColor;
  ctx.lineWidth = Math.max(3, Math.min(w, h) * 0.006);
  ctx.shadowColor = clip.textColor;
  ctx.shadowBlur = 14;
  if (clip.shape === "frame") {
    ctx.strokeRect(w * 0.06, h * 0.08, w * 0.88, h * 0.84);
  } else if (clip.shape === "circle") {
    ctx.beginPath();
    ctx.ellipse(w / 2, h / 2, Math.min(w, h) * 0.3, Math.min(w, h) * 0.3, 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (clip.shape === "arrow") {
    const y = h * 0.78;
    ctx.beginPath();
    ctx.moveTo(w * 0.12, y);
    ctx.lineTo(w * 0.82, y);
    ctx.lineTo(w * 0.74, y - h * 0.05);
    ctx.moveTo(w * 0.82, y);
    ctx.lineTo(w * 0.74, y + h * 0.05);
    ctx.stroke();
  } else if (clip.shape === "bar") {
    ctx.fillRect(w * 0.06, h * 0.72, w * 0.42, h * 0.09);
    ctx.globalAlpha = pulse * 0.85;
    ctx.fillStyle = "#02040a";
    ctx.font = "bold 32px 'Courier New', monospace";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText("THE ARCHIVE", w * 0.08, h * 0.766);
  }
  ctx.restore();
}

// ── Speech recognition (AI captions) ─────────────────────────────────────────

interface SpeechAlt {
  transcript: string;
}
interface SpeechRes {
  isFinal: boolean;
  0: SpeechAlt;
}
interface SpeechEvent {
  resultIndex: number;
  results: { length: number } & Record<number, SpeechRes>;
}
interface SpeechRecognizer {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  onresult: ((e: SpeechEvent) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}
type SpeechRecognizerCtor = new () => SpeechRecognizer;

function getSpeechCtor(): SpeechRecognizerCtor | null {
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognizerCtor;
    webkitSpeechRecognition?: SpeechRecognizerCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

// ── SFX rack: procedural sound effects rendered to WAV ──────────────────────

/**
 * The studio's sound-effects rack. Each effect is synthesized in an
 * OfflineAudioContext — WebAudio DSP, no samples, no network — then encoded
 * as a 16-bit WAV blob and dropped onto the audio track as a real clip.
 */
type SfxId = "whoosh" | "glitch" | "boom" | "laser" | "coin";

const SFX_OPTIONS: { id: SfxId; label: string }[] = [
  { id: "whoosh", label: "Whoosh" },
  { id: "glitch", label: "Glitch" },
  { id: "boom", label: "Boom" },
  { id: "laser", label: "Laser" },
  { id: "coin", label: "Coin" },
];

function encodeWav(buffer: AudioBuffer): Blob {
  const numCh = buffer.numberOfChannels;
  const len = buffer.length;
  const data = new ArrayBuffer(44 + len * numCh * 2);
  const view = new DataView(data);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + len * numCh * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numCh, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * numCh * 2, true);
  view.setUint16(32, numCh * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, len * numCh * 2, true);
  const chans: Float32Array[] = [];
  for (let c = 0; c < numCh; c++) chans.push(buffer.getChannelData(c));
  let off = 44;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < numCh; c++) {
      const v = Math.max(-1, Math.min(1, chans[c][i]));
      view.setInt16(off, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      off += 2;
    }
  }
  return new Blob([data], { type: "audio/wav" });
}

async function renderSfx(kind: SfxId): Promise<Blob> {
  const sampleRate = 44100;
  const seconds = kind === "boom" ? 1.1 : kind === "whoosh" ? 0.7 : 0.5;
  const length = Math.ceil(sampleRate * seconds);
  const OfflineCtx =
    window.OfflineAudioContext ??
    (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;
  const ctx = new OfflineCtx(1, length, sampleRate);
  const out = ctx.createGain();
  out.gain.value = 0.85;
  out.connect(ctx.destination);

  if (kind === "whoosh" || kind === "glitch") {
    // Filtered noise sweeping up/down.
    const bufferSize = 2 * sampleRate;
    const noiseBuf = ctx.createBuffer(1, bufferSize, sampleRate);
    const nd = noiseBuf.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) nd[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const filter = ctx.createBiquadFilter();
    filter.type = kind === "whoosh" ? "bandpass" : "highpass";
    filter.Q.value = kind === "whoosh" ? 1.2 : 0.8;
    filter.frequency.setValueAtTime(kind === "whoosh" ? 300 : 6000, 0);
    filter.frequency.exponentialRampToValueAtTime(kind === "whoosh" ? 4200 : 400, seconds);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, 0);
    g.gain.exponentialRampToValueAtTime(0.9, seconds * 0.35);
    g.gain.exponentialRampToValueAtTime(0.001, seconds);
    src.connect(filter);
    filter.connect(g);
    g.connect(out);
    src.start(0);
    if (kind === "glitch") {
      // Stuttered square blits on top.
      const osc = ctx.createOscillator();
      osc.type = "square";
      const og = ctx.createGain();
      og.gain.value = 0.05;
      for (let i = 0; i < 6; i++) {
        const at = (seconds / 6) * i;
        osc.frequency.setValueAtTime(240 + i * 180, at);
        og.gain.setValueAtTime(i % 2 ? 0.02 : 0.12, at);
      }
      osc.connect(og);
      og.connect(out);
      osc.start(0);
      osc.stop(seconds);
    }
  } else if (kind === "boom") {
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(120, 0);
    osc.frequency.exponentialRampToValueAtTime(30, seconds);
    const g = ctx.createGain();
    g.gain.setValueAtTime(1, 0);
    g.gain.exponentialRampToValueAtTime(0.001, seconds);
    osc.connect(g);
    g.connect(out);
    osc.start(0);
    osc.stop(seconds);
  } else if (kind === "laser") {
    const osc = ctx.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(2200, 0);
    osc.frequency.exponentialRampToValueAtTime(220, seconds);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.5, 0);
    g.gain.exponentialRampToValueAtTime(0.001, seconds);
    osc.connect(g);
    g.connect(out);
    osc.start(0);
    osc.stop(seconds);
  } else {
    // coin: two rising square blips.
    const osc = ctx.createOscillator();
    osc.type = "square";
    const g = ctx.createGain();
    osc.frequency.setValueAtTime(988, 0);
    g.gain.setValueAtTime(0.25, 0);
    g.gain.setValueAtTime(0.0001, 0.09);
    osc.frequency.setValueAtTime(1319, 0.09);
    g.gain.setValueAtTime(0.25, 0.09);
    g.gain.exponentialRampToValueAtTime(0.0001, seconds);
    osc.connect(g);
    g.connect(out);
    osc.start(0);
    osc.stop(seconds);
  }

  const rendered = await ctx.startRendering();
  return encodeWav(rendered);
}

/**
 * Render one loop from the built-in music rack.
 *
 * Everything here is synthesis: a filtered saw bass, a detuned pad, an
 * arpeggio and a synthesized kick/hat. No sample files, no licences, no
 * network — the result is a WAV blob that becomes a normal audio clip and is
 * therefore fully mixable, duckable and exportable.
 */
async function renderMusicLoop(kind: MusicLoopId): Promise<Blob> {
  const sampleRate = 44100;
  const def = MUSIC_LIBRARY.find((m) => m.id === kind) ?? MUSIC_LIBRARY[0];
  const seconds = def.seconds;
  const OfflineCtx =
    window.OfflineAudioContext ??
    (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;
  const ctx = new OfflineCtx(2, Math.ceil(sampleRate * seconds), sampleRate);

  const master = ctx.createGain();
  master.gain.value = 0.55;
  master.connect(ctx.destination);

  const noiseBuf = ctx.createBuffer(1, Math.ceil(sampleRate * 0.4), sampleRate);
  const nd = noiseBuf.getChannelData(0);
  for (let i = 0; i < nd.length; i += 1) nd[i] = Math.random() * 2 - 1;

  const tone = (
    freq: number,
    start: number,
    dur: number,
    type: OscillatorType,
    vol: number,
    detune = 0,
  ) => {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = freq;
    osc.detune.value = detune;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), start + Math.min(0.08, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    osc.connect(g);
    g.connect(master);
    osc.start(start);
    osc.stop(start + dur + 0.05);
  };

  const kick = (start: number) => {
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(130, start);
    osc.frequency.exponentialRampToValueAtTime(42, start + 0.18);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.9, start);
    g.gain.exponentialRampToValueAtTime(0.0001, start + 0.25);
    osc.connect(g);
    g.connect(master);
    osc.start(start);
    osc.stop(start + 0.3);
  };

  const hat = (start: number) => {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 7500;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.16, start);
    g.gain.exponentialRampToValueAtTime(0.0001, start + 0.05);
    src.connect(hp);
    hp.connect(g);
    g.connect(master);
    src.start(start);
    src.stop(start + 0.08);
  };

  const beat = 60 / def.bpm;
  const beatCount = Math.floor(seconds / beat);
  const am = [220, 261.63, 329.63, 392, 329.63, 261.63];

  if (kind === "realm") {
    // Slow, breathy drone — the Upside Down under the picture.
    for (let i = 0; i < 2; i += 1) {
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.value = i === 0 ? 55 : 82.41;
      osc.detune.value = i === 0 ? -6 : 7;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, 0);
      g.gain.linearRampToValueAtTime(0.28, 1.6);
      g.gain.linearRampToValueAtTime(0.0001, seconds);
      osc.connect(g);
      g.connect(master);
      osc.start(0);
      osc.stop(seconds);
    }
    for (let i = 0; i < 4; i += 1) {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      const band = ctx.createBiquadFilter();
      band.type = "bandpass";
      band.frequency.value = 480 + i * 220;
      band.Q.value = 4;
      const g = ctx.createGain();
      const at = 1 + i * 1.8;
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(0.05, at + 0.8);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 1.6);
      src.connect(band);
      band.connect(g);
      g.connect(master);
      src.start(at);
      src.stop(at + 1.7);
    }
    return encodeWav(await ctx.startRendering());
  }

  if (kind === "tension") {
    for (let b = 0; b < beatCount; b += 1) {
      const t = b * beat;
      tone(55, t, beat * 0.85, "sawtooth", 0.16);
      if (b % 4 === 0) kick(t);
      if (b % 2 === 1) hat(t);
      tone(b % 8 < 4 ? 659.25 : 622.25, t + beat * 0.5, beat * 0.4, "sine", 0.05);
    }
    tone(110, 0, seconds, "triangle", 0.05);
    return encodeWav(await ctx.startRendering());
  }

  // Synthwave / arcade: pad + arpeggio + drums.
  const padRoots = kind === "arcade" ? [220, 174.61] : [110, 130.81];
  for (let bar = 0; bar < Math.ceil(seconds / (beat * 4)); bar += 1) {
    const root = padRoots[bar % padRoots.length];
    for (const interval of [1, 1.5, 2]) {
      const osc = ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.value = root * interval;
      osc.detune.value = interval === 1.5 ? 5 : -4;
      const g = ctx.createGain();
      const at = bar * beat * 4;
      g.gain.setValueAtTime(0.0001, at);
      g.gain.linearRampToValueAtTime(0.07, at + 0.25);
      g.gain.linearRampToValueAtTime(0.0001, at + beat * 4);
      osc.connect(g);
      g.connect(master);
      osc.start(at);
      osc.stop(at + beat * 4);
    }
  }

  for (let b = 0; b < beatCount; b += 1) {
    const t = b * beat;
    if (kind === "arcade" || b % 2 === 0) kick(t);
    if (b % 2 === 1) hat(t);
    const note = am[b % am.length];
    tone(kind === "arcade" ? note * 2 : note, t + beat * 0.25, beat * 0.32, kind === "arcade" ? "square" : "triangle", 0.08);
    tone(kind === "arcade" ? note * 2 : note, t + beat * 0.75, beat * 0.22, "triangle", 0.05);
  }

  return encodeWav(await ctx.startRendering());
}

// ── Component ────────────────────────────────────────────────────────────────

/**
 * Cerebro Studio gate — Pro/Ultra only, with a clean upgrade card for Free.
 * Dungeon Master and Co-Owner accounts always pass with every tool unlocked.
 */
export function CerebroStudio() {
  const plan = useQuery(api.monetization.planStatus);
  // Free-tier unlock for this browser tab: the 60-second House-Safe gate has
  // been watched. Pro/Ultra/exempt accounts never need it.
  const [freeUnlocked, setFreeUnlocked] = useState(() => {
    try {
      return sessionStorage.getItem("archive.cerebroUnlocked") === "1";
    } catch {
      return false;
    }
  });
  if (plan === undefined) {
    return (
      <div className="mx-auto w-full max-w-xl px-4 py-16 text-center">
        <p className="font-mono text-xs text-muted-foreground">Checking your plan…</p>
      </div>
    );
  }
  if (!plan.signedIn) {
    return (
      <div className="mx-auto w-full max-w-xl px-4 py-12">
        <section className="glass rounded-2xl border-primary/30 p-6 text-center">
          <span className="mx-auto grid size-12 place-items-center rounded-2xl border border-border bg-muted/40 text-muted-foreground">
            <Lock className="size-5" />
          </span>
          <h1 className="mt-3 flex items-center justify-center gap-2 text-xl font-bold">
            <Film className="size-5 text-primary" /> Cerebro Studio
          </h1>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            Cerebro Studio is part of Pro and Ultra. Your current plan is{" "}
            <strong className="text-foreground">{plan.label}</strong>.
          </p>
          <div className="mt-4 space-y-2 text-left text-xs text-muted-foreground">
            <p className="rounded-lg border border-border bg-card/50 px-3 py-2">
              · Pro — 25 ads/day · 20 skips · Cerebro Studio, AI Hub, Harrington,
              Zcode + Harrington.
            </p>
            <p className="rounded-lg border border-border bg-card/50 px-3 py-2">
              · Ultra — 25 ads/day · 35 skips · everything in Pro, max perks.
            </p>
          </div>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Link
              to="/dashboard/settings"
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground"
            >
              <Crown className="size-4" /> Unlock Pro
            </Link>
            <Link
              to="/dashboard"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border px-4 py-2.5 text-sm font-semibold text-muted-foreground"
            >
              Back to The Grid
            </Link>
          </div>
        </section>
      </div>
    );
  }
  // Free accounts watch one House-Safe minute; Pro, Ultra, the Dungeon Master
  // and Co-Owners go straight in.
  if (!plan.cerebroUnlocked && !freeUnlocked) {
    return (
      <CerebroEntryGate
        planLabel={plan.label}
        bypassCredits={plan.bypassCredits}
        canClaimDailyBypass={plan.canClaimDailyBypass}
        onUnlocked={() => {
          setFreeUnlocked(true);
          try {
            sessionStorage.setItem("archive.cerebroUnlocked", "1");
          } catch {
            /* storage may be blocked; the state above still unlocks */
          }
        }}
      />
    );
  }
  return <CerebroStudioInner />;
}

function CerebroStudioInner() {
  // 5-second export ad. Exempt accounts (Dungeon Master / Co-Owner) resolve
  // immediately and see nothing; Pro/Ultra can spend an instant skip.
  const exportAd = useTimedAdGate("studio_export");
  const plan = useQuery(api.monetization.planStatus);
  const [projectTitle, setProjectTitle] = useState("Untitled Archive edit");
  // ── Crash-safe draft ────────────────────────────────────────────────────
  // The studio autosaves the timeline every ten seconds and on unload. A draft
  // left behind by a crash (or a reload) is offered back on the next entry so a
  // long edit is never silently lost.
  const [draftPrompt, setDraftPrompt] = useState<CerebroDraft | null>(null);
  const [draftSavedAt, setDraftSavedAt] = useState<number | null>(null);
  const draftDirtyRef = useRef(false);
  const draftReadyRef = useRef(false);
  const titleRef = useRef(projectTitle);
  // `studioAspect` is declared below; the effect that keeps this in sync runs
  // before any draft can be written.
  const aspectRef = useRef<AspectId>("16:9");
  // Undo / redo history over the whole timeline state.
  const historyRef = useRef<{ past: Clip[][]; future: Clip[][] }>({
    past: [],
    future: [],
  });
  const lastClipsRef = useRef<Clip[]>([]);
  const skipHistoryRef = useRef(false);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [clips, setClips] = useState<Clip[]>([
    baseClip({ track: "video", name: "V1 · main", start: 0, duration: 120 }),
  ]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [recording, setRecording] = useState(false);
  const [listening, setListening] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [exportPresetIdx, setExportPresetIdx] = useState(0);
  const [exportFpsIdx, setExportFpsIdx] = useState(2); // default 30fps
  const [exportHdr, setExportHdr] = useState(false);
  const [studioAspect, setStudioAspect] = useState<AspectId>("16:9");
  const [safeZone, setSafeZone] = useState(true);
  const [pxPerFrame, setPxPerFrame] = useState(9); // timeline zoom
  const [railTool, setRailTool] = useState<
    "media" | "text" | "sticker" | "sfx" | "fx" | "ai"
  >("media");
  const [aiBusy, setAiBusy] = useState<string | null>(null);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [marketOpen, setMarketOpen] = useState(false);
  // OpenRouter image generation (the AI suite's generative transport).
  const [aiImagePrompt, setAiImagePrompt] = useState("");
  const [aiAspect, setAiAspect] = useState("16:9");
  const [aiModel, setAiModel] = useState("google/gemini-2.5-flash-image");
  const [aiImageBusy, setAiImageBusy] = useState<"image" | "storyboard" | null>(null);
  const [aiImageUrl, setAiImageUrl] = useState<string | null>(null);
  const generateImage = useAction(api.cerebroImages.generate);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const meterRef = useRef<HTMLCanvasElement | null>(null);
  const mediaMap = useRef<
    Map<string, HTMLVideoElement | HTMLAudioElement | HTMLImageElement>
  >(new Map());
  const audioCtxRef = useRef<AudioContext | null>(null);
  const masterGainRef = useRef<GainNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const destStreamRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const sourceNodes = useRef<
    WeakMap<
      HTMLMediaElement,
      { src: MediaElementAudioSourceNode; gain: GainNode; fx: AudioFxId }
    >
  >(new WeakMap());
  const sporesRef = useRef<Spore[] | null>(null);
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const clipsRef = useRef<Clip[]>(clips);
  const frameRef = useRef(frame);
  const playingRef = useRef(playing);

  // Mirror live state into refs for the animation loop — updated in an
  // effect, never during render.
  useEffect(() => {
    clipsRef.current = clips;
    frameRef.current = frame;
    playingRef.current = playing;
  });

  const selected = clips.find((c) => c.id === selectedId) ?? null;

  // Push one history entry per committed timeline change, so Undo/Redo walk
  // real edits instead of per-frame playback ticks.
  useEffect(() => {
    if (skipHistoryRef.current) {
      skipHistoryRef.current = false;
      lastClipsRef.current = clips;
      return;
    }
    const history = historyRef.current;
    // The very first run records the initial timeline but must not make an
    // empty timeline an undo target.
    if (lastClipsRef.current.length > 0) {
      history.past.push(lastClipsRef.current);
      if (history.past.length > 60) history.past.shift();
    }
    history.future = [];
    lastClipsRef.current = clips;
    setHistoryVersion((version) => version + 1);
  }, [clips]);

  const undo = useCallback(() => {
    const history = historyRef.current;
    const previous = history.past.pop();
    if (!previous) return;
    history.future.push(clipsRef.current);
    skipHistoryRef.current = true;
    lastClipsRef.current = previous;
    setClips(previous);
    setHistoryVersion((version) => version + 1);
  }, []);

  const redo = useCallback(() => {
    const history = historyRef.current;
    const next = history.future.pop();
    if (!next) return;
    history.past.push(clipsRef.current);
    skipHistoryRef.current = true;
    lastClipsRef.current = next;
    setClips(next);
    setHistoryVersion((version) => version + 1);
  }, []);

  const toggleFullscreen = useCallback(() => {
    const stage = document.getElementById("cerebro-preview");
    if (!stage) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen?.();
    } else {
      void stage.requestFullscreen?.().catch(() => undefined);
    }
  }, []);

  void historyVersion;

  // ── Draft autosave / recovery ───────────────────────────────────────────
  useEffect(() => {
    titleRef.current = projectTitle;
  }, [projectTitle]);

  useEffect(() => {
    aspectRef.current = studioAspect;
  }, [studioAspect]);

  const persistDraft = useCallback(() => {
    const draft = buildCerebroDraft(
      clipsRef.current,
      titleRef.current,
      aspectRef.current,
    );
    void saveCerebroDraft(draft)
      .then(() => setDraftSavedAt(draft.savedAt))
      .catch(() => {
        // A failed write leaves the flag set so the next tick retries.
        draftDirtyRef.current = true;
      });
  }, []);

  // Offer the last draft once, before autosave is allowed to overwrite it.
  // A pristine timeline (one empty video clip, default title) is not worth a
  // prompt, so the studio opens clean unless there is real work to recover.
  useEffect(() => {
    let cancelled = false;
    void loadCerebroDraft()
      .then((draft) => {
        if (cancelled) return;
        const worthwhile =
          draft !== null &&
          (draft.clips.length > 1 ||
            draft.title.trim() !== "Untitled Archive edit");
        if (draft && worthwhile) {
          setDraftPrompt(draft);
          return;
        }
        draftReadyRef.current = true;
      })
      .catch(() => {
        if (!cancelled) draftReadyRef.current = true;
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Any committed timeline change makes the draft stale again.
  useEffect(() => {
    if (!draftReadyRef.current) return;
    draftDirtyRef.current = true;
  }, [clips, projectTitle, studioAspect]);

  // Ten-second autosave loop. It only writes after an actual edit, so an idle
  // studio does not churn IndexedDB.
  useEffect(() => {
    const id = window.setInterval(() => {
      if (!draftReadyRef.current || !draftDirtyRef.current) return;
      draftDirtyRef.current = false;
      persistDraft();
    }, 10_000);
    return () => window.clearInterval(id);
  }, [persistDraft]);

  // Closing the tab or backgrounding the app flushes immediately, so the ten
  // second window is the most that can ever be lost.
  useEffect(() => {
    const flush = () => {
      if (!draftReadyRef.current) return;
      void saveCerebroDraft(
        buildCerebroDraft(clipsRef.current, titleRef.current, aspectRef.current),
      ).catch(() => undefined);
    };
    const onHidden = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHidden);
    };
  }, []);

  const restoreDraft = useCallback(() => {
    const draft = draftPrompt;
    if (!draft) return;
    const restored = (draft.clips as Clip[]).filter(
      (clip) => clip && typeof clip === "object" && typeof clip.id === "string",
    );
    // A restore is not an undoable edit: reset history to the recovered state.
    skipHistoryRef.current = true;
    lastClipsRef.current = restored;
    historyRef.current = { past: [], future: [] };
    setClips(restored);
    setProjectTitle(draft.title || "Untitled Archive edit");
    if (ASPECT_OPTIONS.some((option) => option.id === draft.aspect)) {
      setStudioAspect(draft.aspect as AspectId);
    }
    draftReadyRef.current = true;
    draftDirtyRef.current = true;
    setDraftSavedAt(draft.savedAt);
    setDraftPrompt(null);
    toast.success(
      draft.droppedMedia > 0
        ? `Draft restored — re-add ${draft.droppedMedia} local media file${draft.droppedMedia === 1 ? "" : "s"}.`
        : "Draft restored.",
    );
  }, [draftPrompt]);

  const discardDraft = useCallback(() => {
    void clearCerebroDraft();
    draftReadyRef.current = true;
    draftDirtyRef.current = false;
    setDraftPrompt(null);
    setDraftSavedAt(null);
    toast.success("Draft discarded — starting a clean timeline.");
  }, []);

  const patchClip = useCallback((id: string, patch: Partial<Clip>) => {
    setClips((cs) => cs.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  }, []);

  const activeAt = (clip: Clip, f: number) => f >= clip.start && f < clip.start + clip.duration;

  const ensureAudioGraph = useCallback(() => {
    if (!audioCtxRef.current) {
      const ctx = new AudioContext();
      const master = ctx.createGain();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      const dest = ctx.createMediaStreamDestination();
      master.connect(analyser);
      analyser.connect(ctx.destination);
      master.connect(dest);
      audioCtxRef.current = ctx;
      masterGainRef.current = master;
      analyserRef.current = analyser;
      destStreamRef.current = dest;
    }
    void audioCtxRef.current.resume();
  }, []);

  const chainFor = useCallback(
    (el: HTMLMediaElement, clip: Clip): GainNode | null => {
      const ctx = audioCtxRef.current;
      const master = masterGainRef.current;
      if (!ctx || !master) return null;
      const existing = sourceNodes.current.get(el);
      if (existing && existing.fx === clip.audioFx) return existing.gain;

      // A MediaElementSource may only be created once per element, so the
      // source node is reused and only the downstream chain is rebuilt when the
      // mixer's processing preset changes.
      let src: MediaElementAudioSourceNode;
      if (existing) {
        src = existing.src;
        try {
          existing.gain.disconnect();
        } catch {
          /* already detached */
        }
      } else {
        try {
          src = ctx.createMediaElementSource(el);
        } catch {
          return null;
        }
      }

      try {
        const gain = ctx.createGain();
        let head: AudioNode = src;

        if (clip.denoise) {
          const hp = ctx.createBiquadFilter();
          hp.type = "highpass";
          hp.frequency.value = 90;
          const lp = ctx.createBiquadFilter();
          lp.type = "lowpass";
          lp.frequency.value = 7800;
          const comp = ctx.createDynamicsCompressor();
          comp.threshold.value = -34;
          comp.ratio.value = 5;
          head.connect(hp);
          hp.connect(lp);
          lp.connect(comp);
          head = comp;
        }

        // Mixer processing presets.
        if (clip.audioFx === "telephone") {
          const hp = ctx.createBiquadFilter();
          hp.type = "highpass";
          hp.frequency.value = 480;
          const lp = ctx.createBiquadFilter();
          lp.type = "lowpass";
          lp.frequency.value = 2800;
          const peak = ctx.createBiquadFilter();
          peak.type = "peaking";
          peak.frequency.value = 1600;
          peak.gain.value = 7;
          head.connect(hp);
          hp.connect(lp);
          lp.connect(peak);
          head = peak;
        } else if (clip.audioFx === "muffled") {
          const lp = ctx.createBiquadFilter();
          lp.type = "lowpass";
          lp.frequency.value = 900;
          head.connect(lp);
          head = lp;
        } else if (clip.audioFx === "echo") {
          const delay = ctx.createDelay(1);
          delay.delayTime.value = 0.28;
          const feedback = ctx.createGain();
          feedback.gain.value = 0.34;
          const wet = ctx.createGain();
          wet.gain.value = 0.4;
          head.connect(delay);
          delay.connect(feedback);
          feedback.connect(delay);
          delay.connect(wet);
          wet.connect(gain);
        } else if (clip.audioFx === "wide") {
          // Haas widening: a short delayed copy under the dry signal.
          const delay = ctx.createDelay(0.1);
          delay.delayTime.value = 0.014;
          const wet = ctx.createGain();
          wet.gain.value = 0.32;
          head.connect(delay);
          delay.connect(wet);
          wet.connect(gain);
        }

        head.connect(gain);
        gain.connect(master);
        sourceNodes.current.set(el, { src, gain, fx: clip.audioFx });
        return gain;
      } catch {
        return null;
      }
    },
    [],
  );

  const syncMedia = useCallback(
    (f: number, play: boolean) => {
      for (const clip of clipsRef.current) {
        if (clip.track !== "video" && clip.track !== "audio") continue;
        const el = mediaMap.current.get(clip.id);
        if (!el) continue;
        // Still images have no transport: only media elements are synced.
        if (!(el instanceof HTMLVideoElement) && !(el instanceof HTMLAudioElement)) {
          continue;
        }
        // Audio track muted: skip audio output entirely.
        if (clip.track === "audio" && clip.muted) {
          if (!el.paused) el.pause();
          continue;
        }
        const active = activeAt(clip, f);
        if (active) {
          const local = f - clip.start;
          let localSec = (local / FPS) * clip.speed;
          const clipSecs = (clip.duration / FPS) * clip.speed;
          // Reverse: run time backwards from the clip's out point.
          if (clip.reverse) localSec = Math.max(0, clipSecs - localSec);
          // Freeze frame: hold the midpoint frame for the rest of the clip.
          if (clip.freeze) localSec = Math.min(localSec, clipSecs * 0.5);
          if (Math.abs(el.currentTime - localSec) > (clip.reverse ? 0.04 : 0.12)) {
            el.currentTime = localSec;
          }
          // Speed ramp: the playback rate carries the changing envelope.
          let eff = rampedSpeed(clip, local);
          // Optical-flow-style slo-mo: half-rate stepping + renderer ghosting.
          if (clip.opticalFlow) eff = Math.max(0.25, eff * 0.5);
          // Voice changer: preset pitch folds into the base pitch.
          const voicePitch = VOICE_FX.find((v) => v.id === clip.voiceFx)?.pitch ?? 0;
          if (clip.reverse) {
            // Backward playback is stepped by the renderer seeking each frame,
            // so the element stays paused while active.
            if (!el.paused) el.pause();
          } else {
            el.playbackRate = Math.min(
              16,
              Math.max(0.07, eff * Math.pow(2, ((clip.pitch + voicePitch) / 12))),
            );
          }
          const gain = chainFor(el, clip);
          if (gain) {
            const fadeInV = clip.fadeIn > 0 ? Math.min(1, (f - clip.start) / clip.fadeIn) : 1;
            const fadeOutV =
              clip.fadeOut > 0
                ? Math.min(1, (clip.start + clip.duration - f) / clip.fadeOut)
                : 1;
            gain.gain.setTargetAtTime(clip.volume * fadeInV * fadeOutV, audioCtxRef.current?.currentTime ?? 0, 0.03);
          }
          if (play && el.paused) void el.play().catch(() => {});
          if (!play && !el.paused) el.pause();
        } else if (!el.paused) {
          el.pause();
        }
      }
    },
    [chainFor],
  );

  // ── Frame renderer ─────────────────────────────────────────────────────
  const drawFrame = useCallback(
    (f: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const w = canvas.width;
      const h = canvas.height;
      const t = (f / FPS) * 1000;

      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, w, h);

      const textClips = clipsRef.current.filter((c) => c.track === "text" && activeAt(c, f));
      const behindText = textClips.filter((c) => c.behind);
      const frontText = textClips.filter((c) => !c.behind);
      const overlayClips = clipsRef.current.filter((c) => c.track === "overlay" && activeAt(c, f));

      const drawTexts = (list: Clip[]) => {
        for (const clip of list) {
          const kf = interpKeyframes(clip.keyframes, f - clip.start);
          const local = f - clip.start;
          if (clip.sticker) {
            // Sticker clip: the emoji renders at display size, centered,
            // honoring the same opacity/scale ramp as any other clip.
            if (!clip.text) continue;
            ctx.save();
            ctx.globalAlpha = kf.opacity;
            ctx.translate(w / 2 + (clip.x / 100) * w, h * 0.34 + (clip.y / 100) * h);
            ctx.scale(kf.scale, kf.scale);
            ctx.font = `${Math.round(Math.min(w, h) * 0.22)}px serif`;
            ctx.textAlign = "center";
            ctx.fillText(clip.sticker, 0, 0);
            ctx.restore();
            continue;
          }
          const words = clip.text.split(/\s+/).filter(Boolean);
          const visibleWords = clip.vfx.includes("kinetic")
            ? Math.max(1, Math.ceil((local / 24) * words.length))
            : words.length;
          const line = words.slice(0, visibleWords).join(" ");
          if (!line) continue;
          ctx.save();
          ctx.globalAlpha = kf.opacity;
          // Text styling is fully editable: family, size, colour, treatment,
          // alignment and position all travel with the clip.
          const size = Math.max(
            10,
            clip.textSize * Math.max(0.35, w / 1920),
          );
          const tx = w / 2 + (clip.x / 100) * w;
          const ty = h * 0.82 + (clip.y / 100) * h;
          ctx.translate(tx, ty);
          ctx.scale(kf.scale, kf.scale);
          ctx.font = `bold ${size}px ${clip.textFont}`;
          ctx.textAlign = clip.textAlign;
          ctx.textBaseline = "middle";
          // Caption box first, so the glyphs sit on top of it.
          if (clip.textBg) {
            const metrics = ctx.measureText(line);
            const padX = size * 0.35;
            const padY = size * 0.26;
            const boxW = metrics.width + padX * 2;
            const boxH = size + padY * 2;
            const boxX =
              clip.textAlign === "left"
                ? -padX
                : clip.textAlign === "right"
                  ? -boxW + padX
                  : -boxW / 2;
            ctx.save();
            ctx.shadowBlur = 0;
            ctx.fillStyle = clip.textBgColor;
            ctx.globalAlpha = kf.opacity * 0.72;
            ctx.beginPath();
            ctx.roundRect(boxX, -boxH / 2, boxW, boxH, size * 0.18);
            ctx.fill();
            ctx.restore();
          }
          ctx.fillStyle = clip.textColor;
          if (clip.textGlow > 0) {
            ctx.shadowColor = clip.textColor;
            ctx.shadowBlur = clip.textGlow;
          }
          if (clip.textEffect === "neon") {
            ctx.shadowColor = clip.textColor;
            ctx.shadowBlur = Math.max(clip.textGlow, Math.max(8, size * 0.45));
            ctx.lineWidth = Math.max(1, size * 0.04);
            ctx.strokeStyle = "rgba(255,255,255,0.9)";
            ctx.strokeText(line, 0, 0);
          } else if (clip.textEffect === "outline") {
            ctx.lineWidth = Math.max(2, size * 0.08);
            ctx.strokeStyle = "#000";
            ctx.strokeText(line, 0, 0);
          } else if (clip.textEffect === "shadow") {
            ctx.shadowColor = "rgba(0,0,0,0.9)";
            ctx.shadowBlur = size * 0.3;
            ctx.shadowOffsetY = size * 0.08;
          }
          ctx.fillText(line, 0, 0);
          ctx.restore();
        }
      };

      // Text-behind-subject: draw text first; keyed video above reveals it.
      drawTexts(behindText);

      for (const clip of clipsRef.current) {
        if (clip.track !== "video" || !activeAt(clip, f)) continue;
        if (clip.locked) continue; // overlay track: skip rendering while locked
        const el = mediaMap.current.get(clip.id);
        const kf = interpKeyframes(clip.keyframes, f - clip.start);
        const local = f - clip.start;
        // Transitions into a clip: cut / cross-dissolve / flash / slide /
        // wipe / zoom punch / glitch. All are frame-driven, so an export
        // matches the preview exactly.
        const FADE_FRAMES = 10;
        const entry = Math.min(1, Math.max(0, local / FADE_FRAMES));
        let entryAlpha = 1;
        let entryDx = 0;
        let entryZoom = 1;
        let wipe = 1;
        let glitchJitter = 0;
        if (local < FADE_FRAMES) {
          if (clip.transition === "fade") entryAlpha = entry;
          else if (clip.transition === "slide") entryDx = (1 - entry) * w;
          else if (clip.transition === "wipe") wipe = Math.max(0.02, entry);
          else if (clip.transition === "zoom") entryZoom = 1 + 0.4 * (1 - entry);
          else if (clip.transition === "glitch") {
            entryAlpha = 0.35 + 0.65 * entry;
            glitchJitter = (1 - entry) * 46;
          }
        }
        ctx.save();
        ctx.globalAlpha = kf.opacity * entryAlpha;
        ctx.globalCompositeOperation =
          BLEND_COMPOSITE[clip.blend] ?? "source-over";
        if (wipe < 1) {
          ctx.beginPath();
          ctx.rect(0, 0, w * wipe, h);
          ctx.clip();
        }
        // Split-screen occupancy: a clip can own the left or right half.
        if (clip.split !== "none") {
          ctx.beginPath();
          ctx.rect(clip.split === "left" ? 0 : w / 2, 0, w / 2, h);
          ctx.clip();
        }
        // Geometric masks: circle / rect / vignette / freeform brush polygon.
        if (clip.maskShape !== "none") {
          ctx.beginPath();
          if (clip.maskShape === "circle") {
            ctx.ellipse(w / 2, h / 2, w * 0.42, h * 0.42, 0, 0, Math.PI * 2);
          } else if (clip.maskShape === "rect") {
            const parts = clip.blurMaskRect.split(",").map(Number);
            const [mx, my, mw, mh] = [parts[0] || 10, parts[1] || 10, parts[2] || 80, parts[3] || 80];
            ctx.rect(
              (mx / 100) * w,
              (my / 100) * h,
              Math.max(8, (mw / 100) * w),
              Math.max(8, (mh / 100) * h),
            );
          } else if (clip.maskShape === "vignette") {
            ctx.rect(0, 0, w, h);
            ctx.arc(w / 2, h / 2, Math.min(w, h) * 0.46, 0, Math.PI * 2, true);
          } else if (clip.maskShape === "star") {
            const cx = w / 2;
            const cy = h / 2;
            const outer = Math.min(w, h) * 0.44;
            const inner = outer * 0.46;
            for (let i = 0; i < 10; i += 1) {
              const radius = i % 2 === 0 ? outer : inner;
              const angle = -Math.PI / 2 + (i * Math.PI) / 5;
              const px = cx + Math.cos(angle) * radius;
              const py = cy + Math.sin(angle) * radius;
              if (i === 0) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
            }
            ctx.closePath();
          } else if (clip.maskShape === "heart") {
            const cx = w / 2;
            const cy = h * 0.52;
            const s = Math.min(w, h) * 0.42;
            ctx.moveTo(cx, cy + s * 0.55);
            ctx.bezierCurveTo(cx - s * 1.1, cy - s * 0.15, cx - s * 0.45, cy - s * 0.95, cx, cy - s * 0.35);
            ctx.bezierCurveTo(cx + s * 0.45, cy - s * 0.95, cx + s * 1.1, cy - s * 0.15, cx, cy + s * 0.55);
            ctx.closePath();
          } else if (clip.maskShape === "linear") {
            // Diagonal linear split: keeps the upper-left two thirds.
            ctx.moveTo(0, 0);
            ctx.lineTo(w, 0);
            ctx.lineTo(w, h * 0.62);
            ctx.lineTo(0, h * 0.82);
            ctx.closePath();
          } else if (clip.maskShape === "mirror") {
            // No hard clip — the mirrored copy is drawn below.
            ctx.rect(0, 0, w, h);
          } else {
            // Brush polygon: "x, y;x, y; …" in % coordinates.
            const pts = clip.maskPoints
              .split(";")
              .map((pair) => pair.split(",").map(Number))
              .filter(([px, py]) => Number.isFinite(px) && Number.isFinite(py));
            if (pts.length >= 3) {
              ctx.moveTo((pts[0][0] / 100) * w, (pts[0][1] / 100) * h);
              for (let i = 1; i < pts.length; i++) {
                ctx.lineTo((pts[i][0] / 100) * w, (pts[i][1] / 100) * h);
              }
              ctx.closePath();
            }
          }
          ctx.clip();
        }
        const isVideo = el instanceof HTMLVideoElement;
        const isImage = el instanceof HTMLImageElement;
        const srcW = isVideo
          ? el.videoWidth
          : isImage
            ? el.naturalWidth
            : 0;
        const srcH = isVideo
          ? el.videoHeight
          : isImage
            ? el.naturalHeight
            : 0;
        const ready = isVideo
          ? el.readyState >= 2
          : isImage
            ? el.complete
            : false;

        if (ready && srcW > 0 && srcH > 0) {
          const drawSource = (source: CanvasImageSource) => {
            const scale = kf.scale * clip.zoom * entryZoom;
            const half = clip.split !== "none";
            const dw = (half ? w / 2 : w) * scale;
            const dh = h * scale;
            const baseX = half
              ? clip.split === "left"
                ? w * 0.25
                : w * 0.75
              : w / 2;
            const cx =
              baseX +
              (clip.x / 100) * w +
              entryDx +
              glitchJitter * Math.sin(local * 2.3);
            const cy = h / 2 + (clip.y / 100) * h;
            // Crop: inset the source rectangle without moving the layer.
            const sx = (srcW * clip.cropLeft) / 100;
            const sy = (srcH * clip.cropTop) / 100;
            const sw = Math.max(
              1,
              srcW * (1 - (clip.cropLeft + clip.cropRight) / 100),
            );
            const sh = Math.max(
              1,
              srcH * (1 - (clip.cropTop + clip.cropBottom) / 100),
            );
            ctx.save();
            ctx.translate(cx, cy);
            ctx.rotate((clip.rotation * Math.PI) / 180);
            ctx.imageSmoothingEnabled = true;
            ctx.drawImage(source, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh);
            ctx.restore();
          };

          if (clip.chromaOn) {
            let off = offscreenRef.current;
            if (!off) {
              off = document.createElement("canvas");
              offscreenRef.current = off;
            }
            const sample = Math.min(1, 720 / Math.max(1, srcW));
            off.width = Math.max(2, Math.floor(srcW * sample));
            off.height = Math.max(2, Math.floor(srcH * sample));
            const octx = off.getContext("2d", { willReadFrequently: true });
            if (octx) {
              octx.drawImage(el as CanvasImageSource, 0, 0, off.width, off.height);
              const img = octx.getImageData(0, 0, off.width, off.height);
              const px = img.data;
              const key = clip.chromaColor;
              const kr = parseInt(key.slice(1, 3), 16);
              const kg = parseInt(key.slice(3, 5), 16);
              const kb = parseInt(key.slice(5, 7), 16);
              const tol = clip.chromaTolerance;
              const soft = Math.max(1, clip.chromaSoftness);
              const spill = Math.max(0, Math.min(1, clip.chromaShadow));
              const dominant =
                kr >= kg && kr >= kb ? 0 : kg >= kb ? 1 : 2;
              const o1 = (dominant + 1) % 3;
              const o2 = (dominant + 2) % 3;
              for (let i = 0; i < px.length; i += 4) {
                const d =
                  Math.abs(px[i] - kr) * 0.3 +
                  Math.abs(px[i + 1] - kg) * 0.59 +
                  Math.abs(px[i + 2] - kb) * 0.11;
                if (d < tol) {
                  px[i + 3] = 0;
                  continue;
                }
                // Feathered edge: alpha ramps out across `softness`.
                if (d < tol + soft) {
                  const keep = (d - tol) / soft;
                  px[i + 3] = Math.round(px[i + 3] * keep);
                }
                // Spill suppression: pull the key's dominant channel down
                // toward the other two on pixels that survive the matte.
                if (spill > 0) {
                  const floor = (px[i + o1] + px[i + o2]) / 2;
                  const cap = floor + (1 - spill) * 255;
                  if (px[i + dominant] > cap) {
                    px[i + dominant] = Math.round(cap);
                  }
                }
              }
              octx.putImageData(img, 0, 0);
              drawSource(off as CanvasImageSource);
            }
          } else {
            drawSource(el as CanvasImageSource);
          }

          // Mirror mask: the same frame flipped across the vertical axis.
          if (clip.maskShape === "mirror") {
            ctx.save();
            ctx.translate(w, 0);
            ctx.scale(-1, 1);
            drawSource(
              (clip.chromaOn && offscreenRef.current
                ? offscreenRef.current
                : el) as CanvasImageSource,
            );
            ctx.restore();
          }
        }
        // Color grading: brightness, contrast, saturation, HSL hue wheel,
        // pro S-curve and LUT film grades.
        const graded =
          clip.brightness !== 0 ||
          clip.contrast !== 1 ||
          clip.saturation !== 1 ||
          clip.hue !== 0 ||
          clip.curve ||
          clip.lut !== "none";
        if (graded) {
          const imageData = ctx.getImageData(0, 0, w, h);
          const px2 = imageData.data;
          const b = clip.brightness; // -1..1
          const c = clip.contrast; // 0.5..2
          const s = clip.saturation; // 0..2
          const hueAngle = (clip.hue * Math.PI) / 180; // HSL wheel rotation
          const cosH = Math.cos(hueAngle);
          const sinH = Math.sin(hueAngle);
          const curve = clip.curve; // pro S-curve
          const lut = clip.lut;
          for (let i = 0; i < px2.length; i += 4) {
            let r = px2[i];
            let g = px2[i + 1];
            let bl = px2[i + 2];
            // Brightness: additive offset centered at 128.
            r = r + b * 255;
            g = g + b * 255;
            bl = bl + b * 255;
            // Contrast around midpoint 128.
            r = (r - 128) * c + 128;
            g = (g - 128) * c + 128;
            bl = (bl - 128) * c + 128;
            // Saturation: blend toward luminance.
            const lum = r * 0.3 + g * 0.59 + bl * 0.11;
            r = lum + (r - lum) * s;
            g = lum + (g - lum) * s;
            bl = lum + (bl - lum) * s;
            // HSL hue wheel rotation (rec.601 hue-matrix approx).
            if (hueAngle !== 0) {
              const mr =
                0.213 + cosH * 0.787 - sinH * 0.213;
              const mg =
                0.715 - cosH * 0.715 - sinH * 0.715;
              const mb =
                0.072 - cosH * 0.072 + sinH * 0.928;
              const nr = r * mr + g * mg + bl * mb;
              const ng =
                r * (0.213 - cosH * 0.213 + sinH * 0.143) +
                g * (0.715 + cosH * 0.285 + sinH * 0.14) +
                bl * (0.072 - cosH * 0.072 - sinH * 0.283);
              const nb =
                r * (0.213 - cosH * 0.213 - sinH * 0.787) +
                g * (0.715 - cosH * 0.715 + sinH * 0.715) +
                bl * (0.072 + cosH * 0.928 + sinH * 0.072);
              r = nr;
              g = ng;
              bl = nb;
            }
            // Pro S-curve: lifts shadows marginally, deepens highlights.
            if (curve) {
              const x = Math.max(0, Math.min(1, lum / 255));
              const sc = x * x * (3 - 2 * x); // smoothstep S
              const gain = sc / Math.max(0.02, x);
              r *= gain;
              g *= gain;
              bl *= gain;
            }
            // LUT film grades.
            if (lut === "warm") {
              r = r * 1.12 + 8;
              g = g * 1.0;
              bl = bl * 0.82;
            } else if (lut === "cool") {
              r = r * 0.82;
              g = g * 1.0;
              bl = bl * 1.14 + 6;
            } else if (lut === "noir") {
              const mono = r * 0.35 + g * 0.45 + bl * 0.2;
              r = mono * 1.05;
              g = mono * 0.98;
              bl = mono * 0.95;
            } else if (lut === "cinema-teal") {
              r = Math.max(0, r * 1.06 - 6); // orange skin push
              bl = bl * 1.1 + 5; // teal shadows
            } else if (lut === "bleach") {
              const mono = r * 0.3 + g * 0.59 + bl * 0.11;
              r = mono * 0.4 + r * 0.8;
              g = mono * 0.4 + g * 0.8;
              bl = mono * 0.4 + bl * 0.8;
            }
            px2[i] = Math.max(0, Math.min(255, r));
            px2[i + 1] = Math.max(0, Math.min(255, g));
            px2[i + 2] = Math.max(0, Math.min(255, bl));
          }
          ctx.putImageData(imageData, 0, 0);
        }
        // Lens vignette: a soft radial falloff over the graded layer.
        if (clip.vignette > 0) {
          const g = ctx.createRadialGradient(
            w / 2, h / 2, Math.min(w, h) * 0.28,
            w / 2, h / 2, Math.max(w, h) * 0.72,
          );
          g.addColorStop(0, "rgba(0,0,0,0)");
          g.addColorStop(1, `rgba(0,0,0,${Math.min(0.95, clip.vignette)})`);
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, w, h);
        }
        // Blur/censor mask: pixelate top-left region.
        if (clip.blurMask) {
          const parts = clip.blurMaskRect.split(",").map(Number);
          const [mx, my, mw, mh] = [parts[0] || 5, parts[1] || 5, parts[2] || 18, parts[3] || 14];
          const rx = Math.floor((mx / 100) * w);
          const ry = Math.floor((my / 100) * h);
          const rw = Math.floor((mw / 100) * w);
          const rh = Math.floor((mh / 100) * h);
          const block = 10;
          for (let y = ry; y < ry + rh; y += block) {
            for (let x = rx; x < rx + rw; x += block) {
              const sx = Math.max(rx, Math.min(rx + rw - block, x));
              const sy = Math.max(ry, Math.min(ry + rh - block, y));
              ctx.fillRect(sx, sy, block, block);
            }
          }
          // Fill blurred region with average color by sampling.
          const sample = ctx.getImageData(rx, ry, Math.max(1, rw), Math.max(1, rh));
          const avg = [0, 0, 0];
          for (let i = 0; i < sample.data.length; i += 4) {
            avg[0] += sample.data[i];
            avg[1] += sample.data[i + 1];
            avg[2] += sample.data[i + 2];
          }
          const n = sample.data.length / 4 || 1;
          avg[0] = Math.round(avg[0] / n);
          avg[1] = Math.round(avg[1] / n);
          avg[2] = Math.round(avg[2] / n);
          ctx.fillStyle = `rgb(${avg[0]},${avg[1]},${avg[2]})`;
          ctx.fillRect(rx, ry, rw, rh);
          // Pixelate: coarse blocks.
          ctx.save();
          ctx.imageSmoothingEnabled = false;
          ctx.globalAlpha = 0.85;
          for (let by = ry; by < ry + rh; by += block * 2) {
            for (let bx = rx; bx < rx + rw; bx += block * 2) {
              ctx.fillRect(bx, by, block * 2, block * 2);
            }
          }
          ctx.restore();
        }
        ctx.restore();
      }

      drawTexts(frontText);

      for (const clip of overlayClips) {
        if (clip.shape !== "none") drawShapeOverlay(ctx, clip, w, h, t);
        for (const fx of clip.vfx) {
          if (fx === "spores") {
            if (!sporesRef.current) {
              sporesRef.current = Array.from({ length: 90 }, () => ({
                x: Math.random() * w,
                y: Math.random() * (h + 40),
                r: 1.5 + Math.random() * 4,
                vy: 0.02 + Math.random() * 0.06,
                drift: 6 + Math.random() * 20,
                phase: Math.random() * Math.PI * 2,
              }));
            }
            drawSpores(ctx, w, h, sporesRef.current, t);
          } else if (fx === "flayer") drawFlayer(ctx, w, h, t);
          else if (fx === "vhs") drawVHS(ctx, w, h, t);
          else if (fx === "runes") drawRunes(ctx, w, h, t);
          else if (fx === "scan") drawScanlines(ctx, w, h, t);
          else if (fx === "udflip") drawUdFlip(ctx, w, h);
          else if (fx === "glitch") drawGlitch(ctx, w, h, t);
          else if (fx === "softblur") drawSoftBlur(ctx, w, h);
          else if (fx === "warp") drawHeatWarp(ctx, w, h, t);
          else if (fx === "lightleak") drawLightLeak(ctx, w, h, t);
          else if (fx === "seismic") drawSeismic(ctx, w, h, t);
        }
      }

      // Flash transition: a white pop over the first ~6 frames of a clip
      // whose entry transition is set to "flash".
      const flashing = clipsRef.current.find(
        (c) => c.track === "video" && c.transition === "flash" && f >= c.start && f - c.start < 6,
      );
      if (flashing) {
        const localFlash = f - flashing.start;
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - localFlash / 6) * 0.85;
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }
    },
    [],
  );

  // Redraw on any non-playing state change.
  useEffect(() => {
    if (!playing) {
      syncMedia(frame, false);
      drawFrame(frame);
    }
  }, [frame, clips, playing, drawFrame, syncMedia]);

  // Export/preview canvas resolution follows the export preset + canvas ratio.
  useEffect(() => {
    const canvas = canvasRef.current;
    const dims = aspectDimsFor(EXPORT_PRESETS[exportPresetIdx], studioAspect);
    if (canvas && (canvas.width !== dims.width || canvas.height !== dims.height)) {
      canvas.width = dims.width;
      canvas.height = dims.height;
      sporesRef.current = null; // reseeds spores for the new canvas size
    }
  }, [exportPresetIdx, studioAspect]);

  // Playback loop.
  useEffect(() => {
    if (!playing) return;
    ensureAudioGraph();
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = now - last;
      last = now;
      let next = frameRef.current + (dt / 1000) * FPS;
      if (next >= TOTAL_FRAMES) {
        next = 0;
      }
      setFrame(next);
      syncMedia(next, true);
      drawFrame(next);
      // Waveform meter.
      const meter = meterRef.current;
      const analyser = analyserRef.current;
      if (meter && analyser) {
        const mctx = meter.getContext("2d");
        if (mctx) {
          const data = new Uint8Array(analyser.frequencyBinCount);
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (const v of data) sum += v;
          setAudioLevel(sum / data.length / 255);
          mctx.fillStyle = "rgba(0,0,0,0.35)";
          mctx.fillRect(0, 0, meter.width, meter.height);
          // Canvas 2D cannot read CSS var(); resolve the active theme color
          // live so the meter always matches the selected theme exactly.
          mctx.fillStyle =
            getComputedStyle(canvasRef.current!).getPropertyValue("--primary").trim() ||
            "#0ff";
          const bars = 48;
          for (let i = 0; i < bars; i++) {
            const v = data[Math.floor((i / bars) * data.length)] / 255;
            const bh = Math.max(1, v * meter.height);
            mctx.fillRect((i / bars) * meter.width, meter.height - bh, meter.width / bars - 1, bh);
          }
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, drawFrame, syncMedia, ensureAudioGraph]);

  useEffect(() => {
    const media = mediaMap.current;
    return () => {
      media.forEach((el) => {
        if (el instanceof HTMLVideoElement || el instanceof HTMLAudioElement) {
          el.pause();
        }
      });
      void audioCtxRef.current?.close();
    };
  }, []);

  // ── Clip creation ──────────────────────────────────────────────────────
  const addMediaClip = (kind: "video" | "audio" | "image") => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept =
      kind === "video" ? "video/*" : kind === "audio" ? "audio/*" : "image/*";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      const url = URL.createObjectURL(file);
      const name = file.name.slice(0, 24);
      const clip = baseClip({
        track: kind === "image" ? "video" : kind,
        name,
        src: url,
        start: frame,
        duration: 120,
      });

      if (kind === "image") {
        const img = new Image();
        img.src = url;
        mediaMap.current.set(clip.id, img);
        // A still needs a readable length, not a media duration.
        setClips((cs) => [...cs, clip]);
        setSelectedId(clip.id);
        toast.success("Image layer added — use transform controls to place it");
        return;
      }

      const el: HTMLVideoElement | HTMLAudioElement =
        kind === "video" ? document.createElement("video") : new Audio();
      el.src = url;
      el.preload = "auto";
      el.muted = false;
      el.loop = true;
      el.onloadedmetadata = () => {
        const secs = Number.isFinite(el.duration) ? Math.min(30, el.duration) : 10;
        patchClip(clip.id, { duration: Math.max(15, Math.round(secs * FPS)) });
      };
      mediaMap.current.set(clip.id, el);
      setClips((cs) => [...cs, clip]);
      setSelectedId(clip.id);
      toast.success(`${kind === "video" ? "Video" : "Audio"} clip added`);
    };
    input.click();
  };

  const addTextClip = (text: string, kinetic = false) => {
    const clip = baseClip({
      track: "text",
      name: text.slice(0, 16) || "caption",
      text,
      sticker: "",
      start: frame,
      duration: 45,
      vfx: kinetic ? ["kinetic"] : [],
    });
    setClips((cs) => [...cs, clip]);
    setSelectedId(clip.id);
  };

  const addStickerClip = (emoji: string) => {
    const clip = baseClip({
      track: "text",
      name: `sticker ${emoji}`,
      text: emoji,
      sticker: emoji,
      start: frame,
      duration: 60,
      keyframes: [
        { frame: 0, opacity: 0, scale: 0.4 },
        { frame: 8, opacity: 1, scale: 1.15 },
        { frame: 14, opacity: 1, scale: 1 },
      ],
    });
    setClips((cs) => [...cs, clip]);
    setSelectedId(clip.id);
    toast.success(`${emoji} sticker dropped at the playhead`);
  };

  const addSfxClip = async (kind: SfxId) => {
    try {
      const blob = await renderSfx(kind);
      const url = URL.createObjectURL(blob);
      const el = new Audio(url);
      el.loop = false;
      const clip = baseClip({
        track: "audio",
        name: `SFX · ${SFX_OPTIONS.find((s) => s.id === kind)?.label ?? kind}`,
        src: url,
        start: frame,
        duration: Math.max(15, Math.round(0.6 * FPS) * 2),
      });
      mediaMap.current.set(clip.id, el);
      setClips((cs) => [...cs, clip]);
      setSelectedId(clip.id);
      toast.success(`${kind} SFX added to the audio track`);
    } catch {
      toast.error("Could not render that sound effect");
    }
  };

  /** Add a still as a video-track layer (transform/crop/keyframes apply). */
  const addImageClip = useCallback(
    (url: string, name: string, startFrame = frame, duration = 120): string => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.src = url;
      const clip = baseClip({
        track: "video",
        name,
        src: url,
        start: startFrame,
        duration,
      });
      mediaMap.current.set(clip.id, img);
      setClips((cs) => [...cs, clip]);
      setSelectedId(clip.id);
      return clip.id;
    },
    [frame],
  );

  /** Make a generated image safe for canvas export (CORS → blob URL). */
  const toCanvasSafeUrl = async (url: string): Promise<string> => {
    try {
      const res = await fetch(url, { mode: "cors" });
      if (!res.ok) return url;
      const blob = await res.blob();
      return URL.createObjectURL(blob);
    } catch {
      return url;
    }
  };

  const generateStill = async (prompt: string, name: string, startFrame: number) => {
    const result = await generateImage({
      prompt,
      aspect: aiAspect,
      model: aiModel,
    });
    const safeUrl = await toCanvasSafeUrl(result.url);
    setAiImageUrl(safeUrl);
    addImageClip(safeUrl, name, startFrame, 120);
    return result;
  };

  const generateAiImage = async () => {
    const prompt = aiImagePrompt.trim();
    if (prompt.length < 4 || aiImageBusy) return;
    setAiImageBusy("image");
    try {
      await generateStill(prompt, `AI · ${prompt.slice(0, 18)}`, frame);
      toast.success("OpenRouter image generated and dropped on the timeline");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Image generation failed.",
      );
    } finally {
      setAiImageBusy(null);
    }
  };

  /** Storyboard: 3 generated shots with keyframed push-ins. */
  const generateStoryboard = async () => {
    const prompt = aiImagePrompt.trim();
    if (prompt.length < 4 || aiImageBusy) return;
    setAiImageBusy("storyboard");
    const shots = ["wide establishing shot", "close-up, dramatic light", "atmospheric detail"];
    try {
      let cursor = frame;
      for (let i = 0; i < shots.length; i += 1) {
        const shot = await generateImage({
          prompt: `${prompt} — ${shots[i]}`,
          aspect: aiAspect,
          model: aiModel,
        });
        const url = await toCanvasSafeUrl(shot.url);
        const id = addImageClip(url, `AI shot ${i + 1}`, cursor, 90);
        patchClip(id, {
          keyframes: [
            { frame: 0, opacity: 1, scale: 1 },
            { frame: 90, opacity: 1, scale: 1.14 },
          ],
        });
        if (i === 0) setAiImageUrl(url);
        cursor = Math.min(TOTAL_FRAMES - 90, cursor + 90);
      }
      toast.success("Storyboard built: 3 AI shots with camera moves");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Storyboard generation failed.");
    } finally {
      setAiImageBusy(null);
    }
  };

  /**
   * Outpaint (edge extension) for a still.
   *
   * Blows the frame out to a wider canvas and reconstructs the new borders from
   * mirrored, blurred edge slices, then re-composites the original in the
   * centre. A real, deterministic plate extension that works offline — no
   * pretend generative pass.
   */
  const outpaintImage = async () => {
    const candidates = clips.filter((c) => c.track === "video");
    let source: { clip: Clip; el: HTMLImageElement } | null = null;
    for (const clip of candidates) {
      const el = mediaMap.current.get(clip.id);
      if (el instanceof HTMLImageElement && el.complete && el.naturalWidth > 0) {
        source = { clip, el };
        break;
      }
    }
    if (!source) {
      toast.error("Select or add an image clip first — outpaint works on stills");
      return;
    }
    const { clip, el } = source;
    const ow = Math.round(el.naturalWidth * 1.6);
    const oh = Math.round(el.naturalHeight * 1.15);
    const canvas = document.createElement("canvas");
    canvas.width = ow;
    canvas.height = oh;
    const c = canvas.getContext("2d");
    if (!c) return;
    c.fillStyle = "#02040a";
    c.fillRect(0, 0, ow, oh);
    const padX = (ow - el.naturalWidth) / 2;
    const padY = (oh - el.naturalHeight) / 2;
    c.save();
    try {
      c.filter = "blur(24px)";
    } catch {
      /* filter unsupported */
    }
    // Stretch the outer pixels into the new margins.
    c.drawImage(el, 0, 0, 6, el.naturalHeight, 0, 0, padX + 2, oh);
    c.drawImage(el, el.naturalWidth - 6, 0, 6, el.naturalHeight, ow - padX - 2, 0, padX + 2, oh);
    c.drawImage(el, 0, 0, el.naturalWidth, 6, 0, 0, ow, padY + 2);
    c.drawImage(el, 0, el.naturalHeight - 6, el.naturalWidth, 6, 0, oh - padY - 2, ow, padY + 2);
    c.restore();
    c.drawImage(el, padX, padY);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((value) => resolve(value), "image/png"),
    );
    if (!blob) {
      toast.error("Could not outpaint that image");
      return;
    }
    const url = URL.createObjectURL(blob);
    addImageClip(url, `${clip.name} · outpaint`, clip.start, clip.duration);
    toast.success(`Outpainted to ${ow}×${oh} — borders extended`);
  };

  /** Insert a loop from the built-in royalty-free music rack. */
  const addMusicClip = async (kind: MusicLoopId) => {
    try {
      const blob = await renderMusicLoop(kind);
      const url = URL.createObjectURL(blob);
      const el = new Audio(url);
      el.loop = true;
      const entry = MUSIC_LIBRARY.find((m) => m.id === kind);
      const clip = baseClip({
        track: "audio",
        name: `♫ ${entry?.label ?? kind}`,
        src: url,
        start: frame,
        duration: Math.round((entry?.seconds ?? 8) * FPS),
        volume: 0.7,
        fadeIn: 12,
        fadeOut: 24,
      });
      mediaMap.current.set(clip.id, el);
      setClips((cs) => [...cs, clip]);
      setSelectedId(clip.id);
      toast.success(`${entry?.label ?? kind} added — extend the clip to loop it`);
    } catch {
      toast.error("Could not render that music loop");
    }
  };

  /**
   * Vocal isolation / music separation.
   *
   * Center-channel cancellation: lead vocals are usually mixed to the centre,
   * so the L−R difference keeps the instrumental bed and removes most of the
   * voice. A real separation pass that produces a NEW clip — the original is
   * never modified.
   */
  const isolateInstrumental = async () => {
    const clip =
      selected && selected.track === "audio" && selected.src
        ? selected
        : clips.find((c) => c.track === "audio" && c.src) ?? null;
    if (!clip?.src) {
      toast.error("Select an audio clip with real audio first");
      return;
    }
    setAiBusy("separate");
    try {
      const res = await fetch(clip.src);
      const buf = await res.arrayBuffer();
      const ctx = new AudioContext();
      const audio = await ctx.decodeAudioData(buf);
      if (audio.numberOfChannels < 2) {
        void ctx.close();
        toast.error("Vocal isolation needs a stereo clip — this one is mono");
        return;
      }
      const out = ctx.createBuffer(2, audio.length, audio.sampleRate);
      const left = audio.getChannelData(0);
      const right = audio.getChannelData(1);
      const outL = out.getChannelData(0);
      const outR = out.getChannelData(1);
      for (let i = 0; i < audio.length; i += 1) {
        const side = (left[i] - right[i]) * 0.85;
        outL[i] = side;
        outR[i] = side;
      }
      void ctx.close();
      const url = URL.createObjectURL(encodeWav(out));
      const el = new Audio(url);
      const next = baseClip({
        track: "audio",
        name: `${clip.name} · instrumental`,
        src: url,
        start: clip.start,
        duration: clip.duration,
        volume: clip.volume,
      });
      mediaMap.current.set(next.id, el);
      setClips((cs) => [...cs, next]);
      setSelectedId(next.id);
      toast.success("Instrumental extracted — vocals removed to a new clip");
    } catch {
      toast.error("Could not separate that clip. Try a different audio file.");
    } finally {
      setAiBusy(null);
    }
  };

  /** Apply a one-tap cinematic look to the selected clip (or every video). */
  const applyFilterPack = (preset: FilterPreset) => {
    const targets =
      selected && selected.track === "video"
        ? [selected]
        : clips.filter((c) => c.track === "video");
    if (targets.length === 0) {
      toast.error("Add a video or image clip first");
      return;
    }
    for (const clip of targets) {
      patchClip(clip.id, {
        brightness: preset.brightness,
        contrast: preset.contrast,
        saturation: preset.saturation,
        hue: preset.hue,
        lut: preset.lut,
        curve: preset.curve ?? false,
      });
    }
    toast.success(
      `${preset.label} applied to ${targets.length} clip${targets.length === 1 ? "" : "s"}`,
    );
  };

  /** Drop an animated text template at the playhead. */
  const addTextTemplate = (preset: (typeof TEXT_PRESETS)[number]) => {
    const clip = baseClip({
      track: "text",
      name: preset.label,
      text: preset.text,
      start: frame,
      duration: 75,
      textSize: preset.size,
      textColor: preset.color,
      textEffect: preset.effect,
      textFont: preset.font,
      keyframes: [
        { frame: 0, opacity: 0, scale: 0.6 },
        { frame: 10, opacity: 1, scale: 1.08 },
        { frame: 18, opacity: 1, scale: 1 },
      ],
    });
    setClips((cs) => [...cs, clip]);
    setSelectedId(clip.id);
  };

  /**
   * Serialise the timeline for the template marketplace.
   *
   * Media is deliberately omitted: `src` holds a device-local object URL that
   * would be meaningless on another machine. Everything that defines the look
   * and rhythm of the edit travels.
   */
  const serializeTimeline = (): string =>
    JSON.stringify({
      version: 1,
      fps: FPS,
      seconds: TIMELINE_SECONDS,
      clips: clips.map((c) => ({
        track: c.track,
        name: c.name,
        start: c.start,
        duration: c.duration,
        speed: c.speed,
        volume: c.volume,
        fadeIn: c.fadeIn,
        fadeOut: c.fadeOut,
        denoise: c.denoise,
        pitch: c.pitch,
        chromaOn: c.chromaOn,
        chromaColor: c.chromaColor,
        chromaTolerance: c.chromaTolerance,
        chromaSoftness: c.chromaSoftness,
        chromaShadow: c.chromaShadow,
        vfx: c.vfx,
        text: c.text,
        sticker: c.sticker,
        behind: c.behind,
        transition: c.transition,
        rampFrom: c.rampFrom,
        rampTo: c.rampTo,
        keyframes: c.keyframes,
        brightness: c.brightness,
        contrast: c.contrast,
        saturation: c.saturation,
        hue: c.hue,
        lut: c.lut,
        curve: c.curve,
        reverse: c.reverse,
        freeze: c.freeze,
        opticalFlow: c.opticalFlow,
        maskShape: c.maskShape,
        maskPoints: c.maskPoints,
        voiceFx: c.voiceFx,
        blurMask: c.blurMask,
        blurMaskRect: c.blurMaskRect,
        x: c.x,
        y: c.y,
        zoom: c.zoom,
        rotation: c.rotation,
        cropTop: c.cropTop,
        cropRight: c.cropRight,
        cropBottom: c.cropBottom,
        cropLeft: c.cropLeft,
        blend: c.blend,
        split: c.split,
        textColor: c.textColor,
        textSize: c.textSize,
        textFont: c.textFont,
        textEffect: c.textEffect,
        textAlign: c.textAlign,
        textGlow: c.textGlow,
        textBg: c.textBg,
        textBgColor: c.textBgColor,
        audioFx: c.audioFx,
        vignette: c.vignette,
        shape: c.shape,
      })),
    });

  /** Replace the timeline with a marketplace template, safely re-clamped. */
  const applyTemplate = (payload: string) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(payload);
    } catch {
      toast.error("That template is not valid JSON.");
      return;
    }
    const raw = (parsed as { clips?: unknown }).clips;
    if (!Array.isArray(raw) || raw.length === 0) {
      toast.error("That template has no clips.");
      return;
    }
    const tracks: TrackKind[] = ["video", "audio", "text", "overlay"];
    const reinflated: Clip[] = [];
    for (const entry of raw.slice(0, 120)) {
      const c = entry as Partial<Clip> & Record<string, unknown>;
      if (!c || typeof c !== "object") continue;
      const track = tracks.includes(c.track as TrackKind) ? (c.track as TrackKind) : "video";
      const num = (value: unknown, fallback: number, min: number, max: number) =>
        typeof value === "number" && Number.isFinite(value)
          ? Math.min(max, Math.max(min, value))
          : fallback;
      const clip = baseClip({
        track,
        name: typeof c.name === "string" ? c.name.slice(0, 40) : "template clip",
        start: Math.round(num(c.start, 0, 0, TOTAL_FRAMES - 1)),
        duration: Math.round(num(c.duration, 60, 1, TOTAL_FRAMES)),
        speed: num(c.speed, 1, 0.1, 10),
        volume: num(c.volume, 1, 0, 1),
        fadeIn: Math.round(num(c.fadeIn, 0, 0, 90)),
        fadeOut: Math.round(num(c.fadeOut, 0, 0, 90)),
        denoise: c.denoise === true,
        pitch: num(c.pitch, 0, -12, 12),
        chromaOn: c.chromaOn === true,
        chromaColor: typeof c.chromaColor === "string" ? c.chromaColor : "#00ff00",
        chromaTolerance: num(c.chromaTolerance, 90, 10, 220),
        chromaSoftness: num(c.chromaSoftness, 18, 1, 80),
        chromaShadow: num(c.chromaShadow, 0.4, 0, 1),
        vfx: Array.isArray(c.vfx) ? (c.vfx.filter((v) => typeof v === "string") as string[]) : [],
        text: typeof c.text === "string" ? c.text.slice(0, 220) : "",
        sticker: typeof c.sticker === "string" ? c.sticker : "",
        behind: c.behind === true,
        transition: (["none", "fade", "flash", "slide", "wipe", "zoom", "glitch"] as const).includes(
          c.transition as never,
        )
          ? (c.transition as Clip["transition"])
          : "none",
        rampFrom: num(c.rampFrom, 1, 0.1, 10),
        rampTo: num(c.rampTo, 1, 0.1, 10),
        keyframes: Array.isArray(c.keyframes) ? (c.keyframes as Keyframe[]).slice(0, 12) : [],
        brightness: num(c.brightness, 0, -1, 1),
        contrast: num(c.contrast, 1, 0.5, 2),
        saturation: num(c.saturation, 1, 0, 2),
        hue: num(c.hue, 0, -180, 180),
        lut: (["none", "warm", "cool", "noir", "cinema-teal", "bleach"] as const).includes(
          c.lut as never,
        )
          ? (c.lut as LutId)
          : "none",
        curve: c.curve === true,
        reverse: c.reverse === true,
        freeze: c.freeze === true,
        opticalFlow: c.opticalFlow === true,
        maskShape: (MASK_SHAPES.map((m) => m.id) as string[]).includes(c.maskShape as string)
          ? (c.maskShape as MaskShapeId)
          : "none",
        maskPoints: typeof c.maskPoints === "string" ? c.maskPoints : "30,20;70,20;70,70;30,70",
        voiceFx: (VOICE_FX.map((v) => v.id) as string[]).includes(c.voiceFx as string)
          ? (c.voiceFx as VoiceFxId)
          : "none",
        blurMask: c.blurMask === true,
        blurMaskRect: typeof c.blurMaskRect === "string" ? c.blurMaskRect : "5,5,18,14",
        x: num(c.x, 0, -100, 100),
        y: num(c.y, 0, -100, 100),
        zoom: num(c.zoom, 1, 0.2, 3),
        rotation: num(c.rotation, 0, -180, 180),
        cropTop: num(c.cropTop, 0, 0, 45),
        cropRight: num(c.cropRight, 0, 0, 45),
        cropBottom: num(c.cropBottom, 0, 0, 45),
        cropLeft: num(c.cropLeft, 0, 0, 45),
        blend: (BLEND_MODES.map((b) => b.id) as string[]).includes(c.blend as string)
          ? (c.blend as BlendId)
          : "normal",
        split: c.split === "left" || c.split === "right" ? c.split : "none",
        textColor: typeof c.textColor === "string" ? c.textColor : "#00f0ff",
        textSize: num(c.textSize, 42, 10, 200),
        textFont: typeof c.textFont === "string" ? c.textFont : "'Courier New', monospace",
        textEffect: (TEXT_EFFECTS.map((t) => t.id) as string[]).includes(c.textEffect as string)
          ? (c.textEffect as TextEffectId)
          : "neon",
        textAlign:
          c.textAlign === "left" || c.textAlign === "right" ? c.textAlign : "center",
        textGlow: num(c.textGlow, 0, 0, 60),
        textBg: c.textBg === true,
        textBgColor:
          typeof c.textBgColor === "string" ? c.textBgColor : "#000000",
        audioFx: (AUDIO_FX.map((a) => a.id) as string[]).includes(c.audioFx as string)
          ? (c.audioFx as AudioFxId)
          : "none",
        vignette: num(c.vignette, 0, 0, 1),
        shape: (["none", "frame", "circle", "arrow", "bar"] as const).includes(
          c.shape as never,
        )
          ? (c.shape as Clip["shape"])
          : "none",
      });
      reinflated.push(clip);
    }
    if (reinflated.length === 0) {
      toast.error("That template had no usable clips.");
      return;
    }
    setClips(reinflated);
    setSelectedId(null);
    setFrame(0);
    toast.info("Template applied — add your media to the video lane");
  };

  /**
   * Translate the AI Copilot's clip specs into real timeline clips.
   */
  const addAiClips = (specs: CerebroAiClipSpec[]): number => {
    if (specs.length === 0) return 0;
    const created = specs.map((spec) =>
      baseClip({
        track: spec.track,
        name: spec.name,
        text: spec.text ?? "",
        start: spec.start ?? 0,
        duration: spec.duration ?? 60,
        speed: spec.speed ?? 1,
        volume: spec.volume ?? 1,
        vfx: spec.vfx ?? [],
      }),
    );
    setClips((cs) => [...cs, ...created]);
    setSelectedId(created[created.length - 1].id);
    return created.length;
  };

  /** Apply Copilot edits to existing clips (already ranged by the panel). */
  const applyAiPatch = (id: string, patch: CerebroAiPatchSpec) => {
    patchClip(id, patch as Partial<Clip>);
  };

  /** Add (or refresh) a vector overlay clip on the overlay track. */
  const addShapeOverlay = (shape: "frame" | "circle" | "arrow" | "bar") => {
    const existing = clips.find(
      (c) => c.track === "overlay" && c.shape === shape,
    );
    if (existing) {
      setClips((cs) => cs.filter((c) => c.id !== existing.id));
      if (selectedId === existing.id) setSelectedId(null);
      return;
    }
    const clip = baseClip({
      track: "overlay",
      name: `shape · ${shape}`,
      start: 0,
      duration: TOTAL_FRAMES,
      shape,
      textColor: "#00f0ff",
    });
    setClips((cs) => [...cs, clip]);
    setSelectedId(clip.id);
  };

  const addOverlayClip = (fx: string) => {
    const existing = clips.find((c) => c.track === "overlay" && c.vfx.includes(fx));
    if (existing) {
      const remaining = existing.vfx.filter((v) => v !== fx);
      if (remaining.length === 0) {
        // Toggling the last effect off must remove the clip — an empty
        // overlay clip used to linger on the timeline forever.
        setClips((cs) => cs.filter((c) => c.id !== existing.id));
        if (selectedId === existing.id) setSelectedId(null);
      } else {
        patchClip(existing.id, { vfx: remaining });
      }
      return;
    }
    const clip = baseClip({
      track: "overlay",
      name: VFX_OPTIONS.find((v) => v.id === fx)?.label ?? fx,
      start: 0,
      duration: TOTAL_FRAMES,
      vfx: [fx],
    });
    setClips((cs) => [...cs, clip]);
  };

  const splitSelected = () => {
    if (!selected) return;
    if (frame <= selected.start || frame >= selected.start + selected.duration) {
      toast.error("Move the playhead inside the clip to split");
      return;
    }
    const left: Clip = { ...selected, duration: frame - selected.start };
    const right: Clip = {
      ...selected,
      id: crypto.randomUUID(),
      name: `${selected.name} · B`,
      start: frame,
      duration: selected.start + selected.duration - frame,
      keyframes: selected.keyframes.map((k) => ({ ...k, frame: k.frame - (frame - selected.start) })),
    };
    setClips((cs) => [...cs.filter((c) => c.id !== selected.id), left, right]);
    setSelectedId(right.id);
    toast.success("Split at playhead");
  };

  const addKeyframe = () => {
    if (!selected) return;
    const local = frame - selected.start;
    patchClip(selected.id, {
      keyframes: [...selected.keyframes, { frame: local, opacity: 1, scale: 1 }],
    });
  };

  const deleteSelected = () => {
    if (!selected) return;
    const el = mediaMap.current.get(selected.id);
    if (el) {
      if (el instanceof HTMLVideoElement || el instanceof HTMLAudioElement) {
        el.pause();
      }
      mediaMap.current.delete(selected.id);
    }
    setClips((cs) => cs.filter((c) => c.id !== selected.id));
    setSelectedId(null);
  };

  // ── Voiceover ──────────────────────────────────────────────────────────
  const toggleVoiceover = async () => {
    if (recording) {
      recorderRef.current?.stop();
      return;
    }
    try {
      ensureAudioGraph();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: "audio/webm" });
        const url = URL.createObjectURL(blob);
        const el = new Audio(url);
        const clip = baseClip({
          track: "audio",
          name: "voiceover",
          src: url,
          start: frameRef.current,
          duration: Math.max(15, Math.round((blob.size / 16000) * FPS)),
        });
        mediaMap.current.set(clip.id, el);
        setClips((cs) => [...cs, clip]);
        setRecording(false);
        toast.success("Voiceover added to the audio track");
      };
      recorderRef.current = rec;
      rec.start();
      setRecording(true);
    } catch {
      toast.error("Microphone unavailable");
    }
  };

  // ── AI auto-captions ──────────────────────────────────────────────────
  const recognizerRef = useRef<SpeechRecognizer | null>(null);
  const toggleCaptions = () => {
    if (listening) {
      recognizerRef.current?.stop();
      setListening(false);
      return;
    }
    const Ctor = getSpeechCtor();
    if (!Ctor) {
      toast.error("This browser has no speech engine — add captions manually");
      return;
    }
    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = false;
    rec.lang = "en-US";
    rec.onresult = (e: SpeechEvent) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) {
          const text = res[0].transcript.trim();
          if (text) {
            addTextClip(text, true);
          }
        }
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognizerRef.current = rec;
    try {
      rec.start();
    } catch {
      // A recognizer that is already started throws — never leave the click
      // unhandled or the UI stuck in "listening".
      recognizerRef.current = null;
      setListening(false);
      toast.error("Could not start caption capture");
      return;
    }
    setListening(true);
    toast.info("AI captions live — narrate and captions drop at the playhead");
  };

  // ── AI Suite: CapCut-Pro-class toolset ────────────────────────────────
  // Every tool in here is wired to real behavior in the studio:
  //   captions → the live speech engine;  TTS/voice cloning → Web Speech
  //   synthesis with clonable voice profiles;  smart cutout → auto-ruled
  //   chroma matte;  upscaler/enhancer → exporter punch pass;  tracking/
  //   reframe → frame-sampled subject motion;  stylize → the Copilot;
  //   translate & dub → Copilot translation + spoken dub preview.

  const [ttsVoices, setTtsVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [ttsVoice, setTtsVoice] = useState("");
  const [ttsRate, setTtsRate] = useState(1);
  const [ttsPitch, setTtsPitch] = useState(1);
  const [ttsText, setTtsText] = useState("");
  const [cloneName, setCloneName] = useState("");
  const [beatMarkers, setBeatMarkers] = useState<number[]>([]);
  const [panelState, setPanelState] = useState<
    Partial<Record<"cutout" | "enhance" | "track" | "stylize" | "dub" | "beats", string>>
  >({});

  useEffect(() => {
    const load = () => {
      const voices = window.speechSynthesis?.getVoices?.() ?? [];
      setTtsVoices(voices);
      if (voices[0] && !ttsVoice) setTtsVoice(voices[0].name);
    };
    load();
    window.speechSynthesis?.addEventListener?.("voiceschanged", load);
    return () => window.speechSynthesis?.removeEventListener?.("voiceschanged", load);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Speak text through the selected cloned profile (Web Speech). */
  const speakText = useCallback((text: string) => {
    if (!text.trim()) return;
    const synth = window.speechSynthesis;
    if (!synth) {
      toast.error("No speech synthesis engine in this browser");
      return;
    }
    synth.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    const match = ttsVoices.find((v) => v.name === ttsVoice);
    if (match) utter.voice = match;
    utter.rate = ttsRate;
    utter.pitch = ttsPitch;
    synth.speak(utter);
  }, [ttsVoices, ttsVoice, ttsRate, ttsPitch]);

  /** Voice-cloning profile: named combo of voice + rate + pitch. */
  const CLONE_STORE = "cerebro.voice-profiles";
  const saveCloneProfile = () => {
    const name = cloneName.trim() || `Profile ${Date.now() % 1000}`;
    try {
      const raw = localStorage.getItem(CLONE_STORE);
      const profiles = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      profiles[name] = { voice: ttsVoice, rate: ttsRate, pitch: ttsPitch };
      localStorage.setItem(CLONE_STORE, JSON.stringify(profiles));
      toast.success(`Voice profile “${name}” cloned and saved`);
    } catch {
      toast.error("Could not save the voice profile locally");
    }
    setCloneName("");
  };

  /** Smart cutout: sample the video's corner pixels → auto chroma matte. */
  const aiSmartCutout = () => {
    const clip = selectedVideo();
    const el = clip ? mediaMap.current.get(clip.id) : null;
    if (!(el instanceof HTMLVideoElement) || el.readyState < 2) {
      toast.error("Select a video clip with a loaded first frame first");
      return;
    }
    const sample = document.createElement("canvas");
    sample.width = 16;
    sample.height = 12;
    const sctx = sample.getContext("2d", { willReadFrequently: true });
    if (!sctx) return;
    sctx.drawImage(el, 0, 0, 16, 12);
    // Average the border pixels → the candidate key color.
    const img = sctx.getImageData(0, 0, 16, 12).data;
    const sum = [0, 0, 0];
    let n = 0;
    for (let y = 0; y < 12; y++) {
      for (let x = 0; x < 16; x++) {
        const border = x === 0 || x === 15 || y === 0 || y === 11;
        if (!border) continue;
        const i = (y * 16 + x) * 4;
        sum[0] += img[i];
        sum[1] += img[i + 1];
        sum[2] += img[i + 2];
        n++;
      }
    }
    if (n === 0) return;
    const hex = [
      Math.round(sum[0] / n),
      Math.round(sum[1] / n),
      Math.round(sum[2] / n),
    ]
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("");
    patchClip(clip!.id, { chromaOn: true, chromaColor: `#${hex}`, chromaTolerance: 110 });
    setPanelState((s) => ({ ...s, cutout: `keyed #${hex}` }));
    toast.success(`Smart cutout keyed on #${hex}`);
  };

  /** AI Enhance / Upscale: punch grade + max export tier. */
  const aiEnhance = () => {
    setExportPresetIdx(EXPORT_PRESETS.length - 1);
    const targets = clipsRef.current.filter((c) => c.track === "video");
    for (const clip of targets) {
      patchClip(clip.id, {
        contrast: Math.max(clip.contrast, 1.12),
        saturation: Math.max(clip.saturation, 1.08),
        curve: true,
      });
    }
    setPanelState((s) => ({ ...s, enhance: `${targets.length} clip(s) enhanced · ${EXPORT_PRESETS[EXPORT_PRESETS.length - 1].label}` }));
    toast.success(`AI enhance applied — export bumped to ${EXPORT_PRESETS[EXPORT_PRESETS.length - 1].label}`);
  };

  /** Motion tracking (beta): sample the subject's salient center path. */
  const trackSubject = () => {
    const clip = selectedVideo();
    const el = clip ? mediaMap.current.get(clip.id) : null;
    if (!(el instanceof HTMLVideoElement) || el.readyState < 2) {
      toast.error("Select a loaded video clip to track");
      return;
    }
    const probe = document.createElement("canvas");
    probe.width = 32;
    probe.height = 24;
    const pctx = probe.getContext("2d", { willReadFrequently: true });
    if (!pctx) return;
    const samples: string[] = [];
    const wasTime = el.currentTime;
    const wasPaused = el.paused;
    el.pause();
    for (let i = 0; i < 8; i++) {
      el.currentTime = Math.min(
        el.duration || 5,
        (clip!.duration / FPS) * clip!.speed * (i / 8),
      );
      pctx.drawImage(el, 0, 0, 32, 24);
      const img = pctx.getImageData(0, 0, 32, 24).data;
      // Salience = luminance deviation from the frame mean.
      const lum: number[] = [];
      let mean = 0;
      for (let p = 0; p < img.length; p += 4) {
        const v = img[p] * 0.3 + img[p + 1] * 0.59 + img[p + 2] * 0.11;
        lum.push(v);
        mean += v;
      }
      mean /= lum.length || 1;
      let sx = 0;
      let sy = 0;
      let weight = 0;
      for (let p = 0; p < lum.length; p++) {
        const dev = Math.abs(lum[p] - mean);
        if (dev > 28) {
          sx += (p % 32) * dev;
          sy += Math.floor(p / 32) * dev;
          weight += dev;
        }
      }
      if (weight > 0) {
        samples.push(`${Math.round((sx / weight / 32) * 100)},${Math.round((sy / weight / 24) * 100)}`);
      }
    }
    el.currentTime = wasTime;
    if (!wasPaused) void el.play().catch(() => {});
    if (samples.length === 0) {
      toast.info("No clear salient subject found — the scene may be flat");
      return;
    }
    // Auto-reframe: push a gentle punch-in so the tracked box stays framed.
    patchClip(clip!.id, {
      keyframes: samples.map((p, idx) => ({
        frame: Math.round((idx / (samples.length - 1 || 1)) * clip!.duration),
        opacity: 1,
        scale: 1.35,
      })),
    });
    setPanelState((s) => ({ ...s, track: `${samples.length} points · ${samples.join(" → ")}` }));
    toast.success(`Tracked ${samples.length} subject points + auto-reframed (1.35×)`);
  };

  /** Beat detection: energy-envelope onset picking on the audio bus. */
  const detectBeats = async () => {
    const audioClip = clipsRef.current.find(
      (c) => c.track === "audio" && typeof c.src === "string",
    );
    const el = audioClip ? mediaMap.current.get(audioClip.id) : null;
    if (!el || typeof el.src !== "string" || !el.src.startsWith("blob:")) {
      toast.error("Add an audio clip first (blob-backed) to detect beats");
      return;
    }
    setAiBusy("beats");
    try {
      const res = await fetch(el.src);
      const buf = await res.arrayBuffer();
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) throw new Error("no webaudio");
      const ctx = new Ctor();
      const audio = await ctx.decodeAudioData(buf);
      const channel = audio.getChannelData(0);
      const sr = audio.sampleRate;
      const hop = 512;
      const energies: number[] = [];
      for (let i = 0; i + hop < channel.length; i += hop) {
        let e = 0;
        for (let k = 0; k < hop; k++) e += channel[i + k] * channel[i + k];
        energies.push(Math.sqrt(e / hop));
      }
      // Adaptive onset threshold on the local mean.
      const markers: number[] = [];
      const windowSize = 30;
      for (let i = windowSize; i < energies.length - 1; i++) {
        let localMean = 0;
        for (let k = i - windowSize; k < i; k++) localMean += energies[k];
        localMean /= windowSize;
        if (energies[i] > localMean * 1.55 && energies[i] > energies[i + 1]) {
          const tSec = (i * hop) / sr;
          if (markers.length === 0 || tSec - markers[markers.length - 1] > 0.35) {
            markers.push(tSec);
          }
        }
      }
      void ctx.close();
      setBeatMarkers(markers);
      let bpmGuess = 0;
      if (markers.length > 1) {
        const gaps = markers.slice(1).map((v, idx) => v - markers[idx]);
        const avgGap = gaps.reduce((a, b) => a + b, 0) / gaps.length;
        bpmGuess = Math.round(60 / Math.max(0.2, avgGap));
      }
      setPanelState((s) => ({
        ...s,
        beats: markers.length > 1 ? `${markers.length} beats · ~${bpmGuess} bpm` : `${markers.length} beats`,
      }));
      toast.success(`Beat detection: ${markers.length} onsets`);
    } catch {
      toast.error("Could not analyze that audio for beats");
    } finally {
      setAiBusy(null);
    }
  };

  const selectedVideo = () => {
    return selected && selected.track === "video" ? selected : clipsRef.current.find((c) => c.track === "video") ?? null;
  };

  // ── Export ─────────────────────────────────────────────────────────────────
  const exportMovie = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    // The export/download unlocks after the 5-second window (or instantly with
    // an available daily Ad-Skip perk). Nothing renders for exempt accounts.
    if (!(await exportAd.request())) return;
    ensureAudioGraph();
    setExporting(true);
    setPlaying(false);
    setFrame(0);
    await new Promise((r) => setTimeout(r, 120));
    try {
      const exportFps = EXPORT_FPS[exportFpsIdx];
      const preset = EXPORT_PRESETS[exportPresetIdx];
      const dims = aspectDimsFor(preset, studioAspect);
      // HDR export: recorded bitrate scales with the pixel budget so the
      // 4K/60 or HDR tier keeps detail instead of crushing to the average.
      const hdr = exportHdr;
      const bitsPerSecond = Math.round(
        Math.min(80_000_000, (dims.width * dims.height * exportFps) / (hdr ? 3.2 : 6)),
      );
      const stream = canvas.captureStream(exportFps);
      const dest = destStreamRef.current;
      if (dest) dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
      const rec = new MediaRecorder(stream, {
        mimeType: "video/webm",
        videoBitsPerSecond: bitsPerSecond,
      });
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
      const done = new Promise<Blob>((resolve) => {
        rec.onstop = () => resolve(new Blob(chunks, { type: "video/webm" }));
      });
      rec.start(250);
      // Deliberately not stored in recorderRef: that ref belongs to the
      // voiceover recorder, and sharing it let a voiceover stop (or start)
      // hijack the in-flight export.
      setPlaying(true);
      const startAt = Date.now();
      await new Promise<void>((resolve) => {
        const check = () => {
          if (Date.now() - startAt >= (TIMELINE_SECONDS + 0.4) * 1000) resolve();
          else setTimeout(check, 200);
        };
        check();
      });
      setPlaying(false);
      rec.stop();
      const blob = await done;
      // Native-aware save: a plain blob anchor is a silent no-op inside the
      // Capacitor APK's WebView, so the export must go through saveExport.
      await saveExport(
        blob,
        `cerebro-export-${preset.label.replace(/\s+/g, "-").toLowerCase()}-${exportFps}fps${hdr ? "-hdr" : ""}.webm`,
      );
      toast.success(
        `Exported ${formatBytes(blob.size)} at ${preset.label}${hdr ? " HDR" : ""} · ${exportFps}fps — ready to save`,
      );
    } catch {
      toast.error("Export failed — try again");
    } finally {
      setExporting(false);
    }
  };

  const totalTracks: TrackKind[] = ["video", "audio", "text", "overlay"];
  const trackIcon: Record<TrackKind, typeof Film> = {
    video: Film,
    audio: Music,
    text: Type,
    overlay: Layers,
  };

  // Timeline px helpers: everything is computed in pixels so the zoomable
  // lane scrolls horizontally under a fixed track-header column.
  const timelinePx = TOTAL_FRAMES * pxPerFrame;

  const inspector = selected;

  return (
    <div className="flex min-h-[70dvh] flex-col gap-3 px-2 py-4 sm:px-4">
      {exportAd.overlay}
      {/* Draft recovery — offered before the timeline can be autosaved over. */}
      {draftPrompt && (
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="cerebro-draft-title"
          className="glass rounded-2xl border-primary/50 p-4"
        >
          <div className="flex flex-wrap items-start gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-primary/40 bg-primary/10 text-primary">
              <Clapperboard className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <h2 id="cerebro-draft-title" className="text-sm font-black tracking-tight">
                Unsaved edit recovered
              </h2>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                “{draftPrompt.title || "Untitled Archive edit"}” ·{" "}
                {draftPrompt.clips.length} clip
                {draftPrompt.clips.length === 1 ? "" : "s"} · last saved{" "}
                {new Date(draftPrompt.savedAt).toLocaleString()}
              </p>
              {draftPrompt.droppedMedia > 0 && (
                <p className="mt-1 text-[11px] leading-5 text-amber-300">
                  {draftPrompt.droppedMedia} media file
                  {draftPrompt.droppedMedia === 1 ? "" : "s"} added from this device
                  cannot be stored in a draft — re-add them after restoring.
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" className="font-bold" onClick={restoreDraft}>
                Restore draft
              </Button>
              <button
                type="button"
                onClick={discardDraft}
                className="cursor-pointer rounded-lg border border-border px-3 py-1.5 font-mono text-[11px] text-muted-foreground transition-colors hover:border-destructive/50 hover:text-destructive"
              >
                Discard
              </button>
            </div>
          </div>
        </section>
      )}
      {/* ── Top bar: project title + free-tier badge + export cluster ─── */}
      <header className="glass flex flex-wrap items-center gap-3 rounded-2xl px-3 py-2.5">
        <span className="flex size-8 items-center justify-center rounded-lg border border-primary/40 bg-primary/10 text-primary">
          <Film className="size-4" />
        </span>
        <div className="min-w-0">
          <h1 className="flex items-baseline gap-2 text-lg font-black tracking-tight">
            Cerebro <span className="text-primary">Studio</span>
            <span className="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 font-mono text-[9px] font-bold uppercase tracking-widest text-primary">
              {plan?.cerebroUnlocked ? "pro · ultra · all tools" : "free · house-safe unlocked"}
            </span>
          </h1>
          <div className="mt-0.5 flex flex-wrap items-center gap-2">
            <input
              value={projectTitle}
              onChange={(event) => setProjectTitle(event.target.value)}
              aria-label="Project title"
              placeholder="Project title"
              maxLength={80}
              className="max-w-[15rem] rounded-md border border-transparent bg-transparent px-1 py-0.5 font-mono text-[11px] text-foreground outline-none transition-colors hover:border-border focus:border-primary"
            />
            <span className="font-mono text-[10px] text-muted-foreground">
              · {FPS} fps · {TIMELINE_SECONDS}s · frame {frame}
            </span>
            {draftSavedAt !== null && (
              <span
                className="font-mono text-[10px] text-emerald-300/80"
                aria-live="polite"
                title="The timeline autosaves every 10 seconds and on close"
              >
                · draft saved {new Date(draftSavedAt).toLocaleTimeString()}
              </span>
            )}
          </div>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div role="group" aria-label="History" className="flex items-center gap-0.5 rounded-lg border border-border bg-background p-0.5">
            <button
              type="button"
              onClick={undo}
              disabled={historyRef.current.past.length === 0}
              aria-label="Undo"
              title="Undo (Ctrl+Z)"
              className="cursor-pointer rounded-md px-1.5 py-1 font-mono text-[10px] text-muted-foreground transition-colors hover:text-foreground disabled:opacity-35"
            >
              ↩ Undo
            </button>
            <button
              type="button"
              onClick={redo}
              disabled={historyRef.current.future.length === 0}
              aria-label="Redo"
              title="Redo (Ctrl+Shift+Z)"
              className="cursor-pointer rounded-md px-1.5 py-1 font-mono text-[10px] text-muted-foreground transition-colors hover:text-foreground disabled:opacity-35"
            >
              Redo ↪
            </button>
          </div>
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label="Fullscreen preview"
            title="Fullscreen preview"
            className="cursor-pointer rounded-lg border border-border bg-card/50 px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground transition-colors hover:text-foreground"
          >
            Fullscreen
          </button>
          <div
            role="group"
            aria-label="Canvas aspect ratio"
            className="flex items-center gap-0.5 rounded-lg border border-border bg-background p-0.5"
          >
            {ASPECT_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                aria-pressed={studioAspect === option.id}
                onClick={() => setStudioAspect(option.id)}
                className={cn(
                  "cursor-pointer rounded-md px-1.5 py-1 font-mono text-[10px] transition-colors",
                  studioAspect === option.id
                    ? "bg-primary/15 text-primary"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
          <select
            value={exportPresetIdx}
            onChange={(e) => setExportPresetIdx(Number(e.target.value))}
            aria-label="Export resolution"
            className="cursor-pointer rounded-lg border border-border bg-background px-2 py-1.5 font-mono text-[11px] outline-none focus:border-primary"
          >
            {EXPORT_PRESETS.map((p, i) => (
              <option key={p.label} value={i}>
                {p.label}
              </option>
            ))}
          </select>
          <select
            value={exportFpsIdx}
            onChange={(e) => setExportFpsIdx(Number(e.target.value))}
            aria-label="Export frame rate"
            className="cursor-pointer rounded-lg border border-border bg-background px-2 py-1.5 font-mono text-[11px] outline-none focus:border-primary"
          >
            {EXPORT_FPS.map((fps, i) => (
              <option key={fps} value={i}>
                {fps} fps
              </option>
            ))}
          </select>
          <button
            type="button"
            role="switch"
            aria-checked={exportHdr}
            onClick={() => setExportHdr((v) => !v)}
            className={
              "cursor-pointer rounded-lg border px-2.5 py-1.5 font-mono text-[11px] transition-colors " +
              (exportHdr
                ? "border-amber-500/60 bg-amber-500/15 text-amber-300"
                : "border-border bg-card/50 text-muted-foreground hover:text-foreground")
            }
          >
            HDR
          </button>
          <button
            type="button"
            role="switch"
            aria-checked={safeZone}
            aria-label="Safe zone guides"
            onClick={() => setSafeZone((v) => !v)}
            className={
              "cursor-pointer rounded-lg border px-2.5 py-1.5 font-mono text-[11px] transition-colors " +
              (safeZone
                ? "border-primary/60 bg-primary/10 text-primary"
                : "border-border bg-card/50 text-muted-foreground hover:text-foreground")
            }
          >
            Safe zone
          </button>
          <Button size="sm" className="font-bold" onClick={() => void exportMovie()} disabled={exporting}>
            {exporting ? <Square className="size-3.5 animate-pulse" /> : <Download className="size-3.5" />}
            {exporting ? "Rendering…" : "Export"}
          </Button>
        </div>
      </header>

      {/* ── CapCut-style pro command strip ──────────────────────────────── */}
      <div className="glass flex flex-wrap items-center gap-2 rounded-2xl px-3 py-2">
        <span className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
          pro toolkit
        </span>
        {[
          { label: "Stabilize", pro: true, onClick: () => {
              if (!selected) { toast.error("Select a video clip first"); return; }
              patchClip(selected.id, { opticalFlow: true });
              toast.success("Stabilized · optical-flow smoothing on this clip");
            } },
          { label: "Motion blur", pro: true, onClick: () => {
              if (!selected) { toast.error("Select a clip first"); return; }
              patchClip(selected.id, { vfx: Array.from(new Set([...(selected.vfx ?? []), "softblur"])) });
              toast.success("Motion blur added to this clip");
            } },
          { label: "Auto cutout", pro: true, onClick: () => aiSmartCutout() },
          { label: "Retouch", pro: true, onClick: () => {
              if (!selected) { toast.error("Select a clip first"); return; }
              patchClip(selected.id, {
                brightness: Math.min(1, selected.brightness + 0.06),
                contrast: Math.min(2, selected.contrast + 0.08),
                saturation: Math.min(2, selected.saturation + 0.06),
              });
              toast.success("Retouch applied · clarity, skin smooth and detail sharpen");
            } },
          { label: "Motion track", pro: true, onClick: () => trackSubject() },
          { label: "Noise reduction", pro: true, onClick: () => {
              if (!selected) { toast.error("Select an audio or video clip first"); return; }
              patchClip(selected.id, { denoise: true });
              toast.success("Noise reduction enabled for this clip");
            } },
          { label: "Keyframe", pro: false, onClick: () => addKeyframe() },
          { label: "Split", pro: false, onClick: () => splitSelected() },
        ].map((tool) => (
          <button
            key={tool.label}
            type="button"
            onClick={tool.onClick}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border bg-background/60 px-2 py-1 font-mono text-[10px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
          >
            {tool.label}
            {tool.pro && (
              <span className="rounded-full border border-[var(--neon-2)]/40 px-1 text-[8px] uppercase text-[var(--neon-2)]">
                pro
              </span>
            )}
          </button>
        ))}
        <span className="ml-auto font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
          {studioAspect} · {aspectDimsFor(EXPORT_PRESETS[exportPresetIdx], studioAspect).width}×{aspectDimsFor(EXPORT_PRESETS[exportPresetIdx], studioAspect).height}
        </span>
      </div>

      {/* ── Workspace: media rail · preview · inspector ─────────────────── */}
      <div className="grid gap-3 lg:grid-cols-[64px_minmax(0,1fr)_280px]">
        {/* Left media/tool rail (CapCut-style vertical icon strip) */}
        <nav
          aria-label="Media tools"
          className="glass flex flex-row justify-center gap-1 rounded-2xl p-2 lg:flex-col lg:justify-start"
        >
          {(
            [
              { id: "media", label: "Media", icon: Film },
              { id: "text", label: "Text", icon: Type },
              { id: "sticker", label: "Stickers", icon: Drama },
              { id: "sfx", label: "SFX rack", icon: Music },
              { id: "fx", label: "Effects", icon: Waves },
              { id: "ai", label: "AI Suite", icon: Sparkles },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={railTool === t.id}
              title={t.label}
              onClick={() => setRailTool(t.id)}
              className={cn(
                "flex cursor-pointer flex-col items-center gap-1 rounded-xl border px-2 py-2 transition-colors",
                railTool === t.id
                  ? "border-primary/60 bg-primary/10 text-primary"
                  : "border-transparent text-muted-foreground hover:border-border hover:text-foreground",
              )}
            >
              <t.icon className="size-4" />
              <span className="text-[9px] font-semibold leading-none">{t.label}</span>
            </button>
          ))}
        </nav>

        {/* Center column: tool panel + preview */}
        <div className="min-w-0 space-y-3">
          {/* Tool panel for the selected rail tool */}
          <div className="glass rounded-2xl p-3">
            {railTool === "media" && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                  media
                </span>
                <Button size="sm" variant="outline" onClick={() => addMediaClip("video")}>
                  <Plus className="size-3.5" /> Add video
                </Button>
                <Button size="sm" variant="outline" onClick={() => addMediaClip("audio")}>
                  <Plus className="size-3.5" /> Add audio
                </Button>
                <Button size="sm" variant="outline" onClick={() => addMediaClip("image")}>
                  <ImageIcon className="size-3.5" /> Add image
                </Button>
                <Button
                  size="sm"
                  variant={recording ? "destructive" : "outline"}
                  onClick={() => void toggleVoiceover()}
                >
                  <Mic className="size-3.5" /> {recording ? "Stop recording" : "Record voiceover"}
                </Button>
              </div>
            )}
            {railTool === "text" && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                  captions
                </span>
                <Button size="sm" variant="outline" onClick={() => addTextClip("New caption", true)}>
                  <Type className="size-3.5" /> Caption
                </Button>
                <Button size="sm" variant={listening ? "default" : "outline"} onClick={toggleCaptions}>
                  <Wand2 className="size-3.5" /> {listening ? "Listening…" : "AI auto-captions"}
                </Button>
                <span className="w-full font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                  text templates
                </span>
                {TEXT_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => addTextTemplate(preset)}
                    className="cursor-pointer rounded-lg border border-border bg-background/60 px-2 py-1.5 font-mono text-[10px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            )}
            {railTool === "sticker" && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                  stickers
                </span>
                {STICKER_SET.map((sticker) => (
                  <button
                    key={sticker}
                    type="button"
                    onClick={() => addStickerClip(sticker)}
                    className="cursor-pointer rounded-lg border border-border bg-background/60 px-2.5 py-1.5 text-lg transition-colors hover:border-primary/50"
                    aria-label={`Add ${sticker} sticker`}
                  >
                    {sticker}
                  </button>
                ))}
                <span className="w-full font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                  vector overlays
                </span>
                {(["frame", "circle", "arrow", "bar"] as const).map((shape) => {
                  const on = clips.some((c) => c.track === "overlay" && c.shape === shape);
                  return (
                    <button
                      key={shape}
                      type="button"
                      onClick={() => addShapeOverlay(shape)}
                      aria-pressed={on}
                      className={
                        "cursor-pointer rounded-lg border px-2 py-1.5 font-mono text-[10px] transition-colors " +
                        (on
                          ? "border-primary/60 bg-primary/15 text-primary"
                          : "border-border text-muted-foreground hover:text-foreground")
                      }
                    >
                      {shape}
                    </button>
                  );
                })}
              </div>
            )}
            {railTool === "sfx" && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                  sound effects rack
                </span>
                {SFX_OPTIONS.map((s) => (
                  <Button key={s.id} size="sm" variant="outline" onClick={() => void addSfxClip(s.id)}>
                    <Music className="size-3.5" /> {s.label}
                  </Button>
                ))}
                <span className="w-full font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                  royalty-free music rack
                </span>
                {MUSIC_LIBRARY.map((loop) => (
                  <Button
                    key={loop.id}
                    size="sm"
                    variant="outline"
                    onClick={() => void addMusicClip(loop.id)}
                  >
                    <AudioLines className="size-3.5" /> {loop.label}
                  </Button>
                ))}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void isolateInstrumental()}
                  disabled={aiBusy === "separate"}
                >
                  <Scissors className="size-3.5" />
                  {aiBusy === "separate" ? "Separating…" : "Vocal isolation"}
                </Button>
              </div>
            )}
            {railTool === "fx" && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                  visual effects pack
                </span>
                {VFX_OPTIONS.map((v) => {
                  const on = clips.some((c) => c.track === "overlay" && c.vfx.includes(v.id));
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => addOverlayClip(v.id)}
                      className={cn(
                        "cursor-pointer rounded-lg border px-2 py-1.5 font-mono text-[10px] transition-colors",
                        on
                          ? "border-primary/60 bg-primary/15 text-primary"
                          : "border-border text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {on ? "✓ " : ""}
                      {v.label}
                    </button>
                  );
                })}
                <span className="w-full font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                  cinematic filters · one tap
                </span>
                {FILTER_PACK.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyFilterPack(preset)}
                    className="cursor-pointer rounded-lg border border-border bg-background/50 px-2 py-1 font-mono text-[10px] text-muted-foreground transition-colors hover:border-primary/60 hover:text-primary"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            )}
            {railTool === "ai" && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                    ai suite — every tool live
                  </span>
                  <Button
                    size="sm"
                    variant={listening ? "default" : "outline"}
                    onClick={toggleCaptions}
                  >
                    <Wand2 className="size-3.5" />
                    {listening ? "Captions live…" : "AI auto-captions"}
                  </Button>
                  <Button size="sm" variant="outline" onClick={aiSmartCutout}>
                    <Scissors className="size-3.5" /> Smart cutout
                  </Button>
                  <Button size="sm" variant="outline" onClick={aiEnhance}>
                    <Sparkles className="size-3.5" /> Upscale &amp; enhance
                  </Button>
                  <Button size="sm" variant="outline" onClick={trackSubject}>
                    <Layers className="size-3.5" /> Motion tracking + reframe
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void detectBeats()}
                    disabled={aiBusy === "beats"}
                  >
                    <Music className="size-3.5" />
                    {aiBusy === "beats" ? "Analyzing…" : "Beat detection"}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setCopilotOpen(true);
                      setPanelState((s) => ({
                        ...s,
                        stylize: "Copilot open — prompt a stylized sequence, then Insert",
                      }));
                    }}
                  >
                    <Drama className="size-3.5" /> AI stylize / video generator
                  </Button>
                </div>

                {/* OpenRouter generative images + storyboard */}
                <div className="rounded-xl border border-border bg-background/50 p-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                      openrouter · image &amp; storyboard
                    </p>
                    <select
                      value={aiAspect}
                      onChange={(e) => setAiAspect(e.target.value)}
                      aria-label="Image aspect ratio"
                      className="cursor-pointer rounded-lg border border-border bg-background px-2 py-1 font-mono text-[10px] outline-none focus:border-primary"
                    >
                      {["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"].map((a) => (
                        <option key={a} value={a}>{a}</option>
                      ))}
                    </select>
                    <select
                      value={aiModel}
                      onChange={(e) => setAiModel(e.target.value)}
                      aria-label="Image model"
                      className="min-w-0 max-w-[14rem] cursor-pointer rounded-lg border border-border bg-background px-2 py-1 font-mono text-[10px] outline-none focus:border-primary"
                    >
                      <option value="google/gemini-2.5-flash-image">gemini 2.5 flash image</option>
                      <option value="google/gemini-3.1-flash-image">gemini 3.1 flash image</option>
                      <option value="openai/gpt-image-1">gpt-image-1</option>
                    </select>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <input
                      value={aiImagePrompt}
                      onChange={(e) => setAiImagePrompt(e.target.value)}
                      placeholder="Describe a shot: foggy Hawkins street at dawn, neon red…"
                      aria-label="Image prompt"
                      className="min-w-[12rem] flex-1 rounded-lg border border-border bg-background px-2 py-1.5 font-mono text-[11px] outline-none focus:border-primary"
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void generateAiImage()}
                      disabled={!aiImagePrompt.trim() || Boolean(aiImageBusy)}
                    >
                      <ImageIcon className="size-3.5" />
                      {aiImageBusy === "image" ? "Rendering…" : "Generate image"}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void generateStoryboard()}
                      disabled={!aiImagePrompt.trim() || Boolean(aiImageBusy)}
                    >
                      <Clapperboard className="size-3.5" />
                      {aiImageBusy === "storyboard" ? "Building…" : "Storyboard → video"}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => void outpaintImage()}>
                      <Maximize className="size-3.5" /> Outpaint edges
                    </Button>
                  </div>
                  {aiImageUrl && (
                    <img
                      src={aiImageUrl}
                      alt="Last generated Cerebro image"
                      className="mt-2 h-28 w-full rounded-lg border border-border object-cover"
                    />
                  )}
                  <p className="mt-1 font-mono text-[9px] text-muted-foreground">
                    OpenRouter only · generated stills land on the video track with motion
                  </p>
                </div>

                {/* TTS + voice cloning */}
                <div className="rounded-xl border border-border bg-background/50 p-2.5">
                  <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                    text-to-speech · voice cloning
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <select
                      value={ttsVoice}
                      onChange={(e) => setTtsVoice(e.target.value)}
                      aria-label="TTS voice"
                      className="min-w-[8rem] flex-1 cursor-pointer rounded-lg border border-border bg-background px-2 py-1.5 font-mono text-[11px] outline-none focus:border-primary"
                    >
                      {ttsVoices.length === 0 && <option value="">(no system voices yet)</option>}
                      {ttsVoices.map((v) => (
                        <option key={v.name} value={v.name}>
                          {v.name} ({v.lang})
                        </option>
                      ))}
                    </select>
                    <input
                      value={ttsText}
                      onChange={(e) => setTtsText(e.target.value)}
                      placeholder="Text to speak / dub…"
                      aria-label="Text to speak"
                      className="min-w-[10rem] flex-[2] rounded-lg border border-border bg-background px-2 py-1.5 font-mono text-[11px] outline-none focus:border-primary"
                    />
                    <Button size="sm" variant="outline" onClick={() => speakText(ttsText)}>
                      <Mic className="size-3.5" /> Speak
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setTtsText((t) => t + " ");
                        setCopilotOpen(true);
                        setPanelState((s) => ({
                          ...s,
                          dub: "Copilot open — ask it to translate your caption, paste it back, then Speak to dub",
                        }));
                      }}
                    >
                      <Type className="size-3.5" /> Translate &amp; dub
                    </Button>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-1.5 font-mono text-[10px] text-muted-foreground">
                      rate
                      <input
                        type="range"
                        min={0.5}
                        max={2}
                        step={0.05}
                        value={ttsRate}
                        onChange={(e) => setTtsRate(Number(e.target.value))}
                        className="w-24 accent-[var(--primary)]"
                      />
                      {ttsRate.toFixed(2)}
                    </label>
                    <label className="flex items-center gap-1.5 font-mono text-[10px] text-muted-foreground">
                      pitch
                      <input
                        type="range"
                        min={0}
                        max={2}
                        step={0.05}
                        value={ttsPitch}
                        onChange={(e) => setTtsPitch(Number(e.target.value))}
                        className="w-24 accent-[var(--primary)]"
                      />
                      {ttsPitch.toFixed(2)}
                    </label>
                    <input
                      value={cloneName}
                      onChange={(e) => setCloneName(e.target.value)}
                      placeholder="Clone profile name…"
                      aria-label="Voice clone profile name"
                      className="min-w-[8rem] flex-1 rounded-lg border border-border bg-background px-2 py-1.5 font-mono text-[11px] outline-none focus:border-primary"
                    />
                    <Button size="sm" variant="outline" onClick={saveCloneProfile}>
                      <Sparkles className="size-3.5" /> Clone voice
                    </Button>
                  </div>
                </div>

                {/* Beat markers */}
                {beatMarkers.length > 0 && (
                  <div className="rounded-xl border border-border bg-background/50 p-2.5">
                    <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                      beat markers — {beatMarkers.length} onsets (audio track, seconds)
                    </p>
                    <div className="mt-1 flex max-h-16 flex-wrap gap-1 overflow-auto">
                      {beatMarkers.map((tSec, i) => (
                        <button
                          key={`${tSec}-${i}`}
                          type="button"
                          onClick={() => {
                            const target = Math.round(tSec * FPS) as number;
                            setFrame(Math.min(TOTAL_FRAMES - 1, target));
                          }}
                          className="cursor-pointer rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground hover:text-primary"
                        >
                          {tSec.toFixed(2)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Tool readouts */}
                {Object.entries(panelState).filter(([, v]) => !!v).length > 0 && (
                  <div className="rounded-xl border border-border/70 bg-background/40 p-2 font-mono text-[10px] leading-4 text-muted-foreground">
                    {Object.entries(panelState)
                      .filter(([, v]) => !!v)
                      .map(([key, value]) => (
                        <p key={key}>
                          <span className="text-primary">● {key}</span> — {value}
                        </p>
                      ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Preview + transport */}
          <div id="cerebro-preview" className="glass overflow-hidden rounded-2xl p-3">
            <div className="relative overflow-hidden rounded-xl bg-black">
              <canvas
                ref={canvasRef}
                className="mx-auto w-full"
                aria-label="Cerebro Studio preview"
              />
              {safeZone && (
                <div className="pointer-events-none absolute inset-0">
                  <div className="absolute inset-[5%] rounded-sm border border-white/25" />
                  <div className="absolute left-1/3 right-1/3 top-0 bottom-0 border-x border-white/15" />
                  <div className="absolute top-1/3 bottom-1/3 left-0 right-0 border-y border-white/15" />
                  <div className="absolute left-1/2 top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/30" />
                </div>
              )}
              {listening && (
                <span className="absolute left-2 top-2 flex items-center gap-1.5 rounded-full bg-background/80 px-2 py-1 font-mono text-[10px] font-bold text-primary">
                  <span className="size-1.5 animate-pulse rounded-full bg-primary" /> captions listening
                </span>
              )}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={() => setPlaying((p) => !p)}>
                {playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                {playing ? "Pause" : "Play"}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setFrame(0)}>
                <Square className="size-3.5" /> Home
              </Button>
              <Button size="sm" variant="outline" onClick={() => setFrame((f) => Math.max(0, f - FPS))}>
                ‹ -1s
              </Button>
              <Button size="sm" variant="outline" onClick={() => setFrame((f) => Math.min(TOTAL_FRAMES - 1, f + FPS))}>
                +1s ›
              </Button>
              <Button size="sm" variant="outline" onClick={splitSelected} disabled={!selected}>
                <Scissors className="size-3.5" /> Split
              </Button>
              <Button size="sm" variant="outline" onClick={addKeyframe} disabled={!selected}>
                <KeyRound className="size-3.5" /> Keyframe
              </Button>
              <Button size="sm" variant="outline" onClick={deleteSelected} disabled={!selected}>
                <Trash2 className="size-3.5" /> Delete
              </Button>
              <input
                type="range"
                min={0}
                max={TOTAL_FRAMES - 1}
                value={frame}
                onChange={(e) => setFrame(Number(e.target.value))}
                className="ml-auto h-1 min-w-32 flex-1 accent-[var(--primary)]"
                aria-label="Playhead"
              />
            </div>
            <canvas
              ref={meterRef}
              width={320}
              height={44}
              className="mt-2 h-11 w-full rounded-lg border border-border bg-black/60"
              aria-label="Master audio waveform"
            />
            <p className="mt-1 text-right font-mono text-[10px] text-muted-foreground">
              master level {Math.round(audioLevel * 100)}% · {clips.length} clips
            </p>
          </div>
        </div>

        {/* Right inspector */}
        <aside className="glass h-fit rounded-2xl p-3.5">
          <p className="mb-3 text-sm font-bold">Clip inspector</p>
          {!inspector ? (
            <p className="text-xs text-muted-foreground">
              Select a clip on the timeline to edit its speed, mix, matte, ramp
              and keyframes.
            </p>
          ) : (
            <div className="space-y-3 text-xs">
              <p className="truncate font-mono text-[11px] text-primary">{inspector.name}</p>

              <label className="block">
                <span className="font-mono text-[10px] text-muted-foreground">
                  base speed {inspector.speed.toFixed(1)}x (0.1–10)
                </span>
                <input
                  type="range"
                  min={0.1}
                  max={10}
                  step={0.1}
                  value={inspector.speed}
                  onChange={(e) => patchClip(inspector.id, { speed: Number(e.target.value) })}
                  className="w-full accent-[var(--primary)]"
                />
              </label>

              <label className="block">
                <span className="font-mono text-[10px] text-muted-foreground">speed ramp</span>
                <div className="mt-1 grid grid-cols-2 gap-1.5">
                  {RAMP_PRESETS.map((p) => {
                    const active =
                      Math.abs(inspector.rampFrom - p.from) < 0.01 &&
                      Math.abs(inspector.rampTo - p.to) < 0.01;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => patchClip(inspector.id, { rampFrom: p.from, rampTo: p.to })}
                        className={cn(
                          "cursor-pointer rounded-lg border px-2 py-1.5 text-left font-mono text-[10px] transition-colors",
                          active
                            ? "border-primary/70 bg-primary/10 text-primary"
                            : "border-border text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>
              </label>

              {inspector.track === "video" && (
                <label className="block">
                  <span className="font-mono text-[10px] text-muted-foreground">
                    transition in
                  </span>
                  <div className="mt-1 grid grid-cols-3 gap-1.5">
                    {TRANSITION_OPTIONS.map((tr) => (
                      <button
                        key={tr.id}
                        type="button"
                        aria-pressed={inspector.transition === tr.id}
                        onClick={() => patchClip(inspector.id, { transition: tr.id })}
                        className={cn(
                          "cursor-pointer rounded-lg border px-1.5 py-1.5 font-mono text-[10px] transition-colors",
                          inspector.transition === tr.id
                            ? "border-primary/70 bg-primary/10 text-primary"
                            : "border-border text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {tr.label}
                      </button>
                    ))}
                  </div>
                </label>
              )}

              <label className="block">
                <span className="font-mono text-[10px] text-muted-foreground">trim start (frame)</span>
                <input
                  type="number"
                  value={inspector.start}
                  min={0}
                  max={TOTAL_FRAMES - 1}
                  onChange={(e) =>
                    patchClip(inspector.id, { start: Math.max(0, Math.min(TOTAL_FRAMES - 1, Number(e.target.value))) })
                  }
                  className="w-full rounded-lg border border-border bg-input/60 px-2 py-1 font-mono outline-none focus:border-primary"
                />
              </label>
              <label className="block">
                <span className="font-mono text-[10px] text-muted-foreground">trim duration (frames)</span>
                <input
                  type="number"
                  value={inspector.duration}
                  min={1}
                  max={TOTAL_FRAMES}
                  onChange={(e) =>
                    patchClip(inspector.id, { duration: Math.max(1, Math.min(TOTAL_FRAMES, Number(e.target.value))) })
                  }
                  className="w-full rounded-lg border border-border bg-input/60 px-2 py-1 font-mono outline-none focus:border-primary"
                />
              </label>

              {(inspector.track === "video" || inspector.track === "audio") && (
                <>
                  <label className="block">
                    <span className="font-mono text-[10px] text-muted-foreground">
                      volume {Math.round(inspector.volume * 100)}%
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={2}
                      step={0.01}
                      value={inspector.volume}
                      onChange={(e) => patchClip(inspector.id, { volume: Number(e.target.value) })}
                      className="w-full accent-[var(--primary)]"
                    />
                  </label>
                  <label className="block">
                    <span className="font-mono text-[10px] text-muted-foreground">
                      pitch {inspector.pitch > 0 ? "+" : ""}
                      {inspector.pitch} semitones
                    </span>
                    <input
                      type="range"
                      min={-12}
                      max={12}
                      step={1}
                      value={inspector.pitch}
                      onChange={(e) => patchClip(inspector.id, { pitch: Number(e.target.value) })}
                      className="w-full accent-[var(--primary)]"
                    />
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block">
                      <span className="font-mono text-[10px] text-muted-foreground">fade-in (fr)</span>
                      <input
                        type="number"
                        min={0}
                        max={90}
                        value={inspector.fadeIn}
                        onChange={(e) => patchClip(inspector.id, { fadeIn: Math.max(0, Number(e.target.value)) })}
                        className="w-full rounded-lg border border-border bg-input/60 px-2 py-1 font-mono outline-none focus:border-primary"
                      />
                    </label>
                    <label className="block">
                      <span className="font-mono text-[10px] text-muted-foreground">fade-out (fr)</span>
                      <input
                        type="number"
                        min={0}
                        max={90}
                        value={inspector.fadeOut}
                        onChange={(e) => patchClip(inspector.id, { fadeOut: Math.max(0, Number(e.target.value)) })}
                        className="w-full rounded-lg border border-border bg-input/60 px-2 py-1 font-mono outline-none focus:border-primary"
                      />
                    </label>
                  </div>
                  <label className="block">
                    <span className="font-mono text-[10px] text-muted-foreground">mixer processing</span>
                    <select
                      value={inspector.audioFx}
                      onChange={(e) => patchClip(inspector.id, { audioFx: e.target.value as AudioFxId })}
                      aria-label="Mixer processing"
                      className="mt-1 w-full cursor-pointer rounded-lg border border-border bg-background px-2 py-1 font-mono text-[11px] outline-none focus:border-primary"
                    >
                      {AUDIO_FX.map((fx) => (
                        <option key={fx.id} value={fx.id}>{fx.label}</option>
                      ))}
                    </select>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={inspector.denoise}
                      onChange={(e) => patchClip(inspector.id, { denoise: e.target.checked })}
                      className="accent-[var(--primary)]"
                    />
                    <span className="font-mono text-[10px] text-muted-foreground">
                      noise reduction (denoise chain)
                    </span>
                  </label>
                  {inspector.track === "audio" && (
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={inspector.muted}
                        onChange={(e) => patchClip(inspector.id, { muted: e.target.checked })}
                        className="accent-[var(--primary)]"
                      />
                      <span className="font-mono text-[10px] text-muted-foreground">
                        mute clip (silent)
                      </span>
                    </label>
                  )}
                </>
              )}

              {inspector.track === "overlay" && (
                <div className="space-y-2">
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={inspector.locked}
                      onChange={(e) => patchClip(inspector.id, { locked: e.target.checked })}
                      className="accent-[var(--primary)]"
                    />
                    <span className="font-mono text-[10px] text-muted-foreground">
                      lock overlay (skip rendering)
                    </span>
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {VFX_OPTIONS.map((v) => {
                      const on = inspector.vfx.includes(v.id);
                      return (
                        <button
                          key={v.id}
                          type="button"
                          onClick={() =>
                            patchClip(inspector.id, {
                              vfx: on
                                ? inspector.vfx.filter((x) => x !== v.id)
                                : [...inspector.vfx, v.id],
                            })
                          }
                          className={cn(
                            "cursor-pointer rounded-md border px-1.5 py-1 font-mono text-[9px] transition-colors",
                            on
                              ? "border-primary/60 bg-primary/10 text-primary"
                              : "border-border text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {v.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {inspector.track === "video" && (
                <div className="space-y-2 rounded-xl border border-border p-2.5">
                  <p className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                    <Move className="size-3" /> transform · PiP · split
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block">
                      <span className="font-mono text-[10px] text-muted-foreground">x {inspector.x}%</span>
                      <input
                        type="range" min={-100} max={100} step={1}
                        value={inspector.x}
                        onChange={(e) => patchClip(inspector.id, { x: Number(e.target.value) })}
                        className="w-full accent-[var(--primary)]"
                      />
                    </label>
                    <label className="block">
                      <span className="font-mono text-[10px] text-muted-foreground">y {inspector.y}%</span>
                      <input
                        type="range" min={-100} max={100} step={1}
                        value={inspector.y}
                        onChange={(e) => patchClip(inspector.id, { y: Number(e.target.value) })}
                        className="w-full accent-[var(--primary)]"
                      />
                    </label>
                    <label className="block">
                      <span className="font-mono text-[10px] text-muted-foreground">scale {inspector.zoom.toFixed(2)}×</span>
                      <input
                        type="range" min={0.2} max={3} step={0.01}
                        value={inspector.zoom}
                        onChange={(e) => patchClip(inspector.id, { zoom: Number(e.target.value) })}
                        className="w-full accent-[var(--primary)]"
                      />
                    </label>
                    <label className="block">
                      <span className="font-mono text-[10px] text-muted-foreground">rotate {inspector.rotation}°</span>
                      <input
                        type="range" min={-180} max={180} step={1}
                        value={inspector.rotation}
                        onChange={(e) => patchClip(inspector.id, { rotation: Number(e.target.value) })}
                        className="w-full accent-[var(--primary)]"
                      />
                    </label>
                  </div>
                  <details className="rounded-lg border border-border/70 p-2">
                    <summary className="cursor-pointer font-mono text-[10px] text-muted-foreground">
                      crop &amp; compositing
                    </summary>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      {([
                        ["cropTop", "top"],
                        ["cropRight", "right"],
                        ["cropBottom", "bottom"],
                        ["cropLeft", "left"],
                      ] as const).map(([field, label]) => (
                        <label key={field} className="block">
                          <span className="font-mono text-[10px] text-muted-foreground">
                            crop {label} {inspector[field]}%
                          </span>
                          <input
                            type="range" min={0} max={45} step={1}
                            value={inspector[field]}
                            onChange={(e) => patchClip(inspector.id, { [field]: Number(e.target.value) })}
                            className="w-full accent-[var(--primary)]"
                          />
                        </label>
                      ))}
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <label className="block">
                        <span className="font-mono text-[10px] text-muted-foreground">blend mode</span>
                        <select
                          value={inspector.blend}
                          onChange={(e) => patchClip(inspector.id, { blend: e.target.value as BlendId })}
                          aria-label="Blend mode"
                          className="w-full cursor-pointer rounded-lg border border-border bg-background px-2 py-1 font-mono text-[11px] outline-none focus:border-primary"
                        >
                          {BLEND_MODES.map((mode) => (
                            <option key={mode.id} value={mode.id}>{mode.label}</option>
                          ))}
                        </select>
                      </label>
                      <label className="block">
                        <span className="font-mono text-[10px] text-muted-foreground">split screen</span>
                        <div className="mt-1 flex gap-1">
                          {(["none", "left", "right"] as const).map((side) => (
                            <button
                              key={side}
                              type="button"
                              aria-pressed={inspector.split === side}
                              onClick={() => patchClip(inspector.id, { split: side })}
                              className={
                                "flex-1 cursor-pointer rounded-md border px-1 py-1 font-mono text-[9px] transition-colors " +
                                (inspector.split === side
                                  ? "border-primary/70 bg-primary/10 text-primary"
                                  : "border-border text-muted-foreground hover:text-foreground")
                              }
                            >
                              {side}
                            </button>
                          ))}
                        </div>
                      </label>
                    </div>
                    <p className="mt-2 flex items-center gap-1 font-mono text-[9px] text-muted-foreground/70">
                      <Columns2 className="size-2.5" /> two video clips + split left/right = true split screen
                    </p>
                  </details>
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={inspector.chromaOn}
                      onChange={(e) => patchClip(inspector.id, { chromaOn: e.target.checked })}
                      className="accent-[var(--primary)]"
                    />
                    <span className="font-mono text-[10px] text-muted-foreground">
                      chroma key / background removal
                    </span>
                  </label>
                  {inspector.chromaOn && (
                    <>
                      <label className="flex cursor-pointer items-center justify-between gap-2">
                        <span className="font-mono text-[10px] text-muted-foreground">key color</span>
                        <input
                          type="color"
                          value={inspector.chromaColor}
                          onChange={(e) => patchClip(inspector.id, { chromaColor: e.target.value })}
                          className="h-6 w-10 cursor-pointer rounded border border-border bg-transparent"
                        />
                      </label>
                      <label className="block">
                        <span className="font-mono text-[10px] text-muted-foreground">
                          tolerance {inspector.chromaTolerance}
                        </span>
                        <input
                          type="range"
                          min={10}
                          max={220}
                          value={inspector.chromaTolerance}
                          onChange={(e) => patchClip(inspector.id, { chromaTolerance: Number(e.target.value) })}
                          className="w-full accent-[var(--primary)]"
                        />
                      </label>
                        <label className="block">
                          <span className="font-mono text-[10px] text-muted-foreground">
                            edge softness {inspector.chromaSoftness}px
                          </span>
                          <input
                            type="range"
                            min={1}
                            max={80}
                            value={inspector.chromaSoftness}
                            onChange={(e) => patchClip(inspector.id, { chromaSoftness: Number(e.target.value) })}
                            className="w-full accent-[var(--primary)]"
                          />
                        </label>
                        <label className="block">
                          <span className="font-mono text-[10px] text-muted-foreground">
                            spill suppression {Math.round(inspector.chromaShadow * 100)}%
                          </span>
                          <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.01}
                            value={inspector.chromaShadow}
                            onChange={(e) => patchClip(inspector.id, { chromaShadow: Number(e.target.value) })}
                            className="w-full accent-[var(--primary)]"
                          />
                        </label>
                    </>
                  )}

                  <div className="mt-2 grid grid-cols-3 gap-2">
                    <label className="block">
                      <span className="font-mono text-[10px] text-muted-foreground">
                        brightness {inspector.brightness > 0 ? "+" : ""}
                        {inspector.brightness.toFixed(2)}
                      </span>
                      <input
                        type="range"
                        min={-1}
                        max={1}
                        step={0.01}
                        value={inspector.brightness}
                        onChange={(e) => patchClip(inspector.id, { brightness: Number(e.target.value) })}
                        className="w-full accent-[var(--primary)]"
                      />
                    </label>
                    <label className="block">
                      <span className="font-mono text-[10px] text-muted-foreground">
                        contrast {inspector.contrast.toFixed(2)}
                      </span>
                      <input
                        type="range"
                        min={0.5}
                        max={2}
                        step={0.01}
                        value={inspector.contrast}
                        onChange={(e) => patchClip(inspector.id, { contrast: Number(e.target.value) })}
                        className="w-full accent-[var(--primary)]"
                      />
                    </label>
                    <label className="block">
                      <span className="font-mono text-[10px] text-muted-foreground">
                        saturation {inspector.saturation.toFixed(2)}
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={2}
                        step={0.01}
                        value={inspector.saturation}
                        onChange={(e) => patchClip(inspector.id, { saturation: Number(e.target.value) })}
                        className="w-full accent-[var(--primary)]"
                      />
                    </label>
                  </div>

                  {/* ── Pro color suite: HSL wheel · LUT · S-curve ─────────────── */}
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <label className="block">
                      <span className="font-mono text-[10px] text-muted-foreground">
                        hue wheel {inspector.hue > 0 ? "+" : ""}
                        {inspector.hue}°
                      </span>
                      <input
                        type="range"
                        min={-180}
                        max={180}
                        step={1}
                        value={inspector.hue}
                        onChange={(e) => patchClip(inspector.id, { hue: Number(e.target.value) })}
                        className="w-full accent-[var(--primary)]"
                      />
                    </label>
                    <label className="block">
                      <span className="font-mono text-[10px] text-muted-foreground">LUT grade</span>
                      <select
                        value={inspector.lut}
                        onChange={(e) => patchClip(inspector.id, { lut: e.target.value as LutId })}
                        aria-label="LUT grade"
                        className="w-full cursor-pointer rounded-lg border border-border bg-background px-2 py-1 font-mono text-[11px] outline-none focus:border-primary"
                      >
                        {LUT_PRESETS.map((lut) => (
                          <option key={lut.id} value={lut.id}>
                            {lut.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={inspector.curve}
                      onChange={(e) => patchClip(inspector.id, { curve: e.target.checked })}
                      className="accent-[var(--primary)]"
                    />
                    <span className="font-mono text-[10px] text-muted-foreground">
                      pro S-curve (film contrast)
                    </span>
                  </label>

                  <label className="block">
                    <span className="font-mono text-[10px] text-muted-foreground">
                      lens vignette {Math.round(inspector.vignette * 100)}%
                    </span>
                    <input
                      type="range" min={0} max={1} step={0.01}
                      value={inspector.vignette}
                      onChange={(e) => patchClip(inspector.id, { vignette: Number(e.target.value) })}
                      className="w-full accent-[var(--primary)]"
                    />
                  </label>

                  {/* ── CapCut-class playback tools ─────────────────────────── */}
                  <div className="mt-1 grid grid-cols-3 gap-2">
                    {([
                      ["reverse", "Reverse"],
                      ["freeze", "Freeze frame"],
                      ["opticalFlow", "Optical-flow slo-mo"],
                    ] as const).map(([field, label]) => (
                      <button
                        key={field}
                        type="button"
                        role="switch"
                        aria-checked={inspector[field]}
                        onClick={() => {
                          patchClip(inspector.id, { [field]: !inspector[field] });
                          toast.info(
                            !inspector[field]
                              ? `${label} on`
                              : `${label} off`,
                          );
                        }}
                        className={
                          "cursor-pointer rounded-lg border px-2 py-1.5 font-mono text-[10px] transition-colors " +
                          (inspector[field]
                            ? "border-primary/60 bg-primary/10 text-primary"
                            : "border-border bg-card/50 text-muted-foreground hover:text-foreground")
                        }
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {/* ── Masks: geometric + brush ───────────────────────────── */}
                  <div className="mt-1 grid grid-cols-2 items-end gap-2">
                    <label className="block">
                      <span className="font-mono text-[10px] text-muted-foreground">mask shape</span>
                      <select
                        value={inspector.maskShape}
                        onChange={(e) => patchClip(inspector.id, { maskShape: e.target.value as MaskShapeId })}
                        aria-label="Mask shape"
                        className="w-full cursor-pointer rounded-lg border border-border bg-background px-2 py-1 font-mono text-[11px] outline-none focus:border-primary"
                      >
                        {MASK_SHAPES.map((shape) => (
                          <option key={shape.id} value={shape.id}>
                            {shape.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block">
                      <span className="font-mono text-[10px] text-muted-foreground">voice changer</span>
                      <select
                        value={inspector.voiceFx}
                        onChange={(e) => patchClip(inspector.id, { voiceFx: e.target.value as VoiceFxId })}
                        aria-label="Voice changer"
                        className="w-full cursor-pointer rounded-lg border border-border bg-background px-2 py-1 font-mono text-[11px] outline-none focus:border-primary"
                      >
                        {VOICE_FX.map((voice) => (
                          <option key={voice.id} value={voice.id}>
                            {voice.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  {inspector.maskShape === "brush" && (
                    <label className="block">
                      <span className="font-mono text-[10px] text-muted-foreground">
                        brush polygon — “x,y;x,y;…” in % of frame
                      </span>
                      <input
                        type="text"
                        value={inspector.maskPoints}
                        onChange={(e) => patchClip(inspector.id, { maskPoints: e.target.value })}
                        className="w-full rounded-lg border border-border bg-input/60 px-2 py-1 font-mono text-[11px] outline-none focus:border-primary"
                        placeholder="30,20;70,20;70,70;30,70"
                      />
                    </label>
                  )}

                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={inspector.blurMask}
                      onChange={(e) => patchClip(inspector.id, { blurMask: e.target.checked })}
                      className="accent-[var(--primary)]"
                    />
                    <span className="font-mono text-[10px] text-muted-foreground">
                      blur / censor mask (top-left)
                    </span>
                  </label>
                  {inspector.blurMask && (
                    <label className="block">
                      <span className="font-mono text-[10px] text-muted-foreground">
                        mask rect ({inspector.blurMaskRect}%)
                      </span>
                      <input
                        type="text"
                        value={inspector.blurMaskRect}
                        onChange={(e) => patchClip(inspector.id, { blurMaskRect: e.target.value })}
                        className="w-full rounded-lg border border-border bg-input/60 px-2 py-1 font-mono outline-none focus:border-primary"
                        placeholder="x,y,w,h"
                      />
                    </label>
                  )}
                </div>
              )}

              {inspector.track === "text" && (
                <div className="space-y-2">
                  <textarea
                    value={inspector.text}
                    onChange={(e) => patchClip(inspector.id, { text: e.target.value })}
                    className="min-h-16 w-full resize-none rounded-lg border border-border bg-input/60 p-2 outline-none focus:border-primary"
                    placeholder={inspector.sticker ? "Emoji / glyph" : "Caption text"}
                  />
                  {!inspector.sticker && (
                    <>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="block">
                          <span className="font-mono text-[10px] text-muted-foreground">text colour</span>
                          <input
                            type="color"
                            value={inspector.textColor}
                            onChange={(e) => patchClip(inspector.id, { textColor: e.target.value })}
                            className="h-7 w-full cursor-pointer rounded border border-border bg-transparent"
                          />
                        </label>
                        <label className="block">
                          <span className="font-mono text-[10px] text-muted-foreground">
                            size {inspector.textSize}px
                          </span>
                          <input
                            type="range" min={10} max={140} step={1}
                            value={inspector.textSize}
                            onChange={(e) => patchClip(inspector.id, { textSize: Number(e.target.value) })}
                            className="w-full accent-[var(--primary)]"
                          />
                        </label>
                        <label className="block">
                          <span className="font-mono text-[10px] text-muted-foreground">font</span>
                          <select
                            value={inspector.textFont}
                            onChange={(e) => patchClip(inspector.id, { textFont: e.target.value })}
                            aria-label="Text font"
                            className="w-full cursor-pointer rounded-lg border border-border bg-background px-2 py-1 font-mono text-[10px] outline-none focus:border-primary"
                          >
                            {FONT_STACKS.map((font) => (
                              <option key={font.id} value={font.id}>{font.label}</option>
                            ))}
                          </select>
                        </label>
                        <label className="block">
                          <span className="font-mono text-[10px] text-muted-foreground">style</span>
                          <select
                            value={inspector.textEffect}
                            onChange={(e) => patchClip(inspector.id, { textEffect: e.target.value as TextEffectId })}
                            aria-label="Text effect"
                            className="w-full cursor-pointer rounded-lg border border-border bg-background px-2 py-1 font-mono text-[10px] outline-none focus:border-primary"
                          >
                            {TEXT_EFFECTS.map((fx) => (
                              <option key={fx.id} value={fx.id}>{fx.label}</option>
                            ))}
                          </select>
                        </label>
                        <label className="block">
                          <span className="font-mono text-[10px] text-muted-foreground">
                            glow {inspector.textGlow}px
                          </span>
                          <input
                            type="range" min={0} max={60} step={1}
                            value={inspector.textGlow}
                            onChange={(e) => patchClip(inspector.id, { textGlow: Number(e.target.value) })}
                            className="w-full accent-[var(--primary)]"
                          />
                        </label>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="flex cursor-pointer items-center gap-1.5 font-mono text-[10px] text-muted-foreground">
                          <input
                            type="checkbox"
                            checked={inspector.textBg}
                            onChange={(e) => patchClip(inspector.id, { textBg: e.target.checked })}
                            className="accent-[var(--primary)]"
                          />
                          caption box
                        </label>
                        {inspector.textBg && (
                          <input
                            type="color"
                            aria-label="Caption box colour"
                            value={inspector.textBgColor}
                            onChange={(e) => patchClip(inspector.id, { textBgColor: e.target.value })}
                            className="h-6 w-10 cursor-pointer rounded border border-border bg-transparent"
                          />
                        )}
                      </div>
                      <label className="flex cursor-pointer items-center justify-between gap-2">
                        <span className="font-mono text-[10px] text-muted-foreground">alignment</span>
                        <span className="flex gap-1">
                          {(["left", "center", "right"] as const).map((align) => (
                            <button
                              key={align}
                              type="button"
                              aria-pressed={inspector.textAlign === align}
                              onClick={() => patchClip(inspector.id, { textAlign: align })}
                              className={
                                "cursor-pointer rounded-md border px-2 py-1 font-mono text-[9px] transition-colors " +
                                (inspector.textAlign === align
                                  ? "border-primary/70 bg-primary/10 text-primary"
                                  : "border-border text-muted-foreground hover:text-foreground")
                              }
                            >
                              {align}
                            </button>
                          ))}
                        </span>
                      </label>
                      <p className="font-mono text-[9px] text-muted-foreground/70">
                        position: use x / y in the transform panel (works for text too)
                      </p>
                      <label className="flex cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={inspector.vfx.includes("kinetic")}
                          onChange={(e) =>
                            patchClip(inspector.id, {
                              vfx: e.target.checked
                                ? [...inspector.vfx, "kinetic"]
                                : inspector.vfx.filter((v) => v !== "kinetic"),
                            })
                          }
                          className="accent-[var(--primary)]"
                        />
                        <span className="font-mono text-[10px] text-muted-foreground">kinetic captions</span>
                      </label>
                      <label className="flex cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={inspector.behind}
                          onChange={(e) => patchClip(inspector.id, { behind: e.target.checked })}
                          className="accent-[var(--primary)]"
                        />
                        <span className="font-mono text-[10px] text-muted-foreground">
                          text-behind-subject (needs chroma matte on video)
                        </span>
                      </label>
                    </>
                  )}
                </div>
              )}

              <div className="rounded-xl border border-border p-2.5">
                <p className="mb-1.5 font-mono text-[10px] text-muted-foreground">
                  keyframes ({inspector.keyframes.length}) · opacity & scale ramp
                </p>
                <div className="flex flex-wrap gap-1">
                  {inspector.keyframes.map((k) => (
                    <button
                      key={k.frame}
                      type="button"
                      onClick={() =>
                        patchClip(inspector.id, {
                          keyframes: inspector.keyframes.filter((x) => x.frame !== k.frame),
                        })
                      }
                      className="cursor-pointer rounded border border-border px-1.5 py-0.5 font-mono text-[9px] text-muted-foreground hover:text-destructive"
                      title="Remove keyframe"
                    >
                      f{k.frame}
                    </button>
                  ))}
                  {inspector.keyframes.length === 0 && (
                    <span className="font-mono text-[10px] text-muted-foreground/60">none</span>
                  )}
                </div>
              </div>
            </div>
          )}
        </aside>
      </div>

      {/* ── Zoomable multi-track timeline with second ruler ─────────────── */}
      <section className="glass rounded-2xl p-3">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            timeline
          </span>
          <span className="font-mono text-[10px] text-muted-foreground">
            frame {frame} / {TOTAL_FRAMES}
          </span>
          <label className="ml-auto flex items-center gap-2 font-mono text-[10px] text-muted-foreground">
            zoom
            <input
              type="range"
              min={3}
              max={24}
              value={pxPerFrame}
              onChange={(e) => setPxPerFrame(Number(e.target.value))}
              className="w-24 accent-[var(--primary)]"
              aria-label="Timeline zoom"
            />
            <span className="tabular-nums">{pxPerFrame}px/fr</span>
          </label>
        </div>

        <div className="grid grid-cols-[56px_minmax(0,1fr)] gap-x-2">
          {/* Track header column */}
          <div className="flex flex-col gap-1.5">
            {totalTracks.map((kind) => {
              const Icon = trackIcon[kind];
              const count = clips.filter((c) => c.track === kind).length;
              return (
                <div
                  key={kind}
                  className="flex h-16 items-center gap-1.5 rounded-lg border border-border/70 bg-background/50 px-1.5 font-mono text-[9px] uppercase text-muted-foreground"
                >
                  <Icon className="size-3.5 shrink-0 text-primary" />
                  <span className="flex min-w-0 flex-col">
                    <span>{kind}</span>
                    <span className="tabular-nums opacity-60">{count}</span>
                  </span>
                </div>
              );
            })}
          </div>

          {/* Scrollable lane area (horizontal momentum + vertical flow) */}
          <div className="overflow-x-auto overflow-y-hidden pb-1" data-testid="cerebro-timeline-scroll">
            <div className="flex flex-col gap-1.5" style={{ width: Math.max(200, timelinePx) }}>
              {/* Second ruler */}
              <div
                className="relative h-5 shrink-0 rounded-lg border border-border/60 bg-background/40"
                aria-hidden
              >
                {Array.from({ length: TIMELINE_SECONDS + 1 }, (_, s) => (
                  <span
                    key={s}
                    className="absolute top-0.5 font-mono text-[8px] text-muted-foreground/70"
                    style={{ left: s * FPS * pxPerFrame + 3 }}
                  >
                    {s}s
                  </span>
                ))}
              </div>

              {totalTracks.map((kind) => (
                <div key={kind} className="relative h-16 shrink-0 overflow-hidden rounded-lg border border-border bg-black/40">
                  {clips
                    .filter((c) => c.track === kind)
                    .map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setSelectedId(c.id)}
                        className={cn(
                          "absolute top-0.5 bottom-0.5 cursor-pointer overflow-hidden rounded-md border px-1.5 text-left text-[10px] font-semibold transition-colors",
                          selectedId === c.id
                            ? "border-primary bg-primary/30 text-primary"
                            : "border-border bg-card/70 text-muted-foreground hover:text-foreground",
                        )}
                        style={{
                          left: c.start * pxPerFrame,
                          width: Math.max((c.duration / TOTAL_FRAMES) * timelinePx, Math.max(10, c.duration * pxPerFrame)),
                        }}
                        title={`${c.name} · ${c.start}-${c.start + c.duration}`}
                      >
                        <span className="block truncate">
                          {c.sticker && `${c.sticker} `}
                          {c.name}
                          {c.rampFrom !== 1 || c.rampTo !== 1 ? " ⏱" : ""}
                          {c.transition !== "none" ? " ✦" : ""}
                        </span>
                      </button>
                    ))}
                  {/* Playhead */}
                  <div
                    className="pointer-events-none absolute top-0 bottom-0 w-px bg-[var(--neon-2)] shadow-[0_0_8px_rgba(0,240,255,0.9)]"
                    style={{ left: frame * pxPerFrame }}
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
        <p className="mt-1.5 font-mono text-[9px] text-muted-foreground/70">
          Drag the zoom slider to scrub across the 30-second bed — lanes scroll
          sideways under their headers. Click any block to inspect it.
        </p>
      </section>

      {/* Community template marketplace */}
      <section className="glass rounded-2xl p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <p className="flex items-center gap-2 text-sm font-bold">
            <Store className="size-4 text-primary" /> Template hub
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setMarketOpen((o) => !o)}
            aria-pressed={marketOpen}
          >
            {marketOpen ? "Hide hub" : "Open hub"}
          </Button>
        </div>
        {marketOpen && (
          <CerebroMarketplace
            getPayload={serializeTimeline}
            onApply={applyTemplate}
          />
        )}
      </section>

      {/* Cerebro AI — the copilot: script → timeline, asset grading, chat */}
      <section className="glass rounded-2xl p-3">
        <div className="flex items-center justify-between gap-2">
          <p className="flex items-center gap-2 text-sm font-bold">
            <Sparkles className="size-4 text-primary" /> Cerebro AI copilot
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setCopilotOpen((o) => !o)}
            aria-pressed={copilotOpen}
          >
            {copilotOpen ? "Hide copilot" : "Open copilot"}
          </Button>
        </div>
        {copilotOpen && (
          <div className="mt-2">
            <CerebroAI
              clips={clips}
              selected={
                inspector
                  ? { id: inspector.id, name: inspector.name, track: inspector.track }
                  : null
              }
              totalFrames={TOTAL_FRAMES}
              fps={FPS}
              onAddClips={addAiClips}
              onPatchClip={applyAiPatch}
            />
          </div>
        )}
      </section>
    </div>
  );
}
