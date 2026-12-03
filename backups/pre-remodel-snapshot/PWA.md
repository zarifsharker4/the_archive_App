# The Archive — PWA & Store packaging

The installable app lives at `public/manifest.webmanifest`, **not**
`manifest.json`. The file name is free-form, but the content type is not: Vercel
serves it as `application/manifest+json` (see `vercel.json`), which is what
PWABuilder and Chromium expect. Renaming it to `manifest.json` would only work
if the host also sent the right `Content-Type`.

```bash
bun run verify:pwa         # 97 structural checks + the external TODOs
bun run verify:share       # share-target payload, worker and endpoint, executed
bun run verify:responsive  # cross-device layout invariants
bun run build              # also rewrites dist/sw.js with the real precache list
```

`verify:share` also drives the live endpoint when a server is running:

```bash
SHARE_TEST_ORIGIN=http://127.0.0.1:3002 bun run verify:share
```

## What is wired up

| Manifest member | Backed by |
| --- | --- |
| `launch_handler` (`focus-existing`, `auto`) | Nothing extra: a second launch focuses the running window instead of opening another. |
| `file_handlers` | `installLaunchQueueConsumer()` in `src/lib/pwa-intake.ts`, mounted by `PwaIntakeBridge`, delivers the launched `File`s to the composer. |
| `protocol_handlers` (`web+archive://`) | `/open?target=%s` → `src/pages/PwaOpenPage.tsx` → `resolveProtocolTarget()` maps the link to a real route. |
| `share_target` (POST, multipart, files) | `api/share.ts` on Vercel, `public/sw.js` once installed, and a `vite dev` middleware — all three run `parseShareFormData()` from `src/lib/share-target.ts`; the payload is read at boot in `src/main.tsx` and handed to the composer. |
| `iarc_rating_id` (`12+`) | Self-declared, matching the app's 12+ (class 6) audience. See *External prerequisites* for the certificate issued at Store submission. |
| `scope_extensions` | `public/.well-known/web-app-origin-association`. |
| `related_applications` | `{ "platform": "webapp" }` pointing at this manifest. |
| `edge_side_panel` (480px) | Edge's sidebar host; no app-side code needed. |
| `note_taking` | `/dashboard?compose=1`, the existing new-drop composer. |
| `widgets` | `public/widgets/archive-widget.json` (Adaptive Card) + `…data.json`, refreshed by the worker's `widgetinstall`/`widgetupdate` handlers. |
| `display_override` | `window-controls-overlay` with the titlebar CSS in `src/index.css`; `tabbed` is declared last. |

### Service worker

`public/sw.js` is a single static file that the build makes deploy-aware. A
small Vite plugin (`archiveServiceWorker` in `vite.config.ts`) rewrites two
markers in `dist/sw.js` after the bundle is written:

- `"__ARCHIVE_BUILD_ID__"` → a hash of the emitted asset names, the manifest,
  the offline page and the worker's own source (hashed before substitution, so
  this is not circular). Every cache is renamed
  (`the-archive-shell-v9-<id>`), so a deploy can never mix old and new chunks,
  and `activate` deletes everything stale.
- `/* @archive-precache */` → every hashed `/assets/*.js|css|woff2`, so the
  **first** offline launch needs no network at all.

If either marker cannot be replaced the build fails, rather than silently
shipping a worker that pins every user to a stale cache.

Runtime behaviour:

- **Navigations** are network-first, with navigation preload and a fallback
  chain of cached shell → `public/offline.html` → a minimal inline page.
- **Hashed assets** are cache-first (their names can never change).
- **Images/fonts** are stale-while-revalidate.
- **Everything else same-origin** is network-first with a cache fallback.
- **Never intercepted:** non-GET (except a share POST navigation, which is what
  `share_target` sends), cross-origin, `/api/*`, `*.convex.*`, `/.well-known/*`.
  Convex subscriptions, mutations and uploads always hit the network, exactly
  as before.
- Precache entries are fetched individually, so one 404 can no longer abort the
  whole install and leave the app with an empty cache.
- Web push, notification click-through, `SKIP_WAITING`, cache clearing and
  Windows widget lifecycle events are all handled.

Assets are registered with `updateViaCache: "none"`, and a waiting worker is
told to skip waiting as soon as it installs, so a deploy is picked up on the
next load.

## External prerequisites (not code)

These cannot be finished from the repository, because each one is issued by
somebody else. `bun run verify:pwa` prints the remaining one as `TODO` and still
exits 0.

1. **`iarc_rating_id` certificate** — the manifest declares `"12+"`, the
   developer-declared rating for a class-6 / 12+ audience, which is what
   PWABuilder's manifest check reads (it only requires a non-empty string) and
   what the app's content supports: no gambling, no purchases, no age-gated
   media, user-generated drops behind a PIN or account. The *certificate* is a
   code issued by the IARC questionnaire that Partner Center opens during Store
   submission; replacing the declared value with it is a one-line change:
   ```json
   "iarc_rating_id": "<code from the IARC questionnaire>"
   ```
   `verify:pwa` asserts the declared rating parses as 12 or higher either way.

