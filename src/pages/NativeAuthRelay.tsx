import { AppLogo } from "@/components/AppLogo";
import { Button } from "@/components/ui/button";
import {
  completeRedirectSignIn,
  firebaseIdToken,
  oauthErrorMessage,
  signInWithOAuthRedirect,
  type OAuthProviderId,
} from "@/lib/firebase-auth";
import { NATIVE_AUTH_LINK } from "@/lib/native-auth";
import { Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

/**
 * The browser half of the Android sign-in.
 *
 * The app opens this page in the phone's browser. It runs the same Firebase
 * redirect the website uses, then hands the fresh ID token back to the app
 * through `thearchive://auth`. Nothing here runs inside the app's WebView.
 */
type Phase = "starting" | "ready" | "error";

function readProvider(): OAuthProviderId {
  try {
    const value = new URLSearchParams(window.location.search).get("provider");
    return value === "github" ? "github" : "google";
  } catch {
    return "google";
  }
}

export default function NativeAuthRelay() {
  const [provider] = useState<OAuthProviderId>(readProvider);
  const [phase, setPhase] = useState<Phase>("starting");
  const [token, setToken] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const started = useRef(false);
  const marker = `archive.native.relay.${provider}`;

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    let cancelled = false;

    void (async () => {
      try {
        // A result means the provider sent us back; anything else means this
        // is the first visit and the provider still has to be opened.
        const user = await completeRedirectSignIn();
        if (cancelled) return;
        if (user) {
          const idToken = await firebaseIdToken(user);
          if (cancelled) return;
          try {
            sessionStorage.removeItem(marker);
          } catch {
            /* private mode */
          }
          setToken(idToken);
          setPhase("ready");
          return;
        }

        let alreadyStarted = false;
        try {
          alreadyStarted = sessionStorage.getItem(marker) === "1";
        } catch {
          /* private mode: fall through to a restart */
        }
        if (alreadyStarted) {
          // The provider came back without a result: a cancelled or refused
          // sign-in. Starting it again would loop, so say what happened.
          setMessage("The sign-in did not finish. Try again.");
          setPhase("error");
          return;
        }

        try {
          sessionStorage.setItem(marker, "1");
        } catch {
          /* private mode */
        }
        await signInWithOAuthRedirect(provider);
      } catch (err) {
        if (cancelled) return;
        setMessage(oauthErrorMessage(err));
        setPhase("error");
      }
    })();

    return () => {
      cancelled = true;
    };
    // One run per load: the redirect result is single-use.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const restart = () => {
    try {
      sessionStorage.removeItem(marker);
    } catch {
      /* private mode */
    }
    window.location.replace(
      `/auth/native?provider=${provider}&from=app&retry=${Date.now()}`,
    );
  };

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-background px-6 py-12 text-foreground">
      <AppLogo className="size-12" />
      <div className="w-full max-w-sm text-center">
        {phase === "starting" && (
          <>
            <p className="flex items-center justify-center gap-2 text-sm font-semibold">
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              Opening {provider === "github" ? "GitHub" : "Google"}…
            </p>
            <p className="mt-2 text-xs leading-5 text-muted-foreground">
              Sign in on the next screen. The Archive app opens again by itself.
            </p>
          </>
        )}

        {phase === "ready" && token && (
          <>
            <p className="text-sm font-semibold">You are signed in.</p>
            <p className="mt-2 text-xs leading-5 text-muted-foreground">
              Tap the button to finish inside The Archive app.
            </p>
            <Button asChild className="mt-5 w-full">
              <a href={`${NATIVE_AUTH_LINK}?t=${encodeURIComponent(token)}`}>
                Return to The Archive
              </a>
            </Button>
            <Button asChild variant="ghost" className="mt-2 w-full">
              <a href="/auth">Continue in this browser instead</a>
            </Button>
          </>
        )}

        {phase === "error" && (
          <>
            <p className="text-sm font-semibold">Sign-in did not finish.</p>
            <p className="mt-2 text-xs leading-5 text-muted-foreground">
              {message ?? "Try again, or open the app and sign in there."}
            </p>
            <Button className="mt-5 w-full" onClick={restart}>
              Try again
            </Button>
            <Button asChild variant="ghost" className="mt-2 w-full">
              <a href="/auth">Sign in on the website</a>
            </Button>
          </>
        )}
      </div>
    </main>
  );
}
