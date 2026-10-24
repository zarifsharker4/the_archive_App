import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { ArrowLeftRight, Copy, Eraser, Radio } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

/**
 * Transmogrifier — the Morse code translator, in its own dedicated popup.
 *
 * Lives completely outside the DM feed: the chat room's top bar carries the
 * Cerebro-style trigger and this modal opens on top of (not inside) the
 * message list, exactly like Dustin's radio rig in the Wheeler basement.
 *
 * Input converts in real time — no convert button — in both directions:
 * English → International Morse and Morse → English. "Copy" puts the current
 * output on the clipboard, "Clear" wipes both fields.
 */

const MORSE: Record<string, string> = {
  "A": ".-", "B": "-...", "C": "-.-.", "D": "-..", "E": ".", "F": "..-.",
  "G": "--.", "H": "....", "I": "..", "J": ".---", "K": "-.-", "L": ".-..",
  "M": "--", "N": "-.", "O": "---", "P": ".--.", "Q": "--.-", "R": ".-.",
  "S": "...", "T": "-", "U": "..-", "V": "...-", "W": ".--", "X": "-..-",
  "Y": "-.--", "Z": "--..", "1": ".----", "2": "..---", "3": "...--",
  "4": "....-", "5": ".....", "6": "-....", "7": "--...", "8": "---..",
  "9": "----.", "0": "-----", " ": "/", ".": ".-.-.-", ",": "--..--",
  "?": "..--..", "'": ".----.", "!": "-.-.--", "/": "-..-.", "(": "-.--.",
  ")": "-.--.-", "&": ".-...", ":": "---...", ";": "-.-.-.", "=": "-...-",
  "+": ".-.-.", "-": "-....-", "_": "..--.-", '"': ".-..-.", "$": "...-..-",
  "@": ".--.-.",
};

const REVERSE: Record<string, string> = Object.fromEntries(
  Object.entries(MORSE).map(([k, v]) => [v, k]),
);

const LETTER_GAP = " ";
const WORD_GAP = " / ";

export function toMorse(text: string): string {
  return text
    .trim()
    .toUpperCase()
    .split("")
    .map((ch) => MORSE[ch])
    .filter(Boolean)
    .join(LETTER_GAP);
}

export function fromMorse(morse: string): string {
  return morse
    .trim()
    .split(WORD_GAP)
    .map((word) =>
      word
        .split(LETTER_GAP)
        .map((code) => REVERSE[code] ?? "")
        .filter(Boolean)
        .join(""),
    )
    .filter(Boolean)
    .join(" ");
}

export function MorseTranslator({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [text, setText] = useState("");
  const [morse, setMorse] = useState("");
  const [mode, setMode] = useState<"encode" | "decode">("encode");

  const output = useMemo(
    () => (mode === "encode" ? toMorse(text) : fromMorse(morse)),
    [mode, text, morse],
  );

  const swap = () => {
    // Swapping carries the current output back into the input so a round
    // trip never loses what was just built.
    if (mode === "encode") {
      setMorse(toMorse(text));
      setMode("decode");
    } else {
      setText(fromMorse(morse));
      setMode("encode");
    }
  };

  const copy = async () => {
    if (!output.trim()) return;
    try {
      await navigator.clipboard.writeText(output);
      toast.success("Copied", { description: "Morse output is on the clipboard." });
    } catch {
      toast.error("Couldn't reach the clipboard");
    }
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
            {/* Cerebro radio — the cave signal rig, now on the grid. */}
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
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => setMode("encode")}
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

        {/* Input — full standard keyboard support (plain textarea). */}
        <label className="sr-only" htmlFor="morse-input">
          {mode === "encode" ? "English text to translate" : "Morse code to translate"}
        </label>
        <textarea
          id="morse-input"
          value={mode === "encode" ? text : morse}
          onChange={(e) =>
            mode === "encode" ? setText(e.target.value) : setMorse(e.target.value)
          }
          placeholder={mode === "encode" ? "Type a message…" : "-.. ..- -.-. . -.- . -.--"}
          autoFocus
          spellCheck={false}
          autoCapitalize="none"
          rows={3}
          maxLength={4000}
          className="w-full resize-y rounded-lg border border-border bg-background px-3 py-2.5 font-mono text-sm outline-none focus:border-primary focus:ring-1 focus:ring-primary/40"
        />

        {/* Live output — updates on every keystroke, no convert step. */}
        <div className="rounded-lg border border-primary/30 bg-primary/5 p-3">
          <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            {mode === "encode" ? "Morse" : "English"} · live
          </p>
          <p
            className={cn(
              "mt-1 break-words font-mono text-sm",
              output ? "text-foreground" : "text-muted-foreground/50",
            )}
            style={mode === "encode" ? { letterSpacing: "0.08em" } : undefined}
            aria-live="polite"
          >
            {output || "…"}
          </p>
        </div>

        <div className="flex gap-2">
          <Button variant="outline" className="flex-1 gap-1.5" onClick={() => void copy()} disabled={!output.trim()}>
            <Copy className="size-3.5" /> Copy
          </Button>
          <Button variant="outline" className="flex-1 gap-1.5" onClick={clear} disabled={!text && !morse}>
            <Eraser className="size-3.5" /> Clear
          </Button>
          <Button variant="ghost" className="gap-1.5" onClick={swap} title="Swap input and output">
            <ArrowLeftRight className="size-3.5" /> Swap
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** The Cerebro-style trigger button the chat room's top bar renders. */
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
