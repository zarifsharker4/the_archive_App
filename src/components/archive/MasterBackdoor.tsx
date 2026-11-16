import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useConvex } from "convex/react";
import { ArrowRight, Loader2, Lock } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AppLogo } from "@/components/AppLogo";
import { useAuth } from "@/hooks/use-auth";
import { api } from "@/convex/_generated/api";
import {
  MASTER_ANSWER,
  MASTER_PIN,
  MASTER_QUESTION,
  isOwnerEmail,
  normalizeMasterPin,
  normalizeMasterSecret,
} from "@/lib/owner";
import { cn } from "@/lib/utils";

/**
 * The Dungeon Master backdoor.
 *
 * Hidden on purpose: the small Archive mark at the bottom of the public pages
 * looks like decoration. Holding it for ten seconds opens the Dungeon Master
 * challenge — email → secret question → secret answer → Security PIN — and a
 * correct sequence mints the `master-handoff` session and lands on
 * `/dashboard/master`, bypassing the Google/GitHub/guest chooser entirely.
 *
 * The client mirrors the challenge constants (`src/lib/owner.ts`) only to drive
 * the four screens; `convex/auth/masterHandoff.ts` re-validates every value
 * server-side, so a forged client can never mint a master session.
 */

const HOLD_MS = 10_000;
const RING_RADIUS = 18;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

type BackdoorStep = "email" | "question" | "answer" | "pin";

