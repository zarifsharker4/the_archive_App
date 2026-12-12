import Dexie, { type EntityTable } from "dexie";

export interface VaultFile {
  id: string;
  /** Linked Convex post id, when the drop was published to the feed. */
  postId?: string;
  name: string;
  mime: string;
  originalSize: number;
  compressedSize: number;
  /** JSZip-compressed bytes — the browser never uploads these to a server. */
  data: ArrayBuffer;
  reserved: boolean;
  createdAt: number;
}

export interface UnlockRow {
  postId: string;
  at: number;
}


class ArchiveVault extends Dexie {
  files!: EntityTable<VaultFile, "id">;
  unlocked!: EntityTable<UnlockRow, "postId">;

  constructor() {
    super("archive-vault");
    this.version(1).stores({
      files: "id, createdAt, reserved, postId, [postId]",
      unlocked: "++postId",
    });
  }
}

export const vault = new ArchiveVault();

function uid(): string {
  return crypto.randomUUID();
}

export async function saveVaultFile(input: {
  postId?: string;
  name: string;
  mime: string;
  originalSize: number;
  compressedSize: number;
  data: ArrayBuffer;
  reserved: boolean;
}): Promise<VaultFile> {
  const file: VaultFile = { id: uid(), createdAt: Date.now(), ...input };
  await vault.files.put(file);
  return file;
}

export async function listVaultFiles(): Promise<VaultFile[]> {
  const rows = await vault.files.orderBy("createdAt").reverse().toArray();
  return rows;
}

export async function getVaultFileByPostId(
  postId: string,
): Promise<VaultFile | undefined> {
  return await vault.files.where("postId").equals(postId).first();
}

export async function deleteVaultFile(id: string): Promise<void> {
  await vault.files.delete(id);
}

export async function setVaultFileReserved(
  id: string,
  reserved: boolean,
): Promise<void> {
  await vault.files.update(id, { reserved });
}

// ── PIN unlock cache (persists across reloads for convenience) ──────────────
export async function isPostUnlocked(postId: string): Promise<boolean> {
  return (await vault.unlocked.get(postId)) !== undefined;
}

export async function markPostUnlocked(postId: string): Promise<void> {
  if (await isPostUnlocked(postId)) return;
  await vault.unlocked.put({ postId, at: Date.now() });
}

// ── Local IndexedDB cache (optional, uncapped) ─────────────────────────────
// The canonical copy of every drop lives in Convex Cloud Storage. IndexedDB is
// only ever a leftover/offline cache from earlier builds — there is no
// per-device capacity, no 10 GB ceiling and no auto-delete here.
export interface VaultUsage {
  /** Bytes of cached payload stored in IndexedDB on this device. */
  usedBytes: number;
  /** Browser-reported total origin usage (all sources). */
  systemUsage: number;
  /** Browser-reported total origin quota. */
  systemQuota: number;
}

export async function vaultUsage(): Promise<VaultUsage> {
  const files = await vault.files.toArray();
  const usedBytes = files.reduce((sum, f) => sum + f.compressedSize, 0);
  const est = await storageEstimate();
  return {
    usedBytes,
    systemUsage: est.usage,
    systemQuota: est.quota ?? 0,
  };
}

export async function storageEstimate(): Promise<{
  usage: number;
  quota: number;
}> {
  try {
    const est = await navigator.storage?.estimate?.();
    return { usage: est?.usage ?? 0, quota: est?.quota ?? 0 };
  } catch {
    return { usage: 0, quota: 0 };
  }
}
