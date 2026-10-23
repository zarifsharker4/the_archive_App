import { toast } from "sonner";
import { CONVEX_URL } from "./convex-url";
import { base64ToBytes, bytesToBlob } from "./codec";
import {
  getVaultFileByPostId,
  isPostUnlocked,
  markPostUnlocked,
} from "./vault";
import { saveBlob, unzipArchive } from "./zip";

export interface Attachable {
  fileName: string;
  mime?: string;
  originalSize?: number;
  compressedSize?: number;
  /** Convex Storage id — universal cross-device download (see storage.ts). */
  storageId?: string;
  payload?: string;
  thumb?: string;
  pinHash?: string;
  onDeviceOnly: boolean;
}

/** A public guest drop (cross-device, no owner session required). */
export interface PublicGuestDrop {
  _id: string;
  toTag: string;
  body?: string;
  attachment?: Attachable;
  colorSeed: number;
  createdAt: number;
}

/**
 * A drop is openable if it has no PIN or was already unlocked on this device.
 *
 * Hardened: the unlock cache lives in IndexedDB, and some WebView shells
 * (private mode, storage quota errors, an OTA swap racing the migration) can
 * make every Dexie call reject. Those failures used to bubble up as unhandled
 * rejections inside the drop dialog's effect — the dialog froze with the
 * previous drop's state, or, worse, the PIN gate never appeared. A failing
 * cache must fall back to "locked": a numeric PIN is then asked for every
 * time, which is the safe direction — verifying a correct PIN against the
 * server still unlocks and remembers it (`rememberUnlock`), so nothing gets
 * stuck.
 */
export async function checkUnlocked(
  key: string,
  pinHash?: string,
): Promise<boolean> {
  if (!pinHash) return true;
  try {
    return await isPostUnlocked(key);
  } catch {
    return false;
  }
}

export function rememberUnlock(key: string): void {
  void markPostUnlocked(key);
}

async function saveZipOrRaw(
  bytes: Uint8Array,
  fallbackName: string,
): Promise<void> {
  try {
    const entries = await unzipArchive(bytes);
    if (entries.length === 1) {
      saveBlob(entries[0].blob, entries[0].name || fallbackName);
    } else if (entries.length > 1) {
      for (const entry of entries) saveBlob(entry.blob, entry.name);
    } else {
      throw new Error("empty archive");
    }
  } catch {
    saveBlob(bytesToBlob(bytes), fallbackName);
  }
}

/**
 * Public URL for a Convex Storage file — resolved through the backend.
 *
 * DEPRECATED / BROKEN path kept only for reference: the classic
 * `${CONVEX_URL}/api/storage/<id>` route now answers HTTP 400
 * `InvalidStoragePath` on current deployments, because only URLs minted by
 * `ctx.storage.getUrl` serve bytes. Never build this yourself; call
 * `resolveStoredUrl`. The function stays exported so any stray caller gets a
 * visibly non-functional URL rather than a silently different one.
 */
export function storageUrlOf(storageId: string): string {
  return `${CONVEX_URL.replace(/\/+$/, "")}/api/storage/${storageId}`;
}

/**
 * One-shot backend query over Convex's public /api/query endpoint.
 *
 * Same transport the React client uses, kept in sync here because `drops.ts`
 * is shell-free (it also runs inside the offline / native bundles). Returns
 * `null` on transport failure, deployment mismatch or a failing handler —
 * callers treat that as "resolve through the next fallback".
 */
async function backendQuery<T>(
  path: string,
  args: Record<string, unknown>,
): Promise<T | null> {
  try {
    const base = CONVEX_URL.replace(/\/+$/, "");
    const res = await fetch(`${base}/api/query`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path, args, format: "convex_encoded_json" }),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { status?: string; value?: T | null } | null;
    if (!body || body.status !== "success") return null;
    return body.value ?? null;
  } catch {
    return null;
  }
}

