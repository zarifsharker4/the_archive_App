import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { api } from "@/convex/_generated/api";
import { cn } from "@/lib/utils";
import { useAction } from "convex/react";
import {
  ArrowRight,
  Check,
  Loader2,
  RefreshCw,
  Send,
  Sparkles,
  TriangleAlert,
  Wand2,
} from "lucide-react";
import { useState } from "react";

/**
 * Grammar & Emotion Fixer — a button, never a listener.
 *
 * The member writes normally and presses the wand when they want help. Only
 * then is a request made: the drafted text goes to `grammarFixer.fixMessage`,
 * the model reads its emotion, tone and context, and returns a clean rewrite
 * together with what it detected and what it changed.
 *
 * Nothing is sent automatically: the result is shown next to the original and
 * the member chooses "Use this text" (back into the composer) or "Send fixed
 * version". Closing the dialog discards the result.
 */

type FixResult = {
  text: string;
  emotion: string;
  tone: string;
  changed: boolean;
  notes: string[];
  model: string;
  keySource: "dedicated" | "system";
};

type Phase = "idle" | "loading" | "ready" | "error";

/** The three jobs the fixer offers. Kept explicit so a typo pass never
 *  silently rewrites the author's tone (and vice versa). */
type FixMode = "grammar" | "emotion" | "auto";

const MODE_OPTIONS: { id: FixMode; label: string; hint: string }[] = [
  { id: "grammar", label: "Grammatical Fix", hint: "Spelling, punctuation and clarity" },
  { id: "emotion", label: "Emotion Fix", hint: "Tone, warmth and expression" },
  { id: "auto", label: "Both", hint: "Read the emotion, then fix everything" },
];

