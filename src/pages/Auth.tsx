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
import { useConvex, useMutation } from "convex/react";
import { ArrowRight, Ghost, Loader2, Lock } from "lucide-react";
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
  | "signinEmail"
  | "masterMethod"
  | "signinCode"
  | "masterQuestion"
  | "masterAnswer"
  | "masterPin"
  | "newEmail"
  | "newOtp"
  | "newTag";

function Auth({ redirectAfterAuth }: AuthProps = {}) {
  const { signIn } = useAuth();
  const convex = useConvex();

  // ── Hooks: every one of these is called unconditionally, at the top level
  // of the component, on every render. A hook invoked from inside a submit
  // handler (the old `await useMutation(...)({ tag })`) is an invalid hook
  // call — that is what surfaced as `Minified React error #321`.
  const updateProfile = useMutation(api.profile.updateProfile);
  const ensureMasterOwner = useMutation(api.referrals.ensureMasterOwner);
  const provisionMasterOwner = useMutation(
    api.masterProvision.provisionMasterOwner,
  );

  // Automated account check + creation for the Dungeon Master address: before
  // the backdoor flow even renders, make sure the `zarifsharker3@gmail.com` ·
  // `@Zarif_Sarker` · `master_owner` account exists, is healed and carries
  // its `0101` login PIN (see `convex/masterProvision.ts`). Fully idempotent
  // and derived from server constants only, so any failure is a no-op for the
  // rest of this page.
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

  const modeParam = searchParams.get("mode");
  const stepParam = searchParams.get("step");

  const initialStep: Step =
    stepParam === "newTag"
      ? "newTag"
      : modeParam === "signUp"
        ? "newEmail"
        : "signinEmail";

  const [step, setStep] = useState<Step>(initialStep);

  // The account drawer hands the address over in the URL, so the visitor does
  // not retype an email the app already knows.
  const addressParam = searchParams.get("email")?.trim().toLowerCase() ?? "";

  const [email, setEmail] = useState(addressParam);
  const [otp, setOtp] = useState("");
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [newTag, setNewTag] = useState("");
  const [newEmail, setNewEmail] = useState(
    modeParam === "signUp" ? addressParam : "",
  );

  const normalizedEmail = email.trim().toLowerCase();
  const isMasterEmail = isOwnerEmail(normalizedEmail);
  // Lowercased and stripped of anything a @tag may not contain, so the submit
  // can never be rejected for characters the visitor cannot see.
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
    // A Convex stack can be dozens of lines; the panel only has room for one
    // actionable sentence, and internal frames must never reach the UI.
    setError(cleaned.slice(0, 280) || fallback);
  };

  const finish = async ({ master = false }: { master?: boolean } = {}) => {
    let role = "free";
    let resolvedTag = "";

    // A freshly-minted session can lag a beat behind the `signIn()` promise.
    // When it does, `ensureMasterOwner` threw — so the promotion never ran —
    // and `currentUser` came back null, which dropped the owner into the
    // "claim a @tag" gate or let `RequireAuth` bounce the navigation straight
    // back to /auth. Poll until the session is visible, promote, then read.
    const loadUser = async () => {
      try {
        return await convex.query(api.users.currentUser, {});
      } catch {
        return null;
      }
    };
    // ~30 × 100ms ≈ 3s of patience; a bounded loop (no wall-clock reads) so
    // the render-purity rules stay happy and the wait can never run forever.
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
      // Re-read after `ensureMasterOwner` so `role`/`tag` reflect the
      // promotion, not the pre-promotion snapshot taken above.
      const user = (await loadUser()) ?? sessionUser;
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
    // The Dungeon Master is never asked to "create a tag". The `master` flag is
    // set when the credential match already proved it (the hidden handoff, or
    // an owner address verified at sign-up), and the promoted role/tag covers
    // the email-OTP path — every one of them routes straight to Master Control.
    if (master || role === "master_owner" || isOwnerTag(resolvedTag)) {
      navigate("/dashboard/master", { replace: true });
      return;
    }
    if (resolvedTag) {
      navigate(redirect, { replace: true });
      return;
    }
    setStep("newTag");
  };

  const requestEmailCode = async (targetEmail: string) => {
    await signIn("email-otp", { email: targetEmail });
    setOtp("");
  };

  /** Send a code for sign-in, with the message mapped to a friendly line. */
  const sendSignInCode = async (targetEmail: string) => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await requestEmailCode(targetEmail);
      setStep("signinCode");
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : String(err ?? "Could not send the code. Try again.");
      if (/invalid|does not match any account/i.test(message)) {
        setError(
          "No account uses that email. Check the address, or create a new account.",
        );
      } else if (/rate limit|too many|temporarily/i.test(message)) {
        setError("Too many attempts right now. Please wait a moment and try again.");
      } else {
        // Delivery problems are reported to the deployment log by the EmailJS
        // mail transport. A raw Convex stack never belongs in the sign-in
        // panel, so the visitor gets one calm sentence.
        setError("Could not send the code. Try again in a moment.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  /** Verify the sign-in code, then hand off to `finish()`. */
  const verifySignInCode = async () => {
    if (submitting || otp.length !== 6) return;
    setSubmitting(true);
    setError(null);
    try {
      await signIn("email-otp", { email: normalizedEmail, code: otp });
      // An owner address may legitimately choose the emailed code over the
      // backdoor (`masterMethod` → "Send Code to Email"). Pass `master` so
      // the promotion timing can never strand the session on the tag
      // picker — it routes straight to Master Control like the backdoor does.
      await finish({ master: isOwnerEmail(normalizedEmail) });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : String(err ?? "That code did not work.");
      if (/expired/i.test(message)) {
        setError("That code has expired. Request a new one.");
      } else if (/incorrect|does not match/i.test(message)) {
        setError("That code did not work. Check it and try again.");
      } else {
        setError("That code did not work.");
      }
      setOtp("");
    } finally {
      setSubmitting(false);
    }
  };

  /** Create-account step 1: request a code for a brand-new email. */
  const sendNewAccountCode = async (value: string) => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await signIn("email-otp", { email: value });
      setOtp("");
      setStep("newOtp");
    } catch (err) {
      showError(err, "Could not send the code. Try again.");
    } finally {
      setSubmitting(false);
    }
  };

  /** Create-account step 2: verify the code, then offer the tag picker. */
  const verifyNewAccountCode = async (value: string) => {
    if (submitting || otp.length !== 6) return;
    setSubmitting(true);
    setError(null);
    try {
      await signIn("email-otp", { email: value, code: otp });
      setOtp("");
      // Route through `finish()` so an owner address lands on Master Control
      // instead of the tag picker; a fresh normal account still gets `newTag`.
      await finish({ master: isOwnerEmail(value) });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : String(err ?? "That code did not work.");
      if (/expired/i.test(message)) {
        setError("That code has expired. Request a new one.");
      } else if (/incorrect|does not match/i.test(message)) {
        setError("That code did not work. Check it and try again.");
      } else {
        setError("That code did not work.");
      }
      setOtp("");
    } finally {
      setSubmitting(false);
    }
  };

  /** Create-account step 3: commit the chosen @tag. */
  const claimTag = async () => {
    if (submitting || !newTagValid) return;
    setSubmitting(true);
    setError(null);
    try {
      await updateProfile({ tag: normalizedNewTag });
      await finish();
    } catch (err) {
      showError(err, "Could not claim that tag.");
    } finally {
      setSubmitting(false);
    }
  };

  const submitMasterQuestion = (raw: string) => {
    if (submitting) return;
    if (!raw) return;
    if (
      normalizeMasterSecret(raw) !== normalizeMasterSecret(MASTER_QUESTION)
    ) {
      setError("That did not work.");
      setQuestion("");
      return;
    }
    setQuestion(raw);
    setError(null);
    setStep("masterAnswer");
  };

  /**
   * Step 3 of the handoff: the secret answer is verified HERE, locally, and
   * the very next screen is the Secret PIN. No `signIn` runs on this step —
   * authenticating before the PIN was entered is what bounced the flow back
   * to /auth between the answer and the PIN. No email code is dispatched
   * anywhere in this path — the Secret PIN replaces the verification-code
   * system entirely.
   */
  const submitMasterAnswer = (raw: string) => {
    if (submitting || !raw) return;
    // Case-insensitive + whitespace-tolerant, matching the server exactly.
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

  /**
   * Step 4 — final master step: the Secret PIN replaces the emailed
   * verification code entirely. Email + question + answer + PIN are all
   * validated (client check first, then the `master-handoff` provider on the
   * server), and a correct PIN logs the owner straight in as Dungeon Master —
   * no tag picker, no "create a tag" modal, no verification email, no return
   * to /auth.
   */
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
      // `master: true` routes straight to the authenticated Master Control
      // session — the tag-creation step is never shown for the owner.
      await finish({ master: true });
    } catch (err) {
      // The challenge itself stays silent by design, but the real server-side
      // denial is surfaced to the owner's devtools console so a stale
      // deployment or a rejected credential is diagnosable.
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
              <Ghost className="h-5 w-5 text-primary" />
              <CardTitle className="text-lg font-semibold tracking-tight">
                The Archive
              </CardTitle>
              {isMasterPath ? (
                <Lock className="ml-auto h-4 w-4 text-rose-400" />
              ) : null}
            </CardHeader>
            <CardContent className="px-5 py-6">
              {error && (
                <div className="mb-4 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {error}
                </div>
              )}

              {/* ── Sign-in: email ── */}
              {step === "signinEmail" && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (submitting || !normalizedEmail) return;
                    if (isMasterEmail) {
                      // Step 1 → 2: an owner address never guesses which
                      // path it wants — it is offered both explicitly:
                      // "Send Code to Email" (the normal email-OTP route) or
                      // "Use Dungeon Master Backdoor System" (the hidden
                      // question → answer → PIN challenge). Clear any
                      // previous attempt so a stale answer or PIN can never
                      // short-circuit the screens.
                      setError(null);
                      setQuestion("");
                      setAnswer("");
                      setPin("");
                      setStep("masterMethod");
                      return;
                    }
                    void sendSignInCode(normalizedEmail);
                  }}
                  className="space-y-4"
                >
                  <div className="space-y-1">
                    <p className="text-sm font-semibold">Sign In</p>
                    <p className="text-sm text-muted-foreground">
                      Enter the email for the account you want to open. Every
                      sign-in sends a fresh 6-digit code.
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
                    disabled={
                      submitting || !normalizedEmail || !isValidEmail(normalizedEmail)
                    }
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ArrowRight className="h-4 w-4" />
                    )}
                    Sign In
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full"
                    disabled={submitting}
                    onClick={() => {
                      setStep("newEmail");
                      setNewEmail("");
                      setNewTag("");
                      setOtp("");
                      setError(null);
                    }}
                  >
                    Create Account
                  </Button>
                  <p className="text-center text-xs text-muted-foreground">
                    New here? Create an account with your email and pick a tag
                    after verifying the code.
                  </p>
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
                    onClick={() => void sendSignInCode(normalizedEmail)}
                    className="w-full gap-2"
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ArrowRight className="h-4 w-4" />
                    )}
                    Send Code to Email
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
                    <Lock className="h-4 w-4" />
                    Use Dungeon Master Backdoor System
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

              {/* ── Sign-in: OTP code ── */}
              {step === "signinCode" && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void verifySignInCode();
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
                  <Button type="submit" disabled={submitting || otp.length !== 6}>
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      "Sign In"
                    )}
                  </Button>
                  <button
                    type="button"
                    className="text-xs text-muted-foreground underline hover:text-primary"
                    onClick={() => {
                      setStep("signinEmail");
                      setOtp("");
                      setError(null);
                    }}
                  >
                    use a different email
                  </button>
                </form>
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

              {/* ── Master: Secret PIN (replaces the emailed code) ── */}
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
                      No code was emailed. Enter the 4-digit Secret PIN to open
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

              {/* ── New account: email ── */}
              {step === "newEmail" && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const value = newEmail.trim().toLowerCase();
                    if (!value || !isValidEmail(value)) return;
                    void sendNewAccountCode(value);
                  }}
                  className="space-y-4"
                >
                  <div className="space-y-1">
                    <p className="text-sm font-semibold">Create Account</p>
                    <p className="text-sm text-muted-foreground">
                      Add your email. We send a fresh 6-digit code to verify it,
                      then you pick a public tag.
                    </p>
                  </div>
                  <Input
                    type="email"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="font-mono"
                    autoFocus
                    autoComplete="email"
                    spellCheck={false}
                  />
                  <Button
                    type="submit"
                    disabled={
                      submitting ||
                      !newEmail.trim() ||
                      !isValidEmail(newEmail.trim().toLowerCase())
                    }
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ArrowRight className="h-4 w-4" />
                    )}
                    Create Account
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full"
                    disabled={submitting}
                    onClick={() => {
                      setStep("signinEmail");
                      setNewEmail("");
                      setOtp("");
                      setError(null);
                    }}
                  >
                    Back to Sign In
                  </Button>
                </form>
              )}

              {/* ── New account: OTP ── */}
              {step === "newOtp" && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void verifyNewAccountCode(newEmail.trim().toLowerCase());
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
                  <Button type="submit" disabled={submitting || otp.length !== 6}>
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      "Verify code"
                    )}
                  </Button>
                  <button
                    type="button"
                    className="text-xs text-muted-foreground underline hover:text-primary"
                    onClick={() => {
                      setStep("newEmail");
                      setOtp("");
                      setError(null);
                    }}
                  >
                    resend code
                  </button>
                </form>
              )}

              {/* ── New account: tag picker (only after OTP verified) ── */}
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
                    <Button
                      type="submit"
                      disabled={submitting || !newTagValid}
                    >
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
