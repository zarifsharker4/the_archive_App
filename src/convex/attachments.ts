import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { registerStoredFile } from "./files";
import { MAX_PAYLOAD_B64, MAX_THUMB_B64 } from "./posts.constants";

/**
 * The incoming (client-supplied) attachment shape, shared by every mutation
 * that accepts a file: `ghost:send` (Nina Project) and
 * `guestDrops:sendGuestDrop`.
 *
 * Convex argument validators are strict, and they run *before* the handler, so
 * a payload carrying an undeclared field, a malformed `_storage` id or a `NaN`
 * aborts the whole call with an opaque
 *
 *   [CONVEX M(ghost:send)] Server Error
 *   Called by client
 *
 * that no server-side `try/catch` can rescue. Keeping the incoming shape loose
 * (every member optional, `storageId` a plain string) and normalising it into
 * the strict stored shape below is what makes that failure impossible.
 */
export const attachmentInput = {
  fileName: v.optional(v.string()),
  mime: v.optional(v.string()),
  originalSize: v.optional(v.number()),
  compressedSize: v.optional(v.number()),
  // Plain string on the way in; resolved against the storage table below.
  storageId: v.optional(v.string()),
  payload: v.optional(v.string()),
  thumb: v.optional(v.string()),
  pinHash: v.optional(v.string()),
  onDeviceOnly: v.optional(v.boolean()),
};

export type IncomingAttachment = {
  fileName?: string;
  mime?: string;
  originalSize?: number;
  compressedSize?: number;
  storageId?: string;
  payload?: string;
  thumb?: string;
  pinHash?: string;
  onDeviceOnly?: boolean;
};

/** The exact shape `schema.ts` stores on a drop or message. */
export type StoredAttachment = NonNullable<
  Doc<"ghostMessages">["attachment"]
>;

/** Any non-finite number would be rejected by `v.number()` at insert time. */
function safeSize(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : 0;
}

/**
 * Resolve a client-supplied storage id against the real storage table. A bogus
 * or unreachable id is dropped rather than passed on, so an invalid reference
 * can never abort the send.
 */
export async function resolveStorageId(
  ctx: MutationCtx,
  raw: string,
): Promise<Id<"_storage"> | undefined> {
  const id = raw as Id<"_storage">;
  try {
    const meta = await ctx.db.system.get("_storage", id);
    return meta ? id : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Normalise a client attachment into the stored shape. Optional members are
 * only copied when they actually carry a value, so the stored document is
 * identical no matter which surface (guest page, inbox form, composer)
 * produced it, and every rejection is a readable `ConvexError`.
 */
export async function sanitizeAttachment(
  ctx: MutationCtx,
  raw: IncomingAttachment | undefined,
): Promise<StoredAttachment | undefined> {
  if (!raw) return undefined;

  const fileName = (raw.fileName ?? "").trim();
  if (!fileName) throw new ConvexError("Attachment needs a file name");

  if (raw.payload && raw.payload.length > MAX_PAYLOAD_B64) {
    throw new ConvexError(
      "File too large for the anonymous relay — attach it through the composer instead.",
    );
  }
  if (raw.thumb && raw.thumb.length > MAX_THUMB_B64) {
    throw new ConvexError("Preview too large");
  }

  const storageId = raw.storageId
    ? await resolveStorageId(ctx, raw.storageId)
    : undefined;

  if (storageId) {
    // Record the object as an app file the moment it is attached to a real
    // artifact. This is what makes `files.getUrl` an access check rather than
    // an oracle: only objects that arrived through an upload — and that a
    // concrete drop or message points at — can be resolved later. Ownership is
    // read from the session, never from the client payload, so a caller cannot
    // claim someone else's file.
    const ownerId = await getAuthUserId(ctx);
    await registerStoredFile(ctx, storageId, ownerId ?? undefined);
  }

  const clean: StoredAttachment = {
    fileName,
    mime: (raw.mime ?? "").trim() || "application/octet-stream",
    originalSize: safeSize(raw.originalSize),
    compressedSize: safeSize(raw.compressedSize),
    // Only advertise an "on this device only" copy when there really is no
    // cloud mirror and no relayed payload to fall back to.
    onDeviceOnly: storageId ? false : raw.onDeviceOnly ?? !raw.payload,
  };
  if (storageId) clean.storageId = storageId;
  if (raw.payload) clean.payload = raw.payload;
  if (raw.thumb) clean.thumb = raw.thumb;
  if (raw.pinHash) clean.pinHash = raw.pinHash;
  return clean;
}

/**
 * Wrap a mutation body so an unexpected internal failure still reaches the
 * client as a readable message instead of "Server Error / Called by client".
 */
export function readableFailure(err: unknown, fallback: string): ConvexError<string> {
  if (err instanceof ConvexError) return err;
  return new ConvexError(
    err instanceof Error && err.message ? `${fallback}: ${err.message}` : fallback,
  );
}
