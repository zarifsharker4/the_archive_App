import { Archive, ArrowUpRight, Crown, Lock, Sparkles } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Archive_ai, Henderson } from "./Chatbots";
import { useAuth } from "@/hooks/use-auth";
import { useCoins } from "@/hooks/use-coins";
import { TIER_LABEL, aiPriceFor } from "@/lib/economy";
import { isGuestUser } from "@/lib/guest-session";
import { AI_PILLARS_HIDDEN } from "@/lib/module-visibility";
import { cn } from "@/lib/utils";

/**
 * AI HUB — the assistants that are offered today, in one console.
 *
 *   Henderson  — general conversation, reasoning, code and homework help.
 *   Archive    — platform knowledge and support for The Archive itself.
 *
 * The two top controls are compact, equal buttons in a single
 * `grid-cols-2` row (icon above a short label), so they stay tappable on a
 * phone and fit one row on desktop.
 */
export type AiBotId = "henderson" | "archive";

const PILLARS: {
  id: AiBotId;
  label: string;
  title: string;
  blurb: string;
  icon: typeof Sparkles;
}[] = [
  {
    id: "henderson",
    label: "Henderson",
    title: "Henderson AI",
    blurb: "General conversation, reasoning and coding help.",
    icon: Sparkles,
  },
  {
    id: "archive",
    label: "Archive",
    title: "Archive AI",
    blurb: "Everything about The Archive: features and support.",
    icon: Archive,
  },
];

export function AIHub({ initial }: { initial?: AiBotId }) {
  const [active, setActive] = useState<AiBotId>(initial ?? "henderson");
  // Server-resolved access: Free accounts get the locked hub with Henderson AI
  // (always unlimited) and an upgrade path; Pro/Ultra and the Dungeon Master /
  // Co-Owner open the full hub. The backend enforces the same rule.
  const planStatus = useQuery(api.monetization.planStatus);
  const hubLocked = planStatus ? !planStatus.aiHubUnlocked : false;
  const { tier, balance } = useCoins();
  const { user } = useAuth();
  const guest = isGuestUser(user);
  const priceFor = (id: AiBotId) =>
    aiPriceFor(id === "archive" ? "archive" : "henderson", tier, guest);

  if (AI_PILLARS_HIDDEN) {
    return (
      <div className="mx-auto w-full max-w-3xl space-y-4 px-3 pb-8 pt-4">
        <header>
          <h1 className="text-2xl font-bold tracking-tight">AI Hub</h1>
        </header>
        <p className="rounded-xl border border-border bg-card/50 px-3 py-6 text-center text-sm text-muted-foreground">
          No assistants are open right now.
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 px-3 pb-8 pt-4">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">AI Hub</h1>
        <p className="font-mono text-xs text-muted-foreground">
          Henderson · Archive — one console
        </p>
        <p className="mt-1 inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 font-mono text-[10px] text-muted-foreground">
          {TIER_LABEL[tier]} ·{" "}
          {Number.isFinite(balance) ? `${balance} coins` : "∞ coins (unlimited)"}{" "}
          · daily unlimited use
        </p>
      </header>

      {hubLocked && (
        <section className="rounded-2xl border border-border bg-card/50 p-3">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <Lock className="size-4 text-muted-foreground" />
            AI Hub is locked on {planStatus?.label ?? "Free"}
          </p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            Henderson AI stays unlimited on every tier and is open below.
            Cerebro Studio and the Zcode terminal are part of Pro and Ultra — 25
            ads/day, 20 or 35 instant skips.
          </p>
          <Link
            to="/dashboard/settings"
            className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-primary/60 bg-primary/10 px-3 py-2 text-xs font-bold text-primary"
          >
            <Crown className="size-3.5" /> See plans &amp; perks
          </Link>
        </section>
      )}

      {/* The assistant controls — compact, equal, one row on every screen. */}
      {!hubLocked && (
        <div
          role="tablist"
          aria-label="AI Hub assistants"
          className="grid grid-cols-2 gap-2"
        >
          {PILLARS.map((pillar) => {
            const Icon = pillar.icon;
            const isActive = pillar.id === active;
            return (
              <button
                key={pillar.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActive(pillar.id)}
                title={pillar.title}
                className={cn(
                  "flex aspect-[4/3] cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-2 text-center transition-all sm:aspect-auto sm:h-20 sm:gap-1.5",
                  isActive
                    ? "border-primary/70 bg-primary/10 text-primary"
                    : "border-border bg-card/50 text-muted-foreground hover:border-primary/40 hover:text-foreground",
                )}
              >
                <Icon className="size-4 shrink-0" aria-hidden />
                <span className="text-[11px] font-semibold leading-none sm:text-xs">
                  {pillar.label}
                </span>
                <span className="font-mono text-[10px] text-muted-foreground/80">
                  {priceFor(pillar.id) === 0
                    ? "free for your tier"
                    : `${priceFor(pillar.id)} coins / day · ${TIER_LABEL[tier]}`}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {hubLocked ? (
        <div className="h-[62dvh] min-h-80">
          <Henderson key="henderson-free" />
        </div>
      ) : (
        <div className="h-[62dvh] min-h-80">
          {active === "henderson" && <Henderson key="henderson" />}
          {active === "archive" && <Archive_ai key="archive" />}
        </div>
      )}

      {/* The remaining AI surfaces stay one click away from the hub. */}
      <div className="flex flex-wrap gap-2">
        <Link
          to="/dashboard/tools/cerebro"
          className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card/50 px-3 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
        >
          Cerebro Studio
          <ArrowUpRight className="size-3" aria-hidden />
        </Link>
        <Link
          to="/dashboard/messages"
          className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card/50 px-3 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
        >
          Cerebro messages
          <ArrowUpRight className="size-3" aria-hidden />
        </Link>
      </div>
    </div>
  );
}
