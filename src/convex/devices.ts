import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requireUser } from "./util";

/**
 * MULTI-DEVICE GUARD — the Demogorgon / Mind Flayer device list.
 *
 * Each signed-in device heartbeats one row under its own account. The client
 * shows the list (and the alert) only for Pro, Ultra, Co-Owner and Master
 * Owner tiers, but the rows are ordinary presence records: no location, no IP,
 * no content. Removing a row is a remote sign-out for that device — the device
 * sees its row gone on the next poll and clears its own session.
 *
 * Rows older than 45 days are pruned on the owner's next heartbeat, so the
 * table stays small without a scheduled function.
 */

const MAX_LABEL = 60;
const STALE_MS = 45 * 24 * 60 * 60 * 1000;

export interface DeviceRow {
  deviceId: string;
  label: string;
  platform: string;
  lastSeen: number;
  createdAt: number;
}

function clean(value: string, limit: number): string {
  return value.trim().replace(/\s+/g, " ").slice(0, limit);
}

export const heartbeat = mutation({
  args: {
    deviceId: v.string(),
    label: v.string(),
    platform: v.string(),
  },
  handler: async (ctx, { deviceId, label, platform }) => {
    const { userId } = await requireUser(ctx);
    const id = clean(deviceId, 64);
    if (!id) throw new Error("A device needs an id.");

    const rows = await ctx.db
      .query("devices")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    const now = Date.now();
    const existing = rows.find((row) => row.deviceId === id);
    if (existing) {
      await ctx.db.patch(existing._id, {
        label: clean(label, MAX_LABEL) || existing.label,
        platform: clean(platform, 24) || existing.platform,
        lastSeen: now,
      });
    } else {
      await ctx.db.insert("devices", {
        userId,
        deviceId: id,
        label: clean(label, MAX_LABEL) || "Unnamed device",
        platform: clean(platform, 24) || "web",
        lastSeen: now,
        createdAt: now,
      });
    }

    // Prune long-dead rows for this account only.
    for (const row of rows) {
      if (now - row.lastSeen > STALE_MS) await ctx.db.delete(row._id);
    }

    return { ok: true as const, activeDevices: rows.length + (existing ? 0 : 1) };
  },
});

export const list = query({
  args: {},
  handler: async (ctx): Promise<DeviceRow[]> => {
    const { userId } = await requireUser(ctx);
    const rows = await ctx.db
      .query("devices")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    return rows
      .map((row) => ({
        deviceId: row.deviceId,
        label: row.label,
        platform: row.platform,
        lastSeen: row.lastSeen,
        createdAt: row.createdAt,
      }))
      .sort((a, b) => b.lastSeen - a.lastSeen);
  },
});

/** Remote sign-out: drop another device's row. */
export const revoke = mutation({
  args: { deviceId: v.string() },
  handler: async (ctx, { deviceId }) => {
    const { userId } = await requireUser(ctx);
    const rows = await ctx.db
      .query("devices")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    const target = rows.find((row) => row.deviceId === clean(deviceId, 64));
    if (!target) return { removed: false };
    await ctx.db.delete(target._id);
    return { removed: true };
  },
});

/** Remote sign-out for every device except the caller's own. */
export const revokeOthers = mutation({
  args: { deviceId: v.string() },
  handler: async (ctx, { deviceId }) => {
    const { userId } = await requireUser(ctx);
    const keep = clean(deviceId, 64);
    const rows = await ctx.db
      .query("devices")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    let removed = 0;
    for (const row of rows) {
      if (row.deviceId === keep) continue;
      await ctx.db.delete(row._id);
      removed += 1;
    }
    return { removed };
  },
});
