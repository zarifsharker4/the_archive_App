# Deployment setup

## Overview
- **Freebuff** hosts the Dungeon Master account and identity layer.
- **Vercel** serves the primary public production frontend.
- Both environments share one Convex backend so identities, roles, and records persist across hosts.

The backend is **`dashing-duck-771`** — the deployment `PINNED_CONVEX_URL` in `src/lib/convex-url.ts` points at, `VITE_CONVEX_URL` is expected to name, and the deployment that answers with this repo's functions (`messages:listGroups` was validated live on it). If the deployment ever moves, update `PINNED_CONVEX_URL`, the `VITE_CONVEX_URL` here and on Vercel, and the deploy key target **together**; the two must never disagree, because a deploy key aimed at one deployment plus a frontend aimed at another is exactly how `entitlements.proStatus` ends up 404ing.

> Earlier copies of this file said `third-fish-861`. It resolves, but it answers a bare `Server Error` for a real function (`profile:listDirectory`) *and* for a deliberately fake one (a healthy deployment says "Could not find public function" for the fake one). It therefore does not serve this repo's functions — whether it is empty, half-provisioned or simply unreachable from outside, only the dashboard can say. Do not point Vercel, a deploy key, or the pin at it until it is confirmed there.

## Frontend on Vercel
The Vercel GitHub integration deploys on push to `main` with no extra workflow file. Ensure the Vercel project's Production Branch is `main`.

Set this in Vercel → Project Settings → Environment Variables, with **Production** checked:
- `VITE_CONVEX_URL` = `https://dashing-duck-771.convex.cloud`

If a deploy ships without `VITE_CONVEX_URL`, the app now falls back to the same deployment via the updated `PINNED_CONVEX_URL`, so it boots regardless — but keep both set explicitly so frontend and backend version together.

Only `VITE_*` variables are inlined by Vite at build time. `VLY_CONVEX_AUTH_ISSUER` is **not** a Vercel variable: `src/convex/auth.config.ts` reads it on the backend, so it belongs on the Convex deployment (see below). `.env.local` on disk is ignored by Vercel.

If you adopt Option B below, drop `VITE_CONVEX_URL` from Vercel entirely — `convex deploy` supplies the URL to the build, and two sources for one URL is how a frontend ends up pointing at the wrong backend.

If you prefer the build to always target a specific backend regardless of Vercel env, leave `VITE_CONVEX_URL` unset and rely on the pinned URL. That still lets the site boot, but the recommended setup is to pin it explicitly so the frontend and backend are versioned together.

