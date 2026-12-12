import { ShieldAlert, Trash2 } from "lucide-react";
import { useCoins } from "@/hooks/use-coins";
import {
  BREACH_KIND_LABEL,
  clearBreachLog,
  useBreachLog,
} from "@/lib/breach-log";
import { timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * DEMOGORGON BREACH ALERTS — the security feed.
 *
 * Fed exclusively by `@/lib/breach-log`: wrong Rift Vault passcodes, refused
 * coin gates and refused uploads. It stores descriptions only, never a guess,
 * a passcode or a note body.
 */
export function BreachAlerts() {
  const { tag } = useCoins();
  const account = tag ?? "guest";
  const events = useBreachLog(account);

  const high = events.filter((event) => event.severity === "high").length;
  const medium = events.filter((event) => event.severity === "medium").length;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 px-3 pb-10 pt-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-primary/80">
            security · device log
          </p>
          <h1 className="flex items-center gap-2 text-2xl font-black tracking-tight">
            <ShieldAlert className="size-5 text-destructive" aria-hidden />
            Demogorgon Breach Alerts
          </h1>
          <p className="mt-1 max-w-xl text-xs leading-5 text-muted-foreground">
            Suspicious attempts and notable security events for this account, on
            this device. Passcodes, note bodies and book contents are never
            recorded.
          </p>
        </div>
        <button
          type="button"
          disabled={events.length === 0}
          onClick={() => clearBreachLog(account)}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-widest text-muted-foreground transition-colors hover:text-destructive disabled:opacity-40"
        >
          <Trash2 className="size-3" aria-hidden /> clear log
        </button>
      </header>

      <div className="grid grid-cols-3 gap-2">
        {[
          { label: "events", value: events.length, tone: "neutral" },
          { label: "medium", value: medium, tone: "amber" },
          { label: "high", value: high, tone: "red" },
        ].map((stat) => (
          <div
            key={stat.label}
            className={cn(
              "rounded-xl border p-3",
              stat.tone === "red"
                ? "border-destructive/40 bg-destructive/5"
                : stat.tone === "amber"
                  ? "border-amber-500/40 bg-amber-500/5"
                  : "border-border bg-card/40",
            )}
          >
            <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground">
              {stat.label}
            </p>
            <p className="mt-1 font-mono text-xl font-black tabular-nums">
              {stat.value}
            </p>
          </div>
        ))}
      </div>

      <section aria-label="Breach feed" className="space-y-2">
        {events.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border px-4 py-12 text-center text-xs leading-5 text-muted-foreground">
            No breaches recorded. A wrong Rift Vault passcode or a refused coin
            gate will appear here.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {events.map((event) => (
              <li
                key={event.id}
                className={cn(
                  "flex items-start gap-2.5 rounded-xl border px-3 py-2.5",
                  event.severity === "high"
                    ? "border-destructive/45 bg-destructive/5"
                    : event.severity === "medium"
                      ? "border-amber-500/35 bg-amber-500/5"
                      : "border-border bg-card/40",
                )}
              >
                <span
                  className={cn(
                    "mt-1 size-1.5 shrink-0 rounded-full",
                    event.severity === "high"
                      ? "bg-destructive"
                      : event.severity === "medium"
                        ? "bg-amber-400"
                        : "bg-muted-foreground/60",
                  )}
                  aria-hidden
                />
                <div className="min-w-0 flex-1">
                  <p className="text-[12px] font-semibold leading-5">
                    {event.message}
                  </p>
                  <p className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
                    {BREACH_KIND_LABEL[event.kind]} ·{" "}
                    {event.severity.toUpperCase()} · {timeAgo(event.at)} ·{" "}
                    {new Date(event.at).toLocaleString()}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
