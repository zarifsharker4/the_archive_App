"use strict";

/**
 * The offline file server behind `archive://`.
 *
 * Extracted from `main.cjs` on purpose: it contains no Electron imports, so
 * `scripts/verify-native.ts` can require it and assert the behaviour that
 * decides whether the desktop app boots at all —
 *
 *   • `/` and every deep route (`/dashboard/messages`) → `index.html`, so
 *     BrowserRouter can restore any screen from a cold start;
 *   • `/assets/*.js|css` and `/fonts/*.woff2` → the file itself, with the
 *     right `Content-Type`, straight from disk;
 *   • a missing *asset* → 404 (a broken path must fail loudly, not hand HTML
 *     to a script tag);
 *   • a traversal outside the bundle → 403;
 *   • no bundle at all → an actionable 503 instead of a silent white window.
 *
 * Everything it serves is inside the binary: no fetch, no CDN, no network.
 */

const fs = require("node:fs");
const path = require("node:path");

/** Where the built web app lives (repo `dist/`, or inside app.asar). */
const WEB_ROOT = path.join(__dirname, "..", "dist");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".wasm": "application/wasm",
};

function mimeOf(file) {
  return MIME[path.extname(file).toLowerCase()] || "application/octet-stream";
}

function serveArchive(request) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url).pathname);
  } catch {
    return new Response("Bad request", { status: 400 });
  }

  // Running `electron .` before `vite build` used to produce a silent white
  // window; say what is missing instead.
  if (!fs.existsSync(path.join(WEB_ROOT, "index.html"))) {
    return new Response(
      "<!doctype html><meta charset=utf-8><title>The Archive</title>" +
        "<body style=\"font:16px system-ui;padding:2rem;background:#000;color:#fff\">" +
        "<h1>The web bundle is missing</h1><p>Run <code>npm run build</code> " +
        "before launching the desktop shell.</p>",
      { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } },
    );
  }
  if (pathname.endsWith("/")) pathname += "index.html";

  const resolved = path.normalize(path.join(WEB_ROOT, pathname));
  const insideRoot =
    resolved === WEB_ROOT || resolved.startsWith(WEB_ROOT + path.sep);
  if (!insideRoot) return new Response("Forbidden", { status: 403 });

  let file = null;
  try {
    if (fs.existsSync(resolved) && !fs.statSync(resolved).isDirectory()) {
      file = resolved;
    }
  } catch {
    file = null;
  }

  if (!file) {
    if (path.extname(pathname)) {
      return new Response("Not found", { status: 404 });
    }
    file = path.join(WEB_ROOT, "index.html");
  }

  try {
    const body = fs.readFileSync(file);
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": mimeOf(file),
        // The bundle is local: never let a stale copy outlive an installer.
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}

module.exports = { WEB_ROOT, MIME, mimeOf, serveArchive };
