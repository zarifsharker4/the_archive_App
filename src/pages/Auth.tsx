import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { useAuth } from "@/hooks/use-auth";
import { api } from "@/convex/_generated/api";
import { useAction, useConvex, useMutation } from "convex/react";
import {
  ArrowRight,
  Loader2,
  Lock,
  LogIn,
  MailCheck,
  Send,
  UserPlus,
} from "lucide-react";
import { Suspense, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useAccounts } from "@/lib/account-context";
import { addAccount } from "@/lib/accounts";
import {
  isOwnerEmail,
  isOwnerTag,
  MASTER_ANSWER,
  MASTER_PIN,
  MASTER_QUESTION,
  normalizeMasterPin,
  normalizeMasterSecret,
} from "@/lib/owner";
import { isValidTag, normalizeTagInput, sanitizeTagInput } from "@/lib/tags";
import { isValidEmail } from "@/lib/email";
import {
  OTP_LENGTH,
  OTP_RESEND_COOLDOWN_MS,
  normalizeOtpCode,
  otpErrorMessage,
  type AuthMode,
} from "@/lib/email-otp";

interface AuthProps {
  redirectAfterAuth?: string;
}

function resolveRedirectAfterAuth(
  returnTo: string | null,
  fallback = "/dashboard",
): string {
  if (returnTo?.startsWith("/") && !returnTo.startsWith("//")) return returnTo;
  return fallback;
}

type Step =
  | "landing"
  | "signinEmail"
  | "otp"
  | "signinPin"
  | "masterMethod"
  | "masterQuestion"
  | "masterAnswer"
  | "masterPin"
  | "newTag";

/**
 * The Archive auth screen.
 *
 * Two separate entry points, never one ambiguous form:
 *
 *   - "Sign In" opens an account that already exists. Hawkins Lab emails six
 *     digits through Brevo, typing them back proves the inbox, and the
 *     `email-otp` provider mints the Convex session. If the address has no
 *     Archive account, sign-in refuses and points the visitor at Create
 *     Account — it never registers silently.
 *   - "Create Account" registers a new account with the same 6-digit code,
 *     then claims the account's @tag. If the address already has an Archive
 *     account, registration refuses and points at Sign In.
 *
 * There are no passwords and no emailed links anywhere on this screen: the code
 * is the credential, so nothing has to be opened in another tab and no redirect
 * can bounce the visitor back here. The hidden Dungeon Master path is separate:
 * owner email → secret question → secret answer → Secret PIN → `master-handoff`,
 * so the owner can always recover the account.
 */
