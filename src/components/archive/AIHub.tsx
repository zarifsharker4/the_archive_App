import {
  Archive,
  ArrowUpRight,
  Code2,
  Copy,
  Crown,
  Eye,
  Github,
  KeyRound,
  Layers,
  Lock,
  Sparkles,
  Terminal,
} from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { useQuery } from "convex/react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import { Archive_ai, Henderson } from "./Chatbots";
import { useAuth } from "@/hooks/use-auth";
import { entitlementOf } from "@/lib/entitlements";
import { useCoins } from "@/hooks/use-coins";
import { TIER_LABEL, aiPriceFor } from "@/lib/economy";
import { isGuestUser } from "@/lib/guest-session";
import { cn } from "@/lib/utils";

/**
 * AI HUB — three first-class assistants, one balanced console.
 *
 *   Harrington — the Pro builder: chat, code generation, live preview,
 *                GitHub delivery and project secrets.
 *   Henderson  — general conversation, reasoning, code and homework help.
 *   Archive    — platform knowledge and support for The Archive itself.
 *
 * The three top controls are deliberately compact, square-ish buttons in a
 * single `grid-cols-3` row (icon above a short label) instead of the old wide
 * bars: they stay tappable on a phone, fit one row on desktop, and make all
 * three pillars equally reachable. All three used to be scattered across the
 * Grid and Harrington was only reachable as a small chip — it is now a pillar.
 */
export type AiBotId = "harrington" | "henderson" | "archive";

