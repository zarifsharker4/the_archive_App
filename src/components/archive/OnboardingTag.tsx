import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/convex/_generated/api";
import { useAuth } from "@/hooks/use-auth";
import { isValidTag, normalizeTagInput, sanitizeTagInput } from "@/lib/tags";
import { useMutation, useQuery } from "convex/react";
import { AtSign, Loader2, LogOut, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

/** Full-screen gate: every user must claim a @tag before entering The Archive. */
export function OnboardingTag() {
  const { user, signOut } = useAuth();
  const updateProfile = useMutation(api.profile.updateProfile);

  const [raw, setRaw] = useState("");
  const tag = raw ? normalizeTagInput(sanitizeTagInput(raw)) : "";
  const valid = isValidTag(tag);

  const existing = useQuery(
    api.profile.getByTag,
    valid ? { tag } : "skip",
  );

  const [busy, setBusy] = useState(false);
  const taken = valid && existing !== undefined && existing !== null && existing._id !== user?._id;

  const [countdown, setCountdown] = useState(0);
  useEffect(() => {
    if (busy && valid && !taken) {
      const t = setInterval(() => setCountdown((c) => c + 1), 1000);
      return () => clearInterval(t);
    }
  }, [busy, valid, taken]);

  const claim = async () => {
    if (!valid || taken) return;
    setBusy(true);
    try {
      await updateProfile({ tag });
      toast.success(`Welcome to the grid, ${tag}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not claim tag");
      setBusy(false);
    }
  };

  return (
    <main className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-background p-6">
      <div className="bg-grid pointer-events-none absolute inset-0 opacity-60" />
      <div className="pointer-events-none absolute -top-40 left-1/2 h-96 w-[42rem] -translate-x-1/2 rounded-full bg-primary/15 blur-[120px]" />

      <div className="glass scanlines relative w-full max-w-md rounded-2xl p-8">
        <div className="mb-6 flex items-center gap-3">
          <div className="glow-cyan flex size-11 items-center justify-center rounded-xl bg-primary/10">
            <Zap className="size-5 text-primary" />
          </div>
          <div>
            <p className="font-mono text-xs tracking-[0.3em] text-muted-foreground uppercase">
              Initialize identity
            </p>
            <h1 className="text-lg font-bold">Claim your @tag</h1>
          </div>
        </div>

        <p className="mb-6 text-sm leading-6 text-muted-foreground">
          Your tag is your handle across the global grid, DMs and every drop
          you publish. It starts with{" "}
          <span className="font-mono text-primary">@</span> and uses letters
          and underscores only.
        </p>

        <div className="relative">
          <AtSign className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && claim()}
            placeholder="zarif_sarker"
            className="pl-9 font-mono"
            autoFocus
            spellCheck={false}
            autoComplete="off"
          />
        </div>
        <div className="mt-2 flex h-5 items-center justify-between text-xs">
          <span className={raw && !valid ? "text-destructive" : "text-muted-foreground"}>
            {raw && !valid
              ? "Letters and underscores only — no spaces or digits"
              : `Preview: ${tag || "@your_tag"}`}
          </span>
          {valid && existing !== undefined && (
            <span className={taken ? "text-destructive" : "text-primary"}>
              {taken ? "taken" : "available"}
            </span>
          )}
        </div>

        <Button
          className="mt-6 w-full font-semibold"
          disabled={!valid || taken || busy}
          onClick={claim}
        >
          {busy ? (
            <>
              <Loader2 className="size-4 animate-spin" />
              Entering the grid{countdown > 2 ? "…" : ""}
            </>
          ) : (
            "Claim tag & enter"
          )}
        </Button>

        <button
          type="button"
          onClick={() => void signOut()}
          className="mt-4 flex w-full items-center justify-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          <LogOut className="size-3" /> Sign out instead
        </button>
      </div>
    </main>
  );
}
