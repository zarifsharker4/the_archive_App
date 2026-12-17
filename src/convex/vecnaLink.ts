import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import {
  httpAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { sendDiscord } from "./archiveGateway";
import { siteOrigin } from "./discordBridge";
import { isOwnerTag, normalizeTag, tagLookupKeys } from "./util";

/**
 * VECNA LINK — the server side of the Vecna Android app.
 *
 * Vecna is a private phone assistant (repo `zarifsharker4/vecna`, package
 * `com.zarifsharker.vecna`). Only the Dungeon Master and one Master use it. The
 * phone holds the model keys and does the thinking; this module is the whole
 * bridge between that phone and The Archive:
 *
 *   POST /vecna/link   { op: "sendMessage" | "recent" | "discordPost" | ... }
 *
 * Rules this file keeps:
 *   • Every call needs a per-account link token. No token, a wrong token or a
 *     revoked token is refused with JSON and changes nothing (fails closed).
 *   • Only the SHA-256 digest of the token is stored. The plaintext is returned
 *     once, to the Dungeon Master, at creation time. Nothing here logs a token.
 *   • Dungeon Master has full access. A Master link can chat and read, and every
 *     capability that touches the outside world asks the Dungeon Master first.
 *   • No model-provider key is read, stored or returned here. Those keys are the
 *     user's own and stay on the phone.
 *   • The Discord bridge is used read-only: `sendDiscord` posts exactly as the
 *     bridge already posts. No bridge token, channel or function is changed.
 */

/** The public path the phone calls. */
export const LINK_PATH = "/vecna/link";

/** Full URL of the endpoint, resolved from the deployment's own site URL. */
export function linkEndpoint(): string {
  return `${siteOrigin()}${LINK_PATH}`;
}

const TOKEN_PREFIX = "vc_";
const MAX_CONTENT = 2000;
const MAX_RECENT = 30;
/** How long a granted approval may be used before it must be asked for again. */
const APPROVAL_TTL_MS = 10 * 60 * 1000;

/** The Archive chat Vecna writes into is the shared `vecnaChat` thread. */
const CHAT_SOURCE = "app" as const;

export type VecnaRole = "dungeon_master" | "master";

type LinkRow = {
  _id: Id<"vecnaLinks">;
  userId: Id<"users">;
  tag: string;
  role: VecnaRole;
  label: string;
  tokenHint: string;
  createdByTag?: string;
  createdAt: number;
  lastUsedAt?: number;
  requestCount?: number;
  revokedAt?: number;
};

// ── Tokens ──────────────────────────────────────────────────────────────────

/** SHA-256 as lowercase hex. Only this digest is ever stored. */
async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * A new link token: `vc_` plus 32 random bytes in hex.
 *
 * 256 bits from the platform CSPRNG. It is shown once in Master Controls and
 * then only its digest exists, so a leaked database row is not a credential.
 */
function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return (
    TOKEN_PREFIX +
    Array.from(bytes)
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("")
  );
}

// ── Owner gate ──────────────────────────────────────────────────────────────

/**
 * The Dungeon Master, or null. Every management function goes through this, so
 * a guest — or any ordinary member — cannot read or create a token.
 */
async function ownerContext(ctx: QueryCtx | MutationCtx) {
  const userId = await getAuthUserId(ctx);
  if (!userId) return null;
  const user = await ctx.db.get(userId);
  if (!user || !isOwnerTag(user.tag)) return null;
  return { userId, user };
}

/** Resolve an @tag to its account through the indexed spellings only. */
async function findUserByTag(ctx: QueryCtx | MutationCtx, tag: string) {
  for (const key of tagLookupKeys(tag)) {
    const user = await ctx.db
      .query("users")
      .withIndex("by_tag", (q) => q.eq("tag", key))
      .first();
    if (user) return user;
  }
  return null;
}

// ── Master Controls ─────────────────────────────────────────────────────────

/**
 * Everything the Vecna card shows: live links, revoked history and any pending
 * permission requests. Owner-only, and it never returns a token — only the last
 * four characters of one.
 */
