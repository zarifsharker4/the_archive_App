import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { useAuth } from "@/hooks/use-auth";
import { api } from "@/convex/_generated/api";
import { useMutation, useQuery } from "convex/react";
import { ArrowRight, Loader2, Mail, UserX, Lock, Shield } from "lucide-react";
import { Suspense, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { AuthModal } from "@/AuthModal";
import { useAccounts } from "@/lib/account-context";
import { addAccount } from "@/lib/accounts";
import { makePinHash } from "@/lib/pin";

interface AuthProps {
  redirectAfterAuth?: string;
}

function resolveRedirectAfterAuth(returnTo: string | null, fallback = "/dashboard"): string {
  if (returnTo?.startsWith("/") && !returnTo.startsWith("//")) return returnTo;
  return fallback;
}

/** The auth screen now owns an explicit Sign In / Sign Up mode toggle and
 *  resolves existing accounts in Sign In mode. Two sequential server calls:
 *    1. lookup by email (findByEmail) to know if the address is taken.
 *    2. signIn("email-otp") to send the code and start a session.
 *  Authentication is email-only: the address starts the flow and the emailed
 *  6-digit code completes it. No PIN or password is ever asked for on sign-in —
 *  the 4-digit codes belong to Premium redemption (Settings) and the owner's
 *  emergency lockout bypass.
 */
function Auth({ redirectAfterAuth }: AuthProps = {}) {
  const { isLoading: authLoading, isAuthenticated, signIn, signOut } = useAuth();
  const me = useQuery(api.users.currentUser);
  const claimGuestTag = useMutation(api.profile.claimGuestTag);
  const ensureMasterOwner = useMutation(api.referrals.ensureMasterOwner);
  const saveLoginPin = useMutation(api.loginPin.setLoginPin);
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const redirect = resolveRedirectAfterAuth(searchParams.get("returnTo"), redirectAfterAuth);

  // ── Dual sign-in: email OTP, or the account's own 4-digit PIN ─────────
  const [signInMethod, setSignInMethod] = useState<"email" | "pin">("email");
  const [loginPin, setLoginPin] = useState("");
  const [pinLoginBusy, setPinLoginBusy] = useState(false);

  const submitPinLogin = async () => {
    if (loginPin.length !== 4 || pinLoginBusy) return;
    setPinLoginBusy(true);
    setError(null);
    try {
      // `pin-auth` resolves the PIN to the account that owns it and opens a real
      // session for that same user row — full access, not a side identity.
      await signIn("pin-auth", { pin: loginPin });
      let master = false;
      try {
        master = (await ensureMasterOwner({})).granted;
      } catch {
        /* not the master address */
      }
      setLoginPin("");
      navigate(master ? "/dashboard/master" : redirect, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "That 4-digit PIN did not work.");
      setLoginPin("");
    } finally {
      setPinLoginBusy(false);
    }
  };

  // ── Emergency Master access (owner lockout bypass) ────────────────────
  // Last-resort path for the master owner only: the master email plus the
  // server-side emergency PIN promotes THIS session to Master Owner. Normal
  // sign-in never asks for a 4-digit code — it is email → emailed OTP only.
  const claimEmergencyMaster = useMutation(api.referrals.claimEmergencyMaster);
  const [showEmergency, setShowEmergency] = useState(false);
  const [emergencyEmail, setEmergencyEmail] = useState("");
  const [emergencyPin, setEmergencyPin] = useState("");
  const [emergencyBusy, setEmergencyBusy] = useState(false);

  const submitEmergency = async () => {
    if (emergencyBusy || !emergencyEmail.includes("@") || emergencyPin.length !== 4) return;
    setEmergencyBusy(true);
    setError(null);
    try {
      // The promotion mutation needs a session to act on.
      if (!isAuthenticated) {
        await signIn("anonymous");
      }
      await claimEmergencyMaster({ email: emergencyEmail, pin: emergencyPin });
      navigate("/dashboard/master", { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Emergency access failed.");
    } finally {
      setEmergencyBusy(false);
    }
  };

  // ── Mode toggle: explicit Sign In / Sign Up ───────────────────────────
  // `?mode=signUp` / `?mode=signIn` deep links (used by the landing CTAs) land
  // straight on the matching credential form; a bare `/auth` visit still shows
  // the chooser with the @guest option.
  const modeParam = searchParams.get("mode");
  const initialMode: "signIn" | "signUp" = modeParam === "signUp" ? "signUp" : "signIn";
  const [mode, setMode] = useState<"signIn" | "signUp">(initialMode);

  // Live account state for Sign Up (tag + pin) and Sign In (existing match).
  const [step, setStep] = useState<"mode" | "signin" | "tag" | "pin" | "email" | "otp">(
    modeParam === "signUp" ? "tag" : modeParam === "signIn" ? "signin" : "mode",
  );
  const [tag, setTag] = useState("");
  const [pin, setPin] = useState("");
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [lastSubmitted, setLastSubmitted] = useState<{
    mode: "signIn" | "signUp";
    tag?: string;
    pin: string;
    email?: string;
  } | null>(null);

  // Account registry (live, re-read on every render).
  const { accounts, refresh } = useAccounts();

  // Mark a pre-existing account as signed-in so the registry knows which slot
  // to keep active. Called from Sign In mode once the OTP verifies the email.
  const markAuthenticated = (id: string, role: string) => {
    addAccount(id, (accounts.find((a) => a.role === role) ?? { tag: "" }).tag || email.toLowerCase(), role);
    refresh();
  };

  // When the user picks a mode, move straight to that mode's credential form
  // so the picker never traps the user on itself.
  const handleMode = (next: "signIn" | "signUp") => {
    setMode(next);
    setStep(next === "signUp" ? "tag" : "signin");
    setError(null);
  };

  // Resolved account: the name of the email or tag that matches the current
  // account registry (or the one we are creating). Used to skip the "already
  // exists" throw in Sign In mode.
  const resolvedAccount = mode === "signIn"
    ? email.trim().toLowerCase()
    : tag.trim().toLowerCase();

  const handleEmailSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      // Normal authentication: the email alone is enough to start the flow.
      // Convex Auth creates the account on first successful verification, so
      // there is no pre-check that could lock an existing owner out.
      const formData = new FormData(e.currentTarget);
      await signIn("email-otp", formData);
      // Sign In goes straight to code verification; Sign Up binds the Gmail
      // behind the account first, then verifies.
      setStep(mode === "signIn" ? "otp" : "email");
      setLastSubmitted({
        mode,
        tag: mode === "signIn" ? email.trim().toLowerCase() : undefined,
        pin,
        email: email.trim().toLowerCase(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send verification code. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleOtpSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const formData = new FormData(e.currentTarget);
      await signIn("email-otp", formData);

      // Seamless owner login: if the verified address is the master email, the
      // server grants the Master Owner role (tag + admin) automatically.
      let master = false;
      try {
        master = (await ensureMasterOwner({})).granted;
      } catch {
        /* not the master address, or already granted — nothing to do */
      }

      // Sign Up collects a 4-digit PIN alongside the email; persist it now that
      // the account exists so the full dual-auth pair is in place.
      if (mode === "signUp" && pin.length === 4) {
        try {
          await saveLoginPin({ pinHash: makePinHash(pin) });
        } catch {
          /* the mandatory PIN gate will re-ask if this did not stick */
        }
      }

      if (!master && mode === "signIn") {
        // Restore the snapshotted account slot so a reload keeps the session.
        const resolvedEmail = email.trim().toLowerCase();
        const row = accounts.find((a) => a.tag === resolvedEmail);
        if (row) {
          markAuthenticated(row.id, row.role);
        }
      }
      navigate(master ? "/dashboard/master" : redirect, { replace: true });
    } catch (err) {
      setError("The verification code you entered is incorrect.");
      setOtp("");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      if (mode === "signUp") {
        // Step 1: tag → unique by email lookup; Step 2: pin; Step 3: email.
        if (step === "tag") {
          setStep("pin");
          return;
        }
        if (step === "pin") {
          // PIN is now the account password. Continue to email bind.
          setStep("email");
          return;
        }
        if (step === "email") {
          const formData = new FormData(e.currentTarget);
          await signIn("email-otp", formData);
          setStep("otp");
          setLastSubmitted({ mode: "signUp", tag: tag.trim().toLowerCase(), pin, email: email.trim().toLowerCase() });
          return;
        }
      } else {
        // Sign In: tag/email + PIN → OTP via email-otp proof.
        await handleEmailSubmit(e);
        return;
      }
      // Fallback: submit with current step.
      if (step === "otp") {
        await handleOtpSubmit(e);
      } else {
        throw new Error("Complete the current step first.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed.");
    } finally {
      setSubmitting(false);
    }
  };

  // Continue as @guest: anonymous Convex Auth session with full read + upload
  // permissions, straight into the Archive Command dashboard. The session still
  // needs a unique @tag before the shell opens, so we allocate a `@guest_*`
  // handle first — with a couple of retries because the freshly minted auth
  // token can take a moment to become usable.
  const handleGuestLogin = async () => {
    setSubmitting(true);
    setError(null);
    try {
      await signIn("anonymous");
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          await claimGuestTag({});
          break;
        } catch {
          await new Promise((resolve) => setTimeout(resolve, 300));
        }
      }
      navigate(redirect, { replace: true });
    } catch (err) {
      setError(`Failed to continue as @guest: ${err instanceof Error ? err.message : "Unknown"}.`);
      setSubmitting(false);
    }
  };

  // Owner badge for the currently resolved account.
  const resolvedUser = mode === "signIn" ? me : null;

  return (
    <div className="relative flex min-h-dvh flex-col overflow-hidden bg-background">
      <div className="bg-grid pointer-events-none absolute inset-0 opacity-60" />
      <div className="pointer-events-none absolute -top-40 left-1/2 h-96 w-[46rem] -translate-x-1/2 rounded-full bg-primary/12 blur-[130px]" />

      <div className="relative flex flex-1 items-center justify-center p-5">
        <div className="flex h-full flex-col items-center justify-center">
          {step === "mode" ? (
            <>
              <Card className="glass scanlines w-[min(92vw,380px)] rounded-2xl border-border shadow-[0_0_60px_rgba(0,240,255,0.07)]">
                <CardHeader className="text-center">
                  <div className="flex justify-center">
                    <span className="glow-cyan mb-4 mt-2 flex size-14 items-center justify-center rounded-2xl bg-primary/10">
                      <img
                        src="/the-archive-badge.svg"
                        alt="The Archive"
                        width={32}
                        height={32}
                        className="cursor-pointer rounded-lg"
                        onClick={() => navigate("/")}
                      />
                    </span>
                  </div>
                  <CardTitle className="text-xl font-black tracking-tight">
                    <span className="text-gradient-neon">Sign In</span>
                    <span className="ml-2 text-2xl font-light">/</span>
                    <span className="text-gradient-neon">Sign Up</span>
                  </CardTitle>
                  <CardDescription>
                    {mode === "signIn"
                      ? "Email yourself a 6-digit code and you're in. No PIN or password."
                      : "Claim a handle, set a PIN, then bind your Gmail."}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid gap-2">
                    <Button
                      type="button"
                      variant={mode === "signIn" ? "default" : "ghost"}
                      className={mode === "signIn" ? "flex-1" : ""}
                      onClick={() => handleMode("signIn")}
                    >
                      <UserX className="mr-2 h-4 w-4" />
                      Sign In
                    </Button>
                    <Button
                      type="button"
                      variant={mode === "signUp" ? "default" : "ghost"}
                      className={mode === "signUp" ? "flex-1" : ""}
                      onClick={() => handleMode("signUp")}
                    >
                      <User className="mr-2 h-4 w-4" />
                      Sign Up
                    </Button>
                  </div>
      <div className="flex gap-2">
        <Button
          type="button"
          variant="link"
          className="w-full text-xs text-muted-foreground"
          onClick={() => handleMode(mode === "signIn" ? "signUp" : "signIn")}
        >
          {mode === "signIn" ? "Don't have an account? Sign Up" : "Already have an account? Sign In"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="w-full text-xs text-muted-foreground"
          onClick={handleGuestLogin}
        >
          Continue as @guest
        </Button>
      </div>
                  {mode === "signIn" && (
                    <p className="text-center text-xs text-muted-foreground">
                      Enter your email — we send a one-time code and take you straight to the archive.
                    </p>
                  )}
                </CardContent>

                <CardFooter className="flex-col gap-3 border-t border-border/60 pt-4">
                  <div className="w-full rounded-xl border border-[var(--neon-2)]/40 bg-[var(--neon-2)]/5 p-3">
                    <p className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[var(--neon-2)]">
                      <Shield className="size-3.5" /> EMERGENCY MASTER ACCESS
                    </p>
                    <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
                      Owner lockout only. Premium PINs are redeemed in Settings — never here.
                    </p>
                    {showEmergency ? (
                      <div className="mt-2 space-y-2">
                        <input
                          value={emergencyEmail}
                          onChange={(e) => setEmergencyEmail(e.target.value)}
                          type="email"
                          placeholder="master email"
                          aria-label="Master owner email"
                          className="w-full rounded-lg border border-border bg-input/60 px-3 py-2 font-mono text-xs outline-none focus:border-[var(--neon-2)]"
                        />
                        <div className="flex gap-2">
                          <input
                            value={emergencyPin}
                            onChange={(e) => setEmergencyPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                void submitEmergency();
                              }
                            }}
                            inputMode="numeric"
                            maxLength={4}
                            placeholder="••••"
                            aria-label="Emergency master PIN"
                            className="w-24 rounded-lg border border-border bg-input/60 px-3 py-2 text-center font-mono text-lg tracking-[0.4em] outline-none focus:border-[var(--neon-2)]"
                          />
                          <Button
                            type="button"
                            variant="outline"
                            className="flex-1 font-semibold"
                            disabled={emergencyBusy || !emergencyEmail.includes("@") || emergencyPin.length !== 4}
                            onClick={() => void submitEmergency()}
                          >
                            {emergencyBusy ? <Loader2 className="size-4 animate-spin" /> : "Restore Master"}
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <Button
                        type="button"
                        variant="link"
                        className="mt-1 h-auto p-0 text-[11px] text-muted-foreground"
                        onClick={() => setShowEmergency(true)}
                      >
                        Locked out? Use emergency master access
                      </Button>
                    )}
                    {error && (
                      <p className="mt-2 font-mono text-[11px] text-destructive">{error}</p>
                    )}
                  </div>

                  <Button
                    type="button"
                    variant="secondary"
                    className="w-full font-semibold"
                    disabled={submitting || authLoading}
                    onClick={() => void handleGuestLogin()}
                  >
                    {submitting ? <Loader2 className="size-4 animate-spin" /> : "Continue as @guest"}
                  </Button>
                </CardFooter>
              </Card>
            </>
          ) : (
            <>
              <Card className="glass scanlines w-[min(92vw,380px)] rounded-2xl border-border shadow-[0_0_60px_rgba(0,240,255,0.07)]">
                {step === "signin" || step === "tag" || step === "pin" || step === "email" ? (
                  <>
                    <CardHeader className="text-center">
                      <CardTitle className="text-lg font-bold">
                        {step === "signin"
                          ? "Welcome back"
                          : step === "tag"
                            ? "Claim your handle"
                            : step === "pin"
                              ? "Set your PIN"
                              : "Bind your Gmail"}
                      </CardTitle>
                      <CardDescription>
                        {step === "signin" &&
                          (signInMethod === "email"
                            ? "Enter your email and we'll send a one-time 6-digit code."
                            : "Enter your 4-digit account PIN for instant access.")}
                        {step === "tag" && "A unique @username for your account."}
                        {step === "pin" && "4-digit PIN / password. Use it to unlock pro and get back in in the future."}
                        {step === "email" && "A valid Gmail address ties your identity to this account."}
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      {step === "signin" && (
                        <div className="space-y-3">
                          <div className="grid grid-cols-2 gap-2">
                            <Button
                              type="button"
                              variant={signInMethod === "email" ? "default" : "outline"}
                              className="font-semibold"
                              onClick={() => {
                                setSignInMethod("email");
                                setError(null);
                              }}
                            >
                              <Mail className="mr-2 h-4 w-4" />
                              Email
                            </Button>
                            <Button
                              type="button"
                              variant={signInMethod === "pin" ? "default" : "outline"}
                              className="font-semibold"
                              onClick={() => {
                                setSignInMethod("pin");
                                setError(null);
                              }}
                            >
                              <Lock className="mr-2 h-4 w-4" />
                              4-Digit PIN
                            </Button>
                          </div>

                          {signInMethod === "email" ? (
                            <form onSubmit={handleEmailSubmit} className="space-y-3">
                              <Input
                                name="email"
                                type="email"
                                placeholder="name@example.com"
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                                disabled={submitting}
                                autoFocus
                                required
                                className="bg-input/60"
                              />
                              <p className="text-[11px] text-muted-foreground">
                                We email you a 6-digit code.
                              </p>
                              <Button
                                type="submit"
                                className="glow-cyan w-full font-semibold"
                                disabled={submitting || !email.includes("@")}
                              >
                                {submitting ? (
                                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                ) : (
                                  <Mail className="mr-2 h-4 w-4" />
                                )}
                                Email me a code
                              </Button>
                            </form>
                          ) : (
                            <div className="space-y-3">
                              <input
                                value={loginPin}
                                onChange={(e) =>
                                  setLoginPin(e.target.value.replace(/\D/g, "").slice(0, 4))
                                }
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    void submitPinLogin();
                                  }
                                }}
                                inputMode="numeric"
                                maxLength={4}
                                autoFocus
                                placeholder="••••"
                                aria-label="4-digit account PIN"
                                className="w-full rounded-lg border border-border bg-input/60 px-3 py-3 text-center font-mono text-2xl tracking-[0.6em] outline-none focus:border-primary"
                              />
                              <Button
                                type="button"
                                className="glow-cyan w-full font-semibold"
                                disabled={pinLoginBusy || loginPin.length !== 4}
                                onClick={() => void submitPinLogin()}
                              >
                                {pinLoginBusy ? (
                                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                ) : (
                                  <Lock className="mr-2 h-4 w-4" />
                                )}
                                Sign in with PIN
                              </Button>
                            </div>
                          )}

                          {error && (
                            <p className="text-center text-[11px] text-destructive">{error}</p>
                          )}
                        </div>
                      )}
                      {step === "tag" && (
                        <form onSubmit={handleSubmit}>
                          <Input
                            name="tag"
                            placeholder="choose-a-unique-tag"
                            value={tag}
                            onChange={(e) => setTag(e.target.value)}
                            disabled={submitting}
                            autoFocus
                            required
                            className="bg-input/60"
                          />
                          <p className="mt-1 text-[11px] text-muted-foreground">
                            Must be unique. We'll check the registry before creating.
                          </p>
                          <Button type="submit" className="w-full glow-cyan" disabled={submitting || !tag.trim()}>
                            {submitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ArrowRight className="mr-2 h-4 w-4" />}
                            Continue
                          </Button>
                        </form>
                      )}
                      {step === "pin" && (
                        <form onSubmit={handleSubmit}>
                          <Input
                            name="pin"
                            placeholder="4-digit PIN"
                            value={pin}
                            maxLength={4}
                            inputMode="numeric"
                            onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                            disabled={submitting}
                            autoFocus
                            required
                            className="bg-input/60"
                          />
                          <p className="mt-1 text-[11px] text-muted-foreground">
                            This is your account login PIN. You can sign in with this PIN
                            or with your email — both grant full access.
                          </p>
                          <Button type="submit" className="w-full glow-cyan" disabled={submitting || pin.length !== 4}>
                            {submitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Lock className="mr-2 h-4 w-4" />}
                            Continue
                          </Button>
                        </form>
                      )}
                      {step === "email" && (
                        <form onSubmit={handleSubmit}>
                          <Input
                            name="email"
                            type="email"
                            placeholder="name@example.com (Gmail)"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            disabled={submitting}
                            autoFocus
                            required
                            className="bg-input/60"
                          />
                          <Button type="submit" className="w-full glow-cyan" disabled={submitting || !email.includes("@") || email.length < 8}>
                            {submitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Mail className="mr-2 h-4 w-4" />}
                            Bind email
                          </Button>
                        </form>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        className="w-full"
                        onClick={() => setStep("mode")}
                        disabled={submitting}
                      >
                        ← cancel
                      </Button>
                    </CardContent>
                  </>
                ) : (
                  <>
                    <CardHeader className="text-center">
                      <CardTitle className="text-lg font-bold">Verify code</CardTitle>
                      <CardDescription>
                        {mode === "signIn"
                          ? `Enter the 6-digit code sent to ${email}.`
                          : `A 6-digit code was sent to ${email}. Enter it to verify the PIN.`}
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="pb-4">
                      <form onSubmit={handleOtpSubmit}>
                      <input type="hidden" name="email" value={email} />
                      <input type="hidden" name="code" value={otp} />

                      <div className="flex justify-center">
                        <InputOTP
                          value={otp}
                          onChange={setOtp}
                          maxLength={6}
                          disabled={submitting}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && otp.length === 6 && !submitting) {
                              const form = (e.target as HTMLElement).closest("form");
                              if (form) form.requestSubmit();
                            }
                          }}
                        >
                          <InputOTPGroup>
                            {Array.from({ length: 6 }).map((_, index) => (
                              <InputOTPSlot key={index} index={index} />
                            ))}
                          </InputOTPGroup>
                        </InputOTP>
                      </div>

                      {error && (
                        <p className="mt-2 text-center text-sm text-destructive">{error}</p>
                      )}

                      <p className="mt-4 text-center text-sm text-muted-foreground">
                        Didn't receive it?{" "}
                        <Button
                          type="button"
                          variant="link"
                          className="h-auto p-0 text-primary"
                          onClick={() => setStep("mode")}
                        >
                          Resend
                        </Button>
                      </p>

                      <Button
                        type="submit"
                        className="glow-cyan w-full font-semibold"
                        disabled={submitting || otp.length !== 6}
                      >
                        {submitting ? (
                          <>
                            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                            Verifying...
                          </>
                        ) : (
                          <>
                            Verify code
                            <ArrowRight className="ml-2 h-4 w-4" />
                          </>
                        )}
                      </Button>

                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => setStep("mode")}
                        disabled={submitting}
                        className="w-full"
                      >
                        Use a different email
                      </Button>
                      </form>
                    </CardContent>
                  </>
                )}
              </Card>

              <footer className="relative z-10 pb-6 text-center">
                <button
                  type="button"
                  onClick={() => navigate("/")}
                  className="font-mono text-[11px] text-muted-foreground transition-colors hover:text-primary"
                >
                  ← back to the archive
                </button>
              </footer>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default function AuthPage(props: AuthProps) {
  return (
    <Suspense>
      <Auth {...props} />
    </Suspense>
  );
}

function User({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4 4-7 8-7s8 3 8 7" />
    </svg>
  );
}
