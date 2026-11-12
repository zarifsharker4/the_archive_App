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
const VERSION = `v11-${BUILD_ID}`;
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
    // Audio masters are media elements, not cacheable documents: they need
    // real range requests, and offline copies live in IndexedDB. Caching a
    // 404/SPA document under an audio URL would poison later downloads.
    url.pathname.startsWith("/audio/vault/") ||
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

/* ── Share target, POST with files ───────────────────────────────────────
 * `share_target` posts a multipart body. The deployed endpoint (`/api/share`)
 * can accept it, but answering it here instead has three advantages: the share
 * works with no network, no round-trip is spent on an upload, and the file
 * budget is the device's memory rather than the platform's 4.5 MB body cap.
 *
 * The reply is the cached shell with the files embedded as base64 JSON, the
 * same shape `api/share.ts` produces, so the client has one decoder.
 * `src/lib/share-target.ts` documents the budget the endpoint uses; this one is
 * deliberately larger and stays local. */
const SHARE_ENDPOINT = "/api/share";
const SHARE_ROUTE = "/share";
const SHARE_PAYLOAD_ID = "archive-share-payload";
const SHARE_MAX_FILES = 20;
const SHARE_MAX_FILE_BYTES = 32 * 1024 * 1024;
const SHARE_MAX_TOTAL_BYTES = 64 * 1024 * 1024;

function encodeBase64(bytes) {
  const chunk = 0x8000;
  let binary = "";
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

/** Escape every `<` so a shared file name cannot close the payload script. */
function shareScriptJson(payload) {
  return JSON.stringify(payload)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function shareError(message, status) {
  const safe = String(message)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8">
     <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
     <title>The Archive — share not accepted</title></head>
     <body style="margin:0;min-height:100dvh;display:grid;place-items:center;background:#070203;color:#f5f5f5;font:16px/1.55 system-ui,sans-serif;padding:24px">
     <main style="max-width:26rem;text-align:center">
       <h1 style="font-size:20px;margin:0 0 10px">That share did not arrive</h1>
       <p style="color:#b9b9b9;font-size:14px;margin:0 0 20px">${safe}</p>
       <a href="/dashboard?compose=1" style="display:inline-block;border-radius:10px;border:1px solid #333;padding:10px 18px;color:#f5f5f5;text-decoration:none;font-size:14px">Open the drop composer</a>
     </main></body></html>`,
    { status: status || 400, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
  );
}

/** Pull the text fields and files out of a share body. */
async function readSharePayload(form) {
  const payload = { v: 1, source: "share", files: [] };
  for (const key of ["title", "text", "url"]) {
    const value = form.get(key);
    if (typeof value === "string" && value.trim()) {
      payload[key] = value.trim().slice(0, 4000);
    }
  }

  const files = [...form.values()].filter(
    (value) =>
      value &&
      typeof value !== "string" &&
      typeof value.size === "number" &&
      value.size > 0 &&
      typeof value.arrayBuffer === "function",
  );

  if (files.length > SHARE_MAX_FILES) {
    return { error: `Share up to ${SHARE_MAX_FILES} files at a time.` };
  }

  const total = files.reduce((sum, file) => sum + file.size, 0);
  if (total > SHARE_MAX_TOTAL_BYTES) {
    return { error: "Those files are too large for one share. Drop them in the app instead." };
  }
  if (files.some((file) => file.size > SHARE_MAX_FILE_BYTES)) {
    return { error: "One of those files is larger than 32 MB. Drop it in the app instead." };
  }

  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    payload.files.push({
      name: String(file.name || "file").split(/[\\/]/).pop().slice(0, 200),
      type: file.type || "application/octet-stream",
      size: bytes.byteLength,
      lastModified: file.lastModified || Date.now(),
      data: encodeBase64(bytes),
    });
  }

  return { payload };
}

async function handleSharePost(request) {
  let form;
  try {
    form = await request.formData();
  } catch (error) {
    return shareError("The share arrived without a readable body. Try again.", 400);
  }

  const { payload, error } = await readSharePayload(form);
  if (error) return shareError(error, 413);
  if (!payload.files.length && !payload.title && !payload.text && !payload.url) {
    return shareError("There was nothing in that share.", 400);
  }

  let shell = null;
  try {
    const cached = await caches.match("/", { cacheName: SHELL_CACHE });
    if (cached) shell = await cached.text();
  } catch (error) {
    shell = null;
  }
  if (!shell) {
    try {
      const response = await fetch("/index.html", { cache: "no-store" });
      if (response.ok) shell = await response.text();
    } catch (error) {
      shell = null;
    }
  }

  if (!shell || !shell.includes("</head>")) {
    return shareError("The app shell is not cached yet. Open The Archive once, then share again.", 503);
  }

  const head =
    `<script id="${SHARE_PAYLOAD_ID}" type="application/json">${shareScriptJson(payload)}</script>` +
    `<script>try{history.replaceState(null,"","${SHARE_ROUTE}")}catch(e){}</script>`;

  return new Response(shell.replace("</head>", `${head}</head>`), {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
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
  const url = new URL(request.url);

  // A share navigates with POST, so it is answered before the GET-only rules
  // below (and before `isBypassed`, which keeps `/api/*` out of the caches).
  if (
    request.method === "POST" &&
    request.mode === "navigate" &&
    url.origin === self.location.origin &&
    (url.pathname === SHARE_ENDPOINT || url.pathname === SHARE_ROUTE)
  ) {
    event.respondWith(handleSharePost(request));
    return;
  }

  if (request.method !== "GET") return;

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
