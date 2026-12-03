import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Lock, Megaphone, Sparkles, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  AD_TIMER_SECONDS,
  HOUSE_ADS,
  adsenseSlotFor,
  mergeAdEnv,
  normalizeAdConfig,
  placementIsLive,
  type AdConfig,
  type AdPlacementConfig,
  type AdSlotId,
} from "@/lib/adManager";
import { readAdEnv } from "@/lib/platform";
import { useAuth } from "@/hooks/use-auth";
import { getAccount, spendAdSkipTokens } from "@/lib/economy";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

/**
 * Ad rendering for the four placements.
 *
 * Every slot reads the saved Master Controls configuration (merged with the
 * build-time `VITE_AD*` fallbacks) and asks the backend `beginAd` before it
 * renders anything:
 *
 *   - Dungeon Master and Co-Owner are exempt server-side. `beginAd` refuses,
 *     `request()` resolves immediately, and the structural slot stays in the
 *     layout with nothing inside it — zero ads, zero timers, zero counters.
 *   - Free / Pro / Ultra see at most their tier's daily cap (Free 25–40, Pro
 *     25, Ultra 25). Past the cap the gate opens straight away.
 *   - Timed gates count down exactly five seconds. Pro (20/day) and Ultra
 *     (35/day) can spend an instant skip at any moment during the countdown.
 *
 * No network ad is ever invented here: a placement renders its saved AdSense
 * unit, its saved AdMob config, its saved raw snippet, or the clean house card.
 */

function useAdSource() {
  const record = useQuery(api.monetization.getAdConfig);
  const config = useMemo<AdConfig | null>(() => {
    if (record === undefined) return null;
    return mergeAdEnv(normalizeAdConfig(record.config), readAdEnv());
  }, [record]);
  return { config, record };
}

declare global {
  interface Window {
    adsbygoogle?: unknown[];
  }
}

/**
 * Master Owner ad preview.
 *
 * The Dungeon Master is permanently ad-exempt server-side. To inspect exactly
 * what members see, Master Controls sets this local flag: every placement then
 * asks `beginAd` with `preview: true`, which renders the configured creative
 * without counting an impression or spending a skip. Co-Owners and members
 * never get the flag applied — their exemption is untouched.
 */
const AD_PREVIEW_KEY = "archive.adPreview";
const AD_PREVIEW_EVENT = "archive-ad-preview";

export function setAdPreviewEnabled(on: boolean): void {
  try {
    window.localStorage.setItem(AD_PREVIEW_KEY, on ? "1" : "0");
    window.dispatchEvent(new Event(AD_PREVIEW_EVENT));
  } catch {
    /* private mode: preview simply stays off */
  }
}

export function readAdPreviewEnabled(): boolean {
  try {
    return window.localStorage.getItem(AD_PREVIEW_KEY) === "1";
  } catch {
    return false;
  }
}

