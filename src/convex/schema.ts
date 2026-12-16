import { authTables } from "@convex-dev/auth/server";
import { defineSchema, defineTable } from "convex/server";
import { Infer, v } from "convex/values";
import { apiHandlerConfigValidator } from "./aiHandlerConfig";

// default user roles. can add / remove based on the project as needed
export const ROLES = {
  ADMIN: "admin",
  USER: "user",
  MEMBER: "member",
  /** Secondary Owner: may mint Pro referral links once unlocked by the Master. */
  SECONDARY_OWNER: "secondary_owner",
  /**
   * Dungeon Master. This is the explicit role written on the @Zarif_Sarker row;
   * server-side privileges are still resolved from the tag (`isOwner`) so a
   * stray role value can never grant access on its own.
   */
  MASTER_OWNER: "master_owner",
  /**
   * Demo guest role for presentation only. It does not grant privileged
   * server actions — it is used for UI badges and demo onboarding, not for
   * access control.
   */
  DEMO_GUEST: "standard_guest",
} as const;

export const roleValidator = v.union(
  v.literal(ROLES.ADMIN),
  v.literal(ROLES.USER),
  v.literal(ROLES.MEMBER),
  v.literal(ROLES.SECONDARY_OWNER),
  v.literal(ROLES.MASTER_OWNER),
  v.literal(ROLES.DEMO_GUEST),
);
export type Role = Infer<typeof roleValidator>;

