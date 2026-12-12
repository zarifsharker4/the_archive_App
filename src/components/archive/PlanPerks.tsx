import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { CreditCard, Crown, ShieldCheck, Timer } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Plan & Perks — the member-facing view of the tier system.
 *
 * Reads `monetization.planStatus` (the server authority) so it can never show a
 * tier, cap or skip count the backend disagrees with. Plan changes are not sold
 * here: a link-only invitation applies Pro/Ultra directly, and the Dungeon
 * Master can switch a plan from Master Controls. The Connect Card control is an
 * honest placeholder for the future billing connection.
 */
export function PlanPerksCard() {
  const status = useQuery(api.monetization.planStatus);
  const [note, setNote] = useState<string | null>(null);

  return (
    <section className="glass rounded-2xl border-primary/30 p-4 sm:p-5" aria-label="Plan and perks">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Crown className="size-4 text-primary" /> Plan &amp; Perks
        </h2>
        <span
          className={cn(
            "rounded-full border px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider",
            status?.plan === "ultra"
              ? "border-[var(--neon-2)]/50 bg-[var(--neon-2)]/10 text-[var(--neon-2)]"
              : status?.plan === "pro"
                ? "border-primary/50 bg-primary/10 text-primary"
                : "border-border text-muted-foreground",
          )}
        >
          {status ? status.label : "…"}
        </span>
        {status?.exempt && (
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/50 bg-emerald-400/10 px-2 py-0.5 font-mono text-[9px] uppercase text-emerald-300">
            <ShieldCheck className="size-2.5" /> zero ads
          </span>
        )}
      </div>

      <p className="mt-1 text-xs leading-5 text-muted-foreground">
        {status?.exempt
          ? "Your role is permanently ad-exempt: no banners, no gates, no timers and no impressions counted anywhere."
          : "Ads fund the free archive. Every timed gate is five seconds, and Pro/Ultra can skip instantly with a daily perk."}
      </p>

      {status?.signedIn && !status.exempt && (
        <div className="mt-2 flex flex-wrap items-center gap-3 font-mono text-[10px] text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <Timer className="size-3" />
            {status.adsShownToday}/{status.dailyCap} ads today
          </span>
          <span className="inline-flex items-center gap-1">
            <Crown className="size-3" /> {status.skipsRemaining} instant skips left
          </span>
        </div>
      )}

      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        {[
          {
            plan: "Free",
            price: "$0",
            lines: [
              "25–40 ads/day (calibrated)",
              "0 instant skips · 5s timer",
              "Henderson AI unlimited",
              "AI Hub · Harrington · Cerebro · Zcode locked",
            ],
          },
          {
            plan: "Pro",
            price: "Invitation",
            lines: [
              "25 ads/day",
              "20 instant skips/day",
              "AI Hub always open",
              "Harrington AI · Cerebro · Zcode",
            ],
          },
          {
            plan: "Ultra",
            price: "Invitation",
            lines: [
              "25 ads/day",
              "35 instant skips/day",
              "Everything in Pro",
              "Max skips · priority perks",
            ],
          },
        ].map((tier) => (
          <div
            key={tier.plan}
            className={cn(
              "rounded-xl border bg-card/40 p-2.5",
              status?.label === tier.plan
                ? "border-primary/60 bg-primary/5"
                : "border-border",
            )}
          >
            <div className="flex items-baseline justify-between gap-2">
              <p className="font-mono text-[11px] font-bold uppercase text-primary">
                {tier.plan}
              </p>
              <p className="font-mono text-[9px] text-muted-foreground">{tier.price}</p>
            </div>
            <ul className="mt-1.5 space-y-0.5 text-[10px] leading-4 text-muted-foreground">
              {tier.lines.map((line) => (
                <li key={line}>· {line}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-background/60 p-2.5">
        <CreditCard className="size-4 shrink-0 text-muted-foreground" />
        <p className="min-w-0 flex-1 text-[11px] leading-4 text-muted-foreground">
          Opening a Pro or Ultra invitation link applies the plan immediately —
          no PIN, no card. Payment-method connection is a placeholder for the
          future billing integration.
        </p>
        <button
          type="button"
          onClick={() =>
            setNote(
              "Card connection is not live in this build. Ask the Dungeon Master for a Pro/Ultra invitation link, or for a plan switch from Master Controls.",
            )
          }
          className="cursor-pointer rounded-lg border border-border px-2.5 py-1.5 font-mono text-[10px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
        >
          Connect Card
        </button>
      </div>
      {note && (
        <p className="mt-2 rounded-lg border border-border bg-background/60 px-2.5 py-2 font-mono text-[10px] leading-4 text-muted-foreground">
          {note}
        </p>
      )}
    </section>
  );
}