## Backend on Convex
`npx convex deploy` is the only thing that pushes functions, the schema and the crons to `dashing-duck-771`. Nothing does it for you: a Vercel project connected to a repo does **not** deploy Convex on its own (only a project created through Convex's own Vercel Marketplace integration is wired up automatically). Pick one path below and disable the other, or every commit pushes the backend twice.

### Where the deploy key comes from
Convex Dashboard → open the **`dashing-duck-771`** deployment (project `the-archive`) → *Deployment Settings → General → Generate Production Deploy Key* → grant it `deployment:deploy`. It is displayed once, so paste it straight into the secret store:

- **GitHub Actions path** — repo → *Settings → Secrets and variables → Actions → New repository secret*, named exactly `CONVEX_DEPLOY_KEY`, then re-run the failed run. An undefined GitHub secret expands to the empty string, so the workflow executes `npx convex deploy` with no key in a non-interactive runner, where there is no browser to log in with: it fails immediately. That is the bug to fix, not the workflow file.
- **Vercel path** — Vercel → *Project → Settings → Environment Variables*, key `CONVEX_DEPLOY_KEY`, scoped to **Production**. Also add a *Preview* deploy key (Convex: project *Settings → Generate Preview Deploy Key*) scoped to **Preview**, otherwise preview deployments that run the coupled command fail for want of a key.

### Option A: GitHub Actions (backend deploys on its own)
`.github/workflows/convex-deploy.yml` runs on every push to `main`: checkout → `npm ci` → `npx convex deploy` with `CONVEX_DEPLOY_KEY`. It works as soon as the secret above exists.
Caveat: it starts at the same instant as the Vercel Git build, so it does **not** by itself guarantee Convex finishes first. For a release whose frontend needs new backend functions, wait for the action to go green before letting Vercel build.

### Option B: coupled build command (the only path that guarantees order)
Change `buildCommand` **in `vercel.json`**, not in the dashboard:

```json
"buildCommand": "npx convex deploy --cmd 'npm run build' --cmd-url-env-var-name VITE_CONVEX_URL"
```

Why the file: a committed `buildCommand`/`installCommand` in `vercel.json` overrides the dashboard's Build Command field, so editing the dashboard setting alone silently does nothing. Vercel then runs `convex deploy` first and `npm run build` second inside a single deployment, so the frontend can never ship ahead of the functions it calls. This requires `CONVEX_DEPLOY_KEY` in Vercel to exist **before** the change lands, or production builds start failing. With this option, delete `.github/workflows/convex-deploy.yml` so the backend is not deployed twice.

### Running `npx convex deploy` by hand
From your own machine: `npx convex login` once (opens a browser), then `npx convex deploy` from the repo root. In CI, or any box without a browser, set `CONVEX_DEPLOY_KEY` in the environment instead and it runs non-interactively. From this cloud sandbox neither exists, so the deploy cannot be triggered here — it must come from your machine or from CI.

## Convex production environment variables
Set these on the Convex production deployment (`dashing-duck-771`), in Convex Dashboard → Settings → Environment Variables (or via the CLI if you have a deploy key with `deployment:env:write`):

Required for ALL sign-in (guests, finisher, Dungeon Master backdoor, tag/PIN):
- `JWT_PRIVATE_KEY` — RS256 PKCS#8 RSA private key the backend signs session JWTs with
- `JWKS` — the matching public-key JWK set (`{"keys":[{"kty":"RSA","alg":"RS256","use":"sig","n":"…","e":"AQAB"}]}`)

Required for auth redirects:
- `SITE_URL` — redirect base for auth flows: `https://dashing-duck-771.convex.site`

If `JWT_PRIVATE_KEY` is missing, `auth:signIn` fails with `Missing environment variable `JWT_PRIVATE_KEY`` for **every** token-minting path, which presents itself as broken guest creation and a dead Dungeon Master backdoor. `npx convex deploy` alone does not create these (local `convex dev` sessions generate them for dev deployments only). The one-command fix on any Convex-authenticated machine:

```sh
npm run setup:auth-env        # generates + sets JWT_PRIVATE_KEY, JWKS, SITE_URL
```

Or, from a box where the CLI lacks `deployment:env:write`, run `npm run setup:auth-env -- --write-files <dir>` and paste the three files into the dashboard, then delete them.

Required for auth:
- `VLY_CONVEX_AUTH_ISSUER` = `https://freebuff.com`
- `CONVEX_SITE_URL` = the deployment's site URL, e.g. `https://dashing-duck-771.convex.site`

Required for AI assistants:
- `OPENROUTER_API_KEY` — the shared key for Archive AI, Henderson AI **and Cerebro AI**
  (Cerebro Studio's copilot and image generation are OpenRouter-only and never
  read a Google credential)
- Optional per-assistant overrides: `ARCHIVE_AI_OPENROUTER_KEY`,
  `HENDERSON_AI_OPENROUTER_KEY`, `CEREBRO_OPENROUTER_KEY`
- `GEMINI_API_KEY` — only for the legacy Gemini provider and the Harrington
  multimodal path; Cerebro never uses it

Required for the Harrington AI 5-sector multi-agent pipeline (11-key pool):

- `OPENROUTER_API_KEY` — doubles as the pipeline's primary sector key
- `HARRINGTON_OR_KEY_01` … `HARRINGTON_OR_KEY_10` — the ten secondary sector
  orchestration keys (OpenRouter keys). Define them on the Convex deployment
  environment (Convex Dashboard → Settings → Variables), never in code or the
  repo: the pipeline reads them server-side via `src/convex/harringtonAgents.ts`
  and never returns a key value to any client.
- `HARRINGTON_AGENT_MODEL` — optional; the OpenRouter model id every sector
  agent uses (default `openrouter/auto`).

The pipeline degrades gracefully: whatever subset of the 11 credentials is
present is the pool it uses, and it refuses cleanly with setup instructions
when none are configured. Sector seats degrade from 5+2+2 to a smaller fan-out
the same way.

Sign-in and email verification (Firebase):

Authentication is **Firebase Email/Password** and Firebase sends the
verification link itself. The web app configuration is public and committed in
`src/lib/firebase.ts`; there are no Firebase secrets on the Convex deployment.
The `firebase` provider (`src/convex/auth/firebaseAuth.ts`) verifies the ID
token against Google's published signing certificates
(`src/convex/firebaseVerify.ts`) before minting a Convex session, and refuses
any address whose `email_verified` claim is false.

Firebase console checklist: enable **Email/Password** under Authentication →
Sign-in method, and add each deployed origin (production host, preview hosts
used for testing) under Authentication → Settings → Authorized domains so the
verification link can return to the app. EmailJS and the old one-time-code
transport are no longer used and their environment variables can be removed.

The AI key resolution order (shared by `/ai/stream` and `chat:send`, configured once in `src/convex/aiProviders.ts`) is:
1. **The caller's own key**, when they have saved one in *API Integrations → My AI keys*. This is an explicit replacement, so a member paying for their own key never spends the owner's credits.
2. The per-assistant deployment key (`HENDERSON_AI_OPENROUTER_KEY` / `ARCHIVE_AI_OPENROUTER_KEY` / `GEMINI_API_KEY`) — the system-wide default, owned by the Dungeon Master.
3. The Dungeon Master's saved system key in the users table (`masterApiKey.readSystemKey`).
4. The assistant's **fallback transport** (`PROVIDERS[x].fallback`): Archive AI retries the same prompt/persona on the Henderson OpenRouter transport when its own dedicated key is refused, so one revoked key cannot take it offline. The API Integrations panel reports that state as `FALLBACK`. Cerebro AI is OpenRouter-only (`sk-or-v1-…`); a member's own key saved under **Cerebro AI** replaces the deployment key for their requests. Image generation and the storyboard pipeline run through OpenRouter's Images API in `src/convex/cerebroImages.ts`, which never returns the key to the browser.

A refused credential short-circuits to the next candidate and surfaces a message naming which case failed — 401/403, and Google's `400 "API key not valid"`, are all treated as key rejections rather than model failures. That is what makes the chat panels readable and recoverable from inside the app.

## Background music cloud library
The 25-track catalogue (`src/lib/music-vault.ts`) resolves audio from Convex Storage first:

- `convex/music.ts` maps a catalogue id to an uploaded master (`musicTracks` table) and returns signed URLs from `music.list`.
- The Dungeon Master uploads a master per track directly in *Themes, Music,
  UI & Scaling Presets → Music* (the `Upload` control on each card, or
  `Master` to remove one). Files are capped at 40 MB and must be audio.
- Until a master is uploaded, the app plays the bundled `public/audio/ambient-drone.mp3` loop — never a third-party stream, which is what used to make unrelated music play everywhere.
- `VITE_MUSIC_BUCKET_URL` is now optional: it is only used for tracks that have no cloud master and no bundled file.

Only upload audio you have the rights to distribute. The app deliberately does not fetch or rip audio from YouTube or any other streaming service.

## Dungeon Master fallback
The Dungeon Master fallback is active in `src/convex/chat.ts` and `src/convex/aiStudio.ts`. It reads the Dungeon Master's stored key from the users table when the deployment key is missing or rejected. To make it useful in production:
- Ensure the Dungeon Master record exists and holds a valid key
- Keep at least one deployment-level key bound as a first attempt, so the fallback is a safety net rather than the only path

## Access-control / guest-cleanup release (deploy order matters)
This release adds Convex functions that the new frontend calls, so deploy **Convex first, Vercel second**:
1. `npx convex deploy` — brings the schema change (`users.lastSeenAt` plus the `by_anonymous_lastSeen` index), the new `entitlements` / `guestCleanup` modules, and the `purge abandoned guest accounts` cron.
2. Vercel production build.

Publishing the frontend first would leave the Studio gates calling `entitlements.proStatus` before that function exists.

**Ordering an automated push.** A push to `main` starts `.github/workflows/convex-deploy.yml` and the Vercel Git build at the same time, so the GitHub Action alone does **not** guarantee Convex wins the race. For this release pick one of:
- Push, then wait for the "Deploy Convex" workflow to go green before letting Vercel build (pause automatic deployments, or push with Vercel's Production Branch temporarily pointing elsewhere).
- Or switch to Option B above for the release: set `buildCommand` in `vercel.json` to `npx convex deploy --cmd 'npm run build' --cmd-url-env-var-name VITE_CONVEX_URL` and disable the workflow, so one build always pushes the backend before the frontend bundle.

Once the Convex functions exist, the frontend may deploy at any time — the calls are additive.

After the Convex deploy:
- `guestCleanup.heartbeat` stamps `users.lastSeenAt` once a minute per live guest tab, and `guestCleanup.leave` schedules an immediate sweep on `pagehide` / `beforeunload`.
- The cron sweeps any guest whose heartbeat has been silent for 15 minutes, plus legacy guest rows that never heartbeated. Each sweep uses `hellfire._sweepTarget`, so the auth session/account, posts, DMs, ghost messages, community files, notes, follow/block edges and push subscriptions all go with it.
- `referrals.redeemPremium` now rejects guest sessions outright; a guest cannot be promoted to Premium by a PIN.
- `entitlements.proStatus` is the only tier the studios trust. `ProVideoEditor` and `CerebroStudio` render their editors only for `isPro: true`; "Upgrade" opens `UpgradeModal`, which redeems a referral token or daily PIN and nothing else.
- `profile.listDirectory` / `profile.searchMembers` exclude guests and pending reservations and return a resolved `displayName` plus a `verified` flag, so an email-verified account such as `@air_pg` is findable by handle, display name or email name.

## E-mail OTP sender ("Use E-mail OTP")

The passwordless e-mail code is generated and verified by the Convex deployment
and mailed by the dedicated Archive mailbox through a Google Apps Script web
app.

| Piece | Where it lives |
| --- | --- |
| Deployment ID | `AKfycbzbwcPwh1cLjiMC_9Bd9bZCgVvWzQckaMXMwHJaLYnhmYqV7hG8JLvR0AlZul44offRNw` — defined once as `OTP_DEPLOYMENT_ID` in `src/convex/emailOtpSend.ts`; the client bundle holds no copy |
| Web app URL | `https://script.google.com/macros/s/<deployment id>/exec` — override with `OTP_WEB_APP_URL` on the Convex deployment |
| Optional sender key | Convex env `OTP_API_KEY`, matched against the Apps Script `OTP_API_KEY` script property. Empty on both sides is valid. |
| Template | `src/convex/emailOtpTemplate.ts` (sent as `html`/`text`); Apps Script fallback in `scripts/apps-script/archive-otp-sender.gs` |
| Challenge storage | `emailOtpCodes` table — `salt$sha256(salt+code)`, 10-minute expiry, 45-second cooldown, 5 attempts, single use |
| Session | The existing `email-pin` provider (`emailPinAuth.ts`), so `convex/auth.ts` is unchanged |

**Apps Script access is required.** The web app must be deployed with
**Execute as: Me** and **Who has access: Anyone**. With any narrower setting,
Google answers `/exec` with a redirect to `accounts.google.com` and HTTP 401 for
POSTs, and the app reports that no code could be sent. Redeploy with
*Manage deployments → Edit → New version* to keep the same deployment ID.

Optional Convex variables (Dashboard → Settings → Environment Variables):

```sh
OTP_WEB_APP_URL=https://script.google.com/macros/s/AKfycbzbwcPwh1cLjiMC_9Bd9bZCgVvWzQckaMXMwHJaLYnhmYqV7hG8JLvR0AlZul44offRNw/exec
OTP_API_KEY=            # only if the Apps Script has the same script property
```

A send is one server-side `POST` of
`{ apiKey, email, otp, purpose, expiresMinutes, brandName, subject, html, text }`;
Apps Script's `302` to `script.googleusercontent.com` is followed by `fetch`, and
the JSON reply is validated (`ok: false`/`error` surfaces verbatim). A failed
delivery retires the challenge, so no valid code outlives a failed mail.

The deployment that is live today answers:

| Request | Reply |
| --- | --- |
| `GET /exec` | `{ "ok": true, "service": "the-archive-otp-mailer", "status": "online" }` — never sends mail |
| `POST` with `email` + `otp` | `{ "ok": true, "sentTo": "you@example.com", "expiresMinutes": 10 }` |
| `POST` with a bad address | `{ "ok": false, "error": "Invalid email address" }` |
| `POST` without a code | `{ "ok": false, "error": "Invalid OTP code" }` |

That script builds the message from the `html`/`text` keys when they are sent
(they always are) and falls back to its own copy of the same template otherwise.
It reads no `apiKey` today, so leave `OTP_API_KEY` **empty** on the deployment —
an empty key is sent and accepted, while a value the script does not know would
start failing if a key check is ever added.

Check the wiring and the live endpoint without sending mail:

```sh
bun run verify:email-otp            # source invariants only
node scripts/verify-email-otp.ts --live   # + GET health and contract probes
node scripts/verify-email-otp.ts --send you@example.com  # one real e-mail
```

## Verification after deploy
After a production deploy, verify:
1. `npx convex run auth/emailOtp:emailTransportInfo` reports the expected transport and no missing-key errors
2. `aiStudio:keyStatus` returns the expected key availability per assistant
3. An authenticated chat send does not throw `[CONVEX A(chat:send)] Server Error` on the live frontend
4. The Vercel production build's HTML references the new asset hashes and the mobile bottom nav contains DMs, Create, The Grid, and Settings

## PWA packaging (PWABuilder / Microsoft Store)
`public/manifest.webmanifest` is the single source of truth (linked from `index.html`, precached by `public/sw.js`). It declares the 192x192 and 512x512 PNG icons with `purpose: "any maskable"` plus narrow/wide screenshots; `public/sw.js` supplies the install/activate/fetch handlers PWABuilder requires for an offline-capable package.

- Regenerate the raster assets with `python3 scripts/generate-pwa-assets.py` (needs Pillow; the icons are derived from `public/the-archive-logo.svg`, which no store accepts directly).
- Validate the manifest, icon dimensions, screenshots and service-worker wiring before packaging with `npm run verify:pwa`.
- `public/sw.js` uses a versioned cache name (`the-archive-runtime-v*`). Bump it whenever the precache list or shell changes, otherwise installed clients keep serving the old shell on the first offline load.
- PWABuilder reads the deployed origin: publish the frontend, then point it at the production URL. A manifest that references `/icons/*.png` before those files are deployed fails packaging.

## Capgo Live Updates (OTA web bundles)
Installed Android/iOS binaries pull new **web** bundles over the air through **Capgo** (`@capgo/capacitor-updater`, wired in `capacitor.config.ts` and `src/main.tsx`):

- `autoUpdate: "onLaunch"` checks the `production` channel on every cold start, downloads behind the splash screen (`autoSplashscreen` + `@capacitor/splash-screen` with `launchAutoHide: false`) and swaps the bundle in before the UI draws — so an update pushed to `main` is live the next time the user opens the app. Later checks while the app runs fall back to background-apply behaviour.
- `notifyAppReady()` at the top of `src/main.tsx` confirms the active bundle booted. If it does not arrive within `appReadyTimeout` (10s), the plugin rolls back to the last bundle that confirmed, so a bad upload can never brick the install.
- The PWA/service-worker path is separate: browsers still get updates through `sw.js`; Capgo only serves the native shells.

**One-time setup**
1. Create the app in Capgo with appId `com.thearchive.app` and a `production` channel.
2. Add the channel's API key as the repository secret **`CAPGO_API_KEY`** (GitHub → Settings → Secrets and variables → Actions).
3. Ship a native build that contains the plugin (any APK/IPA built after this change). OTA updates only reach binaries that already carry the updater — the first release must come from `build-all-platforms.yml` or the store.

**Publishing** — `.github/workflows/capgo-live-updates.yml` runs on every push to `main`:

```sh
npm run build
npx @capgo/cli@latest bundle upload --apikey "$CAPGO_API_KEY" --path ./dist --channel production --delta
```

`--delta` uploads only changed files, which is what keeps the `onLaunch` swap fast enough to stay behind the splash screen. Without the `CAPGO_API_KEY` secret the workflow builds and skips the upload instead of failing. Manual upload from a machine with the CLI: same command, or `npx @capgo/cli bundle upload` with the key exported.

Scope: Capgo replaces HTML/JS/CSS/assets only. Native plugin, permission or SDK changes still need a fresh binary from the Android/iOS jobs.

## Vecna Discord relay (always-on process)

The Convex cron in `src/convex/crons.ts` polls `#the_archive` every 10 seconds,
so the channel is answered even when no relay process is running. The optional
long-running relay (`scripts/discord-vecna-relay.mjs`) adds a live gateway
socket: sub-second delivery, resume after a drop, and media-forwarding reach.

```sh
npm run relay              # the relay on its own
npm run relay:supervisor   # the relay under a restarting supervisor (use this)
```

Required environment: `DISCORD_BOT_TOKEN`, `DISCORD_CHANNEL_ID`,
`VECNA_BRIDGE_URL` (`https://<deployment>.convex.site/discord/vecna`) and
`VECNA_BRIDGE_TOKEN` (Master Controls → Vecna). Optional: `RELAY_HEALTH_PORT`
to serve `/healthz`, `RELAY_HEALTH_FILE` for the JSON snapshot, and
`DISCORD_OWNER_ID` to relay one person.

How it stays online — all of this is in the relay, not in the host:

- **Resume, not replay.** A reconnect sends op 6 with the stored session and
  sequence, so messages sent during the outage are still delivered.
- **Heartbeat ACK watchdog.** A socket that stops being acknowledged is a
  zombie: open, silent, and the usual reason a bot "goes offline" while the
  process is still alive. The relay drops it and resumes.
- **Connect deadline.** A socket that never reaches READY is replaced after 25s.
- **No fatal close codes.** A rejected token (4004) or refused intent (4013/4014)
  is logged and retried forever, so pasting a fresh token is the whole fix.
- **Global error traps.** A bad payload, a rejected promise or a stalled fetch is
  logged instead of terminating the process. Turns are queued in order.
- **Supervisor.** `npm run relay:supervisor` restarts the process on any exit
  with jittered backoff (1s → 60s, reset after 5 minutes of uptime) and forwards
  SIGTERM so a stop is a clean shutdown.
- **systemd** (VPS): `deploy/vecna-relay/vecna-relay.service` runs the
  supervisor and restarts it after a crash, an OOM kill or a reboot.
- **REST fallback.** On a Node runtime with no WebSocket client the relay polls
  the channel over REST instead of crash-looping at startup.

Liveness is visible without shell access: the relay POSTs to
`/discord/vecna/health` every 20 seconds, and that URL also answers `GET` with
`{ online, state, transport, lastSeenAt, reconnects, restarts, host, version }`.
Master Controls → Vecna and the Vecna console show it as a `relay` row, so an
offline process is stated plainly instead of looking like a dead channel. A
heartbeat older than 90 seconds counts as offline; the cron keeps answering.

## Notes on env var scope
- `VITE_*` variables are client/build-time only. They do not reach Convex functions.
- Convex functions read deployment env vars via `process.env` on the server side.
- `VLY_CONVEX_AUTH_ISSUER` is a Convex server env var. It must be set on the Convex deployment, not on Vercel.
