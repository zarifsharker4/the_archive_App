import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/hooks/use-auth";
import { api } from "@/convex/_generated/api";
import { useAction, useConvex, useMutation } from "convex/react";
import {
  ArrowRight,
  Eye,
  EyeOff,
  Ghost,
  Github,
  KeyRound,
  Loader2,
  Lock,
  LogIn,
  Mail,
  MailCheck,
  Phone,
  UserPlus,
} from "lucide-react";
import { Suspense, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useAccounts } from "@/lib/account-context";
import {
  addAccount,
  clearAccountSwitchMarker,
  clearSessionReplacement,
  currentJwt,
  hasSessionReplacement,
  markSessionReplaced,
} from "@/lib/accounts";
import { isOwnerTag } from "@/lib/owner";
import { isValidTag, normalizeTagInput, sanitizeTagInput } from "@/lib/tags";
import { AppLogo } from "@/components/AppLogo";
import { MasterBackdoor } from "@/components/archive/MasterBackdoor";
import { EmailOtpPanel } from "@/components/auth/EmailOtpPanel";
import { emailOtpErrorMessage } from "@/lib/email-otp";
import {
  endGuestSession,
  isGuestTag,
  isGuestUser,
  markGuestEntrancePending,
  markGuestSessionActive,
} from "@/lib/guest-session";
import {
  confirmPhoneCode,
  completeRedirectSignIn,
  emailAuthErrorMessage,
  firebaseIdToken,
  oauthErrorMessage,
  phoneAuthErrorMessage,
  resetPhoneSignIn,
  signInWithEmailPassword,
  signInWithOAuth,
  signOutFirebase,
  signUpWithEmailPassword,
  startPhoneSignIn,
  type OAuthProviderId,
} from "@/lib/firebase-auth";
import {
  MIN_PASSWORD_LENGTH,
  PHONE_COUNTRIES,
  emailPasswordProblem,
  isValidEmailAddress,
  toE164,
} from "@/lib/auth-validation";
import {
  AUTH_COUNTDOWN_SECONDS,
  useAuthCountdown,
} from "@/hooks/use-auth-countdown";
import {
  SINGLE_SESSION_EXPLANATION,
  SINGLE_SESSION_NOTICE,
  clearSingleSessionMarker,
  isSingleSessionEnabled,
  markSingleSessionSignedIn,
  setSingleSessionEnabled,
} from "@/lib/single-session";
import {
  MAGIC_LINK_SENT_BODY,
  MAGIC_LINK_SENT_TITLE,
  MAGIC_LINK_UNVERIFIED_MESSAGE,
} from "@/lib/magic-link";
import { toast } from "sonner";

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

/**
 * Every screen this flow can show.
 *
 *   landing  — the ways in (create, sign in, email, phone, guest)
 *   provider — Google / GitHub, Email & password, Phone (SMS)
 *   password — Firebase email/password sign-in or registration
 *   phone    — Firebase phone (SMS) verification
 *   otp      — passwordless e-mail OTP ("Use E-mail OTP")
 *   email    — step 1 of the email + PIN sign-in: the address
 *   pin      — step 2: the 4-digit PIN
 *   secret   — step 3: the single Secret Word
 *   newTag   — claim a @tag for a brand-new account
 *   resume   — finishing an "Add Account" session swap after its reload
 */
type Step =
  | "landing"
  | "provider"
  | "password"
  | "phone"
  | "otp"
  | "magic"
  | "email"
  | "pin"
  | "secret"
  | "newTag"
  | "resume";
type Flow = "signIn" | "signUp";
type Busy =
  | OAuthProviderId
  | "guest"
  | "firebase"
  | "email-pin"
  | "password"
  | "phone"
  | "otp"
  | "magic"
  | null;

