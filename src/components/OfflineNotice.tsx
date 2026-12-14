import { useEffect, useState } from "react";

/**
 * One plain line and a retry button when the device has no connection.
 *
 * The packaged app holds the whole interface, so an offline start still paints;
 * what fails is every request for fresh data. A silent empty screen in that
 * state reads as a broken app, so this says what happened and offers the one
 * action that can help.
 */
export function OfflineNotice() {
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    // The event is trusted over the flag: some WebViews keep `onLine` true for
    // a while after the radio goes away, and the event is what actually fired.
    setOffline(navigator.onLine === false);
    const goOffline = () => setOffline(true);
    const goOnline = () => setOffline(false);
    window.addEventListener("offline", goOffline);
    window.addEventListener("online", goOnline);
    return () => {
      window.removeEventListener("offline", goOffline);
      window.removeEventListener("online", goOnline);
    };
  }, []);

  if (!offline) return null;

  return (
    <div
      role="status"
      className="fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-50 mx-auto flex w-[min(28rem,calc(100%-1.5rem))] items-center justify-between gap-3 rounded-lg border border-border bg-background/95 px-3 py-2 text-xs shadow-lg backdrop-blur"
    >
      <span className="text-muted-foreground">No connection.</span>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="rounded-md border border-border px-3 py-1 font-semibold text-foreground transition-colors hover:bg-accent"
      >
        Retry
      </button>
    </div>
  );
}
