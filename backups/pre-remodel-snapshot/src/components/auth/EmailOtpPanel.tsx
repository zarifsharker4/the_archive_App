import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSlot,
} from "@/components/ui/input-otp";
import { api } from "@/convex/_generated/api";
import { useAction } from "convex/react";
import {
  ArrowLeft,
  KeyRound,
  Loader2,
  Mail,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { isValidEmailAddress } from "@/lib/auth-validation";
import {
  EMAIL_OTP_CODE_LENGTH,
  EMAIL_OTP_EXPIRES_MINUTES,
  EMAIL_OTP_RESEND_SECONDS,
  emailOtpErrorMessage,
  formatOtpClock,
  isCompleteOtpCode,
  normalizeOtpEmail,
  sanitizeOtpCode,
  secondsUntil,
} from "@/lib/email-otp";

type Flow = "signIn" | "signUp";

interface EmailOtpPanelProps {
  /** Which screen asked for the code — it only changes the copy and badge. */
  flow: Flow;
  /** A session exchange from the parent is already in flight. */
  busy: boolean;
  /**
   * Exchange a verified code for a session.
   *
   * Returns `null` on success (the parent routes away) or a sentence to show
   * when the exchange was refused.
   */
  onVerify: (credentials: {
    email: string;
    challengeId: string;
    code: string;
  }) => Promise<string | null>;
  /** Leave the OTP screen for the method chooser. */
  onBack: () => void;
}

/** One issued challenge, as the panel needs it. */
interface Challenge {
  challengeId: string;
  email: string;
  expiresAt: number;
  resendCooldownSeconds: number;
}

/**
 * The Archive's e-mail OTP screen.
 *
 * Three things happen here, in order, and nothing else:
 *   1. the visitor confirms an address and asks for a 6-digit code;
 *   2. the sender action mails it with the dark-retro template (the code itself
 *      is generated, hashed and stored server-side — the browser never sees a
 *      second copy);
 *   3. the visitor types the code, and the parent turns it into a session.
 *
 * The resend cooldown and the expiry clock are driven by the server's numbers,
 * so a reload cannot skip a wait and an expired code is retired on both sides.
 */
export function EmailOtpPanel({
  flow,
  busy,
  onVerify,
  onBack,
}: EmailOtpPanelProps) {
  const requestOtp = useAction(api.emailOtpSend.requestEmailOtp);

  const [email, setEmail] = useState("");
  const [stage, setStage] = useState<"email" | "code">("email");
  const [code, setCode] = useState("");
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  // One clock for both countdowns; it only runs while a code is on screen.
  useEffect(() => {
    if (stage !== "code") return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [stage]);

  const resendIn = secondsUntil(cooldownUntil, now);
  const expiresIn = secondsUntil(challenge?.expiresAt ?? null, now);
  const expired = stage === "code" && !!challenge && expiresIn <= 0;
  const working = busy || sending || verifying;

  /** Ask the sender action for a code for the address in the field. */
  const sendCode = async () => {
    if (working) return;
    const normalized = normalizeOtpEmail(email);
    if (!normalized) {
      setError("Enter your email address first.");
      return;
    }
    if (!isValidEmailAddress(normalized)) {
      setError("Enter a valid email address, like you@example.com.");
      return;
    }

    setSending(true);
    setError(null);
    try {
      const result = await requestOtp({ email: normalized, mode: flow });
      const issuedAt = Date.now();
      setEmail(normalized);
      setChallenge({
        challengeId: result.challengeId,
        email: result.email,
        expiresAt: result.expiresAt,
        resendCooldownSeconds:
          result.resendCooldownSeconds || EMAIL_OTP_RESEND_SECONDS,
      });
      setCooldownUntil(
        issuedAt +
          (result.resendCooldownSeconds || EMAIL_OTP_RESEND_SECONDS) * 1000,
      );
      setNow(issuedAt);
      setCode("");
      setStage("code");
      toast.success("E-mail OTP sent", {
        description: `Check ${normalized} for your ${EMAIL_OTP_CODE_LENGTH}-digit code.`,
      });
    } catch (err) {
      setError(
        emailOtpErrorMessage(
          err,
          "Could not send the code. Check your connection and try again.",
        ),
      );
    } finally {
      setSending(false);
    }
  };

  /** Submit the typed code to the parent, which mints the session. */
  const verifyCode = async () => {
    if (!challenge || working) return;
    const typed = sanitizeOtpCode(code);
    if (!isCompleteOtpCode(typed)) {
      setError(`Enter the ${EMAIL_OTP_CODE_LENGTH}-digit code from the e-mail.`);
      return;
    }
    if (expired) {
      setError("That code has expired. Send a new one.");
      return;
    }

    setVerifying(true);
    setError(null);
    try {
      const problem = await onVerify({
        email: challenge.email,
        challengeId: challenge.challengeId,
        code: typed,
      });
      if (problem) setError(problem);
    } catch (err) {
      setError(
        emailOtpErrorMessage(err, "Could not verify that code. Try again."),
      );
    } finally {
      setVerifying(false);
    }
  };

  /** Return to the address step without dropping the cooldown. */
  const changeEmail = () => {
    setStage("email");
    setCode("");
    setChallenge(null);
    setError(null);
  };

  return (
    <div className="min-w-0 space-y-4">
      <div className="min-w-0 space-y-1">
        <p className="text-sm font-semibold">
          {flow === "signUp"
            ? "Create an account with e-mail OTP"
            : "Sign in with e-mail OTP"}
        </p>
        <p className="text-sm leading-6 text-muted-foreground">
          {flow === "signUp"
            ? `We e-mail a ${EMAIL_OTP_CODE_LENGTH}-digit code to your inbox. Once it is verified, you claim your @tag.`
            : `We e-mail a ${EMAIL_OTP_CODE_LENGTH}-digit code to your inbox. Codes expire after ${EMAIL_OTP_EXPIRES_MINUTES} minutes and work once.`}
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

      {stage === "email" ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void sendCode();
          }}
          className="min-w-0 space-y-3"
          noValidate
        >
          <div className="min-w-0 space-y-1.5">
            <label
              htmlFor="auth-otp-email"
              className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground"
            >
              email
            </label>
            <Input
              id="auth-otp-email"
              name="email"
              type="email"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                setError(null);
              }}
              placeholder="you@example.com"
              autoFocus
              autoComplete="email"
              inputMode="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              className="min-w-0 font-mono text-sm"
            />
            <p className="text-[11px] leading-5 text-muted-foreground">
              The code goes to this inbox only. If the address is new, the
              account is created after the code checks out.
            </p>
          </div>

          <Button
            type="submit"
            className="w-full justify-center gap-2"
            disabled={working}
            aria-busy={sending || undefined}
          >
            {sending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Mail className="h-4 w-4" />
            )}
            {sending ? "Sending code…" : "Send OTP code"}
          </Button>

          <button
            type="button"
            className="w-full text-center text-xs text-muted-foreground underline hover:text-primary"
            onClick={onBack}
          >
            ← back to all options
          </button>
        </form>
      ) : (
        <div className="min-w-0 space-y-4">
          <p className="break-all text-xs leading-5 text-muted-foreground">
            Code sent to{" "}
            <span className="font-mono text-foreground">{challenge?.email}</span>
            . It expires in{" "}
            <span className="font-mono text-foreground">
              {EMAIL_OTP_EXPIRES_MINUTES} minutes
            </span>
            .
          </p>

          <div
            role="group"
            aria-label="E-mail verification code"
            className="flex w-full min-w-0 justify-center"
          >
            <InputOTP
              maxLength={EMAIL_OTP_CODE_LENGTH}
              value={code}
              onChange={(value) => {
                setCode(sanitizeOtpCode(value));
                setError(null);
              }}
              disabled={working}
              containerClassName="justify-center"
              aria-label={`${EMAIL_OTP_CODE_LENGTH}-digit e-mail code`}
            >
              <InputOTPGroup>
                {Array.from({ length: EMAIL_OTP_CODE_LENGTH }, (_, index) => (
                  <InputOTPSlot
                    key={index}
                    index={index}
                    className="h-11 w-10 text-base sm:h-12 sm:w-11"
                  />
                ))}
              </InputOTPGroup>
            </InputOTP>
          </div>

          <div
            role="timer"
            aria-live="off"
            className="flex items-center justify-center gap-2 font-mono text-[11px] text-muted-foreground"
          >
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-primary" />
            {expired ? (
              <span className="text-destructive">
                This code has expired — send a new one.
              </span>
            ) : (
              <span>
                expires in{" "}
                <span className="tabular-nums text-primary">
                  {formatOtpClock(expiresIn)}
                </span>
              </span>
            )}
          </div>

          <div className="grid gap-2">
            <Button
              type="button"
              className="w-full justify-center gap-2"
              disabled={working || expired || !isCompleteOtpCode(code)}
              aria-busy={verifying || undefined}
              onClick={() => void verifyCode()}
            >
              {verifying ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <KeyRound className="h-4 w-4" />
              )}
              {flow === "signUp" ? "Verify & create account" : "Verify & sign in"}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="w-full justify-center gap-2"
              disabled={working || resendIn > 0}
              onClick={() => void sendCode()}
            >
              {sending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="h-4 w-4" />
              )}
              {resendIn > 0
                ? `Resend in ${resendIn}s`
                : sending
                  ? "Sending…"
                  : "Resend code"}
            </Button>
          </div>

          <div className="flex items-center justify-between gap-2 text-xs">
            <button
              type="button"
              className="text-muted-foreground underline hover:text-primary disabled:opacity-50"
              disabled={working}
              onClick={changeEmail}
            >
              <ArrowLeft className="mr-1 inline h-3 w-3" />
              change e-mail
            </button>
            <button
              type="button"
              className="text-muted-foreground underline hover:text-primary disabled:opacity-50"
              disabled={working}
              onClick={onBack}
            >
              other sign-in options
            </button>
          </div>

          <p className="text-[11px] leading-5 text-muted-foreground">
            Never share this code. The Archive will never ask you for it.
          </p>
        </div>
      )}
    </div>
  );
}
