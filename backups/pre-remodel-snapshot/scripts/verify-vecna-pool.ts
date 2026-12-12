/**
 * Pool + handler metadata verification (no deployment or network needed).
 *
 * Run with:  node --experimental-strip-types scripts/verify-vecna-pool.ts
 *
 * It checks the invariants the system-wide key pool depends on:
 *   • all 27 shipped keys are present, well formed and unique;
 *   • every handler option has metadata and a default configuration;
 *   • paused/revoked entries are never attemptable;
 *   • masked previews never expose a whole key;
 *   • pasted batches are parsed and de-duplicated.
 */
import assert from "node:assert/strict";
import {
  POOL_SEED_VERSION,
  PRELOADED_OPENROUTER_KEYS,
} from "../src/convex/openrouterPoolSeed.ts";
import {
  HANDLER_OPTIONS,
  OPTION_META,
  defaultHandlerConfig,
  isAttemptable,
  isPaused,
  isRevoked,
  maskKey,
  parseKeyList,
} from "../src/lib/api-handler-meta.ts";

let checks = 0;
function check(label: string, run: () => void) {
  run();
  checks += 1;
  console.log(`  ok  ${label}`);
}

console.log("verify:vecna-pool");

check("27 preloaded keys", () => {
  assert.equal(PRELOADED_OPENROUTER_KEYS.length, 27);
  assert.equal(POOL_SEED_VERSION, 1);
});

check("every key is a well-formed OpenRouter credential", () => {
  for (const key of PRELOADED_OPENROUTER_KEYS) {
    assert.match(key, /^sk-or-v1-[0-9a-f]{64}$/);
  }
});

check("keys are unique", () => {
  assert.equal(new Set(PRELOADED_OPENROUTER_KEYS).size, 27);
});

check("seven handler options, each described and configured", () => {
  assert.deepEqual(
    [...HANDLER_OPTIONS],
    ["henderson", "harrington", "archive", "game404", "cerebro", "vecna", "system"],
  );
  const config = defaultHandlerConfig(1);
  for (const option of HANDLER_OPTIONS) {
    assert.ok(OPTION_META[option].label.length > 0);
    assert.ok(OPTION_META[option].defaultModels.length > 0);
    assert.ok(Array.isArray(config[option].keys));
    assert.ok(config[option].models.length > 0);
  }
});

check("paused and revoked keys are skipped by every engine", () => {
  assert.equal(isAttemptable("active"), true);
  assert.equal(isAttemptable("rate_limited"), true);
  assert.equal(isAttemptable("paused"), false);
  assert.equal(isAttemptable("revoked"), false);
  assert.equal(isAttemptable("invalid"), false);
  assert.equal(isAttemptable("exhausted"), false);
  assert.equal(isPaused("paused"), true);
  assert.equal(isRevoked("revoked"), true);
});

check("masked previews match the required shape and hide the secret", () => {
  const key = PRELOADED_OPENROUTER_KEYS[0];
  const masked = maskKey(key);
  assert.equal(masked, `sk-or-v1-****…${key.slice(-4)}`);
  assert.ok(!masked.includes(key.slice(9, 40)));
});

check("pasted batches de-duplicate and normalise", () => {
  const parsed = parseKeyList(
    `${PRELOADED_OPENROUTER_KEYS[0]}\n"${PRELOADED_OPENROUTER_KEYS[1]}"\n${PRELOADED_OPENROUTER_KEYS[0]}, Bearer ${PRELOADED_OPENROUTER_KEYS[2]}`,
  );
  assert.deepEqual(parsed, [
    PRELOADED_OPENROUTER_KEYS[0],
    PRELOADED_OPENROUTER_KEYS[1],
    PRELOADED_OPENROUTER_KEYS[2],
  ]);
});

console.log(`\n${checks} checks passed.`);
