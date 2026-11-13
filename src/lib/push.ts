import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";

/**
 * Browser side of the Web Push engine (Specification Section 6).
 *
 * Flow: ask permission → fetch the deployment's VAPID public key →
 * `pushManager.subscribe({ applicationServerKey })` → POST the subscription to
 * Convex, where it is stored per account and fanned out on new drops.
 */

export type PushSupport = "unsupported" | "default" | "granted" | "denied";

/** Whether this browser can take push at all (needs a service worker). */
export function pushSupport(): PushSupport {
  if (
    typeof window === "undefined" ||
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    !("Notification" in window)
  ) {
    return "unsupported";
  }
  return Notification.permission as PushSupport;
}

/** base64url → Uint8Array for `applicationServerKey`. */
export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

export async function currentPushSubscription(): Promise<PushSubscription | null> {
  if (pushSupport() === "unsupported") return null;
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return null;
  return await reg.pushManager.getSubscription();
}

/**
 * Register this device for drop notifications. Idempotent — calling it twice
 * reuses the existing browser subscription instead of creating a second one.
 */
export async function enablePush(
  register: (args: {
    endpoint: string;
    p256dh: string;
    auth: string;
    userAgent?: string;
  }) => Promise<{ ok: true }>,
  // An action, not a mutation: minting the VAPID keypair needs crypto RNG.
  getVapidKey: () => Promise<{ publicKey: string }>,
): Promise<{ ok: boolean; reason?: string }> {
  if (pushSupport() === "unsupported") {
    return { ok: false, reason: "This browser does not support push notifications" };
  }

  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    return { ok: false, reason: "Notification permission was declined" };
  }

  const reg = await navigator.serviceWorker.ready;
  const { publicKey } = await getVapidKey();

  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      // TS wants a BufferSource backed by a plain ArrayBuffer.
      applicationServerKey: urlBase64ToUint8Array(publicKey) as unknown as BufferSource,
    });
  }

  const json = sub.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
    return { ok: false, reason: "Push subscription came back incomplete" };
  }

  await register({
    endpoint: json.endpoint,
    p256dh: json.keys.p256dh,
    auth: json.keys.auth,
    userAgent: navigator.userAgent,
  });
  return { ok: true };
}

/** Turn off push for this device only. */
export async function disablePush(
  unregister: (args: { endpoint: string }) => Promise<{ ok: true }>,
): Promise<{ ok: boolean }> {
  const sub = await currentPushSubscription();
  if (!sub) return { ok: true };
  await unregister({ endpoint: sub.endpoint });
  await sub.unsubscribe();
  return { ok: true };
}

/** Fire a local notification — used for the "drop published" self-confirm. */
export async function notifySelf(title: string, body: string) {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") {
    return;
  }
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return;
  await reg.showNotification(title, {
    body,
    icon: "/icons/icon-192x192.png",
    badge: "/icons/icon-192x192.png",
    tag: "archive-self-drop",
  });
}

/** Typed hooks so components don't repeat the Convex wiring. */
export function usePushEngine() {
  const vapidKey = useAction(api.push.vapidPublicKey);
  const subscribe = useMutation(api.push.subscribe);
  const unsubscribe = useMutation(api.push.unsubscribe);
  const count = useQuery(api.push.subscriptionCount);

  return {
    count: count ?? 0,
    enable: () => enablePush(subscribe, vapidKey),
    disable: () => disablePush(unsubscribe),
  };
}