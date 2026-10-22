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
 * Public URL for a Convex Storage file. Convex file URLs are unauthenticated
 * (anyone with the URL can fetch the file), so this works cross-device and for
 * signed-out guests without a session.
 */
export function storageUrlOf(storageId: string): string {
  return `${CONVEX_URL.replace(/\/+$/, "")}/api/storage/${storageId}`;
}

/** Download a drop whose compressed payload traveled through the relay. */
export async function downloadRelayed(
  attach: Attachable,
  fallbackName?: string,
): Promise<void> {
  // Universal cross-device: the Convex Storage copy is the canonical source.
  if (attach.storageId) {
    await downloadFromStorage(
      storageUrlOf(attach.storageId),
      fallbackName ?? attach.fileName,
    );
    return;
  }
  if (!attach.payload) {
    toast.error("File unavailable", {
      description: `${attach.fileName} was never mirrored to cloud storage.`,
    });
    return;
  }
  try {
    const bytes = base64ToBytes(attach.payload);
    await saveZipOrRaw(bytes, fallbackName ?? attach.fileName);
  } catch {
    toast.error("Download failed", { description: "Corrupted payload." });
  }
}

/**
 * Download bytes mirrored to Convex Storage — the universal cross-device
 * path. Works for any device, including signed-out guests: no owner session
 * or ownership check is involved, only the public storage URL.
 */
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
  if (attachment?.storageId) {
    await downloadFromStorage(
      storageUrlOf(attachment.storageId),
      fallbackName ?? attachment.fileName,
    );
    return;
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