export function useAdPreviewEnabled(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const sync = () => setOn(readAdPreviewEnabled());
    sync();
    window.addEventListener(AD_PREVIEW_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(AD_PREVIEW_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return on;
}

/** Inject an AdSense unit exactly as configured (client + slot). */
function AdsenseUnit({
  client,
  slot,
  className,
  fallback,
}: {
  client: string;
  slot: string;
  className?: string;
  /** Rendered when the unit stays empty (no fill / blocked / offline). */
  fallback?: ReactNode;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [filled, setFilled] = useState(true);
  useEffect(() => {
    if (!client || !slot) return;
    const scriptId = "archive-adsense-loader";
    if (!document.getElementById(scriptId)) {
      const script = document.createElement("script");
      script.id = scriptId;
      script.async = true;
      script.crossOrigin = "anonymous";
      script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(client)}`;
      document.head.appendChild(script);
    }
    try {
      window.adsbygoogle = window.adsbygoogle || [];
      window.adsbygoogle.push({});
    } catch {
      /* the loader may not have finished; the unit retries on its own */
    }
    // A provider unit that never fills leaves an empty <ins>; after a short
    // grace period the safe house fallback takes its place instead of leaving
    // a blank rectangle in the layout.
    setFilled(true);
    const check = window.setTimeout(() => {
      const el = wrapRef.current;
      if (!el) return;
      const ins = el.querySelector("ins");
      const isEmpty =
        (ins instanceof HTMLElement && ins.offsetHeight < 12) || !ins;
      if (isEmpty) setFilled(false);
    }, 4_500);
    return () => window.clearTimeout(check);
  }, [client, slot]);

  return (
    <div ref={wrapRef} className="w-full">
      <ins
        className={cn("adsbygoogle block w-full", className)}
        style={{ display: "block" }}
        data-ad-client={client}
        data-ad-slot={slot}
        data-ad-format="auto"
        data-full-width-responsive="true"
      />
      {!filled && fallback ? <div className="mt-2">{fallback}</div> : null}
    </div>
  );
}

/** Run a raw approved snippet (HTML + inline scripts) in an isolated node. */
function CustomSnippet({ code }: { code: string }) {
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = container.current;
    if (!node) return;
    node.innerHTML = "";
    const template = document.createElement("template");
    template.innerHTML = code;
    node.appendChild(template.content.cloneNode(true));
    // `innerHTML` never executes <script>; recreate each one so the pasted
    // snippet behaves exactly as the owner expects.
    node.querySelectorAll("script").forEach((old) => {
      const script = document.createElement("script");
      for (const attr of Array.from(old.attributes)) {
        script.setAttribute(attr.name, attr.value);
      }
      script.text = old.textContent ?? "";
      old.replaceWith(script);
    });
    return () => {
      node.innerHTML = "";
    };
  }, [code]);
  return <div ref={container} className="w-full overflow-hidden" />;
}

/** The clean house-safe card — also the fallback for an unfilled unit. */
function HouseSafeCard({
  placement,
  compact,
}: {
  placement: AdPlacementConfig;
  compact?: boolean;
}) {
  const house = HOUSE_ADS[0];
  const headline = placement.headline || house.headline;
  const body = placement.body || house.body;
  const href = placement.ctaHref || house.ctaHref;
  const label = placement.ctaLabel || "Open";
  return (
    <div
      className={cn(
        "w-full rounded-xl border border-primary/30 bg-primary/5 p-3",
        compact && "p-2.5",
      )}
    >
      <p className="font-mono text-[9px] uppercase tracking-widest text-primary">
        Advertisement · House
      </p>
      <p className="mt-1 text-sm font-semibold">{headline}</p>
      <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{body}</p>
      <a
        href={href}
        target={href.startsWith("http") ? "_blank" : undefined}
        rel={href.startsWith("http") ? "noopener noreferrer" : undefined}
        className="mt-2 inline-block rounded-lg border border-primary/50 bg-primary/10 px-2.5 py-1 font-mono text-[10px] font-semibold text-primary"
      >
        {label}
      </a>
    </div>
  );
}

/** The creative inside a gate or slot. Exported for the Master preview. */
export function AdCreative({
  config,
  placement,
  compact,
}: {
  config: AdConfig;
  placement: AdPlacementConfig;
  compact?: boolean;
}) {
  if (placement.mode === "adsense-code") {
    const slot = adsenseSlotFor(config, placement.slot);
    if (config.adsenseClient && slot) {
      return (
        <div className="w-full">
          <p className="mb-1 font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
            Advertisement · AdSense
          </p>
          <AdsenseUnit
            client={config.adsenseClient}
            slot={slot}
            fallback={<HouseSafeCard placement={placement} compact={compact} />}
          />
        </div>
      );
    }
  }

  if (placement.mode === "admob-config") {
    const unit =
      config.admobBannerId || config.admobInterstitialId || config.admobAppId;
    return (
      <div className="w-full rounded-xl border border-border bg-card/60 p-3">
        <p className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
          Advertisement · AdMob
        </p>
        <p className="mt-1 text-sm font-semibold">{placement.headline}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{placement.body}</p>
        <p className="mt-1 font-mono text-[9px] text-muted-foreground">
          {unit ? `unit · ${unit.slice(-8)}` : "no AdMob unit configured yet"}
        </p>
        {!unit && (
          <div className="mt-2">
            <HouseSafeCard placement={placement} compact={compact} />
          </div>
        )}
      </div>
    );
  }

  if (placement.mode === "custom-snippet" && placement.code.trim()) {
    return (
      <div className="w-full">
        <p className="mb-1 font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
          Advertisement
        </p>
        <CustomSnippet code={placement.code} />
      </div>
    );
  }

  return <HouseSafeCard placement={placement} compact={compact} />;
}

interface GateState {
  resolve: (ok: boolean) => void;
  placement: AdPlacementConfig;
  plan: "free" | "pro" | "ultra";
  skipsRemaining: number;
  timerSeconds: number;
  /** Standard accounts may also spend 2 Ad Tokens for an instant skip. */
  tokens: number;
}

/** The 5-second modal gate used by the export and vault placements. */
function TimedAdModal({
  gate,
  config,
  onFinish,
  onSkip,
  onSkipTokens,
}: {
  gate: GateState;
  config: AdConfig;
  onFinish: (ok: boolean) => void;
  onSkip: () => void;
  onSkipTokens: () => void;
}) {
  const [remaining, setRemaining] = useState(gate.timerSeconds);

  useEffect(() => {
    if (remaining <= 0) {
      const done = window.setTimeout(() => onFinish(true), 350);
      return () => window.clearTimeout(done);
    }
    const tick = window.setTimeout(() => setRemaining((n) => n - 1), 1000);
    return () => window.clearTimeout(tick);
  }, [remaining, onFinish]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Advertisement"
      className="fixed inset-0 z-[100] grid place-items-center bg-black/80 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-md rounded-2xl border border-border bg-background p-4 shadow-2xl">
        <div className="mb-3 flex items-center gap-2">
          <Megaphone className="size-4 text-primary" />
          <p className="text-sm font-semibold">Unlocks in</p>
          <span className="ml-auto grid size-9 place-items-center rounded-full border border-primary/50 bg-primary/10 font-mono text-sm font-bold text-primary">
            {Math.max(0, remaining)}s
          </span>
        </div>

        <AdCreative config={config} placement={gate.placement} />

        <div className="mt-4 flex items-center justify-between gap-2">
          <p className="font-mono text-[10px] text-muted-foreground">
            {gate.plan === "free" ? "5-second ad" : `${gate.plan} · 5-second ad`}
          </p>
          {gate.tokens >= 2 ? (
            <button
              type="button"
              onClick={onSkipTokens}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-emerald-400/60 bg-emerald-400/10 px-3 py-2 font-mono text-[11px] font-semibold text-emerald-300 transition-colors hover:bg-emerald-400/20"
            >
              <Sparkles className="size-3.5" />
              Skip · 2 Ad Tokens ({gate.tokens})
            </button>
          ) : gate.skipsRemaining > 0 ? (
            <button
              type="button"
              onClick={onSkip}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-emerald-400/60 bg-emerald-400/10 px-3 py-2 font-mono text-[11px] font-semibold text-emerald-300 transition-colors hover:bg-emerald-400/20"
            >
              <Sparkles className="size-3.5" />
              Skip now · {gate.skipsRemaining} left
            </button>
          ) : remaining > 0 ? (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 font-mono text-[10px] text-muted-foreground">
              <Lock className="size-3" /> {Math.max(0, remaining)}s
            </span>
          ) : (
            <span className="rounded-lg border border-emerald-400/50 bg-emerald-400/10 px-3 py-2 font-mono text-[10px] text-emerald-300">
              Unlocked
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The gate hook used by Cerebro Studio export and the File Vault.
 *
 * `request()` resolves `true` when the work may continue (exempt account,
 * disabled placement, cap reached, or the 5 seconds elapsed) and `false` when
 * the visitor abandoned the gate. Render `overlay` beside the component.
 */
export function useTimedAdGate(
  slot: AdSlotId,
  options?: { preview?: boolean },
) {
  const globalPreview = useAdPreviewEnabled();
  const preview = options?.preview ?? globalPreview;
  const begin = useMutation(api.monetization.beginAd);
  const spendSkip = useMutation(api.monetization.spendAdSkip);
  const { user } = useAuth();
  const tokenTag = user?.tag ?? null;
  const status = useQuery(api.monetization.planStatus);
  const { config } = useAdSource();
  const [gate, setGate] = useState<GateState | null>(null);

  const request = useCallback(async (): Promise<boolean> => {
    if (!config || !status) return true;
    if (!status.signedIn) return true;
    if (status.exempt && !preview) return true;
    const { live, placement } = placementIsLive(config, slot);
    if (!live) return true;
    if (status.adsShownToday >= status.dailyCap) return true;

    try {
      const result = await begin({ slot, ...(preview ? { preview: true } : {}) });
      if (!result.show) return true;
      return await new Promise<boolean>((resolve) => {
        setGate({
          resolve,
          placement,
          plan: result.plan,
          skipsRemaining: result.skipsRemaining ?? 0,
          timerSeconds: result.timerSeconds ?? AD_TIMER_SECONDS,
          tokens: getAccount(tokenTag).adTokens,
        });
      });
    } catch {
      // Never block real work because an ad call failed.
      return true;
    }
  }, [begin, config, preview, slot, status]);

  const finish = useCallback(
    (ok: boolean) => {
      const current = gate;
      setGate(null);
      current?.resolve(ok);
    },
    [gate],
  );

  const skip = useCallback(async () => {
    try {
      const result = await spendSkip({ slot });
      if (result.ok) {
        finish(true);
      }
    } catch {
      /* keep the countdown running */
    }
  }, [finish, slot, spendSkip]);

  // Standard accounts can spend two Ad Tokens for an instant skip. Pro/Ultra
  // have unlimited skips, so the token path is never needed for them.
  const skipTokens = useCallback(() => {
    const result = spendAdSkipTokens(tokenTag);
    if (result.ok) finish(true);
    else toast.error(result.reason ?? "Not enough Ad Tokens.");
  }, [finish, tokenTag]);

  const overlay =
    gate && config ? (
      <TimedAdModal
        gate={gate}
        config={config}
        onFinish={finish}
        onSkip={() => void skip()}
        onSkipTokens={() => void skipTokens()}
      />
    ) : null;

  return { request, overlay };
}

/**
 * Floating / overlay banner: takes no permanent layout space, counts down five
 * seconds before revealing its ✕, and can be skipped instantly with a perk.
 */
export function FloatingAdBanner() {
  const preview = useAdPreviewEnabled();
  const status = useQuery(api.monetization.planStatus);
  const begin = useMutation(api.monetization.beginAd);
  const spendSkip = useMutation(api.monetization.spendAdSkip);
  const { user: bannerUser } = useAuth();
  const bannerTag = bannerUser?.tag ?? null;
  const { config } = useAdSource();
  const [visible, setVisible] = useState(false);
  const [remaining, setRemaining] = useState(AD_TIMER_SECONDS);
  const [skips, setSkips] = useState(0);
  const [dismissed, setDismissed] = useState(false);

  const placement = config
    ? placementIsLive(config, "floating_banner").placement
    : null;
  const live = config
    ? placementIsLive(config, "floating_banner").live
    : false;

  // Wait a few seconds after the dashboard mounts, then resurface every three
  // minutes while the view stays open.
  useEffect(() => {
    if (!placement || !live || !status || !status.signedIn) return;
    if (status.exempt && !preview) return;
    if (dismissed) return;
    let cancelled = false;
    let timer = 0;

    const offer = async () => {
      if (cancelled) return;
      if (status.adsShownToday >= status.dailyCap) return;
      try {
        const result = await begin({
          slot: "floating_banner",
          ...(preview ? { preview: true } : {}),
        });
        if (cancelled || !result.show) return;
        setSkips(result.skipsRemaining ?? 0);
        setRemaining(result.timerSeconds ?? AD_TIMER_SECONDS);
        setVisible(true);
      } catch {
        /* silent: a failed ad call must not disturb the view */
      }
    };

    const first = window.setTimeout(() => void offer(), 6000);
    const repeat = window.setInterval(() => void offer(), 180_000);
    timer = first;
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.clearInterval(repeat);
    };
  }, [begin, dismissed, live, placement, preview, status]);

  useEffect(() => {
    if (!visible || remaining <= 0) return;
    const tick = window.setTimeout(() => setRemaining((n) => n - 1), 1000);
    return () => window.clearTimeout(tick);
  }, [remaining, visible]);

  useEffect(() => {
    if (!visible) return;
    const timeout = window.setTimeout(() => setVisible(false), 22_000);
    return () => window.clearTimeout(timeout);
  }, [visible]);

  if (!visible || !config || !placement) return null;

  return (
    <div className="pointer-events-none fixed inset-x-3 bottom-20 z-50 flex justify-end sm:bottom-6 sm:right-6 sm:left-auto">
      <aside className="pointer-events-auto w-full max-w-xs rounded-2xl border border-border bg-background/95 p-3 shadow-2xl backdrop-blur-xl">
        <div className="mb-1 flex items-center gap-2">
          <span className="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-primary">
            Ad
          </span>
          {remaining > 0 ? (
            <span className="font-mono text-[10px] text-muted-foreground">
              {remaining}s
            </span>
          ) : (
            <button
              type="button"
              aria-label="Close advertisement"
              onClick={() => setVisible(false)}
              className="ml-auto grid size-6 cursor-pointer place-items-center rounded-full border border-border text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
            >
              <X className="size-3.5" />
            </button>
          )}
          {getAccount(bannerTag).adTokens >= 2 && remaining > 0 ? (
            <button
              type="button"
              onClick={() => {
                const result = spendAdSkipTokens(bannerTag);
                if (result.ok) setVisible(false);
                else toast.error(result.reason ?? "Not enough Ad Tokens.");
              }}
              className="ml-auto cursor-pointer rounded-full border border-emerald-400/50 bg-emerald-400/10 px-2 py-0.5 font-mono text-[9px] font-semibold text-emerald-300"
            >
              Skip · 2 tokens
            </button>
          ) : skips > 0 && remaining > 0 ? (
            <button
              type="button"
              onClick={async () => {
                try {
                  const result = await spendSkip({ slot: "floating_banner" });
                  if (result.ok) setVisible(false);
                } catch {
                  /* keep the banner */
                }
              }}
              className="ml-auto cursor-pointer rounded-full border border-emerald-400/50 bg-emerald-400/10 px-2 py-0.5 font-mono text-[9px] font-semibold text-emerald-300"
            >
              Skip · {skips}
            </button>
          ) : null}
        </div>
        <AdCreative config={config} placement={placement} compact />
      </aside>
    </div>
  );
}

/**
 * Static inline slot under the Brand Manifesto. Renders nothing for exempt
 * accounts (and for a disabled placement) while keeping the container so the
 * layout never shifts.
 */
export function InlineAdSlot({
  slot,
  className,
  children,
}: {
  slot: AdSlotId;
  className?: string;
  children?: ReactNode;
}) {
  const preview = useAdPreviewEnabled();
  const status = useQuery(api.monetization.planStatus);
  const begin = useMutation(api.monetization.beginAd);
  const { config } = useAdSource();
  const [allowed, setAllowed] = useState<boolean | null>(null);

  const liveInfo = config ? placementIsLive(config, slot) : null;

  useEffect(() => {
    if (!status || !liveInfo) return;
    if (!status.signedIn || (status.exempt && !preview) || !liveInfo.live) {
      setAllowed(false);
      return;
    }
    if (status.adsShownToday >= status.dailyCap) {
      setAllowed(false);
      return;
    }
    let cancelled = false;
    void begin({ slot, ...(preview ? { preview: true } : {}) })
      .then((result) => {
        if (!cancelled) setAllowed(!!result.show);
      })
      .catch(() => {
        if (!cancelled) setAllowed(false);
      });
    return () => {
      cancelled = true;
    };
  }, [begin, liveInfo, preview, slot, status]);

  // Structural slot: always present, so exempt accounts keep identical geometry.
  return (
    <div
      data-ad-slot={slot}
      aria-hidden={!allowed}
      className={cn("mt-3 min-h-[1px]", className)}
    >
      {allowed && config && liveInfo ? (
        <AdCreative config={config} placement={liveInfo.placement} compact />
      ) : (
        children
      )}
    </div>
  );
}
