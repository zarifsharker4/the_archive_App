import { useBodyScrollLock } from "@/hooks/use-body-scroll-lock";
import { ShieldAlert } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  acknowledgePanicBanner,
  engagePanicLock,
  formatRemaining,
  PANIC_BANNER_TEXT,
  PANIC_CONFIRM_TEXT,
  PANIC_COOLDOWN_TEXT,
  panicBannerAcknowledged,
  panicPinMatches,
  panicRemaining,
  readPanicState,
  releasePanicLock,
  type PanicState,
} from "@/lib/panic";

/**
 * Panic Lock (Specification Section 4).
 *
 * `PanicLockButton` is the stealth header trigger. `PanicLockGate` is mounted
 * once, high in the tree: while locked it replaces the entire app with an
 * opaque screen, so no note, drop or DM is visible to anyone looking over a
 * shoulder — and nothing on the page is focusable or clickable.
 */

export function PanicLockButton({ className }: { className?: string }) {
  const [confirming, setConfirming] = useState(false);

  // Freeze background scrolling while the confirm dialog is up.
  useBodyScrollLock(confirming);

  useEffect(() => {
    if (!confirming) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setConfirming(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirming]);

  return (
    <>
      <button
        type="button"
        aria-label="Talisman Rune Protection"
        title="Talisman Rune Protection"
        onClick={() => setConfirming(true)}
        className={
          className ??
          "rounded-lg p-2 text-muted-foreground/60 transition-colors hover:bg-muted hover:text-foreground"
        }
      >
        <ShieldAlert className="size-5" />
      </button>

      {confirming && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="panic-confirm-title"
        >
          <div className="glass w-full max-w-sm rounded-2xl p-5">
            <h2
              id="panic-confirm-title"className="flex items-center gap-2 text-base font-bold">
              <ShieldAlert className="size-5 text-destructive" />
              Talisman Rune Protection
            </h2>
            <p className="mt-2 text-sm">{PANIC_CONFIRM_TEXT}</p>
            <p className="mt-2 text-xs text-muted-foreground">
              The interface is hidden for 90 seconds. Everything stays intact —
              enter PIN 0000 to restore this exact view.
            </p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setConfirming(false)}
                className="flex-1 rounded-lg border border-border px-3 py-2 text-sm font-semibold transition-colors hover:bg-muted"
              >
                Cancel
              </button>
              <button
                type="button"
                autoFocus
                onClick={() => {
                  engagePanicLock(window.location.pathname, window.scrollY);
                  setConfirming(false);
                }}
                className="flex-1 rounded-lg bg-destructive px-3 py-2 text-sm font-bold text-white transition-opacity hover:opacity-90"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** Mount once, above the router outlet. Renders nothing while unlocked. */
export function PanicLockGate() {
  const [state, setState] = useState<PanicState | null>(() => readPanicState());
  const [now, setNow] = useState(() => Date.now());
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [showBanner, setShowBanner] = useState(
    () => !panicBannerAcknowledged(),
  );
  const [flicker, setFlicker] = useState(false);

  // Wrong PIN: a grandfather-clock flicker passes over the screen, then the
  // next attempt starts a clean countdown.
  useEffect(() => {
    if (!error) return;
    setFlicker(true);
    const id = window.setTimeout(() => setFlicker(false), 4500);
    return () => window.clearTimeout(id);
  }, [error]);

  // Tick once a second for the countdown.
  useEffect(() => {
    if (!state) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [state]);

  // Any tab can be the one that entered the lock.
  useEffect(() => {
    const sync = () => setState(readPanicState());
    window.addEventListener("storage", sync);
    window.addEventListener("focus", sync);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener("focus", sync);
    };
  }, []);

  // Wrong PIN: a grandfather-clock flicker passes over the screen, then the
  // next attempt starts a clean countdown.
  useEffect(() => {
    if (!error) return;
    setFlicker(true);
    const id = window.setTimeout(() => setFlicker(false), 4500);
    return () => window.clearTimeout(id);
  }, [error]);

  // While locked: hard-lock scrolling (both <html> and <body>) so nothing
  // behind the overlay can be dragged on a touch device.
  useBodyScrollLock(!!state);

  const remaining = state ? panicRemaining(state, now) : 0;
  const cooldownDone = !!state && remaining <= 0;
  // Exact banner, fired once, at the 90-second mark.
  const showCooldownBanner = cooldownDone;

  const unlock = useCallback(() => {
    if (!state) return;
    if (!panicPinMatches(pin)) {
      setError("Night Monsters detected!");
      setPin("");
      return;
    }
    const restore = releasePanicLock();
    setState(null);
    setPin("");
    setError("");
    if (restore) {
      window.history.replaceState(null, "", restore.route);
      requestAnimationFrame(() => window.scrollTo(0, restore.scrollY));
    }
  }, [pin, state]);

  if (!state) {
    return showBanner ? <PanicRuleBanner onAck={() => setShowBanner(false)} /> : null;
  }

  return (
    <div
      className="fixed inset-0 z-[200] flex flex-col items-center justify-center bg-black px-5 text-center"
      role="dialog"
      aria-modal="true"
      aria-label="Panic Lock active"
    >
      {flicker && (
        <div className="neon-grandfather-flicker-overlay" />
      )}
      <div className="w-full max-w-sm space-y-5">
        <ShieldAlert className="mx-auto size-10 text-neutral-700" />

        {!cooldownDone ? (
          <>
            <p className="text-sm text-neutral-600">Talisman Active</p>
            <p className="font-mono text-5xl font-bold tabular-nums text-neutral-800">
              {formatRemaining(remaining)}
            </p>
            <p className="text-xs text-neutral-600">
              Everything is hidden. Nothing is logged out or deleted.
            </p>
          </>
        ) : (
          <>
            <p className="rounded-xl border border-neutral-800 bg-neutral-950 px-3 py-2 text-sm text-neutral-300">
              {PANIC_COOLDOWN_TEXT}
            </p>
            <div className="flex justify-center gap-2">
              {[0, 1, 2, 3].map((i) => (
                <input
                  key={i}
                  aria-label={`Recovery PIN digit ${i + 1}`}
                  inputMode="numeric"
                  maxLength={1}
                  value={pin[i] ?? ""}
                  onChange={(e) => {
                    const digit = e.target.value.replace(/\D/g, "");
                    const next = pin.padEnd(4, " ").split("");
                    next[i] = digit;
                    setPin(next.join("").slice(0, 4));
                    setError("");
                  }}
                  className="size-12 rounded-lg border border-neutral-800 bg-neutral-950 text-center font-mono text-xl text-neutral-100 outline-none focus:border-neutral-500"
                />
              ))}
            </div>
            {error && <p className="text-xs text-red-500">{error}</p>}
            <button
              type="button"
              onClick={unlock}
              disabled={pin.length !== 4}
              className="w-full rounded-lg border border-neutral-800 px-3 py-2 text-sm font-semibold text-neutral-200 transition-colors hover:bg-neutral-900 disabled:opacity-40"
            >
              Restore
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** First-visit rule banner. Acknowledged once, then never shown again. */
function PanicRuleBanner({ onAck }: { onAck: () => void }) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-[150] border-t-2 border-destructive bg-background/97 p-4 backdrop-blur-xl">
      <div className="mx-auto flex max-w-2xl flex-col gap-3 sm:flex-row sm:items-center">
        <ShieldAlert className="size-5 shrink-0 text-destructive" />
        <p className="flex-1 text-sm font-semibold">{PANIC_BANNER_TEXT}</p>
        <button
          type="button"
          onClick={() => {
            acknowledgePanicBanner();
            onAck();
          }}
          className="shrink-0 rounded-lg bg-destructive px-3 py-2 text-sm font-bold text-white"
        >
          I screenshotted it
        </button>
      </div>
    </div>
  );
}

export { PANIC_COOLDOWN_TEXT };