export const state = query({
  args: {},
  handler: async (ctx) => {
    const denied = {
      allowed: false as const,
      endpoint: linkEndpoint(),
      links: [] as {
        id: string;
        tag: string;
        role: VecnaRole;
        label: string;
        tokenHint: string;
        createdAt: number;
        lastUsedAt: number | null;
        requestCount: number;
        revokedAt: number | null;
      }[],
      pending: [] as {
        id: string;
        tag: string;
        action: string;
        summary: string;
        createdAt: number;
      }[],
    };

    const owner = await ownerContext(ctx);
    if (!owner) return denied;

    const rows = (await ctx.db
      .query("vecnaLinks")
      .withIndex("by_createdAt")
      .order("desc")
      .take(25)) as LinkRow[];
    const approvals = await ctx.db
      .query("vecnaApprovals")
      .withIndex("by_status", (q) => q.eq("status", "pending"))
      .order("desc")
      .take(10);

    return {
      allowed: true as const,
      endpoint: linkEndpoint(),
      links: rows.map((row) => ({
        id: row._id as unknown as string,
        tag: row.tag,
        role: row.role,
        label: row.label,
        tokenHint: row.tokenHint,
        createdAt: row.createdAt,
        lastUsedAt: row.lastUsedAt ?? null,
        requestCount: row.requestCount ?? 0,
        revokedAt: row.revokedAt ?? null,
      })),
      pending: approvals.map((row) => ({
        id: row._id as unknown as string,
        tag: row.tag,
        action: row.action,
        summary: row.summary,
        createdAt: row.createdAt,
      })),
    };
  },
});

/**
 * Create or rotate the link for one account.
 *
 * The plaintext token is in this response and nowhere else. Creating a link for
 * an account that already has one revokes the old row first, so a lost phone
 * cannot keep talking: one live token per account.
 */
export const createLink = mutation({
  args: { tag: v.string(), label: v.optional(v.string()) },
  handler: async (ctx, { tag, label }) => {
    const owner = await ownerContext(ctx);
    if (!owner) {
      throw new ConvexError(
        "Only the Dungeon Master can create a Vecna link token.",
      );
    }

    const target = await findUserByTag(ctx, normalizeTag(tag) || tag);
    if (!target) {
      throw new ConvexError(
        `No account has the tag ${normalizeTag(tag) || "(empty)"}. Create the account first, then link it.`,
      );
    }

    const now = Date.now();
    const existing = (await ctx.db
      .query("vecnaLinks")
      .withIndex("by_user", (q) => q.eq("userId", target._id))
      .take(20)) as LinkRow[];
    for (const row of existing) {
      // A_ccount sign-ins own their own link row; creating a manual token must
      // not silently unlink a phone that is already signed in with its PIN.
      if (!row.revokedAt && row.createdByTag !== "A_ccount") {
        await ctx.db.patch(row._id, {
          revokedAt: now,
          revokedByTag: owner.user.tag ?? "@owner",
        });
      }
    }

    const token = randomToken();
    const role: VecnaRole = isOwnerTag(target.tag) ? "dungeon_master" : "master";
    const linkId = await ctx.db.insert("vecnaLinks", {
      userId: target._id,
      tag: target.tag ?? "(no tag)",
      role,
      label: (label ?? "").trim().slice(0, 40) || "Vecna on Android",
      tokenHash: await sha256(token),
      tokenHint: `…${token.slice(-4)}`,
      createdAt: now,
      createdByTag: owner.user.tag ?? "@owner",
    });

    return {
      id: linkId as unknown as string,
      token,
      tag: target.tag ?? "(no tag)",
      role,
    };
  },
});

/** Revoke one link. Idempotent, and the row stays as an audit trail. */
export const revokeLink = mutation({
  args: { id: v.id("vecnaLinks") },
  handler: async (ctx, { id }) => {
    const owner = await ownerContext(ctx);
    if (!owner) {
      throw new ConvexError("Only the Dungeon Master can revoke a Vecna link.");
    }
    const row = (await ctx.db.get(id)) as LinkRow | null;
    if (!row) return { revoked: false };
    if (row.revokedAt) return { revoked: false };
    await ctx.db.patch(id, {
      revokedAt: Date.now(),
      revokedByTag: owner.user.tag ?? "@owner",
    });
    return { revoked: true };
  },
});

