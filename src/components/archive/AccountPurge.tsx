import { useAction, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { ShieldAlert, Trash2, Undo2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useAuthActions } from "@convex-dev/auth/react";
import { getFxEngine } from "@/lib/audio-fx";
import { purgeEverything } from "@/lib/purge";

/**
 * Co-Owner Wipe (Section 3) + User Self-Delete (Section 1).
 *
 * Two very different powers, deliberately kept in separate components so the
 * blast radius is obvious in the UI:
 *
 *   - `CoOwnerWipePanel` — Master *and* Secondary Owners. This is a
 *     **quarantine**: the target is signed out and hidden everywhere, but
 *     nothing is destroyed, and the Master can restore it from the Quarantined
 *     Accounts dashboard.
 *   - `SelfDeleteCard` — any account deleting itself. This is the **absolute
 *     purge**: everything is destroyed, including the auth identity, which frees
 *     the email and @tag to be registered again.
 */

/** Secondary Owner / Master "wipe" — reversible, lands in the Master's trash. */
export function CoOwnerWipePanel() {
  const authority = useQuery(api.hellfire.wipeAuthority);
  const quarantine = useAction(api.hellfire.quarantineAccount);

  const [tag, setTag] = useState("");
  const [pin, setPin] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  // `undefined` = still loading; `null` = this account has no co-owner rights,
  // in which case the panel must not render at all.
  if (authority === undefined || authority === null) return null;

  const pinLabel = authority.isMaster ? "Hellfire Wipe PIN" : "Owner Access PIN";

  const run = async () => {
    setBusy(true);
    try {
      const record = await quarantine({ tag, pin, reason: reason || undefined });
      toast.success(
        `${record.tag ?? tag} quarantined`,
        {
          description: "Signed out and hidden everywhere. The Dungeon Master can restore it.",
        },
      );
      getFxEngine().play("switch");
      setTag("");
      setPin("");
      setReason("");
    } catch (e) {
      const message = e instanceof Error ? e.message : "Wipe failed";
      toast.error(message);
      getFxEngine().play("danger");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className="rounded-2xl border border-[var(--neon-2)]/45 bg-[color-mix(in_oklab,var(--neon-2)_6%,transparent)] p-4 sm:p-5"
      aria-label="Co-owner account wipe"
    >
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <ShieldAlert className="size-4 text-[var(--neon-2)]" />
        Demogorgon Consumed This Tag — Erased into The Upside Down
        <span className="rounded-full bg-[color-mix(in_oklab,var(--neon-2)_18%,transparent)] px-2 py-0.5 font-mono text-[10px] uppercase">
          {authority.isMaster ? "master" : "co-owner"}
        </span>
      </h2>
      <p className="mt-1 mb-4 text-xs text-muted-foreground">
        Quarantines a target: every session is terminated and they disappear from
        all directories, Cerebro threads, feeds and follow graphs. <strong>Nothing is
        destroyed</strong> — the Dungeon Master can restore the account and its
        data from the Quarantined Accounts dashboard.
      </p>

      <div className="grid gap-2 sm:grid-cols-2">
        <input
          value={tag}
          onChange={(e) => setTag(e.target.value)}
          placeholder="@target_tag"
          aria-label="Target account tag"
          className="rounded-lg border border-border bg-input px-3 py-2 text-sm outline-none focus:border-primary/60"
        />
        <input
          value={pin}
          onChange={(e) => setPin(e.target.value)}
          placeholder={pinLabel}
          aria-label={pinLabel}
          inputMode="numeric"
          maxLength={4}
          className="rounded-lg border border-border bg-input px-3 py-2 text-sm outline-none focus:border-primary/60"
        />
      </div>
      <input
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Reason (optional, stored with the quarantine)"
        aria-label="Reason"
        className="mt-2 w-full rounded-lg border border-border bg-input px-3 py-2 text-sm outline-none focus:border-primary/60"
      />

      <button
        type="button"
        data-fx="danger"
        onClick={run}
        disabled={busy || !tag.trim() || pin.length !== 4}
        className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-[var(--neon-2)]/60 bg-[color-mix(in_oklab,var(--neon-2)_14%,transparent)] px-4 py-2.5 text-sm font-semibold transition-colors hover:bg-[color-mix(in_oklab,var(--neon-2)_24%,transparent)] disabled:opacity-40"
      >
        <Trash2 className="size-4" />
        {busy ? "Quarantining…" : "Erase into the Void (reversible)"}
      </button>
      {!authority.canRestore && (
        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <Undo2 className="size-3" />
          Restoration: Exclusive for Dungeon Master.
        </p>
      )}
    </section>
  );
}

/**
 * Self-delete — the absolute purge.
 *
 * Irreversible, so it demands the user type their own tag back before it will
 * arm. On success we destroy this device's local data and sign out, which is
 * what makes the identity re-registerable and the browser start clean.
 */
export function SelfDeleteCard({ tag }: { tag: string | null | undefined }) {
  const deleteAccount = useAction(api.hellfire.deleteMyAccount);
  const { signOut } = useAuthActions();
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);

  const armed = !!tag && confirm.trim() === tag;

  const run = async () => {
    setBusy(true);
    try {
      await deleteAccount({});
      getFxEngine().play("danger");
      await purgeEverything();
      await signOut().catch(() => undefined);
      window.location.assign("/");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not delete the account");
      setBusy(false);
    }
  };

  return (
    <section
      className="rounded-2xl border border-destructive/50 bg-destructive/5 p-4 sm:p-5"
      aria-label="Delete my account"
    >
      <h2 className="flex items-center gap-2 text-base font-semibold text-destructive">
        <Trash2 className="size-4" />
        Delete My Account
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Permanently destroys your profile, avatar, credentials, drops, messages,
        notes and keys — on the server and on this device. Your email and @tag
        are released so you can register again from scratch. This cannot be
        undone by anyone, including the Dungeon Master.
      </p>

      <input
        value={confirm}
        onChange={(e) => setConfirm(e.target.value)}
        placeholder={tag ? `Type ${tag} to confirm` : "Claim a @tag first"}
        aria-label="Type your tag to confirm deletion"
        disabled={!tag}
        className="mt-3 w-full rounded-lg border border-border bg-input px-3 py-2 text-sm outline-none focus:border-destructive/60 disabled:opacity-50"
      />

      <button
        type="button"
        data-fx="danger"
        onClick={run}
        disabled={!armed || busy}
        className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-destructive/60 bg-destructive/15 px-4 py-2.5 text-sm font-semibold text-destructive transition-colors hover:bg-destructive/25 disabled:opacity-40"
      >
        <Trash2 className="size-4" />
        {busy ? "Deleting everything…" : "Permanently Delete Everything"}
      </button>
    </section>
  );
}