export function GrammarFixerDialog({
  open,
  onOpenChange,
  draft,
  context,
  onApply,
  onSend,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The composer's current draft. */
  draft: string;
  /** Optional hint such as "direct message to @neo". */
  context?: string;
  /** Put the fixed text back into the composer. */
  onApply: (text: string) => void;
  /** Send the fixed text immediately. */
  onSend: (text: string) => void;
}) {
  const fixMessage = useAction(api.grammarFixer.fixMessage);
  const [phase, setPhase] = useState<Phase>("idle");
  const [result, setResult] = useState<FixResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<FixMode>("auto");

  /**
   * Every close discards the suggestion.
   *
   * A stale fix must never be applied to text the member has since rewritten,
   * so the dialog always reopens on the current draft in the idle state.
   */
  const closeAndReset = () => {
    setPhase("idle");
    setResult(null);
    setError(null);
    onOpenChange(false);
  };

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      closeAndReset();
      return;
    }
    onOpenChange(true);
  };

  const run = async () => {
    const text = draft.trim();
    if (!text || phase === "loading") return;
    setPhase("loading");
    setError(null);
    setResult(null);
    try {
      const fixed = await fixMessage({
        text,
        context: context?.slice(0, 160),
        mode,
      });
      setResult(fixed as FixResult);
      setPhase("ready");
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : "The fixer could not process that message. Try again.",
      );
      setPhase("error");
    }
  };

  const apply = () => {
    if (!result) return;
    onApply(result.text);
    closeAndReset();
  };

  const send = () => {
    if (!result) return;
    onSend(result.text);
    closeAndReset();
  };

  const empty = draft.trim().length === 0;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        id="grammar-fixer"
        className="sm:max-w-lg"
        aria-describedby={undefined}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Wand2 className="size-4" />
            </span>
            Grammar &amp; Emotion Fixer
          </DialogTitle>
          <DialogDescription>
            Choose a Grammatical Fix, an Emotion Fix, or both. Nothing is
            rewritten until you ask.
          </DialogDescription>
        </DialogHeader>

        {/* Explicit job selection: grammar-only never touches tone, and
            emotion-only never turns into a typo pass. */}
        <div
          role="group"
          aria-label="Fixer mode"
          className="grid grid-cols-3 gap-1.5"
        >
          {MODE_OPTIONS.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => setMode(option.id)}
              aria-pressed={mode === option.id}
              title={option.hint}
              className={cn(
                "rounded-lg border px-2 py-2 text-center transition-colors",
                mode === option.id
                  ? "border-primary/50 bg-primary/10 text-primary"
                  : "border-border text-muted-foreground hover:text-foreground",
              )}
            >
              <span className="block text-[11px] font-semibold leading-4">
                {option.label}
              </span>
              <span className="mt-0.5 block text-[9px] leading-3 opacity-80">
                {option.hint}
              </span>
            </button>
          ))}
        </div>

        {/* Original draft — read-only, so "what did it change?" is answerable. */}
        <div className="rounded-xl border border-border bg-background/70 p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              Your draft
            </p>
            <span className="font-mono text-[10px] text-muted-foreground">
              {draft.trim().length}/2000
            </span>
          </div>
          <p
            className={cn(
              "mt-1 max-h-28 overflow-y-auto whitespace-pre-wrap break-words text-sm leading-6",
              empty ? "text-muted-foreground/60" : "text-foreground",
            )}
          >
            {empty ? "Type a message in the composer first." : draft.trim()}
          </p>
        </div>

        {/* Idle / loading / error / result */}
        {phase === "idle" && (
          <div className="space-y-2">
            <Button
              className="w-full gap-2"
              disabled={empty}
              onClick={() => void run()}
            >
              <Sparkles className="size-4" /> Run {mode === "grammar" ? "Grammatical" : mode === "emotion" ? "Emotion" : "Grammatical & Emotion"} Fix
            </Button>
            <p className="text-center text-[11px] text-muted-foreground">
              The fixer only runs when you press this button — never while you
              type.
            </p>
          </div>
        )}

        {phase === "loading" && (
          <div
            className="flex items-center gap-3 rounded-xl border border-primary/30 bg-primary/5 p-4"
            role="status"
            aria-live="polite"
          >
            <Loader2 className="size-5 shrink-0 animate-spin text-primary" />
            <div>
              <p className="text-sm font-semibold">Reading tone and rewriting…</p>
              <p className="text-[11px] text-muted-foreground">
                Emotion, context and phrasing are analysed together.
              </p>
            </div>
          </div>
        )}

        {phase === "error" && (
          <div
            className="rounded-xl border border-destructive/40 bg-destructive/10 p-3"
            role="alert"
          >
            <p className="flex items-center gap-1.5 text-sm font-semibold text-destructive">
              <TriangleAlert className="size-4" /> The fixer couldn&apos;t finish
            </p>
            <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-destructive/90">
              {error}
            </p>
            <Button
              size="sm"
              variant="outline"
              className="mt-2 h-8 gap-1.5 text-xs"
              onClick={() => void run()}
            >
              <RefreshCw className="size-3" /> Try again
            </Button>
          </div>
        )}

        {phase === "ready" && result && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded-full border border-primary/35 bg-primary/10 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-primary">
                emotion · {result.emotion}
              </span>
              <span className="rounded-full border border-border bg-muted/40 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                tone · {result.tone}
              </span>
              <span className="ml-auto rounded-full bg-muted/40 px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
                {mode === "grammar" ? "grammar" : mode === "emotion" ? "emotion" : "both"}{" · "}
                {result.changed ? "rewritten" : "already clean"}
              </span>
            </div>

            <div className="rounded-xl border border-primary/30 bg-primary/5 p-3">
              <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                Suggested message
              </p>
              <p className="mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap break-words text-sm leading-6 text-foreground">
                {result.text}
              </p>
            </div>

            {result.notes.length > 0 && (
              <ul className="space-y-1 rounded-xl border border-border bg-background/60 p-3">
                {result.notes.map((note, index) => (
                  <li
                    key={`${index}-${note}`}
                    className="flex items-start gap-1.5 text-[11px] leading-5 text-muted-foreground"
                  >
                    <Check className="mt-0.5 size-3 shrink-0 text-primary" />
                    <span className="break-words">{note}</span>
                  </li>
                ))}
              </ul>
            )}

            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                variant="outline"
                className="flex-1 gap-2"
                onClick={apply}
                disabled={!result.changed}
              >
                <ArrowRight className="size-4" /> Use this text
              </Button>
              <Button className="flex-1 gap-2" onClick={send}>
                <Send className="size-4" /> Send fixed version
              </Button>
            </div>
            <p className="text-center text-[10px] text-muted-foreground">
              Nothing is sent until you choose one of the buttons above.
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Composer trigger — the dedicated fixer button, never an auto-run. */
export function GrammarFixerButton({
  onOpen,
  disabled,
}: {
  onOpen: () => void;
  disabled?: boolean;
}) {
  return (
    <Button
      size="icon"
      variant="outline"
      className="size-9 shrink-0 border-primary/40 text-primary hover:bg-primary/10"
      onClick={onOpen}
      disabled={disabled}
      aria-label="Fix grammar, spelling and tone"
      title="Grammar & Emotion Fixer"
    >
      <Wand2 className="size-4" />
    </Button>
  );
}
