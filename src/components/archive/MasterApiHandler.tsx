import { useAction, useMutation, useQuery } from "convex/react";
import {
  Activity,
  AlertTriangle,
  Ban,
  Check,
  Cpu,
  Eye,
  KeyRound,
  Layers,
  Pause,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Zap,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import {
  looksLikeApiKey,
  sanitizeApiKey,
} from "@/lib/ai-key-detect";
/**
 * The options this card lists.
 *
 * Harrington AI is switched off for everyone and must not appear in any card,
 * so it is left out here. Its stored configuration stays untouched on the
 * server, together with the rest of the module's code.
 */
const VISIBLE_HANDLER_OPTIONS = HANDLER_OPTIONS.filter(
  (option) => option !== "harrington",
);

import {
  HANDLER_OPTIONS,
  KEY_PROVIDER_OPTIONS,
  OPTION_META,
  PAUSE_PRESETS,
  STATUS_LABEL,
  detectProvider,
  formatResumeIn,
  isEntryAttemptable,
  maskKey,
  parseKeyList,
  resumeInMs,
  type HandlerEntryStatus,
  type HandlerKeyEntry,
  type HandlerKeyProvider,
  type HandlerOption,
  type HandlerOptionConfig,
} from "@/lib/api-handler-meta";
import { cn } from "@/lib/utils";

/**
 * The single, unified Master Owner API Handler.
 *
 * Replaces the four separate key panels (system OpenRouter, grammar fixer,
 * Harrington master, …) with five clearly-scoped options in one place:
 *
 *   Henderson AI · Harrington AI · Archive AI · 404 Game · System-Wide AI
 *
 * Each option accepts any number of keys and models — three, fifty, sixty-plus —
 * by pasting a column of them, and shows every key's rotation status so the
 * owner can see which credential is currently serving requests and which ones
 * the provider refused.
 *
 * No key is ever rendered in full: rows show a masked hint only, and the values
 * stay in Convex behind the Master gate.
 */

const STATUS_TONE: Record<HandlerEntryStatus, string> = {
  active: "text-emerald-400",
  paused: "text-sky-300",
  revoked: "text-zinc-400",
  rate_limited: "text-amber-400",
  invalid: "text-destructive",
  exhausted: "text-rose-300",
};

function StatusChip({ status }: { status: HandlerEntryStatus }) {
  return (
    <span
      className={cn(
        "rounded-full border border-current/30 bg-current/10 px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider",
        STATUS_TONE[status],
      )}
    >
      {STATUS_LABEL[status]}
    </span>
  );
}

function KeyRow({
  entry,
  active,
  busy,
  testing,
  onActivate,
  onPause,
  onResume,
  onRevoke,
  onTest,
  onRemove,
}: {
  entry: HandlerKeyEntry;
  active: boolean;
  busy: boolean;
  testing: boolean;
  onActivate: () => void;
  onPause: (minutes?: number) => void;
  onResume: () => void;
  onRevoke: (minutes?: number) => void;
  onTest: () => void;
  onRemove: () => void;
}) {
  const [revealClicks, setRevealClicks] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [cooldown, setCooldown] = useState("0");
  const [now, setNow] = useState(Date.now());
  const detect = detectProvider(entry.value);
  const providerLabel =
    entry.provider && entry.provider !== "auto"
      ? (KEY_PROVIDER_OPTIONS.find((option) => option.id === entry.provider)?.label ??
        detect.label)
      : detect.label;
  const parked = !isEntryAttemptable(entry, now);
  const resumeIn = resumeInMs(entry, now);
  const revealNeeded = 4 - revealClicks;
  const pauseMinutes = cooldown === "0" ? undefined : Number(cooldown);

  // Live countdown for a timed pause: shows exactly when the key comes back.
  useEffect(() => {
    if (resumeIn === null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [resumeIn]);
  return (
    <li className="flex flex-wrap items-center gap-2 rounded-lg border border-border/70 bg-card/50 px-2.5 py-2">
      <button
        type="button"
        onClick={onActivate}
        disabled={busy || active || parked}
        aria-label={active ? "Key is primary" : "Make this key primary"}
        title="Set primary (rotation start)"
        className={cn(
          "flex size-6 shrink-0 items-center justify-center rounded-full border transition-colors",
          active
            ? "border-emerald-400/60 bg-emerald-400/15 text-emerald-300"
            : "cursor-pointer border-border text-muted-foreground hover:border-primary/60 hover:text-primary",
        )}
      >
        <Check className="size-3" />
      </button>

      <button
        type="button"
        onClick={() => {
          if (revealed) {
            setRevealed(false);
            setRevealClicks(0);
            return;
          }
          const next = revealClicks + 1;
          if (next >= 4) {
            setRevealed(true);
            setRevealClicks(0);
          } else {
            setRevealClicks(next);
          }
        }}
        title={
          revealed
            ? "Click to re-hide and re-lock this key"
            : `Click ${revealNeeded} more time${revealNeeded === 1 ? "" : "s"} to reveal`
        }
        aria-label={revealed ? "Hide API key" : `Reveal API key (${revealNeeded} clicks left)`}
        className="min-w-0 flex-1 rounded-lg border border-border/60 bg-background/70 px-2 py-1 text-left transition-colors hover:border-primary/40"
      >
        <span className="block truncate font-mono text-[11px] text-foreground">
          {revealed ? entry.value : maskKey(entry.value)}
        </span>
        <span className="flex flex-wrap items-center gap-1 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
          <span className="rounded-full bg-primary/10 px-1.5 text-primary">
            {providerLabel}
          </span>
          {revealed ? (
            <span className="text-amber-300">click to hide</span>
          ) : (
            <span>{revealNeeded} click{revealNeeded === 1 ? "" : "s"} to reveal</span>
          )}
          <span>· {entry.uses} ok · {entry.failures} failed</span>
          {entry.label ? <span>· {entry.label}</span> : null}
          {resumeIn !== null && resumeIn > 0 ? (
            <span className="text-emerald-300">· resumes in {formatResumeIn(resumeIn)}</span>
          ) : null}
          {entry.pausedUntil && resumeIn === 0 ? (
            <span className="text-emerald-300">· cooldown elapsed — active again</span>
          ) : null}
        </span>
      </button>

      <StatusChip status={entry.status} />

      {/* Auto-resume cooldown applied to the next pause/revoke. */}
      <select
        value={cooldown}
        onChange={(event) => setCooldown(event.target.value)}
        aria-label="Auto-resume cooldown"
        title="How long this pause lasts before the key resumes on its own"
        className="cursor-pointer rounded-md border border-border bg-background px-1 py-1 font-mono text-[9px] text-muted-foreground outline-none focus:border-primary"
      >
        {PAUSE_PRESETS.map((preset) => (
          <option key={preset.label} value={preset.minutes ?? 0}>
            {preset.minutes === null ? "pause: manual" : `resume in ${preset.label}`}
          </option>
        ))}
      </select>

      <button
        type="button"
        onClick={onTest}
        disabled={busy}
        title="Test this key with its own provider (Google, OpenRouter, Anthropic…)"
        aria-label="Test key health"
        className="cursor-pointer rounded-md border border-border p-1.5 text-muted-foreground transition-colors hover:border-sky-400/60 hover:text-sky-300 disabled:opacity-40"
      >
        {testing ? (
          <RefreshCw className="size-3 animate-spin" />
        ) : (
          <Activity className="size-3" />
        )}
      </button>

      {entry.status === "paused" || entry.status === "revoked" ? (
        <button
          type="button"
          onClick={onResume}
          disabled={busy}
          title="Resume this key"
          aria-label="Resume key"
          className="cursor-pointer rounded-md border border-border p-1.5 text-muted-foreground transition-colors hover:border-emerald-400/60 hover:text-emerald-300 disabled:opacity-40"
        >
          <Play className="size-3" />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => onPause(pauseMinutes)}
          disabled={busy}
          title="Pause this key (non-destructive; skipped until resumed or its cooldown ends)"
          aria-label="Pause key"
          className="cursor-pointer rounded-md border border-border p-1.5 text-muted-foreground transition-colors hover:border-amber-400/60 hover:text-amber-300 disabled:opacity-40"
        >
          <Pause className="size-3" />
        </button>
      )}

      {entry.status !== "revoked" && (
        <button
          type="button"
          onClick={() => onRevoke(pauseMinutes)}
          disabled={busy}
          title="Revoke (non-destructive; kept in the vault and resumes after the cooldown, or on Resume)"
          aria-label="Revoke key"
          className="cursor-pointer rounded-md border border-border p-1.5 text-muted-foreground transition-colors hover:border-destructive/60 hover:text-destructive disabled:opacity-40"
        >
          <Ban className="size-3" />
        </button>
      )}
      <button
        type="button"
        onClick={onRemove}
        disabled={busy}
        aria-label="Delete key permanently"
        title="Delete permanently — removes this key from the vault"
        className="cursor-pointer rounded-md border border-border p-1.5 text-muted-foreground transition-colors hover:border-destructive/60 hover:text-destructive disabled:opacity-40"
      >
        <Trash2 className="size-3" />
      </button>
    </li>
  );
}

function OptionPanel({
  option,
  config,
  deploymentKey,
}: {
  option: HandlerOption;
  config: HandlerOptionConfig;
  deploymentKey: boolean;
}) {
  const meta = OPTION_META[option];
  const addKeys = useMutation(api.aiApiHandler.addKeys);
  const removeKey = useMutation(api.aiApiHandler.removeKey);
  const clearKeys = useMutation(api.aiApiHandler.clearKeys);
  const addModels = useMutation(api.aiApiHandler.addModels);
  const removeModel = useMutation(api.aiApiHandler.removeModel);
  const resetModels = useMutation(api.aiApiHandler.resetModels);
  const setActive = useMutation(api.aiApiHandler.setActive);
  const setEntryStatus = useMutation(api.aiApiHandler.setEntryStatus);
  const pauseKey = useMutation(api.aiApiHandler.pauseKey);
  const resumeKey = useMutation(api.aiApiHandler.resumeKey);
  const revokeKey = useMutation(api.aiApiHandler.revokeKey);
  const testHealth = useAction(api.aiPoolHealth.testHealth);
  const probeProviders = useAction(api.keyProbe.probeProviders);

  const [keyDraft, setKeyDraft] = useState("");
  const [keyLabel, setKeyLabel] = useState("");
  const [keyProvider, setKeyProvider] = useState<HandlerKeyProvider>("auto");
  const [modelDraft, setModelDraft] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [probing, setProbing] = useState(false);
  const [probe, setProbe] = useState<
    { label: string; ok: boolean; detail: string } | null
  >(null);

  const run = async (label: string, task: () => Promise<unknown>, success: string) => {
    if (busy) return;
    setBusy(label);
    try {
      await task();
      toast.success(success);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That update failed.");
    } finally {
      setBusy(null);
    }
  };

  const activeKey =
    config.keys.find((entry) => entry.id === config.activeKeyId) ?? config.keys[0];

  return (
    <div className="mt-4 space-y-4">
      <header className="rounded-xl border border-primary/25 bg-primary/5 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold">{meta.label}</h3>
          <span className="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-primary">
            {meta.badge}
          </span>
          <span className="ml-auto font-mono text-[10px] text-muted-foreground">
            {config.keys.length} key{config.keys.length === 1 ? "" : "s"} ·{" "}
            {config.models.length} model{config.models.length === 1 ? "" : "s"}
          </span>
        </div>
        <p className="mt-1.5 text-[11px] leading-5 text-muted-foreground">
          {meta.routing}
        </p>
        <p className="mt-1 text-[10px] leading-4 text-muted-foreground/80">
          {meta.detail}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2 font-mono text-[9px] uppercase tracking-wider">
          <span
            className={cn(
              "rounded-full px-2 py-0.5",
              config.keys.length > 0
                ? "bg-emerald-400/10 text-emerald-300"
                : "bg-muted text-muted-foreground",
            )}
          >
            {config.keys.length > 0 ? "handler keys set" : "no handler keys"}
          </span>
          <span
            className={cn(
              "rounded-full px-2 py-0.5",
              deploymentKey
                ? "bg-sky-400/10 text-sky-300"
                : "bg-muted text-muted-foreground",
            )}
          >
            {deploymentKey ? "deployment key bound" : "no deployment key"}
          </span>
          {activeKey && (
            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-primary">
              routing through {maskKey(activeKey.value)}
            </span>
          )}
        </div>
      </header>

      {/* ── Keys ─────────────────────────────────────────────────────────── */}
      <div>
        <p className="flex items-center gap-1.5 text-xs font-semibold">
          <KeyRound className="size-3.5 text-primary" />
          API keys
          <span className="font-mono text-[10px] font-normal text-muted-foreground">
            any number — 3, 50, 60+
          </span>
        </p>
        <div className="mt-2 rounded-xl border border-border bg-background p-3">
          <label className="block font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
            Value · API key
          </label>
          <textarea
            value={keyDraft}
            onChange={(event) => setKeyDraft(event.target.value)}
            placeholder={`${meta.keyHint}\n\nPaste a column: one key per line, or comma-separated.`}
            rows={3}
            aria-label={`${meta.label} API keys`}
            spellCheck={false}
            className="mt-1 w-full resize-y rounded-lg border border-border bg-background px-3 py-2 font-mono text-[11px] outline-none focus:border-primary"
          />
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <div>
              <label
                htmlFor={`key-name-${option}`}
                className="block font-mono text-[9px] uppercase tracking-wider text-muted-foreground"
              >
                Name · custom label
              </label>
              <input
                id={`key-name-${option}`}
                value={keyLabel}
                onChange={(event) => setKeyLabel(event.target.value)}
                placeholder="e.g. Gemini Primary, DeepSeek Coder"
                aria-label={`${meta.label} key name`}
                maxLength={60}
                className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-[11px] outline-none focus:border-primary"
              />
            </div>
            <div>
              <label
                htmlFor={`key-provider-${option}`}
                className="block font-mono text-[9px] uppercase tracking-wider text-muted-foreground"
              >
                Provider
              </label>
              <select
                id={`key-provider-${option}`}
                value={keyProvider}
                onChange={(event) =>
                  setKeyProvider(event.target.value as HandlerKeyProvider)
                }
                aria-label={`${meta.label} provider`}
                className="mt-1 w-full cursor-pointer rounded-lg border border-border bg-background px-3 py-2 text-[11px] outline-none focus:border-primary"
              >
                {KEY_PROVIDER_OPTIONS.map((provider) => (
                  <option key={provider.id} value={provider.id}>
                    {provider.label}
                  </option>
                ))}
              </select>
              <span className="mt-1 block font-mono text-[9px] text-muted-foreground">
                {KEY_PROVIDER_OPTIONS.find((entry) => entry.id === keyProvider)?.hint}
              </span>
            </div>
          </div>
          {keyDraft.trim() && (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-background/60 px-2 py-1.5 font-mono text-[10px]">
              <span className="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-primary">
                auto-detected · {detectProvider(parseKeyList(keyDraft)[0] ?? keyDraft).label}
              </span>
              <button
                type="button"
                disabled={probing || busy !== null}
                onClick={() => {
                  const candidate = parseKeyList(keyDraft)[0] ?? keyDraft.trim();
                  if (!candidate) return;
                  setProbing(true);
                  setProbe(null);
                  void probeProviders({ key: candidate })
                    .then((result) => {
                      setProbe({
                        label: result.label,
                        ok: Boolean(result.detected),
                        detail: result.results
                          .map((row) => `${row.label}: ${row.ok ? "ok" : row.note}`)
                          .join(" · "),
                      });
                    })
                    .catch((error) => {
                      setProbe({
                        label: "Unverified",
                        ok: false,
                        detail:
                          error instanceof Error ? error.message : "Probe failed.",
                      });
                    })
                    .finally(() => setProbing(false));
                }}
                className="cursor-pointer rounded-full border border-border px-2 py-0.5 text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary disabled:opacity-40"
              >
                {probing ? "testing…" : "test provider"}
              </button>
              {probe && (
                <span className={probe.ok ? "text-emerald-300" : "text-amber-300"}>
                  {probe.ok ? `verified ${probe.label}` : `no provider accepted it`} · {probe.detail}
                </span>
              )}
            </div>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!keyDraft.trim() || busy !== null}
              onClick={() =>
                void run(
                  "keys",
                  async () => {
                    const result = await addKeys({
                      option,
                      keys: [keyDraft],
                      ...(keyLabel.trim() ? { label: keyLabel.trim() } : {}),
                      ...(keyProvider !== "auto" ? { provider: keyProvider } : {}),
                    });
                    setKeyDraft("");
                    setKeyLabel("");
                    setKeyProvider("auto");
                    return result;
                  },
                  "Keys added to " + meta.label + ".",
                )
              }
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/60 bg-primary/10 px-3 py-1.5 font-mono text-[11px] text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
            >
              <Plus className="size-3" />
              {busy === "keys" ? "Adding…" : "Add keys"}
            </button>
            {config.keys.length > 0 && (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => {
                  if (!window.confirm(`Remove all ${config.keys.length} keys from ${meta.label}?`)) return;
                  void run("clear-keys", () => clearKeys({ option }), "Keys cleared.");
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-destructive/40 px-3 py-1.5 font-mono text-[11px] text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-40"
              >
                <Trash2 className="size-3" />
                Clear keys
              </button>
            )}
            <span className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
              stored server-side · never sent to a browser
            </span>
          </div>
        </div>

        {config.keys.length === 0 ? (
          <p className="mt-2 rounded-lg border border-dashed border-border px-3 py-2 text-[10px] text-muted-foreground">
            No key assigned yet. Paste one above — for the 404 Game this is the
            key the Hard opponent uses for model-driven play.
          </p>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {config.keys.map((entry) => (
              <KeyRow
                key={entry.id}
                entry={entry}
                active={activeKey?.id === entry.id}
                busy={busy !== null}
                onActivate={() =>
                  void run(
                    `activate-${entry.id}`,
                    () => setActive({ option, keyId: entry.id }),
                    "Rotation cursor moved to that key.",
                  )
                }
                testing={testing === entry.id}
                onPause={(minutes) =>
                  void run(
                    `pause-${entry.id}`,
                    () =>
                      pauseKey({
                        option,
                        id: entry.id,
                        ...(minutes ? { minutes } : {}),
                      }),
                    minutes
                      ? `Key paused — resumes automatically in ${minutes}m.`
                      : "Key paused — every AI engine now skips it until you resume it.",
                  )
                }
                onResume={() =>
                  void run(
                    `resume-${entry.id}`,
                    () =>
                      resumeKey({ option, id: entry.id }).then(() =>
                        setEntryStatus({ option, id: entry.id, status: "active" }),
                      ),
                    "Key resumed and attemptable again.",
                  )
                }
                onRevoke={(minutes) => {
                  void run(
                    `revoke-${entry.id}`,
                    () =>
                      revokeKey({
                        option,
                        id: entry.id,
                        ...(minutes ? { minutes } : {}),
                      }),
                    minutes
                      ? `Key revoked — stays in the vault and resumes in ${minutes}m.`
                      : "Key revoked — kept in the vault, not deleted.",
                  );
                }}
                onTest={async () => {
                  if (busy || testing) return;
                  setTesting(entry.id);
                  try {
                    const result = await testHealth({ option, id: entry.id });
                    if (result.ok) toast.success(result.message);
                    else toast.error(result.message);
                  } catch (error) {
                    toast.error(
                      error instanceof Error ? error.message : "The test failed.",
                    );
                  } finally {
                    setTesting(null);
                  }
                }}
                onRemove={() => {
                  if (
                    !window.confirm(
                      "Delete this key permanently? This removes it from the vault and cannot be undone. Use Pause or Revoke to disable it without losing it.",
                    )
                  ) {
                    return;
                  }
                  void run(
                    `remove-${entry.id}`,
                    () => removeKey({ option, id: entry.id }),
                    "Key deleted permanently.",
                  );
                }}
              />
            ))}
          </ul>
        )}
      </div>

      {/* ── Models ───────────────────────────────────────────────────────── */}
      <div className="border-t border-border pt-4">
        <p className="flex items-center gap-1.5 text-xs font-semibold">
          <Cpu className="size-3.5 text-primary" />
          Models
          <span className="font-mono text-[10px] font-normal text-muted-foreground">
            {meta.execution === "concurrent"
              ? "all assigned models run together"
              : "tried in order"}
          </span>
        </p>
        <div className="mt-2 rounded-xl border border-border bg-background p-3">
          <textarea
            value={modelDraft}
            onChange={(event) => setModelDraft(event.target.value)}
            placeholder={`openai/gpt-4o-mini\ngemini-3.8-flash\n\nOne model id per line, or comma-separated.`}
            rows={2}
            aria-label={`${meta.label} models`}
            spellCheck={false}
            className="w-full resize-y rounded-lg border border-border bg-background px-3 py-2 font-mono text-[11px] outline-none focus:border-primary"
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!modelDraft.trim() || busy !== null}
              onClick={() =>
                void run(
                  "models",
                  async () => {
                    const result = await addModels({ option, models: [modelDraft] });
                    setModelDraft("");
                    return result;
                  },
                  "Models added.",
                )
              }
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/60 bg-primary/10 px-3 py-1.5 font-mono text-[11px] text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
            >
              <Plus className="size-3" />
              {busy === "models" ? "Adding…" : "Add models"}
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() =>
                void run(
                  "reset-models",
                  () => resetModels({ option }),
                  "Models reset to the shipped defaults.",
                )
              }
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 font-mono text-[11px] text-muted-foreground transition-colors hover:text-primary disabled:opacity-40"
            >
              <RefreshCw className="size-3" />
              Reset defaults
            </button>
          </div>
        </div>

        <ul className="mt-2 space-y-1.5">
          {config.models.map((entry) => (
            <li
              key={entry.id}
              className="flex flex-wrap items-center gap-2 rounded-lg border border-border/70 bg-card/50 px-2.5 py-1.5"
            >
              <Layers className="size-3 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate font-mono text-[11px]">
                {entry.value}
              </span>
              <span className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                {entry.uses} ok · {entry.failures} failed
              </span>
              <StatusChip status={entry.status} />
              <button
                type="button"
                onClick={() =>
                  void run(
                    `rm-model-${entry.id}`,
                    () => removeModel({ option, id: entry.id }),
                    "Model removed.",
                  )
                }
                disabled={busy !== null}
                aria-label="Remove model"
                className="cursor-pointer rounded-md border border-border p-1 text-muted-foreground transition-colors hover:border-destructive/60 hover:text-destructive disabled:opacity-40"
              >
                <Trash2 className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/**
 * "Why did this fail" — the newest AI failures across both transports.
 *
 * Each row is the exact diagnostic the caller saw (`Provider (HTTP nnn):
 * reason`), plus the key label and the surface that produced it. It turns
 * "the assistant is broken" into a named key and a status code the owner can
 * act on without guessing, and Clear empties the table.
 */
function AiFailureLog() {
  const entries = useQuery(api.aiDiagnostics.recent);
  const clearLog = useMutation(api.aiDiagnostics.clear);
  const [clearing, setClearing] = useState(false);

  // Null means "not the owner" — the whole panel is already hidden in that case.
  if (entries === undefined || entries === null) return null;

  return (
    <div className="mt-4 rounded-xl border border-border bg-card/40 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold">
          <AlertTriangle className="size-4 text-amber-400" />
          Why did this fail
        </h3>
        <span className="rounded-full bg-amber-400/10 px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-amber-300">
          last {entries.length}
        </span>
        <button
          type="button"
          disabled={clearing || entries.length === 0}
          onClick={() => {
            setClearing(true);
            void clearLog({})
              .then((result) => toast.success(`Cleared ${result.removed} log entr${result.removed === 1 ? "y" : "ies"}.`))
              .catch((error) =>
                toast.error(error instanceof Error ? error.message : "Could not clear the log."),
              )
              .finally(() => setClearing(false));
          }}
          className="ml-auto inline-flex cursor-pointer items-center gap-1 rounded-md border border-border px-2 py-1 font-mono text-[10px] text-muted-foreground transition-colors hover:border-destructive/50 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Trash2 className="size-3" /> Clear log
        </button>
      </div>

      {entries.length === 0 ? (
        <p className="mt-2 font-mono text-[10px] uppercase tracking-wider text-muted-foreground/70">
          No failures recorded. Keys and models are answering.
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-border/60">
          {entries.map((entry) => (
            <li key={entry.id} className="flex flex-wrap items-start gap-2 py-1.5">
              <span className="w-24 shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground">
                {new Date(entry.at).toLocaleString()}
              </span>
              <span className="shrink-0 rounded-full border border-border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                {entry.surface}
              </span>
              <span className="min-w-0 flex-1 font-mono text-[11px] leading-5 text-foreground">
                <span className="font-semibold">{entry.provider}</span>
                {entry.status > 0 && (
                  <span className="text-amber-300"> · HTTP {entry.status}</span>
                )}
                <span className="text-muted-foreground"> — {entry.reason}</span>
                {(entry.keyLabel || entry.option) && (
                  <span className="block text-[10px] text-muted-foreground/70">
                    {entry.keyLabel ? `key: ${entry.keyLabel}` : "key: unnamed"}
                    {entry.option ? ` · option: ${entry.option}` : ""}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-[10px] leading-4 text-muted-foreground">
        A dropped stream is retried once as a buffered completion before it is
        logged, so a row here means both transports failed for that turn.
      </p>
    </div>
  );
}

/**
 * One key box for the whole handler, with automatic provider detection.
 *
 * The owner no longer chooses a provider before pasting: the prefix narrows the
 * candidates, the server probes them, and the detected provider decides where
 * the key belongs. OpenRouter keys join System-Wide AI; Google keys join
 * Harrington AI. A provider this deployment does not route is reported as such
 * instead of being dropped into the wrong pool.
 */
function UniversalKeyCard() {
  const detect = useAction(api.aiKeyDetect.detect);
  const addKeys = useMutation(api.aiApiHandler.addKeys);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [result, setResult] = useState<{
    verified: boolean;
    provider: string | null;
    label: string | null;
    baseUrl: string | null;
    tried: number;
  } | null>(null);

  useEffect(() => {
    const key = sanitizeApiKey(draft);
    setResult(null);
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
        .catch(() => undefined)
        .finally(() => {
          if (alive) setDetecting(false);
        });
    }, 650);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [draft, detect]);

  const target =
    result?.provider === "openrouter" ? "system" : null;
  const targetLabel =
    target === "system" ? "System-Wide AI (OpenRouter)" : null;

  const add = async () => {
    if (!result?.verified || !target) return;
    setBusy(true);
    try {
      await addKeys({
        option: target,
        keys: [draft],
        ...(result.label ? { label: result.label } : {}),
      });
      toast.success(`${result.label} key added to ${targetLabel}.`);
      setDraft("");
      setResult(null);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not add that key.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 rounded-xl border border-border bg-background p-3">
      <p className="flex items-center gap-1.5 text-xs font-semibold">
        <KeyRound className="size-3.5 text-primary" />
        Add a key — provider detected automatically
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder="Paste any key: sk-or-v1-…, AIza…, sk-apx…, gsk_…, nvapi-…"
          aria-label="Universal AI API key"
          className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 font-mono text-[11px] outline-none focus:border-primary"
        />
        <button
          type="button"
          disabled={!result?.verified || !target || busy}
          onClick={() => void add()}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/60 bg-primary/10 px-3 py-1.5 font-mono text-[11px] text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
        >
          <Plus className="size-3" />
          {busy ? "Adding…" : target ? `Add to ${targetLabel}` : "Add key"}
        </button>
      </div>
      <p className="mt-2 font-mono text-[10px] text-muted-foreground">
        {detecting
          ? "Detecting the provider…"
          : result?.verified
            ? `Detected ${result.label} · ${result.baseUrl}`
            : result
              ? `No provider accepted this key (${result.tried} tried).`
              : "The provider is detected from the key — no dropdown needed."}
      </p>
    </div>
  );
}

/**
 * Vecna001 (parked) key control.
 *
 * The remodeled OpenUltron module is dormant and is not mounted. This card is
 * the one live affordance it needs: the Dungeon Master can clear the default
 * API key or restore it. The value is never returned in full.
 */
function Vecna001KeyCard() {
  const settings = useQuery(api.vecna001.getSettings);
  const clearKey = useMutation(api.vecna001.clearKey);
  const restoreKey = useMutation(api.vecna001.restoreKey);
  const [busy, setBusy] = useState(false);

  if (!settings) return null;

  const run = async (task: () => Promise<unknown>, message: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await task();
      toast.success(message);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "That update failed.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 rounded-xl border border-dashed border-border bg-background p-3">
      <p className="flex flex-wrap items-center gap-2 text-xs font-semibold">
        <KeyRound className="size-3.5 text-primary" />
        Vecna001 (parked)
        <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
          dormant
        </span>
        <span className="ml-auto font-mono text-[10px] font-normal text-muted-foreground">
          {settings.keySet ? settings.hint : "no key"}
        </span>
      </p>
      <p className="mt-1 font-mono text-[10px] leading-4 text-muted-foreground">
        {settings.provider} · {settings.baseUrl} · not mounted in any flow
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy || !settings.keySet}
          onClick={() => void run(() => clearKey({}), "Vecna001 key cleared.")}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-destructive/40 px-3 py-1.5 font-mono text-[11px] text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-40"
        >
          <Trash2 className="size-3" />
          Clear key
        </button>
        <button
          type="button"
          disabled={busy || settings.keySet}
          onClick={() =>
            void run(() => restoreKey({}), "Default Vecna001 key restored.")
          }
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 font-mono text-[11px] text-muted-foreground transition-colors hover:text-primary disabled:opacity-40"
        >
          <RefreshCw className="size-3" />
          Restore default
        </button>
      </div>
    </div>
  );
}

function VecnaBrainKeyCard() {
  const list = (api as any).vecnaBrainKeys?.list;
  const addKey = (api as any).vecnaBrainKeys?.addKey;
  const removeKey = (api as any).vecnaBrainKeys?.removeKey;
  const testKey = (api as any).vecnaBrainKeys?.testKey;

  const data = useQuery(list ?? (api as any).vecnaBrainKeys.list);
  const add = useMutation(addKey ?? (api as any).vecnaBrainKeys.addKey);
  const remove = useMutation(removeKey ?? (api as any).vecnaBrainKeys.removeKey);
  const test = useMutation(testKey ?? (api as any).vecnaBrainKeys.testKey);

  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);

  if (!data || !data.allowed) {
    return null;
  }

  const keys = data.keys ?? [];

  const onAdd = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await add({ key: draft });
      toast.success(
        `${result.label ?? result.provider} key added (${result.masked ?? ""}).`,
      );
      setDraft("");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not add that key.",
      );
    } finally {
      setBusy(false);
    }
  };

  const onTest = async (id: string) => {
    if (testingId) return;
    setTestingId(id);
    try {
      const result = await test({ id });
      if (result.ok) toast.success("Key is working.");
      else toast.error(result.reason ?? "Key failed.");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not test that key.",
      );
    } finally {
      setTestingId(null);
    }
  };

  const onDelete = async (id: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await remove({ id });
      toast.success("Key deleted.");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not delete that key.",
      );
    } finally {
      setBusy(false);
    }
  };

  const statusTone = (status: string) =>
    status === "working"
      ? "text-emerald-400"
      : status === "failed"
        ? "text-destructive"
        : "text-muted-foreground";

  return (
    <div className="mt-3 rounded-xl border border-[var(--neon-2)]/40 bg-background p-3">
      <p className="flex items-center gap-1.5 text-xs font-semibold">
        <KeyRound className="size-3.5 text-[var(--neon-2)]" />
        Vecna brain keys (used by the linked phone)
      </p>
      <p className="mt-1 font-mono text-[10px] text-muted-foreground">
        Paste a key; the server detects the provider, tests it, and stores it
        encrypted. Only a masked label leaves the server. The phone uses these
        first, then its own on-device keys.
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder="Paste an API key: sk-..., AIza..., gsk_..., ..."
          aria-label="Vecna brain API key"
          className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 font-mono text-[11px] outline-none focus:border-primary"
        />
        <button
          type="button"
          disabled={!draft.trim() || busy}
          onClick={() => void onAdd()}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--neon-2)]/60 bg-[var(--neon-2)]/10 px-3 py-1.5 font-mono text-[11px] text-[var(--neon-2)] transition-colors hover:bg-[var(--neon-2)]/20 disabled:opacity-40"
        >
          <Plus className="size-3" />
          {busy ? "Adding…" : "Add key"}
        </button>
      </div>

      {keys.length === 0 ? (
        <p className="mt-3 font-mono text-[10px] text-muted-foreground">
          No brain keys saved yet.
        </p>
      ) : (
        <ul className="mt-3 space-y-2">
          {keys.map((entry: any) => (
            <li
              key={entry.id}
              className="flex flex-wrap items-center gap-2 rounded-lg border border-border/70 bg-card/50 px-2.5 py-2"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate font-mono text-[11px] text-foreground">
                  {entry.maskedLabel}
                </span>
                <span className="flex flex-wrap items-center gap-1 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                  <span className="rounded-full bg-primary/10 px-1.5 text-primary">
                    {entry.provider}
                  </span>
                  <span className={statusTone(entry.status)}>{entry.status}</span>
                  {entry.lastUsedAt ? (
                    <span>· last used {new Date(entry.lastUsedAt).toLocaleString()}</span>
                  ) : null}
                </span>
                {entry.failureReason ? (
                  <span className="mt-0.5 block truncate text-[10px] text-destructive">
                    {entry.failureReason}
                  </span>
                ) : null}
              </span>
              <button
                type="button"
                disabled={testingId === entry.id}
                onClick={() => void onTest(entry.id)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border px-2 py-1 font-mono text-[10px] text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground disabled:opacity-40"
              >
                <RefreshCw className="size-3" />
                {testingId === entry.id ? "Testing…" : "Test"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void onDelete(entry.id)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-destructive/40 px-2 py-1 font-mono text-[10px] text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-40"
              >
                <Trash2 className="size-3" />
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function MasterApiHandler() {
  const data = useQuery(api.aiApiHandler.getHandler);
  const summary = useQuery(api.aiPool.poolSummary);
  const seed = useMutation(api.aiPool.seedPool);
  const seededOnce = useRef(false);
  const [selected, setSelected] = useState<HandlerOption>("system");

  // Opening this panel is the Master's intent to manage the pool, so the
  // shipped keys are merged in once. The mutation is idempotent and only adds
  // missing values — a paused, revoked or deleted key is never resurrected.
  useEffect(() => {
    if (!data || seededOnce.current) return;
    seededOnce.current = true;
    void seed({}).catch(() => undefined);
  }, [data, seed]);

  if (data === undefined) {
    return (
      <section className="glass rounded-2xl border-primary/30 p-4 sm:p-5" aria-busy>
        <div className="h-6 w-40 animate-pulse rounded bg-muted" />
        <div className="mt-3 h-24 animate-pulse rounded-xl bg-muted" />
      </section>
    );
  }

  if (data === null) {
    return (
      <section className="glass rounded-2xl border-rose-900/40 p-4 sm:p-5">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <AlertTriangle className="size-4 text-rose-400" />
          API Handler
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Only the Dungeon Master can open the API Handler. Sign in with the
          owner account to manage AI keys and models.
        </p>
      </section>
    );
  }

  const options = data.options;
  const config = options[selected];

  return (
    <section className="glass rounded-2xl border-primary/30 p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <ShieldCheck className="size-4 text-primary" />
        API Handler
        <span className="rounded-full bg-primary/15 px-2 py-0.5 font-mono text-[10px] uppercase text-primary">
          master only
        </span>
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        One place for every AI credential in The Archive. Six options —
        Henderson AI, Archive AI, 404 Game, Cerebro Helper, Vecna
        and System-Wide AI — each with unlimited keys and models, live rotation
        state and the routing behaviour printed beside it. The system-wide pool
        ships with 27 OpenRouter keys; pause, resume, revoke or delete any of them
        here and every AI module follows immediately. Keys stay in Convex; only
        the owner ever sees a masked hint.
      </p>

      {summary && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 font-mono text-[9px] uppercase tracking-wider">
          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-primary">
            {summary.total} pool keys
          </span>
          <span className="rounded-full bg-emerald-400/10 px-2 py-0.5 text-emerald-300">
            {summary.active} active
          </span>
          <span className="rounded-full bg-sky-400/10 px-2 py-0.5 text-sky-300">
            {summary.paused} paused
          </span>
          <span className="rounded-full bg-zinc-400/10 px-2 py-0.5 text-zinc-300">
            {summary.revoked} revoked
          </span>
          <span className="rounded-full bg-amber-400/10 px-2 py-0.5 text-amber-300">
            {summary.rate_limited} rate-limited
          </span>
          <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-destructive">
            {summary.invalid} invalid
          </span>
          <button
            type="button"
            onClick={() => {
              void seed({})
                .then((result) =>
                  toast.success(
                    result.added > 0
                      ? `${result.added} default key(s) added — ${result.total} total.`
                      : "All 27 default keys are already in the pool.",
                  ),
                )
                .catch((error) =>
                  toast.error(
                    error instanceof Error ? error.message : "Could not seed the pool.",
                  ),
                );
            }}
            className="cursor-pointer rounded-full border border-primary/40 px-2 py-0.5 text-primary transition-colors hover:bg-primary/10"
          >
            Load 27 defaults
          </button>
        </div>
      )}

      <UniversalKeyCard />
      <Vecna001KeyCard />
      <VecnaBrainKeyCard />

      <div
        role="tablist"
        aria-label="API Handler options"
        className="mt-3 flex flex-wrap gap-1.5"
      >
        {VISIBLE_HANDLER_OPTIONS.map((option) => {
          const meta = OPTION_META[option];
          const count = options[option].keys.length;
          const active = selected === option;
          return (
            <button
              key={option}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSelected(option)}
              className={cn(
                "cursor-pointer rounded-lg border px-2.5 py-1.5 text-left transition-colors",
                active
                  ? "border-primary/60 bg-primary/10 text-primary"
                  : "border-border text-muted-foreground hover:border-primary/40 hover:text-foreground",
              )}
            >
              <span className="block font-mono text-[11px] font-semibold">
                {meta.label}
              </span>
              <span className="block font-mono text-[9px] uppercase tracking-wider opacity-80">
                {count} key{count === 1 ? "" : "s"}
              </span>
            </button>
          );
        })}
      </div>

      {/* Convex queries are reactive: a save re-renders this panel with fresh
          keys, models and rotation state without a manual refresh. */}
      <OptionPanel
        option={selected}
        config={config}
        deploymentKey={Boolean(data.deployment[selected])}
      />

      <AiFailureLog />

      <p className="mt-4 flex items-start gap-1.5 border-t border-border pt-3 text-[10px] leading-4 text-muted-foreground">
        <Zap className="mt-0.5 size-3 shrink-0 text-primary" />
        Failed keys rotate automatically: a refused key is marked invalid, a 429 is
        marked rate-limited, a 402 out of credit — and the next assigned key takes
        over without a redeploy. Click the circle beside any key to make it the
        active one immediately.
      </p>
    </section>
  );
}
