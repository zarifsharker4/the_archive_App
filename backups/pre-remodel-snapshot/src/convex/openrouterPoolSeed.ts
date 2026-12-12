/**
 * SYSTEM-WIDE OPENROUTER API KEY POOL — preloaded credentials.
 *
 * The Master Owner ships The Archive with a working pool out of the box: the
 * twenty-seven OpenRouter keys below are seeded into the `system` option of the
 * Master Owner API Handler on first use, so every AI module (Harrington AI,
 * Henderson AI, Archive AI, the 404 Game, the Cerebro Helper and Vecna) answers
 * immediately with no deployment step.
 *
 * This module is **server-only** — nothing under `src/lib` imports it, so the
 * values never enter the browser bundle. `aiPool.ts` reads it and writes the
 * keys into Convex, which is the only place the live pool lives afterwards.
 *
 * Rotation, pausing, revoking and deletion are all handled by the API Handler
 * mutations, not by editing this file. `POOL_SEED_VERSION` exists so a later
 * batch can be appended once without resurrecting keys the owner removed:
 * seeding only runs while the stored row is behind this version.
 */

/** Bumped only when a new batch of defaults should be merged in once. */
export const POOL_SEED_VERSION = 1;

/** The twenty-seven default OpenRouter credentials, in the order supplied. */
export const PRELOADED_OPENROUTER_KEYS: readonly string[] = [
  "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",
  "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",
  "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",
  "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",
  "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",
  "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",
  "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",
  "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",
  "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",
  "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",
  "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",
  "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",
  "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",
  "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",
  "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",
  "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",
  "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",
  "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",
  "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",
  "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",
  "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",
  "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",
  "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",
  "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",
  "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",
  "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",
  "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",
];

/** How many keys the pool ships with — shown in the Master UI. */
export const PRELOADED_POOL_SIZE = PRELOADED_OPENROUTER_KEYS.length;