const attachment = v.object({
  fileName: v.string(),
  mime: v.string(),
  originalSize: v.number(),
  compressedSize: v.number(),
  // Convex Storage id of the compressed bytes. When present, ANY device can
  // download the file cross-device (see `files.ts`) — no ownership check.
  storageId: v.optional(v.id("_storage")),
  // base64 JSZip payload — legacy fallback for tiny payloads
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
      // Temporary Master: a throwaway Master account from `/Dungeon_Master`.
      // It is swept exactly like a guest when its tab closes.
      isTempMaster: v.optional(v.boolean()),

      // ── Guest presence (see `convex/guestCleanup.ts`) ────────────────
      // Last heartbeat from a guest session. Guests never outlive the tab:
      // a session that stops beating for GUEST_TTL_MS is swept by the cron,
      // and `pagehide` asks for an immediate sweep. Verified accounts never
      // write this field, so they are never swept.
      lastSeenAt: v.optional(v.number()),

      role: v.optional(roleValidator), // role of the user. do not remove

      // The Archive identity
      tag: v.optional(v.string()), // custom handle, /^@[a-zA-Z0-9_]+$/
      bio: v.optional(v.string()),
      // Pro mode: 4-digit PIN hash (`salt$sha256(salt+pin)`), set on first
      // Pro unlock via a one-time referral token from the owner.
      proPinHash: v.optional(v.string()),
      // Set the moment a single-use referral token is redeemed; the PIN is
      // then required before the Upside Down opens.
      proUnlocked: v.optional(v.boolean()),
      // End of a time-limited Premium grant. A Daily / One-Time PIN sets this
      // to the end of the UTC day it was redeemed on. Absent on a permanent
      // One-Time Link grant, which never lapses.
      proExpiresAt: v.optional(v.number()),
      // Persisted Standard <-> Premium switch. Absent means Premium, so every
      // legacy Pro row keeps its access. A member who chooses Standard keeps
      // the grant but parks the Pro toolset until Premium is selected again.
      proMode: v.optional(v.union(v.literal("standard"), v.literal("premium"))),
      // What granted the live entitlement: a permanent link, a day-scoped PIN,
      // or Dungeon Master ownership. Presentation + audit only; every gate
      // reads `proUnlocked` / `proExpiresAt` / `proMode`.
      proSource: v.optional(v.string()),
      // Epoch ms the current grant was applied (distinct from row creation).
      proGrantedAt: v.optional(v.number()),

      // ── Plan tier (`free` | `pro` | `ultra`) ─────────────────────────
      // Written by a link-only invitation (or by Master Controls). Absent
      // means the plan is derived from the legacy Pro grant, so existing
      // accounts keep working without a migration. Dungeon Master and
      // Co-Owner rows ignore this field entirely: they resolve to `ultra`
      // with the zero-ad exemption from their identity, not from storage.
      adPlan: v.optional(
        v.union(v.literal("free"), v.literal("pro"), v.literal("ultra")),
      ),
      // How the plan was granted: `invite`, `master`, or absent.
      adPlanSource: v.optional(v.string()),
      adPlanGrantedAt: v.optional(v.number()),

      // ── Dual authentication: account login PIN ───────────────────────
      // A 4-digit PIN that is a full sign-in credential for this account
      // (email OTP OR this PIN, either grants complete access). Stored as
      // `salt$sha256(salt+pin)` — never plaintext at rest. Distinct from
      // `proPinHash` (Pro mode gate) and `dailyPinHash` (broadcast premium).
      loginPinHash: v.optional(v.string()),
      // Epoch ms the login PIN was last created or rotated.
      loginPinSetAt: v.optional(v.number()),
      // Indexed, unsalted digest of the 4-digit PIN (`util.pinLookup`).
      //
      // A salted hash cannot be searched (the salt differs per row), so PIN
      // sign-in used to scan 5,000 user rows on every attempt. This digest is
      // the same for a given PIN across all rows, which makes the lookup an
      // index hit; the salted `loginPinHash` still does the actual verification
      // and no secret is recovered from the digest alone.
      loginPinLookup: v.optional(v.string()),
      // ── Email + PIN + Secret Word sign-in (see `convex/emailPinAuth.ts`) ──
      // A single Secret Word (one word, never a sentence) that is required
      // together with the 4-digit login PIN when an account signs in with its
      // email address. Stored as `salt$sha256(salt+word)` exactly like
      // `loginPinHash`; the plaintext word never leaves the device.
      emailSecretHash: v.optional(v.string()),
      // Epoch ms the Secret Word was last created or rotated.
      emailSecretSetAt: v.optional(v.number()),
      // ── Daily rotating broadcast PIN (Section: Premium Access) ────────
      // The 4-digit PIN that rotates every 24h for mass sharing. Stored as
      // `salt$sha256(salt+pin)` — never plaintext at rest.
      dailyPinHash: v.optional(v.string()),
      // Epoch ms when the current daily PIN was last rotated. Drives the
      // rolling 24-hour expiry window on the owner dashboard.
      dailyPinLastRotated: v.optional(v.number()),

      // ── Tag-first email sign-in (see `convex/auth/tagAuth.ts`) ───────
      // A visitor signs in by typing their @tag first, then proving they can
      // read the account's inbox. The one-time 6-digit code is stored only as
      // `salt$sha256(salt+code)` — never in plaintext — with an absolute
      // expiry, so a leaked database row is not a usable credential.
      tagLoginCodeHash: v.optional(v.string()),
      tagLoginCodeExpiresAt: v.optional(v.number()),
      // Epoch ms the last tag sign-in code went out. Drives the resend
      // cooldown that stops the endpoint being used to mail-bomb an inbox.
      tagLoginCodeSentAt: v.optional(v.number()),

      // ── Master / Secondary Owner key material (Section 5 vault) ──────
      // Dungeon Master (@Zarif_Sarker) is granted these three 4-digit keys.
      // Only hashes are persisted; the vault re-derives the plaintext from
      // the operator's input at unlock time.
      isSecondaryOwner: v.optional(v.boolean()),
      // hash of the 4-digit "Hellfire Wipe PIN" (Section 3)
      hellfirePinHash: v.optional(v.string()),
      // hash of the 4-digit "Secondary Owner Creation PIN"
      secondaryOwnerPinHash: v.optional(v.string()),
      // hash of the 4-digit "Owner Access PIN" for secondary owners
      ownerAccessPinHash: v.optional(v.string()),
      // hash of the 4-digit "Master Pro Key" (grants the owner Pro tools)
      masterProKeyHash: v.optional(v.string()),
      // ── Dungeon Master system-wide API keys (Section: Global API Key Override) ──
      // The Dungeon Master (@Zarif_Sarker) can store system-wide API keys here.
      // All standard users and @Guest sessions route through these keys.
      // Stored as plaintext (encrypted at rest by Convex) — only the owner can read/write.
      openrouterApiKey: v.optional(v.string()),
      // Harrington AI's own master key (Gemini / Google AI Studio). Kept on a
      // separate field from `openrouterApiKey` because the two providers have
      // different endpoints, and surfaced only through Master-gated queries.
      harringtonApiKey: v.optional(v.string()),
      // Dedicated key for the messaging Grammar & Emotion Fixer. Optional: when
      // empty, the fixer falls back to the deployment's existing OpenRouter key
      // (see `convex/grammarFixer.ts`). A dedicated key keeps the fixer's spend
      // separable from the assistants without touching global configuration.
      grammarFixerApiKey: v.optional(v.string()),
      // ── Bring-your-own AI keys (see `convex/aiUserKeys.ts`) ──────────
      // A member's own per-assistant keys. When one is present it *replaces*
      // the system-wide key for that member's requests only. Never returned to
      // any client — `keyReport` exposes a mode plus a masked hint.
      aiKeys: v.optional(
        v.object({
          henderson: v.optional(v.string()),
          archive: v.optional(v.string()),
          gemini: v.optional(v.string()),
          harrington: v.optional(v.string()),
          // Cerebro Studio's copilot is OpenRouter-only (bring your own key).
          cerebro: v.optional(v.string()),
        }),
      ),
      // ── Universal, auto-detected AI key (see `aiUserKeys.ts`) ────────
      // One key pasted by the member, with the provider the server detected
      // from it. Replaces the old per-provider dropdown: the detected provider
      // and base URL are stored here so the right client is configured without
      // asking the user to choose. When the provider is OpenRouter or Google,
      // the key is also mirrored into `aiKeys` above so the assistants use it.
      aiKeyVault: v.optional(
        v.object({
          provider: v.string(),
          label: v.string(),
          baseUrl: v.string(),
          key: v.string(),
          verifiedAt: v.number(),
        }),
      ),
      // ── Quarantine (Co-Owner wipe / Master restore) ──────────────────
      // A quarantined account is signed out and invisible everywhere in the
      // app, but NOTHING is destroyed: the profile, credentials, artifacts and
      // social edges are all retained so the Dungeon Master can restore it whole.
      // An absolute purge (master, or self-delete) deletes the row outright
      // instead — see `hellfire.ts`.
      quarantined: v.optional(v.boolean()),
      quarantinedAt: v.optional(v.number()),
      quarantinedBy: v.optional(v.id("users")),
      quarantineReason: v.optional(v.string()),
      // When the owner revokes premium, the account is demoted and this timestamp
      // records when the revocation happened (for audit / UI purposes).
      premiumRevokedAt: v.optional(v.number()),

      // ── Reserved-but-unverified registration ─────────────────────────
      // A new account reserves its @tag and email when the sign-up screen
      // asks for the one-time code, so the handle is already committed and
      // unique before the visitor proves they own the inbox. The flag is
      // cleared when the code is verified. An abandoned reservation older than
      // 30 minutes stops blocking the handle (see `profile.tagAvailable`).
      registrationPending: v.optional(v.boolean()),

      // ── Z guide (see `convex/zGuide.ts`) ─────────────────────────────
      // The Settings on/off switch, stored on the account so it follows the
      // member to another device. Absent means on. The seen ids live in the
      // tiny `zGuideSeen` table below.
      zGuideEnabled: v.optional(v.boolean()),
    })
      .index("by_quarantined", ["quarantined"])
      .index("email", ["email"])
      .index("by_tag", ["tag"])
      .index("by_loginPinLookup", ["loginPinLookup"])
      // Guest presence sweep: anonymous rows, least-recently-seen first.
      .index("by_anonymous_lastSeen", ["isAnonymous", "lastSeenAt"]),

    // Community templates for Cerebro Studio.
    //
    // A template is the *structure* of an edit — tracks, timings, trims,
    // grades, matte and effect choices — never the media itself (a member's
    // footage stays on their device). The payload is serialised JSON so the
    // shape can evolve without a migration; the server validates its size and
    // top-level shape on write.
    cerebroTemplates: defineTable({
      name: v.string(),
      description: v.string(),
      authorId: v.id("users"),
      authorTag: v.string(),
      payload: v.string(),
      clipCount: v.number(),
      uses: v.number(),
      createdAt: v.number(),
    })
      .index("by_createdAt", ["createdAt"])
      .index("by_author", ["authorId", "createdAt"]),

    // Lighthouse beacon broadcast log.
    lighthouse: defineTable({
      message: v.string(),
      ownerId: v.id("users"),
      ownerTag: v.string(),
      createdAt: v.number(),
    }).index("by_owner", ["ownerId", "createdAt"]),

    // Drop metadata. File bytes live in the uploader's local IndexedDB vault;
    // small compressed payloads are mirrored here so the global feed can
    // actually deliver them (relay cap enforced in posts.ts).
    posts: defineTable({
      ownerId: v.id("users"),
      ownerTag: v.string(),
      fileName: v.string(),
      mime: v.string(),
      caption: v.optional(v.string()),
      /** Pure text post body (Feed text posts, no attachment). */
      text: v.optional(v.string()),
      originalSize: v.number(),
      compressedSize: v.number(),
      thumb: v.optional(v.string()),
      // Universal cross-device bytes: Convex Storage id of the compressed file.
      storageId: v.optional(v.id("_storage")),
      payload: v.optional(v.string()),
      pinHash: v.optional(v.string()),
      // Personal Reserve (#pin): isolated to the owner's private vault,
      // shielded from the global feed and auto-purge.
      reserved: v.boolean(),
      // Multi-tag association (lowercase, no `#`). One-tap filtering in the
      // archive grid matches on these, so a drop can live under several tags.
      tags: v.optional(v.array(v.string())),
      // Soft delete / Recycle Bin. A drop with `deletedAt` set stays fully
      // recoverable (bytes, versions and metadata intact) until the owner
      // restores it or purges it for good — it is simply hidden from every
      // feed/query. Absent = live.
      deletedAt: v.optional(v.number()),
      onDeviceOnly: v.boolean(),
      createdAt: v.number(),
    })
      .index("by_created", ["createdAt"])
      .index("by_owner", ["ownerId", "createdAt"])
      .index("by_owner_deleted", ["ownerId", "deletedAt", "createdAt"])
      .index("by_tag", ["ownerTag"]),

    // ── Version history (Module 2) ──────────────────────────────────────
    // Every edit to a drop's mutable metadata (caption, file name, tags,
    // privacy, PIN) snapshots the previous state here before the patch is
    // applied, so any prior revision can be rolled back. Bytes are not
    // duplicated: the snapshot carries a reference to the same storage id or
    // inline payload, which is immutable once uploaded.
    postVersions: defineTable({
      postId: v.id("posts"),
      ownerId: v.id("users"),
      // 1-based revision number of the *snapshot* (newest snapshot listed first)
      revision: v.number(),
      fileName: v.string(),
      mime: v.string(),
      caption: v.optional(v.string()),
      originalSize: v.number(),
      compressedSize: v.number(),
      thumb: v.optional(v.string()),
      storageId: v.optional(v.id("_storage")),
      payload: v.optional(v.string()),
      pinHash: v.optional(v.string()),
      reserved: v.boolean(),
      tags: v.optional(v.array(v.string())),
      onDeviceOnly: v.boolean(),
      /** Why the snapshot was taken (edit / rollback / restore). */
      reason: v.string(),
      createdAt: v.number(),
    })
      .index("by_post", ["postId", "createdAt"])
      .index("by_owner", ["ownerId", "createdAt"]),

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
      // Group DM thread this message belongs to (1:1 DMs leave it absent —
      // their `threadKey` already pairs the two members).
      groupId: v.optional(v.id("dmGroups")),
      // Soft delete: "Delete for Me" appends the caller here and hides the
      // message only for them. Everyone else still sees it.
      hiddenFor: v.optional(v.array(v.id("users"))),
    })
      .index("by_thread_time", ["threadKey", "createdAt"])
      .index("by_from_time", ["fromId", "createdAt"])
      .index("by_to_time", ["toId", "createdAt"])
      .index("by_group_time", ["groupId", "createdAt"]),

    // Hellfire groups: named conversations with multiple participants.
    //
    // Roles, in order: the Owner (creator) manages Admins and may hand the
    // group over; an Admin moderates members and messages like a WhatsApp
    // admin but can never appoint another Admin; everyone else is a member.
    dmGroups: defineTable({
      name: v.string(),
      ownerId: v.id("users"),
      ownerTag: v.string(),
      memberIds: v.array(v.id("users")),
      // Admins appointed by the Owner. Absent on rows created before roles
      // existed, which simply read as "owner plus members".
      adminIds: v.optional(v.array(v.id("users"))),
      lastAt: v.number(),
    })
      .index("by_last_at", ["lastAt"]),

    // Cerebro voice calls — signalling only. The audio is peer-to-peer;
    // these rows carry the SDP offer/answer and the trickled ICE candidates
    // that let the two browsers find each other (see `calls.ts`).
    calls: defineTable({
      callerId: v.id("users"),
      callerTag: v.string(),
      calleeId: v.id("users"),
      calleeTag: v.string(),
      // ringing → active → ended, or declined as a terminal outcome.
      status: v.string(),
      offerSdp: v.string(),
      answerSdp: v.optional(v.string()),
      ice: v.array(
        v.object({
          from: v.id("users"),
          candidate: v.string(),
          sdpMid: v.optional(v.string()),
          sdpMLineIndex: v.optional(v.number()),
        }),
      ),
      createdAt: v.number(),
      answeredAt: v.optional(v.number()),
      endedAt: v.optional(v.number()),
      endedBy: v.optional(v.id("users")),
    })
      .index("by_callee_status", ["calleeId", "status"])
      .index("by_caller_status", ["callerId", "status"]),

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

    // ── Z guide seen tips (see `zGuide.ts`) ────────────────────────────
    // One small row per (account, guide id) the account has dismissed. The
    // first visit to a screen inserts its id here; the switch lives on the
    // user row (`zGuideEnabled`). No content is stored, only the id.
    zGuideSeen: defineTable({
      userId: v.id("users"),
      guideId: v.string(),
      seenAt: v.number(),
    })
      .index("by_user_guide", ["userId", "guideId"])
      .index("by_user", ["userId"]),

    // Nina Project / Ghost Inbox preferences. One row per receiver so the
    // controls survive reloads, guest-session hand-offs and Single Session
    // Mode: the toggles are read from Convex, not from a browser-local flag.
    inboxSettings: defineTable({
      userId: v.id("users"),
      /** Accept anonymous drops at all (off = public /ghost links are refused). */
      acceptAnonymous: v.boolean(),
      /** Show a badge and keep incoming drops marked unread. */
      notifyOnMessage: v.boolean(),
      /** Open a delivered drop and it stops counting as new automatically. */
      autoMarkRead: v.boolean(),
      /** Hide already-opened drops from the inbox list. */
      hideSeen: v.boolean(),
      createdAt: v.number(),
      updatedAt: v.number(),
    }).index("by_user", ["userId"]),

    // Public guest drops: anonymous drops indexed by target tag with server-
    // side metadata + optional mirrored payload so ANY device can fetch and
    // download them cross-device without the receiver owning the tag.
    // See `guestDrops.ts`.
    guestDrops: defineTable({
      toTag: v.string(),
      body: v.optional(v.string()),
      attachment: v.optional(attachment),
      colorSeed: v.number(),
      createdAt: v.number(),
    }).index("by_tag", ["toTag"]),

    // One-time Pro referral tokens. Generated exclusively by the master
    // owner (@Zarif_Sarker); each token dies the moment it is redeemed.
    //
    // Legacy bulk-code fields, kept only so old rows still read. No code path
    // writes them any more: Pro access is a single-use, timed PIN or a single
    // referral link. `listProPins` filters legacy rows out.
    referrals: defineTable({
      token: v.string(),
      createdBy: v.id("users"),
      createdTag: v.string(),
      redeemedBy: v.optional(v.id("users")),
      redeemedTag: v.optional(v.string()),
      redeemedAt: v.optional(v.number()),
      createdAt: v.number(),
      isBatchCode: v.optional(v.boolean()),
      maxUses: v.optional(v.number()),
      useCount: v.optional(v.number()),
      redeemedByTags: v.optional(v.array(v.string())),
      // Daily-broadcast PIN variant: the 4-digit PIN string (plaintext, short-lived).
      // Rotation is driven by `users.dailyPinLastRotated` + the rolling 24h window.
      isDailyPin: v.optional(v.boolean()),
      dailyPin: v.optional(v.string()),
      // Absolute expiry for the daily PIN (rolling 24h from generation).
      expiresAt: v.optional(v.number()),
      // How long Premium lasts once this PIN is redeemed. Absent on referral
      // links, which grant permanent access.
      durationHours: v.optional(v.number()),
    })
      .index("by_token", ["token"])
      .index("by_creator", ["createdBy", "createdAt"])
      .index("by_daily_pin", ["dailyPin"]),

    // ── App logo (Master Controls) ──────────────────────────────────────
    // One row keyed `app.logo` pointing at the image a Dungeon Master uploaded
    // to Convex file storage. When the row (or its blob) is absent every
    // surface falls back to the bundled `public/the-archive-logo.svg`.
    branding: defineTable({
      key: v.string(),
      storageId: v.optional(v.id("_storage")),
      fileName: v.optional(v.string()),
      contentType: v.optional(v.string()),
      updatedAt: v.number(),
      updatedBy: v.optional(v.string()),
    }).index("by_key", ["key"]),

    // ── Global app settings (Master Controls) ───────────────────────────
    // Key/value rows for deployment-wide display switches the Dungeon Master
    // controls, e.g. the splash-screen fourth author credit. One row per key.
    appSettings: defineTable({
      key: v.string(),
      // True = paint the extra contributor credit line on the landing splash.
      showFourthAuthor: v.boolean(),
      // Display name of the fourth contributor (editable from Master Controls).
      fourthAuthor: v.string(),
      updatedAt: v.number(),
      updatedBy: v.optional(v.string()),
    }).index("by_key", ["key"]),

    // ── Beyond The Gate music master (Master Controls) ─────────────────
    // One optional row, keyed `beyond-the-gate.music`. The Dungeon Master
    // uploads the manifesto's background track here and the public
    // `/beyond-the-gate` page streams it from Convex Storage.
    gateMusic: defineTable({
      key: v.string(),
      storageId: v.id("_storage"),
      fileName: v.string(),
      mime: v.string(),
      bytes: v.number(),
      uploadedAt: v.number(),
      uploadedBy: v.optional(v.string()),
    }).index("by_key", ["key"]),

    // ── Beyond The Gate manifesto master (Master Controls) ─────────────
    // One optional row, keyed `beyond-the-gate.manifesto`. It holds the
    // editable manifesto copy plus the bottom slot's button/featured-ad
    // configuration. The public `/beyond-the-gate` page and The Grid's bottom
    // slot read it without a session; only a Dungeon Master can write it.
    gateManifesto: defineTable({
      key: v.string(),
      eyebrow: v.string(),
      title: v.string(),
      subtitle: v.string(),
      body: v.string(),
      closingLabel: v.string(),
      signature: v.string(),
      buttonEnabled: v.boolean(),
      buttonLabel: v.string(),
      buttonHref: v.string(),
      featuredAdEnabled: v.boolean(),
      adBadge: v.string(),
      adTitle: v.string(),
      adCopy: v.string(),
      adHref: v.string(),
      adCtaLabel: v.string(),
      updatedAt: v.number(),
      updatedBy: v.optional(v.string()),
    }).index("by_key", ["key"]),

    // ── Footer credits (Master Controls) ────────────────────────────────
    // The four author names printed at the bottom of the landing page. One
    // row, keyed `footer.credits`; only the Dungeon Master can write it.
    footerCredits: defineTable({
      key: v.string(),
      masterAuthor: v.string(),
      coAuthor1: v.string(),
      coAuthor2: v.string(),
      coAuthor3: v.string(),
      updatedAt: v.number(),
      updatedBy: v.optional(v.string()),
    }).index("by_key", ["key"]),

    // ── Web Push VAPID keys (Section 6) ─────────────────────────────────
    // Generated on first use and stored server-side so the deployment is
    // self-contained (no external secret to provision). Exactly one row.
    pushVapidKeys: defineTable({
      publicKey: v.string(), // base64url applicationServerKey
      privateKey: v.string(), // PEM PKCS#8
      createdAt: v.number(),
    }),

    // ── Web Push subscriptions (Section 6) ─────────────────────────────
    // One row per browser profile that granted notification permission.
    // `endpoint` is the FCM/Mozilla push service URL; it is unique per
    // browser and is removed automatically when the push service 410s.
    pushSubscriptions: defineTable({
      userId: v.id("users"),
      userTag: v.string(),
      endpoint: v.string(),
      p256dh: v.string(),
      auth: v.string(),
      userAgent: v.optional(v.string()),
      createdAt: v.number(),
      lastNotifiedAt: v.optional(v.number()),
    })
      .index("by_user", ["userId"])
      .index("by_endpoint", ["endpoint"]),

    // ── Burn Notes (Section 9) ──────────────────────────────────────────
    // Self-destruct on first read and/or after a hard 24h expiry.
    burnNotes: defineTable({
      ownerId: v.id("users"),
      ownerTag: v.string(),
      title: v.string(),
      body: v.string(),
      // burn on first read
      burnOnRead: v.boolean(),
      // hard expiry (createdAt + 24h); never extendable
      expiresAt: v.optional(v.number()),
      // tombstone after destruction — the row survives so a second reader
      // sees "this note burned" instead of "not found".
      destroyed: v.boolean(),
      destroyedAt: v.optional(v.number()),
      destroyedReason: v.optional(v.string()),
      readAt: v.optional(v.number()),
      readCount: v.number(),
      createdAt: v.number(),
    })
      .index("by_owner", ["ownerId", "createdAt"])
      .index("by_expiry", ["expiresAt"]),

    // ── Notebook (The Grid) ────────────────────────────────────────────
    // The free, everyone notebook that supersedes the hidden Voice
    // Notebook: plain written notes with optional voice dictation and a
    // System-Wide AI cleanup pass. Not gated by the Pro entitlement.
    notebooks: defineTable({
      ownerId: v.id("users"),
      ownerTag: v.string(),
      title: v.string(),
      body: v.string(),
      tags: v.array(v.string()),
      pinned: v.boolean(),
      /** Last dictation language used for this note, e.g. "bn-BD". */
      language: v.optional(v.string()),
      createdAt: v.number(),
      updatedAt: v.number(),
    }).index("by_owner", ["ownerId", "updatedAt"]),

    // ── Voice Notebook (Section 7) ─────────────────────────────────────
    // Legacy Pro-tier transcription surface; superseded on the Grid by
    // `notebooks`. The table and its module stay intact so no saved
    // transcript is lost.
    // ── Reserved: server-side coin mirror ──────────────────────────────────
    // The live economy is device-local (`src/lib/economy.ts`); these two tables
    // are kept so rows written by an earlier prototype are never dropped by a
    // schema push. Nothing in the app reads them today.
    economy: defineTable({
      ownerId: v.id("users"),
      coins: v.number(),
      adTokens: v.number(),
      streak: v.number(),
      longestStreak: v.number(),
      lastDailyClaim: v.optional(v.string()),
      lastMonthlyGift: v.optional(v.string()),
      aiLastCharged: v.optional(
        v.object({
          archive: v.optional(v.number()),
          henderson: v.optional(v.number()),
          harrington: v.optional(v.number()),
        }),
      ),
      updatedAt: v.number(),
    }).index("by_owner", ["ownerId"]),

    coinLedger: defineTable({
      ownerId: v.id("users"),
      amount: v.number(),
      kind: v.string(),
      note: v.optional(v.string()),
      createdAt: v.number(),
    }).index("by_owner", ["ownerId", "createdAt"]),

    // ── Dungeon Master Secret Daily PIN (see `dungeonMasterPin.ts`) ──────
    // One row for the deployment. The PIN protects `/dungeonmaster`; only the
    // salted hash and its length are stored, so it can be rotated but never
    // read back. Any characters are allowed (digits, punctuation, a phrase).
    dungeonMasterAccess: defineTable({
      key: v.string(),
      dailyPinHash: v.optional(v.string()),
      dailyPinLength: v.optional(v.number()),
      dailyPinSetAt: v.optional(v.number()),
      dailyPinSetBy: v.optional(v.string()),
      updatedAt: v.number(),
    }).index("by_key", ["key"]),

    voiceNotes: defineTable({
      ownerId: v.id("users"),
      ownerTag: v.string(),
      title: v.string(),
      transcript: v.string(),
      language: v.string(),
      durationMs: v.optional(v.number()),
      createdAt: v.number(),
    }).index("by_owner", ["ownerId", "createdAt"]),

    // Community forum: open requests (text, persistent) and shared files.
    //
    // File BYTES never leave the uploader's browser — they live in IndexedDB
    // under `storageKey`. Convex stores only the metadata, plus an optional
    // base64 `payload` for files small enough to be inlined so other devices
    // can fetch them directly (see MAX_INLINE_B64). Larger files are
    // explicitly on-device-only. Hard 24h TTL, uncapped-extendable.
    communityFiles: defineTable({
      ownerId: v.id("users"),
      ownerTag: v.string(),
      kind: v.union(v.literal("request"), v.literal("file")),
      title: v.string(),
      description: v.optional(v.string()),
      fileName: v.optional(v.string()),
      mime: v.optional(v.string()),
      size: v.optional(v.number()),
      /** Local IndexedDB key of the uploader's copy (a cache, not the source). */
      storageKey: v.optional(v.string()),
      /** Universal bytes: Convex Storage id, downloadable from any device. */
      storageId: v.optional(v.id("_storage")),
      /** Inlined base64 bytes, present only for small files. */
      payload: v.optional(v.string()),
      /** False when the bytes were too large to relay to other devices. */
      downloadable: v.optional(v.boolean()),
      purgeAt: v.number(),
      purged: v.boolean(),
      downloads: v.number(),
      createdAt: v.number(),
    })
      .index("by_created", ["createdAt"])
      .index("by_owner", ["ownerId", "createdAt"])
      .index("by_purge", ["purgeAt"])
      .index("by_storage", ["storageId"]),

    // Forums: multi-category community board with threaded replies, code
    // snippets, inline links and file attachments. Built on top of the same
    // local-first storage used by the community wall.
    forumCategories: defineTable({
      slug: v.string(),
      name: v.string(),
      description: v.optional(v.string()),
      order: v.number(),
      kind: v.union(v.literal("global"), v.literal("hawkins")),
    })
      .index("by_order", ["order"])
      .index("by_slug", ["slug"]),

    forumThreads: defineTable({
      ownerId: v.id("users"),
      ownerTag: v.string(),
      categorySlug: v.string(),
      title: v.string(),
      body: v.string(),
      /** Base64 inline bytes for small attachments (mirrors communityFiles payload). */
      payload: v.optional(v.string()),
      attachmentFileName: v.optional(v.string()),
      attachmentMime: v.optional(v.string()),
      locked: v.boolean(),
      createdAt: v.number(),
    })
      .index("by_category_created", ["categorySlug", "createdAt"])
      .index("by_owner", ["ownerId", "createdAt"])
      .index("by_created", ["createdAt"]),

    forumReplies: defineTable({
      threadId: v.id("forumThreads"),
      ownerId: v.id("users"),
      ownerTag: v.string(),
      body: v.string(),
      /** Optional reply to another reply (nested threads). */
      parentId: v.optional(v.id("forumReplies")),
      createdAt: v.number(),
    })
      .index("by_thread_created", ["threadId", "createdAt"])
      .index("by_owner", ["ownerId", "createdAt"]),

    // ── App file registry (access control for Convex Storage) ──────────
    // Every storage object that entered the app through an upload is recorded
    // here, with the account that uploaded it. `files.getUrl` / `getUrls`
    // resolve an object only when a row exists, so a bare storage id someone
    // pasted in from elsewhere is refused for anonymous visitors instead of
    // being an open read of anything the deployment stores. Rows are written
    // server-side from `sanitizeAttachment`, never from a client payload.
    files: defineTable({
      storageId: v.id("_storage"),
      /** Uploader, when the upload came from a signed-in session. */
      ownerId: v.optional(v.id("users")),
      createdAt: v.number(),
    })
      .index("by_storage", ["storageId"])
      .index("by_owner", ["ownerId"]),

    // Thursday exclusives: Thursday-local overlay state persisted so the
    // limited-edition features survive across page loads during the calendar
    // day, but reset automatically afterwards (see lib/thursday.ts).
    thursdayState: defineTable({
      /** The calendar-date flavor string, e.g. "2026-10-06". */
      date: v.string(),
      unlocked: v.boolean(),
      /** Seconds since epoch the overlay was first activated this day. */
      activatedAt: v.optional(v.number()),
    }).index("by_date", ["date"]),

    // Monotonic counters. Today this is only the guest-tag sequence, so every
    // guest entry gets the next `@guest_N` handle without scanning the whole
    // users table to find the highest number in use.
    counters: defineTable({
      name: v.string(),
      value: v.number(),
    }).index("by_name", ["name"]),

    // ── Tag-PIN association system (see `convex/tagPins.ts`) ────────────
    // A secret keypad registry: each row binds a short numeric PIN (“1”,
    // “0101”, …) to exactly one @tag. Inside a project (for example the Nina
    // Project reached through a Guest Account) anyone who types a bound PIN
    // into the keypad sees the tag it points at; typing an unbound PIN sees
    // nothing. The grid is global — one association per PIN — and it may only
    // be created/replaced/dropped by the owner of the bound tag or the Master
    // Owner (see `attachTagPin`). The PIN is stored as submitted plaintext:
    // it is a *retrieval handle* for a public reveal, not a credential —
    // nothing except the tag name is ever returned through it.
    tagPins: defineTable({
      /** The numeric PIN, normalized: digits only, leading zeros kept. */
      pin: v.string(),
      /** The @tag the PIN reveals, e.g. `@Zarif_Sarker`. */
      tag: v.string(),
      /** Who attached it — used for detach rights, never for lookup. */
      attachedBy: v.optional(v.id("users")),
      createdByOwner: v.optional(v.boolean()),
      createdAt: v.number(),
    })
      .index("by_pin", ["pin"])
      .index("by_tag", ["tag"])
      .index("by_attacher", ["attachedBy"]),

    // ── Cloud background-music masters (see `music.ts`) ────────────────
    // One row per curated catalogue id. The audio bytes live in Convex Storage;
    // the row only maps a stable track id ("kids", "eulogy", …) to the uploaded
    // file, so the frontend can stream or download the *real* track from the
    // cloud instead of guessing at a bucket path. Upload is Dungeon Master only.
    musicTracks: defineTable({
      /** Stable catalogue id from `src/lib/music-vault.ts`, or `custom-…`. */
      trackId: v.string(),
      storageId: v.id("_storage"),
      /** Exact byte length of the uploaded master. */
      bytes: v.number(),
      /** MIME type as reported at upload (audio/mpeg, audio/mp4, …). */
      mime: v.string(),
      uploadedAt: v.number(),
      uploadedBy: v.optional(v.id("users")),
      /** True for Dungeon Master-added tracks outside the fixed catalogue. */
      custom: v.optional(v.boolean()),
      /** Metadata carried by custom tracks so every client can render them. */
      title: v.optional(v.string()),
      artist: v.optional(v.string()),
      /** One of the four catalogue moods (see `MusicMood`). */
      mood: v.optional(v.string()),
      bpm: v.optional(v.number()),
      durationSec: v.optional(v.number()),
    }).index("by_track", ["trackId"]),

    // Dungeon Master edits and removals on TOP of the vault (see `music.ts`).
    //
    // The catalogue lives in the frontend registry and the uploaded bytes live
    // in `musicTracks`; folding edits into either would mean rewriting shipped
    // metadata or the master file itself. This table stores only the delta — a
    // renamed title, a corrected artist, a freeform description, or `removed`
    // for a track the Master deleted from the vault — so existing rows and
    // stored audio are never mutated by an edit.
    musicOverrides: defineTable({
      /** Catalogue id or `custom-…` id the override applies to. */
      trackId: v.string(),
      title: v.optional(v.string()),
      artist: v.optional(v.string()),
      /** Freeform liner notes shown on the card and in the player. */
      info: v.optional(v.string()),
      mood: v.optional(v.string()),
      bpm: v.optional(v.number()),
      durationSec: v.optional(v.number()),
      /** True once the Master removed the track from every client's vault. */
      removed: v.optional(v.boolean()),
      updatedAt: v.number(),
      updatedBy: v.optional(v.id("users")),
    }).index("by_track", ["trackId"]),

    // Dungeon Master theme renames (see `themeOverrides.ts`).
    //
    // The 30-theme registry is compiled into the bundle, so a rename is stored
    // here as a delta: the display label + tagline for one catalogue id. The
    // gallery merges the override over the shipped metadata, which makes a
    // rename instant everywhere with no code change and no rebuild. Palette and
    // CSS tokens are never touched by a rename.
    themeOverrides: defineTable({
      /** Catalogue id from `src/lib/themes.ts`. */
      themeId: v.string(),
      /** Display name shown on the gallery card and in the picker. */
      label: v.string(),
      /** Companion tagline under the name. */
      tagline: v.string(),
      updatedAt: v.number(),
      updatedBy: v.optional(v.string()),
    }).index("by_theme", ["themeId"]),

    // One-time e-mail codes for the passwordless "Use E-mail OTP" flow
    // (see `emailOtpAuth.ts` / `emailOtpSend.ts`).
    //
    // Sign-in is six digits mailed by the Archive's own Apps Script sender on
    // the dedicated e-mail account; opening a link is not part of the flow. The
    // code is stored only as `salt$sha256(salt+code)`, with an absolute expiry,
    // an attempt counter and a consumed stamp, so a row is never a usable
    // credential and a code can be spent exactly once. One live code per
    // address: issuing a new one retires the previous row.
    emailOtpCodes: defineTable({
      /** Normalised address the code was mailed to. */
      email: v.string(),
      /** Which sign-in screen asked for it (`signIn` / `signUp`). */
      mode: v.union(v.literal("signIn"), v.literal("signUp")),
      codeHash: v.string(),
      expiresAt: v.number(),
      attempts: v.number(),
      createdAt: v.number(),
      /** Set the moment the code is spent, superseded or retired. */
      consumedAt: v.optional(v.number()),
    }).index("by_email", ["email"]),

    // ── Master Owner API Handler (see `aiApiHandler.ts`) ────────────────
    // ONE row holds the five consolidated AI options — Henderson AI, Harrington
    // AI, Archive AI, 404 Game and System-Wide AI — each with an arbitrarily
    // long key list, a model list and its rotation cursors. `scope` is the
    // constant "global"; the index keeps the singleton lookup cheap.
    aiApiHandler: defineTable({
      scope: v.string(),
      options: apiHandlerConfigValidator,
      updatedAt: v.number(),
      updatedBy: v.optional(v.string()),
      /** Default-pool seed version already merged into `system.keys`. */
      seedVersion: v.optional(v.number()),
    }).index("by_scope", ["scope"]),

    // ── ElevenLabs voice (see `voiceControls.ts`) ───────────────────────
    // ONE row holds the System-Wide voice (key, voice id, model, delivery
    // settings) plus an override slot for each speaking assistant — Vecna, the
    // Morse Guide and the Chess Coach. An override is either `system` (inherit)
    // or `custom` (its own key and/or voice). Keys are write-only server values;
    // the dashboard only ever reads masked hints.
    voiceSettings: defineTable({
      key: v.string(),
      system: v.object({
        apiKey: v.optional(v.string()),
        voiceId: v.string(),
        modelId: v.string(),
        stability: v.number(),
        similarity: v.number(),
        speed: v.number(),
        enabled: v.boolean(),
      }),
      overrides: v.object({
        vecna: v.object({
          mode: v.union(v.literal("system"), v.literal("custom")),
          apiKey: v.optional(v.string()),
          voiceId: v.string(),
          modelId: v.string(),
          stability: v.number(),
          similarity: v.number(),
          speed: v.number(),
          enabled: v.boolean(),
        }),
        morse: v.object({
          mode: v.union(v.literal("system"), v.literal("custom")),
          apiKey: v.optional(v.string()),
          voiceId: v.string(),
          modelId: v.string(),
          stability: v.number(),
          similarity: v.number(),
          speed: v.number(),
          enabled: v.boolean(),
        }),
        chess: v.object({
          mode: v.union(v.literal("system"), v.literal("custom")),
          apiKey: v.optional(v.string()),
          voiceId: v.string(),
          modelId: v.string(),
          stability: v.number(),
          similarity: v.number(),
          speed: v.number(),
          enabled: v.boolean(),
        }),
      }),
      updatedAt: v.number(),
      updatedBy: v.optional(v.string()),
    }).index("by_key", ["key"]),

    // ── Passwordless Magic Link (see `magicLink.ts`) ─────────────────────
    // One live link per address. Only the SHA-256 digest of the token is
    // stored, with an absolute expiry and a single-use stamp, so a database
    // read can never yield a usable sign-in link.
    magicLinks: defineTable({
      email: v.string(),
      tokenHash: v.string(),
      mode: v.union(v.literal("signIn"), v.literal("signUp")),
      expiresAt: v.number(),
      attempts: v.number(),
      createdAt: v.number(),
      consumedAt: v.optional(v.number()),
      /** When the target account's e-mail was last proven. */
      verifiedAt: v.optional(v.number()),
    })
      .index("by_tokenHash", ["tokenHash"])
      .index("by_email", ["email"]),

    // ── Vecna (see `vecna.ts`) ───────────────────────────────────────────
    // The Master Owner's assistant switch, kept in its own row so toggling it
    // never touches the API Handler document.
    vecnaSettings: defineTable({
      key: v.string(),
      enabled: v.boolean(),
      updatedAt: v.number(),
      updatedBy: v.optional(v.string()),
      // Shared secret for the inbound Discord bridge (see `http.ts`). Stored
      // server-side and shown only to the Master Owner.
      bridgeToken: v.optional(v.string()),

      // ── Live Discord listener (see `discordBridge.ts`) ───────────────
      // The bot token is write-only: pasted once in Master Controls, then
      // read by the polling cron and never returned to a browser. The cursor
      // is the newest Discord message id already handled, so a restart never
      // re-answers old messages.
      botToken: v.optional(v.string()),
      channelId: v.optional(v.string()),
      cursor: v.optional(v.string()),
      lastPollAt: v.optional(v.number()),
      lastReplyAt: v.optional(v.number()),
      lastError: v.optional(v.string()),
      // Diagnostics the Vecna console reads: whether the last tick reached
      // Discord, the freshest human message the listener saw (so the owner can
      // tell "cron is alive, it read my Hi" from "nothing is polling"), and the
      // bot identity the token was proven against.
      lastPollOk: v.optional(v.boolean()),
      lastMessageAt: v.optional(v.number()),
      lastMessageText: v.optional(v.string()),
      botIdentity: v.optional(v.string()),
      // Why the last tick skipped a message (a bot echo, an already-answered
      // duplicate, a failed turn) and when the cursor was last audited against
      // the channel. With `cursor` these answer the only question that matters
      // when the channel goes quiet: did the poller see it, and what did it do?
      lastSkipReason: v.optional(v.string()),
      lastSkipAt: v.optional(v.number()),
      cursorCheckedAt: v.optional(v.number()),

      // ── External relay process health ────────────────────────────────
      // The optional long-running relay (scripts/discord-vecna-relay.mjs)
      // reports in every 20 seconds. This is liveness only: it lets Master
      // Controls say "the relay is online" or "the relay is stale" instead of
      // guessing, and the Convex poller keeps answering if the relay is gone.
      relayState: v.optional(v.string()),
      relayTransport: v.optional(v.string()),
      relaySession: v.optional(v.string()),
      relayConnectedAt: v.optional(v.number()),
      relayLastSeenAt: v.optional(v.number()),
      relayReconnects: v.optional(v.number()),
      relayRestarts: v.optional(v.number()),
      relayHost: v.optional(v.string()),
      relayVersion: v.optional(v.string()),
      relayLastError: v.optional(v.string()),
      relayVerified: v.optional(v.boolean()),

      // Safety budget for bridge turns that could not prove a shared key (see
      // `claimRelayTurnInternal`). A rolling hourly cap keeps a stale relay key
      // from silencing the channel while still bounding credit use.
      relayTurns: v.optional(v.number()),
      relayWindowAt: v.optional(v.number()),
    }).index("by_key", ["key"]),

    // One row per Discord message the bridge has already handled. The poller
    // and the optional external relay both check this, so an overlapping tick
    // (or both running at once) can never post the same reply twice.
    discordSeen: defineTable({
      messageId: v.string(),
      at: v.number(),
    })
      .index("by_messageId", ["messageId"])
      .index("by_at", ["at"]),

    // Vecna's conversational thread: chat from the app and from the Discord
    // bridge, kept so replies carry context and both surfaces show one thread.
    vecnaChat: defineTable({
      role: v.union(v.literal("owner"), v.literal("vecna")),
      text: v.string(),
      source: v.union(v.literal("app"), v.literal("discord")),
      // Media attached to a turn in the Grid's Vecna console. The bytes stay in
      // Convex Storage; this is the metadata both surfaces render.
      media: v.optional(
        v.object({
          mediaId: v.string(),
          fileName: v.string(),
          mime: v.string(),
          kind: v.string(),
          size: v.number(),
          analysis: v.optional(v.string()),
        }),
      ),
      createdAt: v.number(),
    }).index("by_createdAt", ["createdAt"]),

    // Uploads the Dungeon Master hands to Vecna inside The Grid. Each row points
    // at the original bytes in Convex Storage plus an optional compact preview
    // (a downscaled image, or one decoded video frame). The preview is what the
    // vision model inspects, which keeps analysis inside API size limits while
    // the original is what gets forwarded to Discord.
    vecnaMedia: defineTable({
      ownerId: v.id("users"),
      storageId: v.id("_storage"),
      previewStorageId: v.optional(v.id("_storage")),
      fileName: v.string(),
      mime: v.string(),
      kind: v.union(v.literal("image"), v.literal("video"), v.literal("file")),
      size: v.number(),
      analysis: v.optional(v.string()),
      analysisEngine: v.optional(v.string()),
      forwardedAt: v.optional(v.number()),
      createdAt: v.number(),
    })
      .index("by_owner", ["ownerId", "createdAt"])
      .index("by_createdAt", ["createdAt"]),

    // One row per parsed command. Items are allow-listed operational actions;
    // `status` is the plan's lifecycle and each item is executed only after its
    // own explicit confirmation, so this table is also the audit trail.
    vecnaPlans: defineTable({
      ownerId: v.id("users"),
      text: v.string(),
      summary: v.string(),
      items: v.array(
        v.object({
          id: v.string(),
          action: v.string(),
          label: v.string(),
          target: v.optional(v.string()),
          impact: v.string(),
          payload: v.optional(v.string()),
          status: v.union(
            v.literal("pending"),
            v.literal("done"),
            v.literal("cancelled"),
            v.literal("failed"),
          ),
          result: v.optional(v.string()),
        }),
      ),
      status: v.union(
        v.literal("pending"),
        v.literal("done"),
        v.literal("cancelled"),
      ),
      createdAt: v.number(),
      updatedAt: v.number(),
    }).index("by_owner", ["ownerId"]),

    // Operational flags Vecna is allowed to set (maintenance mode, notices).
    vecnaFlags: defineTable({
      key: v.string(),
      value: v.string(),
      updatedAt: v.number(),
      updatedBy: v.optional(v.string()),
    }).index("by_key", ["key"]),

    // ── Ad Studio (see `monetization.ts`) ────────────────────────────────
    // One row, keyed `global`, holds every ad mode, code snippet, placement
    // and daily-cap value the Master Owner edits in Master Controls. Nothing
    // in the app invents an ad config: the UI reads this row (or the shipped
    // defaults when it is absent) and the build-time VITE_* values only fill
    // fields the owner left empty.
    adConfig: defineTable({
      key: v.string(),
      globalMode: v.string(),
      adsenseClient: v.string(),
      adsenseSlotBanner: v.string(),
      adsenseSlotManifesto: v.string(),
      adsenseSlotVideoExport: v.string(),
      adsenseSlotFileVault: v.string(),
      admobAppId: v.string(),
      admobBannerId: v.string(),
      admobInterstitialId: v.string(),
      customScriptUrl: v.string(),
      freeDailyCap: v.number(),
      proDailyCap: v.number(),
      ultraDailyCap: v.number(),
      proDailySkips: v.number(),
      ultraDailySkips: v.number(),
      placements: v.array(
        v.object({
          slot: v.string(),
          enabled: v.boolean(),
          mode: v.string(),
          code: v.string(),
          headline: v.string(),
          body: v.string(),
          ctaLabel: v.string(),
          ctaHref: v.string(),
        }),
      ),
      updatedAt: v.number(),
      updatedBy: v.optional(v.string()),
    }).index("by_key", ["key"]),

    // Per-account, per-UTC-day ad counters. The row is reset in place when the
    // day key changes, so a tier can never carry yesterday's impressions into
    // today and the table stays one row per account.
    adUserState: defineTable({
      userId: v.id("users"),
      /** `YYYY-MM-DD` in UTC. */
      dayKey: v.string(),
      adsShown: v.number(),
      skipsUsed: v.number(),
      /**
       * Earned 60-second bypass credits. Unlike the two counters above this is a
       * wallet, not a daily budget: it survives the UTC day rollover and is only
       * spent by the Free tier's Cerebro gate.
       */
      bypassCredits: v.optional(v.number()),
      /** `YYYY-MM-DD` of the last daily bypass claim, so it pays once a day. */
      lastBypassClaim: v.optional(v.string()),
      updatedAt: v.number(),
    }).index("by_userId", ["userId"]),

    // Recent AI failures for Master Controls ("why did this fail"). Only the
    // diagnostic line is stored — never a key, a prompt or a reply — and the
    // rows are pruned to the newest sixty on every write.
    aiFailureLog: defineTable({
      provider: v.string(),
      status: v.number(),
      reason: v.string(),
      keyLabel: v.optional(v.string()),
      option: v.optional(v.string()),
      /** "chat" (buffered action) or "stream" (/ai/stream). */
      surface: v.string(),
      at: v.number(),
    }).index("by_at", ["at"]),

    // Link-only invitations (no PIN anywhere). A token grants its plan the
    // moment an account opens it; `maxUses` bounds a shareable link, and the
    // owner can revoke it from Master Controls at any time.
    adInvites: defineTable({
      token: v.string(),
      /**
       * What redeeming the link grants:
       *   `none`     — plain invitation, no tier change and no coin bonus;
       *   `standard` — Free tier on sign-up (no special grant);
       *   `pro` / `ultra` — the paid tiers;
       *   `coowner`  — Co-Owner (secondary owner role, always Ultra + ad-free).
       */
      plan: v.union(
        v.literal("none"),
        v.literal("standard"),
        v.literal("pro"),
        v.literal("ultra"),
        v.literal("coowner"),
      ),
      /** Optional free Archive Coins granted on redemption (device-local). */
      coinBonus: v.optional(v.number()),
      label: v.string(),
      maxUses: v.number(),
      uses: v.number(),
      revoked: v.boolean(),
      createdAt: v.number(),
      createdBy: v.optional(v.string()),
      lastRedeemedAt: v.optional(v.number()),
      lastRedeemedBy: v.optional(v.string()),
      /** "link" (default) or "pin" — PIN grants still live in this table. */
      kind: v.optional(v.string()),
      /** Four-digit redeemable PIN, present only for `kind: "pin"` rows. */
      pin: v.optional(v.string()),
    })
      .index("by_token", ["token"])
      .index("by_pin", ["pin"])
      .index("by_createdAt", ["createdAt"]),

    // ── Hawkins Archive (see convex/books.ts) ───────────────────────────────
    // One row per published book. The file itself lives in Convex Storage and
    // the reading gate is the 5-coin daily pass, so the row carries metadata
    // only. `mime` and `bytes` come from Convex's own storage metadata.
    books: defineTable({
      storageId: v.id("_storage"),
      title: v.string(),
      author: v.string(),
      description: v.optional(v.string()),
      fileName: v.string(),
      mime: v.string(),
      bytes: v.number(),
      uploadedById: v.id("users"),
      uploadedByTag: v.string(),
      createdAt: v.number(),
    }).index("by_createdAt", ["createdAt"]),

    // ── Multi-device guard (see convex/devices.ts) ─────────────────────────
    // One presence row per signed-in device. No location, no IP, no content.
    // Deleting a row is a remote sign-out for that device.
    devices: defineTable({
      userId: v.id("users"),
      deviceId: v.string(),
      label: v.string(),
      platform: v.string(),
      lastSeen: v.number(),
      createdAt: v.number(),
    })
      .index("by_user", ["userId"])
      .index("by_user_device", ["userId", "deviceId"]),

    // ── Vecna001 parked assistant (see `convex/vecna001.ts`) ───────────
    // The remodeled OpenUltron module ships dormant. Only its API key is
    // manageable here, so the Dungeon Master can clear or restore the default
    // without mounting or starting the assistant. One row, key `vecna001`.
    vecna001Settings: defineTable({
      key: v.string(),
      apiKey: v.optional(v.string()),
      /** True once the owner cleared the default key. */
      keyCleared: v.boolean(),
      /**
       * The managed test key pool. Absent or empty means the shipped pair in
       * `vecna001/config.ts` is used. Disabled keys stay in the vault.
       */
      testKeys: v.optional(
        v.array(
          v.object({
            id: v.string(),
            label: v.string(),
            value: v.string(),
            enabled: v.boolean(),
            addedAt: v.number(),
          }),
        ),
      ),
      /** Explicit grants recorded from the Master Controls test bench. */
      permissions: v.optional(
        v.object({
          mail: v.boolean(),
          notes: v.boolean(),
          files: v.boolean(),
          browser: v.boolean(),
          system: v.boolean(),
          network: v.boolean(),
          knowledge: v.boolean(),
          media: v.boolean(),
          agents: v.boolean(),
          automation: v.boolean(),
        }),
      ),
      updatedAt: v.number(),
      updatedBy: v.optional(v.string()),
    }).index("by_key", ["key"]),

    // Fixed-window rate limiter (see `rateLimit.ts`). One row per limited key,
    // reset in place when its window elapses, so the table stays as small as
    // the number of distinct subjects hitting a limited endpoint.
    rateLimits: defineTable({
      key: v.string(),
      /** Start of the current window (ms epoch). */
      windowStart: v.number(),
      /** Requests seen in the current window. */
      count: v.number(),
    }).index("by_key", ["key"]),

    // ── Vecna link (see `convex/vecnaLink.ts`) ────────────────────────────
    // One row per connection between the Vecna Android app and one Archive
    // account. Only the SHA-256 digest of the token is stored: the plaintext
    // is returned once at creation and is never written or logged again.
    vecnaLinks: defineTable({
      userId: v.id("users"),
      tag: v.string(),
      role: v.union(v.literal("dungeon_master"), v.literal("master")),
      label: v.string(),
      tokenHash: v.string(),
      /** Last four characters, for the card. Never enough to use the token. */
      tokenHint: v.string(),
      createdAt: v.number(),
      createdByTag: v.string(),
      lastUsedAt: v.optional(v.number()),
      requestCount: v.optional(v.number()),
      revokedAt: v.optional(v.number()),
      revokedByTag: v.optional(v.string()),
    })
      .index("by_user", ["userId", "createdAt"])
      .index("by_hash", ["tokenHash"])
      .index("by_createdAt", ["createdAt"]),

    // Outside-world actions a `master` link asks for. The Dungeon Master grants
    // or denies the row, then the call it authorises consumes it once.
    vecnaApprovals: defineTable({
      linkId: v.id("vecnaLinks"),
      userId: v.id("users"),
      tag: v.string(),
      action: v.string(),
      summary: v.string(),
      status: v.union(
        v.literal("pending"),
        v.literal("granted"),
        v.literal("denied"),
        v.literal("used"),
      ),
      createdAt: v.number(),
      decidedAt: v.optional(v.number()),
      decidedByTag: v.optional(v.string()),
      /** When true the grant is spent by the first consume and never reused. */
      singleUse: v.optional(v.boolean()),
    })
      .index("by_status", ["status", "createdAt"])
      .index("by_link", ["linkId", "createdAt"]),

    // ── A_ccount (see `convex/accountAuth.ts`) ────────────────────────────
    // One master login record shared by every app the owner ships. The
    // Archive is the only app that creates one; other apps only sign in with
    // it. Keyed by the canonical email, so a person has exactly one A_ccount.
    accounts: defineTable({
      email: v.string(),
      // bcrypt hash of the 6-digit PIN (`salt$2b$...`). Absent until the
      // mandatory PIN screen has been completed. Never plaintext anywhere.
      pinHash: v.optional(v.string()),
      pinSetAt: v.optional(v.number()),
      // Failed PIN attempts since the last success, plus the end of a lockout.
      pinFailedAttempts: v.optional(v.number()),
      pinLockedUntil: v.optional(v.number()),
      createdAt: v.number(),
      lastSignInAt: v.optional(v.number()),
      disabled: v.optional(v.boolean()),
      // The Archive's own account for this A_ccount. A different app keeps a
      // different link (Vecna's account lives on the phone), so this field is
      // the per-app account, never the identity itself.
      archiveUserId: v.optional(v.id("users")),
    })
      .index("by_email", ["email"])
      .index("by_createdAt", ["createdAt"]),

    // An A_ccount can prove itself with Google, GitHub, an emailed code or a
    // PIN. Each proof is one row; `provider: "archive"`/`"vecna"` rows are the
    // per-app account links, so one A_ccount opens every app while each app
    // keeps its own account and data.
    accountIdentities: defineTable({
      accountId: v.id("accounts"),
      provider: v.union(
        v.literal("google"),
        v.literal("github"),
        v.literal("email"),
        v.literal("pin"),
        v.literal("archive"),
        v.literal("vecna"),
      ),
      // Provider subject (OAuth id), the email, or an Archive user id.
      subject: v.string(),
      email: v.optional(v.string()),
      linkedAt: v.number(),
    })
      .index("by_provider_subject", ["provider", "subject"])
      .index("by_account", ["accountId"]),

    // Bearer tokens handed to another app (Vecna) after an email + PIN
    // sign-in. Only the SHA-256 digest is stored; the plaintext is returned
    // once and never written or logged.
    accountSessions: defineTable({
      accountId: v.id("accounts"),
      tokenHash: v.string(),
      app: v.string(),
      createdAt: v.number(),
      expiresAt: v.number(),
      lastUsedAt: v.optional(v.number()),
      revokedAt: v.optional(v.number()),
    })
      .index("by_hash", ["tokenHash"])
      .index("by_account", ["accountId", "createdAt"]),
    // ── Vecna brain keys (owner's API keys, used by the linked phone) ──────
    // Stored encrypted at rest. Only the masked label and metadata leave the
    // server for a browser; the raw key is returned only to a linked device
    // through the token-checked endpoint.
    vecnaBrainKeys: defineTable({
      provider: v.string(),
      model: v.string(),
      models: v.array(v.string()),
      maskedLabel: v.string(),
      /** AES-GCM sealed key: { iv, ct } as base64. */
      sealedKey: v.string(),
      status: v.union(
        v.literal("untested"),
        v.literal("working"),
        v.literal("failed"),
      ),
      failureReason: v.optional(v.string()),
      lastUsedAt: v.optional(v.number()),
      createdAt: v.number(),
      createdByTag: v.string(),
    })
      .index("by_createdAt", ["createdAt"]),

    // Short audit trail of every capability decision (time, capability, who, result).
    vecnaAudit: defineTable({
      capability: v.string(),
      who: v.string(),
      result: v.string(),
      detail: v.optional(v.string()),
      createdAt: v.number(),
    })
      .index("by_createdAt", ["createdAt"]),

  },
  {
    schemaValidation: false,
  },
);

export default schema;
