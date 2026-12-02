import {
  CheckCircle2,
  Coins,
  Flame,
  Gift,
  History,
  Sparkles,
} from "lucide-react";
import { useCoins } from "@/hooks/use-coins";
import {
  DAILY_LOGIN_REWARD,
  MYSTERY_BOX_COST,
  STREAK_GIFT_REWARD,
  STREAK_LENGTH,
  TIER_LABEL,
  dayKey,
} from "@/lib/economy";
import { timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * Settings → Streak & Archive Coins.
 *
 * Shows the live balance, the daily login claim state, progress toward the
 * 30-day monthly gift and the full coin ledger (including Mystery Box outcomes
 * and Dungeon Master adjustments).
 */
export function StreakPanel() {
  const { account, balance, tier } = useCoins();
  const today = dayKey();
  const claimedToday = account.lastDailyClaim === today;
  // A completed block shows a full bar instead of wrapping to zero.
  const progress =
    account.streakDays > 0 && account.streakDays % STREAK_LENGTH === 0
      ? STREAK_LENGTH
      : account.streakDays % STREAK_LENGTH;
  const toGift = STREAK_LENGTH - progress;
  const pct = Math.round((progress / STREAK_LENGTH) * 100);

  return (
    <section className="glass space-y-4 rounded-2xl p-4 sm:p-5" aria-label="Streak and Archive Coins">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <Flame className="size-4 text-amber-400" />
            Streak &amp; Archive Coins
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            +{DAILY_LOGIN_REWARD} coins every day you show up · +{STREAK_GIFT_REWARD}{" "}
            for every {STREAK_LENGTH}-day streak completed.
          </p>
        </div>
        <div className="rounded-2xl border border-primary/40 bg-primary/10 px-4 py-2 text-right">
          <p className="flex items-center justify-end gap-1.5 font-mono text-2xl font-bold text-primary">
            <Coins className="size-5" />
            {Number.isFinite(balance) ? balance.toLocaleString() : "∞"}
          </p>
          {!Number.isFinite(balance) && (
            <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              unlimited
            </p>
          )}
          <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            {TIER_LABEL[tier]} tier
          </p>
        </div>
      </div>

      <div className="grid gap-2.5 sm:grid-cols-3">
        <Stat
          icon={CheckCircle2}
          label="Daily login"
          value={claimedToday ? "Claimed today" : "Available"}
          hint={`+${DAILY_LOGIN_REWARD} coins`}
          accent={claimedToday ? "good" : "active"}
        />
        <Stat
          icon={Flame}
          label="Current streak"
          value={`${account.streakDays} day${account.streakDays === 1 ? "" : "s"}`}
          hint={`best ${account.longestStreak}`}
        />
        <Stat
          icon={Gift}
          label="Monthly gifts"
          value={`${account.streakGifts} claimed`}
          hint={`${toGift} day${toGift === 1 ? "" : "s"} to the next`}
        />
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
          <span>progress to 30-day gift</span>
          <span>
            {progress}/{STREAK_LENGTH}
          </span>
        </div>
        <div className="h-2.5 w-full overflow-hidden rounded-full border border-border bg-muted/40">
          <div
            className="h-full rounded-full bg-gradient-to-r from-primary/70 to-[var(--neon-2)]"
            style={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
          />
        </div>
        <p className="mt-1.5 text-[11px] text-muted-foreground">
          {account.streakGifts > 0
            ? `${account.streakGifts * STREAK_GIFT_REWARD} coins collected from monthly gifts so far.`
            : "A full 30-day streak pays the first monthly gift automatically."}
        </p>
      </div>

      <div>
        <h3 className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground">
          <History className="size-3.5" />
          coin ledger
        </h3>
        {account.ledger.length === 0 ? (
          <p className="mt-2 rounded-xl border border-dashed border-border px-3 py-5 text-center text-[11px] text-muted-foreground">
            No coin activity yet. Your daily login grant lands here automatically.
          </p>
        ) : (
          <ul className="mt-2 space-y-1">
            {account.ledger.slice(0, 14).map((entry) => (
              <li
                key={entry.id}
                className="flex flex-wrap items-center gap-2 rounded-lg border border-border/70 bg-card/50 px-2.5 py-1.5"
              >
                <span
                  className={cn(
                    "font-mono text-[11px] font-bold",
                    entry.amount >= 0 ? "text-emerald-400" : "text-destructive",
                  )}
                >
                  {entry.amount >= 0 ? "+" : ""}
                  {entry.amount}
                </span>
                <span className="min-w-0 flex-1 truncate text-[11px]">
                  {entry.note}
                  {entry.actor ? (
                    <span className="ml-1 font-mono text-[10px] text-muted-foreground">
                      · by {entry.actor}
                    </span>
                  ) : null}
                </span>
                <span className="font-mono text-[10px] text-muted-foreground">
                  {entry.balanceAfter.toLocaleString()}
                </span>
                <span className="font-mono text-[10px] text-muted-foreground/70">
                  {timeAgo(entry.at)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {account.boxes.length > 0 && (
        <div>
          <h3 className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground">
            <Sparkles className="size-3.5" />
            mystery boxes received
          </h3>
          <ul className="mt-2 space-y-1">
            {account.boxes.slice(0, 6).map((box) => (
              <li
                key={box.id}
                className="flex items-center gap-2 rounded-lg border border-border/70 bg-card/50 px-2.5 py-1.5 font-mono text-[11px]"
              >
                <span
                  className={box.outcome === "win" ? "text-emerald-400" : "text-destructive"}
                >
                  {box.outcome === "win" ? "WIN" : "LOSS"}
                </span>
                <span className="flex-1 text-muted-foreground">
                  {box.delta >= 0 ? "+" : ""}
                  {box.delta} coins
                </span>
                <span className="text-muted-foreground/70">{timeAgo(box.at)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="rounded-lg border border-border bg-background/60 px-3 py-2 font-mono text-[10px] leading-relaxed text-muted-foreground">
        Mystery Box: {MYSTERY_BOX_COST} coins to send · 50/50 roll · +100 or −50 on
        the receiver's balance. Coins are stored per account on this device.
      </p>
    </section>
  );
}

function Stat({
  icon: Icon,
  label,
  value,
  hint,
  accent = "neutral",
}: {
  icon: typeof Coins;
  label: string;
  value: string;
  hint: string;
  accent?: "neutral" | "good" | "active";
}) {
  return (
    <div
      className={cn(
        "rounded-xl border p-3",
        accent === "good"
          ? "border-emerald-500/40 bg-emerald-500/10"
          : accent === "active"
            ? "border-primary/40 bg-primary/10"
            : "border-border bg-card/50",
      )}
    >
      <p className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
        <Icon className="size-3.5" />
        {label}
      </p>
      <p className="mt-1 text-sm font-bold">{value}</p>
      <p className="font-mono text-[10px] text-muted-foreground">{hint}</p>
    </div>
  );
}
