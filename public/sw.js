/* The Archive service worker.
 *
 * Design rules, in priority order:
 *   1. Never break the live app. Convex (`*.convex.cloud/.site`), `/api/*`,
 *      non-GET traffic and cross-origin requests are never intercepted, so
 *      subscriptions, mutations and uploads always go straight to the network.
 *   2. Boot offline. The app shell is precached at install; `vite build`
 *      rewrites the `@archive-precache` marker below with every hashed
 *      `/assets/*` file so the very first offline load needs no network at all.
 *   3. Never serve a stale page when the network works. Navigations are
 *      network-first (with navigation preload); only failures fall back to cache.
 *   4. Fail soft. Each precache URL is fetched independently, so one 404 can no
 *      longer abort the whole install and leave the app with no cache (the old
 *      `cache.addAll` behaviour).
 *
 * The cache names embed a build id: every deploy starts from a clean cache, and
 * `activate` deletes anything left over.
 */

const BUILD_ID = "__ARCHIVE_BUILD_ID__";
const VERSION = `v9-${BUILD_ID}`;
const SHELL_CACHE = `the-archive-shell-${VERSION}`;
const RUNTIME_CACHE = `the-archive-runtime-${VERSION}`;
const IMAGE_CACHE = `the-archive-images-${VERSION}`;

/* Rewritten at build time: `@archive-precache` is replaced with the hashed
 * assets emitted by Vite (`"/assets/App-abc123.js", ...`). In dev the list is
 * just the stable shell, which is still enough to boot offline. */
const PRECACHE_URLS = [
  "/",
  "/manifest.webmanifest",
  "/offline.html",
  "/the-archive-badge.svg",
  "/icons/icon-192x192.png",
  "/icons/icon-512x512.png",
  /* @archive-precache */
];

/* A navigation that misses the cache and the network gets this page rather
 * than the browser's dinosaur. */
const OFFLINE_URL = "/offline.html";

/** URLs that must always be live: never cached, never fulfilled from cache. */
function isBypassed(url) {
  return (
    url.pathname.startsWith("/api/") ||
    url.pathname.includes("convex") ||
    url.pathname.includes("_convex") ||
    url.pathname.startsWith("/.well-known/")
  );
}

/** Immutable, content-hashed build output — cache-first without revalidation. */
function isHashedAsset(url) {
  return url.pathname.startsWith("/assets/");
}

/** Artwork is cheap to revalidate and expensive to refetch — stale-while-revalidate. */
function isArtwork(url) {
  return /\.(?:png|jpe?g|webp|avif|gif|svg|ico|woff2?)$/i.test(url.pathname);
}

async function precache() {
  const cache = await caches.open(SHELL_CACHE);
  // `cache: "reload"` bypasses the HTTP cache so a deploy is picked up whole,
  // and each entry is independent so one bad URL cannot fail the install.
  await Promise.all(
    PRECACHE_URLS.map(async (url) => {
      try {
        const request = new Request(url, { cache: "reload" });
        const response = await fetch(request);
        // Only store complete, successful, same-origin responses.
        if (response.ok && response.type === "basic") {
          await cache.put(url, response);
        }
      } catch (error) {
        /* best-effort: the runtime cache will fill this in later */
      }
    }),
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      await precache();
      // Take over immediately: a stale shell is worse than a one-off reload.
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([SHELL_CACHE, RUNTIME_CACHE, IMAGE_CACHE]);
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith("the-archive-") && !keep.has(key))
          .map((key) => caches.delete(key)),
      );

      // Navigation preload lets the network request start while the SW boots,
      // which removes the service-worker latency from every cold navigation.
      try {
        if (self.registration.navigationPreload) {
          await self.registration.navigationPreload.enable();
        }
      } catch (error) {
        /* unsupported or already enabled */
      }

      await self.clients.claim();
    })(),
  );
});

/** Store a response only when it is worth replaying. */
function storable(request, response) {
  if (!response || !response.ok) return false;
  // Opaque (no-cors) and partial (206) responses cannot be replayed reliably.
  if (response.type !== "basic") return false;
  if (response.status === 206) return false;
  const cacheControl = response.headers.get("cache-control") || "";
  if (cacheControl.includes("no-store")) return false;
  // Never persist a redirect of a navigation under the requested URL.
  if (response.redirected && request.mode === "navigate") return false;
  return true;
}

async function cachePut(cacheName, request, response) {
  try {
    const cache = await caches.open(cacheName);
    await cache.put(request, response);
  } catch (error) {
    /* quota or opaque body — the app still works uncached */
  }
}

/** Network-first navigation with a cached shell and an offline page fallback. */
async function handleNavigation(event) {
  const request = event.request;
  try {
    const preloaded = await event.preloadResponse;
    const response = preloaded || (await fetch(request));
    if (storable(request, response)) {
      const copy = response.clone();
      // Cache the shell under "/" so any route can boot from one entry.
      await cachePut(SHELL_CACHE, "/", copy);
    }
    return response;
  } catch (error) {
    const cachedShell = await caches.match("/", { cacheName: SHELL_CACHE });
    if (cachedShell) return cachedShell;

    const staleShell = await caches.match("/");
    if (staleShell) return staleShell;

    const offline = await caches.match(OFFLINE_URL, { cacheName: SHELL_CACHE });
    if (offline) return offline;

    return new Response(
      `<!doctype html><meta charset="utf-8"><title>The Archive — offline</title>
       <body style="margin:0;min-height:100dvh;display:grid;place-items:center;background:#070203;color:#f5f5f5;font:14px/1.5 system-ui,sans-serif">
       <div style="text-align:center;padding:24px">
         <p style="font-weight:700;letter-spacing:-0.01em">The Archive is offline</p>
         <p style="color:#9a9a9a;font-size:12px;margin-top:8px">Reconnect to load this screen. Vault files already on this device are still available.</p>
       </div></body>`,
      { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } },
    );
  }
}

