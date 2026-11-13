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
import {
  ArrowRight,
  Ghost,
  Loader2,
  Lock,
  LogIn,
  MailCheck,
  Send,
  UserPlus,
} from "lucide-react";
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
  completeLoginLink,
  firebaseErrorMessage,
  isLoginLink,
  readPendingEmail,
  readPendingMode,
  resendLoginLink,
  sendLoginLink,
  type AuthMode,
} from "@/lib/firebase-auth";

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
  | "linkSent"
  | "completeLink"
  | "completingLink"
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
 *   - "Sign In" opens an account that already exists. Firebase mails a
 *     passwordless sign-in link, opening it proves the inbox, and the resulting
 *     ID token is exchanged for a Convex session (`signIn("firebase")`). If the
 *     verified address has no Archive account, sign-in refuses and points the
 *     visitor at Create Account — it never registers silently.
 *   - "Create Account" registers a new account with the same Firebase email
 *     link, then claims the account's @tag. If the address already has an
 *     Archive account, registration refuses and points at Sign In.
 *
 * There are no passwords and no app-issued codes anywhere on this screen. The
 * hidden Dungeon Master path is unchanged: owner email → secret question →
 * secret answer → Secret PIN → `master-handoff`. It deliberately does not go
 * through Firebase, so the owner can always recover the account.
 */
