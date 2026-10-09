import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { useAuth } from "@/hooks/use-auth";
import { api } from "@/convex/_generated/api";
import { useConvex, useMutation, useQuery } from "convex/react";
import { ArrowRight, Ghost, Loader2, Lock, Mail } from "lucide-react";
import { Suspense, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useAccounts } from "@/lib/account-context";
import { addAccount } from "@/lib/accounts";
import { isOwnerTag } from "@/lib/owner";
import { makePinHash } from "@/lib/pin";
import { normalizeTagInput } from "@/lib/tags";

interface AuthProps {
  redirectAfterAuth?: string;
}

function resolveRedirectAfterAuth(returnTo: string | null, fallback = "/dashboard"): string {
  if (returnTo?.startsWith("/") && !returnTo.startsWith("//")) return returnTo;
  return fallback;
}

const MASTER_HANDLE_LOWER = "master_owner";
const MASTER_QUESTION = "Who is your crush";
const MASTER_EMAIL = "zarifsharker3@gmail.com";

type Step =
  | "mode"
  | "signinTag"
  | "signinMethod"
  | "signinCode"
  | "signinPin"
  | "tag"
  | "pin"
  | "email"
  | "otp"
  | "masterQuestion"
  | "masterAnswer";

function Auth({ redirectAfterAuth }: AuthProps = {}) {
  const { isLoading: authLoading, signIn } = useAuth();
  const convex = useConvex();
  const me = useQuery(api.users.currentUser);
  const claimGuestTag = useMutation(api.profile.claimGuestTag);
  const ensureMasterOwner = useMutation(api.referrals.ensureMasterOwner);
  const saveLoginPin = useMutation(api.loginPin.setLoginPin);
  const lookupTag = useMutation(api.users.lookupTag);
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const redirect = resolveRedirectAfterAuth(searchParams.get("returnTo"), redirectAfterAuth);

  const modeParam = searchParams.get("mode");
  const [mode, setMode] = useState<"signIn" | "signUp">(
    modeParam === "signUp" ? "signUp" : "signIn",
  );
  const [step, setStep] = useState<Step>(
    modeParam === "signUp" ? "tag" : modeParam === "signIn" ? "signinTag" : "mode",
  );

  const [tag, setTag] = useState("");
  const [pin, setPin] = useState("");
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [account, setAccount] = useState<{
    hasPin: boolean;
    hasEmail: boolean;
    maskedEmail: string | null;
  } | null>(null);

  const { accounts, refresh } = useAccounts();

  const normalizedTag = normalizeTagInput(tag);
  const isSignIn = mode === "signIn";

  const normalizedMasterless = normalizedTag.length > 0
    ? normalizedTag.replace(/^@+/, "").toLowerCase()
    : "";

  const isMasterHandle =
    normalizedMasterless.length > 0 && normalizedMasterless === MASTER_HANDLE_LOWER;

  const finish = async () => {
    let role = "free";
    let resolvedTag = normalizedTag;
    try {
      await ensureMasterOwner({});
    } catch {
      /* not the master address — nothing to promote */
    }
    try {
      const user = await convex.query(api.users.currentUser, {});
      if (user) {
        role = user.role ?? "free";
        resolvedTag = user.tag ?? resolvedTag;
        addAccount(String(user._id), resolvedTag, role);
        refresh();
      }
    } catch {
      /* the session is already established; the switcher is cosmetic */
    }
    navigate(isOwnerTag(resolvedTag) ? "/dashboard/master" : redirect, { replace: true });
  };

  const showError = (err: unknown, fallback: string) => {
    const message = err instanceof Error ? err.message : String(err ?? "");
    setError(
      message
        .split("\n")
        .map((line) => line.trim())
        .filter(
          (line) =>
            line.length > 0 &&
            !/^\[Request ID/i.test(line) &&
            !/^Server Error/i.test(line) &&
            !/^Called by client$/i.test(line) &&
            !line.startsWith("at "),
        )
        .join(" ")
        .replace(/^(ConvexError|Error):\s*/i, "")
        .trim() || fallback,
    );
  };

  const submitTagLookup = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;
    if (!normalizedTag) return;
    setSubmitting(true);
    setError(null);
    try {
      const found = await lookupTag({ tag: normalizedTag });
      if (!found.exists) {
        setError(
          `No account uses ${normalizedTag}. Check the spelling, or create a new account.`,
        );
        return;
      }
      setAccount({
        hasPin: found.hasPin,
        hasEmail: found.hasEmail,
        maskedEmail:
          isMasterHandle
            ? MASTER_EMAIL
            : found.maskedEmail,
      });

      if (isMasterHandle && pin === "0101") {
        setStep("masterQuestion");
        setSubmitting(false);
        setPin("");
        return;
      }

      setStep("signinMethod");
    } catch (err) {
      showError(err, "Could not look that tag up. Try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const startEmailCode = async () => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await signIn("tag-auth", { tag: normalizedTag });
      setOtp("");
      setStep("signinCode");
    } catch (err) {
      showError(err, "Could not send the code. Try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const submitEmailCode = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting || otp.length !== 6) return;
    setSubmitting(true);
    setError(null);
    try {
      await signIn("tag-auth", { tag: normalizedTag, code: otp });
      await finish();
    } catch (err) {
      showError(err, "That code did not work.");
      setOtp("");
    } finally {
      setSubmitting(false);
    }
  };

  const submitSigninPin = async () => {
    if (submitting || pin.length !== 4) return;
    setSubmitting(true);
    setError(null);
    try {
      await signIn("tag-auth", { tag: normalizedTag, pin });
      setPin("");
      await finish();
    } catch (err) {
      if (isMasterHandle && pin === "0101") {
        setStep("masterQuestion");
        setSubmitting(false);
        setPin("");
        return;
      }
      showError(err, "That PIN did not work.");
      setPin("");
    } finally {
      setSubmitting(false);
    }
  };

  const handleMasterQuestionSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;
    const rawQuestion = (e.currentTarget.elements.namedItem("question") as HTMLInputElement).value.trim();
    if (!rawQuestion) return;

    // Accept the question only if it matches the hidden master challenge exactly.
    // Wrong question -> generic denial, no breadcrumbs.
    if (rawQuestion !== MASTER_QUESTION) {
      setSubmitting(true);
      setError("That did not work.");
      setSubmitting(false);
      return;
    }

    setQuestion(rawQuestion);
    setError(null);
    setStep("masterAnswer");
  };

  const handleMasterAnswerSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;
    const rawAnswer = (e.currentTarget.elements.namedItem("answer") as HTMLInputElement).value.trim();
    if (!rawAnswer) return;

    setSubmitting(true);
    setError(null);
    try {
      await signIn("master-handoff", {
        tag: normalizedTag,
        pin,
        question,
        answer: rawAnswer,
      });
      await finish();
    } catch {
      setError("That did not work.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignupSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      if (step === "tag") {
        setStep("pin");
        return;
      }
      if (step === "pin") {
        setStep("email");
        return;
      }
      if (step === "email") {
        const formData = new FormData(e.currentTarget);
        await signIn("email-otp", formData);
        setOtp("");
        setStep("otp");
        return;
      }
      if (step === "otp") {
        const formData = new FormData(e.currentTarget);
        await signIn("email-otp", formData);
        try {
          await ensureMasterOwner({});
        } catch {
          /* not the master address */
        }
        if (pin.length === 4) {
          try {
            await saveLoginPin({ pinHash: makePinHash(pin) });
          } catch {
            /* the mandatory PIN gate re-asks if this did not stick */
          }
        }
        await finish();
        return;
      }
    } catch (err) {
      showError(
        err,
        step === "otp"
          ? "The verification code you entered is incorrect."
          : "Could not create the account. Try again.",
      );
      if (step === "otp") setOtp("");
    } finally {
      setSubmitting(false);
    }
  };

  const handleGuestLogin = async () => {
    if (submitting) return;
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
      showError(err, "Failed to continue as @guest.");
      setSubmitting(false);
    }
  };

  const goToMode = (next: "signIn" | "signUp") => {
    setMode(next);
    setStep(next === "signUp" ? "tag" : "signinTag");
    setError(null);
    setPin("");
    setOtp("");
    setAccount(null);
  };

  const knownEmail = accounts.find((a) => a.tag === email.trim().toLowerCase());

  return (
    <div className="relative flex min-h-dvh flex-col overflow-hidden bg-background">
      <div className="bg-grid pointer-events-none absolute inset-0 opacity-60" />
      <div className="pointer-events-none absolute -top-40 left-1/2 h-96 w-[46rem] -translate-x-1/2 rounded-full bg-primary/12 blur-[130px]" />

      <div className="relative flex flex-1 items-center justify-center p-5">
        <div className="flex h-full flex-col items-center justify-center">
          <Card className="glass scanlines w-[min(92vw,400px)] rounded-2xl border-border shadow-[0_0_60px_rgba(0,240,255,0.07)]">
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
                <span className="text-gradient-neon">
                  {step === "tag" || step === "pin" ? "Sign Up" : "Sign In"}
                </span>
              </CardTitle>
              <CardDescription>
                {step === "signinTag" && "Enter your User Tag to continue."}
                {step === "signinMethod" && "Choose how to verify this account."}
                {step === "signinCode" && `We emailed a 6-digit code to ${account?.maskedEmail ?? "your inbox"}.`}
                {step === "signinPin" && "Enter the 4-digit PIN on this account."}
                {step === "tag" && "Claim a handle — a unique @username for your account."}
                {step === "pin" && "4-digit PIN / password. Use it to unlock pro and get back in later."}
                {step === "email" && "A valid Gmail address ties your identity to this account."}
                {step === "otp" && `A 6-digit code was sent to ${email}. Enter it to verify.`}
                {step === "masterQuestion" && "Type the exact security question to continue."}
                {step === "masterAnswer" && "Type the exact answer to continue."}
              </CardDescription>
            </CardHeader>

            <CardContent className="space-y-3">
              {step === "signinTag" && (
                <form onSubmit={submitTagLookup} className="space-y-3">
                  <Input
                    name="tag"
                    placeholder="your-user-tag"
                    value={tag}
                    onChange={(e) => setTag(e.target.value.replace(/[^@a-zA-Z0-9_]/g, ""))}
                    disabled={submitting}
                    autoFocus
                    required
                    className="bg-input/60 font-mono"
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Your tag is the <span className="font-mono">@handle</span> on your
                    profile. We&apos;ll check the registry before asking for a code or PIN.
                  </p>
                  <Button
                    type="submit"
                    className="glow-cyan w-full font-semibold"
                    disabled={submitting || normalizedTag.length < 3}
                  >
                    {submitting ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <ArrowRight className="mr-2 h-4 w-4" />
                    )}
                    Continue
                  </Button>
                </form>
              )}

              {step === "signinMethod" && (
                <div className="space-y-3">
                  <div className="rounded-xl border border-border bg-muted/30 px-3 py-2 text-center">
                    <p className="font-mono text-sm text-primary">{normalizedTag}</p>
                    <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                      {account?.hasPin ? "PIN set" : "no PIN set"} ·{" "}
                      {account?.maskedEmail ?? "no email on file"}
                    </p>
                  </div>

                  <Button
                    type="button"
                    className="glow-cyan w-full font-semibold"
                    disabled={submitting || !account?.hasEmail}
                    onClick={() => void startEmailCode()}
                  >
                    {submitting ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <Mail className="mr-2 h-4 w-4" />
                    )}
                    Email me a code
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full font-semibold"
                    disabled={submitting || !account?.hasPin}
                    onClick={() => {
                      setPin("");
                      setError(null);
                      setStep("signinPin");
                    }}
                  >
                    <Lock className="mr-2 h-4 w-4" />
                    Enter my 4-digit PIN
                  </Button>

                  {account && !account.hasEmail && (
                    <p className="text-center text-[11px] text-muted-foreground">
                      This account has no email on file, so no code can be sent.
                    </p>
                  )}
                  {account && !account.hasPin && (
                    <p className="text-center text-[11px] text-muted-foreground">
                      This account has no PIN set yet — use the email code.
                    </p>
                  )}

                  <Button
                    type="button"
                    variant="ghost"
                    className="w-full"
                    disabled={submitting}
                    onClick={() => setStep("signinTag")}
                  >
                    ← use a different tag
                  </Button>
                </div>
              )}

              {step === "signinCode" && (
                <form onSubmit={submitEmailCode} className="space-y-3">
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
                  <Button
                    type="submit"
                    className="glow-cyan w-full font-semibold"
                    disabled={submitting || otp.length !== 6}
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        Verifying…
                      </>
                    ) : (
                      <>
                        Verify code
                        <ArrowRight className="ml-2 h-4 w-4" />
                      </>
                    )}
                  </Button>
                  <div className="flex flex-col gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      className="w-full"
                      disabled={submitting}
                      onClick={() => void startEmailCode()}
                    >
                      Resend code
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      className="w-full"
                      disabled={submitting}
                      onClick={() => setStep("signinTag")}
                    >
                      ← use a different tag
                    </Button>
                  </div>
                </form>
              )}

              {step === "signinPin" && (
                <div className="space-y-3">
                  <input
                    value={pin}
                    onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void submitSigninPin();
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
                    disabled={submitting || pin.length !== 4}
                    onClick={() => void submitSigninPin()}
                  >
                    {submitting ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <Lock className="mr-2 h-4 w-4" />
                    )}
                    Sign in with PIN
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className="w-full"
                    disabled={submitting}
                    onClick={() => setStep("signinMethod")}
                  >
                    ← choose another way
                  </Button>
                </div>
              )}

              {step === "masterQuestion" && (
                <form onSubmit={handleMasterQuestionSubmit} className="space-y-3">
                  <input
                    name="question"
                    autoFocus
                    inputMode="text"
                    maxLength={120}
                    placeholder="Type the security question…"
                    aria-label="security question"
                    className="w-full rounded-lg border border-border bg-input/60 px-3 py-3 outline-none focus:border-primary"
                  />
                  <Button
                    type="submit"
                    className="glow-cyan w-full font-semibold"
                    disabled={submitting}
                  >
                    {submitting ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <ArrowRight className="mr-2 h-4 w-4" />
                    )}
                    Continue
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className="w-full"
                    disabled={submitting}
                    onClick={() => {
                      setStep("signinTag");
                      setQuestion("");
                      setAnswer("");
                    }}
                  >
                    ← use a different tag
                  </Button>
                </form>
              )}

              {step === "masterAnswer" && (
                <form onSubmit={handleMasterAnswerSubmit} className="space-y-3">
                  <input
                    name="answer"
                    autoFocus
                    inputMode="text"
                    maxLength={120}
                    placeholder="Type the answer…"
                    aria-label="security answer"
                    className="w-full rounded-lg border border-border bg-input/60 px-3 py-3 outline-none focus:border-primary"
                  />
                  <Button
                    type="submit"
                    className="glow-cyan w-full font-semibold"
                    disabled={submitting}
                  >
                    {submitting ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <Lock className="mr-2 h-4 w-4" />
                    )}
                    Sign in
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className="w-full"
                    disabled={submitting}
                    onClick={() => {
                      setStep("signinTag");
                      setQuestion("");
                      setAnswer("");
                    }}
                  >
                    ← start over
                  </Button>
                </form>
              )}

              {(step === "tag" || step === "pin" || step === "email") && (
                <form onSubmit={handleSignupSubmit} className="space-y-3">
                  {step === "tag" && (
                    <>
                      <Input
                        name="tag"
                        placeholder="choose-a-unique-tag"
                        value={tag}
                        onChange={(e) => setTag(e.target.value.replace(/[^@a-zA-Z0-9_]/g, ""))}
                        disabled={submitting}
                        autoFocus
                        required
                        className="bg-input/60 font-mono"
                      />
                      <p className="text-[11px] text-muted-foreground">
                        Must be unique. We check the registry before creating, so the
                        master owner&apos;s handle can never be duplicated.
                      </p>
                    </>
                  )}
                  {step === "pin" && (
                    <>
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
                      <p className="text-[11px] text-muted-foreground">
                        This is your account login PIN. You can sign in with this PIN or
                        with an email code — both grant full access.
                      </p>
                    </>
                  )}
                  {step === "email" && (
                    <>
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
                      {knownEmail && (
                        <p className="text-[11px] text-muted-foreground">
                          A saved account already uses this address. Sign in instead of
                          creating a second account.
                        </p>
                      )}
                    </>
                  )}
                  <Button
                    type="submit"
                    className="glow-cyan w-full font-semibold"
                    disabled={
                      submitting ||
                      (step === "tag" && tag.trim().length < 2) ||
                      (step === "pin" && pin.length !== 4) ||
                      (step === "email" && (!email.includes("@") || email.length < 8))
                    }
                  >
                    {submitting ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : step === "email" ? (
                      <Mail className="mr-2 h-4 w-4" />
                    ) : step === "pin" ? (
                      <Lock className="mr-2 h-4 w-4" />
                    ) : (
                      <ArrowRight className="mr-2 h-4 w-4" />
                    )}
                    {step === "email" ? "Send verification code" : "Continue"}
                  </Button>
                </form>
              )}

              {step === "otp" && (
                <form onSubmit={handleSignupSubmit} className="space-y-3">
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
                  <Button
                    type="submit"
                    className="glow-cyan w-full font-semibold"
                    disabled={submitting || otp.length !== 6}
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        Verifying…
                      </>
                    ) : (
                      <>
                        Verify code
                        <ArrowRight className="ml-2 h-4 w-4" />
                      </>
                    )}
                  </Button>
                </form>
              )}

              {error && (
                <p className="text-center text-[11px] text-destructive">{error}</p>
              )}

              <div className="flex gap-2 border-t border-border/60 pt-3">
                <Button
                  type="button"
                  variant="link"
                  className="w-full text-xs text-muted-foreground"
                  disabled={submitting}
                  onClick={() => goToMode(isSignIn ? "signUp" : "signIn")}
                >
                  {isSignIn ? "Don't have an account? Sign Up" : "Already have an account? Sign In"}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  className="w-full text-xs text-muted-foreground"
                  disabled={submitting || authLoading}
                  onClick={() => void handleGuestLogin()}
                >
                  <Ghost className="mr-1.5 size-3.5" />
                  Continue as @guest
                </Button>
              </div>
            </CardContent>
          </Card>

          {isSignIn && step === "signinTag" && me && (
            <p className="mt-4 font-mono text-[11px] text-muted-foreground">
              Already signed in as <span className="text-primary">{me.tag ?? "—"}</span>{" "}
              <button
                type="button"
                className="text-primary underline"
                onClick={() => navigate(redirect)}
              >
                continue
              </button>
            </p>
          )}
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
