import { useMutation } from "convex/react";
import { ArrowRight, Film, ShieldCheck, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { api } from "@/convex/_generated/api";

/**
 * FREE-TIER CEREBRO ENTRY GATE — one minute of House-Safe advertising, then
 * the editor.
 *
 * Pro and Ultra (and the always-exempt Dungeon Master / Co-Owner) never mount
 * this component: they go straight into the studio. For a Free account the
 * gate shows clean, internal The Archive promotional cards — never a
 * third-party network unit and never anything that needs brand-safety review —
 * with a live 60-second countdown, a visible progress bar and an `Open` action
 * that routes inside the app.
 *
 * The impression is requested through `monetization.beginAd`, so it still
 * respects the daily cap and the owner's Ad Studio switch. When the ad system
 * declines to show one (ads off, placement disabled, cap reached, signed out),
 * the gate unlocks immediately: a member is never blocked from the editor by a
 * monetization miss.
 */

const TIMER_SECONDS = 60;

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
    body: "Pro and Ultra skip this one-minute gate entirely, with 20–35 ad skips a day and every AI module open.",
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

export function CerebroEntryGate({
  planLabel,
  onUnlocked,
}: {
  planLabel: string;
  onUnlocked: () => void;
}) {
  const begin = useMutation(api.monetization.beginAd);
  const [remaining, setRemaining] = useState(TIMER_SECONDS);
  const [promoIndex, setPromoIndex] = useState(0);
  const [checking, setChecking] = useState(true);

  // Ask the ad system once. No creative returned (ads off, capped, exempt)
  // means no reason to hold the member back.
  useEffect(() => {
    let cancelled = false;
    void begin({ slot: "studio_export" })
      .then((result) => {
        if (cancelled) return;
        if (!result.show) onUnlocked();
      })
      .catch(() => {
        if (!cancelled) onUnlocked();
      })
      .finally(() => {
        if (!cancelled) setChecking(false);
      });
    return () => {
      cancelled = true;
    };
    // `begin` is stable for the lifetime of the mutation; the gate runs once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (remaining <= 0) return;
    const tick = window.setTimeout(() => setRemaining((n) => n - 1), 1000);
    return () => window.clearTimeout(tick);
  }, [remaining]);

  useEffect(() => {
    const rotate = window.setInterval(
      () => setPromoIndex((index) => (index + 1) % PROMOS.length),
      20_000,
    );
    return () => window.clearInterval(rotate);
  }, []);

  const promo = PROMOS[promoIndex];
  const progress = ((TIMER_SECONDS - remaining) / TIMER_SECONDS) * 100;
  const done = remaining <= 0;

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

      <section className="glass overflow-hidden rounded-2xl border-border">
        <div
          className={`relative bg-gradient-to-br ${promo.accent} px-5 py-10 sm:px-8 sm:py-14`}
        >
          <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-primary">
            {promo.eyebrow}
          </p>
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
            {done ? "Ready" : `${remaining}s`}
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
              {checking
                ? "checking today's ad budget…"
                : done
                  ? "Gate cleared — the editor is unlocked."
                  : `Free editing unlocks in ${remaining}s`}
            </p>
            <button
              type="button"
              disabled={!done}
              onClick={onUnlocked}
              className="ml-auto inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-bold text-primary-foreground transition-opacity disabled:cursor-not-allowed disabled:opacity-40"
            >
              {done ? (
                <>
                  Enter studio <ArrowRight className="size-4" />
                </>
              ) : (
                <>
                  <Sparkles className="size-4" /> Please wait {remaining}s
                </>
              )}
            </button>
          </div>
          <p className="text-[10px] leading-4 text-muted-foreground">
            This is a one-minute House-Safe break shown only on the Free plan.
            Pro and Ultra open Cerebro Studio directly, with no gate. Every promo
            here is an internal The Archive card — no third-party network ads.
          </p>
        </div>
      </section>
    </div>
  );
}