/** Cache-first for hashed build output — it can never change under its name. */
async function handleHashedAsset(request) {
  const cached = await caches.match(request, { cacheName: SHELL_CACHE });
  if (cached) return cached;
  const runtimeHit = await caches.match(request, { cacheName: RUNTIME_CACHE });
  if (runtimeHit) return runtimeHit;

  const response = await fetch(request);
  if (storable(request, response)) {
    await cachePut(SHELL_CACHE, request, response.clone());
  }
  return response;
}

/**
 * Stale-while-revalidate for artwork.
 *
 * The cache lookup is started once in the fetch listener and shared by both
 * halves, so a cache hit is served immediately while exactly one revalidation
 * runs, and a cache miss performs exactly one network fetch. The refresh is
 * registered with `event.waitUntil` *synchronously* in the listener — calling
 * it later, from inside an already-settled `respondWith` promise, throws
 * InvalidStateError and would fail the request.
 */
async function serveArtwork(request, cachedPromise) {
  const cached = await cachedPromise;
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (storable(request, response)) {
      await cachePut(IMAGE_CACHE, request, response.clone());
    }
    return response;
  } catch (error) {
    const shellIcon = await caches.match(request);
    if (shellIcon) return shellIcon;
    return new Response("", { status: 504, statusText: "Offline" });
  }
}

async function refreshArtwork(request, cachedPromise) {
  const cached = await cachedPromise;
  // A miss is already being fetched by `serveArtwork`; only a hit needs a
  // background revalidation.
  if (!cached) return;

  try {
    const response = await fetch(request);
    if (storable(request, response)) {
      await cachePut(IMAGE_CACHE, request, response.clone());
    }
  } catch (error) {
    /* offline: the cached copy stands */
  }
}

/** Everything else same-origin: network-first, cache as a safety net. */
async function handleRuntime(request) {
  try {
    const response = await fetch(request);
    if (storable(request, response)) {
      await cachePut(RUNTIME_CACHE, request, response.clone());
    }
    return response;
  } catch (error) {
    const cached = await caches.match(request, { cacheName: RUNTIME_CACHE });
    if (cached) return cached;
    return new Response("Offline", { status: 503, statusText: "Offline" });
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (isBypassed(url)) return;

  if (request.mode === "navigate") {
    event.respondWith(handleNavigation(event));
    return;
  }

  if (isHashedAsset(url)) {
    event.respondWith(handleHashedAsset(request));
    return;
  }

  if (isArtwork(url)) {
    // Both calls happen synchronously, while the event is still active.
    const cached = caches.match(request, { cacheName: IMAGE_CACHE });
    event.respondWith(serveArtwork(request, cached));
    event.waitUntil(refreshArtwork(request, cached));
    return;
  }

  event.respondWith(handleRuntime(request));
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
  } catch (error) {
    payload = {
      title: "The Archive",
      body: event.data ? event.data.text() : "",
    };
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

  event.waitUntil(self.registration.showNotification(title, options));
});

/* Tapping the notification routes straight to the drop detail view. */
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target =
    (event.notification.data && event.notification.data.url) || "/dashboard";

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

/** Control channel for the page: update prompts, cache resets, diagnostics. */
self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || typeof data.type !== "string") return;

  if (data.type === "SKIP_WAITING" || data.type === "skip-waiting") {
    void self.skipWaiting();
    return;
  }

  if (data.type === "CLEAR_CACHES") {
    event.waitUntil(
      (async () => {
        const keys = await caches.keys();
        await Promise.all(
          keys
            .filter((key) => key.startsWith("the-archive-"))
            .map((key) => caches.delete(key)),
        );
        event.source?.postMessage?.({ type: "CACHES_CLEARED", version: VERSION });
      })(),
    );
    return;
  }

  if (data.type === "GET_VERSION") {
    event.source?.postMessage?.({ type: "VERSION", version: VERSION });
  }
});

/* ── Windows widgets (declarative, via the `widgets` manifest member) ─────
 * The card itself is rendered from `ms_ac_template` + `data`; these handlers
 * only refresh an installed widget so its copy stays in step with a deploy.
 * `self.widgets` exists only in the Edge/Windows widget runtime. */
async function refreshWidget(widget) {
  if (!widget || !self.widgets) return;
  const tag = (widget.definition && widget.definition.tag) || "archive-drops";
  try {
    const response = await fetch("/widgets/archive-widget.data.json", {
      cache: "no-cache",
    });
    if (!response.ok) return;
    const data = await response.json();
    await self.widgets.updateByTag(tag, { data });
  } catch (error) {
    /* the declarative data URL still covers the initial render */
  }
}

self.addEventListener("widgetinstall", (event) => {
  event.waitUntil(refreshWidget(event.widget));
});

self.addEventListener("widgetupdate", (event) => {
  event.waitUntil(refreshWidget(event.widget));
});

self.addEventListener("widgetclick", (event) => {
  const target =
    (event.action && event.action.startsWith("/") && event.action) ||
    "/dashboard";
  event.waitUntil(
    self.clients.openWindow(new URL(target, self.location.origin).href),
  );
});
