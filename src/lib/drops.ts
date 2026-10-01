import { toast } from "sonner";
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
  payload?: string;
  pinHash?: string;
  onDeviceOnly: boolean;
}

/** A drop is openable if it has no PIN or was already unlocked on this device. */
export async function checkUnlocked(
  key: string,
  pinHash?: string,
): Promise<boolean> {
  if (!pinHash) return true;
  return await isPostUnlocked(key);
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

/** Download a drop whose compressed payload traveled through the relay. */
export async function downloadRelayed(
  attach: Attachable,
  fallbackName?: string,
): Promise<void> {
  if (!attach.payload) {
    toast.error("This drop is on-device only", {
      description: `${attach.fileName} never left the uploader's vault.`,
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