/** Dungeon Master: allow one outside-world action a Master link asked for. */
export const grantApproval = mutation({
  args: { id: v.id("vecnaApprovals"), singleUse: v.optional(v.boolean()) },
  handler: async (ctx, { id, singleUse }) => {
    const owner = await ownerContext(ctx);
    if (!owner) {
      throw new ConvexError("Only the Dungeon Master can grant this request.");
    }
    const row = await ctx.db.get(id);
    if (!row) throw new ConvexError("That request no longer exists.");
    if (row.status !== "pending") return { status: row.status };
    await ctx.db.patch(id, {
      status: "granted",
      decidedAt: Date.now(),
      decidedByTag: owner.user.tag ?? "@owner",
      singleUse: singleUse ?? false,
    });
    return { status: "granted" as const };
  },
});

/** Dungeon Master: refuse one outside-world request. */
export const denyApproval = mutation({
  args: { id: v.id("vecnaApprovals") },
  handler: async (ctx, { id }) => {
    const owner = await ownerContext(ctx);
    if (!owner) {
      throw new ConvexError("Only the Dungeon Master can deny this request.");
    }
    const row = await ctx.db.get(id);
    if (!row) throw new ConvexError("That request no longer exists.");
    if (row.status !== "pending") return { status: row.status };
    await ctx.db.patch(id, {
      status: "denied",
      decidedAt: Date.now(),
      decidedByTag: owner.user.tag ?? "@owner",
    });
    return { status: "denied" as const };
  },
});

// ── Internal: token resolution and chat ─────────────────────────────────────

/**
 * Resolve a presented token digest to its live link.
 *
 * Returns null for an unknown or revoked token, and for an account that has
 * since gone. The caller refuses the request in that case — there is no
 * fallback path.
 */
export const resolveTokenInternal = internalQuery({
  args: { tokenHash: v.string() },
  handler: async (ctx, { tokenHash }) => {
    const link = (await ctx.db
      .query("vecnaLinks")
      .withIndex("by_hash", (q) => q.eq("tokenHash", tokenHash))
      .first()) as LinkRow | null;
    if (!link) return null;
    if (link.revokedAt) return null;
    const user = await ctx.db.get(link.userId);
    if (!user) return null;
    return {
      linkId: link._id as unknown as string,
      userId: link.userId as unknown as string,
      tag: link.tag,
      role: link.role,
      label: link.label,
    };
  },
});

/**
 * Link row behind an A_ccount session token (`ac_…`) handed to Vecna.
 *
 * The Vecna app signs in with email + PIN at `/vecna/account` and then sends
 * that same bearer token to `/vecna/link`. Giving the token its own link row
 * means every op — ping, chat, brain keys, approvals — works unchanged and
 * Master Controls shows the phone as linked.
 */
export const registerAccountLinkInternal = internalMutation({
  args: {
    userId: v.id("users"),
    tokenHash: v.string(),
    tokenHint: v.string(),
    tag: v.string(),
    role: v.union(v.literal("dungeon_master"), v.literal("master")),
    label: v.string(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("vecnaLinks")
      .withIndex("by_hash", (q) => q.eq("tokenHash", args.tokenHash))
      .first();
    if (existing) return { id: existing._id };
    const id = await ctx.db.insert("vecnaLinks", {
      userId: args.userId,
      tag: args.tag,
      role: args.role,
      label: args.label,
      tokenHash: args.tokenHash,
      tokenHint: args.tokenHint,
      createdAt: Date.now(),
      createdByTag: "A_ccount",
    });
    return { id };
  },
});

/**
 * Resolve an `ac_…` A_ccount token for `/vecna/link`.
 *
 * Covers tokens issued before link rows existed: the session is checked,
 * its Archive user resolved and the link row created on demand.
 */
export const resolveAccountTokenInternal = internalMutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    if (!token.startsWith("ac_")) return null;
    const tokenHash = await sha256(token);
    const session = await ctx.db
      .query("accountSessions")
      .withIndex("by_hash", (q) => q.eq("tokenHash", tokenHash))
      .first();
    if (!session || session.app !== "vecna" || session.revokedAt) return null;
    if (session.expiresAt <= Date.now()) return null;
    const account = await ctx.db.get(session.accountId);
    if (!account || account.disabled) return null;
    const linked = account.archiveUserId
      ? await ctx.db.get(account.archiveUserId)
      : null;
    const user =
      linked ??
      (await ctx.db
        .query("users")
        .withIndex("email", (q) => q.eq("email", account.email))
        .first());
    if (!user) return null;

    const role: VecnaRole = isOwnerTag(user.tag) ? "dungeon_master" : "master";
    const tag = user.tag ?? account.email;
    let existing = await ctx.db
      .query("vecnaLinks")
      .withIndex("by_hash", (q) => q.eq("tokenHash", tokenHash))
      .first();
    if (!existing) {
      const id = await ctx.db.insert("vecnaLinks", {
        userId: user._id,
        tag,
        role,
        label: "Vecna on Android (A_ccount)",
        tokenHash,
        tokenHint: `…${token.slice(-4)}`,
        createdAt: Date.now(),
        createdByTag: "A_ccount",
      });
      existing = await ctx.db.get(id);
    }
    if (!existing || existing.revokedAt) return null;
    return {
      linkId: existing._id as unknown as string,
      userId: user._id as unknown as string,
      tag: existing.tag,
      role: existing.role,
      label: existing.label,
    };
  },
});

