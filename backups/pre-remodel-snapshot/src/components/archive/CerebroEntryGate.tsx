import { useMutation } from "convex/react";
import {
  ArrowRight,
  Check,
  Film,
  Gift,
  ShieldCheck,
  Sparkles,
  Ticket,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { api } from "@/convex/_generated/api";
import {
  CEREBRO_GATE_SECONDS,
  CEREBRO_GATE_SEGMENT_SECONDS,
  CEREBRO_GATE_SEGMENTS,
} from "@/lib/adManager";

/**
 * FREE-TIER CEREBRO ENTRY GATE — one minute of House-Safe advertising, then
 * the editor.
 *
 * Pro and Ultra (and the always-exempt Dungeon Master / Co-Owner) never mount
 * this component: they go straight into the studio. For a Free account the
 * gate shows clean, internal The Archive promotional cards — never a
 * third-party network unit and never anything that needs brand-safety review.
 *
 * The minute can be paid two ways:
 *
 *   - one continuous 60-second card, or
 *   - three 20-second cards the member can spread across the session.
 *
 * Both add up to the same minute. Each card is requested through
 * `monetization.beginAd`, so the existing daily cap (25–40 on Free) still
 * governs them and an impression is counted per card actually shown.
 *
 * A member can also bank *earned* bypass credits — one per day from the daily
 * claim, held up to `MAX_BYPASS_CREDITS` — and spend one to clear the whole
 * gate immediately. That is the non-payment progression path.
 *
 * When the ad system declines to show anything (ads off, placement disabled,
 * cap reached, signed out), the gate unlocks immediately: a member is never
 * blocked from the editor by a monetization miss.
 */

interface Promo {
  eyebrow: string;
  headline: string;
  body: string;
  cta: string;
  href: string;
  accent: string;
}

const PROMOS: Promo[] = [
  {
    eyebrow: "The Grid",
    headline: "Everything you drop, in one place",
    body: "Drops, tags, the Reserve and the people you follow — the whole Archive on one screen.",
    cta: "Open The Grid",
    href: "/dashboard",
    accent: "from-primary/25 via-transparent to-transparent",
  },
  {
    eyebrow: "Pro & Ultra",
    headline: "Unlock the full studio, ad-free",
    body: "Pro and Ultra skip this gate entirely, with 20–35 ad skips a day and every AI module open.",
    cta: "Open plans",
    href: "/dashboard/settings",
    accent: "from-[var(--neon-2)]/25 via-transparent to-transparent",
  },
  {
    eyebrow: "Cerebro Studio",
    headline: "Multi-track edits, captions and VFX",
    body: "Timelines, keyframes, masks, chroma key and auto-captions — the whole editing suite is waiting.",
    cta: "Open studio",
    href: "/dashboard/tools/cerebro",
    accent: "from-emerald-400/20 via-transparent to-transparent",
  },
];

type GateMode = "choose" | "long" | "segments";

export function CerebroEntryGate({
  planLabel,
  bypassCredits = 0,
  canClaimDailyBypass = false,
  onUnlocked,
}: {
  planLabel: string;
  /** Earned credits the member is holding right now. */
  bypassCredits?: number;
  /** Whether today's daily credit is still unclaimed. */
  canClaimDailyBypass?: boolean;
  onUnlocked: () => void;
}) {
  const begin = useMutation(api.monetization.beginAd);
  const claim = useMutation(api.monetization.claimDailyBypass);
  const spendCredit = useMutation(api.monetization.useBypassCredit);

  const [mode, setMode] = useState<GateMode>("choose");
  const [remaining, setRemaining] = useState(0);
  const [segment, setSegment] = useState(0);
  const [starting, setStarting] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [credits, setCredits] = useState(bypassCredits);
  const [claimable, setClaimable] = useState(canClaimDailyBypass);
  const [promoIndex, setPromoIndex] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  // The parent's unlock callback is an inline arrow, so it changes identity on
  // every render. Keeping it in a ref means the countdown effects never restart
  // mid-card because of a parent re-render.
  const unlockedRef = useRef(onUnlocked);
  useEffect(() => {
    unlockedRef.current = onUnlocked;
  }, [onUnlocked]);
  const unlock = useCallback(() => unlockedRef.current(), []);

  /** Ask the ad system for the next card, then start its countdown. */
  const start = useCallback(
    async (nextMode: Exclude<GateMode, "choose">) => {
      setStarting(true);
      setNotice(null);
      try {
        const result = await begin({ slot: "studio_export" });
        if (!result.show) {
          unlock();
          return;
        }
        setSegment(0);
        setMode(nextMode);
        setRemaining(
          nextMode === "long" ? CEREBRO_GATE_SECONDS : CEREBRO_GATE_SEGMENT_SECONDS,
        );
      } catch {
        // A monetization failure must never hold the editor hostage.
        unlock();
      } finally {
        setStarting(false);
      }
    },
    [begin, unlock],
  );

  const handleSpendCredit = useCallback(async () => {
    setNotice(null);
    try {
      const result = await spendCredit({});
      if (result.ok) {
        setCredits(result.bypassCredits);
        unlock();
        return;
      }
      setCredits(0);
      setNotice("That credit was already used. Pick a card below to continue.");
    } catch {
      setNotice("Could not spend the credit. Pick a card below to continue.");
    }
  }, [spendCredit, unlock]);

  const handleClaim = useCallback(async () => {
    setClaiming(true);
    setNotice(null);
    try {
      const result = await claim({});
      setCredits(result.bypassCredits);
      setClaimable(false);
      if (result.granted) {
        setNotice("You banked a bypass credit. Spend it to skip the minute.");
      } else if (result.reason === "wallet_full") {
        setNotice("You are already holding the maximum bypass credits.");
      } else {
        setNotice("Today's credit is already claimed — come back tomorrow.");
      }
    } catch {
      setClaimable(false);
      setNotice("Could not claim a credit right now.");
    } finally {
      setClaiming(false);
    }
  }, [claim]);

  // One-second countdown.
  useEffect(() => {
    if (mode === "choose" || remaining <= 0) return;
    const tick = window.setTimeout(() => setRemaining((n) => Math.max(0, n - 1)), 1000);
    return () => window.clearTimeout(tick);
  }, [mode, remaining]);

  // A finished card advances: long mode unlocks, segmented mode asks for the
  // next 20-second card until all three are done.
  useEffect(() => {
    if (mode === "choose" || remaining > 0) return;
    if (mode === "long") {
      unlock();
      return;
    }
    if (segment >= CEREBRO_GATE_SEGMENTS - 1) {
      unlock();
      return;
    }
    let cancelled = false;
    void begin({ slot: "studio_export" })
      .then((result) => {
        if (cancelled) return;
        if (!result.show) {
          unlock();
          return;
        }
        setSegment((value) => value + 1);
        setRemaining(CEREBRO_GATE_SEGMENT_SECONDS);
      })
      .catch(() => {
        if (!cancelled) unlock();
      });
    return () => {
      cancelled = true;
    };
    // `begin` and `unlock` are stable; the card identity is the real input.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, remaining, segment]);

  useEffect(() => {
    const rotate = window.setInterval(
      () => setPromoIndex((index) => (index + 1) % PROMOS.length),
      20_000,
    );
    return () => window.clearInterval(rotate);
  }, []);

  const promo = PROMOS[promoIndex];
  const watching = mode !== "choose";
  const cardSeconds =
    mode === "long" ? CEREBRO_GATE_SECONDS : CEREBRO_GATE_SEGMENT_SECONDS;
  const watchedThisCard = Math.max(0, cardSeconds - remaining);
  const overallSeconds =
    mode === "segments"
      ? segment * CEREBRO_GATE_SEGMENT_SECONDS + watchedThisCard
      : watchedThisCard;
  const progress = Math.min(100, (overallSeconds / CEREBRO_GATE_SECONDS) * 100);
  const segmentLabel = `Part ${segment + 1} of ${CEREBRO_GATE_SEGMENTS}`;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-3 py-8 sm:px-4">
      <header className="glass flex flex-wrap items-center gap-3 rounded-2xl border-primary/30 px-4 py-3">
        <span className="grid size-9 place-items-center rounded-xl border border-primary/40 bg-primary/10 text-primary">
          <Film className="size-4" />
        </span>
        <div className="min-w-0">
          <h1 className="text-lg font-black tracking-tight">
            Cerebro <span className="text-primary">Studio</span>
          </h1>
          <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            Free plan · {planLabel} · house-safe preview
          </p>
        </div>
        <span className="ml-auto inline-flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-400/10 px-2.5 py-1 font-mono text-[9px] font-bold uppercase tracking-wider text-emerald-300">
          <ShieldCheck className="size-3" /> House-Safe Mode
        </span>
      </header>

      {!watching ? (
        <section className="glass overflow-hidden rounded-2xl border-border">
          <div className="border-b border-border px-5 py-5 sm:px-8">
            <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-primary">
              Free plan gate
            </p>
            <h2 className="mt-1 text-xl font-black leading-tight">
              One minute of House-Safe cards, then the editor opens.
            </h2>
            <p className="mt-1.5 text-sm leading-6 text-muted-foreground">
              Choose how to pay the minute. Every card is an internal The Archive
              promo — no third-party network ads — and each one counts against
              today&apos;s Free ad budget.
            </p>
          </div>

          <div className="grid gap-2 px-5 py-5 sm:grid-cols-2 sm:px-8">
            <button
              type="button"
              disabled={starting}
              onClick={() => void start("long")}
              className="group cursor-pointer rounded-xl border border-primary/50 bg-primary/10 p-4 text-left transition-colors hover:bg-primary/20 disabled:cursor-wait disabled:opacity-60"
            >
              <span className="flex items-center gap-2 font-bold">
                <Sparkles className="size-4 text-primary" />
                One 60s card
              </span>
              <span className="mt-1 block text-xs leading-5 text-muted-foreground">
                Get it over with now, then edit for the rest of the session.
              </span>
              <span className="mt-2 inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider text-primary">
                Watch once <ArrowRight className="size-3" />
              </span>
            </button>

            <button
              type="button"
              disabled={starting}
              onClick={() => void start("segments")}
              className="group cursor-pointer rounded-xl border border-border bg-card/50 p-4 text-left transition-colors hover:border-primary/40 disabled:cursor-wait disabled:opacity-60"
            >
              <span className="flex items-center gap-2 font-bold">
                <Film className="size-4 text-muted-foreground" />
                Three 20s cards
              </span>
              <span className="mt-1 block text-xs leading-5 text-muted-foreground">
                Split the minute into three short breaks you can take one at a
                time.
              </span>
              <span className="mt-2 inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                3 × 20s <ArrowRight className="size-3" />
              </span>
            </button>

            {credits > 0 && (
              <button
                type="button"
                onClick={() => void handleSpendCredit()}
                className="cursor-pointer rounded-xl border border-emerald-400/40 bg-emerald-400/10 p-4 text-left transition-colors hover:bg-emerald-400/15 sm:col-span-2"
              >
                <span className="flex items-center gap-2 font-bold text-emerald-300">
                  <Ticket className="size-4" />
                  Use a bypass credit
                </span>
                <span className="mt-1 block text-xs leading-5 text-muted-foreground">
                  You are holding {credits} earned credit{credits === 1 ? "" : "s"}.
                  One clears this gate instantly — no cards, no countdown.
                </span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-border px-5 py-3 sm:px-8">
            {claimable ? (
              <button
                type="button"
                disabled={claiming}
                onClick={() => void handleClaim()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground disabled:opacity-50"
              >
                <Gift className="size-3.5" />
                {claiming ? "Claiming…" : "Claim today's free bypass credit"}
              </button>
            ) : (
              <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground/70">
                <Check className="size-3" /> Daily credit claimed
              </span>
            )}
            <span className="ml-auto font-mono text-[10px] tabular-nums text-muted-foreground">
              {credits} credit{credits === 1 ? "" : "s"} held
            </span>
          </div>

          {notice && (
            <p className="border-t border-border px-5 py-2.5 text-[11px] leading-5 text-primary sm:px-8">
              {notice}
            </p>
          )}
        </section>
      ) : (
        <section className="glass overflow-hidden rounded-2xl border-border">
          <div
            className={`relative bg-gradient-to-br ${promo.accent} px-5 py-10 sm:px-8 sm:py-14`}
          >
            <div className="flex items-center gap-2">
              <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-primary">
                {promo.eyebrow}
              </p>
              {mode === "segments" && (
                <span className="rounded-full border border-border bg-background/70 px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-muted-foreground backdrop-blur">
                  {segmentLabel}
                </span>
              )}
            </div>
            <h2 className="mt-2 max-w-lg text-2xl font-black leading-tight sm:text-3xl">
              {promo.headline}
            </h2>
            <p className="mt-3 max-w-lg text-sm leading-6 text-muted-foreground">
              {promo.body}
            </p>
            <Link
              to={promo.href}
              className="mt-5 inline-flex items-center gap-1.5 rounded-lg border border-primary/60 bg-primary/10 px-4 py-2 text-sm font-bold text-primary transition-colors hover:bg-primary/20"
            >
              Open <ArrowRight className="size-4" />
            </Link>

            <div className="absolute right-4 top-4 grid place-items-center rounded-full border border-border bg-background/85 px-3 py-1.5 font-mono text-xs font-bold text-foreground backdrop-blur">
              {remaining > 0 ? `${remaining}s` : "Ready"}
            </div>
          </div>

          <div className="space-y-3 px-5 py-4 sm:px-8">
            <div className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-1000 ease-linear"
                style={{ width: `${progress}%` }}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                {remaining > 0
                  ? mode === "segments"
                    ? `${segmentLabel} · ${remaining}s`
                    : `Free editing unlocks in ${remaining}s`
                  : "Gate cleared — the editor is unlocked."}
              </p>
              <span className="ml-auto inline-flex items-center gap-2">
                {credits > 0 && remaining > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleSpendCredit()}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-emerald-400/40 bg-emerald-400/10 px-3 py-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-emerald-300 transition-colors hover:bg-emerald-400/20"
                  >
                    <Ticket className="size-3" /> Use credit
                  </button>
                )}
                <button
                  type="button"
                  disabled={remaining > 0}
                  onClick={unlock}
                  className="cursor-pointer rounded-lg bg-primary px-4 py-2 text-sm font-bold text-primary-foreground transition-opacity disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Enter studio
                </button>
              </span>
            </div>
            <p className="text-[10px] leading-4 text-muted-foreground">
              This is a one-minute House-Safe break shown only on the Free plan.
              Pro and Ultra open Cerebro Studio directly, with no gate. Every
              promo here is an internal The Archive card — no third-party
              network ads.
            </p>
          </div>
        </section>
      )}
    </div>
  );
}