/**
 * Mint a real, fetchable storage URL for a drop.
 *
 * Two public queries try in order:
 *   1. `files:getUrl` — the storage registry: works from any device/tab for
 *      uploaded files, guests included;
 *   2. `posts:publicDropUrl` — the grid drop's own mint, for legacy uploads
 *      that predate the registry.
 *
 * `null` means neither could mint (unregistered legacy object with no post,
 * offline transport, or backend not yet updated) — the caller then falls
 * back to the inline relay payload instead of surfacing a dead URL.
 */
export async function resolveStoredUrl(options: {
  storageId: string;
  postId?: string;
}): Promise<string | null> {
  const storageId = options.storageId?.trim();
  if (!storageId) return null;
  if (storageId) {
    const fromRegistry = await backendQuery<string>("files:getUrl", { storageId });
    if (fromRegistry) return fromRegistry;
  }
  if (options.postId) {
    const fromPost = await backendQuery<string>("posts:publicDropUrl", {
      postId: options.postId,
    });
    if (fromPost) return fromPost;
  }
  return null;
}

/**
 * Blob object URL for opening a file from bytes held on this device.
 *
 * Last resort of the Open chain: when the backend cannot mint a cloud URL,
 * the bytes that ARE here (this device's vault copy, or the inline relay
 * payload) still open — through a `blob:` object URL, which browsers and the
 * Android/iOS WebViews navigate to natively. Each URL is revoked two minutes
 * after minting: long enough for the viewer tab to boot, short enough that a
 * session of opens never leaks memory.
 */
const blobUrlRevokeTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function localBlobUrl(bytes: Uint8Array, mime?: string): string {
  const url = URL.createObjectURL(
    new Blob([bytes as BlobPart], { type: mime || "application/octet-stream" }),
  );
  blobUrlRevokeTimers.set(
    url,
    setTimeout(() => {
      URL.revokeObjectURL(url);
      blobUrlRevokeTimers.delete(url);
    }, 2 * 60 * 1000),
  );
  return url;
}

/** Fetch the bytes of a minted storage URL. Null on any transport failure. */
async function fetchStoredBytes(url: string, fallbackName: string): Promise<Uint8Array | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  } catch (err) {
    console.error(`[drops] could not fetch stored bytes for ${fallbackName}`, err);
    return null;
  }
}

/**
 * Universal cross-device / cross-tab download of a stored drop.
 *
 * Resolves the real backend-minted URL (`resolveStoredUrl`) and streams the
 * bytes through `saveZipOrRaw`. Returns `true` only after the file actually
 * handed off to the shell's saver — callers run their next fallback when it
 * resolves `false`.
 */
export async function downloadStored(
  storageId: string,
  options: {
    /** Post id, needed when the upload predates the `files` registry. */
    postId?: string;
    fileName?: string;
  } = {},
): Promise<boolean> {
  const name = options.fileName ?? "drop";
  const url = await resolveStoredUrl({ storageId, postId: options.postId });
  if (!url) return false;
  const bytes = await fetchStoredBytes(url, name);
  if (!bytes) return false;
  await saveZipOrRaw(bytes, name);
  return true;
}

export async function downloadFromStorage(
  url: string,
  fallbackName?: string,
): Promise<void> {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = await res.arrayBuffer();
    await saveZipOrRaw(new Uint8Array(buf), fallbackName ?? "drop");
  } catch {
    toast.error("Download failed", {
      description: "Could not fetch the stored file.",
    });
  }
}

