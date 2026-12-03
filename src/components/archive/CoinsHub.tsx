import { useMutation, useQuery } from "convex/react";
import {
  ArrowDownRight,
  ArrowUpRight,
  BadgeCheck,
  Coins,
  Flame,
  Loader2,
  Receipt,
  Sparkles,
  Ticket,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import { useEconomy } from "@/hooks/use-economy";
import { cn } from "@/lib/utils";

/**
 * The Archive Coins hub — opened from its own button in The Grid.
 *
 * Balances and token counts come from `api.economy.wallet`; every action calls a
 * server mutation that re-validates the amount, the tier and the balance. The
 * Standard tier buys Ad Tokens at 1 coin each (2 tokens skip 1 ad); Pro and
 * Ultra skip ads freely and never need tokens.
 */

const LEDGER_LABEL: Record<string, string> = {
  daily_login: "Daily login",
  streak_30_day: "30-day streak gift",
  ad_token_purchase: "Ad Tokens purchased",
  ad_skip: "Ad skipped",
  ai_session: "AI session",
  dm_grant: "Dungeon Master grant",
  dm_deduct: "Dungeon Master deduction",
  gift: "Gift",
};

export function CoinsHub() {
  const wallet = useEconomy({ announce: false });
  const buy = useMutation(api.economy.buyAdTokens);
  const ledger = useQuery(api.economy.ledger, { limit: 25 });
  const [quantity, setQuantity] = useState("10");
  const [busy, setBusy] = useState(false);

  if (wallet === undefined) {
    return (
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="size-3.5 animate-spin" /> Loading your wallet…
      </p>
    );
  }

  if (!wallet.signedIn) {
    return (
      <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-xs text-muted-foreground">
        Sign in to see your Archive Coins.
      </p>
    );
  }

  const requested = Math.floor(Number(quantity));
  const valid = Number.isFinite(requested) && requested >= 1;
  const skips = Math.floor((wallet.adTokens + (valid ? requested : 0)) / 2);

  const purchase = async () => {
    if (!valid) {
      toast.error("Enter a whole number of Ad Tokens.");
      return;
    }
    setBusy(true);
    try {
      const result = await buy({ quantity: requested });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(`+${requested} Ad Tokens`, {
        description: `${result.skips} ad skips available · ${result.coins} coins left`,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not buy tokens.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-3 pb-6">
      <header className="rounded-2xl border border-primary/30 bg-primary/5 p-4 sm:p-5">
        <p className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.25em] text-primary">
          <Coins className="size-3.5" /> Archive Coins
        </p>
        <p className="mt-2 text-4xl font-black tracking-tight tabular-nums">
          {wallet.unlimited ? "∞" : wallet.coins.toLocaleString()}
        </p>
        <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1 rounded-full border border-border bg-background/60 px-2 py-0.5 font-mono text-[10px]">
            <BadgeCheck className="size-3" /> {wallet.tierLabel}
          </span>
          <span>·</span>
          <span>{wallet.dailyAllowance} coins every day you open the app</span>
          {wallet.claimedToday && (
            <span className="text-primary">· claimed today ✓</span>
          )}
        </p>
      </header>

      <div className="grid gap-3 sm:grid-cols-2">
        <section className="glass rounded-2xl p-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Flame className="size-4 text-primary" /> Daily streak
          </h2>
          <p className="mt-2 text-3xl font-black tabular-nums">
            {wallet.streak}
            <span className="ml-1 text-sm font-medium text-muted-foreground">days</span>
          </p>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary transition-[width]"
              style={{ width: `${Math.min(100, (wallet.streak % 30) / 30 * 100)}%` }}
            />
          </div>
          <p className="mt-1.5 text-[11px] text-muted-foreground">
            {wallet.streak > 0 && wallet.streak % 30 === 0
              ? "Monthly milestone reached — +500 coins granted"
              : `${wallet.daysToMonthly} day${wallet.daysToMonthly === 1 ? "" : "s"} to the +500 monthly gift`}
          </p>
          <p className="mt-1 font-mono text-[10px] text-muted-foreground">
            longest · {wallet.longestStreak} days
          </p>
        </section>

        <section className="glass rounded-2xl p-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Ticket className="size-4 text-primary" /> Ad Tokens
          </h2>
          <p className="mt-2 text-3xl font-black tabular-nums">
            {wallet.adTokens}
            <span className="ml-1 text-sm font-medium text-muted-foreground">tokens</span>
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            2 tokens skip 1 ad · {Math.floor(wallet.adTokens / 2)} skips ready
          </p>

          {wallet.unlimitedAdSkips ? (
            <p className="mt-3 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 text-[11px] font-semibold text-primary">
              {wallet.tierLabel}: unlimited ad skips — no tokens needed.
            </p>
          ) : (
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
                disabled={busy}
                onClick={() => void purchase()}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-bold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Coins className="size-3.5" />}
                Buy · 1 coin each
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
          )}

          {!wallet.unlimitedAdSkips && (
            <p className="mt-2 font-mono text-[10px] text-muted-foreground">
              {valid
                ? `${requested} coins → ${requested} tokens → ${skips} ad skips · balance after ${Math.max(
                    0,
                    wallet.coins - requested,
                  )}`
                : "Enter a quantity to see the conversion"}
            </p>
          )}
        </section>
      </div>

      <section className="glass rounded-2xl p-4">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Sparkles className="size-4 text-primary" /> AI Hub rates · your tier
        </h2>
        <ul className="mt-2 divide-y divide-border/60">
          {(
            [
              ["Archive AI", wallet.rates.archive, "free for Pro & Ultra"],
              ["Henderson AI", wallet.rates.henderson, "per 20-minute session"],
              ["Harrington AI", wallet.rates.harrington, "per 20-minute session"],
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

      <section className="glass rounded-2xl p-4">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Receipt className="size-4 text-primary" /> Coin ledger
        </h2>
        {ledger === undefined ? (
          <p className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="size-3 animate-spin" /> Loading…
          </p>
        ) : ledger.length === 0 ? (
          <p className="mt-2 rounded-lg border border-dashed border-border px-3 py-4 text-center text-[11px] text-muted-foreground">
            Nothing yet. Your daily login reward and every AI session will show
            up here.
          </p>
        ) : (
          <ul className="mt-2 divide-y divide-border/60">
            {ledger.map((entry) => {
              const positive = entry.amount > 0;
              return (
                <li key={entry._id} className="flex items-center gap-2 py-1.5">
                  <span
                    className={cn(
                      "grid size-6 shrink-0 place-items-center rounded-full border",
                      positive
                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-500"
                        : "border-rose-500/40 bg-rose-500/10 text-rose-400",
                    )}
                  >
                    {positive ? (
                      <ArrowUpRight className="size-3" />
                    ) : (
                      <ArrowDownRight className="size-3" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[11px] font-medium">
                      {LEDGER_LABEL[entry.kind] ?? entry.kind}
                    </span>
                    <span className="block truncate font-mono text-[9px] text-muted-foreground">
                      {new Date(entry.createdAt).toLocaleString()}
                      {entry.note ? ` · ${entry.note}` : ""}
                    </span>
                  </span>
                  <span
                    className={cn(
                      "shrink-0 font-mono text-[11px] font-bold tabular-nums",
                      positive ? "text-emerald-500" : "text-rose-400",
                    )}
                  >
                    {positive ? "+" : ""}
                    {entry.amount}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
