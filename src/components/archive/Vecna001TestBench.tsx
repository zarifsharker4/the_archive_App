import { useAction, useMutation, useQuery } from "convex/react";
import {
  AlertTriangle,
  Ban,
  Check,
  CheckCircle2,
  FlaskConical,
  KeyRound,
  Lock,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Terminal,
  Trash2,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import { cn } from "@/lib/utils";
import {
  VECNA001_PERMISSION_HINTS,
  VECNA001_PERMISSION_LABELS,
  VECNA001_SCOPES,
  type Vecna001Scope,
} from "@/vecna001/config";
import { VECNA001_TOOLS, VECNA001_TOOL_GROUPS } from "@/vecna001/tools";
import type { Vecna001TestResult } from "@/vecna001/capabilities";

/**
 * Master Controls — Vecna001 test bench.
 *
 * The remodeled OpenUltron is isolated from every user flow. This panel is the
 * only way to run it: the Dungeon Master grants a scope, picks one of the tools
 * ported from the source repository, and runs it. Without the grant the server
 * refuses to run anything and the panel shows a permission-required state.
 *
 * One capability (`llm`) makes a real OpenRouter call through the managed key
 * pool with automatic fallback; the rest return labelled simulated output, so
 * the bench proves the contract and the gate without touching a device shell,
 * file system or inbox.
 */

const RUN_STATUS_TONE: Record<Vecna001TestResult["status"], string> = {
  ok: "border-emerald-400/50 bg-emerald-400/10 text-emerald-300",
  blocked: "border-amber-400/50 bg-amber-400/10 text-amber-300",
  error: "border-rose-400/50 bg-rose-400/10 text-rose-300",
};

function ScopeToggle({
  scope,
  granted,
  busy,
  onToggle,
}: {
  scope: Vecna001Scope;
  granted: boolean;
  busy: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={granted}
      aria-label={`${granted ? "Revoke" : "Grant"} ${VECNA001_PERMISSION_LABELS[scope]} permission`}
      disabled={busy}
      onClick={onToggle}
      className={cn(
        "flex w-full cursor-pointer items-start gap-2 rounded-xl border p-2.5 text-left transition-colors disabled:opacity-50",
        granted
          ? "border-emerald-400/40 bg-emerald-400/5"
          : "border-border bg-background/60 hover:border-primary/40",
      )}
    >
      <span
        className={cn(
          "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded border",
          granted
            ? "border-emerald-400/60 bg-emerald-400/20 text-emerald-300"
            : "border-border text-transparent",
        )}
      >
        <Check className="size-3" />
      </span>
      <span className="min-w-0">
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold">
            {VECNA001_PERMISSION_LABELS[scope]}
          </span>
          <span
            className={cn(
              "rounded-full px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-wider",
              granted
                ? "bg-emerald-400/15 text-emerald-300"
                : "bg-muted text-muted-foreground",
            )}
          >
            {granted ? "granted" : "blocked"}
          </span>
        </span>
        <span className="mt-0.5 block text-[10px] leading-4 text-muted-foreground">
          {VECNA001_PERMISSION_HINTS[scope]}
        </span>
      </span>
    </button>
  );
}

export function Vecna001TestBench() {
  const bench = useQuery(api.vecna001.getTestBench);
  const setPermission = useMutation(api.vecna001.setPermission);
  const revokeAll = useMutation(api.vecna001.revokeAllPermissions);
  const seedKeys = useMutation(api.vecna001.seedTestKeys);
  const restoreKeys = useMutation(api.vecna001.restoreTestKeys);
  const setKeyEnabled = useMutation(api.vecna001.setTestKeyEnabled);
  const removeKey = useMutation(api.vecna001.removeTestKey);
  const runTest = useAction(api.vecna001.runTest);

  const [busy, setBusy] = useState<string | null>(null);
  const [group, setGroup] = useState<string>("All");
  const [query, setQuery] = useState("");
  const [toolId, setToolId] = useState<string>(VECNA001_TOOLS[0].id);
  const [input, setInput] = useState<string>(VECNA001_TOOLS[0].input);
  const [result, setResult] = useState<Vecna001TestResult | null>(null);
  const [running, setRunning] = useState(false);

  const selected = useMemo(
    () => VECNA001_TOOLS.find((tool) => tool.id === toolId) ?? VECNA001_TOOLS[0],
    [toolId],
  );

  // A new tool starts from its own sample input and clears the old result.
  useEffect(() => {
    setInput(selected.input);
    setResult(null);
  }, [selected]);

  const visibleTools = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return VECNA001_TOOLS.filter((tool) => {
      if (group !== "All" && tool.group !== group) return false;
      if (!needle) return true;
      return (
        tool.id.toLowerCase().includes(needle) ||
        tool.label.toLowerCase().includes(needle) ||
        tool.summary.toLowerCase().includes(needle)
      );
    });
  }, [group, query]);

  const guard = async (
    label: string,
    task: () => Promise<unknown>,
    message: string,
  ) => {
    if (busy) return;
    setBusy(label);
    try {
      await task();
      toast.success(message);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That update failed.");
    } finally {
      setBusy(null);
    }
  };

  if (bench === undefined) {
    return (
      <div className="glass rounded-2xl border-primary/20 p-4" aria-busy>
        <div className="h-5 w-48 animate-pulse rounded bg-muted" />
        <div className="mt-3 h-24 animate-pulse rounded-xl bg-muted" />
      </div>
    );
  }

  if (bench === null) {
    return (
      <div className="glass rounded-2xl border-rose-900/40 p-4">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <AlertTriangle className="size-4 text-rose-400" />
          Vecna001 test bench
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Only the Dungeon Master can open the test bench.
        </p>
      </div>
    );
  }

  const granted = bench.permissions[selected.scope] === true;

  return (
    <div className="space-y-3">
      <header className="rounded-xl border border-primary/25 bg-primary/5 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <FlaskConical className="size-4 text-primary" />
          <h3 className="text-sm font-semibold">Vecna001 test bench</h3>
          <span className="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-primary">
            master only
          </span>
          <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
            isolated
          </span>
          <span className="ml-auto font-mono text-[10px] text-muted-foreground">
            {bench.grantedCount}/{VECNA001_SCOPES.length} scopes granted
          </span>
        </div>
        <p className="mt-1.5 text-[11px] leading-5 text-muted-foreground">
          The remodeled OpenUltron, ported to TypeScript and kept apart from the
          existing Vecna. Grant a scope, then run any capability below. Without a
          grant the server refuses and the capability stays blocked.
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-1.5 font-mono text-[9px] uppercase tracking-wider">
          <span className="rounded-full bg-sky-400/10 px-2 py-0.5 text-sky-300">
            {bench.provider} · {bench.model}
          </span>
          <span className="rounded-full bg-muted px-2 py-0.5 text-muted-foreground">
            {VECNA001_TOOLS.length} capabilities
          </span>
          <span className="rounded-full bg-muted px-2 py-0.5 text-muted-foreground">
            fallback {bench.fallbackModel}
          </span>
        </div>
      </header>

      {/* ── Key pool ─────────────────────────────────────────────────────── */}
      <div className="rounded-xl border border-border bg-background p-3">
        <div className="flex flex-wrap items-center gap-2">
          <p className="flex items-center gap-1.5 text-xs font-semibold">
            <KeyRound className="size-3.5 text-primary" />
            Test key pool
          </p>
          <span className="rounded-full bg-primary/10 px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-primary">
            {bench.keyPool.enabled} of {bench.keyPool.total} enabled
          </span>
          <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
            {bench.keyPool.source}
          </span>
          <span className="ml-auto font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
            tried in order · no key leaves the server
          </span>
        </div>

        {bench.keyPool.keys.length === 0 ? (
          <p className="mt-2 rounded-lg border border-dashed border-amber-400/40 bg-amber-400/5 px-3 py-2 text-[11px] text-amber-200">
            The pool is empty. Load the shipped keys to test the live capability.
          </p>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {bench.keyPool.keys.map((key) => (
              <li
                key={key.id}
                className="flex flex-wrap items-center gap-2 rounded-lg border border-border/70 bg-card/50 px-2.5 py-1.5"
              >
                <span
                  className={cn(
                    "rounded-full border border-current/30 px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider",
                    key.enabled ? "text-emerald-300" : "text-zinc-400",
                  )}
                >
                  {key.enabled ? "active" : "disabled"}
                </span>
                <span className="min-w-0 flex-1 basis-full sm:basis-0">
                  <span className="block truncate text-[11px] font-semibold">
                    {key.label}
                  </span>
                  <span className="block font-mono text-[10px] text-muted-foreground">
                    {key.hint}
                  </span>
                </span>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() =>
                    void guard(
                      `toggle-${key.id}`,
                      () =>
                        setKeyEnabled({ id: key.id, enabled: !key.enabled }),
                      key.enabled
                        ? `${key.label} disabled — the pool moves to the next key.`
                        : `${key.label} enabled again.`,
                    )
                  }
                  className="cursor-pointer rounded-md border border-border px-2 py-1 font-mono text-[10px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary disabled:opacity-40"
                >
                  {key.enabled ? "Disable" : "Enable"}
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  aria-label={`Remove ${key.label}`}
                  onClick={() => {
                    if (
                      !window.confirm(
                        `Remove ${key.label} from the test pool? Restore default keys brings the shipped pair back.`,
                      )
                    ) {
                      return;
                    }
                    void guard(
                      `remove-${key.id}`,
                      () => removeKey({ id: key.id }),
                      `${key.label} removed from the pool.`,
                    );
                  }}
                  className="cursor-pointer rounded-md border border-border p-1.5 text-muted-foreground transition-colors hover:border-destructive/60 hover:text-destructive disabled:opacity-40"
                >
                  <Trash2 className="size-3" />
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy !== null}
            onClick={() =>
              void guard(
                "restore-keys",
                () => restoreKeys({}),
                "Shipped test keys restored. Fallback order reset.",
              )
            }
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 font-mono text-[11px] text-muted-foreground transition-colors hover:text-primary disabled:opacity-40"
          >
            <RefreshCw className="size-3" />
            Restore default keys
          </button>
          <button
            type="button"
            disabled={busy !== null}
            onClick={() =>
              void guard("seed-keys", () => seedKeys({}), "Missing keys loaded.")
            }
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 font-mono text-[11px] text-muted-foreground transition-colors hover:text-primary disabled:opacity-40"
          >
            <Zap className="size-3" />
            Load missing keys
          </button>
        </div>
      </div>

      {/* ── Permissions ──────────────────────────────────────────────────── */}
      <div className="rounded-xl border border-border bg-background p-3">
        <div className="flex flex-wrap items-center gap-2">
          <p className="flex items-center gap-1.5 text-xs font-semibold">
            <ShieldCheck className="size-3.5 text-primary" />
            Device user permissions
          </p>
          <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
            default off
          </span>
          <button
            type="button"
            disabled={busy !== null || bench.grantedCount === 0}
            onClick={() =>
              void guard(
                "revoke-all",
                () => revokeAll({}),
                "Every scope revoked. All capabilities are blocked again.",
              )
            }
            className="ml-auto inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-destructive/40 px-2.5 py-1 font-mono text-[10px] text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-40"
          >
            <Ban className="size-3" />
            Revoke all
          </button>
        </div>
        <div className="mt-2 grid gap-1.5 sm:grid-cols-2 xl:grid-cols-3">
          {VECNA001_SCOPES.map((scope) => (
            <ScopeToggle
              key={scope}
              scope={scope}
              granted={bench.permissions[scope] === true}
              busy={busy === `scope-${scope}`}
              onToggle={() =>
                void guard(
                  `scope-${scope}`,
                  () =>
                    setPermission({ scope, granted: !bench.permissions[scope] }),
                  bench.permissions[scope]
                    ? `${VECNA001_PERMISSION_LABELS[scope]} revoked.`
                    : `${VECNA001_PERMISSION_LABELS[scope]} granted.`,
                )
              }
            />
          ))}
        </div>
      </div>

      {/* ── Capability browser ───────────────────────────────────────────── */}
      <div className="rounded-xl border border-border bg-background p-3">
        <div className="flex flex-wrap items-center gap-2">
          <p className="flex items-center gap-1.5 text-xs font-semibold">
            <Terminal className="size-3.5 text-primary" />
            Capabilities
          </p>
          <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
            {visibleTools.length} shown
          </span>
          <div className="relative ml-auto min-w-0">
            <Search className="pointer-events-none absolute left-2 top-1/2 size-3 -translate-y-1/2 text-muted-foreground" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Find a capability"
              aria-label="Search capabilities"
              className="w-full min-w-0 rounded-lg border border-border bg-background py-1.5 pl-7 pr-2 font-mono text-[11px] outline-none focus:border-primary sm:w-52"
            />
          </div>
        </div>

        <div className="mt-2 flex flex-wrap gap-1.5">
          {["All", ...VECNA001_TOOL_GROUPS].map((entry) => (
            <button
              key={entry}
              type="button"
              onClick={() => setGroup(entry)}
              aria-pressed={group === entry}
              className={cn(
                "cursor-pointer rounded-full border px-2.5 py-1 font-mono text-[10px] transition-colors",
                group === entry
                  ? "border-primary/60 bg-primary/10 text-primary"
                  : "border-border text-muted-foreground hover:border-primary/40 hover:text-foreground",
              )}
            >
              {entry}
            </button>
          ))}
        </div>

        <ul className="mt-2 grid max-h-72 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2 xl:grid-cols-3">
          {visibleTools.map((tool) => {
            const allowed = bench.permissions[tool.scope] === true;
            const active = tool.id === selected.id;
            return (
              <li key={tool.id}>
                <button
                  type="button"
                  onClick={() => setToolId(tool.id)}
                  aria-pressed={active}
                  className={cn(
                    "w-full cursor-pointer rounded-lg border px-2.5 py-1.5 text-left transition-colors",
                    active
                      ? "border-primary/60 bg-primary/10"
                      : "border-border/70 bg-card/40 hover:border-primary/40",
                  )}
                >
                  <span className="flex items-center gap-1.5">
                    {allowed ? (
                      <CheckCircle2 className="size-3 shrink-0 text-emerald-400" />
                    ) : (
                      <Lock className="size-3 shrink-0 text-amber-400" />
                    )}
                    <span className="min-w-0 flex-1 truncate text-[11px] font-semibold">
                      {tool.label}
                    </span>
                    {tool.live && (
                      <span className="rounded-full bg-sky-400/10 px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-wider text-sky-300">
                        live
                      </span>
                    )}
                  </span>
                  <span className="mt-0.5 block truncate font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                    {tool.id} · {tool.scope}
                  </span>
                </button>
              </li>
            );
          })}
          {visibleTools.length === 0 && (
            <li className="col-span-full rounded-lg border border-dashed border-border px-3 py-4 text-center text-[11px] text-muted-foreground">
              No capability matches that search.
            </li>
          )}
        </ul>
      </div>

      {/* ── Selected capability ──────────────────────────────────────────── */}
      <div className="rounded-xl border border-border bg-background p-3">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="text-sm font-semibold">{selected.label}</h4>
          <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
            {selected.scope}
          </span>
          <span
            className={cn(
              "rounded-full px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider",
              granted
                ? "bg-emerald-400/10 text-emerald-300"
                : "bg-amber-400/10 text-amber-300",
            )}
          >
            {granted ? "permission granted" : "permission required"}
          </span>
          <span className="ml-auto font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
            {selected.source}
          </span>
        </div>
        <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
          {selected.summary}
        </p>

        <label
          htmlFor="vecna001-test-input"
          className="mt-2 block font-mono text-[9px] uppercase tracking-wider text-muted-foreground"
        >
          Test input · {selected.live ? "sent to the model" : "simulated, nothing leaves the browser"}
        </label>
        <textarea
          id="vecna001-test-input"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          rows={2}
          spellCheck={false}
          className="mt-1 w-full resize-y rounded-lg border border-border bg-background px-3 py-2 font-mono text-[11px] outline-none focus:border-primary"
        />

        {!granted && (
          <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-amber-400/40 bg-amber-400/5 px-3 py-2">
            <AlertTriangle className="size-3.5 shrink-0 text-amber-300" />
            <p className="min-w-0 flex-1 text-[11px] text-amber-200">
              {VECNA001_PERMISSION_LABELS[selected.scope]} permission is not
              granted. Nothing will run.
            </p>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() =>
                void guard(
                  `scope-${selected.scope}`,
                  () => setPermission({ scope: selected.scope, granted: true }),
                  `${VECNA001_PERMISSION_LABELS[selected.scope]} granted.`,
                )
              }
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-amber-400/60 bg-amber-400/10 px-2.5 py-1 font-mono text-[10px] text-amber-200 transition-colors hover:bg-amber-400/20 disabled:opacity-40"
            >
              <ShieldCheck className="size-3" />
              Grant {VECNA001_PERMISSION_LABELS[selected.scope]}
            </button>
          </div>
        )}

        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={running || !granted}
            onClick={() => {
              if (running || !granted) return;
              setRunning(true);
              setResult(null);
              void runTest({ toolId: selected.id, input })
                .then((outcome) => {
                  setResult(outcome);
                  if (outcome.status === "ok") toast.success(outcome.message);
                  else if (outcome.status === "blocked") toast.error(outcome.message);
                  else toast.error(outcome.message);
                })
                .catch((error) =>
                  toast.error(
                    error instanceof Error ? error.message : "The test failed.",
                  ),
                )
                .finally(() => setRunning(false));
            }}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/60 bg-primary/10 px-3 py-1.5 font-mono text-[11px] text-primary transition-colors hover:bg-primary/20 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {running ? (
              <RefreshCw className="size-3 animate-spin" />
            ) : (
              <Play className="size-3" />
            )}
            {running ? "Running…" : "Run test"}
          </button>
          {selected.live && (
            <span className="font-mono text-[9px] uppercase tracking-wider text-sky-300">
              real call · pooled keys · automatic fallback
            </span>
          )}
        </div>

        {result && (
          <div className="mt-2 rounded-lg border border-border bg-card/40 p-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={cn(
                  "rounded-full border px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider",
                  RUN_STATUS_TONE[result.status],
                )}
              >
                {result.status}
              </span>
              <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                {result.mode}
              </span>
              <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                {result.durationMs} ms
              </span>
              {result.keyLabel && (
                <span className="rounded-full bg-sky-400/10 px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-sky-300">
                  served by {result.keyLabel}
                </span>
              )}
            </div>
            <p className="mt-1.5 break-words text-[11px] leading-5 text-foreground">
              {result.message}
            </p>
            {result.attempts && result.attempts.length > 0 && (
              <ul className="mt-1.5 space-y-0.5">
                {result.attempts.map((attempt, index) => (
                  <li
                    key={`${attempt.keyLabel}-${index}`}
                    className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]"
                  >
                    <span className={attempt.ok ? "text-emerald-300" : "text-rose-300"}>
                      {attempt.ok ? "ok" : "fail"}
                    </span>
                    <span className="text-muted-foreground">{attempt.keyLabel}</span>
                    <span className="break-all text-muted-foreground/80">
                      {attempt.detail}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <pre className="mt-2 max-h-56 overflow-auto rounded-md bg-background/80 p-2 font-mono text-[10px] leading-4 text-muted-foreground">
              {JSON.stringify(result.output, null, 2)}
            </pre>
          </div>
        )}
      </div>

      <p className="flex items-start gap-1.5 rounded-lg border border-border/70 px-3 py-2 text-[10px] leading-4 text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-3 shrink-0 text-primary" />
        Grants are stored per deployment and checked on the server, so revoking a
        scope blocks the very next run. Existing Vecna and the tier mapping are
        untouched: this bench never mounts into a member flow.
      </p>
    </div>
  );
}
