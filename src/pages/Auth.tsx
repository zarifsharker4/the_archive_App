import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useAuth } from "@/hooks/use-auth";
import { api } from "@/convex/_generated/api";
import { useConvex, useMutation } from "convex/react";
import { ArrowRight, Ghost, Loader2, Lock, MailCheck, ShieldCheck } from "lucide-react";
import { Suspense, useEffect, useRef, useState } from "react";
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
  EmailNotVerifiedError,
  confirmEmailCode,
  firebaseErrorMessage,
  readPendingEmail,
  refreshVerificationState,
  registerWithEmail,
  resendVerificationForCurrentUser,
  signInWithEmail,
  signOutFirebase,
} from "@/lib/firebase-auth";
import type { User } from "firebase/auth";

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
  | "signin"
  | "signup"
  | "verifyEmail"
  | "masterMethod"
  | "masterQuestion"
  | "masterAnswer"
  | "masterPin"
  | "newTag";

/**
 * The Archive sign-in screen.
 *
 * Identity is Firebase Email/Password. Signing up sends Firebase's own
 * verification link; the account only becomes usable once that address is
 * verified, and the same Firebase record verifies it on every device. The
 * verified ID token is then exchanged for a Convex session (`signIn("firebase")`),
 * so every role, entitlement and Dungeon Master rule continues to be enforced
 * by the same server code as before.
 *
 * The hidden Dungeon Master path is unchanged: owner email → secret question →
 * secret answer → Secret PIN → `master-handoff`. It deliberately does not go
 * through Firebase, so the owner can always recover the account.
 */