const PILLARS: {
  id: AiBotId;
  label: string;
  title: string;
  blurb: string;
  icon: typeof Sparkles;
}[] = [
  {
    id: "harrington",
    label: "Harrington",
    title: "Harrington AI",
    blurb: "Pro builder — chat, code, live preview, GitHub.",
    icon: Layers,
  },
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

const HARRINGTON_CAPABILITIES = [
  { icon: Terminal, label: "Chat" },
  { icon: Code2, label: "Code" },
  { icon: Eye, label: "Live preview" },
  { icon: Github, label: "GitHub" },
  { icon: KeyRound, label: "Secrets" },
] as const;

export function AIHub({ initial }: { initial?: AiBotId }) {
  const [active, setActive] = useState<AiBotId>(initial ?? "henderson");
  // Server-resolved access: Free accounts get the locked hub with Henderson AI
  // (always unlimited) and an upgrade path; Pro/Ultra and the Dungeon Master /
  // Co-Owner open the full hub. The backend enforces the same rule, so this is
  // presentation, not the security boundary.
  const planStatus = useQuery(api.monetization.planStatus);
  const hubLocked = planStatus ? !planStatus.aiHubUnlocked : false;
  const { tier, balance } = useCoins();
  const { user } = useAuth();
  // Henderson AI is free for guest sessions; Standard / Pro / Ultra keep the
  // tier prices in `AI_DAILY_PRICE`.
  const guest = isGuestUser(user);
  const priceFor = (id: AiBotId) =>
    aiPriceFor(id === "archive" ? "archive" : "henderson", tier, guest);

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 px-3 pb-8 pt-4">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">AI Hub</h1>
        <p className="font-mono text-xs text-muted-foreground">
          Harrington · Henderson · Archive — one console
        </p>
        <p className="mt-1 inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 font-mono text-[10px] text-muted-foreground">
          {TIER_LABEL[tier]} · {Number.isFinite(balance) ? `${balance} coins` : "∞ coins (unlimited)"} · daily unlimited use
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
            Harrington AI, Cerebro Studio and the Zcode terminal are part of
            Pro and Ultra — 25 ads/day, 20 or 35 instant skips.
          </p>
          <Link
            to="/dashboard/settings"
            className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-primary/60 bg-primary/10 px-3 py-2 text-xs font-bold text-primary"
          >
            <Crown className="size-3.5" /> See plans &amp; perks
          </Link>
        </section>
      )}

      {/* The three top controls — compact, equal, one row on every screen. */}
      {!hubLocked && (
      <div
        role="tablist"
        aria-label="AI Hub assistants"
        className="grid grid-cols-3 gap-2"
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
      ) : active === "harrington" ? (
        <HarringtonPanel />
      ) : (
        /* The active assistant. `key` remounts so each bot keeps its own thread. */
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

/**
 * Harrington's hub panel.
 *
 * The full workspace (chat, project files, live preview, GitHub delivery,
 * project secrets) lives at `/dashboard/tools/harrington`. This panel states
 * the Pro gate honestly and gives one clear way in: locked accounts are told
 * where Pro is unlocked, and Pro accounts launch the workspace. Nothing here
 * runs a Harrington action while Pro is locked — and the backend actions
 * refuse non-Pro callers again, so the gate is not UI-only.
 */
function HarringtonPanel() {
  const { user, isLoading } = useAuth();
  const isPro = entitlementOf(user).isPro;

  return (
    <section className="glass space-y-4 rounded-2xl p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-primary/40 bg-primary/10 text-primary">
          <Layers className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold">
            Harrington AI
            <span className="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-primary">
              Pro
            </span>
          </h2>
          <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
            The multimodal builder: describe what you want and Harrington writes
            a complete local codebase, opens a live preview, keeps every file in
            this browser and can push the result to GitHub.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
        {HARRINGTON_CAPABILITIES.map((capability) => {
          const Icon = capability.icon;
          return (
            <span
              key={capability.label}
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-border bg-card/50 px-2 py-1.5 font-mono text-[10px] text-muted-foreground"
            >
              <Icon className="size-3 shrink-0" aria-hidden />
              {capability.label}
            </span>
          );
        })}
      </div>

      {isPro && <HarringtonConfigCode />}

      {isLoading ? (
        <p className="font-mono text-[11px] text-muted-foreground">
          Checking your Pro entitlement…
        </p>
      ) : isPro ? (
        <div className="space-y-2">
          <p className="rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 font-mono text-[11px] text-primary">
            Pro unlocked — Harrington AI is fully available on this account.
          </p>
          <Link
            to="/dashboard/tools/harrington"
            className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2.5 text-sm font-bold text-primary-foreground transition-opacity hover:opacity-90"
          >
            <Layers className="size-4" aria-hidden /> Open Harrington AI
          </Link>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="flex items-start gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs leading-5 text-muted-foreground">
            <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>
              Harrington AI is locked until Pro is unlocked on this account. It
              will not run any request while locked — not in this hub and not on
              the backend.
            </span>
          </p>
          <Link
            to="/dashboard/settings"
            className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-primary/60 bg-primary/10 px-3 py-2.5 text-sm font-bold text-primary transition-colors hover:bg-primary/20"
          >
            <Crown className="size-4" aria-hidden /> Unlock Pro in Settings
          </Link>
          <p className="font-mono text-[10px] text-muted-foreground">
            Settings → Lifetime Premium → redeem a referral link or a 4-digit Pro
            PIN.
          </p>
        </div>
      )}
    </section>
  );
}


/**
 * "Get Config Code" — Pro and Ultra only.
 *
 * Z Code already attaches Harrington automatically for a Pro/Ultra session;
 * this descriptor can be pasted into the terminal's prompt box to carry the
 * same assistant context across surfaces. It contains no key and no secret —
 * only the surface, tier and attachment the terminal resolves server-side.
 */
function HarringtonConfigCode() {
  const { user } = useAuth();
  const planStatus = useQuery(api.monetization.planStatus);
  const [copied, setCopied] = useState(false);

  const code = JSON.stringify(
    {
      app: "the-archive",
      surface: "harrington",
      tier: planStatus?.plan ?? "pro",
      attach: "zcode-terminal",
      account: user?.tag ?? null,
    },
    null,
    2,
  );

  return (
    <div className="rounded-lg border border-primary/30 bg-primary/5 p-2.5">
      <p className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-primary">
        <Terminal className="size-3" /> Harrington config code
      </p>
      <pre className="mt-1.5 overflow-x-auto rounded-md border border-border bg-background/70 p-2 font-mono text-[10px] leading-4 text-muted-foreground">
        {code}
      </pre>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(code);
              setCopied(true);
              toast.success("Config code copied — paste it into Z Code");
              window.setTimeout(() => setCopied(false), 2000);
            } catch {
              toast.error("Clipboard unavailable — select the code and copy it.");
            }
          }}
          className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-primary/50 bg-primary/10 px-2 py-1 font-mono text-[10px] font-semibold text-primary"
        >
          <Copy className="size-3" />
          {copied ? "Copied" : "Get config code"}
        </button>
        <Link
          to="/dashboard/tools/zcode"
          className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 font-mono text-[10px] text-muted-foreground hover:text-primary"
        >
          Open Z Code <ArrowUpRight className="size-3" />
        </Link>
      </div>
    </div>
  );
}
