"use node";

import * as bcrypt from "bcryptjs";
import { v } from "convex/values";
import { internalAction } from "./_generated/server";

/**
 * PIN hashing for A_ccount — bcrypt only.
 *
 * bcrypt is a Node library (its salt generator reaches for `node:crypto`), so
 * this file is a `"use node"` module and everything in it is an action. The
 * rest of the A_ccount code stays in the default runtime and calls these two
 * actions; that is the only place a PIN is ever turned into bytes.
 *
 * Rules this module keeps:
 *   • `hashPin` returns `$2b$10$...` — the salt is inside the hash, a fresh
 *     one on every write, so rotating a PIN invalidates the old hash even when
 *     the same six digits are chosen again.
 *   • `comparePin` is constant-time inside bcrypt and returns a boolean only.
 *   • The plain PIN is an argument and never a return value; nothing here
 *     logs, stores or throws it back.
 */

/** bcrypt work factor. ~100 ms per check, which is the point. */
const ROUNDS = 10;

export const hashPin = internalAction({
  args: { pin: v.string() },
  handler: async (_ctx, { pin }): Promise<{ hash: string }> => {
    if (!/^\d{6}$/.test(pin)) {
      throw new Error("A PIN must be exactly six digits.");
    }
    return { hash: bcrypt.hashSync(pin, bcrypt.genSaltSync(ROUNDS)) };
  },
});

export const comparePin = internalAction({
  args: { pin: v.string(), hash: v.string() },
  handler: async (_ctx, { pin, hash }): Promise<{ ok: boolean }> => {
    if (!/^\d{6}$/.test(pin) || !hash) return { ok: false };
    try {
      return { ok: bcrypt.compareSync(pin, hash) };
    } catch {
      // A malformed or legacy hash can never match; it must not 500 the door.
      return { ok: false };
    }
  },
});
