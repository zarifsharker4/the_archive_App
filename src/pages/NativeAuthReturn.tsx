import { AppLogo } from "@/components/AppLogo";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { useAuthActions } from "@convex-dev/auth/react";
import { takeNativeAuthToken } from "@/lib/native-auth";
import { Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

/**
 * The in-app half of the Android sign-in.
 *
 * The `thearchive://auth` link stored a fresh Firebase ID token; this page
 * swaps it for the Archive session with the same Convex `firebase` provider the
 * website uses, so roles, @tags and entitlements resolve identically. The
 * session is written before any navigation, so the dashboard opens signed in.
 */
type Phase = "working" | "error" | "done";

export default function NativeAuthReturn() {
  const { signIn } = useAuthActions();
  const { isAuthenticated } = useAuth();
  const [phase, setPhase] = useState<Phase>("working");
  const [message, setMessage] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    void (async () => {
      const token = takeNativeAuthToken();
      if (!token) {
        setMessage("The sign-in link had no sign-in data. Sign in again.");
        setPhase("error");
        return;
      }
      try {
        await signIn("firebase", { idToken: token });
        setPhase("done");
        // A full load makes the Convex client boot on the new session, exactly
        // like the website's own redirect sign-in does.
        window.location.replace("/dashboard");
      } catch {
        setMessage("The Archive could not finish the sign-in. Try again.");
        setPhase("error");
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-background px-6 py-12 text-foreground">
      <AppLogo className="size-12" />
      <div className="w-full max-w-sm text-center">
        {phase !== "error" && (
          <p className="flex items-center justify-center gap-2 text-sm font-semibold">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            {isAuthenticated ? "Opening The Archive…" : "Signing you in…"}
          </p>
        )}
        {phase === "error" && (
          <>
            <p className="text-sm font-semibold">Sign-in did not finish.</p>
            <p className="mt-2 text-xs leading-5 text-muted-foreground">
              {message ?? "Try again from the sign-in screen."}
            </p>
            <Button asChild className="mt-5 w-full">
              <a href="/auth">Back to sign in</a>
            </Button>
          </>
        )}
      </div>
    </main>
  );
}
