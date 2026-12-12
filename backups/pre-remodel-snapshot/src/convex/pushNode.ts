"use node";

import webpush from "web-push";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction } from "./_generated/server";

/**
 * Web Push fan-out (Specification Section 6), Node runtime.
 *
 * Fires when a followed account drops a file into The Archive: one VAPID-signed
 * notification per follower browser, e.g. "@someone dropped a new file:
 * app-v1.apk". Tapping it opens `/dashboard/drop/:id`, the drop detail view.
 *
 * This file carries the `"use node"` directive: web-push needs Node's crypto
 * and http stack, which the default runtime does not provide.
 */
export const notifyFollowersOfDrop = internalAction({
  args: { ownerTag: v.string(), fileName: v.string(), postId: v.string() },
  handler: async (ctx, { ownerTag, fileName, postId }): Promise<{ sent: number; failed: number }> => {
    const followers = await ctx.runQuery(internal.push._followerTargets, { ownerTag });
    if (followers.length === 0) return { sent: 0, failed: 0 };

    const subs = await ctx.runQuery(internal.push._subscriptionsFor, { userIds: followers });
    if (subs.length === 0) return { sent: 0, failed: 0 };

    const keys = await ctx.runQuery(internal.push._vapidKeys, {});
    if (!keys) return { sent: 0, failed: 0 };

    webpush.setVapidDetails(
      "mailto:owner@thearchive.app",
      keys.publicKey,
      keys.privateKey,
    );

    const payload = {
      title: `${ownerTag} dropped a new file`,
      body: fileName,
      url: `/dashboard/drop/${postId}`,
      tag: `drop-${postId}`,
    };

    const dead: string[] = [];
    const ok: string[] = [];
    let sent = 0;
    let failed = 0;

    await Promise.all(
      subs.map(async (sub: { endpoint: string; p256dh: string; auth: string }) => {
        try {
          await webpush.sendNotification(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            JSON.stringify(payload),
            { TTL: 60 * 60 * 24, urgency: "normal" },
          );
          sent += 1;
          ok.push(sub.endpoint);
        } catch (err) {
          failed += 1;
          const status = (err as { statusCode?: number }).statusCode;
          // 404/410 means the browser or push service dropped this
          // subscription for good — remove the row so we stop retrying.
          if (status === 404 || status === 410) dead.push(sub.endpoint);
        }
      }),
    );

    if (dead.length) await ctx.runMutation(internal.push._removeEndpoints, { endpoints: dead });
    if (ok.length) await ctx.runMutation(internal.push._markNotified, { endpoints: ok });
    return { sent, failed };
  },
});