import { Coins, Flame, Minus, Plus, Sparkles, Ticket, Zap } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useCoins } from "@/hooks/use-coins";
import { useAuth } from "@/hooks/use-auth";
import {
  AD_TOKEN_PRICE,
  TIER_LABEL,
  TOKENS_PER_SKIP,
  aiPriceFor,
  buyAdTokens,
} from "@/lib/economy";
import { isGuestUser } from "@/lib/guest-session";
import { StreakPanel } from "./StreakPanel";
import { cn } from "@/lib/utils";

/**
 * Archive Coins hub — reached from its dedicated button in The Grid.
 *
 * Everything here reads the single device-local economy in
 * `src/lib/economy.ts`, so the balance shown here is the balance Settings, the
 * AI Hub and Master Controls show. Standard accounts buy Ad Tokens at 1 coin
 * each and two tokens skip one ad; Pro, Ultra and Ultra Pro skip ads freely.
 */

const AI_ROWS = [
  ["Archive AI", "archive", "Daily unlimited use"],
  ["Henderson AI", "henderson", "Daily unlimited use"],
  ["Harrington AI", "harrington", "Daily unlimited use · Pro tier"],
] as const;

const PRESETS = [10, 25, 50];

export function CoinsPanel() {
  const { account, balance, tier, tag } = useCoins();
  const { user } = useAuth();
  const guest = isGuestUser(user);
  const [quantity, setQuantity] = useState("10");

  const dm = !Number.isFinite(balance);
  const unlimitedSkips = tier !== "standard";
  const requested = Math.floor(Number(quantity));
  const valid = Number.isFinite(requested) && requested >= 1;
  const tokensAfter = account.adTokens + (valid ? requested : 0);
  const skips = Math.floor(account.adTokens / TOKENS_PER_SKIP);
  const skipsAfter = Math.floor(tokensAfter / TOKENS_PER_SKIP);
  const affordable = dm || (valid && requested <= balance);

  const buy = () => {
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
    <div className="mx-auto w-full max-w-4xl space-y-3 pb-8">
      {/* ── Balance hero ─────────────────────────────────────────────────── */}
      <header className="relative overflow-hidden rounded-3xl border border-primary/25 bg-gradient-to-br from-primary/12 via-card/60 to-card/40 p-5 shadow-sm sm:p-6">
        <div
          aria-hidden
          className="pointer-events-none absolute -top-24 -right-16 size-56 rounded-full bg-primary/15 blur-3xl"
        />
        <div className="relative flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.28em] text-primary">
              <Coins className="size-3.5" /> Archive Coins
            </p>
            <div className="mt-1 flex items-end gap-2">
              <p className="text-5xl leading-none font-black tracking-tight tabular-nums">
                {dm ? "∞" : balance.toLocaleString()}
              </p>
              <span className="pb-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                coins
              </span>
            </div>
            <p className="mt-2 max-w-md text-[11px] leading-4 text-muted-foreground">
              {dm
                ? "Dungeon Master balance — unlimited, and never deducted."
                : "50 coins land the first time you open the app each day. There is no monthly streak reward — 50 a day is the whole allocation."}
            </p>
          </div>
          <span className="flex items-center gap-1.5 rounded-full border border-primary/40 bg-background/70 px-2.5 py-1 font-mono text-[10px] font-semibold tracking-wide text-primary">
            <Sparkles className="size-3" /> {TIER_LABEL[tier]}
          </span>
        </div>

        <dl className="relative mt-4 grid grid-cols-3 gap-2">
          {[
            { icon: Flame, label: "Streak", value: `${account.streakDays}d` },
            { icon: Ticket, label: "Tokens", value: account.adTokens.toLocaleString() },
            { icon: Zap, label: "Ad skips", value: unlimitedSkips ? "∞" : skips },
          ].map(({ icon: Icon, label, value }) => (
            <div
              key={label}
              className="rounded-2xl border border-border/70 bg-background/60 px-3 py-2 backdrop-blur-sm"
            >
              <dt className="flex items-center gap-1 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                <Icon className="size-3" /> {label}
              </dt>
              <dd className="mt-0.5 text-lg font-bold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      </header>

      <div className="grid gap-3 md:grid-cols-2">
        {/* ── Ad Tokens ──────────────────────────────────────────────────── */}
        <section className="flex flex-col rounded-3xl border border-border bg-card/50 p-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-1.5 text-sm font-semibold">
                <Ticket className="size-4 text-primary" /> Ad Tokens
              </h2>
              <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                {AD_TOKEN_PRICE} coin each · {TOKENS_PER_SKIP} per skip
              </p>
            </div>
            <span className="self-start rounded-xl border border-border bg-background px-2.5 py-1 text-right">
              <span className="block text-base leading-none font-bold tabular-nums">
                {account.adTokens}
              </span>
              <span className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                held
              </span>
            </span>
          </div>

          {unlimitedSkips ? (
            <p className="mt-3 rounded-xl border border-primary/40 bg-primary/10 px-3 py-2.5 text-[11px] leading-4 font-semibold text-primary">
              {TIER_LABEL[tier]} includes unlimited ad skips — tokens are
              optional at this tier.
            </p>
          ) : (
            <>
              <div className="mt-3 flex flex-col gap-2">
                <div className="flex w-full items-center justify-between rounded-xl border border-border bg-background">
                  <button
                    type="button"
                    aria-label="Fewer tokens"
                    onClick={() =>
                      setQuantity(String(Math.max(1, (requested || 1) - 5)))
                    }
                    className="grid size-8 cursor-pointer place-items-center text-muted-foreground hover:text-foreground"
                  >
                    <Minus className="size-3.5" />
                  </button>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    value={quantity}
                    onChange={(event) => setQuantity(event.target.value)}
                    aria-label="Ad Tokens to buy"
                    className="h-8 w-14 border-x border-border bg-transparent text-center font-mono text-xs outline-none focus:bg-primary/5"
                  />
                  <button
                    type="button"
                    aria-label="More tokens"
                    onClick={() => setQuantity(String((requested || 0) + 5))}
                    className="grid size-8 cursor-pointer place-items-center text-muted-foreground hover:text-foreground"
                  >
                    <Plus className="size-3.5" />
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setQuantity(String(preset))}
                      className={cn(
                        "h-8 cursor-pointer rounded-lg border font-mono text-[10px] transition-colors",
                        requested === preset
                          ? "border-primary/60 bg-primary/10 text-primary"
                          : "border-border text-muted-foreground hover:border-primary/40 hover:text-primary",
                      )}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={buy}
                disabled={!affordable}
                className={cn(
                  "mt-2 inline-flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-primary px-3 text-xs font-bold whitespace-nowrap text-primary-foreground transition-opacity hover:opacity-90",
                  "disabled:cursor-not-allowed disabled:opacity-40",
                )}
              >
                <Coins className="size-3.5" />
                {valid
                  ? `Buy ${requested} tokens · ${requested * AD_TOKEN_PRICE} coins`
                  : "Buy tokens"}
              </button>

              <p className="mt-2 rounded-lg bg-muted/40 px-2.5 py-1.5 font-mono text-[10px] leading-4 text-muted-foreground">
                {valid ? (
                  <>
                    {requested} coins → {requested} tokens →{" "}
                    <span className="text-foreground">{skipsAfter} ad skips</span>
                    {" · "}balance after{" "}
                    <span className="text-foreground">
                      {dm ? "∞" : Math.max(0, balance - requested * AD_TOKEN_PRICE)}
                    </span>
                  </>
                ) : (
                  "Enter a quantity to see the conversion"
                )}
              </p>
            </>
          )}
        </section>

        {/* ── AI rates ───────────────────────────────────────────────────── */}
        <section className="flex flex-col rounded-3xl border border-border bg-card/50 p-4">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold">
            <Sparkles className="size-4 text-primary" /> AI Hub rates
          </h2>
          <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">
            Charged once per day · {TIER_LABEL[tier]} tier
          </p>
          <ul className="mt-2 flex flex-1 flex-col divide-y divide-border/60">
            {AI_ROWS.map(([label, key, note]) => {
              const cost = aiPriceFor(key, tier, guest);
              return (
                <li
                  key={key}
                  className="flex flex-1 items-center justify-between gap-3 py-2.5"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-xs font-semibold">
                      {label}
                    </span>
                    <span className="block text-[10px] leading-4 text-muted-foreground">
                      {note}
                    </span>
                  </span>
                  <span
                    className={cn(
                      "shrink-0 rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold",
                      cost === 0
                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-500"
                        : "border-primary/40 bg-primary/10 text-primary",
                    )}
                  >
                    {cost === 0 ? "Free" : `${cost} coins`}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="mt-2 rounded-lg bg-muted/40 px-2.5 py-1.5 font-mono text-[10px] leading-4 text-muted-foreground">
            Visit{" "}
            <span className="text-foreground">Settings → Plan</span> to compare
            tiers. Upgrading removes most of these charges.
          </p>
        </section>
      </div>

      {/* Balance detail, the daily claim state and the full ledger. */}
      <StreakPanel />
    </div>
  );
}