/** Record one successful call, so the card can show the link is alive. */
export const touchLinkInternal = internalMutation({
  args: { linkId: v.id("vecnaLinks") },
  handler: async (ctx, { linkId }) => {
    const row = (await ctx.db.get(linkId)) as LinkRow | null;
    if (!row || row.revokedAt) return { ok: false };
    await ctx.db.patch(linkId, {
      lastUsedAt: Date.now(),
      requestCount: (row.requestCount ?? 0) + 1,
    });
    return { ok: true };
  },
});

/** Append one message to the Archive chat as the linked account. */
export const appendMessageInternal = internalMutation({
  args: { text: v.string() },
  handler: async (ctx, { text }) => {
    const clean = text.replace(/\s+/g, " ").trim().slice(0, MAX_CONTENT);
    if (!clean) return null;
    const createdAt = Date.now();
    const id = await ctx.db.insert("vecnaChat", {
      role: "owner",
      text: clean,
      source: CHAT_SOURCE,
      createdAt,
    });
    return { id: id as unknown as string, text: clean, createdAt };
  },
});

/** The newest messages of the shared thread, oldest first. */
export const recentMessagesInternal = internalQuery({
  args: { limit: v.number() },
  handler: async (ctx, { limit }) => {
    const take = Math.min(Math.max(Math.round(limit) || 10, 1), MAX_RECENT);
    const rows = await ctx.db
      .query("vecnaChat")
      .withIndex("by_createdAt")
      .order("desc")
      .take(take);
    return rows
      .map((row) => ({
        id: row._id as unknown as string,
        role: row.role,
        text: row.text,
        source: row.source,
        createdAt: row.createdAt,
      }))
      .reverse();
  },
});

// ── Internal: outside-world permission ──────────────────────────────────────

type ApprovalRow = {
  _id: Id<"vecnaApprovals">;
  status: "pending" | "granted" | "denied" | "used";
  action: string;
  createdAt: number;
  decidedAt?: number;
};

/**
 * Ask for permission, or reuse a fresh grant.
 *
 * A granted row is reusable for its ten-minute window, so a Master voice turn
 * that posts three things does not need three prompts. An identical pending row
 * is reused too, so a retrying app cannot flood the Dungeon Master's card.
 */
