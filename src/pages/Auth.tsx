import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/hooks/use-auth";
import { api } from "@/convex/_generated/api";
import { useConvex, useMutation } from "convex/react";
import {
  ArrowRight,
  Ghost,
  Github,
  KeyRound,
  Loader2,
  LogIn,
  Mail,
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
import {
  endGuestSession,
  isGuestTag,
  isGuestUser,
  markGuestEntrancePending,
  markGuestSessionActive,
} from "@/lib/guest-session";
import {
  completeRedirectSignIn,
  firebaseIdToken,
  oauthErrorMessage,
  signInWithOAuth,
  signOutFirebase,
  type OAuthProviderId,
} from "@/lib/firebase-auth";
import {
  SINGLE_SESSION_EXPLANATION,
  clearSingleSessionMarker,
  isSingleSessionEnabled,
  markSingleSessionSignedIn,
  setSingleSessionEnabled,
} from "@/lib/single-session";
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
 *   landing  — the four ways in (create, sign in, email, guest)
 *   provider — Google / GitHub
 *   email    — step 1 of email sign-in: the address
 *   pin      — step 2: the 4-digit PIN
 *   secret   — step 3: the single Secret Word
 *   newTag   — claim a @tag for a brand-new account
 *   resume   — finishing an "Add Account" session swap after its reload
 */
type Step =
  | "landing"
  | "provider"
  | "email"
  | "pin"
  | "secret"
  | "newTag"
  | "resume";
type Flow = "signIn" | "signUp";
type Busy = OAuthProviderId | "guest" | "firebase" | "email-pin" | null;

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
 * Exactly three ways in:
 *   • Create Account — then "Continue using Google" / "Continue using GitHub".
 *   • Sign In        — the same two providers for an existing account.
 *   • Continue as Guest — a throwaway `@guest_N` session, no account created.
 *
 * Email/password, emailed links, six-digit codes and account PINs have all been
 * removed. Google and GitHub are federated through Firebase Authentication
 * (`src/lib/firebase-auth.ts`) and exchanged for a Convex session, so roles,
 * tags and Dungeon Master privileges resolve exactly as before.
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

  // ── Single Session Mode ──────────────────────────────────────────────
  // Optional and off by default; the saved choice is what the switch shows.
  const [singleSession, setSingleSession] = useState<boolean>(() =>
    isSingleSessionEnabled(),
  );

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
  const lookupEmail = async () => {
    if (busy) return;
    const normalized = email.trim().toLowerCase();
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
    <div className="relative flex min-h-dvh flex-col overflow-hidden bg-background">
      <div className="bg-grid pointer-events-none absolute inset-0 opacity-60" />
      <div className="pointer-events-none absolute -top-40 left-1/2 h-96 w-[46rem] -translate-x-1/2 rounded-full bg-primary/12 blur-[130px]" />

      <div className="relative flex flex-1 items-center justify-center p-5">
        <div className="flex h-full flex-col items-center justify-center">
          <Card className="glass scanlines w-[min(92vw,400px)] rounded-2xl border">
            <CardHeader className="flex flex-row items-center gap-3 border-b px-5 py-4">
              <AppLogo
                alt="The Archive"
                decorative={false}
                className="size-9 rounded-xl border border-white/15"
              />
              <CardTitle className="text-lg font-semibold tracking-tight">
                The Archive
              </CardTitle>
            </CardHeader>
            <CardContent className="px-5 py-6">
              {switchNotice && (
                <div className="mb-4 rounded-lg border border-[var(--neon-2)]/40 bg-[color-mix(in_oklab,var(--neon-2)_8%,transparent)] px-3 py-2 text-xs leading-5 text-foreground">
                  {switchNotice}
                </div>
              )}
              {error && (
                <div className="mb-4 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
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
                      onClick={() => {
                        setError(null);
                        setEmailMode(null);
                        setAccountState(null);
                        setPin("");
                        setSecretWord("");
                        setStep("email");
                      }}
                    >
                      <Mail className="h-4 w-4" />
                      Sign in with Email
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

                  {/* Single Session Mode — optional, with the trade-off spelled
                      out rather than hidden behind a label. */}
                  <div className="rounded-lg border border-border bg-muted/30 p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold">Single Session Mode</p>
                        <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                          {SINGLE_SESSION_EXPLANATION}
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
                    Accounts sign in with Google, GitHub or an email + PIN +
                    Secret Word. Guests leave nothing behind.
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
                        ? "Continue with Google or GitHub to create your Archive account, then claim your tag."
                        : "Continue with the Google or GitHub account you signed up with — or look around as a guest."}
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
                    {/* Guest sits beside the providers so the chooser has all
                        three ways in — this is the screen "Add Account" opens. */}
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
                      setError(null);
                      setEmailMode(null);
                      setAccountState(null);
                      setPin("");
                      setSecretWord("");
                      setStep("email");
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

              {/* ── Email sign-in · step 1 of 3: the address ── */}
              {step === "email" && (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    void lookupEmail();
                  }}
                  className="space-y-4"
                >
                  <div className="space-y-1">
                    <p className="text-sm font-semibold">Sign in with Email</p>
                    <p className="text-sm text-muted-foreground">
                      Enter the email address on your account. The Archive checks
                      it first, then asks for your PIN and Secret Word.
                    </p>
                  </div>
                  <Input
                    type="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="you@example.com"
                    autoFocus
                    autoComplete="email"
                    spellCheck={false}
                    className="font-mono text-sm"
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
                  <div className="flex gap-2">
                    <Input
                      value={newTag}
                      onChange={(event) => setNewTag(event.target.value)}
                      placeholder="@your-tag"
                      className="flex-1 font-mono"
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
