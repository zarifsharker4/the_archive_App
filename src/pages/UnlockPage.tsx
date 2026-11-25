import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import {
  CheckCircle2,
  KeyRound,
  Loader2,
  Shield,
  XCircle,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { toast } from "sonner";

/**
 * Remember the pro mode flag for the settings switcher. Private-mode WebViews
 * throw on localStorage access, and that must never surface as a failed
 * redemption — the redemption itself already succeeded by this point.
 */
function rememberProMode(expiresAt: number | null): void {
  try {
    localStorage.setItem("archive.mode", "pro");
    localStorage.setItem(
      "archive.pro.expiry",
      expiresAt === null ? "lifetime" : String(expiresAt),
    );
  } catch {
    /* private mode */
  }
}

/**
 * `/unlock?token=…` — redeems a permanent One-Time Link OR a day-scoped
 * One-Time / Daily PIN. A link grants lifetime Pro; a PIN grants Pro only for
 * the current UTC day and then the account reverts to Standard automatically.
 * Also renders a 4-digit PIN entry interface when no token is provided so a
 * guest or member can redeem today's PIN without a full page reload.
 */
export function UnlockPage() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const redeem = useMutation(api.referrals.redeemPremium);
  const me = useQuery(api.referrals.me);
  const navigate = useNavigate();
  const [status, setStatus] = useState<"idle" | "working" | "done" | "error">(
    "idle",
  );
  const [message, setMessage] = useState<string | null>(null);
  const [method, setMethod] = useState<"referral_link" | "daily_pin" | null>(null);
  const setMethodTyped = (m: "referral_link" | "daily_pin" | null) => setMethod(m);
  const fired = useRef(false);

  // Interactive 4-digit PIN entry (client-side input, instant redemption).
  const [pin, setPin] = useState("");
  const [pendingPin, setPendingPin] = useState<string | null>(null);
  const pinInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (fired.current || !token || !me) return;
    fired.current = true;
    let cancelled = false;
    setStatus("working");
    redeem({ code: token })
      .then((result) => {
        if (cancelled) return;
        if (!result.ok) {
          setStatus("error");
          setMessage(result.error);
          return;
        }
        setStatus("done");
        setMethodTyped(result.method);
        rememberProMode(result.expiresAt ?? null);
        toast.success(
          result.method === "daily_pin"
            ? "Temporary Pro active until the end of today (UTC)"
            : "Lifetime Premium unlocked via One-Time Link",
        );
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setStatus("error");
        setMessage(err instanceof Error ? err.message : "Redemption failed");
      });
    return () => {
      cancelled = true;
    };
  }, [token, me, redeem]);

  const handlePinKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && pin.length === 4 && me) {
      e.preventDefault();
      setPendingPin(pin);
    }
  };

  useEffect(() => {
    if (!pendingPin || !me) return;
    let cancelled = false;
    const updateStatus = () => setStatus("working");
    const clearMessage = () => setMessage(null);
    updateStatus();
    clearMessage();
    redeem({ code: pendingPin })
      .then((result) => {
        if (cancelled) return;
        if (!result.ok) {
          setStatus("error");
          setMessage(result.error);
          return;
        }
        setStatus("done");
        setMethodTyped(result.method);
        rememberProMode(result.expiresAt ?? null);
        toast.success(
          result.method === "daily_pin"
            ? "Temporary Pro active until the end of today (UTC)"
            : "Lifetime Premium unlocked via One-Time Link",
        );
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setStatus("error");
        setMessage(err instanceof Error ? err.message : "Redemption failed");
      });
    return () => {
      cancelled = true;
    };
  }, [pendingPin, me, redeem]);

  const isDailyPin = token && /^\d{4}$/.test(token);

  return (
    <main className="flex min-h-dvh items-center justify-center bg-background bg-grid p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <div className="glass scanlines w-full max-w-md rounded-2xl p-6 text-center">
        {/* 4-digit PIN input field — visible on both login/guest view and profile settings */}
        {!token && (
          <div className="mb-4">
            <p className="text-sm font-semibold">
              Enter today's One-Time / Daily PIN
            </p>
            <input
              ref={pinInputRef}
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
              onKeyDown={handlePinKeyDown}
              placeholder="4-digit PIN"
              maxLength={4}
              inputMode="numeric"
              className="mt-2 rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm text-center outline-none focus:border-primary"
            />
            <p className="mt-1 text-xs text-muted-foreground">
              A valid PIN unlocks Pro for today only — it reverts to Standard
              automatically when the day ends. Guests can use it too.
            </p>
          </div>
        )}

        <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-full border border-border bg-card">
          {isDailyPin ? (
            <Shield className="size-5 text-[var(--neon-2)]" />
          ) : (
            <KeyRound className="size-5 text-primary" />
          )}
        </div>

        <h1 className="text-lg font-bold tracking-tight">
          {isDailyPin ? "One-Time / Daily PIN" : "Premium Unlock"}
        </h1>

        {!token && (
          <p className="mt-2 text-sm text-muted-foreground">
            Enter today's 4-digit PIN, or open a One-Time Link to claim
            lifetime Pro.
          </p>
        )}

        {token && status === "working" && (
          <p className="mt-4 flex items-center justify-center gap-2 font-mono text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin text-primary" />
            {isDailyPin ? "Verifying daily PIN…" : "Validating referral link…"}
          </p>
        )}

        {token && status === "done" && (
          <>
            <p className="mt-4 flex items-center justify-center gap-2 font-mono text-xs text-primary">
              <CheckCircle2 className="size-4" />
              {method === "daily_pin"
                ? "PIN accepted. Pro is active for today and reverts to Standard at midnight UTC."
                : "One-Time Link burned. Lifetime Premium activated."}
            </p>
            <button
              type="button"
              onClick={() => navigate("/dashboard/settings")}
              className="mt-5 w-full rounded-lg border border-primary/60 bg-primary/15 px-3 py-2.5 font-mono text-xs text-primary transition-colors hover:bg-primary/25"
            >
              Back to Settings →
            </button>
          </>
        )}

        {status === "error" && (
          <>
            <p className="mt-4 flex items-center justify-center gap-2 font-mono text-xs text-destructive">
              <XCircle className="size-4" />
              {message}
            </p>
            <Link
              to="/dashboard/settings"
              className="mt-5 inline-block w-full rounded-lg border border-border px-3 py-2.5 font-mono text-xs text-muted-foreground transition-colors hover:text-foreground"
            >
              Back to settings
            </Link>
          </>
        )}

        <p className="mt-6 font-mono text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
          the archive · one-time link &amp; daily pin
        </p>
      </div>
    </main>
  );
}