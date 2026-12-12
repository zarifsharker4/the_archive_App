import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAiStream } from "@/hooks/use-ai-stream";
import type { AiProvider } from "@/lib/ai-stream";
import { api } from "@/convex/_generated/api";
import { useQuery } from "convex/react";
import {
  Captions,
  Clapperboard,
  Languages,
  Loader2,
  ListOrdered,
  Send,
  Sparkles,
  Square,
  Wand2,
  X,
} from "lucide-react";
import { useCallback, useState } from "react";
import { toast } from "sonner";

/**
 * CEREBRO AI — the OpenRouter-powered copilot wired into Cerebro Studio.
 *
 * One dedicated assistant on one engine (OpenRouter, bring-your-own-key): the
 * old generic "Gemini / Archive / Henderson" provider pane is gone, and no
 * Google AI Studio credential is read anywhere in this path.
 *
 * Five modes, all served by the streaming endpoint in `src/convex/aiStudio.ts`:
 *
 *   script    — a script or idea becomes video/text/overlay clips
 *   captions  — a script becomes kinetic caption clips, in order
 *   timeline  — the current arrangement is re-timed / re-graded
 *   asset     — the selected clip gets grading, matte and VFX decisions
 *   chat      — free-form editing advice, streamed as plain text
 *
 * Every token is rendered as it arrives (the hook holds the growing string), so
 * a long generation never sits behind an opaque spinner. Structured modes ask
 * the model for JSON and apply it through the callbacks the studio passes in;
 * additive results (clips, captions) are applied automatically, while edits to
 * existing clips are previewed first and applied on a click so nothing is
 * changed behind the editor's back.
 */

export type CerebroAiTrack = "video" | "audio" | "text" | "overlay";

export interface CerebroAiClipSpec {
  track: CerebroAiTrack;
  name: string;
  text?: string;
  /** Frames. Seconds are converted with the studio's own fps. */
  start?: number;
  duration?: number;
  speed?: number;
  volume?: number;
  vfx?: string[];
  kinetic?: boolean;
}

export interface CerebroAiPatchSpec {
  speed?: number;
  volume?: number;
  brightness?: number;
  contrast?: number;
  saturation?: number;
  chromaOn?: boolean;
  chromaColor?: string;
  chromaTolerance?: number;
  denoise?: boolean;
  pitch?: number;
  vfx?: string[];
  muted?: boolean;
  locked?: boolean;
  blurMask?: boolean;
  text?: string;
}

export interface CerebroAiTarget {
  id: string;
  name: string;
  track: string;
}

interface CerebroAiProps {
  clips: CerebroAiTarget[];
  selected: CerebroAiTarget | null;
  totalFrames: number;
  fps: number;
  onAddClips: (specs: CerebroAiClipSpec[]) => number;
  onPatchClip: (id: string, patch: CerebroAiPatchSpec) => void;
}

type Mode = "script" | "captions" | "timeline" | "asset" | "translate" | "chat";

const MODES: {
  id: Mode;
  label: string;
  hint: string;
  icon: typeof Sparkles;
  placeholder: string;
}[] = [
  {
    id: "script",
    label: "Script → Video",
    hint: "Turns a script or idea into timed clips on the timeline.",
    icon: Clapperboard,
    placeholder:
      "A 20-second teaser: a fog-covered town at dawn, a walkie-talkie crackles, a boy on a bike, then the title card slams in.",
  },
  {
    id: "captions",
    label: "Auto Captions",
    hint: "Splits a script into kinetic caption clips, in order.",
    icon: Captions,
    placeholder: "Paste the narration or dialogue to caption…",
  },
  {
    id: "timeline",
    label: "Timeline Logic",
    hint: "Re-times, trims and grades the clips already on the timeline.",
    icon: ListOrdered,
    placeholder: "Make the hook punchier and push the second half darker and slower…",
  },
  {
    id: "asset",
    label: "Asset Processing",
    hint: "Decides grading, chroma matte and VFX for the selected clip.",
    icon: Wand2,
    placeholder: "This shot is flat and green-screen backed — make it cinematic.",
  },
  {
    id: "translate",
    label: "Translate captions",
    hint: "Translates the selected caption clip — review, then Apply.",
    icon: Languages,
    placeholder: "Translate this caption into Spanish, keeping it under 12 words…",
  },
  {
    id: "chat",
    label: "Ask Cerebro",
    hint: "Free-form editing questions, answered as it streams.",
    icon: Sparkles,
    placeholder: "How do I keep a 30-second cut from feeling slow?",
  },
];

