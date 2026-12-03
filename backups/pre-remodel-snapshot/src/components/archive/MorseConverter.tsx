import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { looksLikeMorse, toMorse, fromMorse } from "@/lib/morse";
import { ArrowLeftRight, Check, Copy, Eraser, Radio } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

/**
 * Cerebro Transmogrifier — the Morse code translator.
 *
 * Lives in its own popup so the DM feed stays a conversation and never turns
 * into a tool panel. The composer's radio button opens it with the current
 * draft already loaded; "Use in message" pushes the translated text straight
 * back into the composer, which is what makes the converter part of the chat
 * rather than a separate toy.
 *
 * Conversion is live in both directions — English → International Morse and
 * Morse → English — and the direction is guessed when the dialog opens.
 */

export function MorseTranslator({
  open,
  onOpenChange,
  initialText = "",
  onInsert,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Draft text to load when the dialog opens. */
  initialText?: string;
  /** Push the translated output back into the composer. */
  onInsert?: (text: string) => void;
}) {
  // Seeded once per mount. The composer remounts this dialog each time it
  // opens (`key`), so the draft that exists at that moment is the starting
  // point — and starting in decode mode when the draft is already Morse means
  // "translate my message" does the obvious thing.
  const seededMorse = looksLikeMorse(initialText);
  const [text, setText] = useState(seededMorse ? "" : initialText.trim());
  const [morse, setMorse] = useState(seededMorse ? initialText.trim() : "");
  const [mode, setMode] = useState<"encode" | "decode">(
    seededMorse ? "decode" : "encode",
  );
  const [copied, setCopied] = useState(false);

  const output = useMemo(
    () => (mode === "encode" ? toMorse(text) : fromMorse(morse)),
    [mode, text, morse],
  );

  const swap = () => {
    // Carry the current output back into the input so a round trip never loses
    // what was just built.
    if (mode === "encode") {
      setMorse(output);
      setMode("decode");
    } else {
      setText(output);
      setMode("encode");
    }
  };

  const copy = async () => {
    if (!output.trim()) return;
    try {
      await navigator.clipboard.writeText(output);
      setCopied(true);
      toast.success("Copied", { description: "Morse output is on the clipboard." });
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Couldn't reach the clipboard");
    }
  };

  const use = () => {
    if (!output.trim() || !onInsert) return;
    onInsert(output);
    toast.success("Added to your message");
    onOpenChange(false);
  };

  const clear = () => {
    setText("");
    setMorse("");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        id="morse-translator"
        className="sm:max-w-md"
        aria-describedby={undefined}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Radio className="size-4" />
            </span>
            Cerebro Transmogrifier
          </DialogTitle>
          <DialogDescription>
            Morse code translator — the Upside Down speaks in beeps.
          </DialogDescription>
        </DialogHeader>

        {/* Mode flip: text → morse, or morse → text. */}
        <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Translation direction">
          <button
            type="button"
            onClick={() => setMode("encode")}
            aria-pressed={mode === "encode"}
            className={cn(
              "rounded-lg px-3 py-2 font-mono text-xs font-semibold transition-colors",
              mode === "encode"
                ? "bg-primary/15 text-primary ring-1 ring-primary/40"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            TEXT → MORSE
          </button>
          <button
            type="button"
            onClick={() => setMode("decode")}
            aria-pressed={mode === "decode"}
            className={cn(
              "rounded-lg px-3 py-2 font-mono text-xs font-semibold transition-colors",
              mode === "decode"
                ? "bg-primary/15 text-primary ring-1 ring-primary/40"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            MORSE → TEXT
          </button>
        </div>

        <label className="sr-only" htmlFor="morse-input">
          {mode === "encode" ? "English text to translate" : "Morse code to translate"}
        </label>
        <textarea
          id="morse-input"
          value={mode === "encode" ? text : morse}
          onChange={(e) =>
            mode === "encode" ? setText(e.target.value) : setMorse(e.target.value)
          }
          placeholder={
            mode === "encode" ? "Type a message…" : "-.. ..- -.-. . -.- . -.--"
          }
          autoFocus
          spellCheck={false}
          autoCapitalize="none"
          rows={3}
          maxLength={4000}
          className="w-full resize-y rounded-lg border border-border bg-background px-3 py-2.5 font-mono text-sm outline-none focus:border-primary focus:ring-1 focus:ring-primary/40"
        />

        {/* Live output — updates on every keystroke, no convert step. */}
        <div className="rounded-lg border border-primary/30 bg-primary/5 p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              {mode === "encode" ? "Morse" : "English"} · live
            </p>
            <span className="font-mono text-[10px] text-muted-foreground">
              {output.length} chars
            </span>
          </div>
          <p
            className={cn(
              "mt-1 max-h-40 break-words overflow-y-auto font-mono text-sm",
              output ? "text-foreground" : "text-muted-foreground/50",
            )}
            style={mode === "encode" ? { letterSpacing: "0.08em" } : undefined}
            aria-live="polite"
          >
            {output || "…"}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {onInsert && (
            <Button
              className="w-full gap-1.5"
              onClick={use}
              disabled={!output.trim()}
            >
              <Check className="size-3.5" /> Use in message
            </Button>
          )}
          <Button
            variant="outline"
            className="flex-1 gap-1.5"
            onClick={() => void copy()}
            disabled={!output.trim()}
          >
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            {copied ? "Copied" : "Copy"}
          </Button>
          <Button
            variant="outline"
            className="flex-1 gap-1.5"
            onClick={clear}
            disabled={!text && !morse}
          >
            <Eraser className="size-3.5" /> Clear
          </Button>
          <Button
            variant="ghost"
            className="gap-1.5"
            onClick={swap}
            title="Swap input and output"
          >
            <ArrowLeftRight className="size-3.5" /> Swap
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** The Cerebro-style trigger the chat room's top bar renders. */
export function MorseTranslatorButton({ onOpen }: { onOpen: () => void }) {
  return (
    <Button
      size="icon"
      variant="outline"
      className="size-8 shrink-0 border-primary/40 text-primary hover:bg-primary/10"
      onClick={onOpen}
      aria-label="Open the Morse code translator"
      title="Morse code translator"
    >
      <Radio className="size-4" />
    </Button>
  );
}
