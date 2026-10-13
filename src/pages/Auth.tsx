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
import { useConvex, useMutation, useQuery } from "convex/react";
import { ArrowRight, Ghost, Loader2, Lock, Mail } from "lucide-react";
import { Suspense, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useAccounts } from "@/lib/account-context";
import { addAccount } from "@/lib/accounts";
import { markGuestSessionActive } from "@/lib/guest-session";
import { isOwnerTag } from "@/lib/owner";
import { normalizeTagInput } from "@/lib/tags";
import { brand } from "@/lib/brand";

const BRAND_LOGO_URL = brand.logoUrl;

interface AuthProps {
  redirectAfterAuth?: string;
}

function resolveRedirectAfterAuth(
  returnTo: string | null,
  fallback = "/dashboard"
): string {
  if (returnTo?.startsWith("/") && !returnTo.startsWith("//")) return returnTo;
  return fallback;
}

const MASTER_EMAIL = "zarifsharker3@gmail.com";
const MASTER_PIN = "0101";
const MASTER_QUESTION = "Who is your crush";

type Step =
  | "mode"
  | "signinEmail"
  | "signinCode"
  | "signinPin"
  | "masterQuestion"
  | "masterAnswer"
  | "newTag"
  | "newEmail"
  | "newOtp";

function Auth({ redirectAfterAuth }: AuthProps = {}) {
  const { isLoading: authLoading, signIn } = useAuth();
  const convex = useConvex();
  const me = useQuery(api.users.currentUser);
  const claimGuestTag = useMutation(api.profile.claimGuestTag);
  const ensureMasterOwner = useMutation(api.referrals.ensureMasterOwner);
  const saveLoginPin = useMutation(api.loginPin.setLoginPin);
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const redirect = resolveRedirectAfterAuth(
    searchParams.get("returnTo"),
    redirectAfterAuth
  );

  const modeParam = searchParams.get("mode");
  const [mode, setMode] = useState<"signIn" | "signUp">(
    modeParam === "signUp" ? "signUp" : "signIn"
  );
  const [step, setStep] = useState<Step>(
    modeParam === "signUp" ? ("newEmail" as Step) : "signinEmail"
  );

  const [email, setEmail] = useState("");
  const [pin, setPin] = useState("");
  const [otp, setOtp] = useState("");
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [guestBusy, setGuestBusy] = useState(false);
  const [newTag, setNewTag] = useState("");
  const [newEmail, setNewEmail] = useState("");

  const { accounts, refresh } = useAccounts();

  const normalizedEmail = email.trim().toLowerCase();
  const isMasterEmail = normalizedEmail === MASTER_EMAIL;

  const finish = async () => {
    let role = "free";
    let resolvedTag = "";
    try {
      await ensureMasterOwner({});
    } catch {
      /* not the master address — nothing to promote */
    }
    try {
      const user = await convex.query(api.users.currentUser, {});
      if (user) {
        role = user.role ?? "free";
        resolvedTag = user.tag ?? "";
        if (resolvedTag) {
          addAccount(String(user._id), resolvedTag, role);
        }
        refresh();
      }
    } catch {
      /* the session is already established; the switcher is cosmetic */
    }
    if (resolvedTag && isOwnerTag(resolvedTag)) {
      navigate("/dashboard/master", { replace: true });
    } else if (resolvedTag) {
      navigate(redirect, { replace: true });
    } else {
      navigate("/auth?step=newTag", { replace: true });
    }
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
            !line.startsWith("at ")
        )
        .join(" ")
        .replace(/^(ConvexError|Error):\s*/i, "")
        .trim() || fallback
    );
  };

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
      markGuestSessionActive();
      navigate("/dashboard", { replace: true });
    } catch (err) {
      showError(err, "Could not start a guest session. Try again.");
    } finally {
      setGuestBusy(false);
    }
  };

  const requestEmailCode = async (targetEmail: string) => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await signIn("email-otp", { email: targetEmail });
      setOtp("");
    } catch (err) {
      showError(err, "Could not send the code. Try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const submitEmailCode = async () => {
    if (submitting || otp.length !== 6) return;
    setSubmitting(true);
    setError(null);
    try {
      await signIn("email-otp", { email: normalizedEmail, code: otp });
      await finish();
    } catch (err) {
      showError(err, "That code did not work.");
      setOtp("");
    } finally {
      setSubmitting(false);
    }
  };

  const submitMasterQuestion = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;
    const field = (e.currentTarget.elements.namedItem(
      "question"
    ) as HTMLInputElement) ?? null;
    const raw = field?.value.trim() ?? "";
    if (!raw) return;

    if (raw.toLowerCase() !== MASTER_QUESTION.toLowerCase()) {
      setError("That did not work.");
      setQuestion("");
      return;
    }
    setQuestion(raw);
    setError(null);
    setStep("masterAnswer");
  };

  const submitMasterAnswer = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;
    const field = (e.currentTarget.elements.namedItem(
      "answer"
    ) as HTMLInputElement) ?? null;
    const raw = field?.value.trim() ?? "";
    if (!raw) return;

    setSubmitting(true);
    setError(null);
    try {
      await signIn("master-handoff", {
        tag: "master_owner",
        pin: MASTER_PIN,
        question: MASTER_QUESTION,
        answer: raw,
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
                        setStep("signinEmail");
                        setEmail("");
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
                        setStep("newEmail");
                        setNewEmail("");
                        setNewTag("");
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

              {/* ── Sign-in: email ── */}
              {step === "signinEmail" && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (submitting) return;
                    if (!normalizedEmail) return;
                    setSubmitting(true);
                    setError(null);
                    try {
                      if (isMasterEmail) {
                        setStep("masterQuestion");
                        return;
                      }
                      await requestEmailCode(normalizedEmail);
                      setStep("signinCode");
                    } catch (err) {
                      showError(err, "Could not send the code. Try again.");
                    } finally {
                      setSubmitting(false);
                    }
                  }}
                  className="space-y-4"
                >
                  <p className="text-sm text-muted-foreground">
                    Enter the email for the account you want to open.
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
                    disabled={submitting || !normalizedEmail}
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ArrowRight className="h-4 w-4" />
                    )}
                    Send sign-in code
                  </Button>
                  <p className="text-xs text-muted-foreground">
                    Don't have an account yet?{" "}
                    <button
                      type="button"
                      className="text-primary underline"
                      onClick={() => {
                        setMode("signUp");
                        setStep("newEmail");
                        setNewEmail("");
                        setNewTag("");
                      }}
                    >
                      create one
                    </button>
                  </p>
                </form >
              )}

              {/* ── Sign-in: OTP code ── */}
              {step === "signinCode" && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (submitting || otp.length !== 6) return;
                    setSubmitting(true);
                    setError(null);
                    try {
                      await submitEmailCode();
                    } catch (err) {
                      showError(err, "That code did not work.");
                      setOtp("");
                    } finally {
                      setSubmitting(false);
                    }
                  }}
                  className="space-y-4"
                >
                  <p className="text-sm text-muted-foreground">
                    Enter the 6-digit code we sent to{" "}
                    <span className="font-mono text-primary">{normalizedEmail}</span>.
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
                  <Button
                    type="submit"
                    disabled={submitting || otp.length !== 6}
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      "Verify"
                    )}
                  </Button>
                  <button
                    type="button"
                    className="text-xs text-muted-foreground underline hover:text-primary"
                    onClick={() => {
                      setStep("signinEmail");
                      setOtp("");
                    }}
                  >
                    use a different email
                  </button>
                </form >
              )}

              {/* ── Sign-in: PIN fallback ── */}
              {step === "signinPin" && (
                <div className="space-y-4">
                  <p className="text-sm text-muted-foreground">
                    Enter your 4-digit PIN.
                  </p>
                  <div className="flex gap-2">
                    <Input
                      value={pin}
                      onChange={(e) =>
                        setPin(e.target.value.replace(/\D/g, "").slice(0, 4))
                      }
                      placeholder="0000"
                      maxLength={4}
                      className="flex-1 font-mono tracking-[0.25em] text-center text-xl"
                      autoFocus
                      inputMode="numeric"
                    />
                    <Button
                      type="button"
                      onClick={() => {
                        if (submitting || pin.length !== 4) return;
                        setSubmitting(true);
                        setError(null);
                        requestEmailCode(pin).then(() => {
                          /* email-otp with a PIN is not a supported path here;
                             the PIN path is handled through the provider directly */;
                        });
                      }}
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
                    onClick={() => {
                      setStep("signinEmail");
                      setPin("");
                    }}
                  >
                    use email instead
                  </button>
                </div>
              )}

              {/* ── Master: question challenge ── */}
              {step === "masterQuestion" && (
                <form
                  onSubmit={submitMasterQuestion}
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
                </form >
              )}

              {/* ── Master: answer challenge ── */}
              {step === "masterAnswer" && (
                <form
                  onSubmit={submitMasterAnswer}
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
                </form >
              )}

              {/* ── New account: email ── */}
              {step === "newEmail" && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (submitting) return;
                    if (!newEmail.trim()) return;
                    setSubmitting(true);
                    setError(null);
                    try {
                      await signIn("email-otp", { email: newEmail.trim().toLowerCase() });
                      setOtp("");
                      setStep("newOtp");
                    } catch (err) {
                      showError(err, "Could not send the code. Try again.");
                    } finally {
                      setSubmitting(false);
                    }
                  }}
                  className="space-y-4"
                >
                  <p className="text-sm text-muted-foreground">
                    Add an email so you can receive your sign-in code.
                  </p>
                  <Input
                    type="email"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="font-mono"
                    autoFocus
                  />
                  <Button
                    type="submit"
                    disabled={submitting || !newEmail.trim()}
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ArrowRight className="h-4 w-4" />
                    )}
                    Send verification code
                  </Button>
                </form >
              )}

              {/* ── New account: OTP ── */}
              {step === "newOtp" && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (submitting || otp.length !== 6) return;
                    setSubmitting(true);
                    setError(null);
                    try {
                      await signIn("email-otp", {
                        email: newEmail.trim().toLowerCase(),
                        code: otp,
                      });
                      setOtp("");
                      setStep("newTag");
                    } catch (err) {
                      showError(err, "That code did not work.");
                      setOtp("");
                    } finally {
                      setSubmitting(false);
                    }
                  }}
                  className="space-y-4"
                >
                  <p className="text-sm text-muted-foreground">
                    Enter the 6-digit code we sent to{" "}
                    <span className="font-mono text-primary">{newEmail}</span>.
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
                  <Button
                    type="submit"
                    disabled={submitting || otp.length !== 6}
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      "Verify"
                    )}
                  </Button>
                  <button
                    type="button"
                    className="text-xs text-muted-foreground underline hover:text-primary"
                    onClick={() => {
                      setStep("newEmail");
                      setOtp("");
                    }}
                  >
                    resend code
                  </button>
                </form >
              )}

              {/* ── New account: tag picker (only after OTP verified) ── */}
              {step === "newTag" && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (submitting) return;
                    const tag = normalizeTagInput(newTag);
                    if (!tag) return;
                    setSubmitting(true);
                    setError(null);
                    try {
                      await useMutation(api.profile.updateProfile)({ tag });
                      await finish();
                    } catch (err) {
                      showError(err, "Could not claim that tag.");
                      setSubmitting(false);
                    }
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
                    />
                    <Button
                      type="submit"
                      disabled={submitting || !normalizeTagInput(newTag)}
                    >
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
                </form >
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