/**
 * Cerebro AI is OpenRouter-backed, full stop.
 *
 * The studio used to expose a generic "Gemini · Archive · Henderson" provider
 * pane and then a Gemini-only copilot. Both are gone: the copilot is one
 * dedicated assistant on one transport (OpenRouter), and a member's own
 * OpenRouter key replaces the deployment key for their requests.
 */
const CEREBRO_PROVIDER: AiProvider = "cerebro";

const VFX_IDS = ["spores", "flayer", "vhs", "runes"] as const;

/** Provider personas / output contracts. */
function systemFor(mode: Mode, ctx: string): string {
  const base =
    "You are Cerebro AI, the editing brain inside Cerebro Studio, a " +
    "CapCut-class multi-track editor. Be decisive and production-ready.";
  switch (mode) {
    case "script":
      return `${base} Convert the user's script or idea into an editable timeline. Reply with ONLY minified JSON, no prose, in this exact shape: {"clips":[{"track":"video"|"text"|"overlay","name":string,"text":string,"startSec":number,"durationSec":number,"vfx":string[],"kinetic":boolean}]}. Allowed vfx ids: ${VFX_IDS.join(", ")}. Keep every clip inside a 30 second timeline, start at 0 and do not overlap clips on the same track. Use the text track for on-screen titles and the overlay track for full-length VFX passes.`;
    case "captions":
      return `${base} Split the user's script into sequential caption lines. Reply with ONLY minified JSON: {"captions":[string,...]}. Each line is at most 12 words, no numbering, no quotes inside, no timecodes.`;
    case "timeline":
      return `${base} The current timeline is: ${ctx}. Reply with ONLY minified JSON: {"edits":[{"name":string,"speed":number,"brightness":number,"contrast":number,"saturation":number,"denoise":boolean,"vfx":string[],"muted":boolean}],"summary":string}. "name" must exactly match a clip name above. Omit any field you are not changing. speed is 0.1-10, brightness -1 to 1, contrast 0.5-2, saturation 0-2. Allowed vfx ids: ${VFX_IDS.join(", ")}.`;
    case "asset":
      return `${base} The selected clip is: ${ctx}. Reply with ONLY minified JSON: {"patch":{"brightness":number,"contrast":number,"saturation":number,"chromaOn":boolean,"chromaColor":"#rrggbb","chromaTolerance":number,"denoise":boolean,"vfx":string[],"blurMask":boolean},"summary":string}. Include only fields worth changing. brightness -1 to 1, contrast 0.5-2, saturation 0-2, chromaTolerance 0-255. Allowed vfx ids: ${VFX_IDS.join(", ")}.`;
    case "translate":
      return `${base} Translate the user's caption text into the target language they name (or English when they do not name one). Preserve tone, keep it under 14 words, and reply with ONLY the translated line — no quotes, no notes, no language label.`;
    case "chat":
    default:
      return `${base} You are the studio's guide as well as its editor: answer as a working editor — specific, short and actionable — and steer users through Cerebro Studio's tools and The Archive's editing features (AI Captions, the multi-track timeline, splits and keyframes, the chroma matte, the VFX pack, the mixer, voiceover recording and WebM export). If a question is about a feature, say which tool does it and how to drive it. If it is unrelated to video editing or this app, briefly say you are Cerebro AI, the Cerebro Studio copilot, and point the user back to editing workflows and app features.`;
  }
}

/** Clamp a number the model produced into a field's real range. */
function clamp(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return Math.min(max, Math.max(min, value));
}

function cleanVfx(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const ids = value.filter(
    (v): v is string => typeof v === "string" && (VFX_IDS as readonly string[]).includes(v),
  );
  return ids.length > 0 ? Array.from(new Set(ids)) : [];
}

interface ScriptResult {
  clips?: {
    track?: unknown;
    name?: unknown;
    text?: unknown;
    startSec?: unknown;
    durationSec?: unknown;
    vfx?: unknown;
    kinetic?: unknown;
  }[];
}

interface CaptionResult {
  captions?: unknown;
}

interface TimelineResult {
  edits?: { name?: unknown } & Record<string, unknown>[];
  summary?: unknown;
}

interface AssetResult {
  patch?: Record<string, unknown>;
  summary?: unknown;
}

