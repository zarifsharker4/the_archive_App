import { useMutation, useQuery } from "convex/react";
import {
  AlertTriangle,
  Check,
  Cpu,
  KeyRound,
  Layers,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Zap,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import {
  HANDLER_OPTIONS,
  OPTION_META,
  STATUS_LABEL,
  maskKey,
  type HandlerEntryStatus,
  type HandlerKeyEntry,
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
  onActivate,
  onToggle,
  onRemove,
}: {
  entry: HandlerKeyEntry;
  active: boolean;
  busy: boolean;
  onActivate: () => void;
  onToggle: () => void;
  onRemove: () => void;
}) {
  return (
    <li className="flex flex-wrap items-center gap-2 rounded-lg border border-border/70 bg-card/50 px-2.5 py-2">
      <button
        type="button"
        onClick={onActivate}
        disabled={busy || active}
        aria-label={active ? "Key is active" : "Route through this key"}
        className={cn(
          "flex size-6 shrink-0 items-center justify-center rounded-full border transition-colors",
          active
            ? "border-emerald-400/60 bg-emerald-400/15 text-emerald-300"
            : "cursor-pointer border-border text-muted-foreground hover:border-primary/60 hover:text-primary",
        )}
      >
        <Check className="size-3" />
      </button>

      <span className="min-w-0 flex-1">
        <span className="block truncate font-mono text-[11px] text-foreground">
          {maskKey(entry.value)}
        </span>
        <span className="block font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
          {active ? "active · " : ""}
          {entry.uses} ok · {entry.failures} failed
          {entry.label ? ` · ${entry.label}` : ""}
          {entry.lastError ? ` · ${entry.lastError.slice(0, 44)}` : ""}
        </span>
      </span>

      <StatusChip status={entry.status} />

      {entry.status !== "active" && (
        <button
          type="button"
          onClick={onToggle}
          disabled={busy}
          title="Reactivate this key"
          className="cursor-pointer rounded-md border border-border p-1.5 text-muted-foreground transition-colors hover:border-emerald-400/60 hover:text-emerald-300 disabled:opacity-40"
        >
          <Zap className="size-3" />
        </button>
      )}
      <button
        type="button"
        onClick={onRemove}
        disabled={busy}
        aria-label="Remove key"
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

  const [keyDraft, setKeyDraft] = useState("");
  const [modelDraft, setModelDraft] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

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
          <textarea
            value={keyDraft}
            onChange={(event) => setKeyDraft(event.target.value)}
            placeholder={`${meta.keyHint}\n\nPaste a column: one key per line, or comma-separated.`}
            rows={3}
            aria-label={`${meta.label} API keys`}
            spellCheck={false}
            className="w-full resize-y rounded-lg border border-border bg-background px-3 py-2 font-mono text-[11px] outline-none focus:border-primary"
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!keyDraft.trim() || busy !== null}
              onClick={() =>
                void run(
                  "keys",
                  async () => {
                    const result = await addKeys({ option, keys: [keyDraft] });
                    setKeyDraft("");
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
                onToggle={() =>
                  void run(
                    `status-${entry.id}`,
                    () => setEntryStatus({ option, id: entry.id, status: "active" }),
                    "Key reactivated.",
                  )
                }
                onRemove={() =>
                  void run(
                    `remove-${entry.id}`,
                    () => removeKey({ option, id: entry.id }),
                    "Key removed.",
                  )
                }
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
            placeholder={`openai/gpt-4o-mini\ngoogle/gemini-2.0-flash-001\n\nOne model id per line, or comma-separated.`}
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

export function MasterApiHandler() {
  const data = useQuery(api.aiApiHandler.getHandler);
  const [selected, setSelected] = useState<HandlerOption>("game404");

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
        One place for every AI credential in The Archive. Five options — Henderson
        AI, Harrington AI, Archive AI, 404 Game and System-Wide AI — each with
        unlimited keys and models, live rotation state and the routing behaviour
        printed beside it. Keys stay in Convex; only the owner ever sees a masked
        hint.
      </p>

      <div
        role="tablist"
        aria-label="API Handler options"
        className="mt-3 flex flex-wrap gap-1.5"
      >
        {HANDLER_OPTIONS.map((option) => {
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
