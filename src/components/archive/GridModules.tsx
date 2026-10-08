import { AudioSettings } from "@/components/archive/AudioSettings";
import { GridHub } from "@/components/archive/GridHub";
import { LighthouseBeacon } from "@/components/archive/LighthouseBeacon";
import { NotificationEngine } from "@/components/archive/NotificationEngine";
import { ProVideoEditor } from "@/components/archive/ProVideoEditor";
import {
  DailyPinRedeem,
  ProPanel,
} from "@/components/archive/SettingsHub";
import { Button } from "@/components/ui/button";
import { api } from "@/convex/_generated/api";
import { useQuery } from "convex/react";
import {
  Activity,
  BarChart3,
  Cog,
  KeyRound,
  Link2,
  Loader2,
  Radio,
  ShieldCheck,
} from "lucide-react";
import { Link, useNavigate, useParams } from "react-router";

/**
 * The Grid's module console.
 *
 * Every Grid tile resolves to a real, mounted component instead of a dead URL:
 * `/dashboard/modules/:module`. The router keeps a single entry point, so a
 * new tile can never fall through to the 404 sector page.
 */
const MODULE_TITLES: Record<string, { title: string; blurb: string }> = {
  vfx: {
    title: "VFX Studio",
    blurb: "Cut, sequence and render clips without leaving the console.",
  },
  audio: {
    title: "Audio Command",
    blurb: "Background ambience, interface FX and per-surface mixing.",
  },
  logs: {
    title: "System Logs",
    blurb: "Notification delivery and broadcast beacon status.",
  },
  pin: {
    title: "Security PIN Hub",
    blurb: "Daily rotating PIN and your lifetime Premium access PIN.",
  },
  analytics: {
    title: "Analytics & Performance",
    blurb: "Live counts straight from the Archive backend.",
  },
  api: {
    title: "API Integrations",
    blurb: "System-wide provider keys powering the AI modules.",
  },
};

