/**
 * ELEVENLABS — the shipped server-side voice credential.
 *
 * The deployment key used by this project cannot write deployment environment
 * variables, so the voice key ships the same way the AI pools do: as a
 * server-only module the backend reads when no key has been saved yet. From the
 * first save onward the live key lives in Convex and is managed from Master
 * Controls → Voice & Speech (System-Wide plus a per-assistant override), never
 * by editing this file.
 *
 * This module is **server-only**. Nothing under `src/lib`, no component and no
 * browser bundle imports it, so the value never reaches a client. The dashboard
 * only ever renders masked hints (`sk_9b34…f509`) and presence booleans.
 *
 * Casing matters: ElevenLabs keys are lowercase `sk_`. The key was supplied
 * with a capital `Sk_`, which the API answers with 401 — `normalizeElevenLabsKey`
 * repairs it before it is used or stored, so the dashboard shows the working
 * lowercase form.
 */

import { normalizeElevenLabsKey } from "../lib/voice-meta";

/** The key as supplied. Normalised on read — never rendered in full. */
const SUPPLIED_KEY =
  "Sk_9b3481b7f6f981394208562b26a00ab3b4f78fae11e3f509";

/** Lowercased `sk_…` form that ElevenLabs actually accepts. */
export const ELEVENLABS_SEED_KEY = normalizeElevenLabsKey(SUPPLIED_KEY);

/** Whether a shipped fallback credential is available at all. */
export const HAS_ELEVENLABS_SEED = ELEVENLABS_SEED_KEY.length > 0;