export const requestApprovalInternal = internalMutation({
  args: {
    linkId: v.id("vecnaLinks"),
    userId: v.id("users"),
    tag: v.string(),
    action: v.string(),
    summary: v.string(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const recent = (await ctx.db
      .query("vecnaApprovals")
      .withIndex("by_link", (q) => q.eq("linkId", args.linkId))
      .order("desc")
      .take(10)) as ApprovalRow[];

    const granted = recent.find(
      (row) =>
        row.action === args.action &&
        row.status === "granted" &&
        now - (row.decidedAt ?? 0) < APPROVAL_TTL_MS,
    );
    if (granted) return { status: "granted" as const, id: granted._id as unknown as string };

    const pending = recent.find(
      (row) =>
        row.action === args.action &&
        row.status === "pending" &&
        now - row.createdAt < APPROVAL_TTL_MS,
    );
    if (pending) {
      return { status: "pending" as const, id: pending._id as unknown as string };
    }

    const id = await ctx.db.insert("vecnaApprovals", {
      linkId: args.linkId,
      userId: args.userId,
      tag: args.tag,
      action: args.action,
      summary: args.summary.slice(0, 160),
      status: "pending",
      createdAt: now,
    });
    return { status: "pending" as const, id: id as unknown as string };
  },
});

/** Read one request, so the phone can poll for the answer. */
export const approvalStatusInternal = internalQuery({
  args: { id: v.id("vecnaApprovals"), linkId: v.id("vecnaLinks") },
  handler: async (ctx, { id, linkId }) => {
    const row = (await ctx.db.get(id)) as
      | (ApprovalRow & { linkId: Id<"vecnaLinks"> })
      | null;
    if (!row || row.linkId !== linkId) return null;
    const expired =
      row.status === "granted" &&
      Date.now() - (row.decidedAt ?? 0) > APPROVAL_TTL_MS;
    return {
      id: row._id as unknown as string,
      status: expired ? ("pending" as const) : row.status,
      action: row.action,
    };
  },
});

/** Spend a grant exactly once. */
export const consumeApprovalInternal = internalMutation({
  args: { id: v.id("vecnaApprovals"), linkId: v.id("vecnaLinks") },
  handler: async (ctx, { id, linkId }) => {
    const row = (await ctx.db.get(id)) as
      | (ApprovalRow & { linkId: Id<"vecnaLinks"> })
      | null;
    if (!row || row.linkId !== linkId) return { ok: false, reason: "missing" as const };
    if (row.status !== "granted") return { ok: false, reason: row.status };
    if (Date.now() - (row.decidedAt ?? 0) > APPROVAL_TTL_MS) {
      return { ok: false, reason: "expired" as const };
    }
    // "Allow once" spends the grant; a plain "Allow" stays reusable for its window.
    if ((row as any).singleUse) {
      await ctx.db.patch(id, { status: "used" });
    }
    return { ok: true, reason: "used" as const };
  },
});

// ── HTTP surface ────────────────────────────────────────────────────────────

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Vecna-Token",
  "Cache-Control": "no-store",
};

/** Every answer is JSON, including every failure. */
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS },
  });
}

function fail(code: string, error: string, status: number, extra?: unknown) {
  return json({ ok: false, code, error, ...(extra as object) }, status);
}

/** The token from the header or body. Compared only as a digest. */
function presentedToken(request: Request, payload: Record<string, unknown>) {
  const authorization = (request.headers.get("authorization") ?? "").trim();
  const bearer = /^bearer\s+/i.test(authorization)
    ? authorization.replace(/^bearer\s+/i, "").trim()
    : "";
  const candidates = [
    request.headers.get("x-vecna-token"),
    bearer,
    typeof payload.token === "string" ? payload.token : null,
  ];
  return (
    candidates
      .filter((value): value is string => typeof value === "string")
      .map((value) => value.trim())
      .find((value) => value.length > 0) ?? ""
  );
}

export const linkPreflight = httpAction(
  async () => new Response(null, { status: 204, headers: CORS }),
);

/**
 * `POST /vecna/link` — the one endpoint the Vecna app calls.
 *
 * Body: `{ op, token?, ... }`. The token may also travel as
 * `Authorization: Bearer <token>` or `X-Vecna-Token: <token>`.
 *
 *   ping         → who this token belongs to, and what it may do
 *   sendMessage  → append one message to the Archive chat
 *   recent       → read the newest messages of that chat
 *   discordPost  → post into the Discord channel through the existing bridge
 *   approval     → poll one permission request
 */
