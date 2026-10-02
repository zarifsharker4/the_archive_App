import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { CheckCircle2, KeyRound, Loader2, XCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { toast } from "sonner";

/** `/unlock?token=…` — redeems one single-use Pro referral token. */
export function UnlockPage() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const redeem = useMutation(api.referrals.redeemReferral);
  const me = useQuery(api.referrals.me);
  const navigate = useNavigate();
  const [status, setStatus] = useState<"idle" | "working" | "done" | "error">(
    "idle",
  );
  const [message, setMessage] = useState<string | null>(null);
  const fired = useRef(false);

  useEffect(() => {
    if (fired.current || !token || !me) return;
    fired.current = true;
    setStatus("working");
    redeem({ token })
      .then(() => {
        setStatus("done");
        localStorage.setItem("archive.mode", "pro");
        toast.success("Pro unlocked");
      })
      .catch((err: unknown) => {
        setStatus("error");
        setMessage(err instanceof Error ? err.message : "Redemption failed");
      });
  }, [token, me, redeem]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-background bg-grid p-6">
      <div className="glass scanlines w-full max-w-md rounded-2xl p-6 text-center">
        <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-full border border-border bg-card">
          <KeyRound className="size-5 text-primary" />
        </div>
        <h1 className="text-lg font-bold tracking-tight">Pro referral unlock</h1>

        {!token && (
          <p className="mt-2 text-sm text-muted-foreground">
            This link is missing its token.
          </p>
        )}

        {token && status === "working" && (
          <p className="mt-4 flex items-center justify-center gap-2 font-mono text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin text-primary" />
            Validating token…
          </p>
        )}

        {token && status === "done" && (
          <>
            <p className="mt-4 flex items-center justify-center gap-2 font-mono text-xs text-primary">
              <CheckCircle2 className="size-4" />
              Token burned. Pro is active on this account.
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
          the archive · single use
        </p>
      </div>
    </main>
  );
}