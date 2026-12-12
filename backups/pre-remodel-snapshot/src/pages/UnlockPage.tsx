import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import {
  CheckCircle2,
  KeyRound,
  Link2,
  Loader2,
  Shield,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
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

const MIN_LINK_INPUT = 8;

/**
 * `/unlock` — the public redemption surface.
 *
 * It keeps the two grants deliberately apart instead of asking for one
 * ambiguous "code":
 *
 *   1. **Permanent One-Time Link** — opened directly as
 *      `/unlock?token=…`, or pasted into its own field. Lifetime Pro, consumed
 *      on first use, full accounts only.
 *   2. **Day-scoped One-Time / Daily PIN** — four digits in its own field.
 *      Works for guest sessions and full accounts, and ends at midnight UTC.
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
  const [busyKind, setBusyKind] = useState<"pin" | "link" | "token" | null>(
    null,
  );
  const [message, setMessage] = useState<string | null>(null);
  const [method, setMethod] = useState<"referral_link" | "daily_pin" | null>(
    null,
  );
  const [pin, setPin] = useState("");
  const [link, setLink] = useState("");
  const fired = useRef(false);

  /**
   * One place that turns a redemption result into page state. Returns true when
   * the grant landed, so callers can clear their own input.
   */
  const settle = useCallback((result: {
    ok: boolean;
    method?: string;
    error?: string;
    expiresAt?: number;
  }) => {
    if (!result.ok) {
      setStatus("error");
      setMessage(result.error ?? "Redemption failed");
      return false;
    }
    setStatus("done");
    setMethod(result.method === "referral_link" ? "referral_link" : "daily_pin");
    rememberProMode(typeof result.expiresAt === "number" ? result.expiresAt : null);
    toast.success(
      result.method === "daily_pin"
        ? "Day-scoped Pro active until midnight UTC"
        : "Lifetime Premium unlocked via One-Time Link",
    );
    return true;
  }, []);

  // A One-Time Link opened straight from a shared URL redeems itself once.
  useEffect(() => {
    if (fired.current || !token || !me) return;
    fired.current = true;
    let cancelled = false;
    setStatus("working");
    setBusyKind("token");
    redeem({ code: token })
      .then((result) => {
        if (!cancelled) settle(result);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setStatus("error");
        setMessage(err instanceof Error ? err.message : "Redemption failed");
      })
      .finally(() => {
        if (!cancelled) setBusyKind(null);
      });
    return () => {
      cancelled = true;
    };
  }, [token, me, redeem, settle]);

  const submit = async (kind: "pin" | "link") => {
    if (busyKind) return;
    const raw = kind === "pin" ? pin : link.trim();
    if (kind === "pin" ? raw.length !== 4 : raw.length < MIN_LINK_INPUT) return;
    setBusyKind(kind);
    setMessage(null);
    setStatus("working");
    try {
      const result = await redeem({ code: raw });
      if (settle(result)) {
        if (kind === "pin") setPin("");
        else setLink("");
      }
    } catch (err) {
      setStatus("error");
      setMessage(err instanceof Error ? err.message : "Redemption failed");
    } finally {
      setBusyKind(null);
    }
  };

  const isPinLink = !!token && /^\d{4}$/.test(token);

  return (
    <main className="flex min-h-dvh items-center justify-center bg-background bg-grid p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <div className="glass scanlines w-full max-w-md rounded-2xl p-6 text-center">
        <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-full border border-border bg-card">
          {isPinLink ? (
            <Shield className="size-5 text-[var(--neon-2)]" />
          ) : (
            <KeyRound className="size-5 text-primary" />
          )}
        </div>

        <h1 className="text-lg font-bold tracking-tight">
          {isPinLink ? "One-Time / Daily PIN" : "Premium Unlock"}
        </h1>

        {/* A link that arrived as a URL redeems on its own. */}
        {token ? (
          <>
            {status === "working" && (
              <p className="mt-4 flex items-center justify-center gap-2 font-mono text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin text-primary" />
                {isPinLink ? "Verifying daily PIN…" : "Validating One-Time Link…"}
              </p>
            )}

            {status === "done" && (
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
          </>
        ) : status === "done" ? (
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
        ) : (
          <>
            <p className="mt-2 text-sm text-muted-foreground">
              Two different grants. Pick the one you were given.
            </p>

            {/* 1 — Day-scoped PIN. */}
            <section
              aria-label="Day-scoped One-Time or Daily PIN"
              className="mt-4 rounded-xl border border-[var(--neon-2)]/40 bg-[var(--neon-2)]/5 p-3 text-left"
            >
              <div className="flex flex-wrap items-center gap-2">
                <p className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[var(--neon-2)]">
                  <Shield className="size-3.5" /> ONE-TIME / DAILY PIN
                </p>
                <span className="rounded-full border border-[var(--neon-2)]/50 px-2 py-0.5 font-mono text-[9px] uppercase tracking-widest text-[var(--neon-2)]">
                  day-scoped · guest ok
                </span>
              </div>
              <p className="mt-1 text-[10px] leading-4 text-muted-foreground">
                Four digits. Works on guest sessions and full accounts. Pro ends
                at midnight UTC, then the account returns to Standard on its own.
              </p>
              <div className="mt-2 flex gap-2">
                <input
                  value={pin}
                  onChange={(e) =>
                    setPin(e.target.value.replace(/\D/g, "").slice(0, 4))
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && pin.length === 4) {
                      e.preventDefault();
                      void submit("pin");
                    }
                  }}
                  placeholder="4-digit PIN"
                  maxLength={4}
                  inputMode="numeric"
                  aria-label="4-digit One-Time or Daily PIN"
                  className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 text-center font-mono text-sm tracking-[0.3em] outline-none focus:border-[var(--neon-2)]"
                />
                <button
                  type="button"
                  disabled={busyKind !== null || pin.length !== 4}
                  onClick={() => void submit("pin")}
                  className="cursor-pointer rounded-lg border border-[var(--neon-2)]/60 bg-[var(--neon-2)]/10 px-3 py-2 font-mono text-xs text-[var(--neon-2)] transition-colors hover:bg-[var(--neon-2)]/20 disabled:opacity-40"
                >
                  {busyKind === "pin" ? "Redeeming…" : "Redeem PIN"}
                </button>
              </div>
            </section>

            {/* 2 — Permanent One-Time Link. */}
            <section
              aria-label="Permanent One-Time Link"
              className="mt-3 rounded-xl border border-border bg-muted/20 p-3 text-left"
            >
              <div className="flex flex-wrap items-center gap-2">
                <p className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-primary">
                  <Link2 className="size-3.5" /> ONE-TIME LINK · LIFETIME
                </p>
                <span className="rounded-full border border-primary/50 px-2 py-0.5 font-mono text-[9px] uppercase tracking-widest text-primary">
                  permanent · single use
                </span>
              </div>
              <p className="mt-1 text-[10px] leading-4 text-muted-foreground">
                Opens automatically from the link you were sent. You can also
                paste the whole link or just its token. Lifetime Pro, consumed
                once, full accounts only.
              </p>
              <div className="mt-2 flex gap-2">
                <input
                  value={link}
                  onChange={(e) => setLink(e.target.value.trim())}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && link.trim().length >= MIN_LINK_INPUT) {
                      e.preventDefault();
                      void submit("link");
                    }
                  }}
                  placeholder={
                    me?.isGuest
                      ? "Full account required"
                      : "Paste link or token"
                  }
                  aria-label="Permanent One-Time Link"
                  disabled={!!me?.isGuest}
                  className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs outline-none focus:border-primary disabled:cursor-not-allowed disabled:opacity-50"
                />
                <button
                  type="button"
                  disabled={
                    busyKind !== null ||
                    link.trim().length < MIN_LINK_INPUT ||
                    !!me?.isGuest
                  }
                  onClick={() => void submit("link")}
                  className="cursor-pointer rounded-lg border border-primary/50 bg-primary/10 px-3 py-2 font-mono text-xs text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
                >
                  {busyKind === "link" ? "Redeeming…" : "Redeem link"}
                </button>
              </div>
              {me?.isGuest && (
                <p className="mt-2 font-mono text-[10px] text-amber-200">
                  Guest session · use today&apos;s PIN instead. A permanent link
                  needs a full account.
                </p>
              )}
            </section>

            {status === "working" && (
              <p className="mt-3 flex items-center justify-center gap-2 font-mono text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin text-primary" />
                {busyKind === "link" ? "Validating One-Time Link…" : "Verifying PIN…"}
              </p>
            )}

            {status === "error" && message && (
              <p className="mt-3 flex items-center justify-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 font-mono text-[11px] text-destructive">
                <XCircle className="size-4 shrink-0" />
                {message}
              </p>
            )}
          </>
        )}

        <p className="mt-6 font-mono text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
          the archive · one-time link &amp; daily pin
        </p>
      </div>
    </main>
  );
}