function Auth({ redirectAfterAuth }: AuthProps = {}) {
  const { signIn } = useAuth();
  const convex = useConvex();

  // ── Hooks: every one of these is called unconditionally, at the top level
  // of the component, on every render. A hook invoked from inside a submit
  // handler is an invalid hook call (React error #321).
  const updateProfile = useMutation(api.profile.updateProfile);
  const ensureMasterOwner = useMutation(api.referrals.ensureMasterOwner);
  const provisionMasterOwner = useMutation(
    api.masterProvision.provisionMasterOwner,
  );

  // Automated account check + creation for the Dungeon Master address — fully
  // idempotent and derived from server constants only, so any failure is a
  // no-op for the rest of this page.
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
        ? "signup"
        : "signin";

  const [step, setStep] = useState<Step>(initialStep);

  // Firebase's hosted handler redirects back with `?verified=1`; the success
  // banner is seeded from the URL so no effect has to synchronously set state
  // during its first render pass.
  const verifiedInUrl = searchParams.get("verified") === "1";

  const [email, setEmail] = useState(
    () => searchParams.get("email")?.trim().toLowerCase() ?? "",
  );
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [verifyAddress, setVerifyAddress] = useState(() =>
    verifiedInUrl ? readPendingEmail() : "",
  );
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(() =>
    verifiedInUrl
      ? "Email verified. Sign in with your password to open the Archive."
      : null,
  );
  const [submitting, setSubmitting] = useState(false);
  // An owner address is offered both paths; this lets it choose password
  // sign-in without being bounced back to the choice screen.
  const [passwordPath, setPasswordPath] = useState(false);
  const [newTag, setNewTag] = useState("");

  const normalizedEmail = email.trim().toLowerCase();
  const isMasterEmail = isOwnerEmail(normalizedEmail);
  // Lowercased and stripped of anything a @tag may not contain, so the submit
  // can never be rejected for characters the visitor cannot see.
  const normalizedNewTag = normalizeTagInput(sanitizeTagInput(newTag)).toLowerCase();
  const newTagValid = isValidTag(normalizedNewTag);
  const passwordValid = password.length >= 6;
  const confirmValid = password.length > 0 && password === confirmPassword;

  // Firebase links are single-use; React StrictMode mounts effects twice in
  // development, so the `oobCode` confirmation is guarded.
  const handledLink = useRef(false);

  // A verification link opened directly in the app (`?mode=verifyEmail&oobCode=…`).
  // Firebase's hosted handler covers the normal case; this is the fallback when
  // the code reaches an origin without that handler. All state updates happen
  // inside the promise callbacks, never synchronously in the effect body.
  useEffect(() => {
    const oobCode = searchParams.get("oobCode");
    const mode = searchParams.get("mode");
    if (!oobCode || mode !== "verifyEmail") return;
    if (handledLink.current) return;
    handledLink.current = true;
    void confirmEmailCode(oobCode)
      .then(() => {
        setVerifyAddress(readPendingEmail());
        setNotice("Email verified. Sign in with your password to open the Archive.");
        setStep("signin");
      })
      .catch(() => {
        setError("That verification link is invalid or has already been used.");
        setStep("signin");
      });
  }, [searchParams]);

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

  /**
   * Settle the Archive session once Firebase has proven the address.
   *
   * Role resolution, Dungeon Master promotion and the tag gate are untouched:
   * this is the same `finish` the old flow used, fed by a Convex session
   * minted from the verified Firebase token.
   */
  const finish = async ({ master = false }: { master?: boolean } = {}) => {
    let role = "free";
    let resolvedTag = "";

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
    // the password path — every one of them routes straight to Master Control.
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

  /** Exchange a verified Firebase session for the Archive's Convex session. */
  const connectFirebaseSession = async (firebaseUser: User) => {
    await firebaseUser.reload();
    if (!firebaseUser.emailVerified) {
      setVerifyAddress(firebaseUser.email ?? "");
      setStep("verifyEmail");
      setNotice(null);
      setError(null);
      return;
    }
    const idToken = await firebaseUser.getIdToken(true);
    await signIn("firebase", { idToken });
    await finish({ master: isOwnerEmail(firebaseUser.email ?? "") });
  };

  const goToSignIn = (nextEmail?: string) => {
    if (nextEmail !== undefined) setEmail(nextEmail);
    setPassword("");
    setConfirmPassword("");
    setVerifyAddress("");
    setPasswordPath(false);
    setError(null);
    setStep("signin");
  };

  /** Password sign-in. Unverified accounts are stopped before any session. */
  const submitSignIn = async () => {
    if (submitting) return;
    if (!isValidEmail(normalizedEmail)) {
      setError("Enter a valid email address.");
      return;
    }
    if (!passwordValid) {
      setError("Enter your password (at least 6 characters).");
      return;
    }
    if (isMasterEmail && !passwordPath) {
      setError(null);
      setQuestion("");
      setAnswer("");
      setPin("");
      setStep("masterMethod");
      return;
    }

    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const user = await signInWithEmail(normalizedEmail, password);
      await connectFirebaseSession(user);
    } catch (err) {
      if (err instanceof EmailNotVerifiedError) {
        setVerifyAddress(err.email);
        setStep("verifyEmail");
        setNotice("We sent a verification link to that address. Open it, then continue.");
      } else {
        setError(firebaseErrorMessage(err));
      }
    } finally {
      setSubmitting(false);
    }
  };

  /** Create the Firebase account and send the verification link. */
  const submitSignUp = async () => {
    if (submitting) return;
    if (!isValidEmail(normalizedEmail)) {
      setError("Enter a valid email address.");
      return;
    }
    if (!passwordValid) {
      setError("Use at least 6 characters for your password.");
      return;
    }
    if (!confirmValid) {
      setError("The two passwords do not match.");
      return;
    }

    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const user = await registerWithEmail(normalizedEmail, password);
      setVerifyAddress(user.email ?? normalizedEmail);
      setPassword("");
      setConfirmPassword("");
      setStep("verifyEmail");
      setNotice(
        `Verification link sent to ${user.email ?? normalizedEmail}. Open it to activate the account — it works on any device.`,
      );
    } catch (err) {
      setError(firebaseErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const resendLink = async () => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await resendVerificationForCurrentUser();
      if (result === "already-verified") {
        setNotice("That email is already verified — continue below.");
      } else {
        setNotice(`A fresh verification link is on its way to ${result}.`);
      }
    } catch (err) {
      setError(firebaseErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const checkVerification = async () => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const user = await refreshVerificationState();
      if (!user) {
        setError("Sign in with your email and password, then check again.");
        return;
      }
      if (!user.emailVerified) {
        setError(
          "That link has not been confirmed yet. Open the newest email, then try again.",
        );
        return;
      }
      await connectFirebaseSession(user);
    } catch (err) {
      setError(firebaseErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const abandonVerification = async () => {
    await signOutFirebase();
    setVerifyAddress("");
    goToSignIn("");
  };

  /** Create-account final step: commit the chosen @tag. */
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
   * the very next screen is the Secret PIN. No sign-in runs on this step and no
   * email is involved anywhere in this path.
   */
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

  /**
   * Step 4 — the Secret PIN replaces any emailed code entirely. Email +
   * question + answer + PIN are all validated (client check first, then the
   * `master-handoff` provider on the server), and a correct PIN logs the owner
   * straight in as Dungeon Master — no tag picker, no return to /auth.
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
              <Ghost className="h-5 w-5 text-primary" />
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

              {/* ── Sign in: email + password ── */}
              {step === "signin" && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void submitSignIn();
                  }}
                  className="space-y-4"
                >
                  <div className="space-y-1">
                    <p className="text-sm font-semibold">Sign In</p>
                    <p className="text-sm text-muted-foreground">
                      Email and password. Accounts are protected by Firebase and
                      must be verified by email.
                    </p>
                  </div>
                  <Input
                    type="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      setPasswordPath(false);
                    }}
                    placeholder="you@example.com"
                    className="font-mono"
                    autoFocus
                    autoComplete="email"
                    spellCheck={false}
                  />
                  <Input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="password"
                    autoComplete="current-password"
                  />
                  <Button
                    type="submit"
                    className="w-full"
                    disabled={
                      submitting || !normalizedEmail || !passwordValid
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
                      setPassword("");
                      setConfirmPassword("");
                      setStep("signup");
                      setError(null);
                      setNotice(null);
                    }}
                  >
                    Create Account
                  </Button>
                  <p className="text-center text-xs text-muted-foreground">
                    New here? Create an account, verify the link Firebase emails
                    you, then pick a tag.
                  </p>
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

              {/* ── Create account: email + password ── */}
              {step === "signup" && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void submitSignUp();
                  }}
                  className="space-y-4"
                >
                  <div className="space-y-1">
                    <p className="text-sm font-semibold">Create Account</p>
                    <p className="text-sm text-muted-foreground">
                      Firebase sends a verification link to this address. Open it
                      to activate the account, then choose your @tag.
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
                  <Input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="password (6+ characters)"
                    autoComplete="new-password"
                  />
                  <Input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="confirm password"
                    autoComplete="new-password"
                  />
                  {confirmPassword.length > 0 && !confirmValid && (
                    <p className="font-mono text-[11px] text-destructive">
                      The two passwords do not match.
                    </p>
                  )}
                  <Button
                    type="submit"
                    className="w-full"
                    disabled={
                      submitting ||
                      !normalizedEmail ||
                      !passwordValid ||
                      !confirmValid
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
                    variant="ghost"
                    className="w-full"
                    disabled={submitting}
                    onClick={() => goToSignIn()}
                  >
                    Back to Sign In
                  </Button>
                </form>
              )}

              {/* ── Verify email ── */}
              {step === "verifyEmail" && (
                <div className="space-y-4">
                  <div className="rounded-lg border border-primary/30 bg-primary/5 p-4">
                    <p className="flex items-center gap-2 text-sm font-semibold text-primary">
                      <MailCheck className="h-3.5 w-3.5" />
                      Check your inbox
                    </p>
                    <p className="mt-2 text-sm leading-6 text-muted-foreground">
                      We sent a verification link to{" "}
                      <span className="font-mono text-foreground">
                        {verifyAddress || normalizedEmail}
                      </span>
                      . Open it once — Firebase records the verification on the
                      account itself, so it counts on every device.
                    </p>
                  </div>
                  <Button
                    type="button"
                    className="w-full gap-2"
                    disabled={submitting}
                    onClick={() => void checkVerification()}
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ShieldCheck className="h-4 w-4" />
                    )}
                    I've verified — continue
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full"
                    disabled={submitting}
                    onClick={() => void resendLink()}
                  >
                    Resend verification link
                  </Button>
                  <button
                    type="button"
                    className="w-full text-xs text-muted-foreground underline hover:text-primary"
                    disabled={submitting}
                    onClick={() => void abandonVerification()}
                  >
                    use a different email
                  </button>
                </div>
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
                    onClick={() => {
                      setPasswordPath(true);
                      setError(null);
                      setStep("signin");
                    }}
                    className="w-full gap-2"
                  >
                    <ArrowRight className="h-4 w-4" />
                    Continue with Password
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
                    onClick={() => goToSignIn()}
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

              {/* ── Master: Secret PIN (no email code anywhere) ── */}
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

                  <Input
                    value={pin}
                    onChange={(e) => {
                      setPin(e.target.value.replace(/\D/g, "").slice(0, 4));
                      if (error) setError(null);
                    }}
                    inputMode="numeric"
                    maxLength={4}
                    placeholder="••••"
                    autoComplete="off"
                    autoFocus
                    className="w-full text-center font-mono text-2xl tracking-[0.6em]"
                  />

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

              {/* ── Verified account: tag picker ── */}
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
