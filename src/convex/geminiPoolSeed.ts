/**
 * SYSTEM-WIDE GOOGLE / GEMINI KEY POOL — preloaded credentials.
 *
 * The deployment key used by this project is not permitted to write deployment
 * environment variables (`GEMINI_API_KEY`), so the Google credentials ship the
 * same way the OpenRouter pool does: as a server-only seed that `aiPool.ts`
 * merges into the Master Owner API Handler on first use. From then on the live
 * pool lives in Convex and is managed from Master Controls → API Handler
 * (add, pause, resume, revoke, delete, health-probe) — never by editing this
 * file.
 *
 * This module is **server-only**. Nothing under `src/lib`, no component and no
 * browser bundle imports it, so the values never reach a client. The dashboard
 * only ever reports masked hints and presence booleans.
 *
 * Each key is tagged `provider: "google"`, so the transport sends it to
 * `generativelanguage.googleapis.com` with `x-goog-api-key` rather than to an
 * OpenAI-compatible endpoint. Rotation and failover are the pool's own: a key
 * the provider rejects is marked and the next Gemini key serves the request.
 */

/** Bumped only when a new batch should be merged into the live pool once. */
export const GEMINI_POOL_SEED_VERSION = 1;

/**
 * The Google / Gemini credentials used across the app: Harrington AI (the
 * multimodal builder), the Cerebro copilot's Gemini transport, and every
 * assistant's System-Wide fallback.
 */
export const PRELOADED_GEMINI_KEYS: readonly string[] = [
  "AQ.Ab8RN6Ka1OtlZXXAUabhi3G55ejUZp_ANSrnl_mGYOt5xC00mQ",
  "AQ.Ab8RN6KUUtRQ3OjCfwqBm9Hl325daddWtxvFx4KRhV0LWe7tyg",
  "AQ.Ab8RN6KqLri56BiJx2Zua6H6qVJP64zpPF1ocTTHdaqRIn2QKA",
  "AQ.Ab8RN6JzPZcADw66Gt7j96qX_d55jnuJPJpibW7wjXkoOqu63Q",
  "AQ.Ab8RN6Im2IpqCyqXgEFAiBVWXJiNlKCAaAtiMXT_AYQLWpPHWw",
  "AQ.Ab8RN6IfLR54wibnm0PjrdMRZN_s9M-xOSesuZp23OG4_AMjGg",
  "AQ.Ab8RN6ILs8zbx3SwetxduPyySEICcCU34zQRgXRbPuZ33IqCJg",
];