/** The visible 30-second wait clock shared by the email and SMS flows. */
function AuthCountdownBar({
  secondsLeft,
  label,
}: {
  secondsLeft: number | null;
  label: string;
}) {
  if (secondsLeft === null) return null;
  const elapsed = AUTH_COUNTDOWN_SECONDS - secondsLeft;
  const percent = Math.min(
    100,
    Math.max(0, (elapsed / AUTH_COUNTDOWN_SECONDS) * 100),
  );
  return (
    <div
      role="timer"
      aria-live="off"
      aria-label={`${label}: ${secondsLeft} seconds remaining`}
      className="space-y-1.5 rounded-lg border border-border bg-muted/30 px-3 py-2"
    >
      <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
        <span className="text-muted-foreground">{label}</span>
        <span className="tabular-nums text-primary">{secondsLeft}s</span>
      </div>
      <div
        className="h-1 overflow-hidden rounded-full bg-border"
        aria-hidden="true"
      >
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-1000 ease-linear"
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

/**
 * The note shown only after a full 30-second wait with no completed sign-in.
 *
 * Phone and email get different advice because the failure modes differ: SMS is
 * capped by Firebase's daily quota and carrier delivery, while email sign-in or
 * mail delivery can be delayed. Both point at the providers that do not depend
 * on either channel.
 */
function FallbackNote({ kind }: { kind: "phone" | "email" }) {
  const phone = kind === "phone";
  return (
    <div
      role="status"
      className="space-y-1.5 rounded-lg border border-[var(--neon-2)]/40 bg-[color-mix(in_oklab,var(--neon-2)_8%,transparent)] px-3 py-2.5 text-xs leading-5"
    >
      <p className="font-semibold text-foreground">
        {phone
          ? "Still waiting on the SMS?"
          : "Email sign-in is taking longer than usual"}
      </p>
      <p className="text-muted-foreground">
        {phone ? (
          <>
            Firebase has a daily SMS quota, and carrier delivery can stall. If
            the code has not arrived within{" "}
            <strong className="font-semibold text-foreground">
              3–4 minutes
            </strong>
            , stop waiting on SMS and use{" "}
            <strong className="font-semibold text-foreground">
              Email &amp; password
            </strong>
            , <strong className="font-semibold text-foreground">Google</strong>{" "}
            or <strong className="font-semibold text-foreground">GitHub</strong>{" "}
            instead.
          </>
        ) : (
          <>
            Email sign-in or email delivery might be delayed right now. If this
            does not complete, cancel this attempt and continue with{" "}
            <strong className="font-semibold text-foreground">Google</strong> or{" "}
            <strong className="font-semibold text-foreground">GitHub</strong>{" "}
            instead.
          </>
        )}
      </p>
    </div>
  );
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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

/**
 * The Archive sign-in screen.
 *
 * Four account methods share one chooser:
 *   • Google / GitHub — federated OAuth through Firebase.
 *   • Email/password — Firebase email/password sign-in and registration.
 *   • Phone (SMS)    — Firebase phone verification with an invisible reCAPTCHA.
 *
 * The Archive's existing email + PIN + Secret Word credential keeps its own
 * flow, and Guest access is still a throwaway `@guest_N` session. Every method
 * ends in the same Firebase-to-Convex session exchange, so roles, tags and
 * Dungeon Master privileges resolve exactly as before.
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

  const reason = searchParams.get("reason");
  // A switch that could not restore its saved session routes here with
  // `reason=expired|switch`. Explaining it is the difference between "the app
  // signed me in as a guest" and "that slot needs a fresh sign-in".
  const switchNotice =
    reason === "expired" || reason === "switch"
      ? "That account's saved session on this device has expired. Sign in again to continue as it — you are not signed in as a guest."
      : null;

  const flowParam = searchParams.get("flow") ?? searchParams.get("mode");
  const initialFlow: Flow = flowParam === "signUp" ? "signUp" : "signIn";
  // A load that follows an "Add Account" session swap opens on the resume
  // screen and finishes that swap once the fresh session is live (see the two
  // effects below `finish`).
  const initialStep: Step = hasSessionReplacement()
    ? "resume"
    : searchParams.get("step") === "newTag"
      ? "newTag"
      : flowParam === "signUp" || flowParam === "signIn"
        ? "provider"
        : "landing";

  const [step, setStep] = useState<Step>(initialStep);
  const [flow, setFlow] = useState<Flow>(initialFlow);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [newTag, setNewTag] = useState("");

  // ── Email + PIN + Secret Word state ──────────────────────────────────
  const [email, setEmail] = useState("");
  const [pin, setPin] = useState("");
  const [secretWord, setSecretWord] = useState("");
  const [emailMode, setEmailMode] = useState<Flow | null>(null);
  const [accountState, setAccountState] = useState<{
    exists: boolean;
    hasPin: boolean;
    hasSecretWord: boolean;
  } | null>(null);

  // ── Firebase email/password state ────────────────────────────────────
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{
    email?: string;
    password?: string;
  }>({});

  // ── Phone (SMS) state ────────────────────────────────────────────────
  const [phoneCountry, setPhoneCountry] = useState("+880");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [smsStage, setSmsStage] = useState<"number" | "code">("number");
  const [smsCode, setSmsCode] = useState("");
  const [smsTarget, setSmsTarget] = useState("");
  const recaptchaRef = useRef<HTMLDivElement | null>(null);

  // The 30-second wait clock, shared by the email and SMS flows. It is stopped
  // by every terminal outcome and never outlives the screen.
  const countdown = useAuthCountdown();

  // ── Single Session Mode ──────────────────────────────────────────────
  // Optional and off by default; the saved choice is what the switch shows.
  const [singleSession, setSingleSession] = useState<boolean>(() =>
    isSingleSessionEnabled(),
  );

  // ── Passwordless Magic Link ───────────────────────────────────────────
  // The link is mailed only to a verified address; an unverified one gets the
  // exact English notice below and no e-mail.
  const requestMagicLink = useAction(api.magicLink.requestMagicLink);
  const [magicEmail, setMagicEmail] = useState("");
  const [magicResult, setMagicResult] = useState<{
    verified: boolean;
    message: string;
  } | null>(null);

  const normalizedNewTag = normalizeTagInput(
    sanitizeTagInput(newTag),
  ).toLowerCase();
  const newTagValid = isValidTag(normalizedNewTag);

  // An existing account whose PIN or Secret Word was never written cannot use
  // this flow yet. The PIN step explains the one-time setup instead of letting
  // the visitor guess at a credential that does not exist.
  const credentialsMissing =
    !!accountState?.exists &&
    (!accountState.hasPin || !accountState.hasSecretWord);

  /**
   * Resolve the fresh session, promote a Dungeon Master address, and route.
   *
   * A brand-new Google/GitHub account has no @tag yet, so it continues to the
   * tag picker; everything else goes straight into the Archive, and either
   * authorized master address opens Master Control instead.
   */
  const finish = async () => {
    // With Single Session Mode on, this document is the only one allowed to
    // hold the session: the marker makes the next page load drop it.
    markSingleSessionSignedIn();
    // The required notice, restated at the moment a sign-in actually completes.
    toast.message(SINGLE_SESSION_NOTICE, { duration: 9000 });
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

    // ~40 × 100ms ≈ 4s of patience for a freshly minted Firebase-backed session.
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
        // Guests are throwaway identities: they never enter the permanent
        // switcher (also enforced inside lib/accounts.ts).
        if (resolvedTag && !isGuestTag(resolvedTag)) {
          addAccount(String(user._id), resolvedTag, role);
        }
        refresh();
      }
    } catch {
      /* the session is already established; the switcher is cosmetic */
    }

    if (role === "master_owner" || isOwnerTag(resolvedTag)) {
      // A real sign-in just landed, so any pending switch is settled.
      clearAccountSwitchMarker();
      navigate("/dashboard/master", { replace: true });
      return;
    }

    if (accountTag === null) {
      setError(
        "We could not confirm your Archive session. Try signing in again.",
      );
      return;
    }

    // A real session is confirmed: any pending account switch is settled.
    clearAccountSwitchMarker();

    if (!accountTag) {
      setStep("newTag");
      return;
    }

    navigate(redirect, { replace: true });
  };

  /**
   * Reload into the session that was just minted for a different account.
   *
   * Convex Auth writes the new token pair into storage as soon as `signIn`
   * resolves, but the already-mounted Convex client keeps the identity it
   * initialised with — its token fetcher is only re-registered when the
   * "authenticated" flag flips, and adding an account keeps that flag `true`.
   * Every query (including `users.currentUser`) therefore kept answering as the
   * account that was active before "Add Account", which is why the new profile
   * could never be saved and the previous account stayed active.
   *
   * Reloading is what makes the client boot on the token that is now in storage —
   * the same mechanism saved-profile switching already relies on. The marker set
   * here tells this screen that the reload belongs to an Add Account flow, so
   * `finish()` runs on the next load with the *new* identity: it registers the
   * profile in "Profiles on this device" (keeping every existing slot), claims a
   * tag when the account is brand new, and routes into the dashboard.
   */
  const reloadIntoNewSession = () => {
    markSessionReplaced();
    // This reload belongs to the sign-in that just happened, not to a later
    // visit: drop Single Session Mode's "already signed in once" marker so the
    // load that settles the swap keeps the fresh session. `finish()` re-arms it
    // on that load, so the mode's promise (the next real visit starts signed
    // out) still holds.
    clearSingleSessionMarker();
    window.location.replace(
      `/auth?flow=signIn&returnTo=${encodeURIComponent(redirect)}`,
    );
  };

  // Settle an Add Account swap on the load that follows it. The new account's
  // tokens are already in storage here, so `finish()` resolves the newly
  // signed-in identity instead of the previous one.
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
          // finish() either navigated away or moved on to the tag picker.
          setStep((current) => (current === "resume" ? "provider" : current));
        }
      } catch (err) {
        if (!cancelled) {
          setError(oauthErrorMessage(err));
          setStep("provider");
        }
      } finally {
        if (!cancelled) setBusy(null);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Runs when the reloaded document's session lands. `finish` is re-created on
    // every render, so it is deliberately not a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, isAuthenticated]);

  // A swap that cannot resume (the stored token was dropped, for example) must
  // not leave the visitor stuck on the resume screen.
  useEffect(() => {
    if (step !== "resume" || isAuthenticated) return;
    const timer = window.setTimeout(() => {
      clearSessionReplacement();
      setError(
        "That new session could not be resumed on this device. Sign in again to finish adding the account.",
      );
      setStep("provider");
    }, 12000);
    return () => window.clearTimeout(timer);
  }, [step, isAuthenticated]);

  /** Exchange a Firebase user for the Archive session. */
  const exchangeFirebaseUser = async (
    user: Awaited<ReturnType<typeof signInWithOAuth>>,
  ) => {
    if (!user) return false;
    const idToken = await firebaseIdToken(user);
    // Read the stored session *before* the exchange. A live token here means the
    // visitor already held an account on this device, so completing this
    // sign-in is an addition (or a switch) rather than a signed-out entry — the
    // one case where the mounted Convex client would keep the old identity.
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
      // throwaway identity is deleted server-side and its local traces are
      // wiped before the provider flow starts. A guest row must never be left
      // behind (or folded into the permanent account list).
      if (isGuestUser(currentUser)) {
        await endGuestSession({
          leave: () => leaveGuestSession({}),
          signOut: () => signOutFirebase(),
        });
      }
      const user = await signInWithOAuth(provider);
      // null = dismissed, or the page is redirecting and will finish on return.
      if (!user) return;
      await exchangeFirebaseUser(user);
    } catch (err) {
      setError(oauthErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  // Finish a redirect-based Google/GitHub sign-in when the browser comes back.
  const redirectHandled = useRef(false);
  useEffect(() => {
    if (redirectHandled.current) return;
    redirectHandled.current = true;
    let cancelled = false;
    void (async () => {
      try {
        const user = await completeRedirectSignIn();
        if (!user || cancelled) return;
        setBusy("firebase");
        await exchangeFirebaseUser(user);
      } catch (err) {
        if (!cancelled) setError(oauthErrorMessage(err));
      } finally {
        if (!cancelled) setBusy(null);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Runs once per page load: the redirect result is single-use.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** "Continue as Guest" — the throwaway `@guest_N` session. */
  const handleGuest = async () => {
    if (busy) return;
    setBusy("guest");
    setError(null);
    // A signed-in account is snapshotted before the guest session replaces the
    // live token, so "Continue as Guest" can never cost that account its
    // one-tap slot. Guests themselves are never snapshotted.
    if (currentUser?._id && currentUser.tag && !isGuestTag(currentUser.tag)) {
      try {
        addAccount(String(currentUser._id), currentUser.tag, currentUser.role ?? "free");
        refresh();
      } catch {
        /* private mode — the same-tab session still works */
      }
    }
    // Recorded before the first await: the guest guard tears down any session
    // it did not see created in this document.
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
      // The server allocates the handle; a lost beat is retried by the gate.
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
        "Could not enter Guest Mode. Check your connection and try again.",
      );
      toast.error("Could not enter Guest Mode.");
    } finally {
      setBusy(null);
    }
  };

  /**
   * Email sign-in, step 1: does this address already have an account?
   *
   * The check is a public query that returns exactly three booleans, and the
   * answer decides which screen comes next — an existing account goes to its
   * PIN, a new address sets one. Either way the visitor moves forward one step
   * at a time instead of being dropped into a form that does not apply.
   */
  const lookupEmail = async (typedEmail?: string) => {
    if (busy) return;
    // Same autofill guard as the password form: submit what is actually in the
    // field, not only what React remembers from onChange.
    const value = typedEmail ?? email;
    if (value !== email) setEmail(value);
    const normalized = value.trim().toLowerCase();
    if (!normalized.includes("@") || normalized.length < 3) {
      setError("Enter a valid email address.");
      return;
    }
    setBusy("firebase");
    setError(null);
    try {
      const status = await convex.query(api.emailPinAuth.emailAccountStatus, {
        email: normalized,
      });
      setAccountState(status);
      setEmailMode(status.exists ? "signIn" : "signUp");
      setPin("");
      setSecretWord("");
      setStep("pin");
    } catch {
      setError(
        "Could not check that email. Check your connection and try again.",
      );
    } finally {
      setBusy(null);
    }
  };

  /**
   * Email sign-in, step 3: exchange email + PIN + Secret Word for a session.
   *
   * Nothing is hashed client-side — the server owns the salt, the hash and the
   * comparison — so the plaintext never becomes a stored credential anywhere.
   */
  const submitEmailAuth = async () => {
    if (busy) return;
    const normalized = email.trim().toLowerCase();
    const cleanWord = secretWord.trim();
    if (!/^\d{4}$/.test(pin)) {
      setError("Your PIN is four digits.");
      return;
    }
    if (!/^\S{2,32}$/.test(cleanWord)) {
      setError("Your Secret Word is one word: 2–32 characters, no spaces.");
      return;
    }
    setBusy("email-pin");
    setError(null);
    try {
      // Same rule as the Google/GitHub flow: completing an email + PIN sign-in
      // while another session is already live adds that account instead of
      // re-reading the one already mounted in the Convex client.
      const hadLiveSession = currentJwt() !== null;
      await signIn("email-pin", {
        email: normalized,
        pin,
        secretWord: cleanWord,
      });
      if (hadLiveSession) {
        reloadIntoNewSession();
        return;
      }
      await finish();
    } catch {
      setError(
        emailMode === "signUp"
          ? "Could not create that account. Try again."
          : "That email, PIN or Secret Word did not match. Try again.",
      );
    } finally {
      setBusy(null);
    }
  };

  /**
   * E-mail OTP, final step: exchange a verified code for a session.
   *
   * The server has already validated the code — 6 digits, salted hash,
   * 10-minute expiry, five attempts, single use — so this only carries it
   * through the existing `email-pin` provider. The live-session rule is the
   * same as every other method: completing a sign-in while another account is
   * already mounted swaps into the new one instead of re-reading the old
   * identity.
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
        "That code did not work. Request a new one and try again.",
      );
    } finally {
      setBusy(null);
    }
  };

  /**
   * Move between methods, dropping every pending wait state with the step.
   *
   * Cancelling an SMS challenge or a 30-second clock here is what keeps a
   * switched-away method from leaving a timer or reCAPTCHA widget behind.
   */
  const goToStep = (next: Step) => {
    countdown.stop();
    resetPhoneSignIn();
    setError(null);
    setFieldErrors({});
    setSmsStage("number");
    setSmsCode("");
    setSmsTarget("");
    setStep(next);
  };

  /**
   * Send a passwordless magic link.
   *
   * The server decides whether the address is verified *before* any mail is
   * sent. An unverified address returns `verified: false`, and this screen shows
   * the exact English notice without pretending a link is on its way.
   */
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
      if (result.verified) toast.success("One-time sign-in link sent.");
      else toast.error(result.message);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not send the sign-in link.",
      );
    } finally {
      setBusy(null);
    }
  };

  /** Open the Firebase email/password step in sign-in or registration mode. */
  const openPasswordStep = (mode: Flow) => {
    setFlow(mode);
    // A fresh credential form: no address or password is carried over from the
    // email + PIN step (or from a previous visit to this screen). Fields start
    // genuinely empty, with placeholders as hints only.
    setEmail("");
    setPassword("");
    setShowPassword(false);
    setFieldErrors({});
    goToStep("password");
  };

  /** Open the Phone (SMS) step with a fresh challenge. */
  const openPhoneStep = () => {
    setSmsStage("number");
    setSmsCode("");
    setSmsTarget("");
    goToStep("phone");
  };

  // The reCAPTCHA verifier belongs to this screen. Unmounting it (navigation,
  // a completed session, a route change) destroys the widget and any pending
  // challenge; every method switch also calls `resetPhoneSignIn()` directly.
  useEffect(() => {
    return () => {
      resetPhoneSignIn();
    };
  }, []);

  /**
   * Firebase email/password sign-in or registration.
   *
   * Validation runs before the request so a malformed pair never costs a round
   * trip, and the countdown starts only once a request is actually in flight.
   */
  const submitPassword = async (values?: { email: string; password: string }) => {
    if (busy) return;
    // Browser autofill and password managers can write into the DOM without
    // firing React's onChange, leaving state empty while the field looks
    // filled. The form reads its real values on submit and passes them here,
    // so genuine autofilled credentials are never rejected as "empty".
    const typedEmail = values?.email ?? email;
    const typedPassword = values?.password ?? password;
    if (typedEmail !== email) setEmail(typedEmail);
    if (typedPassword !== password) setPassword(typedPassword);
    const cleanEmail = typedEmail.trim().toLowerCase();
    const emailProblem = isValidEmailAddress(cleanEmail)
      ? undefined
      : "Enter a valid email address, like you@example.com.";
    const passwordProblem =
      typedPassword.length === 0
        ? "Enter your password."
        : flow === "signUp" && typedPassword.length < MIN_PASSWORD_LENGTH
          ? `Use at least ${MIN_PASSWORD_LENGTH} characters.`
          : undefined;

    setFieldErrors({ email: emailProblem, password: passwordProblem });
    const problem = emailPasswordProblem(cleanEmail, typedPassword, flow);
    if (problem) {
      setError(problem);
      return;
    }

    setBusy("password");
    setError(null);
    countdown.start();
    try {
      const user =
        flow === "signUp"
          ? await signUpWithEmailPassword(cleanEmail, typedPassword)
          : await signInWithEmailPassword(cleanEmail, typedPassword);
      // Authentication completed: hide the clock before the session exchange.
      countdown.stop();
      await exchangeFirebaseUser(user);
    } catch (err) {
      countdown.stop();
      setError(emailAuthErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  /** Send (or resend) the SMS code for the number in the form. */
  const sendSmsCode = async () => {
    if (busy) return;
    const target = toE164(phoneCountry, phoneNumber);
    if (!target) {
      setError(
        "Enter a valid phone number, including the country code (8–15 digits).",
      );
      return;
    }
    const container = recaptchaRef.current;
    if (!container) {
      setError(
        "The verification widget is not ready yet. Wait a moment and try again.",
      );
      return;
    }

    setBusy("phone");
    setError(null);
    countdown.start();
    try {
      await startPhoneSignIn(target, container);
      setSmsTarget(target);
      setSmsCode("");
      setSmsStage("code");
    } catch (err) {
      countdown.stop();
      setError(phoneAuthErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  /** Submit the six-digit SMS code and exchange the verified user. */
  const verifySmsCode = async () => {
    if (busy) return;
    const code = smsCode.replace(/\D/g, "");
    if (code.length !== 6) {
      setError("Enter the 6-digit code from the SMS.");
      return;
    }

    setBusy("phone");
    setError(null);
    countdown.start();
    try {
      const user = await confirmPhoneCode(code);
      countdown.stop();
      resetPhoneSignIn();
      await exchangeFirebaseUser(user);
    } catch (err) {
      countdown.stop();
      setError(phoneAuthErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const claimTag = async () => {
    if (busy || !newTagValid) return;
    setBusy("firebase");
    setError(null);
    try {
      await updateProfile({ tag: normalizedNewTag });
      await finish();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not claim that tag.",
      );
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
                The Archive
              </CardTitle>
            </CardHeader>
            <CardContent className="min-w-0 px-4 py-6 sm:px-5">
              {switchNotice && (
                <div className="mb-4 break-words rounded-lg border border-[var(--neon-2)]/40 bg-[color-mix(in_oklab,var(--neon-2)_8%,transparent)] px-3 py-2 text-xs leading-5 text-foreground">
                  {switchNotice}
                </div>
              )}
              {error && (
                <div className="mb-4 break-words rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {error}
                </div>
              )}

              {/* ── Add Account: settling the just-minted session ── */}
              {step === "resume" && (
                <div className="flex flex-col items-center gap-3 py-8 text-center">
                  <Loader2 className="size-6 animate-spin text-primary" />
                  <p className="text-sm font-semibold">
                    Opening your new account…
                  </p>
                  <p className="max-w-[18rem] text-xs leading-5 text-muted-foreground">
                    The session on this device just changed. Saving the profile
                    to this device and switching you into it.
                  </p>
                </div>
              )}

              {/* ── Landing: the three ways in ── */}
              {step === "landing" && (
                <div className="space-y-4">
                  <div className="space-y-1">
                    <p className="text-sm font-semibold">Enter the Archive</p>
                    <p className="text-sm text-muted-foreground">
                      Create an account, open one you already have, or look
                      around as a guest.
                    </p>
                  </div>

                  <div className="grid gap-2">
                    <Button
                      type="button"
                      className="w-full justify-center gap-2"
                      onClick={() => {
                        setFlow("signUp");
                        setError(null);
                        setStep("provider");
                      }}
                    >
                      <UserPlus className="h-4 w-4" />
                      Create Account
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full justify-center gap-2"
                      onClick={() => {
                        setFlow("signIn");
                        setError(null);
                        setStep("provider");
                      }}
                    >
                      <LogIn className="h-4 w-4" />
                      Sign In
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full justify-center gap-2"
                      disabled={busy !== null}
                      onClick={() => openPasswordStep("signIn")}
                    >
                      <Mail className="h-4 w-4" />
                      Email &amp; Password
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full justify-center gap-2 border-primary/40"
                      disabled={busy !== null}
                      onClick={() => {
                        setFlow("signIn");
                        goToStep("otp");
                      }}
                    >
                      <MailCheck className="h-4 w-4 text-primary" />
                      Use E-mail OTP
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full justify-center gap-2"
                      disabled={busy !== null}
                      onClick={openPhoneStep}
                    >
                      <Phone className="h-4 w-4" />
                      Phone (SMS)
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full justify-center gap-2 border-primary/40"
                      disabled={busy !== null}
                      onClick={() => {
                        setMagicResult(null);
                        setError(null);
                        goToStep("magic");
                      }}
                    >
                      <MailCheck className="h-4 w-4 text-primary" />
                      Passwordless Magic Link
                    </Button>
                    <button
                      type="button"
                      disabled={busy !== null}
                      className="w-full text-center text-xs text-muted-foreground underline hover:text-primary disabled:opacity-50"
                      onClick={() => {
                        setEmailMode(null);
                        setAccountState(null);
                        setPin("");
                        setSecretWord("");
                        goToStep("email");
                      }}
                    >
                      Email + PIN + Secret Word
                    </button>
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

                  <p className="text-center text-xs text-muted-foreground">
                    Accounts sign in with Google, GitHub, email &amp; password,
                    phone (SMS), a one-time code by e-mail, a passwordless magic
                    link, or an email + PIN + Secret Word. Guests leave nothing
                    behind.
                  </p>
                </div>
              )}

              {/* ── Provider chooser: Google or GitHub only ── */}
              {step === "provider" && (
                <div className="space-y-4">
                  <div className="space-y-1">
                    <p className="text-sm font-semibold">
                      {flow === "signUp" ? "Create Account" : "Sign In"}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {flow === "signUp"
                        ? "Choose how to create your Archive account. You will claim a @tag next."
                        : "Choose how to get back into the Archive. Every method keeps your @tag, role and data."}
                    </p>
                  </div>

                  <div className="grid gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full justify-center gap-2"
                      disabled={busy !== null}
                      onClick={() => void handleOAuth("google")}
                    >
                      {providerLabel === "google" ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <GoogleMark />
                      )}
                      Continue using Google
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
                      Continue using GitHub
                    </Button>

                    <div className="flex items-center gap-2 py-0.5" aria-hidden="true">
                      <span className="h-px flex-1 bg-border" />
                      <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                        or
                      </span>
                      <span className="h-px flex-1 bg-border" />
                    </div>

                    <Button
                      type="button"
                      variant="outline"
                      className="w-full justify-center gap-2"
                      disabled={busy !== null}
                      onClick={() => openPasswordStep(flow)}
                    >
                      <Mail className="h-4 w-4" />
                      Email &amp; Password
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full justify-center gap-2"
                      disabled={busy !== null}
                      onClick={openPhoneStep}
                    >
                      <Phone className="h-4 w-4" />
                      Phone (SMS)
                    </Button>
                    {/* Passwordless e-mail OTP. It is offered on both the Sign
                        In and Create Account screens; the panel copy follows
                        `flow`, and a new address becomes the account once the
                        code is verified and a @tag is claimed. */}
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full justify-center gap-2 border-primary/40"
                      disabled={busy !== null}
                      onClick={() => goToStep("otp")}
                    >
                      <MailCheck className="h-4 w-4 text-primary" />
                      Use E-mail OTP
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full justify-center gap-2 border-primary/40"
                      disabled={busy !== null}
                      onClick={() => {
                        setMagicResult(null);
                        setError(null);
                        goToStep("magic");
                      }}
                    >
                      <MailCheck className="h-4 w-4 text-primary" />
                      Passwordless Magic Link
                    </Button>

                    {/* Guest sits beside the providers so the chooser has all
                        the ways in — this is the screen "Add Account" opens. */}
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

                  <button
                    type="button"
                    className="w-full text-center text-xs text-primary underline"
                    onClick={() => {
                      setEmailMode(null);
                      setAccountState(null);
                      setPin("");
                      setSecretWord("");
                      goToStep("email");
                    }}
                  >
                    Use email + PIN + Secret Word instead
                  </button>

                  <button
                    type="button"
                    className="w-full text-center text-xs text-muted-foreground underline hover:text-primary"
                    onClick={() => {
                      setError(null);
                      setStep("landing");
                    }}
                  >
                    ← back to all options
                  </button>
                </div>
              )}

              {/* ── Passwordless Magic Link · send a one-time sign-in link ── */}
              {step === "magic" && (
                <div className="space-y-4">
                  <div className="space-y-1">
                    <p className="text-sm font-semibold">
                      Passwordless Magic Link
                    </p>
                    <p className="text-sm text-muted-foreground">
                      We send a single-use sign-in link to a verified email
                      address. Open it on this device within 15 minutes to finish
                      signing in — no password and no code to type.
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
                        with E-mail OTP or by signing in with Google or GitHub.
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
                        Sign-in blocked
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
                      goToStep("landing");
                    }}
                  >
                    Back to all sign-in methods
                  </button>
                </div>
              )}

              {/* ── Email & password · Firebase sign-in / registration ── */}
              {step === "password" && (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    // Autofill can populate the DOM without firing onChange;
                    // submit what is actually on screen.
                    const data = new FormData(event.currentTarget);
                    void submitPassword({
                      email: String(data.get("email") ?? ""),
                      password: String(data.get("password") ?? ""),
                    });
                  }}
                  className="min-w-0 space-y-4"
                  noValidate
                >
                  <div className="space-y-1">
                    <p className="text-sm font-semibold">
                      {flow === "signUp"
                        ? "Create an account"
                        : "Sign in with email"}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {flow === "signUp"
                        ? "Register with an email address and password, then claim your @tag."
                        : "Enter the email address and password on your Archive account."}
                    </p>
                  </div>

                  <div
                    role="group"
                    aria-label="Email sign-in mode"
                    className="grid w-full min-w-0 grid-cols-2 gap-1 rounded-lg border border-border p-1"
                  >
                    <button
                      type="button"
                      aria-pressed={flow === "signIn"}
                      onClick={() => {
                        setFlow("signIn");
                        setError(null);
                        setFieldErrors({});
                        countdown.stop();
                      }}
                      className={`min-w-0 truncate rounded-md px-2 py-1.5 text-xs font-semibold transition-colors ${
                        flow === "signIn"
                          ? "bg-primary text-primary-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      Sign in
                    </button>
                    <button
                      type="button"
                      aria-pressed={flow === "signUp"}
                      onClick={() => {
                        setFlow("signUp");
                        setError(null);
                        setFieldErrors({});
                        countdown.stop();
                      }}
                      className={`min-w-0 truncate rounded-md px-2 py-1.5 text-xs font-semibold transition-colors ${
                        flow === "signUp"
                          ? "bg-primary text-primary-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      Create account
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="auth-password-email"
                      className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground"
                    >
                      email
                    </label>
                    <Input
                      id="auth-password-email"
                      name="email"
                      type="email"
                      value={email}
                      onChange={(event) => {
                        setEmail(event.target.value);
                        setFieldErrors((current) => ({
                          ...current,
                          email: undefined,
                        }));
                      }}
                      placeholder="you@example.com"
                      autoFocus
                      autoComplete="email"
                      inputMode="email"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      aria-invalid={Boolean(fieldErrors.email)}
                      aria-describedby={
                        fieldErrors.email ? "auth-password-email-error" : undefined
                      }
                      className="min-w-0 font-mono text-sm"
                    />
                    {fieldErrors.email && (
                      <p
                        id="auth-password-email-error"
                        className="text-[11px] text-destructive"
                      >
                        {fieldErrors.email}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="auth-password"
                      className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground"
                    >
                      password
                    </label>
                    <div className="relative min-w-0">
                      <Input
                        id="auth-password"
                        name="password"
                        type={showPassword ? "text" : "password"}
                        value={password}
                        onChange={(event) => {
                          setPassword(event.target.value);
                          setFieldErrors((current) => ({
                            ...current,
                            password: undefined,
                          }));
                        }}
                        placeholder={
                          flow === "signUp"
                            ? `at least ${MIN_PASSWORD_LENGTH} characters`
                            : "your password"
                        }
                        autoComplete={
                          flow === "signUp" ? "new-password" : "current-password"
                        }
                        spellCheck={false}
                        aria-invalid={Boolean(fieldErrors.password)}
                        aria-describedby={
                          fieldErrors.password
                            ? "auth-password-error"
                            : flow === "signUp"
                              ? "auth-password-hint"
                              : undefined
                        }
                        className="min-w-0 pr-10 font-mono text-sm"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((value) => !value)}
                        aria-label={showPassword ? "Hide password" : "Show password"}
                        className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
                      >
                        {showPassword ? (
                          <EyeOff className="size-4" />
                        ) : (
                          <Eye className="size-4" />
                        )}
                      </button>
                    </div>
                    {fieldErrors.password ? (
                      <p
                        id="auth-password-error"
                        className="text-[11px] text-destructive"
                      >
                        {fieldErrors.password}
                      </p>
                    ) : flow === "signUp" ? (
                      <p
                        id="auth-password-hint"
                        className="text-[11px] leading-5 text-muted-foreground"
                      >
                        At least {MIN_PASSWORD_LENGTH} characters — Firebase's
                        minimum. A longer passphrase is stronger.
                      </p>
                    ) : null}
                  </div>

                  <Button
                    type="submit"
                    className="w-full justify-center gap-2"
                    disabled={busy !== null}
                    aria-busy={busy === "password" || undefined}
                  >
                    {busy === "password" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Lock className="h-4 w-4" />
                    )}
                    {flow === "signUp" ? "Create account" : "Sign in"}
                  </Button>

                  <AuthCountdownBar
                    secondsLeft={countdown.secondsLeft}
                    label={
                      flow === "signUp"
                        ? "Creating your account"
                        : "Waiting for email sign-in"
                    }
                  />
                  {countdown.expired && <FallbackNote kind="email" />}

                  <div className="grid gap-1.5 text-center text-xs">
                    <button
                      type="button"
                      className="text-primary underline"
                      onClick={openPhoneStep}
                    >
                      Use phone (SMS) instead
                    </button>
                    <button
                      type="button"
                      className="text-muted-foreground underline hover:text-primary"
                      onClick={() => goToStep("provider")}
                    >
                      Use Google or GitHub instead
                    </button>
                    <button
                      type="button"
                      className="text-muted-foreground underline hover:text-primary"
                      onClick={() => goToStep("landing")}
                    >
                      ← back to all options
                    </button>
                  </div>
                </form>
              )}

              {/* ── Phone (SMS) · Firebase phone verification ── */}
              {step === "phone" && (
                <div className="space-y-4">
                  <div className="space-y-1">
                    <p className="text-sm font-semibold">Continue with phone (SMS)</p>
                    <p className="text-sm text-muted-foreground">
                      We will text a 6-digit code. Pick the country code and
                      enter the number — +880 is selected by default.
                    </p>
                  </div>

                  {/* reCAPTCHA renders into this node. It never holds React
                      children, so clearing it between attempts is safe. */}
                  <div
                    ref={recaptchaRef}
                    id="archive-phone-recaptcha"
                    aria-hidden="true"
                  />

                  {smsStage === "number" ? (
                    <form
                      onSubmit={(event) => {
                        event.preventDefault();
                        void sendSmsCode();
                      }}
                      className="space-y-3"
                      noValidate
                    >
                      <div className="space-y-1.5">
                        <label
                          htmlFor="auth-phone-number"
                          className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground"
                        >
                          phone number
                        </label>
                        <div className="flex gap-2">
                          <select
                            aria-label="Country code"
                            value={phoneCountry}
                            onChange={(event) => {
                              setPhoneCountry(event.target.value);
                              setError(null);
                            }}
                            disabled={busy !== null}
                            className="h-9 w-[9.5rem] shrink-0 rounded-md border border-input bg-background px-2 font-mono text-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
                          >
                            {PHONE_COUNTRIES.map((country) => (
                              <option key={country.code} value={country.code}>
                                {country.label}
                              </option>
                            ))}
                          </select>
                          <Input
                            id="auth-phone-number"
                            type="tel"
                            inputMode="tel"
                            autoComplete="tel-national"
                            value={phoneNumber}
                            onChange={(event) => {
                              setPhoneNumber(event.target.value);
                              setError(null);
                            }}
                            placeholder={
                              PHONE_COUNTRIES.find(
                                (country) => country.code === phoneCountry,
                              )?.placeholder ?? "phone number"
                            }
                            className="min-w-0 flex-1 font-mono text-sm"
                          />
                        </div>
                        <p className="text-[11px] leading-5 text-muted-foreground">
                          A leading national 0 is dropped automatically. You can
                          also paste a full number starting with +.
                        </p>
                      </div>

                      <Button
                        type="submit"
                        className="w-full justify-center gap-2"
                        disabled={busy !== null}
                        aria-busy={busy === "phone" || undefined}
                      >
                        {busy === "phone" ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Phone className="h-4 w-4" />
                        )}
                        Send SMS code
                      </Button>
                    </form>
                  ) : (
                    <form
                      onSubmit={(event) => {
                        event.preventDefault();
                        void verifySmsCode();
                      }}
                      className="space-y-3"
                      noValidate
                    >
                      <p className="text-xs leading-5 text-muted-foreground">
                        Code sent to{" "}
                        <span className="font-mono text-foreground">
                          {smsTarget}
                        </span>
                        .
                      </p>
                      <div
                        role="group"
                        aria-label="SMS verification code"
                        className="flex justify-center"
                      >
                        <InputOTP
                          maxLength={6}
                          value={smsCode}
                          onChange={(value) =>
                            setSmsCode(value.replace(/\D/g, ""))
                          }
                          disabled={busy !== null}
                        >
                          <InputOTPGroup>
                            {[0, 1, 2, 3, 4, 5].map((index) => (
                              <InputOTPSlot key={index} index={index} />
                            ))}
                          </InputOTPGroup>
                        </InputOTP>
                      </div>
                      <Button
                        type="submit"
                        className="w-full justify-center gap-2"
                        disabled={
                          busy !== null ||
                          smsCode.replace(/\D/g, "").length !== 6
                        }
                        aria-busy={busy === "phone" || undefined}
                      >
                        {busy === "phone" ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <KeyRound className="h-4 w-4" />
                        )}
                        Verify code
                      </Button>
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <button
                          type="button"
                          className="text-muted-foreground underline hover:text-primary"
                          onClick={() => {
                            resetPhoneSignIn();
                            countdown.stop();
                            setError(null);
                            setSmsCode("");
                            setSmsTarget("");
                            setSmsStage("number");
                          }}
                        >
                          ← change number
                        </button>
                        <button
                          type="button"
                          className="text-primary underline disabled:opacity-50"
                          disabled={busy !== null}
                          onClick={() => void sendSmsCode()}
                        >
                          Resend code
                        </button>
                      </div>
                    </form>
                  )}

                  <AuthCountdownBar
                    secondsLeft={countdown.secondsLeft}
                    label={
                      smsStage === "code"
                        ? "Waiting for the SMS code"
                        : "Sending your SMS code"
                    }
                  />
                  {countdown.expired && <FallbackNote kind="phone" />}

                  <div className="grid gap-1.5 text-center text-xs">
                    <button
                      type="button"
                      className="text-primary underline"
                      onClick={() => openPasswordStep("signIn")}
                    >
                      Use email &amp; password instead
                    </button>
                    <button
                      type="button"
                      className="text-muted-foreground underline hover:text-primary"
                      onClick={() => goToStep("provider")}
                    >
                      Use Google or GitHub instead
                    </button>
                    <button
                      type="button"
                      className="text-muted-foreground underline hover:text-primary"
                      onClick={() => goToStep("landing")}
                    >
                      ← back to all options
                    </button>
                  </div>
                </div>
              )}

              {/* ── Email sign-in · step 1 of 3: the address ── */}
              {step === "email" && (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    const data = new FormData(event.currentTarget);
                    void lookupEmail(String(data.get("email") ?? ""));
                  }}
                  className="min-w-0 space-y-4"
                >
                  <div className="space-y-1">
                    <p className="text-sm font-semibold">Sign in with Email</p>
                    <p className="text-sm text-muted-foreground">
                      Enter the email address on your account. The Archive checks
                      it first, then asks for your PIN and Secret Word.
                    </p>
                  </div>
                  <Input
                    name="email"
                    type="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="you@example.com"
                    autoFocus
                    autoComplete="email"
                    inputMode="email"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    className="min-w-0 font-mono text-sm"
                  />
                  <Button
                    type="submit"
                    className="w-full justify-center gap-2"
                    disabled={busy !== null || !email.trim()}
                  >
                    {busy === "firebase" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Mail className="h-4 w-4" />
                    )}
                    Continue
                  </Button>
                  <button
                    type="button"
                    className="w-full text-center text-xs text-muted-foreground underline hover:text-primary"
                    onClick={() => {
                      setError(null);
                      setStep("landing");
                    }}
                  >
                    ← back to all options
                  </button>
                </form>
              )}

              {/* ── Email sign-in · step 2 of 3: the PIN ── */}
              {step === "pin" && (
                <div className="space-y-4">
                  <div className="space-y-1">
                    <p className="text-sm font-semibold">
                      {emailMode === "signUp"
                        ? "Choose your PIN"
                        : "Enter your PIN"}
                    </p>
                    <p className="truncate text-sm text-muted-foreground">
                      Step 1 of 2 ·{" "}
                      <span className="font-mono">{email.trim().toLowerCase()}</span>
                    </p>
                  </div>

                  {credentialsMissing && (
                    <div className="rounded-lg border border-[var(--neon-2)]/40 bg-[color-mix(in_oklab,var(--neon-2)_8%,transparent)] px-3 py-2 text-xs leading-5">
                      This account has not set a PIN and Secret Word yet. Sign in
                      once with Google or GitHub, then set both under Settings →
                      Email sign-in — after that this screen works.
                    </div>
                  )}

                  <div className="flex justify-center">
                    <InputOTP
                      maxLength={4}
                      value={pin}
                      onChange={setPin}
                      disabled={credentialsMissing}
                    >
                      <InputOTPGroup>
                        <InputOTPSlot index={0} />
                        <InputOTPSlot index={1} />
                        <InputOTPSlot index={2} />
                        <InputOTPSlot index={3} />
                      </InputOTPGroup>
                    </InputOTP>
                  </div>

                  {emailMode === "signUp" && (
                    <p className="text-[11px] leading-5 text-muted-foreground">
                      This email is new here — this PIN and the Secret Word in the
                      next step become your sign-in.
                    </p>
                  )}

                  <Button
                    className="w-full justify-center gap-2"
                    disabled={!/^\d{4}$/.test(pin) || credentialsMissing}
                    onClick={() => {
                      setError(null);
                      setStep("secret");
                    }}
                  >
                    Continue <ArrowRight className="h-4 w-4" />
                  </Button>

                  <div className="flex items-center justify-between text-xs">
                    <button
                      type="button"
                      className="text-muted-foreground underline hover:text-primary"
                      onClick={() => {
                        setError(null);
                        setPin("");
                        setStep("email");
                      }}
                    >
                      ← change email
                    </button>
                    {credentialsMissing && (
                      <button
                        type="button"
                        className="text-primary underline"
                        onClick={() => {
                          setError(null);
                          setStep("provider");
                        }}
                      >
                        use Google / GitHub
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* ── Email sign-in · step 3 of 3: the Secret Word ── */}
              {step === "secret" && (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    void submitEmailAuth();
                  }}
                  className="space-y-4"
                >
                  <div className="space-y-1">
                    <p className="text-sm font-semibold">
                      {emailMode === "signUp"
                        ? "Choose your Secret Word"
                        : "Enter your Secret Word"}
                    </p>
                    <p className="truncate text-sm text-muted-foreground">
                      Step 2 of 2 ·{" "}
                      <span className="font-mono">{email.trim().toLowerCase()}</span>
                    </p>
                  </div>
                  <Input
                    value={secretWord}
                    onChange={(event) => setSecretWord(event.target.value)}
                    placeholder="one word"
                    autoFocus
                    maxLength={32}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    className="font-mono text-sm"
                  />
                  <p className="text-[11px] leading-5 text-muted-foreground">
                    One word only — an existing word or any custom word you
                    choose, never a sentence.
                  </p>
                  <Button
                    type="submit"
                    className="w-full justify-center gap-2"
                    disabled={
                      busy !== null || !/^\S{2,32}$/.test(secretWord.trim())
                    }
                  >
                    {busy === "email-pin" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <KeyRound className="h-4 w-4" />
                    )}
                    {emailMode === "signUp" ? "Create account" : "Sign in"}
                  </Button>
                  <button
                    type="button"
                    className="w-full text-center text-xs text-muted-foreground underline hover:text-primary"
                    onClick={() => {
                      setError(null);
                      setSecretWord("");
                      setStep("pin");
                    }}
                  >
                    ← back to PIN
                  </button>
                </form>
              )}

              {/* ── E-mail OTP · passwordless sign-in and account creation ── */}
              {step === "otp" && (
                <EmailOtpPanel
                  flow={flow}
                  busy={busy !== null}
                  onVerify={submitEmailOtp}
                  onBack={() => goToStep("provider")}
                />
              )}

              {/* ── New account: tag picker ── */}
              {step === "newTag" && (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    void claimTag();
                  }}
                  className="space-y-4"
                >
                  <p className="text-sm text-muted-foreground">
                    Pick a tag for your new account.
                  </p>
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