function Auth({ redirectAfterAuth }: AuthProps = {}) {
  const { signIn, signOut } = useAuth();
  const convex = useConvex();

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
  // `flow` is this app's own parameter (see `src/lib/firebase-auth.ts`); `mode`
  // is still read so a link mailed before the rename keeps its flow. Firebase
  // appends its own reserved `mode=signin` to the returned link, so the two can
  // never share a name.
  const flowParam = searchParams.get("flow") ?? searchParams.get("mode");
  const addressParam = searchParams.get("email")?.trim().toLowerCase() ?? "";

  // A Firebase email link is recognised once, before the first paint. Until
  // now a returned link could render the Sign In / Create Account chooser (or
  // the email form) while the one-time credential sat unused in the URL — the
  // "I clicked the link and nothing happened" loop.
  const [linkHref] = useState(() => {
    if (typeof window === "undefined") return "";
    return isLoginLink(window.location.href) ? window.location.href : "";
  });
  // The address survives the inbox round trip in localStorage. When the link is
  // opened somewhere else this is empty and the visitor confirms it once.
  const [linkEmail] = useState(() => (linkHref ? readPendingEmail() : ""));

  // Deep links from the landing page and the account drawer name the flow they
  // want ("Create Account" → signUp, "Sign In" → signIn); everything else
  // starts on the chooser so the two flows are never conflated.
  const initialMode: AuthMode = flowParam === "signUp" ? "signUp" : "signIn";
  const initialStep: Step = linkHref
    ? linkEmail
      ? "completingLink"
      : "completeLink"
    : stepParam === "newTag"
      ? "newTag"
      : flowParam === "signUp" || flowParam === "signIn" || addressParam
        ? "signinEmail"
        : "landing";

  const [step, setStep] = useState<Step>(initialStep);
  const [authMode, setAuthMode] = useState<AuthMode>(initialMode);
  const [email, setEmail] = useState(addressParam);
  const [linkAddress, setLinkAddress] = useState("");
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
        "We could not confirm your Archive session. Open the link again, or request a fresh one.",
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

  /** Finish an emailed Firebase link: exchange the token, then route. */
  const completeLink = async (
    address: string,
    href: string,
    mode: AuthMode = authMode,
  ) => {
    if (submitting) return;
    setSubmitting(true);
    setAuthMode(mode);
    setError(null);
    setStep("completingLink");
    try {
      const user = await completeLoginLink(address, href);
      const idToken = await user.getIdToken(true);
      await signIn("firebase", { idToken });
      await finish({ master: isOwnerEmail(address), mode });
    } catch (err) {
      setError(firebaseErrorMessage(err));
      setStep("signinEmail");
      setEmail(address);
    } finally {
      setSubmitting(false);
    }
  };

  // A sign-in link opened in this tab completes immediately when the address is
  // known; otherwise the visitor confirms the address it was sent to. The
  // StrictMode double-mount is guarded so the single-use code is spent once.
  const handledLink = useRef(false);
  useEffect(() => {
    if (handledLink.current || !linkHref) return;
    handledLink.current = true;
    // The flow that requested the link wins: it is stored locally and repeated
    // in the link's own `flow` parameter, so a link opened on another device
    // still finishes in the flow the visitor picked.
    const mode = readPendingMode() ?? initialMode;
    setAuthMode(mode);
    if (linkEmail) {
      void completeLink(linkEmail, linkHref, mode);
    } else {
      setStep("completeLink");
    }
    // `completeLink` closes over the latest render; the effect runs once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sendLink = async () => {
    if (submitting) return;
    if (!isValidEmail(normalizedEmail)) {
      setError("Enter a valid email address.");
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const address = await sendLoginLink(normalizedEmail, authMode);
      setLinkAddress(address);
      setStep("linkSent");
    } catch (err) {
      setError(firebaseErrorMessage(err));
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

  const resend = async () => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const address = await resendLoginLink();
      setNotice(`A fresh sign-in link is on its way to ${address}.`);
    } catch (err) {
      setError(firebaseErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  /**
   * Fallback sign-in: the account's own 4-digit PIN.
   *
   * This is the `pin-auth` provider, so it lands on the same user row as the
   * email link and every role rule applies unchanged.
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
      setError("That PIN did not work. Try again, or use an email link.");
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
                    Both use a secure email link. No password is ever created.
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

              {/* ── Sign in / Create Account: email → Firebase link ── */}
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
                    void sendLink();
                  }}
                  className="space-y-4"
                >
                  <div className="space-y-1">
                    <p className="text-sm font-semibold">
                      {authMode === "signUp" ? "Create Account" : "Sign In"}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {authMode === "signUp"
                        ? "New here? Enter your email and Firebase sends a secure link. Opening it creates the account the first time you use it, then you pick your tag."
                        : "Enter the email on your existing account and Firebase sends a secure sign-in link. Opening it signs you in; it never creates a new account."}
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
                      ? "Email me the account link"
                      : "Email me a sign-in link"}
                  </Button>
                  <p className="text-center text-xs text-muted-foreground">
                    No password. The link is single-use and expires on its own.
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

              {/* ── Link sent ── */}
              {step === "linkSent" && (
                <div className="space-y-4">
                  <div className="rounded-lg border border-primary/30 bg-primary/5 p-4">
                    <p className="flex items-center gap-2 text-sm font-semibold text-primary">
                      <MailCheck className="h-3.5 w-3.5" />
                      Check your inbox
                    </p>
                    <p className="mt-2 text-sm leading-6 text-muted-foreground">
                      {authMode === "signUp"
                        ? "We sent your account link to "
                        : "We sent a sign-in link to "}
                      <span className="font-mono text-foreground">
                        {linkAddress || normalizedEmail}
                      </span>
                      . Open it on this device to finish.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full"
                    disabled={submitting}
                    onClick={() => void resend()}
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      "Resend the link"
                    )}
                  </Button>
                  <button
                    type="button"
                    className="w-full text-xs text-muted-foreground underline hover:text-primary"
                    onClick={() => {
                      setStep("signinEmail");
                      setNotice(null);
                      setError(null);
                    }}
                  >
                    use a different email
                  </button>
                </div>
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
                      same account as the email link.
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
                    use an email link instead
                  </button>
                </form>
              )}

              {/* ── Email link accepted: exchanging it for a session ── */}
              {step === "completingLink" && (
                <div className="space-y-4">
                  <div className="rounded-lg border border-primary/30 bg-primary/5 p-4">
                    <p className="flex items-center gap-2 text-sm font-semibold text-primary">
                      <MailCheck className="h-3.5 w-3.5" />
                      Finishing your sign-in
                    </p>
                    <p className="mt-2 text-sm leading-6 text-muted-foreground">
                      Your email link was accepted. The Archive is opening your
                      session and returning you to the app.
                    </p>
                  </div>
                  <div className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Verifying the link…
                  </div>
                </div>
              )}

              {/* ── Link opened where the address is not stored ── */}
              {step === "completeLink" && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void completeLink(
                      email.trim().toLowerCase(),
                      window.location.href,
                      readPendingMode() ?? authMode,
                    );
                  }}
                  className="space-y-4"
                >
                  <div className="rounded-lg border border-primary/30 bg-primary/5 p-4">
                    <p className="flex items-center gap-2 text-sm font-semibold text-primary">
                      <MailCheck className="h-3.5 w-3.5" />
                      Confirm the address
                    </p>
                    <p className="mt-2 text-sm leading-6 text-muted-foreground">
                      This link was opened in a browser that does not remember
                      which address it was sent to. Type it once to finish.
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
                    disabled={submitting || !isValidEmail(normalizedEmail)}
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ArrowRight className="h-4 w-4" />
                    )}
                    Finish signing in
                  </Button>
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
                    onClick={() => void sendLink()}
                    className="w-full gap-2"
                  >
                    <Send className="h-4 w-4" />
                    Send Link to Email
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

              {/* ── Master: Secret PIN (no email link anywhere) ── */}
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
