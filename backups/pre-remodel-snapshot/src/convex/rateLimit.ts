import { v } from "convex/values";
import { internalMutation } from "./_generated/server";

/**
 * Fixed-window rate limiter.
 *
 * One row per limited key, reset in place when its window elapses. Used to
 * protect the endpoints that cost real money or fan out real mail (the SSE AI
 * proxy in `http.ts`, which spends the deployment's upstream API key).
 *
 * Deliberately **fail-open**: if the limiter itself misbehaves (a storage
 * hiccup, a malformed row), `consume` reports `allowed: true` rather than
 * throwing. A limiter that can 500 a request is a worse outage than the load it
 * was meant to absorb, so it may only ever *deny*, never break.
 */

export interface RateLimitOutcome {
  allowed: boolean;
  /** Requests left in the current window (0 once the limit is reached). */
  remaining: number;
  /** How long the caller should wait before retrying, in ms. */
  retryAfterMs: number;
}

export const consume = internalMutation({
  args: {
    key: v.string(),
    limit: v.number(),
    windowMs: v.number(),
  },
  handler: async (ctx, { key, limit, windowMs }): Promise<RateLimitOutcome> => {
    const allow = (remaining: number, retryAfterMs = 0): RateLimitOutcome => ({
      allowed: true,
      remaining,
      retryAfterMs,
    });

    try {
      const now = Date.now();
      const row = await ctx.db
        .query("rateLimits")
        .withIndex("by_key", (q) => q.eq("key", key))
        .first();

      if (!row || now - row.windowStart >= windowMs) {
        if (row) {
          await ctx.db.patch(row._id, { windowStart: now, count: 1 });
        } else {
          await ctx.db.insert("rateLimits", { key, windowStart: now, count: 1 });
        }
        return allow(Math.max(0, limit - 1));
      }

      if (row.count >= limit) {
        return {
          allowed: false,
          remaining: 0,
          retryAfterMs: Math.max(0, windowMs - (now - row.windowStart)),
        };
      }

      await ctx.db.patch(row._id, { count: row.count + 1 });
      return allow(Math.max(0, limit - row.count - 1));
    } catch {
      // Fail open — see the module note above.
      return allow(limit);
    }
  },
});
