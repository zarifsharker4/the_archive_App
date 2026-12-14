import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/convex/_generated/api";
import { useAuth } from "@/hooks/use-auth";
import { useBodyScrollLock } from "@/hooks/use-body-scroll-lock";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { GUEST_TAG_PREFIX, isGuestUser } from "@/lib/guest-session";
import { isValidTag, normalizeTagInput, sanitizeTagInput } from "@/lib/tags";
import { useMutation, useQuery } from "convex/react";
import { AtSign, Loader2, LogOut, RotateCw, Zap } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

/**
 * The entrance lock.
 *
 * This is a *hard* gate, not a courtesy overlay. `AppShell` mounts it instead
 * of the dashboard whenever the session has no committed @tag, so there is no
 * grid item, sidebar, modal or query result behind it to leak — the previous
 * version rendered the whole shell underneath and appended the gate below it in
 * document flow, which is why the dashboard was visible (and scrollable) before
 * the tag had been registered.
 *
 * Two shapes:
 *
 *   - **Guest** — the handle is allocated by the server (`@guest_1`,
 *     `@guest_2`, …). There is deliberately no input: the visitor cannot type,
 *     customize or rename it. The gate simply waits for the allocation and, if
 *     it fails, offers a retry.
 *   - **Everyone else** — claim a permanent handle. Availability comes from an
 *     index-only query debounced at 300 ms, so typing never re-queries the
 *     database per keystroke.
 */
export function OnboardingTag({ onSkip }: { onSkip?: () => void } = {}) {
  const { user, signOut } = useAuth();
  const updateProfile = useMutation(api.profile.updateProfile);
  const claimGuestTag = useMutation(api.profile.claimGuestTag);

  // The gate owns the whole viewport, so the page behind it cannot scroll.
  useBodyScrollLock(true);

  const guest = isGuestUser(user);

  const [raw, setRaw] = useState("");
  const tag = raw ? normalizeTagInput(sanitizeTagInput(raw)) : "";
  const valid = isValidTag(tag);

  // One availability query per pause in typing, never per keystroke. Skipped
  // entirely when the input is not a valid candidate.
  const debouncedTag = useDebouncedValue(tag, 300);
  const availability = useQuery(
    api.profile.tagAvailable,
    valid && debouncedTag === tag ? { tag } : "skip",
  );

  const [busy, setBusy] = useState(false);
  const [guestError, setGuestError] = useState<string | null>(null);
  const [allocating, setAllocating] = useState(false);
  const triedRef = useRef(false);

  const taken =
    availability?.valid === true && availability.available === false;

  /** Ask the server for the next sequential guest handle. */
  const allocateGuestTag = useCallback(async () => {
    setAllocating(true);
    setGuestError(null);
    try {
      await claimGuestTag({});
      // The reactive `currentUser` query flips `user.tag` and `AppShell`
      // swaps this gate for the dashboard — nothing else to do here.
    } catch (err) {
      setGuestError(
        err instanceof Error ? err.message : "Could not start a guest session.",
      );
    } finally {
      setAllocating(false);
    }
  }, [claimGuestTag]);

  useEffect(() => {
    if (!guest || user?.tag || triedRef.current) return;
    triedRef.current = true;
    void allocateGuestTag();
  }, [guest, user?.tag, allocateGuestTag]);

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

  // Nothing to gate: the session already has its committed @tag. While the
  // profile is still loading there is nothing to show either.
  if (!user || user.tag) return null;

  return (
    <main className="fixed inset-0 z-[200] flex items-center justify-center overflow-y-auto overscroll-none bg-background p-6">
      <div className="bg-grid pointer-events-none absolute inset-0 opacity-60" />
      <div className="pointer-events-none absolute -top-40 left-1/2 h-96 w-[42rem] -translate-x-1/2 rounded-full bg-primary/15 blur-[120px]" />

      <div className="glass scanlines relative w-full max-w-md rounded-2xl p-8">
        <div className="mb-6 flex items-center gap-3">
          <div className="glow-cyan flex size-11 items-center justify-center rounded-xl bg-primary/10">
            {guest ? (
              <Loader2 className="size-5 animate-spin text-primary" />
            ) : (
              <Zap className="size-5 text-primary" />
            )}
          </div>
          <div>
            <p className="font-mono text-xs tracking-[0.3em] text-muted-foreground uppercase">
              Initialize identity
            </p>
            <h1 className="text-lg font-bold">
              {guest ? "Preparing your guest session" : "Claim your @tag"}
            </h1>
          </div>
        </div>

        {guest ? (
          <>
            <p className="mb-6 text-sm leading-6 text-muted-foreground">
              Guest handles are assigned automatically by the server
              <span className="font-mono text-primary"> {GUEST_TAG_PREFIX}N</span>{" "}
              and can never be edited. Nothing is stored once you close this
              tab.
            </p>
            {guestError && (
              <p className="mb-4 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {guestError}
              </p>
            )}
            <Button
              className="w-full gap-2 font-semibold"
              disabled={allocating}
              onClick={() => void allocateGuestTag()}
            >
              {allocating ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <RotateCw className="size-4" />
              )}
              {allocating ? "Allocating…" : "Retry guest allocation"}
            </Button>
          </>
        ) : (
          <>
            <p className="mb-6 text-sm leading-6 text-muted-foreground">
              A tag is optional. It is your handle across the global grid,
              Cerebro and every drop you publish: it starts with{" "}
              <span className="font-mono text-primary">@</span> and uses letters,
              digits and underscores only. Claim one now, or skip and claim one
              later.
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
              <span
                className={raw && !valid ? "text-destructive" : "text-muted-foreground"}
              >
                {raw && !valid
                  ? "Letters, digits and underscores only — no spaces"
                  : `Preview: ${tag || "@your_tag"}`}
              </span>
              {valid && availability !== undefined && (
                <span className={taken ? "text-destructive" : "text-primary"}>
                  {taken ? "taken" : "available"}
                </span>
              )}
            </div>

            <Button
              className="mt-6 w-full font-semibold"
              disabled={!valid || taken || busy || availability === undefined}
              onClick={claim}
            >
              {busy ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Entering the grid…
                </>
              ) : (
                "Claim tag & enter"
              )}
            </Button>

            {/* Tags are optional: entry is never blocked on one. The account
                keeps its coins, tier and data either way, and the tag picker
                stays available at /auth?step=newTag. */}
            {onSkip && (
              <button
                type="button"
                onClick={onSkip}
                className="mt-3 w-full text-center text-xs text-muted-foreground underline transition-colors hover:text-primary"
              >
                Skip for now — enter without a tag
              </button>
            )}
          </>
        )}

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
