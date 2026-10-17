# Deployment setup

## Overview
- **Freebuff** hosts the Master Owner account and identity layer.
- **Vercel** serves the primary public production frontend.
- Both environments share one Convex backend so identities, roles, and records persist across hosts.

The backend is `third-fish-861` by default. If that label ever changes, update `PINNED_CONVEX_URL` in `src/lib/convex-url.ts` and the env instructions below.

## Frontend on Vercel
The Vercel GitHub integration deploys on push to `main` with no extra workflow file. Ensure the Vercel project's Production Branch is `main`.

Set these in Vercel → Project Settings → Environment Variables, with **Production** checked:
- `VITE_CONVEX_URL` = `https://third-fish-861.convex.cloud`
- `VLY_CONVEX_AUTH_ISSUER` = `https://freebuff.com`

Only `VITE_*` variables are inlined by Vite at build time. `VLY_CONVEX_AUTH_ISSUER` is read by Convex backend functions, so it must live on the Convex deployment, not in Vercel frontend env (`.env.local` on disk is ignored by Vercel).

If you prefer the build to always target a specific backend regardless of Vercel env, leave `VITE_CONVEX_URL` unset and rely on the pinned URL. That still lets the site boot, but the recommended setup is to pin it explicitly so the frontend and backend are versioned together.

## Backend on Convex
Two equivalent CI paths:

### Option A: GitHub Actions (recommended for explicit control)
A workflow at `.github/workflows/convex-deploy.yml` runs on every push to `main`:
- checks out the repo
- installs dependencies
- runs `npx convex deploy` using a production deploy key

### Option B: Vercel build command (frontend build also pushes backend)
In Vercel → Project Settings → Build & Development Settings:
- Build Command: `npx convex deploy --cmd 'npm run build' --cmd-url-env-var-name VITE_CONVEX_URL`
- Environment Variable `CONVEX_DEPLOY_KEY` set to the production deploy key, scoped to Production

Option A keeps backend deploys independent of Vercel build timing. Option B couples them so one Vercel build pushes both frontend and backend. Pick one and remove or disable the other to avoid duplicate deploys.

## Convex production environment variables
Set these on the Convex production deployment (third-fish-861), in Convex Dashboard → Settings → Environment Variables (or via the CLI if you have a deploy key):

Required for auth:
- `VLY_CONVEX_AUTH_ISSUER` = `https://freebuff.com`
- `CONVEX_SITE_URL` = the deployment's site URL, e.g. `https://third-fish-861.convex.site`

Required for AI assistants:
- `GEMINI_API_KEY` — Google Gemini key for the Gemini-backed path
- One of the following for each assistant, depending on how you want keys scoped:
  - `OPENROUTER_API_KEY` as a shared fallback for Archive AI and Henderson AI
  - or per-assistant keys: `ARCHIVE_AI_OPENROUTER_KEY`, `HENDERSON_AI_OPENROUTER_KEY`

Optional but recommended for sign-in email delivery:
- `RESEND_API_KEY`
- `EMAIL_FROM`
- or `VLY_INTEGRATION_KEY` as a fallback transport

The AI key resolution order in `src/convex/aiStudio.ts` is:
1. Per-assistant deployment key (e.g. `GEMINI_API_KEY` / `ARCHIVE_AI_OPENROUTER_KEY` / `HENDERSON_AI_OPENROUTER_KEY`)
2. Master Owner saved key from the users table, when present
3. Shared fallback (e.g. `OPENROUTER_API_KEY`)

A 401/403/402 from a provider short-circuits to the next candidate and surfaces a message naming which case failed. That is what makes the chat panels readable and recoverable from inside the app.

## Master Owner fallback
The Master Owner fallback is active in `src/convex/chat.ts` and `src/convex/aiStudio.ts`. It reads the Master Owner's stored key from the users table when the deployment key is missing or rejected. To make it useful in production:
- Ensure the Master Owner record exists and holds a valid key
- Keep at least one deployment-level key bound as a first attempt, so the fallback is a safety net rather than the only path

