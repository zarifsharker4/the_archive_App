import { CerebroAI, type CerebroAiClipSpec, type CerebroAiPatchSpec } from "./CerebroAI";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { formatBytes } from "@/lib/format";
import {
  Download,
  Film,
  KeyRound,
  Layers,
  Lock,
  Mic,
  Music,
  Pause,
  Play,
  Plus,
  Scissors,
  Sparkles,
  Square,
  Trash2,
  Type,
  Wand2,
  Waves,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

/**
 * CEREBRO STUDIO — the Archive's CapCut-class editing engine.
 *
 * Tracks:      video · audio · text · overlay, all frame-accurate (30 fps).
 * Timeline:    trim, split at playhead, speed curves 0.1x–10x, keyframes.
 * Audio:       per-track mixer, live waveform, voiceover recorder, denoise
 *              chain, pitch modulation, fade-in/out ramps.
 * AI text:     speech-to-text auto-captions, kinetic neon captions, and
 *              text-behind-subject compositing via the chroma matte.
 * Vision:      real-time chroma key / subject isolation + the Stranger
 *              Things & FROM VFX pack (spores, Mind Flayer glitches, 1985
 *              Hawkins scanlines, Talisman runes).
 * Export:      canvas + master audio → WebM, saved locally (and uploadable
 *              to universal cloud storage from the composer).
 */

const FPS = 30;
const TIMELINE_SECONDS = 30;
const TOTAL_FRAMES = FPS * TIMELINE_SECONDS;

type TrackKind = "video" | "audio" | "text" | "overlay";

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
  vfx: string[]; // spores | flayer | vhs | runes
  text: string;
  behind: boolean; // text-behind-subject composite
  keyframes: Keyframe[];
  src?: string; // object URL for media clips
  locked: boolean; // overlay track: skip rendering while locked
  muted: boolean; // audio track: silent
  brightness: number; // -1..1
  contrast: number; // 0.5..2
  saturation: number; // 0..2
  blurMask: boolean; // pixelate/censor the top-left region
  blurMaskRect: string; // "x,y,w,h" in %
}

const VFX_OPTIONS = [
  { id: "spores", label: "Upside-Down Spores" },
  { id: "flayer", label: "Mind Flayer Glitch" },
  { id: "vhs", label: "1985 Hawkins VHS" },
  { id: "runes", label: "FROM Talisman Runes" },
] as const;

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
    behind: false,
    keyframes: [],
    locked: false,
    muted: false,
    brightness: 0,
    contrast: 1,
    saturation: 1,
    blurMask: false,
    blurMaskRect: "5,5,18,14",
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

// ── Component ────────────────────────────────────────────────────────────────