export function CerebroAI({
  clips,
  selected,
  totalFrames,
  fps,
  onAddClips,
  onPatchClip,
}: CerebroAiProps) {
  const [mode, setMode] = useState<Mode>("captions");
  const [input, setInput] = useState("");
  const [pendingEdits, setPendingEdits] = useState<
    { id: string; name: string; patch: CerebroAiPatchSpec }[] | null
  >(null);
  const [pendingSummary, setPendingSummary] = useState<string | null>(null);

  const { text, streaming, error, run, stop, extractJson } = useAiStream();
  const keyStatus = useQuery(api.aiStudio.keyStatus);

  const activeMode = MODES.find((m) => m.id === mode) ?? MODES[0];

  /** Build the per-request context the structured prompts rely on. */
  const buildContext = useCallback(() => {
    if (mode === "timeline") {
      return JSON.stringify(
        clips.map((c) => ({
          name: c.name,
          track: c.track,
          startFrame: Math.round((c as CerebroAiTarget & { start?: number }).start ?? 0),
        })),
      );
    }
    if (mode === "asset") {
      return selected
        ? JSON.stringify(selected)
        : "nothing selected";
    }
    return "";
  }, [clips, mode, selected]);

  const applyPatchList = useCallback(
    (edits: { id: string; name: string; patch: CerebroAiPatchSpec }[]) => {
      if (edits.length === 0) {
        toast.info("Nothing to change — the model returned no edits.");
        return;
      }
      edits.forEach((e) => onPatchClip(e.id, e.patch));
      toast.success(
        `Applied ${edits.length} edit${edits.length === 1 ? "" : "s"} to the timeline`,
      );
      setPendingEdits(null);
      setPendingSummary(null);
    },
    [onPatchClip],
  );

  const handleComplete = useCallback(
    (full: string) => {
      if (mode === "chat") return;

      if (mode === "script") {
        const parsed = extractJson<ScriptResult>(full);
        const specs = toClipSpecs(parsed?.clips, fps, totalFrames);
        if (specs.length === 0) {
          toast.error("The model returned no usable clips — try rephrasing.");
          return;
        }
        const added = onAddClips(specs);
        toast.success(`Cerebro built ${added} clip${added === 1 ? "" : "s"} on the timeline`);
        return;
      }

      if (mode === "captions") {
        const parsed = extractJson<CaptionResult>(full);
        const lines = Array.isArray(parsed?.captions)
          ? parsed.captions.filter((l): l is string => typeof l === "string" && l.trim().length > 0)
          : [];
        if (lines.length === 0) {
          toast.error("The model returned no captions — try rephrasing.");
          return;
        }
        const perLine = Math.max(fps, Math.floor(totalFrames / Math.max(1, lines.length)));
        const specs: CerebroAiClipSpec[] = lines
          .slice(0, 40)
          .map((line, i): CerebroAiClipSpec => ({
            track: "text",
            name: line.slice(0, 16),
            text: line,
            start: Math.min(i * perLine, totalFrames - 1),
            duration: Math.min(perLine, totalFrames - i * perLine),
            kinetic: true,
          }))
          .filter((s) => (s.duration ?? 0) > 0);
        const added = onAddClips(specs);
        toast.success(`Cerebro added ${added} caption clip${added === 1 ? "" : "s"}`);
        return;
      }

      if (mode === "timeline") {
        const parsed = extractJson<TimelineResult>(full);
        const edits = (parsed?.edits ?? [])
          .map((edit) => {
            const name = typeof edit.name === "string" ? edit.name : "";
            const target = clips.find((c) => c.name === name);
            const patch = toPatchSpec(edit);
            return target && Object.keys(patch).length > 0
              ? { id: target.id, name: target.name, patch }
              : null;
          })
          .filter((e): e is { id: string; name: string; patch: CerebroAiPatchSpec } => e !== null);
        setPendingEdits(edits);
        setPendingSummary(
          typeof parsed?.summary === "string" ? parsed.summary : null,
        );
        if (edits.length === 0) {
          toast.error("The model proposed no matching edits — try naming a clip.");
        }
        return;
      }

      if (mode === "translate") {
        if (!selected) {
          toast.error("Select a text clip to translate.");
          return;
        }
        const translated = full.trim().replace(/^["“]|["”]$/g, "");
        if (!translated) {
          toast.error("The model returned an empty translation.");
          return;
        }
        setPendingEdits([
          { id: selected.id, name: selected.name, patch: { text: translated } },
        ]);
        setPendingSummary("Translation ready — review it, then Apply.");
        return;
      }

      if (mode === "asset") {
        if (!selected) {
          toast.error("Select a clip first, then run asset processing.");
          return;
        }
        const parsed = extractJson<AssetResult>(full);
        const patch = toPatchSpec(parsed?.patch);
        if (Object.keys(patch).length === 0) {
          toast.error("The model returned no usable grading — try again.");
          return;
        }
        setPendingEdits([{ id: selected.id, name: selected.name, patch }]);
        setPendingSummary(typeof parsed?.summary === "string" ? parsed.summary : null);
      }
    },
    [clips, extractJson, fps, mode, onAddClips, selected, totalFrames],
  );

  const submit = async () => {
    const prompt = input.trim();
    if (!prompt || streaming) return;
    setPendingEdits(null);
    setPendingSummary(null);
    try {
      await run({
        provider: CEREBRO_PROVIDER,
        prompt,
        system: systemFor(mode, buildContext()),
        onComplete: handleComplete,
      });
    } catch {
      // Surfaced through the hook's `error` state below.
    }
  };

  const keyBound = keyStatus?.[CEREBRO_PROVIDER];

  return (
    <div className="glass rounded-2xl p-3">
      <div className="mb-2.5 flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1.5 text-sm font-bold">
          <Sparkles className="size-4 text-primary" /> Cerebro AI
        </span>
        <span className="font-mono text-[10px] text-muted-foreground">
          OpenRouter-powered · video editing copilot
        </span>
      </div>

      {/* Mode picker */}
      <div className="mb-2 flex flex-wrap gap-1.5">
        {MODES.map((m) => {
          const Icon = m.icon;
          const active = m.id === mode;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => {
                setMode(m.id);
                setPendingEdits(null);
                setPendingSummary(null);
              }}
              aria-pressed={active}
              title={m.hint}
              className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors ${
                active
                  ? "border-primary/60 bg-primary/15 text-primary"
                  : "border-border text-muted-foreground hover:text-foreground"
              }`}
            >
              <Icon className="size-3" />
              {m.label}
            </button>
          );
        })}
      </div>

      <p className="mb-2 text-[11px] leading-4 text-muted-foreground">
        {activeMode.hint}
      </p>

      <textarea
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            void submit();
          }
        }}
        rows={3}
        placeholder={activeMode.placeholder}
        className="w-full resize-y rounded-xl border border-border bg-background px-3 py-2 text-xs outline-none focus:border-primary"
      />

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          className="glow-cyan"
          onClick={() => void submit()}
          disabled={!input.trim() || streaming}
        >
          {streaming ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Send className="size-3.5" />
          )}
          {streaming ? "Streaming…" : "Run"}
        </Button>
        {streaming && (
          <Button size="sm" variant="outline" onClick={stop}>
            <Square className="size-3.5" /> Stop
          </Button>
        )}
        {keyStatus && !keyBound && (
          <Badge variant="destructive" className="font-mono text-[10px]">
            OpenRouter key missing
          </Badge>
        )}
        <span className="ml-auto font-mono text-[10px] text-muted-foreground">
          ⌘/Ctrl + ↵
        </span>
      </div>

      {error && (
        <p className="mt-2 font-mono text-[11px] text-destructive">{error}</p>
      )}

      {/* Live streamed output */}
      {(streaming || text) && (
        <div className="mt-2.5 max-h-56 overflow-y-auto rounded-xl border border-border bg-black/40 p-2.5">
          <div className="mb-1 flex items-center justify-between font-mono text-[10px] text-muted-foreground">
            <span>{mode === "chat" ? "answer" : "stream"}</span>
            {streaming && (
              <span className="flex items-center gap-1 text-primary">
                <span className="size-1.5 animate-pulse rounded-full bg-primary" />
                live
              </span>
            )}
          </div>
          <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-5 text-foreground">
            {text}
            {streaming && <span className="text-primary">▍</span>}
          </pre>
        </div>
      )}

      {/* Proposed edits — previewed, never applied silently */}
      {pendingEdits && (
        <div className="mt-2.5 rounded-xl border border-[var(--neon-2)]/40 bg-[var(--neon-2)]/5 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[10px] text-[var(--neon-2)]">
              proposed {pendingEdits.length} edit
              {pendingEdits.length === 1 ? "" : "s"}
            </span>
            <div className="flex gap-1.5">
              <Button size="sm" onClick={() => applyPatchList(pendingEdits)}>
                Apply
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setPendingEdits(null);
                  setPendingSummary(null);
                }}
              >
                <X className="size-3.5" /> Discard
              </Button>
            </div>
          </div>
          {pendingSummary && (
            <p className="mt-1.5 text-[11px] leading-4 text-muted-foreground">
              {pendingSummary}
            </p>
          )}
          <ul className="mt-1.5 space-y-0.5 font-mono text-[10px] text-muted-foreground">
            {pendingEdits.map((e) => (
              <li key={e.id} className="truncate">
                {e.name}: {Object.keys(e.patch).join(", ")}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Map the model's script clips onto studio clip specs (frames, clamped). */
function toClipSpecs(
  raw: ScriptResult["clips"],
  fps: number,
  totalFrames: number,
): CerebroAiClipSpec[] {
  if (!Array.isArray(raw)) return [];
  const allowedTracks: CerebroAiTrack[] = ["video", "audio", "text", "overlay"];

  return raw
    .map((entry): CerebroAiClipSpec | null => {
      if (!entry || typeof entry !== "object") return null;
      const track = allowedTracks.includes(entry.track as CerebroAiTrack)
        ? (entry.track as CerebroAiTrack)
        : "video";
      const name =
        typeof entry.name === "string" && entry.name.trim()
          ? entry.name.trim().slice(0, 40)
          : track === "text"
            ? "caption"
            : "clip";

      const startSec = typeof entry.startSec === "number" ? entry.startSec : 0;
      const durationSec = typeof entry.durationSec === "number" ? entry.durationSec : 2;

      let start = Math.max(0, Math.round(startSec * fps));
      let duration = Math.max(1, Math.round(durationSec * fps));
      if (start >= totalFrames) start = Math.max(0, totalFrames - duration);
      duration = Math.min(duration, totalFrames - start);
      if (duration <= 0) return null;

      const vfx = cleanVfx(entry.vfx) ?? [];
      if (entry.kinetic === true && !vfx.includes("kinetic")) vfx.push("kinetic");

      return {
        track: track === "overlay" && vfx.length === 0 ? "video" : track,
        name,
        text: typeof entry.text === "string" ? entry.text.slice(0, 220) : undefined,
        start,
        duration,
        vfx,
        kinetic: entry.kinetic === true,
      };
    })
    .filter((s): s is CerebroAiClipSpec => s !== null)
    .slice(0, 60);
}

/** Coerce an arbitrary model object into a safe, ranged clip patch. */
export function toPatchSpec(raw: unknown): CerebroAiPatchSpec {
  if (!raw || typeof raw !== "object") return {};
  const source = raw as Record<string, unknown>;
  const patch: CerebroAiPatchSpec = {};

  const speed = clamp(source.speed, 0.1, 10);
  if (speed !== undefined) patch.speed = speed;

  const volume = clamp(source.volume, 0, 1);
  if (volume !== undefined) patch.volume = volume;

  const brightness = clamp(source.brightness, -1, 1);
  if (brightness !== undefined) patch.brightness = brightness;

  const contrast = clamp(source.contrast, 0.5, 2);
  if (contrast !== undefined) patch.contrast = contrast;

  const saturation = clamp(source.saturation, 0, 2);
  if (saturation !== undefined) patch.saturation = saturation;

  const tolerance = clamp(source.chromaTolerance, 0, 255);
  if (tolerance !== undefined) patch.chromaTolerance = Math.round(tolerance);

  const pitch = clamp(source.pitch, -12, 12);
  if (pitch !== undefined) patch.pitch = pitch;

  if (typeof source.chromaColor === "string" && /^#[0-9a-fA-F]{6}$/.test(source.chromaColor)) {
    patch.chromaColor = source.chromaColor;
  }

  for (const flag of ["chromaOn", "denoise", "muted", "locked", "blurMask"] as const) {
    if (typeof source[flag] === "boolean") patch[flag] = source[flag];
  }

  const vfx = cleanVfx(source.vfx);
  if (vfx !== undefined) patch.vfx = vfx;

  if (typeof source.text === "string") patch.text = source.text.slice(0, 220);

  return patch;
}
