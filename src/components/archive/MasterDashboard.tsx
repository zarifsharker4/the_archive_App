import { useAction, useQuery } from "convex/react";
import {
  Archive,
  Crown,
  RotateCcw,
  ShieldAlert,
  Trash2,
  UserX,
} from "lucide-react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { getFxEngine } from "@/lib/audio-fx";
import { timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * Master Owner Dashboard (Section 3).
 *
 * The Quarantined Trash bin. When a Secondary Owner wipes an account it is
 * *quarantined*, not destroyed: signed out and invisible everywhere, but every
 * row retained. Only the Master (@Zarif_Sarker) can see this list and restore.
 *
 * `listQuarantined` is master-gated server-side, so this component is a view —
 * it renders whatever the server allows and never gates on a client-side flag.
 */
export function MasterDashboard() {
  const quarantined = useQuery(api.hellfire.listQuarantined);
  const restore = useAction(api.hellfire.restoreAccount);
  const purge = useAction(api.hellfire.hellfireWipe);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [restored, setRestored] = useState<string | null>(null);

  const onRestore = async (tag: string) => {
    setBusy(tag);
    setError(null);
    setRestored(null);
    try {
      await restore({ tag });
      setRestored(tag);
      getFxEngine().play("switch");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Restore failed");
      getFxEngine().play("danger");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 px-3 pb-10 pt-4">
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <Crown className="size-5 text-primary" />
          Master Dashboard
        </h1>
        <p className="mt-0.5 text-xs text-muted-foreground">
          @Zarif_Sarker exclusive · recovery console
        </p>
      </header>

      <section className="glass rounded-2xl p-4 sm:p-5">
        <div className="mb-1 flex items-center gap-2">
          <Trash2 className="size-4 text-primary" />
          <h2 className="text-base font-semibold">Quarantined Accounts</h2>
        </div>
        <p className="mb-4 text-xs text-muted-foreground">
          Accounts wiped by a Secondary Owner land here instead of being
          destroyed. Nothing has been deleted — restore returns the profile,
          credentials and every retained artifact exactly as they were.
        </p>

        {error && (
          <p className="mb-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        )}
        {restored && (
          <p className="mb-3 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 text-xs">
            Restored @{restored.replace(/^@/, "")}. They can sign in again.
          </p>
        )}

        {quarantined === undefined ? (
          <div className="space-y-2" aria-busy>
            {[0, 1].map((i) => (
              <div key={i} className="h-16 animate-pulse rounded-xl bg-muted" />
            ))}
          </div>
        ) : quarantined.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border py-10 text-center">
            <Archive className="size-6 text-muted-foreground" aria-hidden />
            <p className="text-sm font-medium">The trash is empty</p>
            <p className="text-xs text-muted-foreground">
              Quarantined accounts will appear here for recovery.
            </p>
          </div>
        ) : (
          <ul className="space-y-2">
            {quarantined.map((q) => (
              <li
                key={`${q.tag}-${q.quarantinedAt}`}
                className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card/60 p-3"
              >
                {q.image ? (
                  <img
                    src={q.image}
                    alt=""
                    className="size-10 shrink-0 rounded-full border border-border object-cover"
                  />
                ) : (
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-full border border-border bg-muted">
                    <UserX className="size-4 text-muted-foreground" aria-hidden />
                  </span>
                )}

                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">
                    {q.tag ?? "(untagged)"}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {q.email ?? "no email on file"}
                  </span>
                  <span className="mt-0.5 block text-[11px] text-muted-foreground/80">
                    Quarantined {timeAgo(q.quarantinedAt)} ago
                    {q.quarantinedByTag ? ` by ${q.quarantinedByTag}` : ""}
                    {q.reason ? ` · ${q.reason}` : ""}
                  </span>
                  {/* Proof that restore has something to bring back. */}
                  <span className="mt-0.5 block text-[11px] text-muted-foreground">
                    Retained: {q.retained.posts} drop{q.retained.posts === 1 ? "" : "s"}{", "}
                    {q.retained.messages} message{q.retained.messages === 1 ? "" : "s"}{", "}
                    {q.retained.burnNotes} note{q.retained.burnNotes === 1 ? "" : "s"}{", "}
                    {q.retained.voiceNotes} voice note{q.retained.voiceNotes === 1 ? "" : "s"}
                  </span>
                </span>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onRestore(q.tag ?? "")}
                    disabled={busy === q.tag || !q.tag}
                    className={cn(
                      "flex items-center gap-1.5 rounded-lg border border-primary/50 bg-primary/10 px-3 py-2 text-xs font-medium transition-colors",
                      "hover:bg-primary/20 disabled:opacity-40",
                    )}
                  >
                    <RotateCcw className="size-3.5" aria-hidden />
                    {busy === q.tag ? "Restoring…" : "Restore"}
                  </button>
                  <button
                    type="button"
                    data-fx="danger"
                    onClick={async () => {
                      if (confirm(`Purge @{q.tag ?? ""} permanently? This hard-deletes the profile, credentials, sessions, local storage and IndexedDB, and removes them from every directory, DM list and feed. Type the owner access PIN 0101 to execute.`)) {
                        setBusy(q.tag);
                        setError(null);
                        try {
                          await purge({ tag: q.tag!, pin: "0101" });
                          getFxEngine().play("danger");
                        } catch (e) {
                          setError(e instanceof Error ? e.message : "Purge failed.");
                          getFxEngine().play("danger");
                        } finally {
                          setBusy(null);
                        }
                      }
                    }}
                    disabled={busy === q.tag || !q.tag}
                    className={cn(
                      "flex items-center gap-1.5 rounded-lg border border-destructive/50 bg-destructive/10 px-3 py-2 text-xs font-medium transition-colors",
                      "hover:bg-destructive/20 disabled:opacity-40",
                    )}
                  >
                    <Trash2 className="size-3.5" aria-hidden />
                    {busy === q.tag ? "Purging…" : "Purge (0101)"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="glass rounded-2xl p-4 sm:p-5">
        <div className="mb-1 flex items-center gap-2">
          <ShieldAlert className="size-4 text-primary" />
          <h2 className="text-base font-semibold">How wipes resolve</h2>
        </div>
        <ul className="mt-2 space-y-1.5 text-xs text-muted-foreground">
          <li>
            • <strong className="text-foreground">Secondary Owner wipe</strong> →
            quarantined. Signed out, hidden from every directory, DM and feed.
            Recoverable here.
          </li>
          <li>
            • <strong className="text-foreground">Master Hellfire wipe</strong> →
            absolute purge. Permanently destroyed, including credentials, so the
            email and @tag are free to re-register.
          </li>
          <li>
            • <strong className="text-foreground">Self-delete</strong> → the same
            absolute purge, run by the account itself.
          </li>
        </ul>
      </section>
    </div>
  );
}