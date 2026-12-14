import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { api } from "@/convex/_generated/api";
import { useAction, useMutation, useQuery } from "convex/react";
import { KeyRound, Loader2, LogOut, ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/hooks/use-auth";
import { isValidEmailAddress } from "@/lib/auth-validation";

/**
 * The mandatory A_ccount PIN screen.
 *
 * It sits in front of every signed-in, non-guest surface: a person who has just
 * made an A_ccount — or who has signed in with Google, GitHub, a password or an
 * emailed code on an older account — must set a six-digit PIN before the app
 * opens. There is no skip button. Guest sessions never see it, and a visitor
 * who is signed out never sees it either.
 *
 * The PIN is hashed with bcrypt on the server (`accountAuth.setPin`); the
 * browser sends the six digits once and keeps nothing.
 */

function PinField({
  id,
  label,
  value,
  onChange,
  disabled,
  autoFocus,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  autoFocus?: boolean;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-xs font-medium">
        {label}
      </label>
      <Input
        id={id}
        name={id}
        type="password"
        inputMode="numeric"
        autoComplete="off"
        pattern="\d{6}"
        maxLength={6}
        placeholder="••••••"
        value={value}
        autoFocus={autoFocus}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value.replace(/\D/g, "").slice(0, 6))}
        className="text-center font-mono text-lg tracking-[0.5em]"
      />
    </div>
  );
}

export function AAccountPinGate({ children }: { children: React.ReactNode }) {
  const { user, signOut } = useAuth();
  const status = useQuery(api.accountAuth.myAccount, {});
  const ensureMine = useMutation(api.accountAuth.ensureMine);
  const savePin = useAction(api.accountAuth.setPin);

  const [email, setEmail] = useState("");
  const [pin, setPin] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const linked = useRef(false);

  const needsPin = status?.needsPin === true;
  const hasEmail = !!status?.email;
  const emailValue = email || status?.email || "";

  // Make sure the A_ccount record exists and this session's proof is linked to
  // it. Runs once; a failure (for example the email already belongs to another
  // Archive account) is shown rather than silently ignored.
  useEffect(() => {
    if (!needsPin || status?.hasAccount || linked.current) return;
    linked.current = true;
    void ensureMine({}).catch((err: unknown) => {
      linked.current = false;
      setError(
        err instanceof Error
          ? err.message
          : "Could not prepare your A_ccount. Try again.",
      );
    });
  }, [needsPin, status?.hasAccount, ensureMine]);

  if (!status || status.needsPin !== true) return <>{children}</>;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const address = emailValue.trim().toLowerCase();
    if (!isValidEmailAddress(address)) {
      setError("Enter a valid email address for your A_ccount.");
      return;
    }
    if (!/^\d{6}$/.test(pin)) {
      setError("Your PIN is exactly six digits.");
      return;
    }
    if (pin !== confirm) {
      setError("The two PINs do not match.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await savePin({ pin, email: address });
      // `myAccount` re-runs for this session, so the gate opens by itself.
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not save your PIN. Try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-background p-5">
      <div className="bg-grid pointer-events-none absolute inset-0 opacity-60" />
      <div className="pointer-events-none absolute -top-40 left-1/2 h-96 w-[46rem] max-w-none -translate-x-1/2 rounded-full bg-primary/12 blur-[130px]" />

      <Card className="glass scanlines relative w-full max-w-[400px] rounded-2xl border">
        <CardHeader className="flex flex-row items-center gap-3 border-b px-4 py-4">
          <span className="flex size-9 items-center justify-center rounded-xl border border-primary/30 bg-primary/10 text-primary">
            <ShieldCheck className="size-4" />
          </span>
          <div className="min-w-0">
            <CardTitle className="text-base font-semibold tracking-tight">
              Create your PIN
            </CardTitle>
            <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              a_ccount · one login for every app
            </p>
          </div>
        </CardHeader>
        <CardContent className="space-y-4 px-4 py-5">
          <p className="text-xs leading-5 text-muted-foreground">
            Your A_ccount needs a six-digit PIN. You will use it to sign in
            here and in the owner&apos;s other apps. It is stored hashed — no
            one, including the app, can read it back.
          </p>

          {error && (
            <div
              role="alert"
              className="rounded-lg bg-destructive/10 px-3 py-2 text-xs leading-5 text-destructive"
            >
              {error}
            </div>
          )}

          <form onSubmit={submit} className="space-y-3" noValidate>
            {!hasEmail && (
              <div className="space-y-1.5">
                <label htmlFor="gate-email" className="text-xs font-medium">
                  Email address
                </label>
                <Input
                  id="gate-email"
                  name="email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={emailValue}
                  disabled={busy}
                  onChange={(event) => setEmail(event.target.value)}
                />
                <p className="text-[11px] leading-4 text-muted-foreground">
                  This account has no email yet. Your A_ccount is keyed by it.
                </p>
              </div>
            )}

            <PinField
              id="gate-pin"
              label="Six-digit PIN"
              value={pin}
              onChange={setPin}
              disabled={busy}
              autoFocus
            />
            <PinField
              id="gate-pin-confirm"
              label="Confirm PIN"
              value={confirm}
              onChange={setConfirm}
              disabled={busy}
            />

            <Button
              type="submit"
              className="w-full justify-center gap-2"
              disabled={busy}
              aria-busy={busy || undefined}
            >
              {busy ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <KeyRound className="size-4" />
              )}
              Save PIN and enter
            </Button>
          </form>

          <div className="flex items-center justify-between gap-2 border-t pt-3">
            <p className="text-[11px] leading-4 text-muted-foreground">
              Signed in as{" "}
              <span className="font-mono text-foreground">
                {user?.tag ?? status.email ?? "this account"}
              </span>
            </p>
            <button
              type="button"
              className="flex items-center gap-1 text-[11px] text-muted-foreground underline hover:text-primary"
              onClick={() => void signOut()}
            >
              <LogOut className="size-3" />
              Sign out
            </button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export default AAccountPinGate;