function Auth({ redirectAfterAuth }: AuthProps = {}) {
  const { signIn, signOut } = useAuth();
  const convex = useConvex();

  const requestCode = useAction(api.emailOtp.requestCode);

  const updateProfile = useMutation(api.profile.updateProfile);
  const ensureMasterOwner = useMutation(api.referrals.ensureMasterOwner);
  const provisionMasterOwner = useMutation(
    api.masterProvision.provisionMasterOwner,
  );

  // Make sure the Dungeon Master account exists before the backdoor renders.
  // Fully idempotent and derived from server constants only.
  useEffect(() => {
    void provisionMasterOwner({}).catch(() => {
      /* the backdoor's own first-run materialisation covers this later */
    });
  }, [provisionMasterOwner]);

  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { refresh } = useAccounts();

  const redirect = resolveRedirectAfterAuth(
    searchParams.get("returnTo"),
    redirectAfterAuth,
  );

  const stepParam = searchParams.get("step");
  // Deep links from the landing page and the account drawer name the flow they
  // want ("Create Account" → signUp, "Sign In" → signIn); everything else
  // starts on the chooser so the two flows are never conflated.
  const flowParam = searchParams.get("flow") ?? searchParams.get("mode");
  const addressParam = searchParams.get("email")?.trim().toLowerCase() ?? "";

  const initialMode: AuthMode = flowParam === "signUp" ? "signUp" : "signIn";
  const initialStep: Step =
    stepParam === "newTag"
      ? "newTag"
      : flowParam === "signUp" || flowParam === "signIn" || addressParam
        ? "signinEmail"
        : "landing";

  const [step, setStep] = useState<Step>(initialStep);
  const [authMode, setAuthMode] = useState<AuthMode>(initialMode);
  const [email, setEmail] = useState(addressParam);
  const [otp, setOtp] = useState("");
  // The address the live code was actually mailed to (survives editing the form).
  const [verifiedAddress, setVerifiedAddress] = useState("");
  const [resendAt, setResendAt] = useState(0);
  const [resendWait, setResendWait] = useState(0);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [newTag, setNewTag] = useState("");

  const normalizedEmail = email.trim().toLowerCase();
  const isMasterEmail = isOwnerEmail(normalizedEmail);
  const normalizedNewTag = normalizeTagInput(sanitizeTagInput(newTag)).toLowerCase();
  const newTagValid = isValidTag(normalizedNewTag);

  const showError = (err: unknown, fallback: string) => {
    const message = err instanceof Error ? err.message : String(err ?? "");
    const cleaned = message
      .split("\n")
      .map((line) => line.trim())
      .filter(
        (line) =>
          line.length > 0 &&
          !/^\[CONVEX/i.test(line) &&
          !/^\[Request ID/i.test(line) &&
          !/^(Server Error|Called by client)$/i.test(line) &&
          !/^at\s/.test(line),
      )
      .join(" ")
      .replace(/^(Uncaught\s+)?(ConvexError|Error):\s*/i, "")
      .trim();
    setError(cleaned.slice(0, 280) || fallback);
  };

  const finish = async ({
    master = false,
    mode = authMode,
  }: { master?: boolean; mode?: AuthMode } = {}) => {
    let role = "free";
    let resolvedTag = "";
    // null = the session never resolved; "" = resolved with no claimed tag yet.
    let accountTag: string | null = null;

    const loadUser = async () => {
      try {
        return await convex.query(api.users.currentUser, {});
      } catch {
        return null;
      }
    };
    // ~30 × 100ms ≈ 3s of patience for a freshly-minted session.
    let sessionUser = await loadUser();
    for (let attempt = 0; attempt < 30 && !sessionUser; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      sessionUser = await loadUser();
    }

    try {
      await ensureMasterOwner({});
    } catch {
      /* not the master address — nothing to promote */
    }
    try {
      const user = (await loadUser()) ?? sessionUser;
      if (user) {
        role = user.role ?? "free";
        resolvedTag = user.tag ?? "";
        accountTag = resolvedTag;
        if (resolvedTag) {
          addAccount(String(user._id), resolvedTag, role);
        }
        refresh();
      }
    } catch {
      /* the session is already established; the switcher is cosmetic */
    }
    if (master || role === "master_owner" || isOwnerTag(resolvedTag)) {
      navigate("/dashboard/master", { replace: true });
      return;
    }

    // The session never resolved. Falling through here used to show the tag
    // picker, which reads as a broken registration for an account that already
    // exists — say what happened and offer the email step again instead.
    if (accountTag === null) {
      setError(
        "We could not confirm your Archive session. Request a new code and try again.",
      );
      setStep("signinEmail");
      return;
    }

    // ── Strict separation of the two flows ──────────────────────────────
    // Create Account only registers; Sign In only opens an existing account.
    // A tag is what makes an account complete, so it is the marker used here.
    if (mode === "signUp" && accountTag) {
      try {
        await signOut();
      } catch {
        /* the link's fresh session is being dropped either way */
      }
      setAuthMode("signIn");
      setError(
        "That email already has an Archive account. Use Sign In instead.",
      );
      setStep("landing");
      return;
    }
    if (mode === "signIn" && accountTag === "") {
      try {
        await signOut();
      } catch {
        /* the link's fresh session is being dropped either way */
      }
      setAuthMode("signUp");
      setError(
        "No Archive account is registered to that email yet. Use Create Account to start one.",
      );
      setStep("landing");
      return;
    }
    if (mode === "signUp") {
      setStep("newTag");
      return;
    }
    if (resolvedTag) {
      navigate(redirect, { replace: true });
      return;
    }
    setStep("newTag");
  };

  /** Mail a Brevo 6-digit code for the chosen flow. */
  const sendCode = async () => {
    if (submitting) return;
    if (!isValidEmail(normalizedEmail)) {
      setError("Enter a valid email address.");
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      await requestCode({ email: normalizedEmail, mode: authMode });
      setVerifiedAddress(normalizedEmail);
      setOtp("");
      setResendAt(Date.now() + OTP_RESEND_COOLDOWN_MS);
      setStep("otp");
    } catch (err) {
      // The server's sentence already names the real cause (missing Brevo key,
      // unverified sender, cooldown, hourly cap).
      showError(err, otpErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  /** Start one of the two flows from the chooser. */
  const beginFlow = (mode: AuthMode) => {
    setAuthMode(mode);
    setError(null);
    setNotice(null);
    setStep("signinEmail");
  };

  /** Same address, same flow, a new code (the cooldown is enforced server-side). */
  const resend = async () => {
    if (submitting) return;
    if (!isValidEmail(normalizedEmail)) {
      setStep("signinEmail");
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      await requestCode({ email: normalizedEmail, mode: authMode });
      setResendAt(Date.now() + OTP_RESEND_COOLDOWN_MS);
      setNotice(`A fresh code is on its way to ${normalizedEmail}.`);
    } catch (err) {
      showError(err, "Could not resend the code.");
    } finally {
      setSubmitting(false);
    }
  };

  // Visible resend countdown, kept in step with the server's cooldown.
  useEffect(() => {
    if (!resendAt) return;
    const tick = () => {
      const left = Math.max(0, Math.ceil((resendAt - Date.now()) / 1000));
      setResendWait(left);
      if (left === 0) setResendAt(0);
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [resendAt]);

  /**
   * Spend the six digits.
   *
   * `email-otp` re-verifies the code server-side (single use, 10-minute expiry,
   * five attempts) and only then resolves or creates the account, so the same
   * call opens Sign In and finish-registers Create Account.
   */
  const submitOtp = async (raw: string) => {
    const code = normalizeOtpCode(raw);
    if (submitting || code.length !== OTP_LENGTH) return;
    setSubmitting(true);
    setError(null);
    try {
      await signIn("email-otp", { email: normalizedEmail, code });
      setOtp("");
      await finish({ master: isOwnerEmail(normalizedEmail), mode: authMode });
    } catch (err) {
      setError(otpErrorMessage(err));
      setOtp("");
    } finally {
      setSubmitting(false);
    }
  };

  /**
   * Fallback sign-in: the account's own 4-digit PIN.
   *
   * This is the `pin-auth` provider, so it lands on the same user row as the
   * emailed code and every role rule applies unchanged.
   */
  const submitPin = async (raw: string) => {
    if (submitting || !/^\d{4}$/.test(raw)) return;
    setSubmitting(true);
    setError(null);
    try {
      await signIn("pin-auth", { pin: raw });
      // A PIN always opens an existing account; it is a sign-in, never a
      // registration, so the flow marker is pinned here.
      setAuthMode("signIn");
      await finish({ mode: "signIn" });
    } catch {
      setError("That PIN did not work. Try again, or use an emailed code.");
      setPin("");
    } finally {
      setSubmitting(false);
    }
  };

  const claimTag = async () => {
    if (submitting || !newTagValid) return;
    setSubmitting(true);
    setError(null);
    try {
      await updateProfile({ tag: normalizedNewTag });
      await finish({ mode: "signUp" });
    } catch (err) {
      showError(err, "Could not claim that tag.");
    } finally {
      setSubmitting(false);
    }
  };

  const submitMasterQuestion = (raw: string) => {
    if (submitting || !raw) return;
    if (normalizeMasterSecret(raw) !== normalizeMasterSecret(MASTER_QUESTION)) {
      setError("That did not work.");
      setQuestion("");
      return;
    }
    setQuestion(raw);
    setError(null);
    setStep("masterAnswer");
  };

  const submitMasterAnswer = (raw: string) => {
    if (submitting || !raw) return;
    if (normalizeMasterSecret(raw) !== normalizeMasterSecret(MASTER_ANSWER)) {
      setError("That did not work.");
      setAnswer("");
      return;
    }
    setAnswer(raw.trim());
    setError(null);
    setPin("");
    setStep("masterPin");
  };

  const submitMasterPin = async (raw: string) => {
    if (submitting || !/^\d{4}$/.test(raw)) return;
    setSubmitting(true);
    setError(null);
    try {
      if (normalizeMasterPin(raw) !== normalizeMasterPin(MASTER_PIN)) {
        setError("That did not work.");
        setPin("");
        return;
      }
      await signIn("master-handoff", {
        tag: "master_owner",
        email: normalizedEmail,
        pin: raw,
        question: MASTER_QUESTION,
        answer,
      });
      await finish({ master: true });
    } catch (err) {
      console.error("master-handoff sign-in failed:", err);
      setError("That did not work.");
      setPin("");
    } finally {
      setSubmitting(false);
    }
  };

  const isMasterPath =
    step === "masterMethod" ||
    step === "masterQuestion" ||
    step === "masterAnswer" ||
    step === "masterPin";

  return (
    <div className="relative flex min-h-dvh flex-col overflow-hidden bg-background">
      <div className="bg-grid pointer-events-none absolute inset-0 opacity-60" />
      <div className="pointer-events-none absolute -top-40 left-1/2 h-96 w-[46rem] -translate-x-1/2 rounded-full bg-primary/12 blur-[130px]" />

      <div className="relative flex flex-1 items-center justify-center p-5">
        <div className="flex h-full flex-col items-center justify-center">
          <Card className="glass scanlines w-[min(92vw,400px)] rounded-2xl border">
            <CardHeader className="flex flex-row items-center gap-3 border-b px-5 py-4">
              <img
                src="/the-archive-logo.svg"
                alt="The Archive"
                className="size-9 rounded-xl border border-white/15"
              />
              <CardTitle className="text-lg font-semibold tracking-tight">
                The Archive
              </CardTitle>
              {isMasterPath ? (
                <Lock className="ml-auto h-4 w-4 text-rose-400" />
              ) : null}
            </CardHeader>
            <CardContent className="px-5 py-6">
              {notice && (
                <div className="mb-4 flex items-start gap-2 rounded-lg bg-primary/10 px-3 py-2 text-xs leading-5 text-primary">
                  <MailCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{notice}</span>
                </div>
              )}
              {error && (
                <div className="mb-4 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {error}
                </div>
              )}

              {/* ── Landing: the two flows are chosen up front ── */}
              {step === "landing" && (
                <div className="space-y-4">
                  <div className="space-y-1">
                    <p className="text-sm font-semibold">
                      Sign in or create an account
                    </p>
                    <p className="text-sm text-muted-foreground">
                      Signing in opens an account that already exists. Creating
                      an account registers a new one and claims your tag.
                    </p>
                  </div>

                  <div className="grid gap-2">
                    <Button
                      type="button"
                      className="w-full justify-center gap-2"
                      onClick={() => beginFlow("signIn")}
                    >
                      <LogIn className="h-4 w-4" />
                      Sign In
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full justify-center gap-2"
                      onClick={() => beginFlow("signUp")}
                    >
                      <UserPlus className="h-4 w-4" />
                      Create Account
                    </Button>
                  </div>

                  <p className="text-center text-xs text-muted-foreground">
                    Both use a secure 6-digit code. No password is ever created.
                  </p>

                  <button
                    type="button"
                    className="w-full text-center text-xs text-muted-foreground underline hover:text-primary"
                    onClick={() => {
                      setError(null);
                      setPin("");
                      setStep("signinPin");
                    }}
                  >
                    Sign in with a 4-digit PIN
                  </button>
                </div>
              )}

              {/* ── Sign in / Create Account: email → Brevo 6-digit code ── */}
              {step === "signinEmail" && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (isMasterEmail) {
                      setError(null);
                      setQuestion("");
                      setAnswer("");
                      setPin("");
                      setStep("masterMethod");
                      return;
                    }
                    void sendCode();
                  }}
                  className="space-y-4"
                >
                  <div className="space-y-1">
                    <p className="text-sm font-semibold">
                      {authMode === "signUp" ? "Create Account" : "Sign In"}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {authMode === "signUp"
                        ? "New here? Enter your email and Hawkins Lab sends a 6-digit code. Verifying it creates your account, then you pick your tag."
                        : "Enter the email on your existing account and Hawkins Lab emails a 6-digit code. Type it in to open your account — it never creates a new one."}
                    </p>
                  </div>
                  <Input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="font-mono"
                    autoFocus
                    autoComplete="email"
                    spellCheck={false}
                  />
                  <Button
                    type="submit"
                    className="w-full gap-2"
                    disabled={
                      submitting ||
                      !normalizedEmail ||
                      !isValidEmail(normalizedEmail)
                    }
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Send className="h-4 w-4" />
                    )}
                    {authMode === "signUp"
                      ? "Email me a 6-digit code"
                      : "Email me a sign-in code"}
                  </Button>
                  <p className="text-center text-xs text-muted-foreground">
                    No password, no link to open. The code expires in 10 minutes
                    and works once.
                  </p>
                  <button
                    type="button"
                    className="w-full text-center text-xs text-muted-foreground underline hover:text-primary"
                    onClick={() => {
                      setError(null);
                      setPin("");
                      setStep("signinPin");
                    }}
                  >
                    Sign in with a 4-digit PIN
                  </button>
                  <button
                    type="button"
                    className="w-full text-center text-xs text-muted-foreground underline hover:text-primary"
                    onClick={() => {
                      setError(null);
                      setStep("landing");
                    }}
                  >
                    ← choose Sign In or Create Account
                  </button>
                  {isMasterEmail && (
                    <button
                      type="button"
                      className="w-full text-center text-xs text-rose-300 underline hover:text-rose-200"
                      onClick={() => {
                        setError(null);
                        setQuestion("");
                        setAnswer("");
                        setPin("");
                        setStep("masterMethod");
                      }}
                    >
                      Dungeon Master access
                    </button>
                  )}
                </form>
              )}

              {/* ── Six digits from the inbox ── */}
              {step === "otp" && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void submitOtp(otp);
                  }}
                  className="space-y-4"
                >
                  <div className="rounded-lg border border-primary/30 bg-primary/5 p-4">
                    <p className="flex items-center gap-2 text-sm font-semibold text-primary">
                      <MailCheck className="h-3.5 w-3.5" />
                      Check your inbox
                    </p>
                    <p className="mt-2 text-sm leading-6 text-muted-foreground">
                      Hawkins Lab sent a 6-digit code to{" "}
                      <span className="font-mono text-foreground">
                        {verifiedAddress || normalizedEmail}
                      </span>
                      . Type it below — it expires in 10 minutes and works once.
                    </p>
                  </div>
                  <InputOTP
                    value={otp}
                    onChange={(v) => {
                      setOtp(normalizeOtpCode(v));
                      if (error) setError(null);
                    }}
                    maxLength={OTP_LENGTH}
                    className="w-full"
                    autoFocus
                  >
                    <InputOTPGroup>
                      {Array.from({ length: OTP_LENGTH }).map((_, i) => (
                        <InputOTPSlot key={i} index={i} />
                      ))}
                    </InputOTPGroup>
                  </InputOTP>
                  <Button
                    type="submit"
                    className="w-full gap-2"
                    disabled={submitting || otp.length !== OTP_LENGTH}
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ArrowRight className="h-4 w-4" />
                    )}
                    {authMode === "signUp" ? "Create my account" : "Open the Archive"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full"
                    disabled={submitting || resendWait > 0}
                    onClick={() => void resend()}
                  >
                    {resendWait > 0 ? `Resend in ${resendWait}s` : "Resend the code"}
                  </Button>
                  <button
                    type="button"
                    className="w-full text-xs text-muted-foreground underline hover:text-primary"
                    onClick={() => {
                      setStep("signinEmail");
                      setOtp("");
                      setNotice(null);
                      setError(null);
                    }}
                  >
                    use a different email
                  </button>
                </form>
              )}

              {/* ── Fallback: the account's own 4-digit PIN ── */}
              {step === "signinPin" && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void submitPin(pin);
                  }}
                  className="space-y-4"
                >
                  <div className="space-y-1">
                    <p className="text-sm font-semibold">Sign in with your PIN</p>
                    <p className="text-sm text-muted-foreground">
                      Enter the 4-digit PIN set for this account. It opens the
                      same account as the emailed code.
                    </p>
                  </div>
                  <InputOTP
                    value={pin}
                    onChange={(v) => {
                      setPin(v);
                      if (error) setError(null);
                    }}
                    maxLength={4}
                    className="w-full"
                    autoFocus
                  >
                    <InputOTPGroup>
                      {Array.from({ length: 4 }).map((_, i) => (
                        <InputOTPSlot key={i} index={i} />
                      ))}
                    </InputOTPGroup>
                  </InputOTP>
                  <Button
                    type="submit"
                    className="w-full gap-2"
                    disabled={submitting || pin.length !== 4}
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ArrowRight className="h-4 w-4" />
                    )}
                    Open the Archive
                  </Button>
                  <button
                    type="button"
                    className="w-full text-xs text-muted-foreground underline hover:text-primary"
                    onClick={() => {
                      setStep("signinEmail");
                      setPin("");
                      setError(null);
                    }}
                  >
                    use an emailed code instead
                  </button>
                </form>
              )}

              {/* ── Master: choose the sign-in path ── */}
              {step === "masterMethod" && (
                <div className="space-y-4">
                  <div className="rounded-lg border border-rose-900/40 bg-rose-950/20 p-4">
                    <p className="flex items-center gap-2 text-sm text-rose-300">
                      <Lock className="h-3.5 w-3.5" />
                      Dungeon Master address
                    </p>
                    <p className="mt-2 text-sm text-muted-foreground">
                      Choose how to open the Dungeon Master account for{" "}
                      <span className="font-mono text-rose-200">
                        {normalizedEmail}
                      </span>
                      .
                    </p>
                  </div>

                  <Button
                    type="button"
                    disabled={submitting || !normalizedEmail}
                    onClick={() => void sendCode()}
                    className="w-full gap-2"
                  >
                    <Send className="h-4 w-4" />
                    Email me a 6-digit code
                  </Button>

                  <Button
                    type="button"
                    variant="secondary"
                    disabled={submitting}
                    onClick={() => {
                      setError(null);
                      setQuestion("");
                      setAnswer("");
                      setPin("");
                      setStep("masterQuestion");
                    }}
                    className="w-full gap-2"
                  >
                    <Lock className="h-4 w-4" /> Use Dungeon Master Backdoor System
                  </Button>

                  <button
                    type="button"
                    className="text-xs text-muted-foreground underline hover:text-primary"
                    onClick={() => {
                      setStep("signinEmail");
                      setError(null);
                    }}
                  >
                    use a different email
                  </button>
                </div>
              )}

              {/* ── Master: question challenge ── */}
              {step === "masterQuestion" && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const field = e.currentTarget.elements.namedItem(
                      "question",
                    ) as HTMLInputElement | null;
                    submitMasterQuestion(field?.value.trim() ?? "");
                  }}
                  className="space-y-4"
                >
                  <div className="rounded-lg border border-rose-900/40 bg-rose-950/20 p-4">
                    <p className="flex items-center gap-2 text-sm text-rose-300">
                      <Lock className="h-3.5 w-3.5" />
                      Master access
                    </p>
                    <p className="mt-2 text-sm text-muted-foreground">
                      Type the secret question exactly to continue.
                    </p>
                  </div>

                  <Input
                    name="question"
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    placeholder="The secret question"
                    autoComplete="off"
                    className="mb-2 w-full rounded-lg border border-muted bg-muted/50 px-3 py-2 font-mono text-sm text-rose-200"
                    autoFocus
                  />

                  <Button
                    type="submit"
                    disabled={submitting || !question.trim()}
                    className="w-full gap-2"
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ArrowRight className="h-4 w-4" />
                    )}
                    Continue
                  </Button>
                  <button
                    type="button"
                    className="text-xs text-muted-foreground underline hover:text-primary"
                    onClick={() => {
                      setStep("masterMethod");
                      setQuestion("");
                      setError(null);
                    }}
                  >
                    back to the sign-in options
                  </button>
                </form>
              )}

              {/* ── Master: answer challenge ── */}
              {step === "masterAnswer" && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const field = e.currentTarget.elements.namedItem(
                      "answer",
                    ) as HTMLInputElement | null;
                    submitMasterAnswer(field?.value.trim() ?? "");
                  }}
                  className="space-y-4"
                >
                  <div className="rounded-lg border border-rose-900/40 bg-rose-950/20 p-4">
                    <p className="flex items-center gap-2 text-sm text-rose-300">
                      <Lock className="h-3.5 w-3.5" />
                      Final challenge
                    </p>
                    <p className="mt-2 text-sm text-muted-foreground">
                      The question was:{" "}
                      <span className="font-mono text-rose-200">{question}</span>
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Type the answer to complete the handoff.
                    </p>
                  </div>

                  <Input
                    name="answer"
                    value={answer}
                    onChange={(e) => setAnswer(e.target.value)}
                    placeholder="Your answer"
                    className="font-mono"
                    autoComplete="off"
                    autoFocus
                  />

                  <Button
                    type="submit"
                    disabled={submitting || !answer}
                    className="w-full gap-2"
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ArrowRight className="h-4 w-4" />
                    )}
                    Continue — enter the Secret PIN
                  </Button>
                </form>
              )}

              {/* ── Master: Secret PIN (no emailed code anywhere) ── */}
              {step === "masterPin" && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void submitMasterPin(pin);
                  }}
                  className="space-y-4"
                >
                  <div className="rounded-lg border border-rose-900/40 bg-rose-950/20 p-4">
                    <p className="flex items-center gap-2 text-sm text-rose-300">
                      <Lock className="h-3.5 w-3.5" />
                      Secret PIN
                    </p>
                    <p className="mt-2 text-sm text-muted-foreground">
                      No link was emailed. Enter the 4-digit Secret PIN to open
                      the Dungeon Master session.
                    </p>
                  </div>

                  <InputOTP
                    value={pin}
                    onChange={(v) => {
                      setPin(v);
                      if (error) setError(null);
                    }}
                    maxLength={4}
                    className="w-full"
                    autoFocus
                  >
                    <InputOTPGroup>
                      {Array.from({ length: 4 }).map((_, i) => (
                        <InputOTPSlot key={i} index={i} />
                      ))}
                    </InputOTPGroup>
                  </InputOTP>

                  <Button
                    type="submit"
                    disabled={submitting || pin.length !== MASTER_PIN.length}
                    className="w-full gap-2"
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ArrowRight className="h-4 w-4" />
                    )}
                    Unlock Dungeon Master
                  </Button>
                  <button
                    type="button"
                    className="text-xs text-muted-foreground underline hover:text-primary"
                    onClick={() => {
                      setStep("masterAnswer");
                      setPin("");
                      setError(null);
                    }}
                  >
                    back to the secret answer
                  </button>
                </form>
              )}

              {/* ── New account: tag picker ── */}
              {step === "newTag" && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void claimTag();
                  }}
                  className="space-y-4"
                >
                  <p className="text-sm text-muted-foreground">
                    Pick a tag for your new account.
                  </p>
                  <div className="flex gap-2">
                    <Input
                      value={newTag}
                      onChange={(e) => setNewTag(e.target.value)}
                      placeholder="@your-tag"
                      className="flex-1 font-mono"
                      autoFocus
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <Button type="submit" disabled={submitting || !newTagValid}>
                      {submitting ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <ArrowRight className="h-4 w-4" />
                      )}
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Tags are public and permanent. Letters, digits and
                    underscores only.
                  </p>
                </form>
              )}
            </CardContent>
          </Card>

          {isMasterPath ? (
            <p className="mt-4 text-xs text-muted-foreground">
              Master access path — keep this quiet.
            </p>
          ) : null}
        </div>
      </div>

      <footer className="relative z-10 pb-6 text-center">
        <button
          type="button"
          onClick={() => navigate("/")}
          className="font-mono text-[11px] text-muted-foreground transition-colors hover:text-primary"
        >
          ← back to the archive
        </button>
      </footer>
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
