import { AudioSettings } from "@/components/archive/AudioSettings";
import { GridHub } from "@/components/archive/GridHub";
import { LighthouseBeacon } from "@/components/archive/LighthouseBeacon";
import { NotificationEngine } from "@/components/archive/NotificationEngine";
import {
  DailyPinRedeem,
  ProPanel,
} from "@/components/archive/SettingsHub";
import { Button } from "@/components/ui/button";
import { api } from "@/convex/_generated/api";
import { useMutation, useQuery } from "convex/react";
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
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { toast } from "sonner";

/**
 * The Grid's module console.
 *
 * Every Grid tile resolves to a real, mounted component instead of a dead URL:
 * `/dashboard/modules/:module`. The router keeps a single entry point, so a
 * new tile can never fall through to the 404 sector page.
 */
const MODULE_TITLES: Record<string, { title: string; blurb: string }> = {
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

type AiProviderId =
  | "henderson"
  | "archive"
  | "cerebro"
  | "gemini"
  | "harrington";

/**
 * The three assistants and the credential each one needs.
 *
 * `label` names the provider the user must sign up with, because pasting an
 * OpenRouter key into the Cerebro field is the single most common mistake here —
 * the backend rejects that combination explicitly as well.
 */
const AI_KEY_ROWS: {
  id: AiProviderId;
  label: string;
  help: string;
  placeholder: string;
}[] = [
  {
    id: "henderson",
    label: "OpenRouter — Henderson AI",
    help: "General assistant",
    placeholder: "sk-or-v1-…",
  },
  {
    id: "archive",
    label: "OpenRouter — Archive AI",
    help: "The Archive expert",
    placeholder: "sk-or-v1-…",
  },
  {
    id: "cerebro",
    label: "OpenRouter — Cerebro AI",
    help: "Cerebro Studio copilot (OpenRouter only — Google keys are not used)",
    placeholder: "sk-or-v1-…",
  },
  {
    id: "gemini",
    label: "Google AI Studio — legacy Gemini key",
    help: "Kept for older saved keys; no Cerebro tool reads it any more",
    placeholder: "AIza…",
  },
  {
    id: "harrington",
    label: "Google AI Studio — Harrington AI",
    help: "Premium multimodal builder (Pro accounts)",
    placeholder: "AQ.… or AIza…",
  },
];

/**
 * API Integrations — system key status plus the per-user key replacement.
 *
 * Two distinct things are reported here, and they used to be conflated:
 *
 *   1. **Which key serves each assistant right now**, from `aiUserKeys.keyReport`
 *      — your own key, the Dungeon Master's system-wide key, a fallback
 *      transport, or nothing. Modes and masked hints only; no key value ever
 *      crosses the wire.
 *   2. **How to replace it.** The system-wide keys belong to the Dungeon Master
 *      and are the default for everybody. A member who pays for their own key can
 *      paste it here and it replaces the system key *for their requests only*;
 *      removing it drops them straight back onto the system key. Nothing about
 *      the owner's keys is ever exposed, and no member can edit another's.
 */
function ApiIntegrationPanel() {
  const report = useQuery(api.aiUserKeys.keyReport);
  const saveKey = useMutation(api.aiUserKeys.saveKey);
  const removeKey = useMutation(api.aiUserKeys.removeKey);
  const [editing, setEditing] = useState<AiProviderId | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState<AiProviderId | null>(null);

  const submit = async (provider: AiProviderId) => {
    const key = draft.trim();
    if (!key || busy) return;
    setBusy(provider);
    try {
      const saved = await saveKey({ provider, key });
      toast.success("Your key is now in use", {
        description: `${saved.hint} replaces the system key for your requests only.`,
      });
      setDraft("");
      setEditing(null);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not save that key.",
      );
    } finally {
      setBusy(null);
    }
  };

  const clear = async (provider: AiProviderId) => {
    if (busy) return;
    setBusy(provider);
    try {
      await removeKey({ provider });
      toast.success("Back on the system key");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not remove that key.",
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      {AI_KEY_ROWS.map((row) => {
        const state = report?.[row.id];
        const pending = state === undefined;
        const mode = state?.mode ?? "none";
        const personal = mode === "personal";

        const status = pending
          ? "checking…"
          : mode === "personal"
            ? `your key ${state?.hint ?? ""}`
            : mode === "system"
              ? "system key — Dungeon Master default"
              : mode === "fallback"
                ? `served by ${state?.via ?? "fallback"} (dedicated key unavailable)`
                : "no key — this assistant is offline";

        const badge = pending
          ? "…"
          : mode === "personal"
            ? "MINE"
            : mode === "system"
              ? "CONNECTED"
              : mode === "fallback"
                ? "FALLBACK"
                : "NOT SET";

        const healthy = mode === "personal" || mode === "system";

        return (
          <section
            key={row.id}
            className="glass rounded-2xl p-4"
            aria-label={row.label}
          >
            <div className="flex flex-wrap items-center gap-4">
              <span className="glow-cyan flex size-10 items-center justify-center rounded-xl bg-primary/10">
                <KeyRound className="size-5 text-primary" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">{row.label}</p>
                <p className="font-mono text-[11px] text-muted-foreground">
                  {status}
                </p>
              </div>
              <span
                className={
                  healthy || (!pending && mode === "fallback")
                    ? "rounded-full bg-primary/15 px-2.5 py-1 font-mono text-[10px] text-primary"
                    : "rounded-full bg-muted px-2.5 py-1 font-mono text-[10px] text-muted-foreground"
                }
              >
                {badge}
              </span>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              {editing === row.id ? (
                <>
                  <input
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void submit(row.id);
                      if (e.key === "Escape") {
                        setEditing(null);
                        setDraft("");
                      }
                    }}
                    autoFocus
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={row.placeholder}
                    aria-label={`${row.label} API key`}
                    className="min-w-0 flex-1 rounded-lg border border-border bg-input px-3 py-2 font-mono text-xs outline-none focus:border-primary/60"
                  />
                  <Button
                    size="sm"
                    disabled={!draft.trim() || busy === row.id}
                    onClick={() => void submit(row.id)}
                  >
                    {busy === row.id ? "Saving…" : "Use my key"}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setEditing(null);
                      setDraft("");
                    }}
                  >
                    Cancel
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setEditing(row.id);
                      setDraft("");
                    }}
                  >
                    <KeyRound className="size-3.5" />
                    {personal ? "Replace my key" : "Use my own key"}
                  </Button>
                  {personal && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy === row.id}
                      onClick={() => void clear(row.id)}
                    >
                      Remove — back to system key
                    </Button>
                  )}
                </>
              )}
            </div>

            <p className="mt-2 font-mono text-[10px] text-muted-foreground/80">
              {row.help} · keys are stored server-side and never shown again
            </p>
          </section>
        );
      })}

      <section className="glass rounded-2xl p-4">
        <p className="text-xs text-muted-foreground">
          The default keys are the Dungeon Master&apos;s system-wide keys and are
          never exposed to a browser. Paste your own paid key above to replace
          one for your account only — your usage is then billed to you, and
          removing it puts you straight back on the system key.
        </p>
        <Button asChild variant="outline" className="mt-3 font-semibold">
          <Link to="/dashboard/settings">Open the key manager</Link>
        </Button>
      </section>
    </>
  );
}
