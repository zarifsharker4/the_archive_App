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
 * `/unlock?token=…` — redeems one single-use Pro referral token OR the
 * daily rotating 4-digit broadcast PIN. Both grant Lifetime Premium access.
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

  useEffect(() => {
    if (fired.current || !token || !me) return;
    fired.current = true;
    setStatus("working");
    redeem({ code: token })
      .then((result) => {
        setStatus("done");
        setMethodTyped(result.method as "referral_link" | "daily_pin");
        localStorage.setItem("archive.mode", "pro");
        toast.success(
          result.method === "daily_pin"
            ? "Premium unlocked via daily PIN"
            : "Premium unlocked via referral link",
        );
      })
      .catch((err: unknown) => {
        setStatus("error");
        setMessage(err instanceof Error ? err.message : "Redemption failed");
      });
  }, [token, me, redeem]);

  const isDailyPin = token && /^\d{4}$/.test(token);

  return (
    <main className="flex min-h-screen items-center justify-center bg-background bg-grid p-6">
      <div className="glass scanlines w-full max-w-md rounded-2xl p-6 text-center">
        <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-full border border-border bg-card">
          {isDailyPin ? (
            <Shield className="size-5 text-[var(--neon-2)]" />
          ) : (
            <KeyRound className="size-5 text-primary" />
          )}
        </div>

        <h1 className="text-lg font-bold tracking-tight">
          {isDailyPin ? "Daily PIN Unlock" : "Premium Unlock"}
        </h1>

        {!token && (
          <p className="mt-2 text-sm text-muted-foreground">
            Enter a referral link or today's 4-digit PIN.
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
                ? "Daily PIN accepted. Lifetime Premium activated."
                : "Referral link burned. Lifetime Premium activated."}
            </p>
            <button
              type="button"
              onClick={() => navigate("/dashboard/settings")}
              className="mt-5 w-full rounded-lg border border-primary/60 bg-primary/15 px-3 py-2.5 font-mono text-xs text-primary transition-colors hover:bg-primary/25"
            >
              Set your 4-digit PIN →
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
          the archive · lifetime premium
        </p>
      </div>
    </main>
  );
}