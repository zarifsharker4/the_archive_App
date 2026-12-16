import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { useConvex } from "convex/react";
import {
  ArrowRight,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck,
} from "lucide-react";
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
import {
  SINGLE_SESSION_NOTICE,
  markSingleSessionSignedIn,
  setSingleSessionEnabled,
} from "@/lib/single-session";
import {
  clearGuestEntrance,
  markGuestEntrancePending,
  markGuestSessionActive,
} from "@/lib/guest-session";
import { cn } from "@/lib/utils";

/**
 * `/dungeonmaster` — the dedicated Dungeon Master sign-in route.
 *
 * Two ways in, on one public page:
 *
 *   1. **Secret Daily PIN** — a single passphrase the Dungeon Master sets from
 *      Master Controls. It accepts *any* characters: `1234`, `? ! @ #`, a short
 *      sentence, anything up to 128 characters. Signing in this way
 *      automatically turns **Single Session Mode** on, so closing/leaving the
 *      page ends the session immediately — no incognito window needed for a
 *      presentation.
 *   2. **Backdoor** — the original email → secret question → secret answer →
 *      Security PIN challenge, unchanged and still server-validated.
 *
 * Nothing here is the security boundary: `convex/auth/dailyPinAuth.ts` and
 * `convex/auth/masterHandoff.ts` re-validate every value server-side before a
 * session is minted.
 */

type Mode = "pin" | "backdoor";
type Step = "email" | "question" | "answer" | "pin";

