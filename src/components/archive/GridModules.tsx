import { GridHub } from "@/components/archive/GridHub";
import { LighthouseBeacon } from "@/components/archive/LighthouseBeacon";
import { NotificationEngine } from "@/components/archive/NotificationEngine";
import { ProPanel } from "@/components/archive/SettingsHub";
import { Button } from "@/components/ui/button";
import { api } from "@/convex/_generated/api";
import {
  guessProvider,
  looksLikeApiKey,
  sanitizeApiKey,
} from "@/lib/ai-key-detect";
import { useAction, useMutation, useQuery } from "convex/react";
import {
  Activity,
  BarChart3,
  Cog,
  KeyRound,
  Link2,
  Loader2,
  ShieldCheck,
} from "lucide-react";
import { useEffect, useState } from "react";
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
      <ProPanel unlocked={!!me.isProActive} />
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

/** Result shape of the server-side detection probe. */
interface DetectedProvider {
  verified: boolean;
  provider: string | null;
  label: string | null;
  baseUrl: string | null;
  tried: number;
}

/**
 * API Integrations — one key box, automatic provider detection.
 *
 * The provider dropdown is gone. A member pastes any supported key and the
 * server probes the providers whose prefixes match it, then returns the one
 * that accepted the key. The detected provider and base URL are shown, so the
 * right client is configured without a manual choice. Keys stay server-side and
 * only a masked hint is ever displayed.
 */
