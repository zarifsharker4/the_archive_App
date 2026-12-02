import { Coins, Gift, Sparkles, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useCoins } from "@/hooks/use-coins";
import {
  MYSTERY_BOX_COST,
  MYSTERY_BOX_LOSS,
  MYSTERY_BOX_WIN,
  sendMysteryBox,
} from "@/lib/economy";
import { cn } from "@/lib/utils";

interface BoxResult {
  outcome: "win" | "lose";
  delta: number;
  balance: number;
}

/**
 * Cerebro Mystery Box — a 100-coin gift from the composer.
 *
 * The sender pays 100 coins. Opening resolves a 50/50 roll on the receiver's
 * balance: +100 on a win, -50 on a loss. The result is reported inline and in
 * both ledgers.
 */
export function MysteryBoxPanel({
  toTag,
  onClose,
}: {
  toTag: string;
  onClose: () => void;
}) {
  const { tag, balance } = useCoins();
  const [result, setResult] = useState<BoxResult | null>(null);
  const [busy, setBusy] = useState(false);

  const send = () => {
    if (busy) return;
    setBusy(true);
    try {
      const outcome = sendMysteryBox(tag, toTag);
      if (!outcome.ok) {
        setResult(null);
        toast.error(outcome.reason ?? "Could not send the Mystery Box");
        return;
      }
      const box = {
        outcome: outcome.outcome ?? "lose",
        delta: outcome.delta ?? 0,
        balance: outcome.balance ?? balance,
      };
      setResult(box);
      toast.success(
        box.outcome === "win"
          ? `Mystery Box opened — ${toTag} won ${MYSTERY_BOX_WIN} coins`
          : `Mystery Box opened — ${toTag} lost ${MYSTERY_BOX_LOSS} coins`,
        { description: `Your balance: ${box.balance} coins` },
      );
    } finally {
      setBusy(false);
    }
  };

  const short = balance < MYSTERY_BOX_COST;

  return (
    <div className="border-t border-border/70 bg-[var(--neon-2)]/5 p-2.5">
      <div className="flex items-start gap-2">
        <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border border-[var(--neon-2)]/40 bg-[var(--neon-2)]/10 text-[var(--neon-2)]">
          <Gift className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold">
            Mystery Box for {toTag}
            <span className="ml-1.5 font-mono text-[10px] text-muted-foreground">
              {MYSTERY_BOX_COST} coins
            </span>
          </p>
          <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
            A 50/50 roll when it is opened:{" "}
            <span className="text-emerald-400">+{MYSTERY_BOX_WIN}</span> or{" "}
            <span className="text-destructive">−{MYSTERY_BOX_LOSS}</span> coins on
            their balance.
          </p>

          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={send}
              className={cn(
                "inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 font-mono text-xs font-semibold transition-colors disabled:opacity-40",
                short
                  ? "border-destructive/50 bg-destructive/10 text-destructive"
                  : "border-[var(--neon-2)]/60 bg-[var(--neon-2)]/10 text-[var(--neon-2)] hover:bg-[var(--neon-2)]/20",
              )}
            >
              <Sparkles className="size-3.5" />
              {busy ? "Rolling…" : short ? "Not enough coins" : `Send box · ${MYSTERY_BOX_COST}`}
            </button>
            <span className="inline-flex items-center gap-1 font-mono text-[10px] text-muted-foreground">
              <Coins className="size-3" />
              balance {balance}
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Mystery Box"
              className="ml-auto cursor-pointer rounded-md border border-border p-1.5 text-muted-foreground transition-colors hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          </div>

          {result && (
            <div
              className={cn(
                "mt-2 rounded-lg border px-2.5 py-2 font-mono text-[11px]",
                result.outcome === "win"
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                  : "border-destructive/40 bg-destructive/10 text-destructive",
              )}
            >
              {result.outcome === "win" ? "WIN" : "LOSS"} · {toTag}{" "}
              {result.delta >= 0 ? "+" : ""}
              {result.delta} coins · your balance {result.balance}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
