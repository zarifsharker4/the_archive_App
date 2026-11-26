import { BellRing, Check, Loader2, Mail, Radio, Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useAction } from "convex/react";
import { api } from "@/convex/_generated/api";
import { useAuth } from "@/hooks/use-auth";
import { isOwnerTag } from "@/lib/owner";
import { pushSupport, usePushEngine } from "@/lib/push";
import { FollowingDirectory } from "./FollowSystem";

/**
 * Notification engine control surface (Specification Section 6.2).
 *
 * Turns the browser into a real push target: requests Notification
 * permission, mints a VAPID-backed subscription for this device, registers it
 * against the signed-in account, and surfaces who will be notified.
 */
export function NotificationEngine() {
  const { count, enable, disable } = usePushEngine();
  const [support, setSupport] = useState(pushSupport());
  const [busy, setBusy] = useState(false);
  const [subscribed, setSubscribed] = useState(false);

  // Reflect the *browser's* actual subscription, not just the DB count.
  useEffect(() => {
    let alive = true;
    void (async () => {
      if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      if (alive) setSubscribed(!!sub);
    })();
    return () => {
      alive = false;
    };
  }, [count]);

  const on = subscribed && Notification.permission === "granted";

  return (
    <section className="glass rounded-2xl p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <BellRing className="size-4 text-primary" />
        Drop notifications
      </h2>

      {support === "unsupported" ? (
        <p className="mt-2 rounded-lg border border-dashed border-border px-3 py-4 text-xs text-muted-foreground">
          This browser doesn't support the Push API, so system notifications
          can't be delivered here. Followers still work — you'd just open the
          app to see new drops.
        </p>
      ) : on ? (
        <div className="mt-3 space-y-2">
          <p className="flex items-center gap-2 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 text-xs font-semibold text-primary">
            <Check className="size-3.5" />
            Notifications are live on this device
          </p>
          <p className="text-xs text-muted-foreground">
            When an account you follow drops a file, your phone or desktop
            shows{" "}
            <span className="font-mono">"@name dropped a new file: file.apk"</span>{" "}
            — tapping it opens the drop directly.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await disable();
                setSubscribed(false);
                toast.success("Notifications off for this device");
              } finally {
                setBusy(false);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-semibold transition-colors hover:border-destructive hover:text-destructive disabled:opacity-50"
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
            Turn off on this device
          </button>
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          <p className="text-xs text-muted-foreground">
            Enable system notifications to be told the moment a followed account
            drops a file — without opening the app.
          </p>
          {support === "denied" && (
            <p className="rounded-lg border border-destructive/50 bg-destructive/10 px-3 py-2 text-xs">
              Notifications are blocked for this site. Re-allow them in your
              browser's site settings, then come back.
            </p>
          )}
          <button
            type="button"
            disabled={busy || support === "denied"}
            onClick={async () => {
              setBusy(true);
              try {
                const res = await enable();
                if (res.ok) {
                  setSubscribed(true);
                  setSupport("granted");
                  toast.success("Drop notifications enabled");
                } else {
                  toast.error(res.reason ?? "Could not enable notifications");
                }
              } catch (err) {
                toast.error(
                  err instanceof Error ? err.message : "Could not enable push",
                );
              } finally {
                setBusy(false);
              }
            }}
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2.5 text-sm font-bold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {busy ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Smartphone className="size-4" />
            )}
            Enable notifications
          </button>
        </div>
      )}

      {count > 0 && (
        <p className="mt-3 flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
          <Radio className="size-3" />
          {count} registered device{count > 1 ? "s" : ""} on this account
        </p>
      )}

      <OwnerMailCheck />

      <div className="mt-4">
        <FollowingDirectory />
      </div>
    </section>
  );
}

/**
 * Owner-only delivery check for the generic Apps Script mail service.
 *
 * The OTP flow is the production consumer of `emailService`; this control lets
 * the Dungeon Master verify a fresh Apps Script deployment end to end — dynamic
 * subject, HTML and text, sender site, support address, app icon and theme —
 * without triggering a real sign-in code.
 */
function OwnerMailCheck() {
  const { user } = useAuth();
  const sendMail = useAction(api.emailService.sendMail);
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<string | null>(null);

  if (!user || !isOwnerTag(user.tag) || !user.email) return null;

  const send = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await sendMail({
        to: user.email!,
        title: "Your Archive mail service is online",
        body: "This message was rendered by the app, not by a hardcoded template. Sender site, support address, icon and theme all arrive as parameters.",
        subject: "The Archive · mail service check",
        appTag: "delivery-check",
        appIcon: "/the-archive-logo.svg",
        theme: "crimson",
      });
      setLast(result.sentTo);
      toast.success("Test e-mail sent", { description: result.sentTo });
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "The mail service could not send it.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-4 rounded-xl border border-border bg-card/40 p-3">
      <p className="flex items-center gap-1.5 text-xs font-semibold">
        <Mail className="size-3.5 text-primary" /> E-mail service check
        <span className="rounded-full bg-primary/10 px-2 py-0.5 font-mono text-[9px] uppercase text-primary">
          owner
        </span>
      </p>
      <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
        Send yourself a test through the Apps Script mail service. The app
        supplies every field — HTML, text, sender details and theme.
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={() => void send()}
        className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-3 py-1.5 text-[11px] font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-50"
      >
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Mail className="size-3.5" />}
        {busy ? "Sending…" : `Send test to ${user.email}`}
      </button>
      {last && (
        <p className="mt-1.5 font-mono text-[10px] text-muted-foreground">
          delivered to {last}
        </p>
      )}
    </div>
  );
}