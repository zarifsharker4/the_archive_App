import type { Id } from "@/convex/_generated/dataModel";

/**
 * The wire shape Convex actually validates for a message attachment.
 *
 * Convex argument validators are strict: a payload that carries *any* field the
 * validator does not declare, a malformed `v.id("_storage")` string, or a
 * `NaN` number aborts the whole mutation before the handler runs, and the user
 * sees the opaque
 *
 *   [CONVEX M(ghost:send)] Server Error
 *   Called by client
 *
 * Because argument validation happens before the handler, no server-side
 * `try/catch` can rescue it — the payload has to be exact at the call site.
 * Every send path therefore builds its attachment through `toWireAttachment`
 * instead of handing a loosely typed object straight to Convex.
 */
export interface WireAttachment {
  fileName: string;
  mime: string;
  originalSize: number;
  compressedSize: number;
  storageId?: Id<"_storage">;
  payload?: string;
  thumb?: string;
  pinHash?: string;
  onDeviceOnly: boolean;
}

/** A draft attachment from a file picker / drop dialog. */
export interface AttachmentDraft {
  fileName?: string;
  mime?: string;
  originalSize?: number;
  compressedSize?: number;
  storageId?: Id<"_storage"> | string | null;
  payload?: string;
  thumb?: string;
  pinHash?: string;
  onDeviceOnly?: boolean;
}

/** Convex rejects non-finite numbers, so nothing unbounded may reach the wire. */
const MAX_SIZE = 2 ** 40;
/**
 * Convex Storage ids are lowercase alphanumeric and long. A malformed string
 * would be rejected by `v.id("_storage")` *before* the mutation handler runs —
 * the one failure no server-side `try/catch` can convert — so it is dropped
 * here and the send falls back to the relayed payload instead.
 */
const STORAGE_ID_RE = /^[a-z0-9]{16,}$/;

function wireSize(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.round(Math.min(value, MAX_SIZE))
    : 0;
}

/**
 * Normalise a draft into the exact validator shape: only declared keys, only
 * defined optional members, finite sizes, trimmed strings. Returns `undefined`
 * for an empty draft so callers can pass the result straight to `attachment`.
 */
export function toWireAttachment(
  input: AttachmentDraft | undefined | null,
): WireAttachment | undefined {
  if (!input) return undefined;
  const fileName = typeof input.fileName === "string" ? input.fileName.trim() : "";
  if (!fileName) return undefined;

  const candidate =
    typeof input.storageId === "string" ? input.storageId.trim() : "";
  const storageId =
    candidate && STORAGE_ID_RE.test(candidate)
      ? (candidate as Id<"_storage">)
      : undefined;

  const wire: WireAttachment = {
    fileName,
    mime: (input.mime ?? "").trim() || "application/octet-stream",
    originalSize: wireSize(input.originalSize),
    compressedSize: wireSize(input.compressedSize),
    // A cloud mirror is never "on this device only"; otherwise trust the draft
    // and fall back to whether there is a relayable payload at all.
    onDeviceOnly: storageId
      ? false
      : Boolean(input.onDeviceOnly ?? !input.payload),
  };
  if (storageId) wire.storageId = storageId;
  if (typeof input.payload === "string" && input.payload) wire.payload = input.payload;
  if (typeof input.thumb === "string" && input.thumb) wire.thumb = input.thumb;
  if (typeof input.pinHash === "string" && input.pinHash) wire.pinHash = input.pinHash;
  return wire;
}

/**
 * Turn any failure from a Convex call into a sentence a person can read.
 *
 * `ConvexError.data` is checked first (that is where our own validation
 * messages live); otherwise the wrapper noise Convex adds — request ids,
 * "Server Error", "Called by client", stack frames — is stripped so a toast
 * never reads like a server log.
 */
export function convexErrorMessage(err: unknown, fallback: string): string {
  if (typeof err === "string" && err.trim()) return err.trim();
  if (err && typeof err === "object") {
    const data = (err as { data?: unknown }).data;
    if (typeof data === "string" && data.trim()) return data.trim();
    const message = (err as { message?: unknown }).message;
    if (typeof message === "string") {
      const cleaned = cleanConvexMessage(message);
      if (cleaned) return cleaned;
    }
  }
  return fallback;
}

function cleanConvexMessage(message: string): string {
  const text = message
    .split("\n")
    .map((line) => line.trim())
    .filter(
      (line) =>
        line.length > 0 &&
        !/^\[Request ID/i.test(line) &&
        !/^Server Error$/i.test(line) &&
        !/^Called by client$/i.test(line) &&
        !/^Uncaught/i.test(line) &&
        !line.startsWith("at "),
    )
    .join(" ")
    .replace(/^Server Error:?\s*/i, "")
    .replace(/^ArgumentValidationError:\s*/i, "")
    .replace(/^ConvexError:\s*/i, "")
    .replace(/^Error:\s*/i, "")
    .trim();
  return text.length > 240 ? `${text.slice(0, 240)}…` : text;
}
