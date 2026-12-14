import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/convex/_generated/api";
import { useAction, useConvex } from "convex/react";
import { ArrowLeft, KeyRound, Loader2, Mail, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { useAuth } from "@/hooks/use-auth";
import { isValidEmailAddress } from "@/lib/auth-validation";
import { emailOtpErrorMessage } from "@/lib/email-otp";

/**
 * "Sign in with your A_ccount" — email + six-digit PIN.
 *
 * The normal way back into The Archive (and into every other app the owner
 * ships). Google, GitHub and an emailed code stay available beside it; a
 * forgotten PIN is reset with a code mailed to the same address, then the
 * person chooses a new PIN and is signed straight in.
 *
 * There is no sign-up here on purpose: an A_ccount can only be created inside
 * The Archive's own sign-up screen.
 */
type Step = "email" | "pin" | "reset-email" | "reset-code";

export function AAccountSignIn({
  onBack,
  onSignedIn,
}: {
  /** Return to the method chooser. */
  onBack: () => void;
  /** Run after the session is live (the parent routes into the app). */
  onSignedIn: () => Promise<void> | void;
}) {
  const { signIn } = useAuth();
  const convex = useConvex();
  const requestOtp = useAction(api.emailOtpSend.requestEmailOtp);
  const resetPin = useAction(api.accountAuth.resetPin);

  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [pin, setPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [code, setCode] = useState("");
  const [challengeId, setChallengeId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const address = email.trim().toLowerCase();

  const submitEmail = async () => {
    if (busy) return;
    if (!isValidEmailAddress(address)) {
      setError("Enter a valid email address, like you@example.com.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const status = await convex.query(api.accountAuth.status, { email: address });
      if (!status.exists) {
        setError(
          "This email has no A_ccount. Create one in The Archive first — no other app can make one.",
        );
        return;
      }
      setStep("pin");
    } catch {
      setError("Could not check that email. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  const submitPin = async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (busy) return;
    if (!/^\d{6}$/.test(pin)) {
      setError("Your PIN is exactly six digits.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await signIn("account-pin", { email: address, pin });
      await onSignedIn();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "That email or PIN is not correct. Try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  const sendResetCode = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const issued = await requestOtp({ email: address, mode: "signIn" });
      setChallengeId(issued.challengeId);
      setStep("reset-code");
      setNotice(
        "A six-digit code is on its way. It is valid for 15 minutes and works once.",
      );
    } catch (err) {
      setError(
        emailOtpErrorMessage(
          err,
          "Could not send the code. Check the address and try again.",
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  const submitReset = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!/^\d{6}$/.test(newPin)) {
      setError("Your new PIN is exactly six digits.");
      return;
    }
    if (newPin !== confirmPin) {
      setError("The two PINs do not match.");
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      setError("Enter the six-digit code from the e-mail.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await resetPin({ email: address, challengeId, code, pin: newPin });
      await signIn("account-pin", { email: address, pin: newPin });
      await onSignedIn();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "That code did not work. Request a new one and try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-w-0 space-y-4">
      <div className="space-y-1">
        <p className="flex items-center gap-2 text-sm font-semibold">
          <ShieldCheck className="size-4 text-primary" />
          Sign in with your A_ccount
        </p>
        <p className="text-sm text-muted-foreground">
          One login for The Archive and the owner&apos;s other apps. Enter the
          email on your A_ccount and its six-digit PIN.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="break-words rounded-lg bg-destructive/10 px-3 py-2 text-xs leading-5 text-destructive"
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="break-words rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-xs leading-5 text-foreground"
        >
          {notice}
        </div>
      )}

      {step === "email" && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submitEmail();
          }}
          className="space-y-3"
          noValidate
        >
          <div className="space-y-1.5">
            <label htmlFor="aaccount-email" className="text-xs font-medium">
              A_ccount email
            </label>
            <Input
              id="aaccount-email"
              name="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              placeholder="you@example.com"
              value={email}
              disabled={busy}
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>
          <Button type="submit" className="w-full justify-center gap-2" disabled={busy}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Mail className="size-4" />}
            Continue
          </Button>
          <p className="text-center text-[11px] leading-4 text-muted-foreground">
            No A_ccount yet? Create one in The Archive — this is the only app
            that makes them.
          </p>
        </form>
      )}

      {step === "pin" && (
        <form onSubmit={(event) => void submitPin(event)} className="space-y-3" noValidate>
          <div className="rounded-lg border border-border bg-muted/30 px-3 py-2">
            <p className="font-mono text-[11px] text-muted-foreground">
              {address}
            </p>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="aaccount-pin" className="text-xs font-medium">
              Six-digit PIN
            </label>
            <Input
              id="aaccount-pin"
              name="pin"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              pattern="\d{6}"
              maxLength={6}
              autoFocus
              value={pin}
              disabled={busy}
              onChange={(event) =>
                setPin(event.target.value.replace(/\D/g, "").slice(0, 6))
              }
              className="text-center font-mono text-lg tracking-[0.5em]"
            />
          </div>
          <Button type="submit" className="w-full justify-center gap-2" disabled={busy}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <KeyRound className="size-4" />}
            Sign in
          </Button>
          <button
            type="button"
            className="w-full text-center text-xs text-primary underline"
            onClick={() => {
              setError(null);
              setStep("reset-email");
            }}
          >
            I forgot my PIN
          </button>
        </form>
      )}

      {step === "reset-email" && (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            We will e-mail a six-digit code to{" "}
            <span className="font-mono text-foreground">{address}</span>. Enter
            it to choose a new PIN.
          </p>
          <Button
            type="button"
            className="w-full justify-center gap-2"
            disabled={busy}
            onClick={() => void sendResetCode()}
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Mail className="size-4" />}
            Send reset code
          </Button>
          <button
            type="button"
            className="w-full text-center text-xs text-muted-foreground underline"
            onClick={() => {
              setError(null);
              setStep("pin");
            }}
          >
            Back to the PIN
          </button>
        </div>
      )}

      {step === "reset-code" && (
        <form onSubmit={(event) => void submitReset(event)} className="space-y-3" noValidate>
          <div className="space-y-1.5">
            <label htmlFor="aaccount-code" className="text-xs font-medium">
              Six-digit code from the e-mail
            </label>
            <Input
              id="aaccount-code"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              disabled={busy}
              onChange={(event) =>
                setCode(event.target.value.replace(/\D/g, "").slice(0, 6))
              }
              className="text-center font-mono text-lg tracking-[0.5em]"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="aaccount-new-pin" className="text-xs font-medium">
              New six-digit PIN
            </label>
            <Input
              id="aaccount-new-pin"
              name="newPin"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              maxLength={6}
              value={newPin}
              disabled={busy}
              onChange={(event) =>
                setNewPin(event.target.value.replace(/\D/g, "").slice(0, 6))
              }
              className="text-center font-mono text-lg tracking-[0.5em]"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="aaccount-confirm-pin" className="text-xs font-medium">
              Confirm new PIN
            </label>
            <Input
              id="aaccount-confirm-pin"
              name="confirmPin"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              maxLength={6}
              value={confirmPin}
              disabled={busy}
              onChange={(event) =>
                setConfirmPin(event.target.value.replace(/\D/g, "").slice(0, 6))
              }
              className="text-center font-mono text-lg tracking-[0.5em]"
            />
          </div>
          <Button type="submit" className="w-full justify-center gap-2" disabled={busy}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <KeyRound className="size-4" />}
            Set new PIN and sign in
          </Button>
          <button
            type="button"
            className="w-full text-center text-xs text-muted-foreground underline"
            onClick={() => void sendResetCode()}
            disabled={busy}
          >
            Send the code again
          </button>
        </form>
      )}

      <button
        type="button"
        className="flex w-full items-center justify-center gap-1 text-center text-xs text-muted-foreground underline hover:text-primary"
        onClick={onBack}
      >
        <ArrowLeft className="size-3" />
        Use another way in
      </button>
    </div>
  );
}

export default AAccountSignIn;
