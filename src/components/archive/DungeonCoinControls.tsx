import { useMutation, useQuery } from "convex/react";
import { ArrowDownRight, ArrowUpRight, Coins, Loader2, Minus, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import { timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * Dungeon Master coin controls.
 *
 * The Master's own balance is unlimited, so granting never needs funding. Every
 * adjustment is a server mutation that validates the tag, rejects
 * non-numeric/zero amounts and refuses a deduction that would take the target
 * below zero — and each one is logged with timestamp, target, amount and note.
 */
export function DungeonCoinControls() {
  const adjust = useMutation(api.economy.masterAdjust);
  const recent = useQuery(api.economy.masterAdjustments);
  const [tag, setTag] = useState("");
  const [amount, setAmount] = useState("100");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<"grant" | "deduct" | null>(null);
  const [last, setLast] = useState<string | null>(null);

  const run = async (direction: 1 | -1) => {
    const parsed = Number(amount);
    if (!tag.trim()) {
      toast.error("Enter the @tag to adjust.");
      return;
    }
    if (!Number.isFinite(parsed) || parsed <= 0) {
      toast.error("Enter a coin amount greater than zero.");
      return;
    }
    setBusy(direction > 0 ? "grant" : "deduct");
    try {
      const result = await adjust({
        tag: tag.trim(),
        amount: Math.round(parsed) * direction,
        reason: reason.trim() || undefined,
      });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(
        `${direction > 0 ? "Granted" : "Deducted"} ${Math.round(parsed)} coins`,
        { description: `${result.tag} now holds ${result.coins} coins` },
      );
      setLast(
        `${result.at ? new Date(result.at).toLocaleTimeString() : ""} · ${
          direction > 0 ? "+" : "−"
        }${Math.round(parsed)} → ${result.tag} (${result.coins} left)`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Adjustment failed.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="glass rounded-2xl border-[var(--neon-2)]/40 p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <Coins className="size-4 text-[var(--neon-2)]" />
        Dungeon Master · unlimited coins
      </h2>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">
        Send or deduct any whole amount on any account. Your own balance is
        unlimited, so a grant never needs funding. Every action is logged with
        its timestamp, target, amount and reason.
      </p>

      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        <label className="block">
          <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Target @tag
          </span>
          <input
            value={tag}
            onChange={(event) => setTag(event.target.value)}
            placeholder="@member"
            className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-2.5 font-mono text-sm outline-none focus:border-primary/60"
          />
        </label>
        <label className="block">
          <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Amount
          </span>
          <input
            type="number"
            min={1}
            step={1}
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-2.5 font-mono text-sm outline-none focus:border-primary/60"
          />
        </label>
        <label className="block">
          <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Note / reason
          </span>
          <input
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="optional"
            maxLength={140}
            className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-2.5 text-sm outline-none focus:border-primary/60"
          />
        </label>
      </div>

      <div className="mt-2 flex flex-wrap gap-1.5">
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void run(1)}
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-bold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          {busy === "grant" ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Plus className="size-3.5" />
          )}
          Send coins
        </button>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void run(-1)}
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-rose-500/50 bg-rose-500/10 px-3 text-xs font-bold text-rose-400 transition-colors hover:bg-rose-500/20 disabled:opacity-50"
        >
          {busy === "deduct" ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Minus className="size-3.5" />
          )}
          Deduct coins
        </button>
      </div>

      {last && (
        <p className="mt-2 rounded-lg border border-border bg-card/50 px-2.5 py-1.5 font-mono text-[10px] text-muted-foreground">
          last · {last}
        </p>
      )}

      <div className="mt-3">
        <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
          Recent adjustments
        </p>
        {recent === undefined ? (
          <p className="mt-1 text-[11px] text-muted-foreground">Loading…</p>
        ) : recent.length === 0 ? (
          <p className="mt-1 rounded-lg border border-dashed border-border px-3 py-3 text-center text-[10px] text-muted-foreground">
            No adjustments yet.
          </p>
        ) : (
          <ul className="mt-1 space-y-1">
            {recent.map((row) => (
              <li
                key={row._id}
                className="flex items-center gap-2 rounded-lg border border-border/70 bg-card/40 px-2 py-1"
              >
                <span
                  className={cn(
                    "grid size-5 shrink-0 place-items-center rounded-full border",
                    row.amount > 0
                      ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-500"
                      : "border-rose-500/40 bg-rose-500/10 text-rose-400",
                  )}
                >
                  {row.amount > 0 ? (
                    <ArrowUpRight className="size-3" />
                  ) : (
                    <ArrowDownRight className="size-3" />
                  )}
                </span>
                <span className="min-w-0 flex-1 truncate text-[11px]">
                  <span className="font-mono">{row.tag}</span>
                  {row.note ? ` · ${row.note}` : ""}
                </span>
                <span className="shrink-0 font-mono text-[9px] text-muted-foreground">
                  {timeAgo(row.createdAt)}
                </span>
                <span
                  className={cn(
                    "w-12 shrink-0 text-right font-mono text-[10px] font-bold tabular-nums",
                    row.amount > 0 ? "text-emerald-500" : "text-rose-400",
                  )}
                >
                  {row.amount > 0 ? "+" : ""}
                  {row.amount}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
