import { AppLogo } from "@/components/AppLogo";
import { Button } from "@/components/ui/button";
import { api } from "@/convex/_generated/api";
import { useAuth } from "@/hooks/use-auth";
import {
  MAGIC_LINK_UNVERIFIED_MESSAGE,
} from "@/lib/magic-link";
import { markSingleSessionSignedIn } from "@/lib/single-session";
import { useQuery } from "convex/react";
import { AlertTriangle, ArrowLeft, CheckCircle2, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";

/**
 * `/auth/magic?token=<TOKEN>` — the passwordless link landing.
 *
 * The screen checks the token before it tries to use it, so the two outcomes
 * the specification calls out are distinct and visible:
 *
 *   • **verified**   → the session is minted and the visitor continues into the
 *                      Archive (the token is consumed server-side).
 *   • **unverified** → sign-in is refused and the exact English notice is shown:
 *                      "Your email account was not verified, so this returned
 *                      false. Please try with a verified email account."
 *
 * A used, expired or unknown token gets its own calm explanation instead of a
 * generic failure, because a link opened twice is a common mistake.
 */
export function MagicLinkPage({ redirectAfterAuth = "/dashboard" }: { redirectAfterAuth?: string }) {
  const [params] = useSearchParams();
  const token = (params.get("token") ?? "").trim();
  const navigate = useNavigate();
  const { signIn } = useAuth();

  const status = useQuery(
    api.magicLink.inspectMagicLink,
    token ? { token } : "skip",
  );

  const [phase, setPhase] = useState<"checking" | "signing-in" | "done" | "error">(
    "checking",
  );
  const [error, setError] = useState<string | null>(null);
  const attempted = useRef(false);

  useEffect(() => {
    if (!token || !status || phase !== "checking") return;
    if (status.state !== "valid") {
      setPhase("error");
      return;
    }
    if (attempted.current) return;
    attempted.current = true;
    setPhase("signing-in");

    // `alive` guards state updates only. Navigation must happen even when the
    // effect was cleaned up: React's development StrictMode runs an effect,
    // cleans it up and runs it again, while `attempted` keeps the second run
    // from starting a second sign-in. Leaving navigation inside the guard is
    // what previously stored the session and then left the screen on
    // "Signing you in…" until a manual reload.
    let alive = true;
    void (async () => {
      try {
        await signIn("email-pin", { magicToken: token });
        markSingleSessionSignedIn();
        if (alive) setPhase("done");
        navigate(redirectAfterAuth, { replace: true });
      } catch {
        if (!alive) return;
        setPhase("error");
        setError(
          "That link could not complete sign-in. It may have already been used — request a new one.",
        );
      }
    })();

    return () => {
      alive = false;
    };
  }, [token, status, phase, signIn, navigate, redirectAfterAuth]);

  const unverified = status?.state === "unverified";

  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6">
        <div className="flex items-center gap-2">
          <AppLogo className="size-9 rounded-xl" />
          <div className="min-w-0">
            <p className="truncate text-base font-black tracking-tight">The Archive</p>
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
              passwordless sign-in
            </p>
          </div>
        </div>

        {!token ? (
          <div className="mt-6 space-y-3">
            <h1 className="flex items-center gap-2 text-lg font-bold tracking-tight">
              <AlertTriangle className="size-4 text-destructive" /> No link token
            </h1>
            <p className="text-sm text-muted-foreground">
              This page needs a one-time token. Open the link from your e-mail
              again, or request a new one from the sign-in screen.
            </p>
            <Button asChild variant="outline" className="w-full justify-center gap-2">
              <Link to="/auth">
                <ArrowLeft className="size-4" /> Back to sign in
              </Link>
            </Button>
          </div>
        ) : phase === "checking" || phase === "signing-in" ? (
          <div className="mt-8 flex flex-col items-center gap-3 text-center">
            <Loader2 className="size-6 animate-spin text-primary" />
            <p className="text-sm font-semibold">
              {phase === "checking" ? "Checking your link…" : "Signing you in…"}
            </p>
            <p className="text-xs text-muted-foreground">
              This takes a moment. Do not close this tab.
            </p>
          </div>
        ) : unverified ? (
          <div className="mt-6 space-y-3">
            <h1 className="flex items-center gap-2 text-lg font-bold tracking-tight text-destructive">
              <AlertTriangle className="size-4" /> Sign-in blocked
            </h1>
            <p
              role="alert"
              className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-sm leading-6 text-foreground"
            >
              {MAGIC_LINK_UNVERIFIED_MESSAGE}
            </p>
            <p className="text-xs leading-5 text-muted-foreground">
              A verified address is one that has completed e-mail OTP verification
              or signed in through Google/GitHub. Sign in another way, then request
              a link again.
            </p>
            <Button asChild className="w-full justify-center gap-2">
              <Link to="/auth">
                <ArrowLeft className="size-4" /> Try another method
              </Link>
            </Button>
          </div>
        ) : phase === "done" ? (
          <div className="mt-8 flex flex-col items-center gap-3 text-center">
            <CheckCircle2 className="size-7 text-emerald-400" />
            <p className="text-sm font-semibold">Signed in</p>
            <Button asChild className="w-full justify-center">
              <Link to={redirectAfterAuth}>Enter The Archive</Link>
            </Button>
          </div>
        ) : (
          <div className="mt-6 space-y-3">
            <h1 className="flex items-center gap-2 text-lg font-bold tracking-tight">
              <AlertTriangle className="size-4 text-amber-400" /> This link cannot be used
            </h1>
            <p className="text-sm leading-6 text-muted-foreground">
              {error ??
                (status?.state === "used"
                  ? "That link was already used. Each link signs you in exactly once — request a fresh one."
                  : status?.state === "expired"
                    ? "That link has expired. Links are valid for fifteen minutes — request a fresh one."
                    : "That link is not valid. Request a fresh one from the sign-in screen.")}
            </p>
            <Button asChild className="w-full justify-center gap-2">
              <Link to="/auth">
                <ArrowLeft className="size-4" /> Back to sign in
              </Link>
            </Button>
          </div>
        )}

        <p className="mt-6 text-center text-[10px] leading-4 text-muted-foreground">
          Links are single use, expire after fifteen minutes and are only sent to a
          verified e-mail address.
        </p>
      </div>
    </div>
  );
}

export default MagicLinkPage;
