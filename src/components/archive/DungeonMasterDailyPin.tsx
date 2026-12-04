import { useMutation, useQuery } from "convex/react";
import { useEffect, useState } from "react";
import { KeyRound, Loader2, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { api } from "@/convex/_generated/api";
import { toast } from "sonner";

/**
 * Master Controls card: generate / rotate the Secret Daily PIN used by the
 * public `/dungeonmaster` route.
 *
 * Any characters are accepted — digits, punctuation, spaces or a short
 * sentence — because the PIN is hashed rather than parsed. The card never
 * shows the stored value (only the length and when it was set), so a lost PIN
 * is rotated, never recovered.
 */
export function DungeonMasterDailyPin() {
  const status = useQuery(api.dungeonMasterPin.status);
  const setPin = useMutation(api.dungeonMasterPin.setDailyPin);
  const clearPin = useMutation(api.dungeonMasterPin.clearDailyPin);

  const [value, setValue] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState<"set" | "clear" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // A non-owner never renders the card; `allowed` is the server's answer.
  useEffect(() => {
    if (status && !status.allowed) setNotice("Dungeon Master only.");
  }, [status]);

  if (status === undefined) {
    return (
      <section className="glass rounded-2xl p-4 sm:p-5">
        <p className="text-xs text-muted-foreground">Loading daily PIN…</p>
      </section>
    );
  }
  if (!status.allowed) return null;

  const submit = async () => {
    if (busy) return;
    const pin = value.trim();
    if (!pin) {
      toast.error("Enter a Secret Daily PIN first.");
      return;
    }
    if (pin !== confirm.trim()) {
      toast.error("The two entries do not match.");
      return;
    }
    setBusy("set");
    try {
      const result = await setPin({ pin });
      setValue("");
      setConfirm("");
      toast.success("Secret Daily PIN saved", {
        description: `${result.length} characters · active now on /dungeonmaster`,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save the PIN");
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (busy) return;
    setBusy("clear");
    try {
      await clearPin({});
      toast.success("Secret Daily PIN cleared", {
        description: "The backdoor still works; the PIN route is disabled.",
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not clear the PIN");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="glass rounded-2xl p-4 sm:p-5">
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <KeyRound className="size-4 text-[var(--neon-2)]" />
        <h2 className="text-base font-semibold">Secret Daily PIN</h2>
        <span className="rounded-full border border-[var(--neon-2)]/40 bg-[var(--neon-2)]/10 px-2 py-0.5 font-mono text-[9px] uppercase tracking-widest text-[var(--neon-2)]">
          /dungeonmaster
        </span>
        {status.set ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 font-mono text-[9px] uppercase tracking-widest text-primary">
            <ShieldCheck className="size-3" /> active · {status.length} chars
          </span>
        ) : (
          <span className="rounded-full border border-border px-2 py-0.5 font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
            not set
          </span>
        )}
      </div>

      <p className="mb-3 text-xs leading-5 text-muted-foreground">
        A passphrase that opens the Dungeon Master session from the public
        <span className="font-mono text-foreground"> /dungeonmaster </span>
        page. It accepts <span className="font-semibold text-foreground">any characters</span> —
        <span className="font-mono"> 1234</span>,
        <span className="font-mono"> ? ! @ #</span>, spaces or a short sentence.
        Signing in with it automatically turns Single Session Mode on, so the
        session ends the moment the page is closed. Stored as a salted hash;
        this panel can never show the value back.
      </p>

      {notice && (
        <p className="mb-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[11px] text-destructive">
          {notice}
        </p>
      )}

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
          New PIN
          <input
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder="1234 · ? ! @ # · a short phrase"
            maxLength={128}
            autoComplete="off"
            spellCheck={false}
            className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm font-normal normal-case tracking-normal text-foreground outline-none focus:border-primary"
          />
        </label>
        <label className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
          Confirm
          <input
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            placeholder="Repeat it exactly"
            maxLength={128}
            autoComplete="off"
            spellCheck={false}
            className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm font-normal normal-case tracking-normal text-foreground outline-none focus:border-primary"
          />
        </label>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void submit()}
          disabled={busy !== null || !value.trim()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--neon-2)]/60 bg-[var(--neon-2)]/10 px-3 py-2 text-xs font-bold text-[var(--neon-2)] transition-colors hover:bg-[var(--neon-2)]/20 disabled:opacity-40"
        >
          {busy === "set" ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <RefreshCw className="size-3.5" />
          )}
          {status.set ? "Rotate PIN" : "Save PIN"}
        </button>
        {status.set && (
          <button
            type="button"
            onClick={() => void remove()}
            disabled={busy !== null}
            className="inline-flex items-center gap-1.5 rounded-lg border border-destructive/50 bg-destructive/10 px-3 py-2 text-xs font-bold text-destructive transition-colors hover:bg-destructive/20 disabled:opacity-40"
          >
            {busy === "clear" ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Trash2 className="size-3.5" />
            )}
            Clear PIN
          </button>
        )}
        <a
          href="/dungeonmaster"
          className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-semibold text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
        >
          Open /dungeonmaster
        </a>
      </div>

      {status.setAt && (
        <p className="mt-2 font-mono text-[10px] text-muted-foreground">
          Last set {new Date(status.setAt).toUTCString()}
        </p>
      )}
    </section>
  );
}
