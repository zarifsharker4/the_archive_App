/* The Archive service worker — network-first with runtime cache fallback.
 * Never caches non-GET traffic or API endpoints, so live Convex subscriptions
 * and mutations always hit the network. */
const CACHE = "the-archive-runtime-v7";

/* Precache the app shell so the PWA boots fully offline; the runtime cache
 * (network-first below) keeps it warm afterwards. Vault files live in
 * IndexedDB and are available offline by design. */
self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(CACHE);
        await cache.addAll([
          "/",
          "/manifest.webmanifest",
          "/the-archive-badge.svg",
          "/icons/icon-192x192.png",
          "/icons/icon-512x512.png",
        ]);
      } catch (e) {
        /* precache is best-effort */
      }
    })(),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)),
      );
      await self.clients.claim();
    })(),
  );
});

/* ── Web Push (Specification Section 6) ─────────────────────────────────
 * The server fans out one VAPID-signed payload per follower browser when a
 * followed account drops a file, e.g.
 *   { title: "@neo dropped a new file", body: "app-v1.apk",
 *     url: "/dashboard/drop/<id>", tag: "drop-<id>" }                    */
self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (e) {
    payload = { title: "The Archive", body: event.data ? event.data.text() : "" };
  }

  const title = payload.title || "The Archive";
  const options = {
    body: payload.body || "",
    icon: "/icons/icon-192x192.png",
    badge: "/icons/icon-192x192.png",
    tag: payload.tag || "archive-drop",
    renotify: true,
    // Full-screen-ish alert so it is noticed without looking at the tab
    requireInteraction: true,
    vibrate: [80, 40, 80],
    data: { url: payload.url || "/dashboard" },
  };

  // The client posts { type: "push", title, body } for self-confirms.
  event.waitUntil(self.registration.showNotification(title, options));
});

/* Tapping the notification routes straight to the drop detail view. */
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || "/dashboard";

  event.waitUntil(
    (async () => {
      const clientList = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      for (const client of clientList) {
        // Already open an Archive tab: focus it and navigate in place.
        if (client.url.includes(self.location.origin) && "focus" in client) {
          await client.focus();
          if ("navigate" in client) {
            await client.navigate(new URL(target, self.location.origin).href);
          } else {
            client.postMessage({ type: "navigate-to", url: target });
          }
          return;
        }
      }
      // Cold start.
      await self.clients.openWindow(new URL(target, self.location.origin).href);
    })(),
  );
});

/* In-app navigation request forwarded from an already-open tab. */
self.addEventListener("message", (event) => {
  const data = event.data;
  if (data && data.type === "skip-waiting") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.includes("convex") ||
    url.pathname.includes("_convex")
  ) {
    return;
  }

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok && res.type === "basic") {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(async () => {
        const cached = await caches.match(req);
        if (cached) return cached;
        if (req.mode === "navigate") {
          const shell = await caches.match("/");
          if (shell) return shell;
        }
        return new Response("Offline", { status: 503, statusText: "Offline" });
      }),
  );
});