export const link = httpAction(async (ctx, request) => {
  let payload: Record<string, unknown> = {};
  try {
    const parsed = (await request.json()) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      payload = parsed as Record<string, unknown>;
    }
  } catch {
    return fail("bad_json", "Send a JSON object body.", 400);
  }

  const token = presentedToken(request, payload);
  if (!token) {
    return fail("missing_token", "A Vecna link token is required.", 401);
  }

  type ResolvedLink = {
    linkId: string;
    userId: string;
    tag: string;
    role: VecnaRole;
    label: string;
  };
  let link = (await ctx.runQuery(internal.vecnaLink.resolveTokenInternal, {
    tokenHash: await sha256(token),
  })) as ResolvedLink | null;
  if (!link && token.startsWith("ac_")) {
    link = (await ctx.runMutation(
      internal.vecnaLink.resolveAccountTokenInternal,
      { token },
    )) as ResolvedLink | null;
  }
  if (!link) {
    return fail("invalid_token", "That Vecna link token is unknown or revoked.", 401);
  }

  const op = String(payload.op ?? payload.operation ?? "").trim().toLowerCase();
  const linkId = link.linkId as Id<"vecnaLinks">;
  const owner = link.role === "dungeon_master";

  await ctx.runMutation(internal.vecnaLink.touchLinkInternal, { linkId });

  if (op === "ping") {
    return json({
      ok: true,
      service: "the-archive-vecna-link",
      tag: link.tag,
      role: link.role,
      label: link.label,
      endpoint: linkEndpoint(),
      capabilities: {
        sendMessage: true,
        recent: true,
        // A Master must ask for this one; the Dungeon Master may just call it.
        discordPost: owner ? "allowed" : "asks-permission",
      },
    });
  }

  if (op === "sendmessage" || op === "send") {
    const content = String(payload.content ?? payload.text ?? payload.message ?? "");
    if (!content.trim()) {
      return fail("empty_content", "Send a non-empty `content` field.", 400);
    }
    const stored = (await ctx.runMutation(
      internal.vecnaLink.appendMessageInternal,
      { text: content },
    )) as { id: string; text: string; createdAt: number } | null;
    if (!stored) {
      return fail("empty_content", "Send a non-empty `content` field.", 400);
    }
    return json({ ok: true, message: stored });
  }

  if (op === "recent" || op === "messages") {
    const limit = Number(payload.limit ?? 10);
    const messages = await ctx.runQuery(
      internal.vecnaLink.recentMessagesInternal,
      { limit: Number.isFinite(limit) ? limit : 10 },
    );
    return json({ ok: true, messages });
  }

  if (op === "approval") {
    const id = String(payload.approvalId ?? payload.id ?? "").trim();
    if (!id) return fail("missing_id", "Send an `approvalId` field.", 400);
    const status = await ctx.runQuery(
      internal.vecnaLink.approvalStatusInternal,
      { id: id as Id<"vecnaApprovals">, linkId },
    );
    if (!status) return fail("not_found", "That request does not exist.", 404);
    return json({ ok: true, approval: status });
  }

  if (op === "discordpost" || op === "discord") {
    const content = String(payload.content ?? payload.text ?? payload.message ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_CONTENT);
    if (!content) {
      return fail("empty_content", "Send a non-empty `content` field.", 400);
    }

    // Outside world: a Master needs the Dungeon Master's permission first.
    if (!owner) {
      const rawApproval = String(payload.approvalId ?? payload.id ?? "").trim();
      if (!rawApproval) {
        const asked = (await ctx.runMutation(
          internal.vecnaLink.requestApprovalInternal,
          {
            linkId,
            userId: link.userId as Id<"users">,
            tag: link.tag,
            action: "discordPost",
            summary: content.slice(0, 120),
          },
        )) as { status: "pending" | "granted"; id: string };

        if (asked.status !== "granted") {
          return fail(
            "permission_required",
            "This post leaves The Archive. The Dungeon Master must allow it in Master Controls → Vecna.",
            202,
            { approvalId: asked.id, approval: asked.status },
          );
        }
        await ctx.runMutation(internal.vecnaLink.consumeApprovalInternal, {
          id: asked.id as Id<"vecnaApprovals">,
          linkId,
        });
      } else {
        const spent = (await ctx.runMutation(
          internal.vecnaLink.consumeApprovalInternal,
          { id: rawApproval as Id<"vecnaApprovals">, linkId },
        )) as { ok: boolean; reason: string };
        if (!spent.ok) {
          return fail(
            "permission_required",
            spent.reason === "denied"
              ? "The Dungeon Master denied this post."
              : "That permission has not been granted, or it has expired. Ask again.",
            403,
          );
        }
      }
    }

    const delivery = await sendDiscord("💬 **Vecna — Android**", [
      {
        title: "Vecna",
        description: content,
        color: 0x7f1d1d,
        footer: { text: `via ${link.tag} · ${link.role === "dungeon_master" ? "Dungeon Master" : "Master"}` },
        timestamp: new Date().toISOString(),
      },
    ]);
    if (!delivery.ok) {
      return fail("discord_failed", delivery.message.slice(0, 200), 502);
    }
    return json({ ok: true, delivered: true });
  }

  if (op === "brainkeys" || op === "keys") {
    // Linked device uses the owner's brain keys. Revoked token → no access.
    const keys = (await ctx.runQuery(
      (internal as any).vecnaBrainKeys.readKeysForDevice,
      {},
    )) as any[];
    await ctx.runMutation((internal as any).vecnaBrainKeys.audit, {
      capability: "brainKeys.read",
      who: link.tag,
      result: "granted",
      detail: `${keys.length} key(s)`,
    });
    return json({ ok: true, keys });
  }

  if (op === "capability" || op === "requestpermission") {
    const capability = String(
      payload.capability ?? payload.action ?? payload.name ?? "",
    )
      .trim()
      .slice(0, 60);
    const summary = String(payload.summary ?? payload.description ?? capability)
      .trim()
      .slice(0, 160);
    if (!capability) {
      return fail("missing_capability", "Send a `capability` field.", 400);
    }
    const capabilityList = [
      "notes.read",
      "notes.write",
      "email.draft",
      "email.send",
      "phone.button",
      "freebuff.command",
    ];
    if (!capabilityList.includes(capability)) {
      return fail("unknown_capability", "That capability is not registered.", 400);
    }

    // Dungeon Master runs without a prompt.
    if (owner) {
      await ctx.runMutation((internal as any).vecnaBrainKeys.audit, {
        capability,
        who: link.tag,
        result: "granted",
        detail: summary,
      });
      return json({ ok: true, granted: true, capability });
    }

    const rawApproval = String(payload.approvalId ?? payload.id ?? "").trim();
    if (!rawApproval) {
      const asked = (await ctx.runMutation(
        internal.vecnaLink.requestApprovalInternal,
        {
          linkId,
          userId: link.userId as Id<"users">,
          tag: link.tag,
          action: capability,
          summary,
        },
      )) as { status: "pending" | "granted"; id: string };
      if (asked.status !== "granted") {
        await ctx.runMutation((internal as any).vecnaBrainKeys.audit, {
          capability,
          who: link.tag,
          result: "pending",
          detail: summary,
        });
        return fail(
          "permission_required",
          "The Dungeon Master must allow this in Master Controls → Vecna.",
          202,
          { approvalId: asked.id, approval: asked.status, capability },
        );
      }
      await ctx.runMutation(internal.vecnaLink.consumeApprovalInternal, {
        id: asked.id as Id<"vecnaApprovals">,
        linkId,
      });
      await ctx.runMutation((internal as any).vecnaBrainKeys.audit, {
        capability,
        who: link.tag,
        result: "granted",
        detail: summary,
      });
      return json({ ok: true, granted: true, capability, approvalId: asked.id });
    }
    const spent = (await ctx.runMutation(
      internal.vecnaLink.consumeApprovalInternal,
      { id: rawApproval as Id<"vecnaApprovals">, linkId },
    )) as { ok: boolean; reason: string };
    if (!spent.ok) {
      await ctx.runMutation((internal as any).vecnaBrainKeys.audit, {
        capability,
        who: link.tag,
        result: "denied",
        detail: summary,
      });
      return fail(
        "permission_required",
        spent.reason === "denied"
          ? "The Dungeon Master denied this action."
          : "That permission has not been granted, or it has expired. Ask again.",
        403,
        { capability },
      );
    }
    await ctx.runMutation((internal as any).vecnaBrainKeys.audit, {
      capability,
      who: link.tag,
      result: "granted",
      detail: summary,
    });
    return json({ ok: true, granted: true, capability });
  }

  return fail(
    "unknown_op",
    "Unknown `op`. Use ping, sendMessage, recent, discordPost, brainKeys, capability or approval.",
    400,
  );
});
