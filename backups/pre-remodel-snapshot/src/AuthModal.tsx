import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useBodyScrollLock } from "@/hooks/use-body-scroll-lock";
import { ArrowRight, Loader2, Mail, UserX, Lock } from "lucide-react";
import { useState, type FormEvent } from "react";

/**
 * AuthModal — the explicit Sign In / Sign Up mode toggle.
 *
 * The old flow hid whether "Create Account" was actually "sign up" vs "sign
 * in" behind a two-step email proof that threw "Account Already Exists" for
 * registered addresses. This modal separates the two modes up front:
 *
 *  - Sign In: tag (or email) + PIN → resolves an existing account, restores
 *    the snapshotted role + tokens, and continues to the dashboard.
 *  - Sign Up: unique tag → 4-digit PIN → Gmail/email binding → creates a new
 *    account and immediately snapshots its role to the account registry.
 */
export function AuthModal({
  open,
  mode,
  setMode,
  onSubmitted,
}: {
  open: boolean;
  onClose: () => void;
  /** Current mode: "signIn" or "signUp". */
  mode: "signIn" | "signUp";
  setMode: (m: "signIn" | "signUp") => void;
  /** Called with { mode, tag, pin, email } once the user submits. */
  onSubmitted: (input: { mode: "signIn" | "signUp"; tag?: string; pin: string; email?: string }) => Promise<void>;
  /** Where a successful sign-in should navigate to. */
  returnTo: string;
}) {
  const [step, setStep] = useState<"mode" | "tag" | "pin" | "email">("mode");
  const [tag, setTag] = useState("");
  const [pin, setPin] = useState("");
  const [email, setEmail] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canProceed = () =>
    (step === "tag" && tag.trim().length >= 2) ||
    (step === "pin" && pin.length === 4) ||
    (step === "email" && email.includes("@"));

  // Await the caller's auth work with the spinner actually wired up: the
  // buttons used to fire-and-forget, so a rejected sign-in left the form
  // silent. Errors now surface inline under the form.
  const submitAuth = async (input: {
    mode: "signIn" | "signUp";
    tag: string;
    pin: string;
    email?: string;
  }) => {
    setIsLoading(true);
    try {
      await onSubmitted(input);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isLoading || !canProceed()) return;
    setError(null);
    if (step === "tag") {
      setStep("pin");
    } else if (step === "pin") {
      if (mode === "signIn") {
        void submitAuth({ mode, tag: tag.trim(), pin });
      } else {
        setStep("email");
      }
    } else if (step === "email") {
      void submitAuth({ mode, tag: tag.trim(), pin, email: email.trim() });
    }
  };



  // Freeze the page behind the overlay so a backdrop swipe never scrolls the
  // page underneath (touch devices bleed scroll through a fixed overlay).
  useBodyScrollLock(open);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <Card className="w-[min(94vw,400px)] rounded-2xl border-border shadow-[0_0_60px_rgba(0,240,255,0.07)]">
        <CardHeader className="text-center">
          <CardTitle className="text-xl font-black tracking-tight">
            {mode === "signIn" ? "Enter the Grid" : "Claim Your Handle"}
          </CardTitle>
          <CardDescription>{mode === "signIn" ? "Tag + PIN to get back in." : "Tag, PIN, then bind your email."}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {step === "mode" ? (
            <>
              <div className="grid gap-2">
                <Button
                  type="button"
                  variant={mode === "signIn" ? "default" : "ghost"}
                  className={mode === "signIn" ? "flex-1" : ""}
                  onClick={() => setMode("signIn")}
                >
                  <UserX className="mr-2 h-4 w-4" />
                  Sign In
                </Button>
                <Button
                  type="button"
                  variant={mode === "signUp" ? "default" : "ghost"}
                  className={mode === "signUp" ? "flex-1" : ""}
                  onClick={() => setMode("signUp")}
                >
                  <User className="mr-2 h-4 w-4" />
                  Sign Up
                </Button>
              </div>
              <Button
                type="button"
                variant="link"
                className="w-full text-xs text-muted-foreground"
                onClick={() => setStep("tag")}
              >
                {mode === "signIn" ? "Don't have an account? Sign Up" : "Already have an account? Sign In"}
              </Button>
            </>
          ) : step === "tag" ? (
            <form onSubmit={handleSubmit}>
              <Input
                placeholder="your unique tag"
                value={tag}
                onChange={(e) => setTag(e.target.value)}
                disabled={isLoading}
                autoFocus
                required
                className="bg-input/60"
              />
              <Button type="submit" className="w-full glow-cyan" disabled={isLoading || !canProceed()}>
                {isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ArrowRight className="mr-2 h-4 w-4" />}
                {mode === "signUp" ? "Continue" : "Continue"}
              </Button>
            </form>
          ) : step === "pin" ? (
            <form onSubmit={handleSubmit}>
              <Input
                placeholder="4-digit PIN"
                value={pin}
                maxLength={4}
                inputMode="numeric"
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                disabled={isLoading}
                autoFocus
                required
                className="bg-input/60"
              />
              <Button type="submit" className="w-full glow-cyan" disabled={isLoading || pin.length !== 4}>
                {isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Lock className="mr-2 h-4 w-4" />}
                Verify PIN
              </Button>
            </form>
          ) : (
            <form onSubmit={handleSubmit}>
              <Input
                placeholder="name@example.com (Gmail)"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={isLoading}
                autoFocus
                required
                className="bg-input/60"
              />
              <Button type="submit" className="w-full glow-cyan" disabled={isLoading || !email.includes("@")}>
                {isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Mail className="mr-2 h-4 w-4" />}
                Bind email
              </Button>
            </form>
          )}

          {error && (
            <p className="text-center text-sm text-destructive">{error}</p>
          )}

          <div className="flex gap-2">
            <Button type="button" variant="ghost" className="flex-1" onClick={() => setStep("mode")} disabled={isLoading}>
              Cancel
            </Button>
            {step !== "mode" && (
              <Button type="button" variant="ghost" className="flex-1" onClick={() => setStep((s) => (s === "tag" ? "mode" : s === "mode" ? "mode" : s === "pin" ? "tag" : "pin"))} disabled={isLoading}>
                Back
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function User({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4 4-7 8-7s8 3 8 7" />
    </svg>
  );
}