export function GridModulePage() {
  const { module } = useParams<{ module: string }>();
  const navigate = useNavigate();
  const key = (module ?? "").toLowerCase();
  const meta = MODULE_TITLES[key];

  // Any unknown module renders the Grid instead of a dead end, so a stale
  // bookmark or mistyped console path can never strand the user.
  if (!meta) {
    return (
      <div className="mx-auto w-full max-w-5xl px-3 pb-10 pt-4">
        <div className="mb-4 rounded-2xl border border-border bg-card/50 p-4 text-center">
          <h1 className="text-base font-bold">
            “{module}” isn't a console module
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            Pick a module below — every tile opens a real, mounted view.
          </p>
          <Button
            className="mt-3 font-semibold"
            onClick={() => navigate("/dashboard")}
          >
            Back to The Grid
          </Button>
        </div>
        <GridHub />
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5 px-3 pb-10 pt-4">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">{meta.title}</h1>
        <p className="font-mono text-xs text-muted-foreground">{meta.blurb}</p>
      </header>

      {key === "vfx" && <ProVideoEditor />}
      {key === "audio" && (
        <>
          <MaxRadio />
          <AudioSettings />
        </>
      )}
      {key === "logs" && (
        <>
          <NotificationEngine />
          <LighthouseBeacon />
        </>
      )}
      {key === "pin" && <PinHub />}
      {key === "analytics" && <AnalyticsPanel />}
      {key === "api" && <ApiIntegrationPanel />}
    </div>
  );
}

/** Audio Command: the shared-broadcast panel from the sound system. */
function MaxRadio() {
  return (
    <section className="glass rounded-2xl p-4">
      <div className="mb-1 flex items-center gap-2">
        <Radio className="size-4 text-primary" />
        <h2 className="text-base font-semibold">Broadcast routing</h2>
      </div>
      <p className="text-xs text-muted-foreground">
        Ambience and interface FX are mixed per surface (desktop grid, rails,
        mobile). Toggle them below — changes apply immediately and survive a
        refresh.
      </p>
    </section>
  );
}

/** Security PIN Hub: the real PIN controls from the settings surface. */
function PinHub() {
  const me = useQuery(api.referrals.me);
  if (me === undefined) {
    return (
      <div className="flex h-40 items-center justify-center text-muted-foreground">
        <Loader2 className="size-5 animate-spin" />
      </div>
    );
  }
  return (
    <>
      <section className="glass rounded-2xl p-4">
        <div className="mb-1 flex items-center gap-2">
          <ShieldCheck className="size-4 text-primary" />
          <h2 className="text-base font-semibold">PIN overview</h2>
        </div>
        <p className="text-xs text-muted-foreground">
          Unlock codes for this account: the 4-digit login PIN you set on
          sign-in, the daily rotating Premium PIN, and your lifetime Premium
          PIN.
        </p>
      </section>
      <ProPanel unlocked={!!me.proUnlocked} />
      <DailyPinRedeem isPremium={!!me.isPremium} />
    </>
  );
}

/** Analytics & Performance: real numbers from Convex, no invented metrics. */
function AnalyticsPanel() {
  const feed = useQuery(api.posts.listFeed);
  const directory = useQuery(api.profile.listDirectory);
  const premium = useQuery(api.referrals.premiumMemberCount);
  const quarantined = useQuery(api.hellfire.listQuarantined);
  const community = useQuery(api.community.list);

  const loading =
    feed === undefined ||
    directory === undefined ||
    premium === undefined ||
    quarantined === undefined ||
    community === undefined;

  if (loading) {
    return (
      <div className="flex h-40 items-center justify-center text-muted-foreground">
        <Loader2 className="size-5 animate-spin" />
      </div>
    );
  }

  const stats = [
    { label: "Live drops", value: feed.length, icon: BarChart3 },
    { label: "Directory members", value: directory.length, icon: Activity },
    { label: "Community entries", value: community.length, icon: Link2 },
    { label: "Premium members", value: premium, icon: ShieldCheck },
    { label: "Quarantined accounts", value: quarantined.length, icon: Cog },
  ];

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {stats.map((s) => {
        const Icon = s.icon;
        return (
          <div
            key={s.label}
            className="glass flex items-center justify-between rounded-2xl p-4"
          >
            <span className="flex items-center gap-2 text-sm text-muted-foreground">
              <Icon className="size-4 text-primary" />
              {s.label}
            </span>
            <span className="font-mono text-xl font-bold">{s.value}</span>
          </div>
        );
      })}
    </div>
  );
}

/** API Integrations: real provider-key status + link to the manager. */
function ApiIntegrationPanel() {
  const key = useQuery(api.masterApiKey.getOpenRouterKey);
  const configured = typeof key === "string" && key.length > 0;

  return (
    <>
      <section className="glass flex flex-wrap items-center gap-4 rounded-2xl p-4">
        <span className="glow-cyan flex size-10 items-center justify-center rounded-xl bg-primary/10">
          <KeyRound className="size-5 text-primary" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">OpenRouter (Henderson AI)</p>
          <p className="font-mono text-[11px] text-muted-foreground">
            {key === undefined
              ? "checking…"
              : configured
                ? "system key configured"
                : "no system key — users must bring their own"}
          </p>
        </div>
        <span
          className={
            configured
              ? "rounded-full bg-primary/15 px-2.5 py-1 font-mono text-[10px] text-primary"
              : "rounded-full bg-muted px-2.5 py-1 font-mono text-[10px] text-muted-foreground"
          }
        >
          {configured ? "CONNECTED" : "NOT SET"}
        </span>
      </section>
      <section className="glass rounded-2xl p-4">
        <p className="text-xs text-muted-foreground">
          Provider keys are managed from Settings → Owner Controls. Only the
          Master Owner can read, set or remove the system-wide key.
        </p>
        <Button asChild variant="outline" className="mt-3 font-semibold">
          <Link to="/dashboard/settings">Open the key manager</Link>
        </Button>
      </section>
    </>
  );
}
