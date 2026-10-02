import { Delete } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { PIN_LENGTH } from "@/lib/pin";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "del"];

/** Shared 4-digit keypad used for Pro PIN setup and Pro entry. */
export function PinPad({
  onSubmit,
  busy,
  error,
  autoFocus = true,
}: {
  onSubmit: (pin: string) => void;
  busy?: boolean;
  error?: string | null;
  autoFocus?: boolean;
}) {
  const [pin, setPin] = useState("");

  const push = useCallback(
    (digit: string) => {
      setPin((prev) => {
        if (prev.length >= PIN_LENGTH) return prev;
        const next = prev + digit;
        if (next.length === PIN_LENGTH) {
          window.setTimeout(() => onSubmit(next), 120);
        }
        return next;
      });
    },
    [onSubmit],
  );

  const back = useCallback(() => {
    setPin((prev) => prev.slice(0, -1));
  }, []);

  // Physical keyboard support (desktop / TV remote typing).
  useEffect(() => {
    if (!autoFocus) return;
    const onKey = (e: KeyboardEvent) => {
      if (/^[0-9]$/.test(e.key)) push(e.key);
      else if (e.key === "Backspace") back();
      else if (e.key === "Escape") setPin("");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [autoFocus, back, push]);

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="flex gap-3" aria-label={`${PIN_LENGTH}-digit PIN`}>
        {Array.from({ length: PIN_LENGTH }).map((_, i) => (
          <span
            key={i}
            className={cn(
              "size-3.5 rounded-full border transition-all",
              i < pin.length
                ? "border-primary bg-primary glow-cyan"
                : "border-border bg-transparent",
            )}
          />
        ))}
      </div>

      {error && (
        <p className="font-mono text-xs text-destructive" role="alert">
          {error}
        </p>
      )}

      <div className="grid w-full max-w-[240px] grid-cols-3 gap-2">
        {KEYS.map((key, i) => {
          if (key === "") return <span key={`sp-${i}`} />;
          if (key === "del") {
            return (
              <button
                key="del"
                type="button"
                onClick={back}
                className="flex h-14 items-center justify-center rounded-xl border border-border bg-card/60 text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground"
                aria-label="Delete"
              >
                <Delete className="size-5" />
              </button>
            );
          }
          return (
            <button
              key={key}
              type="button"
              disabled={busy}
              onClick={() => push(key)}
              className="h-14 rounded-xl border border-border bg-card/60 font-mono text-xl font-semibold text-foreground transition-all hover:border-primary/60 hover:bg-primary/10 active:scale-95 disabled:opacity-50"
            >
              {key}
            </button>
          );
        })}
      </div>
    </div>
  );
}