## Access-control / guest-cleanup release (deploy order matters)
This release adds Convex functions that the new frontend calls, so deploy **Convex first, Vercel second**:
1. `npx convex deploy` — brings the schema change (`users.lastSeenAt` plus the `by_anonymous_lastSeen` index), the new `entitlements` / `guestCleanup` modules, and the `purge abandoned guest accounts` cron.
2. Vercel production build.

Publishing the frontend first would leave the Studio gates calling `entitlements.proStatus` before that function exists.

**Ordering an automated push.** A push to `main` starts `.github/workflows/convex-deploy.yml` and the Vercel Git build at the same time, so the GitHub Action alone does **not** guarantee Convex wins the race. For this release pick one of:
- Push, then wait for the "Deploy Convex" workflow to go green before letting Vercel build (pause automatic deployments, or push with Vercel's Production Branch temporarily pointing elsewhere).
- Or switch to Option B above for the release: set the Vercel Build Command to `npx convex deploy --cmd 'npm run build' --cmd-url-env-var-name VITE_CONVEX_URL` and disable the workflow, so one build always pushes the backend before the frontend bundle.

Once the Convex functions exist, the frontend may deploy at any time — the calls are additive.

After the Convex deploy:
- `guestCleanup.heartbeat` stamps `users.lastSeenAt` once a minute per live guest tab, and `guestCleanup.leave` schedules an immediate sweep on `pagehide` / `beforeunload`.
- The cron sweeps any guest whose heartbeat has been silent for 15 minutes, plus legacy guest rows that never heartbeated. Each sweep uses `hellfire._sweepTarget`, so the auth session/account, posts, DMs, ghost messages, community files, notes, follow/block edges and push subscriptions all go with it.
- `referrals.redeemPremium` now rejects guest sessions outright; a guest cannot be promoted to Premium by a PIN.
- `entitlements.proStatus` is the only tier the studios trust. `ProVideoEditor` and `CerebroStudio` render their editors only for `isPro: true`; "Upgrade" opens `UpgradeModal`, which redeems a referral token or daily PIN and nothing else.
- `profile.listDirectory` / `profile.searchMembers` exclude guests and pending reservations and return a resolved `displayName` plus a `verified` flag, so an email-verified account such as `@air_pg` is findable by handle, display name or email name.

## Verification after deploy
After a production deploy, verify:
1. `npx convex run auth/emailOtp:emailTransportInfo` reports the expected transport and no missing-key errors
2. `aiStudio:keyStatus` returns the expected key availability per assistant
3. An authenticated chat send does not throw `[CONVEX A(chat:send)] Server Error` on the live frontend
4. The Vercel production build's HTML references the new asset hashes and the mobile bottom nav contains DMs, Create, The Grid, and Settings

## PWA packaging (PWABuilder / Microsoft Store)
`public/manifest.webmanifest` is the single source of truth (linked from `index.html`, precached by `public/sw.js`). It declares the 192x192 and 512x512 PNG icons with `purpose: "any maskable"` plus narrow/wide screenshots; `public/sw.js` supplies the install/activate/fetch handlers PWABuilder requires for an offline-capable package.

- Regenerate the raster assets with `python3 scripts/generate-pwa-assets.py` (needs Pillow; the icons are derived from `public/the-archive-badge.svg`, which no store accepts directly).
- Validate the manifest, icon dimensions, screenshots and service-worker wiring before packaging with `npm run verify:pwa`.
- `public/sw.js` uses a versioned cache name (`the-archive-runtime-v*`). Bump it whenever the precache list or shell changes, otherwise installed clients keep serving the old shell on the first offline load.
- PWABuilder reads the deployed origin: publish the frontend, then point it at the production URL. A manifest that references `/icons/*.png` before those files are deployed fails packaging.

## Notes on env var scope
- `VITE_*` variables are client/build-time only. They do not reach Convex functions.
- Convex functions read deployment env vars via `process.env` on the server side.
- `VLY_CONVEX_AUTH_ISSUER` is a Convex server env var. It must be set on the Convex deployment, not on Vercel.
