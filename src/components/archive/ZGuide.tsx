import { useMutation, useQuery } from "convex/react";
import { X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router";
import { api } from "@/convex/_generated/api";
import { useAuth } from "@/hooks/use-auth";
import { useIsOnline } from "@/hooks/use-offline-queue";
import { cn } from "@/lib/utils";
import {
  Z_GUIDE_RESET_EVENT,
  Z_GUIDE_SHOW_EVENT,
  guideIdForPath,
  requestZGuide,
  readLocalEnabled,
  readLocalPending,
  readLocalSeen,
  writeLocalPending,
  writeLocalEnabled,
  writeLocalSeen,
  zGuideMessage,
} from "@/lib/z-guide";

/**
 * Z — the first-visit guide.
 *
 * It has no input, no model and no network reasoning: the message is copied
 * verbatim from `src/lib/z-guide.ts`. This file only decides WHEN to show it
 * (first visit per account, never over a load or a switch-off) and stores the
 * seen ids in Convex, with localStorage as the offline fallback.
 */

/** Per-account state: the switch, the seen ids and the writers both UIs use. */
export function useZGuideState() {
  const { user } = useAuth();
  const userId = user?._id;
  const online = useIsOnline();
  const server = useQuery(api.zGuide.state);
  const markSeenServer = useMutation(api.zGuide.markSeen);
  const setEnabledServer = useMutation(api.zGuide.setEnabled);
  const resetSeenServer = useMutation(api.zGuide.resetSeen);

  // Local copy first, so an offline device still hides what it has dismissed.
  const [localSeen, setLocalSeen] = useState<string[]>([]);
  const [localEnabled, setLocalEnabled] = useState<boolean | undefined>(undefined);
  const [resetTick, setResetTick] = useState(0);

  useEffect(() => {
    if (!userId) return;
    // Read the offline copy after paint; localStorage is an external store.
    const timer = window.setTimeout(() => {
      setLocalSeen(readLocalSeen(userId));
      setLocalEnabled(readLocalEnabled(userId));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [userId]);

  // The account copy wins once it arrives; the local copy fills the gap while
  // Convex loads or when there is no connection.
  const enabled = server?.enabled ?? localEnabled ?? true;
  const seen = useMemo(
    () => [...new Set([...(server?.seen ?? []), ...localSeen])],
    [server?.seen, localSeen],
  );

  // Merge when back online: only dismissals made while offline are queued,
  // so they are pushed once and then cleared. The local seen mirror is never
  // pushed — otherwise a server reset could be undone by a stale copy.
  const mergedRef = useRef("");
  useEffect(() => {
    if (!userId || !online || !server) return;
    const pending = readLocalPending(userId);
    if (pending.length === 0) {
      mergedRef.current = "";
      return;
    }
    const stamp = `${userId}:${pending.join(",")}`;
    if (mergedRef.current === stamp) return;
    mergedRef.current = stamp;

    for (const id of pending.slice(0, 50)) {
      void markSeenServer({ guideId: id }).catch(() => undefined);
    }
    writeLocalPending(userId, []);
  }, [userId, online, server, resetTick, markSeenServer]);

  const markSeen = useCallback(
    (id: string) => {
      if (userId) {
        setLocalSeen((current) => {
          if (current.includes(id)) return current;
          const next = [...current, id];
          writeLocalSeen(userId, next);
          return next;
        });
        if (!online) {
          const queued = readLocalPending(userId);
          if (!queued.includes(id)) writeLocalPending(userId, [...queued, id]);
          return;
        }
      }
      void markSeenServer({ guideId: id }).catch(() => {
        // The write failed (offline or a dropped request): queue it for the
        // next merge so the tip does not return.
        if (!userId) return;
        const queued = readLocalPending(userId);
        if (!queued.includes(id)) writeLocalPending(userId, [...queued, id]);
      });
    },
    [userId, online, markSeenServer],
  );

  const setEnabled = useCallback(
    (next: boolean) => {
      setLocalEnabled(next);
      if (userId) writeLocalEnabled(userId, next);
      void setEnabledServer({ enabled: next }).catch(() => undefined);
    },
    [userId, setEnabledServer],
  );

  const resetSeen = useCallback(() => {
    setLocalSeen([]);
    if (userId) {
      writeLocalSeen(userId, []);
      writeLocalPending(userId, []);
    }
    setResetTick((tick) => tick + 1);
    // The card keeps a short per-session dismiss list; clear it so the tips
    // come back on this screen without a reload.
    try {
      window.dispatchEvent(new Event(Z_GUIDE_RESET_EVENT));
    } catch {
      /* no window */
    }
    void resetSeenServer({}).catch(() => undefined);
  }, [userId, resetSeenServer]);

  return { enabled, seen, loaded: server !== undefined, markSeen, setEnabled, resetSeen };
}

/** The Z mark: a black tile with a dark red border and the letter Z. */
export function ZMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-9 shrink-0 place-items-center rounded-xl border border-red-900/80 bg-black",
        className,
      )}
    >
      <span className="font-black leading-none text-red-400">Z</span>
    </span>
  );
}