function ApiIntegrationPanel() {
  const report = useQuery(api.aiUserKeys.keyReport);
  const stored = useQuery(api.aiUserKeys.detectedKey);
  const detect = useAction(api.aiKeyDetect.detect);
  const saveKey = useMutation(api.aiUserKeys.saveDetectedKey);
  const removeKey = useMutation(api.aiUserKeys.removeDetectedKey);

  const [draft, setDraft] = useState("");
  const [detecting, setDetecting] = useState(false);
  const [result, setResult] = useState<DetectedProvider | null>(null);
  const [detectError, setDetectError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Detect as soon as the pasted value looks like a key. Debounced so a paste
  // produces one probe, not one per keystroke.
  useEffect(() => {
    const key = sanitizeApiKey(draft);
    setResult(null);
    setDetectError(null);
    if (!looksLikeApiKey(key)) {
      setDetecting(false);
      return;
    }
    let alive = true;
    setDetecting(true);
    const timer = setTimeout(() => {
      void detect({ key })
        .then((outcome) => {
          if (alive) setResult(outcome);
        })
        .catch((error: unknown) => {
          if (alive) {
            setDetectError(
              error instanceof Error ? error.message : "Detection failed.",
            );
          }
        })
        .finally(() => {
          if (alive) setDetecting(false);
        });
    }, 650);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [draft, detect]);

  const guess = guessProvider(draft);
  const canSave = Boolean(result?.verified && result.provider && !busy);

  const save = async () => {
    if (!result?.verified || !result.provider) return;
    setBusy(true);
    try {
      const saved = await saveKey({
        key: draft,
        provider: result.provider,
        label: result.label ?? result.provider,
        baseUrl: result.baseUrl ?? "",
      });
      toast.success(`${saved.label} key detected and saved`, {
        description: `${saved.hint} is now used for your requests only.`,
      });
      setDraft("");
      setResult(null);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not save that key.",
      );
    } finally {
      setBusy(false);
    }
  };

  const clear = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await removeKey({});
      toast.success("Detected key removed");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not remove that key.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <section className="glass rounded-2xl p-4" aria-label="Add an AI API key">
        <div className="flex flex-wrap items-center gap-3">
          <span className="glow-cyan flex size-10 items-center justify-center rounded-xl bg-primary/10">
            <KeyRound className="size-5 text-primary" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">Add an AI API key</p>
            <p className="font-mono text-[11px] text-muted-foreground">
              Paste any provider key — the provider is detected for you
            </p>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="Paste your key — e.g. sk-or-v1-…, AIza…, sk-apx…, gsk_…"
            aria-label="AI API key"
            className="min-w-0 flex-1 rounded-lg border border-border bg-input px-3 py-2 font-mono text-xs outline-none focus:border-primary/60"
          />
          <Button size="sm" disabled={!canSave} onClick={() => void save()}>
            {busy ? "Saving…" : "Use my key"}
          </Button>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
          {detecting ? (
            <span className="flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 text-muted-foreground">
              <Loader2 className="size-3 animate-spin" />
              detecting provider…
            </span>
          ) : result?.verified ? (
            <>
              <span className="rounded-full bg-primary/15 px-2.5 py-1 text-primary">
                detected: {result.label}
              </span>
              <span className="rounded-full bg-emerald-400/10 px-2.5 py-1 text-emerald-300">
                key verified
              </span>
              <span className="truncate text-muted-foreground">
                {result.baseUrl}
              </span>
            </>
          ) : result ? (
            <span className="rounded-full bg-destructive/10 px-2.5 py-1 text-destructive">
              no provider accepted this key ({result.tried} tried)
            </span>
          ) : detectError ? (
            <span className="rounded-full bg-destructive/10 px-2.5 py-1 text-destructive">
              {detectError}
            </span>
          ) : guess ? (
            <span className="rounded-full bg-muted px-2.5 py-1 text-muted-foreground">
              looks like {guess.label} — paste the full key to verify
            </span>
          ) : (
            <span className="text-muted-foreground">
              APInex · Gemini · OpenRouter · NVIDIA · Anthropic · OpenAI · Groq ·
              xAI · Mistral · DeepSeek · Together · Fireworks · Cohere
            </span>
          )}
        </div>

        {stored && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-background p-3">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold">
                Saved: {stored.label}{" "}
                <span className="font-mono text-[10px] font-normal text-muted-foreground">
                  {stored.hint}
                </span>
              </p>
              <p className="truncate font-mono text-[10px] text-muted-foreground">
                {stored.baseUrl || "custom endpoint"}
              </p>
            </div>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => void clear()}
            >
              Remove key
            </Button>
          </div>
        )}

        <p className="mt-2 font-mono text-[10px] leading-4 text-muted-foreground/80">
          Detection runs on the server: the key prefix narrows the provider and a
          short probe confirms it. Keys are stored server-side and never shown
          again. Your key replaces the system key for your requests only.
        </p>
      </section>

      {report && (
        <section className="glass rounded-2xl p-4" aria-label="Assistant key status">
          <p className="text-xs font-semibold">Assistant status</p>
          <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
            {(["archive", "henderson", "cerebro", "harrington"] as const).map(
              (id) => {
                const state = report[id];
                const label =
                  id === "archive"
                    ? "Archive AI"
                    : id === "henderson"
                      ? "Henderson AI"
                      : id === "cerebro"
                        ? "Cerebro AI"
                        : "Harrington AI";
                const text =
                  state?.mode === "personal"
                    ? `your key ${state.hint ?? ""}`
                    : state?.mode === "system"
                      ? "system key"
                      : state?.mode === "fallback"
                        ? `via ${state.via ?? "fallback"}`
                        : "no key";
                return (
                  <li
                    key={id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-card/50 px-2.5 py-1.5"
                  >
                    <span className="text-[11px]">{label}</span>
                    <span className="truncate font-mono text-[10px] text-muted-foreground">
                      {text}
                    </span>
                  </li>
                );
              },
            )}
          </ul>
        </section>
      )}

      <section className="glass rounded-2xl p-4">
        <p className="text-xs text-muted-foreground">
          The default keys are the Dungeon Master&apos;s system-wide keys and are
          never exposed to a browser. A key you paste here replaces the matching
          system route for your account only, and removing it puts you straight
          back on the system key.
        </p>
        <Button asChild variant="outline" className="mt-3 font-semibold">
          <Link to="/dashboard/settings">Open the key manager</Link>
        </Button>
      </section>
    </>
  );
}
