import { AppLogo } from "@/components/AppLogo";
import { AAccountSignIn } from "@/components/auth/AAccountSignIn";
import { EmailOtpPanel } from "@/components/auth/EmailOtpPanel";
import { MasterBackdoor } from "@/components/archive/MasterBackdoor";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { api } from "@/convex/_generated/api";
import { useAuthCountdown } from "@/hooks/use-auth-countdown";
import { useAuth } from "@/hooks/use-auth";
import { emailOtpErrorMessage } from "@/lib/email-otp";
import {
  addAccount,
  clearAccountSwitchMarker,
  clearSessionReplacement,
  currentJwt,
  hasSessionReplacement,
  markSessionReplaced,
} from "@/lib/accounts";
import {
  completeRedirectSignIn,
  firebaseIdToken,
  oauthErrorMessage,
  signInWithOAuth,
  signOutFirebase,
  type OAuthProviderId,
} from "@/lib/firebase-auth";
import {
  endGuestSession,
  isGuestTag,
  isGuestUser,
  markGuestEntrancePending,
  markGuestSessionActive,
} from "@/lib/guest-session";
import {
  MAGIC_LINK_SENT_BODY,
  MAGIC_LINK_SENT_TITLE,
  MAGIC_LINK_UNVERIFIED_MESSAGE,
} from "@/lib/magic-link";
import { isOwnerTag } from "@/lib/owner";
import {
  SINGLE_SESSION_EXPLANATION,
  SINGLE_SESSION_NOTICE,
  clearSingleSessionMarker,
  isSingleSessionEnabled,
  markSingleSessionSignedIn,
  setSingleSessionEnabled,
} from "@/lib/single-session";
import { isValidTag, normalizeTagInput, sanitizeTagInput } from "@/lib/tags";
import { isValidEmailAddress } from "@/lib/auth-validation";
import { useAccounts } from "@/lib/account-context";
import { useAction, useConvex, useMutation } from "convex/react";
import {
  ArrowRight,
  Ghost,
  Github,
  KeyRound,
  Loader2,
  MailCheck,
  UserPlus,
} from "lucide-react";
import { Suspense, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { toast } from "sonner";

interface AuthProps {
  redirectAfterAuth?: string;
}

/** Only in-app paths are accepted as a return address. */
function resolveRedirectAfterAuth(
  returnTo: string | null,
  fallback = "/dashboard",
): string {
  if (returnTo?.startsWith("/") && !returnTo.startsWith("//")) return returnTo;
  return fallback;
}

/**
 * The screens this flow can show.
 *
 *   start   — the one A_ccount screen: Google, GitHub, email code, email + PIN
 *   otp     — the six-digit code sent by e-mail
 *   magic   — a single-use sign-in link instead of a code
 *   account — email + six-digit PIN (A_ccountSignIn)
 *   newTag  — optional @tag for a brand-new account; it can be skipped
 *   resume  — finishing an "Add Account" session swap after its reload
 *
 * There is no password screen: the email + password + Secret Word way in was
 * removed, together with its form, its copy and its server branch.
 */
type Step = "start" | "otp" | "magic" | "account" | "newTag" | "resume";
type Flow = "signIn" | "signUp";
type Busy =
  | OAuthProviderId
  | "guest"
  | "firebase"
  | "otp"
  | "magic"
  | "otp-send"
  | null;

/** Google's brand mark (lucide has no Google glyph). */
function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.9-3c-1.1.7-2.4 1.2-4 1.2-3.1 0-5.7-2.1-6.6-4.9H1.4v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.4 14.4a7.2 7.2 0 0 1 0-4.6V6.7H1.4a12 12 0 0 0 0 10.8l4-3.1Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.8c1.8 0 3.4.6 4.6 1.8l3.4-3.4A11.5 11.5 0 0 0 12 0 12 12 0 0 0 1.4 6.7l4 3.1C6.3 6.9 8.9 4.8 12 4.8Z"
      />
    </svg>
  );
}

