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
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { addAccount } from "@/lib/accounts";
import { markGuestSessionActive } from "@/lib/guest-session";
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
const MASTER_PIN = "0101";
const MASTER_QUESTION = "Who is your crush";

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
  const [guestBusy, setGuestBusy] = useState(false);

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

  // Live availability for the Create Account step. Index-only on the server and
  // debounced at 300 ms here, so typing a handle never fires a query per
  // keystroke and never scans the users table.
  const debouncedTag = useDebouncedValue(normalizedTag, 300);
  const signUpAvailability = useQuery(
    api.profile.tagAvailable,
    mode === "signUp" && normalizedTag && debouncedTag === normalizedTag
      ? { tag: normalizedTag }
      : "skip",
  );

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

  /**
   * Guest mode — an anonymous session plus a server-allocated `@guest_N`
   * handle.
   *
   * The visitor never types, chooses or edits anything: the server hands out
   * the next number in its sequence. The account is not added to the local
   * account switcher, because a guest session must leave nothing behind —
   * `GuestSessionGuard` signs it out and purges every local trace as soon as
   * the tab is closed or reloaded.
   */
  const startGuestSession = async () => {
    if (guestBusy) return;
    setGuestBusy(true);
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
      // Records that THIS document load created the session, so the guard does
      // not tear down the session it was just given.
      markGuestSessionActive();
      navigate("/dashboard", { replace: true });
    } catch (err) {
      showError(err, "Could not start a guest session. Try again.");
    } finally {
      setGuestBusy(false);
    }
  };

  const submitTagLookup = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;
    if (!normalizedTag) return;

    // The master handle is materialised lazily: `master-handoff` creates the
    // @master_owner row itself, so on a fresh deployment a tag lookup would
    // answer "no account" and dead-end the only way in. Gate on the 4-digit
    // key instead (still re-validated server-side by the provider).
    if (isMasterHandle) {
      if (pin !== MASTER_PIN) {
        setError("That key did not work.");
        setPin("");
        return;
      }
      setQuestion("");
      setAnswer("");
      setError(null);
      // `pin` is deliberately kept: `master-handoff` re-validates tag + PIN +
      // question + answer together, so clearing it here would make the final
      // step fail with "invalid master PIN".
      setStep("masterQuestion");
      return;
    }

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
        maskedEmail: found.maskedEmail,
      });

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

    if (rawQuestion.toLowerCase() !== MASTER_QUESTION.toLowerCase()) {
      setError("That did not work.");
      setQuestion("");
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

  return (
    <div className="relative flex min-h-dvh flex-col overflow-hidden bg-background">
      <div className="bg-grid pointer-events-none absolute inset-0 opacity-60" />
      <div className="pointer-events-none absolute -top-40 left-1/2 h-96 w-[46rem] -translate-x-1/2 rounded-full bg-primary/12 blur-[130px]" />

      <div className="relative flex flex-1 items-center justify-center p-5">
        <div className="flex h-full flex-col items-center justify-center">
          <Card className="glass scanlines w-[min(92vw,400px)] rounded-2xl border">
            <CardHeader className="flex flex-row items-center gap-3 border-b px-5 py-4">
              <Ghost className="h-5 w-5 text-primary" />
              <CardTitle className="text-lg font-semibold tracking-tight">
                The Archive
              </CardTitle>
              {step === "masterQuestion" || step === "masterAnswer" ? (
                <Lock className="ml-auto h-4 w-4 text-rose-400" />
              ) : null}
            </CardHeader>
            <CardContent className="px-5 py-6">
              {error && (
                <div className="mb-4 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {error}
                </div>
              )}

              {/* ── Mode picker ── */}
              {step === "mode" && (
                <div className="space-y-4">
                  <p className="text-sm text-muted-foreground">
                    Welcome back. Choose how you want to continue.
                  </p>
                  <div className="space-y-2">
                    <Button
                      type="button"
                      className="w-full justify-start"
                      onClick={() => {
                        setMode("signIn");
                        setStep("signinTag");
                        setTag("");
                        setPin("");
                      }}
                    >
                      Sign in
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full justify-start"
                      onClick={() => {
                        setMode("signUp");
                        setStep("tag");
                        setTag("");
                      }}
                    >
                      Create an account
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      className="w-full justify-start gap-2"
                      disabled={guestBusy}
                      onClick={() => void startGuestSession()}
                    >
                      {guestBusy ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <Ghost className="size-4" />
                      )}
                      Continue as guest
                    </Button>
                    <p className="text-xs text-muted-foreground">
                      Guest sessions are temporary and session-based. Your
                      handle is assigned automatically and everything is
                      cleared when you close this tab.
                    </p>
                  </div>
                </div>
              )}

              {/* ── Sign-in: tag lookup ── */}
              {step === "signinTag" && (
                <form onSubmit={submitTagLookup} className="space-y-4">
                  <p className="text-sm text-muted-foreground">
                    {isMasterHandle
                      ? "Master access — tag and 4-digit key."
                      : "Enter your tag to sign in."}
                  </p>
                  <div className="flex gap-2">
                    <Input
                      value={tag}
                      onChange={(e) => setTag(e.target.value)}
                      placeholder="@your-tag"
                      className="flex-1 font-mono"
                      autoFocus={!isMasterHandle}
                    />
                  </div>
                  {isMasterHandle && (
                    <Input
                      value={pin}
                      onChange={(e) =>
                        setPin(e.target.value.replace(/\D/g, "").slice(0, 4))
                      }
                      placeholder="••••"
                      maxLength={4}
                      inputMode="numeric"
                      autoComplete="off"
                      className="text-center font-mono text-lg tracking-[0.4em]"
                      autoFocus
                    />
                  )}
                  <Button
                    type="submit"
                    className="w-full gap-2"
                    disabled={
                      submitting ||
                      !normalizedTag ||
                      (isMasterHandle && pin.length !== 4)
                    }
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ArrowRight className="h-4 w-4" />
                    )}
                    Continue
                  </Button>
                  {!isMasterHandle && (
                    <p className="text-xs text-muted-foreground">
                      Don't have a tag yet?{" "}
                      <button
                        type="button"
                        className="text-primary underline"
                        onClick={() => {
                          setMode("signUp");
                          setStep("tag");
                        }}
                      >
                        create one
                      </button>
                    </p>
                  )}
                </form>
              )}

              {/* ── Sign-in: method choice (email vs PIN) ── */}
              {step === "signinMethod" && account && (
                <div className="space-y-4">
                  <p className="text-sm text-muted-foreground">
                    Sign in as <span className="font-mono text-primary">{normalizedTag}</span>
                    {account.maskedEmail ? (
                      <span className="text-muted-foreground">
                        {" "}
                        ({account.maskedEmail})
                      </span>
                    ) : null}
                  </p>

                  {account.hasEmail && (
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full justify-start gap-2"
                      onClick={startEmailCode}
                    >
                      <Mail className="h-4 w-4" />
                      Send a 6-digit code to email
                    </Button>
                  )}

                  {account.hasPin && (
                    <Button
                      type="button"
                      className="w-full justify-start gap-2"
                      onClick={() => setStep("signinPin")}
                    >
                      <Lock className="h-4 w-4" />
                      Use your 4-digit PIN
                    </Button>
                  )}

                  {!account.hasEmail && !account.hasPin && (
                    <p className="text-sm text-muted-foreground">
                      No sign-in methods are set up for this account yet.
                    </p>
                  )}

                  <button
                    type="button"
                    className="mt-2 text-xs text-muted-foreground underline hover:text-primary"
                    onClick={() => {
                      setStep("signinTag");
                      setTag("");
                    }}
                  >
                    use a different tag
                  </button>
                </div>
              )}

              {/* ── Sign-in: OTP code ── */}
              {step === "signinCode" && (
                <form onSubmit={submitEmailCode} className="space-y-4">
                  <p className="text-sm text-muted-foreground">
                    Enter the 6-digit code we sent to{" "}
                    <span className="font-mono text-primary">{normalizedTag}</span>.
                  </p>
                  <InputOTP
                    value={otp}
                    onChange={(v) => setOtp(v)}
                    maxLength={6}
                    className="w-full"
                  >
                    <InputOTPGroup>
                      {Array.from({ length: 6 }).map((_, i) => (
                        <InputOTPSlot key={i} index={i} />
                      ))}
                    </InputOTPGroup>
                  </InputOTP>
                  <Button type="submit" disabled={submitting || otp.length !== 6}>
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      "Verify"
                    )}
                  </Button>
                  <button
                    type="button"
                    className="text-xs text-muted-foreground underline hover:text-primary"
                    onClick={() => setStep("signinMethod")}
                  >
                    use a different method
                  </button>
                </form>
              )}

              {/* ── Sign-in: PIN ── */}
              {step === "signinPin" && (
                <div className="space-y-4">
                  <p className="text-sm text-muted-foreground">
                    Enter your 4-digit PIN for{" "}
                    <span className="font-mono text-primary">{normalizedTag}</span>.
                  </p>
                  <div className="flex gap-2">
                    <Input
                      value={pin}
                      onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                      placeholder="0000"
                      maxLength={4}
                      className="flex-1 font-mono tracking-[0.25em] text-center text-xl"
                      autoFocus
                      inputMode="numeric"
                    />
                    <Button
                      type="button"
                      onClick={submitSigninPin}
                      disabled={submitting || pin.length !== 4}
                    >
                      {submitting ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        "Unlock"
                      )}
                    </Button>
                  </div>
                  <button
                    type="button"
                    className="text-xs text-muted-foreground underline hover:text-primary"
                    onClick={() => setStep("signinMethod")}
                  >
                    use a different method
                  </button>
                </div>
              )}

              {/* ── Sign-up: tag ── */}
              {step === "tag" && (
                <form onSubmit={(e) => {
                  e.preventDefault();
                  if (submitting) return;
                  if (!normalizedTag) return;
                  setSubmitting(true);
                  setError(null);
                  // Live pre-check only. `authTag.authenticate` re-validates and
                  // COMMITS the handle server-side before any session exists,
                  // so a stale answer here can neither reserve a taken tag nor
                  // block a free one.
                  if (signUpAvailability?.available === false) {
                    setError(`${normalizedTag} is already taken. Pick another.`);
                    setSubmitting(false);
                    return;
                  }
                  setSubmitting(false);
                  setStep("email");
                }} className="space-y-4">
                  <p className="text-sm text-muted-foreground">
                    Pick a tag for your new account.
                  </p>
                  <div className="flex gap-2">
                    <Input
                      value={tag}
                      onChange={(e) => setTag(e.target.value)}
                      placeholder="@your-tag"
                      className="flex-1 font-mono"
                      autoFocus
                    />
                    <Button type="submit" disabled={submitting || !normalizedTag}>
                      {submitting ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <ArrowRight className="h-4 w-4" />
                      )}
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Tags are public and permanent. Choose wisely.
                  </p>
                  {normalizedTag && signUpAvailability && (
                    <p
                      className={`text-xs ${
                        signUpAvailability.available
                          ? "text-primary"
                          : "text-destructive"
                      }`}
                    >
                      {signUpAvailability.available
                        ? `${normalizedTag} is available`
                        : signUpAvailability.reason === "reserved"
                          ? "Handles starting with @guest_ are reserved for guest sessions"
                          : `${normalizedTag} is already taken`}
                    </p>
                  )}
                </form>
              )}

              {/* ── Sign-up: email ── */}
              {step === "email" && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (submitting) return;
                    if (!email) return;
                    setSubmitting(true);
                    setError(null);
                    try {
                      await signIn("tag-auth", {
                        tag: normalizedTag,
                        email,
                        intent: "register",
                      });
                      setOtp("");
                      setStep("otp");
                    } catch (err) {
                      showError(err, "Could not send the code. Try again.");
                    } finally {
                      setSubmitting(false);
                    }
                  }}
                  className="space-y-4"
                >
                  <p className="text-sm text-muted-foreground">
                    Add an email so you can recover this account and receive codes.
                  </p>
                  <Input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="font-mono"
                    autoFocus
                  />
                  <Button
                    type="submit"
                    disabled={submitting || !email}
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      "Send verification code"
                    )}
                  </Button>
                  <button
                    type="button"
                    className="text-xs text-muted-foreground underline hover:text-primary"
                    onClick={() => setStep("tag")}
                  >
                    pick a different tag
                  </button>
                </form>
              )}

              {/* ── Sign-up: OTP ── */}
              {step === "otp" && (
                <form onSubmit={async (e) => {
                  e.preventDefault();
                  if (submitting || otp.length !== 6) return;
                  setSubmitting(true);
                  setError(null);
                  try {
                    await signIn("tag-auth", {
                      tag: normalizedTag,
                      code: otp,
                      intent: "register",
                    });
                    await finish();
                  } catch (err) {
                    showError(err, "That code did not work.");
                    setOtp("");
                  } finally {
                    setSubmitting(false);
                  }
                }} className="space-y-4">
                  <p className="text-sm text-muted-foreground">
                    Enter the 6-digit code we sent to{" "}
                    <span className="font-mono text-primary">{email}</span>.
                  </p>
                  <InputOTP
                    value={otp}
                    onChange={(v) => setOtp(v)}
                    maxLength={6}
                    className="w-full"
                  >
                    <InputOTPGroup>
                      {Array.from({ length: 6 }).map((_, i) => (
                        <InputOTPSlot key={i} index={i} />
                      ))}
                    </InputOTPGroup>
                  </InputOTP>
                  <Button type="submit" disabled={submitting || otp.length !== 6}>
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      "Verify"
                    )}
                  </Button>
                  <button
                    type="button"
                    className="text-xs text-muted-foreground underline hover:text-primary"
                    onClick={() => setStep("email")}
                  >
                    resend code
                  </button>
                </form>
              )}

              {/* ── Master: question challenge ── */}
              {step === "masterQuestion" && (
                <form
                  onSubmit={handleMasterQuestionSubmit}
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
                </form>
              )}

              {/* ── Master: answer challenge ── */}
              {step === "masterAnswer" && (
                <form
                  onSubmit={handleMasterAnswerSubmit}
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
                    Unlock master access
                  </Button>
                </form>
              )}
            </CardContent>
          </Card>

          {step === "masterQuestion" || step === "masterAnswer" ? (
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
