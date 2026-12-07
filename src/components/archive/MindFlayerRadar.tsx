import { Activity, Coins, Radar, ShieldAlert } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router";
import { useCoins } from "@/hooks/use-coins";
import { BREACH_KIND_LABEL, useBreachLog } from "@/lib/breach-log";
import { dayKey } from "@/lib/economy";
import { timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * MIND FLAYER ACTIVITY RADAR — a compact live panel.
 *
 * Everything it shows already exists elsewhere: the current area comes from
 * the router, the events from the Demogorgon breach log, and coin activity from
 * the account's own ledger. Nothing new is tracked, so the radar can never
 * disagree with the ledger or invent an event.
 */

const AREAS = [
  { label: "The Grid", match: "/dashboard" },
  { label: "Cerebro", match: "/dashboard/messages" },
  { label: "Hawkins Archive", match: "/dashboard/hawkins" },
  { label: "Rift Vault", match: "/dashboard/tools/rift" },
  { label: "Hawkins Signal", match: "/dashboard/signal" },
  { label: "Archive Coins", match: "/dashboard/coins" },
  { label: "Settings", match: "/dashboard/settings" },
] as const;

function formatUptime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return `${`${hours}`.padStart(2, "0")}:${`${minutes}`.padStart(2, "0")}:${`${seconds}`.padStart(2, "0")}`;
}

export function MindFlayerRadar() {
  const { tag, account, balance } = useCoins();
  const events = useBreachLog(tag ?? "guest");
  const location = useLocation();
  const [startedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const activeArea = useMemo(() => {
    const path = location.pathname;
    const found = [...AREAS]
      .sort((a, b) => b.match.length - a.match.length)
      .find((area) => path.startsWith(area.match));
    return found?.label ?? "The Grid";
  }, [location.pathname]);

  const coinActivity = useMemo(() => {
    const today = dayKey();
    const rows = account.ledger.filter(
      (entry) => dayKey(entry.at) === today,
    );
    return {
      count: rows.length,
      net: rows.reduce((sum, entry) => sum + entry.amount, 0),
      last: rows.slice(0, 3),
    };
  }, [account.ledger]);

  const recent = useMemo(() => {
    const breach = events.slice(0, 5).map((event) => ({
      id: event.id,
      at: event.at,
      text: `${BREACH_KIND_LABEL[event.kind]} · ${event.message}`,
      tone:
        event.severity === "high"
          ? "high"
          : event.severity === "medium"
            ? "medium"
            : "low",
    }));
    const coins = account.ledger.slice(0, 5).map((entry) => ({
      id: entry.id,
      at: entry.at,
      text: `${entry.note} · ${entry.amount > 0 ? "+" : ""}${entry.amount}`,
      tone: "coin" as const,
    }));
    return [...breach, ...coins]
      .sort((a, b) => b.at - a.at)
      .slice(0, 6);
  }, [events, account.ledger]);

  const highCount = events.filter((event) => event.severity === "high").length;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 px-3 pb-10 pt-4">
      <header>
        <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-[#ff7a84]">
          live · session sweep
        </p>
        <h1 className="flex items-center gap-2 text-2xl font-black tracking-tight">
          <Radar className="size-5 text-[#ff3b47]" aria-hidden />
          Mind Flayer Activity Radar
        </h1>
      </header>

      <div className="grid gap-3 sm:grid-cols-2">
        <section
          aria-label="Session status"
          className="rounded-2xl border border-[#3a0a12] bg-[#0a0405] p-4 text-[#f6e9ea]"
        >
          <p className="flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.28em] text-[#ff7a84]">
            <Activity className="size-3" aria-hidden /> session
          </p>
          <p className="mt-2 font-mono text-3xl font-black tabular-nums tracking-tight">
            {formatUptime(now - startedAt)}
          </p>
          <p className="mt-1 text-[11px] text-[#b99a9e]">
            online · watching {activeArea}
          </p>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {AREAS.map((area) => {
              const active = area.label === activeArea;
              return (
                <span
                  key={area.label}
                  className={cn(
                    "rounded-full border px-2 py-0.5 font-mono text-[9px] uppercase tracking-widest",
                    active
                      ? "border-[#ff3b47]/60 bg-[#ff3b47]/15 text-[#ff7a84]"
                      : "border-[#2a0810] text-[#8c6f73]",
                  )}
                >
                  {area.label}
                </span>
              );
            })}
          </div>
        </section>

        <section
          aria-label="Coin activity"
          className="rounded-2xl border border-[#3a0a12] bg-[#0a0405] p-4 text-[#f6e9ea]"
        >
          <p className="flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.28em] text-[#ff7a84]">
            <Coins className="size-3" aria-hidden /> coin activity · today
          </p>
          <p className="mt-2 font-mono text-3xl font-black tabular-nums tracking-tight">
            {balance === Number.POSITIVE_INFINITY ? "∞" : balance}
          </p>
          <p className="mt-1 text-[11px] text-[#b99a9e]">
            {coinActivity.count} ledger entries · net{" "}
            <span
              className={
                coinActivity.net > 0
                  ? "text-emerald-400"
                  : coinActivity.net < 0
                    ? "text-[#ff7a84]"
                    : "text-[#b99a9e]"
              }
            >
              {coinActivity.net > 0 ? "+" : ""}
              {coinActivity.net}
            </span>
          </p>
          <ul className="mt-3 space-y-1">
            {coinActivity.last.length === 0 ? (
              <li className="font-mono text-[10px] uppercase tracking-widest text-[#8c6f73]">
                no coin movement yet today
              </li>
            ) : (
              coinActivity.last.map((entry) => (
                <li
                  key={entry.id}
                  className="flex items-baseline justify-between gap-2 font-mono text-[10px] text-[#b99a9e]"
                >
                  <span className="truncate">{entry.note}</span>
                  <span
                    className={
                      entry.amount > 0 ? "text-emerald-400" : "text-[#ff7a84]"
                    }
                  >
                    {entry.amount > 0 ? "+" : ""}
                    {entry.amount}
                  </span>
                </li>
              ))
            )}
          </ul>
        </section>
      </div>

      <section
        aria-label="Recent events"
        className="rounded-2xl border border-border bg-card/40 p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground">
            <ShieldAlert className="size-3" aria-hidden /> recent events
          </h2>
          <span className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground/70">
            {events.length} logged · {highCount} high
          </span>
        </div>
        {recent.length === 0 ? (
          <p className="mt-3 rounded-lg border border-dashed border-border px-3 py-5 text-center text-[11px] text-muted-foreground">
            Quiet. No security events and no coin movement this session.
          </p>
        ) : (
          <ul className="mt-3 space-y-1.5">
            {recent.map((event) => (
              <li
                key={event.id}
                className="flex items-center gap-2 rounded-lg border border-border/60 bg-background/40 px-2.5 py-1.5"
              >
                <span
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    event.tone === "high"
                      ? "bg-destructive"
                      : event.tone === "medium"
                        ? "bg-amber-400"
                        : event.tone === "coin"
                          ? "bg-primary"
                          : "bg-muted-foreground/60",
                  )}
                  aria-hidden
                />
                <span className="min-w-0 flex-1 truncate text-[11px]">
                  {event.text}
                </span>
                <span className="shrink-0 font-mono text-[9px] uppercase tracking-widest text-muted-foreground/70">
                  {timeAgo(event.at)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