/**
 * The docked card. It sits above the phone bottom bar and never covers it, and
 * only the card itself takes taps — the wrapper is click-through.
 */
export function ZGuideCard() {
  const z = useZGuideState();
  const location = useLocation();
  const routeId = guideIdForPath(location.pathname, location.hash);

  // Let the page settle for a moment after sign-in before the first tip.
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(true), 1000);
    return () => window.clearTimeout(timer);
  }, []);

  // A new screen replaces the old message; forced ones are dropped on move.
  const [forced, setForced] = useState<string | null>(null);
  const [hidden, setHidden] = useState<string[]>([]);
  // A route change drops any tip opened by hand (adjust during render, which
  // is the supported pattern for state that follows a prop change).
  const [lastKey, setLastKey] = useState(location.key);
  if (lastKey !== location.key) {
    setLastKey(location.key);
    setForced(null);
  }

  useEffect(() => {
    const onReset = () => {
      setHidden([]);
      setForced(null);
    };
    window.addEventListener(Z_GUIDE_RESET_EVENT, onReset);
    return () => window.removeEventListener(Z_GUIDE_RESET_EVENT, onReset);
  }, []);

  useEffect(() => {
    const onShow = (event: Event) => {
      const detail = (event as CustomEvent<string | null>).detail;
      const id = detail ?? routeId;
      if (!id || !zGuideMessage(id)) return;
      setHidden((current) => current.filter((entry) => entry !== id));
      setForced(id);
    };
    window.addEventListener(Z_GUIDE_SHOW_EVENT, onShow);
    return () => window.removeEventListener(Z_GUIDE_SHOW_EVENT, onShow);
  }, [routeId]);

  const id = forced ?? routeId;
  const message = id ? zGuideMessage(id) : undefined;
  const visible =
    settled &&
    z.loaded &&
    z.enabled &&
    !!id &&
    !!message &&
    !hidden.includes(id) &&
    // A tip opened from Settings shows even after it was dismissed.
    (forced === id || !z.seen.includes(id));

  const close = useCallback(() => {
    if (!id) return;
    setHidden((current) => (current.includes(id) ? current : [...current, id]));
    setForced(null);
    z.markSeen(id);
  }, [id, z]);

  useEffect(() => {
    if (!visible) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible, close]);

  if (!visible || !message || !id) return null;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-40 flex justify-center px-3 lg:bottom-6 lg:justify-end lg:px-6">
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-auto w-full max-w-md rounded-2xl border border-red-900/70 bg-[#120707]/95 p-3 shadow-2xl backdrop-blur"
      >
        <div className="flex items-start gap-2.5">
          <ZMark />
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold uppercase tracking-widest text-red-400">
              Z
            </p>
            <p className="mt-0.5 text-[13px] leading-snug text-foreground">{message}</p>
          </div>
          <button
            type="button"
            onClick={close}
            aria-label="Close Z guide"
            className="-mt-1 -mr-1 rounded-lg p-1.5 text-muted-foreground transition-colors hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </div>
        <div className="mt-2.5 flex justify-end">
          <button
            type="button"
            onClick={close}
            className="rounded-lg border border-red-800/80 bg-red-950/60 px-3 py-1.5 text-xs font-semibold text-red-200 transition-colors hover:bg-red-900/60"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}

/** The Settings row: the switch, plus the two small actions. */
export function ZGuideSettings() {
  const z = useZGuideState();

  return (
    <section className="glass rounded-2xl p-4" aria-label="Z guide">
      <div className="flex items-start gap-3">
        <ZMark className="size-10" />
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">Z guide</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Shows a first-time tip on each screen.
          </p>
        </div>
        <SwitchRow checked={z.enabled} onChange={z.setEnabled} />
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        {!z.enabled && (
          <button
            type="button"
            onClick={z.resetSeen}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground transition-colors hover:border-red-900/80 hover:text-red-300"
          >
            Reset seen tips
          </button>
        )}
        <button
          type="button"
          onClick={() => requestZGuide()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-red-900/70 bg-red-950/40 px-2.5 py-1.5 font-mono text-[11px] font-semibold text-red-300 transition-colors hover:bg-red-900/40"
        >
          Show this screen&apos;s tip
        </button>
      </div>

      {!z.enabled && (
        <p className="mt-2 font-mono text-[10px] text-muted-foreground">
          Z is off for this account. Reset clears the seen list, then switch Z
          back on to see tips again.
        </p>
      )}
    </section>
  );
}

/** A plain labelled switch, kept local so the row stays one small block. */
function SwitchRow({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label="Z guide"
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors",
        checked
          ? "border-red-800/80 bg-red-900/70"
          : "border-border bg-muted/60",
      )}
    >
      <span
        className={cn(
          "inline-block size-4 rounded-full bg-foreground shadow transition-transform",
          checked ? "translate-x-[1.375rem]" : "translate-x-1",
        )}
      />
    </button>
  );
}
