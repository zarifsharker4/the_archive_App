import { api } from "@/convex/_generated/api";
import { useBodyScrollLock } from "@/hooks/use-body-scroll-lock";
import { makePinHash, makePinLookup } from "@/lib/pin";
import { useMutation, useQuery } from "convex/react";
import { KeyRound, Loader2, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

/** Mandatory 4-digit login PIN setup.
 *
 * Dual authentication lets an account be reached by email (OTP) OR by its own
 * 4-digit PIN, so every account needs a PIN. Accounts that predate this feature
 * — including the Dungeon Master — have none, so this gate blocks the dashboard
 * until one is created.
 *
 * The modal is intentionally not dismissible: it is the only path into the app
 * for a PIN-less account. The single exception is an account with no email on
 * file, which cannot own a PIN-auth link at all; that case explains itself and
 * offers a way through so a @guest session is never trapped.
 */
export function LoginPinGate() {
  const status = useQuery(api.loginPin.loginPinStatus);
  const savePin = useMutation(api.loginPin.setLoginPin);

  const [pin, setPin] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [skipped, setSkipped] = useState(false);

  // Computed before the early returns so the scroll lock can be declared
  // unconditionally (hooks may not run after a conditional return).
  const visible =
    status !== undefined &&
    !status.hasPin &&
    !status.isAnonymous &&
    !(!status.canUsePin && skipped);

  useBodyScrollLock(visible);

  if (!visible) return null;

  const mismatch = confirm.length === 4 && confirm !== pin;
  const ready = pin.length === 4 && confirm === pin;

  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      await savePin({ pinHash: makePinHash(pin), lookup: makePinLookup(pin) });
      toast.success("Your 4-digit PIN is set", {
        description: "You can now sign in with this PIN or with your email.",
      });
      setPin("");
      setConfirm("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save that PIN.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-background/85 p-5 backdrop-blur-md">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="login-pin-title"
        className="glass scanlines w-[min(94vw,420px)] rounded-2xl p-6 text-center"
      >
        <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-full border border-primary/40 bg-primary/10">
          <KeyRound className="size-5 text-primary" />
        </div>

        <h2 id="login-pin-title" className="text-lg font-bold tracking-tight">
          Create Your 4-Digit PIN
        </h2>

        {status.canUsePin ? (
          <>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              Your account doesn't have a login PIN yet. Set one now to unlock
              instant PIN sign-in — from then on you can use{" "}
              <span className="text-foreground">either your email or this PIN</span>{" "}
              to get in.
            </p>

            <div className="mt-5 space-y-3">
              <input
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                inputMode="numeric"
                maxLength={4}
                autoFocus
                placeholder="••••"
                aria-label="New 4-digit PIN"
                className="w-full rounded-xl border border-border bg-input/60 px-3 py-3 text-center font-mono text-2xl tracking-[0.6em] outline-none focus:border-primary"
              />
              <input
                value={confirm}
                onChange={(e) => setConfirm(e.target.value.replace(/\D/g, "").slice(0, 4))}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void submit();
                  }
                }}
                inputMode="numeric"
                maxLength={4}
                placeholder="confirm"
                aria-label="Confirm 4-digit PIN"
                className="w-full rounded-xl border border-border bg-input/60 px-3 py-3 text-center font-mono text-lg tracking-[0.5em] outline-none focus:border-primary"
              />
            </div>

            {mismatch && (
              <p className="mt-2 font-mono text-[11px] text-destructive">
                The two entries don't match.
              </p>
            )}
            {error && (
              <p className="mt-2 font-mono text-[11px] text-destructive">{error}</p>
            )}

            <button
              type="button"
              disabled={!ready || busy}
              onClick={() => void submit()}
              className="glow-cyan mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              {busy ? (
                <>
                  <Loader2 className="size-4 animate-spin" /> Saving…
                </>
              ) : (
                <>
                  <ShieldCheck className="size-4" /> Save PIN &amp; continue
                </>
              )}
            </button>

            <p className="mt-3 font-mono text-[10px] text-muted-foreground">
              Only a salted hash is stored — the PIN never leaves this device in
              plaintext.
            </p>
          </>
        ) : (
          <>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              This session has no email on file, so a login PIN can't be attached
              yet. Add an email in Settings first — then this prompt will set your
              PIN.
            </p>
            <button
              type="button"
              onClick={() => setSkipped(true)}
              className="mt-5 w-full rounded-xl border border-border px-4 py-2.5 text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground"
            >
              Continue without a PIN
            </button>
          </>
        )}
      </div>
    </div>
  );
}
