import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { AlertTriangle, Flame, Loader2, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { makePinHash } from "@/lib/pin";

/**
 * Hellfire Account Wipe panel (Specification Section 3).
 *
 * Renders only for the Master Owner (@Zarif_Sarker). Requires the target tag
 * and the 4-digit Hellfire Wipe PIN, shows exactly what would be destroyed,
 * and demands the tag be typed back before the sweep runs.
 */
export function HellfirePanel() {
  const status = useQuery(api.hellfire.hellfireStatus);
  const preview = useQuery(api.hellfire.hellfirePreview, "skip");
  const setPin = useMutation(api.hellfire.setHellfirePin);
  const wipe = useAction(api.hellfire.hellfireWipe);

  const [newPin, setNewPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [tag, setTag] = useState("");
  const [pin, setPinValue] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);

  const armed = status?.configured === true;

  return (
    <section className="rounded-2xl border border-destructive/50 bg-destructive/5 p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold text-destructive">
        <Flame className="size-4" />
        Hellfire Account Wipe
        <span className="rounded-full bg-destructive/15 px-2 py-0.5 font-mono text-[10px] uppercase">
          god mode
        </span>
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Master Owner only. Permanently erases an account: profile, drops, DMs,
        ghost messages, community files, burn notes, voice notes, the social
        graph and every active session. There is no recovery.
      </p>

      {!armed ? (
        <div className="mt-4 space-y-2 rounded-xl border border-dashed border-border p-4">
          <p className="text-sm font-semibold">First-run: install the wipe PIN</p>
          <p className="text-xs text-muted-foreground">
            Choose a 4-digit Hellfire Wipe PIN. It is stored as a salted hash
            and cannot be changed afterwards.
          </p>
          <input
            value={newPin}
            onChange={(e) => setNewPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
            inputMode="numeric"
            placeholder="Hellfire Wipe PIN"
            aria-label="New Hellfire Wipe PIN"
            className="w-full rounded-lg border border-border bg-background px-3 py-2.5 font-mono text-sm outline-none focus:border-destructive"
          />
          <input
            value={confirmPin}
            onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
            inputMode="numeric"
            placeholder="Repeat to confirm"
            aria-label="Confirm Hellfire Wipe PIN"
            className="w-full rounded-lg border border-border bg-background px-3 py-2.5 font-mono text-sm outline-none focus:border-destructive"
          />
          <button
            type="button"
            disabled={busy || newPin.length !== 4 || newPin !== confirmPin}
            onClick={async () => {
              setBusy(true);
              try {
                await setPin({ pinHash: makePinHash(newPin) });
                setNewPin("");
                setConfirmPin("");
                toast.success("Hellfire Wipe PIN installed");
              } catch (err) {
                toast.error(err instanceof Error ? err.message : "Failed");
              } finally {
                setBusy(false);
              }
            }}
            className="w-full rounded-lg bg-destructive px-3 py-2.5 text-sm font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            {busy ? "Installing…" : "Install wipe PIN"}
          </button>
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          <div>
            <label className="text-xs font-semibold">Account Tag / Username</label>
            <input
              value={tag}
              onChange={(e) => {
                setTag(e.target.value);
                setTyped("");
              }}
              placeholder="@target"
              aria-label="Target account tag"
              className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2.5 font-mono text-sm outline-none focus:border-destructive"
            />
          </div>

          <div>
            <label className="text-xs font-semibold">Hellfire Wipe PIN</label>
            <input
              value={pin}
              onChange={(e) => setPinValue(e.target.value.replace(/\D/g, "").slice(0, 4))}
              inputMode="numeric"
              placeholder="••••"
              aria-label="Hellfire Wipe PIN"
              className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2.5 text-center font-mono text-sm tracking-widest outline-none focus:border-destructive"
            />
          </div>

          {/* Typed confirmation — the operator must retype the target tag */}
          <div>
            <label className="text-xs font-semibold">
              Type <span className="font-mono text-destructive">{tag}</span> to
              arm the wipe
            </label>
            <input
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={tag || "target tag"}
              aria-label="Confirm target tag"
              className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2.5 font-mono text-sm outline-none focus:border-destructive"
            />
          </div>

          <button
            type="button"
            disabled={busy || !tag.trim() || pin.length !== 4 || typed !== tag.trim()}
            onClick={async () => {
              setBusy(true);
              try {
                const report = await wipe({ tag: tag.trim(), pin });
                toast.success(`${report.targetTag} has been wiped`, {
                  description: [
                    `${report.posts} drops`,
                    `${report.messages} messages`,
                    `${report.sessions} sessions terminated`,
                    "credentials destroyed",
                  ].join(" · "),
                });
                setTag("");
                setPinValue("");
                setTyped("");
              } catch (err) {
                toast.error(
                  err instanceof Error ? err.message : "Wipe failed",
                );
              } finally {
                setBusy(false);
              }
            }}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-destructive px-3 py-3 text-sm font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            {busy ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <ShieldAlert className="size-4" />
            )}
            {busy ? "Wiping…" : "Hellfire wipe this account"}
          </button>

          <p className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
            <AlertTriangle className="mt-0.5 size-3 shrink-0" />
            The target is force-logged-out and their sessions terminated
            immediately. Recovery is impossible.
          </p>
        </div>
      )}
    </section>
  );
}

/** Read-only pre-flight preview of what a wipe would destroy. */
export function HellfirePreview({ tag }: { tag: string }) {
  const report = useQuery(
    api.hellfire.hellfirePreview,
    tag.trim() ? { tag: tag.trim() } : "skip",
  );
  if (!tag.trim()) return null;

  if (report === undefined) {
    return (
      <p className="mt-2 font-mono text-[11px] text-muted-foreground">
        <Loader2 className="size-3 animate-spin" /> scanning…
      </p>
    );
  }
  if (!report) return null;

  const rows = [
    ["Drops", report.posts],
    ["Messages", report.messages],
    ["Ghost messages", report.ghostMessages],
    ["Community files", report.communityFiles],
    ["Burn notes", report.burnNotes],
    ["Voice notes", report.voiceNotes],
    ["Social edges", report.follows],
    ["Push subscriptions", report.pushSubscriptions],
    ["Live sessions", report.sessions],
  ] as const;

  return (
    <div className="mt-2 rounded-xl border border-destructive/40 bg-background/60 p-3">
      <p className="text-xs font-bold text-destructive">
        Would destroy for {report.targetTag}
      </p>
      <ul className="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-1">
        {rows.map(([label, n]) => (
          <li
            key={label}
            className="flex justify-between font-mono text-[11px] text-muted-foreground"
          >
            <span>{label}</span>
            <span className="text-foreground">{n}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}