const STEP_ORDER: Step[] = ["email", "question", "answer", "pin"];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function DungeonMasterPage() {
  const { signIn } = useAuth();
  const convex = useConvex();
  const navigate = useNavigate();

  const [mode, setMode] = useState<Mode>("pin");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // Daily PIN
  const [dailyPin, setDailyPin] = useState("");
  const [reveal, setReveal] = useState(false);

  // Temporary Master — no email, one fixed password, deleted on tab close.
  const [tempPassword, setTempPassword] = useState("");

  // Backdoor
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [masterPin, setMasterPin] = useState("");

  useEffect(() => {
    setError(null);
    setNotice(null);
  }, [mode]);

  /** Wait for the freshly minted session's user row, then open Master Controls. */
  const settleSession = async () => {
    let resolved = null;
    for (let attempt = 0; attempt < 40 && !resolved; attempt += 1) {
      try {
        resolved = await convex.query(api.users.currentUser, {});
      } catch {
        resolved = null;
      }
      if (!resolved) await sleep(100);
    }
    if (!resolved) throw new Error("The Dungeon Master session did not settle.");
    // Give the client auth context one tick to observe the new session, so
    // `/dashboard/master` does not bounce a fresh Master to The Grid.
    await sleep(350);
    navigate("/dashboard/master", { replace: true });
  };

  const submitDailyPin = async () => {
    if (busy) return;
    const value = dailyPin.trim();
    if (!value) {
      setError("Enter the Secret Daily PIN.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await signIn("dm-daily-pin", { pin: value });
      // Single Session Mode is switched on automatically for this credential:
      // the stored session is dropped the moment the page is closed, so a
      // shared or presenting device never keeps a Dungeon Master session.
      setSingleSessionEnabled(true);
      markSingleSessionSignedIn();
      setNotice("Secret Daily PIN accepted · Single Session Mode is on.");
      await settleSession();
    } catch {
      setError("That PIN did not work.");
      setDailyPin("");
    } finally {
      setBusy(false);
    }
  };

  const submitTempMaster = async () => {
    if (busy) return;
    const value = tempPassword;
    if (!value.trim()) {
      setError("Enter the Temporary Master password.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    // Same lifecycle as a guest session: this document owns the temporary
    // account, and closing the tab/browser deletes it server-side. The markers
    // are set BEFORE signIn so the guest guard can never mistake this fresh
    // session for an inherited one and sweep it mid-navigation.
    markGuestSessionActive();
    markGuestEntrancePending();
    try {
      const result = await signIn("temp-master", { password: value });
      if (result && result.signingIn === false) {
        throw new Error("wrong temporary master password");
      }
      setNotice("Temporary Master open · this account is deleted when the tab or browser closes.");
      setTempPassword("");
      await settleSession();
      clearGuestEntrance();
    } catch {
      clearGuestEntrance();
      setNotice(null);
      setError("That password did not work.");
      setTempPassword("");
    } finally {
      setBusy(false);
    }
  };

  const advanceBackdoor = () => {
    if (busy) return;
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
      setMasterPin("");
      setStep("pin");
    }
  };

  const submitBackdoor = async () => {
    if (busy) return;
    if (normalizeMasterPin(masterPin) !== normalizeMasterPin(MASTER_PIN)) {
      setError("That did not work.");
      setMasterPin("");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await signIn("master-handoff", {
        tag: "master_owner",
        email,
        question: question.trim(),
        answer: answer.trim(),
        pin: masterPin,
      });
      await settleSession();
    } catch {
      setError("That did not work.");
      setMasterPin("");
    } finally {
      setBusy(false);
    }
  };

  const stepIndex = STEP_ORDER.indexOf(step);

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <div className="mx-auto w-full max-w-md px-4 py-8">
        <div className="flex items-center gap-2.5">
          <AppLogo className="size-10 rounded-xl" />
          <div>
            <p className="text-lg font-black tracking-tight">The Archive</p>
            <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
              dungeon master
            </p>
          </div>
        </div>

        <div className="mt-8 rounded-2xl border border-[var(--neon-2)]/35 bg-card/60 p-5">
          <h1 className="flex items-center gap-2 text-xl font-black tracking-tight">
            <Lock className="size-5 text-[var(--neon-2)]" /> Dungeon Master Sign-In
          </h1>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            Two doors: the Secret Daily PIN, or the hidden four-factor backdoor.
            Both are verified on the server.
          </p>

          {/* Mode switch */}
          <div
            role="tablist"
            aria-label="Sign-in method"
            className="mt-4 grid grid-cols-2 gap-1.5 rounded-xl border border-border bg-background/60 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === "pin"}
              onClick={() => setMode("pin")}
              className={cn(
                "flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition-colors",
                mode === "pin"
                  ? "bg-primary/15 text-primary"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <KeyRound className="size-3.5" /> Secret Daily PIN
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "backdoor"}
              onClick={() => setMode("backdoor")}
              className={cn(
                "flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition-colors",
                mode === "backdoor"
                  ? "bg-primary/15 text-primary"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Fingerprint className="size-3.5" /> Backdoor
            </button>
          </div>

          {error && (
            <div role="alert" className="mt-4 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </div>
          )}
          {notice && (
            <div className="mt-4 flex items-start gap-2 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 text-[11px] text-primary">
              <ShieldCheck className="mt-0.5 size-3.5 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          {/* ── Secret Daily PIN ─────────────────────────────────────────── */}
          {mode === "pin" && (
            <form
              className="mt-4 space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                void submitDailyPin();
              }}
            >
              <label
                htmlFor="dm-daily-pin"
                className="block font-mono text-[10px] uppercase tracking-widest text-muted-foreground"
              >
                Secret Daily PIN · any characters
              </label>
              <div className="relative">
                <input
                  id="dm-daily-pin"
                  type={reveal ? "text" : "password"}
                  value={dailyPin}
                  onChange={(event) => {
                    setDailyPin(event.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="1234, ? ! @ #, or a short sentence"
                  autoComplete="off"
                  autoFocus
                  spellCheck={false}
                  maxLength={128}
                  className="w-full rounded-xl border border-border bg-background px-3 py-3 pr-11 font-mono text-sm outline-none focus:border-primary"
                />
                <button
                  type="button"
                  aria-label={reveal ? "Hide PIN" : "Show PIN"}
                  onClick={() => setReveal((value) => !value)}
                  className="absolute right-1.5 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:text-foreground"
                >
                  {reveal ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
              <button
                type="submit"
                disabled={busy || dailyPin.trim().length === 0}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-sm font-bold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
              >
                {busy ? <Loader2 className="size-4 animate-spin" /> : <Lock className="size-4" />}
                Unlock Dungeon Master
              </button>

              <p className="rounded-lg border border-border bg-muted/20 px-3 py-2 text-[10px] leading-4 text-muted-foreground">
                <span className="font-semibold text-foreground">Single Session Mode is
                enabled automatically</span>{" "}
                with this PIN. {SINGLE_SESSION_NOTICE}
              </p>
            </form>
          )}

          {/* ── Backdoor ─────────────────────────────────────────────────── */}
          {mode === "backdoor" && (
            <div className="mt-4">
              <p className="mb-3 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                factor {stepIndex + 1} of {STEP_ORDER.length}
              </p>

              {step === "email" && (
                <form
                  className="space-y-3"
                  onSubmit={(event) => {
                    event.preventDefault();
                    advanceBackdoor();
                  }}
                >
                  <p className="text-sm text-muted-foreground">
                    Enter the Dungeon Master email address.
                  </p>
                  <input
                    type="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="master@thearchive"
                    autoComplete="off"
                    autoFocus
                    spellCheck={false}
                    className="w-full rounded-xl border border-border bg-background px-3 py-3 font-mono text-sm outline-none focus:border-primary"
                  />
                  <button
                    type="submit"
                    disabled={!email.trim()}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-primary/50 bg-primary/10 px-4 py-2.5 text-sm font-bold text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
                  >
                    Continue <ArrowRight className="size-4" />
                  </button>
                </form>
              )}

              {step === "question" && (
                <form
                  className="space-y-3"
                  onSubmit={(event) => {
                    event.preventDefault();
                    advanceBackdoor();
                  }}
                >
                  <p className="text-sm text-muted-foreground">
                    Type the secret question exactly.
                  </p>
                  <input
                    value={question}
                    onChange={(event) => setQuestion(event.target.value)}
                    placeholder="The secret question"
                    autoComplete="off"
                    autoFocus
                    className="w-full rounded-xl border border-border bg-background px-3 py-3 font-mono text-sm outline-none focus:border-primary"
                  />
                  <button
                    type="submit"
                    disabled={!question.trim()}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-primary/50 bg-primary/10 px-4 py-2.5 text-sm font-bold text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
                  >
                    Continue <ArrowRight className="size-4" />
                  </button>
                </form>
              )}

              {step === "answer" && (
                <form
                  className="space-y-3"
                  onSubmit={(event) => {
                    event.preventDefault();
                    advanceBackdoor();
                  }}
                >
                  <p className="text-sm text-muted-foreground">
                    The question was{" "}
                    <span className="font-mono text-rose-300">{question}</span>. Type the
                    answer.
                  </p>
                  <input
                    value={answer}
                    onChange={(event) => setAnswer(event.target.value)}
                    placeholder="Your answer"
                    autoComplete="off"
                    autoFocus
                    className="w-full rounded-xl border border-border bg-background px-3 py-3 font-mono text-sm outline-none focus:border-primary"
                  />
                  <button
                    type="submit"
                    disabled={!answer}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-primary/50 bg-primary/10 px-4 py-2.5 text-sm font-bold text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
                  >
                    Continue <ArrowRight className="size-4" />
                  </button>
                </form>
              )}

              {step === "pin" && (
                <form
                  className="space-y-3"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void submitBackdoor();
                  }}
                >
                  <p className="text-sm text-muted-foreground">
                    Enter the {MASTER_PIN.length}-digit Security PIN.
                  </p>
                  <input
                    inputMode="numeric"
                    value={masterPin}
                    onChange={(event) => {
                      setMasterPin(event.target.value.replace(/\D/g, "").slice(0, MASTER_PIN.length));
                      if (error) setError(null);
                    }}
                    placeholder="••••"
                    autoComplete="off"
                    autoFocus
                    className="w-full rounded-xl border border-border bg-background px-3 py-3 text-center font-mono text-lg tracking-[0.5em] outline-none focus:border-primary"
                  />
                  <button
                    type="submit"
                    disabled={busy || masterPin.length !== MASTER_PIN.length}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-sm font-bold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
                  >
                    {busy ? <Loader2 className="size-4 animate-spin" /> : <Lock className="size-4" />}
                    Unlock Dungeon Master
                  </button>
                </form>
              )}

              {step !== "email" && (
                <button
                  type="button"
                  onClick={() => {
                    setStep("email");
                    setEmail("");
                    setQuestion("");
                    setAnswer("");
                    setMasterPin("");
                    setError(null);
                  }}
                  className="mt-3 text-[11px] text-muted-foreground underline hover:text-foreground"
                >
                  Start over
                </button>
              )}
            </div>
          )}
        </div>

        {/* ── Temporary Master — below the daily code and backdoor ─────── */}
        <div className="mt-4 rounded-2xl border border-border bg-card/40 p-5">
          <h2 className="flex items-center gap-2 text-base font-black tracking-tight">
            <Fingerprint className="size-4 text-[var(--neon-2)]" /> Temporary Master
          </h2>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            No email needed. One fixed password opens a new throwaway Master
            account with full Master Controls. When this tab or browser closes,
            that account is deleted.
          </p>
          <form
            className="mt-3 space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void submitTempMaster();
            }}
          >
            <label
              htmlFor="dm-temp-password"
              className="block font-mono text-[10px] uppercase tracking-widest text-muted-foreground"
            >
              Temporary Master password
            </label>
            <input
              id="dm-temp-password"
              type="password"
              value={tempPassword}
              onChange={(event) => {
                setTempPassword(event.target.value);
                if (error) setError(null);
              }}
              placeholder="Temporary Master password"
              autoComplete="off"
              spellCheck={false}
              className="w-full rounded-xl border border-border bg-background px-3 py-3 font-mono text-sm outline-none focus:border-primary"
            />
            <button
              type="submit"
              disabled={busy || tempPassword.trim().length === 0}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-primary/50 bg-primary/10 px-4 py-3 text-sm font-bold text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
            >
              {busy ? <Loader2 className="size-4 animate-spin" /> : <ShieldCheck className="size-4" />}
              Enter as Temporary Master
            </button>
          </form>
        </div>

        <p className="mt-5 text-center font-mono text-[10px] leading-4 text-muted-foreground">
          The Secret Daily PIN is generated by the Dungeon Master in Master
          Controls ·{" "}
          <a href="/" className="underline hover:text-foreground">
            back to The Archive
          </a>
        </p>
      </div>
    </div>
  );
}