/** Download a drop whose compressed payload traveled through the relay. */
export async function downloadRelayed(
  attach: Attachable,
  fallbackName?: string,
): Promise<void> {
  // Universal cross-device: the Convex Storage copy is the canonical source.
  // A backend that could not mint a URL (registry gap, offline) still lets
  // the inlined relay payload below finish the job instead of dead-ending.
  if (attach.storageId) {
    if (await downloadStored(attach.storageId, { fileName: fallbackName ?? attach.fileName })) {
      return;
    }
  }  if (!attach.payload) {
    toast.error(
      attach.storageId ? "Cloud copy unreachable" : "File unavailable",
      {
        description: attach.storageId
          ? `${attach.fileName} has a cloud copy, but the backend could not hand back its URL right now — try again shortly, or fetch it from the device that dropped it.`
          : `${attach.fileName} was never mirrored to cloud storage.`,
      },
    );
    return;
  }
  try {
    const bytes = base64ToBytes(attach.payload);
    await saveZipOrRaw(bytes, fallbackName ?? attach.fileName);
  } catch {
    toast.error("Download failed", { description: "Corrupted payload." });
  }
}

/** Download the original bytes from this device's local vault. */
export async function downloadFromVault(postId: string): Promise<void> {
  const file = await getVaultFileByPostId(postId);
  if (!file) {
    toast.error("Not in this vault", {
      description: "The file lives on the device that dropped it.",
    });
    return;
  }
  try {
    await saveZipOrRaw(new Uint8Array(file.data), file.name);
  } catch {
    toast.error("Download failed");
  }
}

/**
 * Download a public guest drop directly from its inlined Convex payload.
 * Cross-device: no owner session required. PIN-locked drops are not
 * downloadable this way (payload is not mirrored).
 */
export async function downloadGuestDrop(
  attachment?: Attachable,
  fallbackName?: string,
): Promise<void> {
  // Cloud storage is preferred so a PIN-locked drop still downloads anywhere.
  // Same rationale as `downloadRelayed`: if the backend cannot mint a URL,
  // fall through to the inlined payload instead of failing outright.
  if (attachment?.storageId) {
    if (await downloadStored(attachment.storageId, { fileName: fallbackName ?? attachment.fileName })) {
      return;
    }
  }
  if (!attachment || !attachment.payload) {
    toast.error("This public drop has no downloadable file", {
      description:
        "The uploader never mirrored the bytes to cloud storage. Ask them to re-send it through a direct link instead.",
    });
    return;
  }
  if (attachment.pinHash) {
    toast.error("PIN-locked public drop", {
      description:
        "This file is PIN-locked. The file bytes are only available on the uploader's device.",
    });
    return;
  }
  try {
    const bytes = base64ToBytes(attachment.payload);
    await saveZipOrRaw(bytes, fallbackName ?? attachment.fileName);
  } catch {
    toast.error("Download failed", { description: "Corrupted payload." });
  }
}


export type GuestDrop = PublicGuestDrop;

/**
 * Native share-sheet trigger (mobile spec): shares the restored file when the
 * platform supports file sharing, otherwise falls back to link + caption text.
 */
export async function shareDrop(attach: Attachable, caption?: string): Promise<void> {
  if (typeof navigator === "undefined" || !navigator.share) {
    await copyDropLink(attach, caption);
    return;
  }
  try {
    if (attach.payload && typeof navigator.canShare === "function") {
      try {
        const entries = await unzipArchive(base64ToBytes(attach.payload));
        if (entries.length === 1) {
          const file = new File([entries[0].blob], entries[0].name || attach.fileName, {
            type: entries[0].blob.type || "application/octet-stream",
          });
          if (navigator.canShare({ files: [file] })) {
            await navigator.share({
              files: [file],
              title: attach.fileName,
              text: caption || undefined,
            });
            return;
          }
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
      }
    }
    await navigator.share({
      title: attach.fileName,
      text: caption ? `${caption} — ${attach.fileName}` : attach.fileName,
      url: `${window.location.origin}/dashboard`,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return;
    await copyDropLink(attach, caption);
  }
}

async function copyDropLink(attach: Attachable, caption?: string): Promise<void> {
  const text = caption
    ? `${caption} — ${attach.fileName} (The Archive)`
    : `${attach.fileName} — dropped on the Archive`;
  try {
    await navigator.clipboard.writeText(`${text} ${window.location.origin}/dashboard`);
    toast.success("Copied to clipboard");
  } catch {
    toast.error("Sharing unavailable");
  }
}
