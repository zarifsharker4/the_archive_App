import { Coins, Sparkles, Ticket } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useCoins } from "@/hooks/use-coins";
import {
  AD_TOKEN_PRICE,
  AI_DAILY_PRICE,
  TIER_LABEL,
  TOKENS_PER_SKIP,
  buyAdTokens,
} from "@/lib/economy";
import { StreakPanel } from "./StreakPanel";
import { cn } from "@/lib/utils";

/**
 * Archive Coins hub — reached from its dedicated button in The Grid.
 *
 * Everything here is the single device-local economy in `src/lib/economy.ts`
 * (the same store Settings, the AI Hub and Master Controls use), so the balance
 * shown in one place is always the balance shown everywhere. Standard accounts
 * buy Ad Tokens at 1 coin each and two tokens skip one ad; Pro, Ultra and
 * Ultra Pro skip ads freely and never need tokens.
 */
export function CoinsPanel() {
  const { account, balance, tier, tag } = useCoins();
  const [quantity, setQuantity] = useState("10");
  const dm = !Number.isFinite(balance);
  const unlimitedSkips = tier !== "standard";
  const requested = Math.floor(Number(quantity));
  const valid = Number.isFinite(requested) && requested >= 1;
  const skips = Math.floor((account.adTokens + (valid ? requested : 0)) / TOKENS_PER_SKIP);

  const purchase = () => {
    if (!valid) {
      toast.error("Enter a whole number of Ad Tokens.");
      return;
    }
    const result = buyAdTokens(tag, requested);
    if (!result.ok) {
      toast.error(result.reason ?? "Could not buy tokens.");
      return;
    }
    toast.success(`+${requested} Ad Tokens`, {
      description: `${Math.floor(result.tokens / TOKENS_PER_SKIP)} ad skips ready`,
    });
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-3 pb-6">
      <header className="rounded-2xl border border-primary/30 bg-primary/5 p-4 sm:p-5">
        <p className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.25em] text-primary">
          <Coins className="size-3.5" /> Archive Coins
        </p>
        <p className="mt-2 text-4xl font-black tracking-tight tabular-nums">
          {dm ? "∞" : balance.toLocaleString()}
        </p>
        <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="rounded-full border border-border bg-background/60 px-2 py-0.5 font-mono text-[10px]">
            {TIER_LABEL[tier]} tier
          </span>
          <span>·</span>
          <span>50 coins every day you open the app</span>
          <span>·</span>
          <span>{account.streakDays}-day streak</span>
        </p>
      </header>

      <section className="glass rounded-2xl p-4">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Ticket className="size-4 text-primary" /> Ad Tokens
        </h2>
        <p className="mt-2 text-3xl font-black tabular-nums">
          {account.adTokens}
          <span className="ml-1 text-sm font-medium text-muted-foreground">tokens</span>
        </p>
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          {TOKENS_PER_SKIP} tokens skip 1 ad ·{" "}
          {Math.floor(account.adTokens / TOKENS_PER_SKIP)} skips ready
        </p>

        {unlimitedSkips ? (
          <p className="mt-3 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 text-[11px] font-semibold text-primary">
            {TIER_LABEL[tier]} includes unlimited ad skips — no tokens needed.
          </p>
        ) : (
          <>
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <input
                type="number"
                min={1}
                step={1}
                value={quantity}
                onChange={(event) => setQuantity(event.target.value)}
                aria-label="Ad Tokens to buy"
                className="h-8 w-20 rounded-lg border border-border bg-background px-2 font-mono text-xs outline-none focus:border-primary/60"
              />
              <button
                type="button"
                onClick={purchase}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-bold text-primary-foreground transition-opacity hover:opacity-90"
              >
                <Coins className="size-3.5" /> Buy · {AD_TOKEN_PRICE} coin each
              </button>
              {[10, 25, 50].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setQuantity(String(preset))}
                  className="h-8 cursor-pointer rounded-lg border border-border px-2 font-mono text-[10px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
                >
                  {preset}
                </button>
              ))}
            </div>
            <p className="mt-2 font-mono text-[10px] text-muted-foreground">
              {valid
                ? `${requested} coins → ${requested} tokens → ${skips} ad skips · balance after ${Math.max(0, balance - requested)}`
                : "Enter a quantity to see the conversion"}
            </p>
          </>
        )}
      </section>

      <section className="glass rounded-2xl p-4">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Sparkles className="size-4 text-primary" /> AI Hub rates · {TIER_LABEL[tier]}
        </h2>
        <ul className="mt-2 divide-y divide-border/60">
          {(
            [
              ["Archive AI", AI_DAILY_PRICE.archive[tier], "daily unlimited use"],
              ["Henderson AI", AI_DAILY_PRICE.henderson[tier], "daily unlimited use"],
              ["Harrington AI", AI_DAILY_PRICE.harrington[tier], "daily unlimited use"],
            ] as const
          ).map(([label, cost, note]) => (
            <li key={label} className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0">
                <span className="block text-xs font-semibold">{label}</span>
                <span className="block text-[10px] text-muted-foreground">{note}</span>
              </span>
              <span
                className={cn(
                  "shrink-0 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold",
                  cost === 0
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-500"
                    : "border-primary/40 bg-primary/10 text-primary",
                )}
              >
                {cost === 0 ? "Free" : `${cost} coins`}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {/* Balance, streak, 30-day gift progress and the full ledger. */}
      <StreakPanel />
    </div>
  );
}