/** One plain line above the form: what happened, and what to do next. */
function Notice({
  tone,
  children,
}: {
  tone: "error" | "info";
  children: React.ReactNode;
}) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={
        tone === "error"
          ? "mb-4 break-words rounded-lg bg-destructive/10 px-3 py-2 text-sm leading-5 text-destructive"
          : "mb-4 break-words rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-sm leading-5 text-foreground"
      }
    >
      {children}
    </div>
  );
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The Archive sign-in screen — one place, three ways in.
 *
 *   • Google and GitHub — a redirect through Firebase, verified server-side.
 *   • A six-digit code by e-mail, then the A_ccount "email + six-digit PIN".
 *
 * Every method ends in the same Firebase-to-Convex session exchange, so roles,
 * tags and Dungeon Master privileges resolve exactly as before. A person who
 * has never been here gets an A_ccount on the spot, and the mandatory PIN screen
 * asks for the six digits once before the app opens (`AAccountPinGate`).
 *
 * The hidden fourth way in is the small Archive mark at the bottom of the page:
 * hold it for ten seconds (`MasterBackdoor`) to open the Dungeon Master
 * challenge.
 */
function Auth({ redirectAfterAuth }: AuthProps = {}) {
  const { signIn, user: currentUser, isAuthenticated } = useAuth();
  const convex = useConvex();

  const updateProfile = useMutation(api.profile.updateProfile);
  const ensureMasterOwner = useMutation(api.referrals.ensureMasterOwner);
  const provisionMasterOwner = useMutation(
    api.masterProvision.provisionMasterOwner,
  );
  const claimGuestTag = useMutation(api.profile.claimGuestTag);
  const leaveGuestSession = useMutation(api.guestCleanup.leave);
  const requestMagicLink = useAction(api.magicLink.requestMagicLink);

  // Make sure the Dungeon Master account exists before the backdoor renders.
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

  const reason = searchParams.get("reason");
  // The one line that explains a session that ended, in plain words.
  const sessionNotice =
    reason === "expired"
      ? "Session expired. Sign in again."
      : reason === "switch"
        ? "That saved account needs a fresh sign-in. Sign in again to continue as it."
        : null;

  const flowParam = searchParams.get("flow") ?? searchParams.get("mode");
  const initialFlow: Flow = flowParam === "signUp" ? "signUp" : "signIn";
  const initialStep: Step = hasSessionReplacement()
    ? "resume"
    : searchParams.get("step") === "newTag"
      ? "newTag"
      : "start";

  const [step, setStep] = useState<Step>(initialStep);
  // `?flow=signUp` only changes the wording of the one start screen.
  const flow: Flow = initialFlow;
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [newTag, setNewTag] = useState("");

  // ── Passwordless Magic Link state ────────────────────────────────────
  const [magicEmail, setMagicEmail] = useState("");
  const [magicResult, setMagicResult] = useState<{
    verified: boolean;
    message: string;
  } | null>(null);

  // The visible wait clock, shared by the e-mail methods.
  const countdown = useAuthCountdown();

  // ── Single Session Mode ──────────────────────────────────────────────
  const [singleSession, setSingleSession] = useState<boolean>(() =>
    isSingleSessionEnabled(),
  );

  const normalizedNewTag = normalizeTagInput(
    sanitizeTagInput(newTag),
  ).toLowerCase();
  const newTagValid = isValidTag(normalizedNewTag);

  /**
   * Resolve the fresh session, promote a Dungeon Master address, and route.
   *
   * The PIN gate in front of the app (`RequireAuth` → `AAccountPinGate`) asks
   * for the six digits only when this A_ccount has none yet, so a brand-new
   * Google, GitHub or e-mail account sets one once and never sees that screen
   * again.
   */
  const finish = async () => {
    markSingleSessionSignedIn();
    toast.message(SINGLE_SESSION_NOTICE, { duration: 9000 });
    let role = "free";
    let resolvedTag = "";
    let accountTag: string | null = null;

    const loadUser = async () => {
      try {
        return await convex.query(api.users.currentUser, {});
      } catch {
        return null;
      }
    };

    // ~40 × 100ms ≈ 4s of patience for a freshly minted session.
    let sessionUser = await loadUser();
    for (let attempt = 0; attempt < 40 && !sessionUser; attempt += 1) {
      await sleep(100);
      sessionUser = await loadUser();
    }

    try {
      await ensureMasterOwner({});
    } catch {
      /* not a master address — nothing to promote */
    }

    try {
      const user = (await loadUser()) ?? sessionUser;
      if (user) {
        role = user.role ?? "free";
        resolvedTag = user.tag ?? "";
        accountTag = resolvedTag;
        if (resolvedTag && !isGuestTag(resolvedTag)) {
          addAccount(String(user._id), resolvedTag, role);
        }
        refresh();
      }
    } catch {
      /* the session is already established; the switcher is cosmetic */
    }

    if (role === "master_owner" || isOwnerTag(resolvedTag)) {
      clearAccountSwitchMarker();
      navigate("/dashboard/master", { replace: true });
      return;
    }

    if (accountTag === null) {
      setError(
        "The session did not finish. Sign in again, or use a one-time email code.",
      );
      return;
    }

    clearAccountSwitchMarker();
    navigate(redirect, { replace: true });
  };

  /**
   * Reload into the session that was just minted for a different account.
   *
   * Convex Auth writes the new token pair into storage as soon as `signIn`
   * resolves, but the mounted client keeps the identity it started with. A
   * reload is what makes the client boot on the stored token, so the new
   * account is the one `finish()` sees.
   */
  const reloadIntoNewSession = () => {
    markSessionReplaced();
    clearSingleSessionMarker();
    window.location.replace(
      `/auth?returnTo=${encodeURIComponent(redirect)}`,
    );
  };

  // Settle an Add Account swap on the load that follows it.
  const swapSettled = useRef(false);
  useEffect(() => {
    if (step !== "resume" || !isAuthenticated) return;
    if (swapSettled.current) return;
    swapSettled.current = true;
    clearSessionReplacement();
    let cancelled = false;
    void (async () => {
      setBusy("firebase");
      try {
        await finish();
        if (!cancelled) {
          setStep((current) => (current === "resume" ? "start" : current));
        }
      } catch (err) {
        if (!cancelled) {
          setError(oauthErrorMessage(err));
          setStep("start");
        }
      } finally {
        if (!cancelled) setBusy(null);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, isAuthenticated]);

  // A swap that cannot resume must not leave the visitor stuck on it.
  useEffect(() => {
    if (step !== "resume" || isAuthenticated) return;
    const timer = window.setTimeout(() => {
      clearSessionReplacement();
      setError("That new session did not resume. Sign in again to finish adding the account.");
      setStep("start");
    }, 12000);
    return () => window.clearTimeout(timer);
  }, [step, isAuthenticated]);

  /** Exchange a Firebase user for the Archive session. */
  const exchangeFirebaseUser = async (
    user: Awaited<ReturnType<typeof signInWithOAuth>>,
  ) => {
    if (!user) return false;
    const idToken = await firebaseIdToken(user);
    const hadLiveSession = currentJwt() !== null;
    await signIn("firebase", { idToken });
    if (hadLiveSession) {
      reloadIntoNewSession();
      return true;
    }
    await finish();
    return true;
  };

  const handleOAuth = async (provider: OAuthProviderId) => {
    if (busy) return;
    setBusy(provider);
    setError(null);
    try {
      // Signing into a real account from a guest session is a switch: the
      // throwaway identity is deleted server-side first.
      if (isGuestUser(currentUser)) {
        await endGuestSession({
          leave: () => leaveGuestSession({}),
          signOut: () => signOutFirebase(),
        });
      }
      // A popup hands the signed-in Firebase user straight back. If the browser
      // blocked the popup, the helper falls back to a redirect and returns null;
      // the effect below then finishes the job on the next page load.
      const user = await signInWithOAuth(provider);
      if (user) {
        await exchangeFirebaseUser(user);
      } else {
        setBusy(null);
      }
    } catch (err) {
      setError(oauthErrorMessage(err));
      setBusy(null);
    }
  };

  // Finish a redirect-based Google/GitHub sign-in when the browser comes back.
  const redirectHandled = useRef(false);
  useEffect(() => {
    if (redirectHandled.current) return;
    redirectHandled.current = true;
    void (async () => {
      try {
        const user = await completeRedirectSignIn();
        if (!user) return;
        setBusy("firebase");
        await exchangeFirebaseUser(user);
      } catch (err) {
        setError(oauthErrorMessage(err));
      } finally {
        setBusy(null);
      }
    })();
    // Runs once per page load: the redirect result is single-use (and cached
    // inside `completeRedirectSignIn` against React's double effect).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** "Continue as Guest" — the throwaway `@guest_N` session. */
  const handleGuest = async () => {
    if (busy) return;
    setBusy("guest");
    setError(null);
    if (currentUser?._id && currentUser.tag && !isGuestTag(currentUser.tag)) {
      try {
        addAccount(
          String(currentUser._id),
          currentUser.tag,
          currentUser.role ?? "free",
        );
        refresh();
      } catch {
        /* private mode — the same-tab session still works */
      }
    }
    markGuestSessionActive();
    markGuestEntrancePending();
    try {
      try {
        await signIn("anonymous");
      } catch {
        await sleep(400);
        await signIn("anonymous");
      }
      navigate("/dashboard", { replace: true });
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          await claimGuestTag({});
          break;
        } catch {
          await sleep(400);
        }
      }
    } catch {
      setError(
        "Guest Mode did not start. Check your connection and try again.",
      );
    } finally {
      setBusy(null);
    }
  };

  /**
   * E-mail OTP, final step: exchange a verified code for a session.
   *
   * The code is validated server-side — six digits, salted hash, expiry,
   * limited attempts, single use — so this only carries it through the
   * `email-pin` provider.
   */
  const submitEmailOtp = async ({
    email: otpEmail,
    challengeId,
    code,
  }: {
    email: string;
    challengeId: string;
    code: string;
  }): Promise<string | null> => {
    if (busy) return "Please wait for the current attempt to finish.";
    setBusy("otp");
    setError(null);
    try {
      const hadLiveSession = currentJwt() !== null;
      await signIn("email-pin", {
        email: otpEmail,
        challengeId,
        otpCode: code,
      });
      if (hadLiveSession) {
        reloadIntoNewSession();
        return null;
      }
      await finish();
      return null;
    } catch (err) {
      return emailOtpErrorMessage(
        err,
        "That code did not work. Get a new code and try again.",
      );
    } finally {
      setBusy(null);
    }
  };

  /** Move between methods, dropping every pending wait state with the step. */
  const goToStep = (next: Step) => {
    countdown.stop();
    setError(null);
    setStep(next);
  };

  /** Send a single-use sign-in link instead of a code. */
  const sendMagicLink = async (event?: React.FormEvent) => {
    event?.preventDefault();
    const address = magicEmail.trim();
    if (!isValidEmailAddress(address)) {
      setError("Enter a valid email address, like you@example.com.");
      return;
    }
    setBusy("magic");
    setError(null);
    setMagicResult(null);
    try {
      const result = await requestMagicLink({ email: address, mode: flow });
      setMagicResult({ verified: result.verified, message: result.message });
      if (result.verified) toast.success("Sign-in link sent.");
      else toast.error(result.message);
    } catch {
      setError("The sign-in link did not send. Check the address and try again.");
    } finally {
      setBusy(null);
    }
  };

  /** Optional @tag for a brand-new account, or skip it. */
  const claimTag = async (skip = false) => {
    if (busy && !skip) return;
    if (!skip && !newTagValid) return;
    setBusy("firebase");
    setError(null);
    try {
      if (!skip) await updateProfile({ tag: normalizedNewTag });
      await finish();
    } catch {
      setError("That @tag could not be saved. Try another one, or skip it.");
    } finally {
      setBusy(null);
    }
  };

  const providerLabel = busy === "google" || busy === "github" ? busy : null;

  return (
    <div className="relative flex min-h-dvh flex-col overflow-x-hidden bg-background">
      <div className="bg-grid pointer-events-none absolute inset-0 opacity-60" />
      <div className="pointer-events-none absolute -top-40 left-1/2 h-96 w-[46rem] max-w-none -translate-x-1/2 rounded-full bg-primary/12 blur-[130px]" />

      <div className="relative flex w-full min-w-0 flex-1 items-center justify-center px-4 py-6 sm:p-5">
        <div className="flex w-full min-w-0 flex-col items-center justify-center">
          <Card className="glass scanlines w-full max-w-[400px] min-w-0 rounded-2xl border">
            <CardHeader className="flex min-w-0 flex-row items-center gap-3 border-b px-4 py-4 sm:px-5">
              <AppLogo
                alt="The Archive"
                decorative={false}
                className="size-9 rounded-xl border border-white/15"
              />
              <CardTitle className="text-lg font-semibold tracking-tight">
                A_ccount
              </CardTitle>
            </CardHeader>
            <CardContent className="min-w-0 px-4 py-6 sm:px-5">
              {sessionNotice && <Notice tone="info">{sessionNotice}</Notice>}
              {error && <Notice tone="error">{error}</Notice>}

              {/* ── Add Account: settling the just-minted session ── */}
              {step === "resume" && (
                <div className="flex flex-col items-center gap-3 py-8 text-center">
                  <Loader2 className="size-6 animate-spin text-primary" />
                  <p className="text-sm font-semibold">
                    Opening your new account…
                  </p>
                  <p className="max-w-[18rem] text-xs leading-5 text-muted-foreground">
                    The session on this device just changed. Switching you into
                    it.
                  </p>
                </div>
              )}

              {/* ── The one start screen ── */}
              {step === "start" && (
                <div className="space-y-4">
                  <div className="space-y-1">
                    <p className="text-sm font-semibold">
                      {flow === "signUp" ? "Create your A_ccount" : "Sign in"}
                    </p>
                    <p className="text-sm leading-5 text-muted-foreground">
                      One A_ccount opens The Archive and the owner&apos;s other
                      apps. Pick one way in — you will set a six-digit PIN next,
                      once.
                    </p>
                  </div>

                  <div className="grid gap-2">
                    <Button
                      type="button"
                      className="w-full justify-center gap-2"
                      disabled={busy !== null}
                      onClick={() => void handleOAuth("google")}
                    >
                      {providerLabel === "google" ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <GoogleMark />
                      )}
                      Continue with Google
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full justify-center gap-2"
                      disabled={busy !== null}
                      onClick={() => void handleOAuth("github")}
                    >
                      {providerLabel === "github" ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Github className="h-4 w-4" />
                      )}
                      Continue with GitHub
                    </Button>

                    <div className="flex items-center gap-2 py-0.5" aria-hidden="true">
                      <span className="h-px flex-1 bg-border" />
                      <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                        or use your email
                      </span>
                      <span className="h-px flex-1 bg-border" />
                    </div>

                    <Button
                      type="button"
                      variant="outline"
                      className="w-full justify-center gap-2 border-primary/40"
                      disabled={busy !== null}
                      onClick={() => goToStep("otp")}
                    >
                      <MailCheck className="h-4 w-4 text-primary" />
                      Email me a six-digit code
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full justify-center gap-2 border-primary/40"
                      disabled={busy !== null}
                      onClick={() => {
                        setError(null);
                        goToStep("account");
                      }}
                    >
                      <KeyRound className="h-4 w-4 text-primary" />
                      Email + six-digit PIN
                    </Button>

                    <Button
                      type="button"
                      variant="secondary"
                      className="w-full justify-center gap-2"
                      disabled={busy !== null}
                      aria-busy={busy === "guest" || undefined}
                      onClick={() => void handleGuest()}
                    >
                      {busy === "guest" ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Ghost className="h-4 w-4" />
                      )}
                      Continue as Guest
                    </Button>
                  </div>

                  <div className="grid gap-1.5 text-center text-xs">
                    <button
                      type="button"
                      disabled={busy !== null}
                      className="text-muted-foreground underline hover:text-primary disabled:opacity-50"
                      onClick={() => {
                        setMagicResult(null);
                        setError(null);
                        goToStep("magic");
                      }}
                    >
                      Send me a one-time sign-in link instead
                    </button>
                  </div>

                  {/* Single Session Mode — optional, with the trade-off spelled
                      out rather than hidden behind a label. */}
                  <div className="rounded-lg border border-border bg-muted/30 p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold">Single Session Mode</p>
                        <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                          {SINGLE_SESSION_EXPLANATION}
                        </p>
                        <p className="mt-2 rounded-lg border border-primary/25 bg-primary/5 px-2.5 py-2 text-[11px] leading-5 text-foreground">
                          {SINGLE_SESSION_NOTICE}
                        </p>
                      </div>
                      <Switch
                        checked={singleSession}
                        onCheckedChange={(next) => {
                          setSingleSession(next);
                          setSingleSessionEnabled(next);
                        }}
                        aria-label="Single Session Mode"
                      />
                    </div>
                  </div>

                  <p className="text-center text-[11px] leading-5 text-muted-foreground">
                    Google and GitHub come back to this page signed in. If a
                    provider does not work, the email code and the email + PIN
                    sign-in still get you in.
                  </p>
                </div>
              )}

              {/* ── A_ccount: email + six-digit PIN, with PIN reset ── */}
              {step === "account" && (
                <AAccountSignIn
                  onBack={() => goToStep("start")}
                  onSignedIn={() => finish()}
                />
              )}

              {/* ── Passwordless Magic Link · send a one-time sign-in link ── */}
              {step === "magic" && (
                <div className="space-y-4">
                  <div className="space-y-1">
                    <p className="text-sm font-semibold">Sign-in link</p>
                    <p className="text-sm text-muted-foreground">
                      We send a single-use link to a verified email address. Open
                      it on this device within 15 minutes — no code to type.
                    </p>
                  </div>

                  <form
                    className="space-y-3"
                    onSubmit={(event) => void sendMagicLink(event)}
                  >
                    <div className="space-y-1.5">
                      <label
                        htmlFor="auth-magic-email"
                        className="text-xs font-medium"
                      >
                        Email address
                      </label>
                      <Input
                        id="auth-magic-email"
                        name="email"
                        type="email"
                        autoComplete="email"
                        inputMode="email"
                        value={magicEmail}
                        onChange={(event) => setMagicEmail(event.target.value)}
                        placeholder="you@example.com"
                        disabled={busy !== null}
                        required
                      />
                      <p className="text-[11px] leading-5 text-muted-foreground">
                        Only verified addresses receive a link. Verify an address
                        with the email code or by signing in with Google or
                        GitHub.
                      </p>
                    </div>

                    <Button
                      type="submit"
                      className="w-full justify-center gap-2"
                      disabled={busy !== null}
                      aria-busy={busy === "magic" || undefined}
                    >
                      {busy === "magic" ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <MailCheck className="h-4 w-4" />
                      )}
                      Send one-time link
                    </Button>
                  </form>

                  {magicResult?.verified ? (
                    <div
                      role="status"
                      className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2.5"
                    >
                      <p className="text-sm font-semibold text-emerald-300">
                        {MAGIC_LINK_SENT_TITLE}
                      </p>
                      <p className="mt-1 text-xs leading-5 text-foreground">
                        {MAGIC_LINK_SENT_BODY}
                      </p>
                    </div>
                  ) : magicResult && !magicResult.verified ? (
                    <div
                      role="alert"
                      className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2.5"
                    >
                      <p className="text-sm font-semibold text-destructive">
                        Link not sent
                      </p>
                      <p className="mt-1 text-xs leading-5 text-foreground">
                        {MAGIC_LINK_UNVERIFIED_MESSAGE}
                      </p>
                    </div>
                  ) : null}

                  <button
                    type="button"
                    className="w-full text-center text-xs text-primary underline"
                    onClick={() => {
                      setError(null);
                      setMagicResult(null);
                      goToStep("start");
                    }}
                  >
                    Back to all sign-in ways
                  </button>
                </div>
              )}

              {/* ── E-mail OTP · passwordless sign-in and account creation ── */}
              {step === "otp" && (
                <EmailOtpPanel
                  flow={flow}
                  busy={busy !== null}
                  onVerify={submitEmailOtp}
                  onBack={() => goToStep("start")}
                />
              )}

              {/* ── New account: tag picker, with Skip for now ── */}
              {step === "newTag" && (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    void claimTag();
                  }}
                  className="space-y-4"
                >
                  <div className="space-y-1">
                    <p className="text-sm font-semibold">Pick your @tag</p>
                    <p className="text-sm text-muted-foreground">
                      Optional. You can pick one later from your profile.
                    </p>
                  </div>
                  <div className="flex min-w-0 gap-2">
                    <Input
                      value={newTag}
                      onChange={(event) => setNewTag(event.target.value)}
                      placeholder="@your-tag"
                      className="min-w-0 flex-1 font-mono"
                      autoFocus
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <Button type="submit" disabled={busy !== null || !newTagValid}>
                      {busy ? (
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
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full justify-center"
                    disabled={busy !== null}
                    onClick={() => void claimTag(true)}
                  >
                    <UserPlus className="h-4 w-4" />
                    Skip for now
                  </Button>
                </form>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <footer className="relative z-10 flex flex-col items-center gap-2 pb-6 text-center">
        <MasterBackdoor />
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