const STEP_ORDER: BackdoorStep[] = ["email", "question", "answer", "pin"];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function MasterBackdoor({ className }: { className?: string }) {
  const { signIn } = useAuth();
  const convex = useConvex();
  const navigate = useNavigate();

  const [open, setOpen] = useState(false);
  const [progress, setProgress] = useState(0);
  const frame = useRef<number | null>(null);
  const startedAt = useRef(0);
  const holdComplete = useRef(false);

  const [step, setStep] = useState<BackdoorStep>("email");
  const [email, setEmail] = useState("");
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const cancelHold = useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    startedAt.current = 0;
    holdComplete.current = false;
    setProgress(0);
  }, []);

  useEffect(() => cancelHold, [cancelHold]);

  // Every opening starts from the first factor.
  useEffect(() => {
    if (!open) return;
    setStep("email");
    setEmail("");
    setQuestion("");
    setAnswer("");
    setPin("");
    setError(null);
    setSubmitting(false);
  }, [open]);

  const startHold = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (open || event.button > 0) return;
    // A ten-second press otherwise becomes text selection / the context menu.
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    holdComplete.current = false;
    startedAt.current = performance.now();

    const tick = () => {
      const elapsed = performance.now() - startedAt.current;
      const next = Math.min(1, elapsed / HOLD_MS);
      setProgress((previous) => (next - previous >= 0.01 ? next : previous));
      if (next >= 1) {
        holdComplete.current = true;
        frame.current = null;
        startedAt.current = 0;
        setProgress(0);
        setOpen(true);
        return;
      }
      frame.current = requestAnimationFrame(tick);
    };

    frame.current = requestAnimationFrame(tick);
  };

  const stepIndex = STEP_ORDER.indexOf(step);

  const advance = () => {
    if (submitting) return;
    if (step === "email") {
      const address = email.trim().toLowerCase();
      if (!isOwnerEmail(address)) {
        setError("That did not work.");
        setEmail("");
        return;
      }
      setEmail(address);
      setError(null);
      setStep("question");
      return;
    }
    if (step === "question") {
      if (normalizeMasterSecret(question) !== normalizeMasterSecret(MASTER_QUESTION)) {
        setError("That did not work.");
        setQuestion("");
        return;
      }
      setError(null);
      setStep("answer");
      return;
    }
    if (step === "answer") {
      if (normalizeMasterSecret(answer) !== normalizeMasterSecret(MASTER_ANSWER)) {
        setError("That did not work.");
        setAnswer("");
        return;
      }
      setError(null);
      setPin("");
      setStep("pin");
    }
  };

  const submitChallenge = async () => {
    if (submitting) return;
    if (normalizeMasterPin(pin) !== normalizeMasterPin(MASTER_PIN)) {
      setError("That did not work.");
      setPin("");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await signIn("master-handoff", {
        tag: "master_owner",
        email,
        question: question.trim(),
        answer: answer.trim(),
        pin,
      });

      // Wait for the freshly minted session's user row before routing. Without
      // this, `RequireAuth` can observe `isAuthenticated: false` for one render
      // and start a guest session instead of the master dashboard.
      let resolved = null;
      for (let attempt = 0; attempt < 40 && !resolved; attempt += 1) {
        try {
          resolved = await convex.query(api.users.currentUser, {});
        } catch {
          resolved = null;
        }
        if (!resolved) await sleep(100);
      }
      if (!resolved) throw new Error("The master session did not settle.");

      setOpen(false);
      navigate("/dashboard/master", { replace: true });
    } catch {
      setError("That did not work.");
      setPin("");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <button
        type="button"
        aria-label="The Archive"
        onPointerDown={startHold}
        onPointerUp={cancelHold}
        onPointerCancel={cancelHold}
        onPointerLeave={cancelHold}
        onContextMenu={(event) => event.preventDefault()}
        className={cn(
          "group relative flex size-11 touch-none select-none items-center justify-center rounded-xl p-0",
          "opacity-45 transition-opacity duration-300 hover:opacity-80 focus-visible:opacity-100 focus-visible:outline-none",
          className,
        )}
      >
        <svg
          viewBox="0 0 40 40"
          className="pointer-events-none absolute inset-0 size-full -rotate-90"
          aria-hidden="true"
        >
          <circle
            cx="20"
            cy="20"
            r={RING_RADIUS}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            className="text-border"
          />
          <circle
            cx="20"
            cy="20"
            r={RING_RADIUS}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeDasharray={RING_CIRCUMFERENCE}
            strokeDashoffset={RING_CIRCUMFERENCE * (1 - progress)}
            className="text-primary"
            style={{ opacity: progress > 0 ? 1 : 0 }}
          />
        </svg>
        <AppLogo
          alt="The Archive"
          decorative
          className="pointer-events-none size-7 rounded-md border border-border/50"
        />
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="w-[min(94vw,400px)] rounded-2xl border-rose-900/40 p-5">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base tracking-tight">
              <Lock className="size-4 text-rose-400" />
              Dungeon Master
            </DialogTitle>
            <DialogDescription className="font-mono text-[11px]">
              Restored access · factor {stepIndex + 1} of {STEP_ORDER.length}
            </DialogDescription>
          </DialogHeader>

          {error && (
            <div className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </div>
          )}

          {step === "email" && (
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                advance();
              }}
            >
              <p className="text-sm text-muted-foreground">
                Enter the Dungeon Master email address.
              </p>
              <Input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="master@thearchive"
                className="font-mono"
                autoComplete="off"
                autoFocus
                spellCheck={false}
              />
              <Button type="submit" className="w-full gap-2" disabled={!email.trim()}>
                Continue <ArrowRight className="size-4" />
              </Button>
            </form>
          )}

          {step === "question" && (
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                advance();
              }}
            >
              <p className="text-sm text-muted-foreground">
                Type the secret question exactly.
              </p>
              <Input
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
                placeholder="The secret question"
                className="font-mono"
                autoComplete="off"
                autoFocus
              />
              <Button type="submit" className="w-full gap-2" disabled={!question.trim()}>
                Continue <ArrowRight className="size-4" />
              </Button>
            </form>
          )}

          {step === "answer" && (
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                advance();
              }}
            >
              <p className="text-sm text-muted-foreground">
                The question was{" "}
                <span className="font-mono text-rose-200">{question}</span>. Type
                the answer.
              </p>
              <Input
                value={answer}
                onChange={(event) => setAnswer(event.target.value)}
                placeholder="Your answer"
                className="font-mono"
                autoComplete="off"
                autoFocus
              />
              <Button type="submit" className="w-full gap-2" disabled={!answer}>
                Continue <ArrowRight className="size-4" />
              </Button>
            </form>
          )}

          {step === "pin" && (
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                void submitChallenge();
              }}
            >
              <p className="text-sm text-muted-foreground">
                Enter the {MASTER_PIN.length}-digit Security PIN to open the
                Dungeon Master session.
              </p>
              <Input
                inputMode="numeric"
                value={pin}
                onChange={(event) => {
                  setPin(event.target.value.replace(/\D/g, "").slice(0, MASTER_PIN.length));
                  if (error) setError(null);
                }}
                placeholder="••••"
                className="text-center font-mono text-lg tracking-[0.5em]"
                autoComplete="off"
                autoFocus
              />
              <Button
                type="submit"
                className="w-full gap-2"
                disabled={submitting || pin.length !== MASTER_PIN.length}
              >
                {submitting ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Lock className="size-4" />
                )}
                Unlock Dungeon Master
              </Button>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
