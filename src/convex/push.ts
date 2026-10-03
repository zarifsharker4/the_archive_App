import { v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import {
  action,
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { requireUser, isQuarantined } from "./util";

/**
 * Follow System + Web Push notification engine (Specification Section 6).
 *
 * Server side this module owns three things:
 *   1. who follows whom (the `follows` table itself lives in social.ts),
 *   2. the per-browser push subscriptions behind the Notification API,
 *   3. the fan-out that fires a push when a followed account drops a file.
 *
 * The actual VAPID-signed HTTP POST to the push service runs in a "use node"
 * action (web-push), because it needs Node crypto + outbound fetch.
 */

// ── VAPID keypair ──────────────────────────────────────────────────────────

/**
 * The deployment's VAPID public key (base64url applicationServerKey).
 *
 * This is an **action**, not a query/mutation: generating the P-256 keypair
 * needs cryptographic randomness, which Convex forbids inside queries and
 * mutations. Every later call short-circuits to a plain read.
 */
export const vapidPublicKey = action({
  args: {},
  handler: async (ctx): Promise<{ publicKey: string }> => {
    const existing = await ctx.runQuery(internal.push._vapidKeys, {});
    if (existing) return { publicKey: existing.publicKey };
    const publicKey = await ctx.runAction(internal.push._mintVapidKeys, {});
    return { publicKey };
  },
});

/** Mint and persist the VAPID keypair. Requires an action (uses crypto RNG). */
export const _mintVapidKeys = internalAction({
  args: {},
  handler: async (ctx): Promise<string> => {
    const existing = await ctx.runQuery(internal.push._vapidKeys, {});
    if (existing) return existing.publicKey;

    // RFC 8291 / RFC 8292: ECDSA P-256 keypair, PEM-encoded for web-push.
    const pair = (await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
    const publicKey = btoa(String.fromCharCode(...raw))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    const pkcs8 = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
    const privateKey = pem("PRIVATE KEY", new Uint8Array(pkcs8));

    await ctx.runMutation(internal.push._storeVapidKeys, { publicKey, privateKey });
    return publicKey;
  },
});

export const _storeVapidKeys = internalMutation({
  args: { publicKey: v.string(), privateKey: v.string() },
  handler: async (ctx, { publicKey, privateKey }): Promise<string> => {
    const existing = await ctx.db.query("pushVapidKeys").first();
    if (existing) return existing.publicKey;
    await ctx.db.insert("pushVapidKeys", { publicKey, privateKey, createdAt: Date.now() });
    return publicKey;
  },
});

function pem(label: string, bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  const b64 = btoa(bin).replace(/(.{64})/g, "$1\n");
  return `-----BEGIN ${label}-----\n${b64}\n-----END ${label}-----`;
}

// ── Subscriptions ──────────────────────────────────────────────────────────

/** Subscribe this browser. Idempotent per (user, endpoint). */
export const subscribe = mutation({
  args: {
    endpoint: v.string(),
    p256dh: v.string(),
    auth: v.string(),
    userAgent: v.optional(v.string()),
  },
  handler: async (ctx, { endpoint, p256dh, auth, userAgent }): Promise<{ ok: true }> => {
    const { userId, user } = await requireUser(ctx);
    const existing = await ctx.db
      .query("pushSubscriptions")
      .withIndex("by_endpoint", (q) => q.eq("endpoint", endpoint))
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, {
        userId,
        userTag: user.tag ?? "@anonymous",
        p256dh,
        auth,
        userAgent,
      });
      return { ok: true };
    }
    await ctx.db.insert("pushSubscriptions", {
      userId,
      userTag: user.tag ?? "@anonymous",
      endpoint,
      p256dh,
      auth,
      userAgent,
      createdAt: Date.now(),
    });
    return { ok: true };
  },
});

/** Unsubscribe (used when permission is revoked or a push service 410s). */
export const unsubscribe = mutation({
  args: { endpoint: v.string() },
  handler: async (ctx, { endpoint }): Promise<{ ok: true }> => {
    const existing = await ctx.db
      .query("pushSubscriptions")
      .withIndex("by_endpoint", (q) => q.eq("endpoint", endpoint))
      .first();
    if (existing) await ctx.db.delete(existing._id);
    return { ok: true };
  },
});

/** How many of this user's browsers are registered for push. */
export const subscriptionCount = query({
  args: {},
  handler: async (ctx): Promise<number> => {
    const { userId } = await requireUser(ctx);
    return (await ctx.db
      .query("pushSubscriptions")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect()).length;
  },
});

// ── Follow graph read models ───────────────────────────────────────────────

/** Everyone the caller follows — the source list for the Push settings UI. */
export const followingList = query({
  args: {},
  handler: async (ctx) => {
    const { userId } = await requireUser(ctx);
    const rows = await ctx.db
      .query("follows")
      .withIndex("by_follower", (q) => q.eq("followerId", userId))
      .collect();
    return rows
      .map((r) => ({ tag: r.followingTag, id: r.followingId as string, since: r.createdAt }))
      .sort((a, b) => b.since - a.since);
  },
});

export const followerList = query({
  args: { tag: v.string() },
  handler: async (ctx, { tag }) => {
    const target = await ctx.db
      .query("users")
      .withIndex("by_tag", (q) => q.eq("tag", tag))
      .first();
    if (!target || isQuarantined(target)) return [];
    const rows = await ctx.db
      .query("follows")
      .withIndex("by_following", (q) => q.eq("followingId", target._id))
      .collect();
    return rows.map((r) => ({ tag: r.followerTag, id: r.followerId as string, since: r.createdAt }));
  },
});

/** Internal: the VAPID keypair, read inside the Node fan-out action. */
export const _vapidKeys = internalQuery({
  args: {},
  handler: async (ctx): Promise<{ publicKey: string; privateKey: string } | null> => {
    const row = await ctx.db.query("pushVapidKeys").first();
    return row ? { publicKey: row.publicKey, privateKey: row.privateKey } : null;
  },
});

/** Internal: the follower ids of `ownerTag`, skipping anyone blocking either side. */
export const _followerTargets = internalQuery({
  args: { ownerTag: v.string() },
  handler: async (ctx, { ownerTag }): Promise<Id<"users">[]> => {
    const owner = await ctx.db
      .query("users")
      .withIndex("by_tag", (q) => q.eq("tag", ownerTag))
      .first();
    if (!owner) return [];
    const rows = await ctx.db
      .query("follows")
      .withIndex("by_following", (q) => q.eq("followingId", owner._id))
      .collect();
    const blocking = new Set<string>();
    for (const b of await ctx.db
      .query("blocks")
      .withIndex("by_blocker", (q) => q.eq("blockerId", owner._id))
      .collect()) {
      blocking.add(b.blockedId);
    }
    for (const b of await ctx.db
      .query("blocks")
      .withIndex("by_blocked", (q) => q.eq("blockedId", owner._id))
      .collect()) {
      blocking.add(b.blockerId);
    }
    // A quarantined follower must not be notified — their subscriptions may
    // still be on file precisely so the Master can restore them intact.
    const candidates = rows
      .map((r) => r.followerId)
      .filter((id) => !blocking.has(id));
    const resolved = await Promise.all(
      candidates.map((id) => ctx.db.get(id)),
    );
    return candidates.filter((_, i) => !isQuarantined(resolved[i]));
  },
});

/** Internal: every live push endpoint for the given users. */
export const _subscriptionsFor = internalQuery({
  args: { userIds: v.array(v.id("users")) },
  handler: async (ctx, { userIds }): Promise<Doc<"pushSubscriptions">[]> => {
    const out: Doc<"pushSubscriptions">[] = [];
    for (const userId of userIds) {
      out.push(
        ...(await ctx.db
          .query("pushSubscriptions")
          .withIndex("by_user", (q) => q.eq("userId", userId))
          .collect()),
      );
    }
    return out;
  },
});

/** Internal: drop endpoints the push service has told us are gone (404/410). */
export const _removeEndpoints = internalMutation({
  args: { endpoints: v.array(v.string()) },
  handler: async (ctx, { endpoints }): Promise<{ removed: number }> => {
    let removed = 0;
    for (const endpoint of endpoints) {
      const row = await ctx.db
        .query("pushSubscriptions")
        .withIndex("by_endpoint", (q) => q.eq("endpoint", endpoint))
        .first();
      if (row) {
        await ctx.db.delete(row._id);
        removed += 1;
      }
    }
    return { removed };
  },
});

/** Internal: stamp delivery time so the UI can show "last notified". */
export const _markNotified = internalMutation({
  args: { endpoints: v.array(v.string()) },
  handler: async (ctx, { endpoints }): Promise<null> => {
    for (const endpoint of endpoints) {
      const row = await ctx.db
        .query("pushSubscriptions")
        .withIndex("by_endpoint", (q) => q.eq("endpoint", endpoint))
        .first();
      if (row) await ctx.db.patch(row._id, { lastNotifiedAt: Date.now() });
    }
    return null;
  },
});

export interface DropNotification {
  title: string;
  body: string;
  /** In-app route the notification click resolves to. */
  url: string;
}

// The fan-out action itself lives in `push.node.ts` — it needs the Node
// runtime for web-push's crypto + outbound HTTP.