2. **Native store listings** — `related_applications` currently declares the web
   app itself (`platform: "webapp"`), which is truthful. A `windows` (Microsoft
   Store), `play` or `itunes` entry must only be added once that listing exists;
   `related_applications[].id`/`url` pointing at a non-existent product is worse
   than omitting it. Keep `prefer_related_applications: false` so the PWA stays
   the app that launches.

3. **A second origin for `scope_extensions`** — an extended origin must confirm
   the association from **its own** `/.well-known/web-app-origin-association`,
   listing this app's manifest `id`. The file is already served here for
   `https://thearchiveapp.vercel.app`. To add another domain (say
   `archive.example.com`), it must serve a file listing
   `https://thearchiveapp.vercel.app/`, and then be added to `scope_extensions`.
   Verify enforces that every extension origin has a matching association entry.

## Sharing files (POST share target)

`share_target` posts `multipart/form-data` to `/api/share` with one file field
(`media`) covering images, video, audio, PDFs, text and zip, plus `title`,
`text` and `url`. A POST body cannot be served by a static file, so three
layers answer the same request:

| Where the share lands | Who answers | File budget |
| --- | --- | --- |
| Installed app, worker active | `public/sw.js` — builds the shell from the cache, so it works offline | 20 files, 32 MB each, 64 MB total |
| First share / worker asleep | `api/share.ts` (Vercel Edge runtime) — fetches `index.html` and injects the payload | 10 files, 3 MB each, 4 MB total (platform body cap 4.5 MB) |
| `vite dev` | The `archive-share-endpoint` middleware in `vite.config.ts`, so the flow is testable without a deploy | same as the endpoint |

All three produce the same document: the app shell plus
`<script id="archive-share-payload" type="application/json">` and a one-line
`history.replaceState` to `/share`. `src/lib/share-target.ts` owns the parsing,
the budget, the escaping (`<` → `\u003c`, so a file name containing `</script>`
cannot break out) and the decoder. At boot, `stageDocumentShareIntake()` turns
the base64 back into real `File`s and parks them in the intake queue; the
composer opens with them attached, and a signed-out user still gets them after
the login detour.

Rejections are pages, not stack traces: 413 for anything over budget, 400 for an
empty share, 405 for a non-POST, 503 if the shell cannot be loaded. `GET
/api/share` redirects to `/share`, so an impatient user who types the URL still
lands in the app.

## Cross-device layout

`bun run verify:responsive` enforces the rules whose violation is what actually
breaks a screen size, since there is no browser in CI:

- **`dvh`, never `vh`.** A `100vh` dialog is taller than the visible area while
a mobile URL bar is showing. Route loaders, the error screen, dialogs, drawers,
unlock and DM pages all use `dvh`.
- **Dialogs are bounded and scroll themselves** (`max-h-[calc(100dvh-2rem)]` +
`overflow-y-auto`), so a tall composer is never centred off both edges.
- **Safe areas are reserved** for the fixed bottom nav, the page padding that
clears it, bottom sheets, unlock and dialogs (`env(safe-area-inset-*)`, enabled
by `viewport-fit=cover`).
- **Touch targets** in the mobile tab bar are at least 48px tall.
- **Nothing may widen the viewport**: `overflow-x: clip`, `min-width: 0` on
flex/grid children below 64rem, wrapping button labels, and no fixed pixel
width over 320px without a `max-w-` guard.
- **`text-size-adjust: 100%`**, so iOS landscape does not re-inflate the type
scale the font-size controller owns.
- The desktop and mobile shells are mutually exclusive (`lg:hidden` /
`max-lg:hidden`), and the window-controls-overlay strip is scoped to that
display mode.

### Known platform limits

- **`mailto:` / `sms:` handlers are not registered.** Chromium only allows web
  apps to register `web+` schemes, so `protocol_handlers` uses
  `web+archive://`. `mailto:` would need OS-level registration at install time,
  which the manifest does not offer.
- **`tabbed`** is declared after `standalone`, so it only applies where a
  browser both implements and prefers it; the app has no tab-strip UI.
- **`widgets`** is a Windows 11 Widgets Board feature and only appears in a
  packaged (MSIX) app. The Adaptive Card and its data are hosted here so
  packaging has something real to point at.
- **`window-controls-overlay`** applies to installed desktop windows only. The
  layout CSS is scoped to `@media (display-mode: window-controls-overlay)`.
- **File handlers** open the first launched file in the composer and queue the
  rest; the composer's attachment model is per-file, which the batch upload
  already handles.
