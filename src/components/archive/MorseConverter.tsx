import { useState } from "react";
import { MessageSquare, RotateCcw, Hash, Dot, Dash } from "lucide-react";

/**
 * Transmogrifier — Morse code encryptor/decryptor for Direct Messages (DMs).
 *
 * A 1-click text-to-Morse-code converter, wired into the existing DM flow
 * (src/components/archive/ChatPanel.tsx). Morse is the "language of the
 * grid": single dots and dashes map directly to the phantom beeps the
 * Archive sends between accounts.
 */

const MORSE: Record<string, string> = {
  "A": ".-", "B": "-...", "C": "-.-.", "D": "-..", "E": ".", "F": "..-.",
  "G": "--.", "H": "....", "I": "..", "J": ".---", "K": "-.-", "L": ".-..",
  "M": "--", "N": "-.", "O": "---", "P": ".--.", "Q": "--.-", "R": ".-.",
  "S": "...", "T": "-", "U": "..-", "V": "...-", "W": ".--", "X": "-..-",
  "Y": "-.--", "Z": "--..", "1": ".----", "2": "..---", "3": "...--",
  "4": "....-", "5": ".....", "6": "-....", "7": "--...", "8": "---..",
  "9": "----.", "0": "-----", " ": "   ", ".": ".-.-.-", ",": "--..--",
  "?": "..--..", "'": ".----.", "!": "-.-.--", "/": "-..-.", "(": "-.--.",
  ")": "-.--.-", "&": ".-...", ":": "---...", ";": "-.-.-.", "=": "-...-",
  "+": ".-.-.", "-": "-....-", "_": "..--.-", '"': ".-..-.", "$": "...-..-",
  "@": ".--.-.",
};

const REVERSE_MORSE: Record<string, string> = Object.fromEntries(
  Object.entries(MORSE).map(([k, v]) => [v, k]),
);

function toMorse(text: string): string {
  return text
    .toUpperCase()
    .split("")
    .map((ch) => MORSE[ch] ?? "")
    .join(" ");
}

function fromMorse(morse: string): string {
  return morse
    .split("   ")
    .map((word) =>
      word
        .split(" ")
        .map((code) => REVERSE_MORSE[code.trim()] ?? code)
        .join("")
    )
    .join(" ");
}

export function MorseConverter() {
  const [text, setText] = useState("");
  const [morse, setMorse] = useState("");
  const [mode, setMode] = useState<"encode" | "decode">("encode");

  const swap = () => {
    setMode((m) => (m === "encode" ? "decode" : "encode"));
    setMorse("");
    setText("");
  };

  const run = () => {
    if (mode === "encode") {
      setMorse(toMorse(text));
    } else {
      setText(fromMorse(morse));
    }
  };

  return (
    <div className="flex h-full flex-col rounded-2xl border border-border bg-card/30">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <MessageSquare className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">Transmogrifier</p>
          <p className="truncate text-[11px] text-muted-foreground">
            Morse code encryptor/decryptor
          </p>
        </div>
        <span className="font-mono text-[10px] text-muted-foreground">MORS</span>
      </div>

      <div className="flex flex-1 flex-col gap-2 overflow-hidden p-3">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setMode("encode")}
            className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
              mode === "encode"
                ? "bg-primary/10 text-primary"
                : "bg-card text-muted-foreground hover:bg-card hover:text-foreground"
            }`}
          >
            Encode text → Morse
          </button>
          <button
            type="button"
            onClick={() => setMode("decode")}
            className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
              mode === "decode"
                ? "bg-primary/10 text-primary"
                : "bg-card text-muted-foreground hover:bg-card hover:text-foreground"
            }`}
          >
            Decode Morse → text
          </button>
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-mono text-muted-foreground">
            {mode === "encode" ? "Text" : "Morse"}
          </label>
          <textarea
            value={mode === "encode" ? text : morse}
            onChange={(e) =>
              mode === "encode" ? setText(e.target.value) : setMorse(e.target.value)
            }
            placeholder={mode === "encode" ? "Type a message…" : ".... . .-.. .-.. ---"}
            className="w-full resize-y rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs outline-none focus:border-primary"
            rows={4}
            maxLength={2000}
          />
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={run}
            className="flex-1 rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90"
          >
            {mode === "encode" ? "Convert →" : "Convert ←"}
          </button>
          <button
            type="button"
            onClick={swap}
            className="flex-1 rounded-lg border border-border px-3 py-2 text-xs font-semibold text-muted-foreground transition-colors hover:text-primary"
          >
            <RotateCcw className="size-3.5" />
            Swap
          </button>
        </div>

        <div className="rounded-xl bg-muted p-3 font-mono text-xs text-foreground">
          <span className="text-muted-foreground">Morse: </span>
          {mode === "encode" ? morse : fromMorse(morse)}
        </div>
      </div>
    </div>
  );
}
