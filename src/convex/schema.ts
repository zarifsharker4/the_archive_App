import { authTables } from "@convex-dev/auth/server";
import { defineSchema, defineTable } from "convex/server";
import { Infer, v } from "convex/values";

// default user roles. can add / remove based on the project as needed
export const ROLES = {
  ADMIN: "admin",
  USER: "user",
  MEMBER: "member",
} as const;

export const roleValidator = v.union(
  v.literal(ROLES.ADMIN),
  v.literal(ROLES.USER),
  v.literal(ROLES.MEMBER),
);
export type Role = Infer<typeof roleValidator>;

const attachment = v.object({
  fileName: v.string(),
  mime: v.string(),
  originalSize: v.number(),
  compressedSize: v.number(),
  // base64 JSZip payload — only embedded when it fits the relay cap
  payload: v.optional(v.string()),
  thumb: v.optional(v.string()),
  // `${salt}$${sha256(salt + pin)}` when the drop is PIN-locked
  pinHash: v.optional(v.string()),
  onDeviceOnly: v.boolean(),
});

const schema = defineSchema(
  {
    // default auth tables using convex auth.
    ...authTables, // do not remove or modify

    // the users table is the default users table that is brought in by the authTables
    users: defineTable({
      name: v.optional(v.string()), // name of the user. do not remove
      image: v.optional(v.string()), // image of the user. do not remove
      email: v.optional(v.string()), // email of the user. do not remove
      emailVerificationTime: v.optional(v.number()), // email verification time. do not remove
      isAnonymous: v.optional(v.boolean()), // is the user anonymous. do not remove

      role: v.optional(roleValidator), // role of the user. do not remove

      // The Archive identity
      tag: v.optional(v.string()), // custom handle, /^@[a-zA-Z_]+$/
      bio: v.optional(v.string()),
      // Pro mode: 4-digit PIN hash (`salt$sha256(salt+pin)`), set on first
      // Pro unlock via a one-time referral token from the owner.
      proPinHash: v.optional(v.string()),
      // Set the moment a single-use referral token is redeemed; the PIN is
      // then required before the Upside Down opens.
      proUnlocked: v.optional(v.boolean()),
    })
      .index("email", ["email"]) // index for the email. do not remove or modify
      .index("by_tag", ["tag"]),

    // Drop metadata. File bytes live in the uploader's local IndexedDB vault;
    // small compressed payloads are mirrored here so the global feed can
    // actually deliver them (relay cap enforced in posts.ts).
    posts: defineTable({
      ownerId: v.id("users"),
      ownerTag: v.string(),
      fileName: v.string(),
      mime: v.string(),
      caption: v.optional(v.string()),
      originalSize: v.number(),
      compressedSize: v.number(),
      thumb: v.optional(v.string()),
      payload: v.optional(v.string()),
      pinHash: v.optional(v.string()),
      // Personal Reserve (#pin): isolated to the owner's private vault,
      // shielded from the global feed and auto-purge.
      reserved: v.boolean(),
      onDeviceOnly: v.boolean(),
      createdAt: v.number(),
    })
      .index("by_created", ["createdAt"])
      .index("by_owner", ["ownerId", "createdAt"])
      .index("by_tag", ["ownerTag"]),

    // 1-on-1 DMs. threadKey = sorted `${idA}:${idB}`.
    messages: defineTable({
      threadKey: v.string(),
      fromId: v.id("users"),
      fromTag: v.string(),
      toId: v.id("users"),
      toTag: v.string(),
      body: v.optional(v.string()),
      attachment: v.optional(attachment),
      createdAt: v.number(),
      readAt: v.optional(v.number()),
    })
      .index("by_thread_time", ["threadKey", "createdAt"])
      .index("by_from_time", ["fromId", "createdAt"])
      .index("by_to_time", ["toId", "createdAt"]),

    follows: defineTable({
      followerId: v.id("users"),
      followerTag: v.string(),
      followingId: v.id("users"),
      followingTag: v.string(),
      createdAt: v.number(),
    })
      .index("by_follower", ["followerId"])
      .index("by_following", ["followingId"]),

    // Blocking hides the profile and blocks messages/drops in both directions.
    blocks: defineTable({
      blockerId: v.id("users"),
      blockerTag: v.string(),
      blockedId: v.id("users"),
      blockedTag: v.string(),
      createdAt: v.number(),
    })
      .index("by_blocker", ["blockerId"])
      .index("by_blocked", ["blockedId"]),

    // Restricting silences alerts and routes the sender's requests into a
    // hidden "filtered requests" tray for the restricter.
    restrictions: defineTable({
      restricterId: v.id("users"),
      restricterTag: v.string(),
      restrictedId: v.id("users"),
      restrictedTag: v.string(),
      createdAt: v.number(),
    })
      .index("by_restricter", ["restricterId"])
      .index("by_restricted", ["restrictedId"]),

    // Ghost Drops: anonymous messages sent via a public /ghost/:tag link.
    // No sender identity is stored — only a color seed for the share card.
    ghostMessages: defineTable({
      toId: v.id("users"),
      toTag: v.string(),
      body: v.optional(v.string()),
      attachment: v.optional(attachment),
      colorSeed: v.number(),
      opened: v.boolean(),
      createdAt: v.number(),
    }).index("by_to_time", ["toId", "createdAt"]),

    // One-time Pro referral tokens. Generated exclusively by the master
    // owner (@Zarif_Sarker); each token dies the moment it is redeemed.
    referrals: defineTable({
      token: v.string(),
      createdBy: v.id("users"),
      createdTag: v.string(),
      redeemedBy: v.optional(v.id("users")),
      redeemedTag: v.optional(v.string()),
      redeemedAt: v.optional(v.number()),
      createdAt: v.number(),
    })
      .index("by_token", ["token"])
      .index("by_creator", ["createdBy", "createdAt"]),

    // Community forum: open requests (text, persistent) and shared files
    // (Firebase Cloud Storage, hard 24h TTL purge).
    communityFiles: defineTable({
      ownerId: v.id("users"),
      ownerTag: v.string(),
      kind: v.union(v.literal("request"), v.literal("file")),
      title: v.string(),
      description: v.optional(v.string()),
      fileName: v.optional(v.string()),
      mime: v.optional(v.string()),
      size: v.optional(v.number()),
      storagePath: v.optional(v.string()),
      purgeAt: v.number(),
      purged: v.boolean(),
      downloads: v.number(),
      createdAt: v.number(),
    })
      .index("by_created", ["createdAt"])
      .index("by_owner", ["ownerId", "createdAt"])
      .index("by_purge", ["purgeAt"]),
  },
  {
    schemaValidation: false,
  },
);

export default schema;
