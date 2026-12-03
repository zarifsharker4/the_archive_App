import { useMutation } from "convex/react";
import { CalendarCheck, Coins, Flame, Gift, Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import { useEconomy } from "@/hooks/use-economy";

/**
 * Settings → Streak.
 *
 * Current streak, progress to the 30-day monthly milestone, whether this
 * month's +500 gift has been granted, and the daily login state (50 coins
 * Standard, 100 Pro/Ultra). The reward is normally claimed automatically on
 * mount; the button exists for the case where that call failed.
 */
export function StreakCard() {
  const wallet = useEconomy({ announce: false });
  const claim = useMutation(api.economy.claimDaily);
  const [busy, setBusy] = useState(false);

  const streak = wallet?.streak ?? 0;
  const inMonth = streak % 30;
  const progress = Math.min(100, (inMonth / 30) * 100);

  const claimNow = async () => {
    setBusy(true);
    try {
      const result = await claim();
      if (result.alreadyClaimed) {
        toast("Today's reward is already claimed", {
          description: "Come back tomorrow to keep the streak alive.",
        });
        return;
      }
      toast.success(`+${result.granted} Archive Coins`, {
        description: `Day ${result.streak} of your streak`,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not claim today.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="glass rounded-2xl p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <Flame className="size-4 text-primary" /> Streak
      </h2>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">
        Open the app once a day for{" "}
        {wallet?.dailyAllowance ?? 50} Archive Coins. Every completed 30-day
        streak also grants a {500}-coin monthly gift automatically.
      </p>

      <div className="mt-3 flex items-end gap-3">
        <p className="text-4xl font-black tabular-nums leading-none">{streak}</p>
        <p className="pb-1 text-xs text-muted-foreground">
          day{streak === 1 ? "" : "s"} in a row
          {wallet?.longestStreak ? ` · best ${wallet.longestStreak}` : ""}
        </p>
      </div>

      <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-500"
          style={{ width: `${progress}%` }}
        />
      </div>
      <p className="mt-1.5 flex items-center justify-between font-mono text-[10px] text-muted-foreground">
        <span>{inMonth} / 30 days</span>
        <span>
          {streak > 0 && inMonth === 0
            ? "monthly gift claimed ✓"
            : `${30 - inMonth} day${30 - inMonth === 1 ? "" : "s"} to +500`}
        </span>
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {wallet?.claimedToday ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 font-mono text-[10px] font-semibold text-emerald-500">
            <CalendarCheck className="size-3" /> Today&apos;s reward claimed
          </span>
        ) : (
          <button
            type="button"
            disabled={busy || !wallet?.signedIn}
            onClick={() => void claimNow()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-[11px] font-bold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {busy ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Coins className="size-3.5" />
            )}
            Claim today&apos;s coins
          </button>
        )}
        <span className="inline-flex items-center gap-1.5 font-mono text-[10px] text-muted-foreground">
          <Coins className="size-3" /> balance {wallet?.unlimited ? "∞" : (wallet?.coins ?? 0)}
        </span>
        {wallet?.monthlyGiftAvailable && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 px-2.5 py-1 font-mono text-[10px] font-semibold text-primary">
            <Gift className="size-3" /> 30-day gift ready
          </span>
        )}
      </div>
    </section>
  );
}