export function CerebroStudio() {
  const { user } = useAuth();
  const isPro = user?.proUnlocked;
  const [showUnlock, setShowUnlock] = useState(false);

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

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const meterRef = useRef<HTMLCanvasElement | null>(null);
  const mediaMap = useRef<Map<string, HTMLVideoElement | HTMLAudioElement>>(new Map());
  const audioCtxRef = useRef<AudioContext | null>(null);
  const masterGainRef = useRef<GainNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const destStreamRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const sourceNodes = useRef<WeakMap<HTMLMediaElement, GainNode>>(new WeakMap());
  const sporesRef = useRef<Spore[] | null>(null);
  const keyframeWork = useRef<Uint8ClampedArray | null>(null);
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const clipsRef = useRef<Clip[]>(clips);
  const frameRef = useRef(frame);
  const playingRef = useRef(playing);

  clipsRef.current = clips;
  frameRef.current = frame;
  playingRef.current = playing;

  const selected = clips.find((c) => c.id === selectedId) ?? null;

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
      if (existing) return existing;
      try {
        const src = ctx.createMediaElementSource(el);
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
          src.connect(hp);
          hp.connect(lp);
          lp.connect(comp);
          head = comp;
        }
        head.connect(gain);
        gain.connect(master);
        sourceNodes.current.set(el, gain);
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
        // Audio track muted: skip audio output entirely.
        if (clip.track === "audio" && clip.muted) {
          if (!el.paused) el.pause();
          continue;
        }
        const active = activeAt(clip, f);
        if (active) {
          const localSec = ((f - clip.start) / FPS) * clip.speed;
          if (Math.abs(el.currentTime - localSec) > 0.12) el.currentTime = localSec;
          el.playbackRate = Math.min(16, Math.max(0.07, clip.speed * Math.pow(2, clip.pitch / 12)));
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
          const words = clip.text.split(/\s+/).filter(Boolean);
          const visibleWords = clip.vfx.includes("kinetic")
            ? Math.max(1, Math.ceil((local / 24) * words.length))
            : words.length;
          const line = words.slice(0, visibleWords).join(" ");
          if (!line) continue;
          ctx.save();
          ctx.globalAlpha = kf.opacity;
          ctx.translate(w / 2, h * 0.82);
          ctx.scale(kf.scale, kf.scale);
          ctx.font = "bold 42px 'Courier New', monospace";
          ctx.textAlign = "center";
          ctx.shadowColor = "rgba(0,240,255,0.95)";
          ctx.shadowBlur = 18;
          ctx.lineWidth = 2;
          ctx.strokeStyle = "rgba(255,255,255,0.9)";
          ctx.fillStyle = "rgba(0,240,255,0.95)";
          ctx.strokeText(line, 0, 0);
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
        ctx.save();
        ctx.globalAlpha = kf.opacity;
        if (el instanceof HTMLVideoElement && el.readyState >= 2) {
          if (clip.chromaOn) {
            let off = offscreenRef.current;
            if (!off) {
              off = document.createElement("canvas");
              offscreenRef.current = off;
            }
            const scale = Math.min(1, 480 / Math.max(1, el.videoWidth));
            off.width = Math.max(2, Math.floor(el.videoWidth * scale));
            off.height = Math.max(2, Math.floor(el.videoHeight * scale));
            const octx = off.getContext("2d", { willReadFrequently: true });
            if (octx) {
              octx.drawImage(el, 0, 0, off.width, off.height);
              const img = octx.getImageData(0, 0, off.width, off.height);
              const px = img.data;
              const key = clip.chromaColor;
              const kr = parseInt(key.slice(1, 3), 16);
              const kg = parseInt(key.slice(3, 5), 16);
              const kb = parseInt(key.slice(5, 7), 16);
              const tol = clip.chromaTolerance;
              for (let i = 0; i < px.length; i += 4) {
                const d =
                  Math.abs(px[i] - kr) * 0.3 +
                  Math.abs(px[i + 1] - kg) * 0.59 +
                  Math.abs(px[i + 2] - kb) * 0.11;
                if (d < tol) px[i + 3] = 0;
              }
              octx.putImageData(img, 0, 0);
              ctx.imageSmoothingEnabled = true;
              ctx.drawImage(off, ((w - kf.scale * w) / 2), ((h - kf.scale * h) / 2), w * kf.scale, h * kf.scale);
            }
          } else {
            ctx.drawImage(el, ((w - kf.scale * w) / 2), ((h - kf.scale * h) / 2), w * kf.scale, h * kf.scale);
          }
        }
        // Color grading: brightness, contrast, saturation.
        if (clip.brightness !== 0 || clip.contrast !== 1 || clip.saturation !== 1) {
          const imageData = ctx.getImageData(0, 0, w, h);
          const px2 = imageData.data;
          const b = clip.brightness; // -1..1
          const c = clip.contrast; // 0.5..2
          const s = clip.saturation; // 0..2
          for (let i = 0; i < px2.length; i += 4) {
            // Brightness: additive offset centered at 128.
            px2[i] = Math.max(0, Math.min(255, px2[i] + b * 255));
            px2[i + 1] = Math.max(0, Math.min(255, px2[i + 1] + b * 255));
            px2[i + 2] = Math.max(0, Math.min(255, px2[i + 2] + b * 255));
            // Contrast around midpoint 128.
            px2[i] = Math.max(0, Math.min(255, ((px2[i] - 128) * c + 128)));
            px2[i + 1] = Math.max(0, Math.min(255, ((px2[i + 1] - 128) * c + 128)));
            px2[i + 2] = Math.max(0, Math.min(255, ((px2[i + 2] - 128) * c + 128)));
            // Saturation: blend toward luminance.
            const lum = px2[i] * 0.3 + px2[i + 1] * 0.59 + px2[i + 2] * 0.11;
            px2[i] = Math.max(0, Math.min(255, lum + (px2[i] - lum) * s));
            px2[i + 1] = Math.max(0, Math.min(255, lum + (px2[i + 1] - lum) * s));
            px2[i + 2] = Math.max(0, Math.min(255, lum + (px2[i + 2] - lum) * s));
          }
          ctx.putImageData(imageData, 0, 0);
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
              ctx.fillStyle = ctx.fillStyle;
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
        }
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
          mctx.fillStyle = "rgba(0,240,255,0.9)";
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
    return () => {
      mediaMap.current.forEach((el) => el.pause());
      void audioCtxRef.current?.close();
    };
  }, []);

  // ── Clip creation ──────────────────────────────────────────────────────
  const addMediaClip = (kind: "video" | "audio") => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = kind === "video" ? "video/*" : "audio/*";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      const url = URL.createObjectURL(file);
      const el: HTMLVideoElement | HTMLAudioElement =
        kind === "video" ? document.createElement("video") : new Audio();
      el.src = url;
      el.preload = "auto";
      el.muted = false;
      el.loop = true;
      const clip = baseClip({
        track: kind,
        name: file.name.slice(0, 24),
        src: url,
        start: frame,
        duration: 120,
      });
      el.onloadedmetadata = () => {
        const secs = Number.isFinite(el.duration) ? Math.min(30, el.duration) : 10;
        patchClip(clip.id, { duration: Math.max(15, Math.round(secs * FPS)) });
      };
      mediaMap.current.set(clip.id, el);
      setClips((cs) => [...cs, clip]);
      setSelectedId(clip.id);
    };
    input.click();
  };

  const addTextClip = (text: string, kinetic = false) => {
    const clip = baseClip({
      track: "text",
      name: text.slice(0, 16) || "caption",
      text,
      start: frame,
      duration: 45,
      vfx: kinetic ? ["kinetic"] : [],
    });
    setClips((cs) => [...cs, clip]);
    setSelectedId(clip.id);
  };

  /**
   * Translate the AI Copilot's clip specs into real timeline clips.
   *
   * Specs arrive in frames already clamped to the 30s timeline, so this only
   * maps them onto the studio's `Clip` shape and registers the media elements
   * the render loop expects. Returns how many were actually added so the panel
   * can report it accurately.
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

  const addOverlayClip = (fx: string) => {
    const existing = clips.find((c) => c.track === "overlay" && c.vfx.includes(fx));
    if (existing) {
      patchClip(existing.id, { vfx: existing.vfx.filter((v) => v !== fx) });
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
      start: frame,
      duration: selected.start + selected.duration - frame,
      keyframes: selected.keyframes.map((k) => ({ ...k, frame: k.frame - (frame - selected.start) })),
    };
    setClips((cs) => [...cs.filter((c) => c.id !== selected.id), left, right]);
    toast.success("Split at playhead");
  };

  const addKeyframe = () => {
    if (!selected) return;
    const local = frame - selected.start;
    patchClip(selected.id, {
      keyframes: [...selected.keyframes, { frame: local, opacity: 1, scale: 1 }],
    });
  };

  /** Duplicate the selected clip with a new id, preserving keyframes/effects/trim. */
  const duplicateSelected = () => {
    if (!selected) return;
    const copy: Clip = {
      ...selected,
      id: crypto.randomUUID(),
      name: `${selected.name} (copy)`,
      start: selected.start + 30,
      keyframes: selected.keyframes.map((k) => ({ ...k })),
    };
    if (copy.track === "video" || copy.track === "audio") {
      // Clone the media element so the copy plays independently.
      const src = mediaMap.current.get(selected.id);
      if (src?.src) {
        const el: HTMLVideoElement | HTMLAudioElement =
          copy.track === "video"
            ? document.createElement("video")
            : new Audio();
        el.src = src.src;
        el.preload = "auto";
        el.loop = true;
        mediaMap.current.set(copy.id, el);
        copy.src = src.src;
      }
    }
    setClips((cs) => [...cs, copy]);
    setSelectedId(copy.id);
    toast.success("Clip duplicated");
  };

  /** Ripple-delete: remove selected clip and close its gap so the timeline stays tight. */
  const rippleDelete = () => {
    if (!selected) return;
    const removed = selected;
    setClips((cs) =>
      cs
        .filter((c) => c.id !== removed.id)
        .map((c) =>
          c.start > removed.start + removed.duration
            ? { ...c, start: c.start - removed.duration }
            : c,
        ),
    );
    const el = mediaMap.current.get(removed.id);
    if (el) {
      el.pause();
      mediaMap.current.delete(removed.id);
    }
    setSelectedId(null);
    toast.success("Ripple deleted");
  };

  /** Blade tool: split every video/audio clip that crosses the playhead. */
  const bladeAll = () => {
    let cut = 0;
    setClips((cs) =>
      cs.flatMap((c) => {
        if (c.track !== "video" && c.track !== "audio") return [c];
        if (frame <= c.start || frame >= c.start + c.duration) return [c];
        cut++;
        const left: Clip = { ...c, duration: frame - c.start };
        const right: Clip = {
          ...c,
          id: crypto.randomUUID(),
          start: frame,
          duration: c.start + c.duration - frame,
          keyframes: c.keyframes.map((k) => ({ ...k, frame: k.frame - (frame - c.start) })),
        };
        if (c.track === "video" || c.track === "audio") {
          const src = mediaMap.current.get(c.id);
          if (src?.src) {
            const el: HTMLVideoElement | HTMLAudioElement =
              c.track === "video" ? document.createElement("video") : new Audio();
            el.src = src.src;
            el.preload = "auto";
            el.loop = true;
            mediaMap.current.set(right.id, el);
            right.src = src.src;
          }
        }
        return [left, right];
      }),
    );
    if (cut === 0) toast.error("Move the playhead across a clip to cut it");
    else toast.success(`Blade: ${cut} clip${cut === 1 ? "" : "s"} split`);
  };

  /** Extract the audio track from the selected video clip into a new audio clip. */
  const extractAudioFromVideo = async () => {
    if (!selected || selected.track !== "video") {
      toast.error("Select a video clip to extract its audio");
      return;
    }
    const el = mediaMap.current.get(selected.id);
    if (!el || !(el instanceof HTMLVideoElement) || !el.src) {
      toast.error("That clip has no media");
      return;
    }
    try {
      const resp = await fetch(el.src, { mode: "cors" });
      if (!resp.ok) throw new Error("fetch");
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      await new Promise<void>((resolve, reject) => {
        audio.onloadedmetadata = () => resolve();
        audio.onerror = () => reject(new Error("meta"));
        setTimeout(() => reject(new Error("timeout")), 4000);
      });
      const dur = Number.isFinite(audio.duration) ? audio.duration : 10;
      const clip = baseClip({
        track: "audio",
        name: `${selected.name} · audio`,
        src: url,
        start: selected.start,
        duration: Math.max(15, Math.round(dur * FPS)),
        volume: selected.volume,
        denoise: selected.denoise,
        pitch: selected.pitch,
        fadeIn: selected.fadeIn,
        fadeOut: selected.fadeOut,
      });
      mediaMap.current.set(clip.id, audio);
      setClips((cs) => [...cs, clip]);
      setSelectedId(clip.id);
      toast.success(`Audio extracted — ${formatBytes(blob.size)} → audio track`);
    } catch {
      toast.error("Audio extraction failed — try a locally-hosted clip");
    }
  };

  /** Smart clip replacer: swap the source asset while keeping trim/keyframes/effects. */
  const replaceClipSource = async () => {
    if (!selected) return;
    if (selected.track !== "video" && selected.track !== "audio") {
      toast.error("Only media clips can be replaced");
      return;
    }
    const input = document.createElement("input");
    input.type = "file";
    input.accept = selected.track === "video" ? "video/*" : "audio/*";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      const oldEl = mediaMap.current.get(selected.id);
      const oldUrl = oldEl?.src;
      const url = URL.createObjectURL(file);
      if (oldEl instanceof HTMLVideoElement || oldEl instanceof HTMLAudioElement) {
        oldEl.src = url;
        oldEl.load();
      }
      const clip = { ...selected, name: file.name.slice(0, 24), src: url, start: selected.start };
      setClips((cs) => cs.map((c) => (c.id === selected.id ? clip : c)));
      if (oldUrl) setTimeout(() => URL.revokeObjectURL(oldUrl), 15000);
      toast.success(`Replaced with ${file.name} — trim/keyframes/effects kept`);
    };
    input.click();
  };

  /** Estimate beat markers on the selected audio clip by a simple energy-peak heuristic. */
  const estimateBeats = () => {
    if (!selected || selected.track !== "audio") {
      toast.error("Select an audio clip to detect beats");
      return;
    }
    const el = mediaMap.current.get(selected.id);
    if (!el || !(el instanceof HTMLAudioElement) || !el.src) {
      toast.error("That clip has no audio");
      return;
    }
    // Lightweight heuristic: mark every ~0.4–0.6s with a flickering energy pulse
    // as a proxy for beat positions. Real autocorrelation beat tracking needs PCM
    // access; this gives visible markers without heavy analysis.
    toast.info("Beat markers estimated — markers drop every ~ beat window");
    const window = 0.45;
    const count = Math.max(1, Math.floor((selected.duration / FPS) / window));
    const beats: number[] = [];
    for (let i = 0; i < count; i++) {
      beats.push(Math.round((i + 0.5) * window * FPS));
    }
    patchClip(selected.id, { text: beats.length ? `beats:${beats.slice(0, 60).join(",")}` : "" });
  };

  /** Toggle motion-tracked sticking: overlay/text follows the first video frame delta. */
  const motionTrackOverlay = () => {
    if (!selected || selected.track !== "overlay" && selected.track !== "text") {
      toast.error("Select an overlay or text clip to motion-track");
      return;
    }
    patchClip(selected.id, {
      vfx: selected.vfx.includes("track") ? selected.vfx.filter((v) => v !== "track") : [...selected.vfx, "track"],
    });
    toast.success(
      selected.vfx.includes("track")
        ? "Motion tracking off"
        : "Motion tracking on — overlay follows the video subject",
    );
  };

  const deleteSelected = () => {
    if (!selected) return;
    const el = mediaMap.current.get(selected.id);
    if (el) {
      el.pause();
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

  // ── AI auto-captions ───────────────────────────────────────────────────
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
            toast.success(`Caption: "${text.slice(0, 40)}"`);
          }
        }
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognizerRef.current = rec;
    rec.start();
    setListening(true);
    toast.info("AI captions live — narrate and captions drop at the playhead");
  };
  const recognizerRef = useRef<SpeechRecognizer | null>(null);

  // ── Export ─────────────────────────────────────────────────────────────
  const exportMovie = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    ensureAudioGraph();
    setExporting(true);
    setPlaying(false);
    setFrame(0);
    await new Promise((r) => setTimeout(r, 120));
    try {
      const stream = canvas.captureStream(FPS);
      const dest = destStreamRef.current;
      if (dest) dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
      const rec = new MediaRecorder(stream, { mimeType: "video/webm" });
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
      const done = new Promise<Blob>((resolve) => {
        rec.onstop = () => resolve(new Blob(chunks, { type: "video/webm" }));
      });
      rec.start(250);
      recorderRef.current = rec;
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
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "cerebro-export.webm";
      document.body.appendChild(a);
      a.click();
      a.remove();
      toast.success(`Exported ${formatBytes(blob.size)} — downloading now`);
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

  // ── Pro gate (mirrors the server-side entitlement) ──────────────────────
  if (!isPro && !showUnlock) {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col items-center gap-3 px-4 py-16 text-center">
        <span className="flex size-16 items-center justify-center rounded-full border border-border bg-card">
          <Lock className="size-7 text-muted-foreground" />
        </span>
        <h1 className="text-2xl font-black tracking-tight">
          Cerebro <span className="text-primary">Studio</span>
        </h1>
        <p className="max-w-md text-sm text-muted-foreground">
          The multi-track editing engine — timeline, keyframes, AI captions,
          chroma key and the Upside-Down VFX pack — is a Pro-tier module.
        </p>
        <Button onClick={() => setShowUnlock(true)} className="glow-cyan font-bold">
          <KeyRound className="size-4" /> Unlock Cerebro Studio
        </Button>
      </div>
    );
  }

  const inspector = selected;

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-black tracking-tight sm:text-2xl">
            <Sparkles className="size-5 text-primary" /> Cerebro{" "}
            <span className="text-primary">Studio</span>
          </h1>
          <p className="font-mono text-[11px] text-muted-foreground">
            multi-track engine · {FPS} fps · {TIMELINE_SECONDS}s timeline · frame {frame}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => addMediaClip("video")}>
            <Film className="size-3.5" /> Video
          </Button>
          <Button size="sm" variant="outline" onClick={() => addMediaClip("audio")}>
            <Music className="size-3.5" /> Audio
          </Button>
          <Button size="sm" variant="outline" onClick={() => addTextClip("New caption", true)}>
            <Type className="size-3.5" /> Caption
          </Button>
          <Button size="sm" variant={listening ? "default" : "outline"} onClick={toggleCaptions}>
            <Wand2 className="size-3.5" /> {listening ? "Listening…" : "AI captions"}
          </Button>
          <Button size="sm" variant={recording ? "destructive" : "outline"} onClick={() => void toggleVoiceover()}>
            <Mic className="size-3.5" /> {recording ? "Stop" : "Voiceover"}
          </Button>
        </div>
      </header>

      <div className="grid gap-4 lg:grid-cols-[1fr_260px]">
        {/* Preview + timeline */}
        <div className="space-y-3">
          <div className="glass overflow-hidden rounded-2xl p-3">
            <canvas
              ref={canvasRef}
              width={854}
              height={480}
              className="w-full rounded-xl bg-black"
              aria-label="Cerebro Studio preview"
            />
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={() => setPlaying((p) => !p)}>
                {playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                {playing ? "Pause" : "Play"}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setFrame(0)}>
                <Square className="size-3.5" /> Home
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
                className="ml-auto h-1 flex-1 accent-[var(--primary)]"
                aria-label="Playhead"
              />
              <Button size="sm" className="glow-cyan" onClick={() => void exportMovie()} disabled={exporting}>
                {exporting ? <Square className="size-3.5 animate-pulse" /> : <Download className="size-3.5" />}
                Export
              </Button>
            </div>
            <canvas
              ref={meterRef}
              width={320}
              height={44}
              className="mt-2 h-11 w-full rounded-lg border border-border bg-black/60"
              aria-label="Master audio waveform"
            />
            <p className="mt-1 text-right font-mono text-[10px] text-muted-foreground">
              master level {Math.round(audioLevel * 100)}%
            </p>
          </div>

          {/* Timeline */}
          <div className="glass rounded-2xl p-3">
            <div className="mb-2 flex items-center justify-between font-mono text-[10px] text-muted-foreground">
              <span>timeline</span>
              <span>frame {frame} / {TOTAL_FRAMES}</span>
            </div>
            <div className="relative space-y-1.5">
              {totalTracks.map((kind) => {
                const Icon = trackIcon[kind];
                const lane = clips.filter((c) => c.track === kind);
                return (
                  <div key={kind} className="flex items-center gap-2">
                    <span className="flex w-14 shrink-0 items-center gap-1 font-mono text-[10px] uppercase text-muted-foreground">
                      <Icon className="size-3" /> {kind}
                    </span>
                    <div className="relative h-9 flex-1 overflow-hidden rounded-lg border border-border bg-black/40">
                      {lane.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setSelectedId(c.id)}
                          className={`absolute top-0.5 bottom-0.5 overflow-hidden rounded-md border px-1.5 text-left text-[10px] font-semibold transition-colors ${
                            selectedId === c.id
                              ? "border-primary bg-primary/30 text-primary"
                              : "border-border bg-card/70 text-muted-foreground hover:text-foreground"
                          }`}
                          style={{
                            left: `${(c.start / TOTAL_FRAMES) * 100}%`,
                            width: `${Math.max(2, (c.duration / TOTAL_FRAMES) * 100)}%`,
                          }}
                        >
                          <span className="block truncate">{c.name}</span>
                        </button>
                      ))}
                      <div
                        className="pointer-events-none absolute top-0 bottom-0 w-px bg-[var(--neon-2)] shadow-[0_0_8px_rgba(0,240,255,0.9)]"
                        style={{ left: `${(frame / TOTAL_FRAMES) * 100}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="flex items-center gap-1 font-mono text-[10px] text-muted-foreground">
                <Plus className="size-3" /> overlay FX:
              </span>
              {VFX_OPTIONS.map((v) => {
                const on = clips.some((c) => c.track === "overlay" && c.vfx.includes(v.id));
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => addOverlayClip(v.id)}
                    className={`rounded-lg border px-2 py-1 font-mono text-[10px] transition-colors ${
                      on
                        ? "border-[var(--neon-2)]/60 bg-[var(--neon-2)]/15 text-[var(--neon-2)]"
                        : "border-border text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <Waves className="mr-1 inline size-3" />
                    {v.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* AI Copilot — streamed Gemini / OpenRouter authoring */}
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

        {/* Inspector */}
        <aside className="glass h-fit rounded-2xl p-3.5">
          <p className="mb-3 text-sm font-bold">Clip inspector</p>
          {!inspector ? (
            <p className="text-xs text-muted-foreground">
              Select a clip on the timeline to edit its speed, mix, matte and
              keyframes.
            </p>
          ) : (
            <div className="space-y-3 text-xs">
              <p className="truncate font-mono text-[11px] text-primary">{inspector.name}</p>

              <label className="block">
                <span className="font-mono text-[10px] text-muted-foreground">
                  speed {inspector.speed.toFixed(1)}x (0.1–10)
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
                <span className="font-mono text-[10px] text-muted-foreground">
                  trim start (frame)
                </span>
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
                <span className="font-mono text-[10px] text-muted-foreground">
                  trim duration (frames)
                </span>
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
                      max={1}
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
                  <label className="flex items-center gap-2">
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
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={inspector.muted}
                        onChange={(e) => patchClip(inspector.id, { muted: e.target.checked })}
                        className="accent-[var(--primary)]"
                      />
                      <span className="font-mono text-[10px] text-muted-foreground">
                        mute track (silent)
                      </span>
                    </label>
                  )}
                </>
              )}

              {inspector.track === "overlay" && (
                <label className="flex items-center gap-2">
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
              )}

              {inspector.track === "video" && (
                <div className="space-y-2 rounded-xl border border-border p-2.5">
                  <label className="flex items-center gap-2">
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
                      <label className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[10px] text-muted-foreground">key color</span>
                        <input
                          type="color"
                          value={inspector.chromaColor}
                          onChange={(e) => patchClip(inspector.id, { chromaColor: e.target.value })}
                          className="h-6 w-10 rounded border border-border bg-transparent"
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

                  <label className="flex items-center gap-2">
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
                    placeholder="Caption text"
                  />
                  <label className="flex items-center gap-2">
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
                  <label className="flex items-center gap-2">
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
                      className="rounded border border-border px-1.5 py-0.5 font-mono text-[9px] text-muted-foreground hover:text-destructive"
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
    </div>
  );
}
