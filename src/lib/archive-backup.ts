/**
 * Structured JSON backup & restore ("Module 2").
 *
 * A user can export their entire Archive — every drop's metadata plus the
 * on-device vault bytes — as a single self-describing JSON document, and import
 * it back on any device. The format is versioned so a future change can migrate
 * rather than silently mangle an old file.
 *
 * Bytes travel as base64 (`dataB64`). A vault file holds the JSZip-compressed
 * payload, so the final JSON is roughly 1.34× the compressed size — the same
 * order as any JSON-embedded binary and the price of a single portable file.
 */

import { base64ToBytes, bufToBase64 } from "./codec";
import { vault, type VaultFile } from "./vault";

export const BACKUP_FORMAT = "the-archive-backup" as const;
export const BACKUP_VERSION = 1 as const;

/** Metadata-only representation of a published drop (bytes live in the cloud). */
export interface BackupDrop {
  postId: string;
  fileName: string;
  mime: string;
  caption?: string;
  originalSize: number;
  compressedSize: number;
  thumb?: string;
  tags: string[];
  reserved: boolean;
  createdAt: number;
}

export interface BackupVaultFile {
  id: string;
  name: string;
  mime: string;
  originalSize: number;
  compressedSize: number;
  reserved: boolean;
  createdAt: number;
  /** JSZip-compressed payload, base64-encoded. */
  dataB64: string;
}

export interface ArchiveBackup {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  exportedAt: number;
  /** The exporting account's @tag, when known. */
  tag?: string;
  drops: BackupDrop[];
  vaultFiles: BackupVaultFile[];
}

// ── Export ──────────────────────────────────────────────────────────────────

/**
 * Build a backup from the caller's drop metadata (already fetched via Convex)
 * plus every file currently in this device's IndexedDB vault.
 */
export async function createArchiveBackup(
  drops: BackupDrop[],
  tag?: string,
): Promise<ArchiveBackup> {
  const files = await vault.files.toArray();
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: Date.now(),
    tag,
    drops,
    vaultFiles: files.map(serializeVaultFile),
  };
}

function serializeVaultFile(file: VaultFile): BackupVaultFile {
  return {
    id: file.id,
    name: file.name,
    mime: file.mime,
    originalSize: file.originalSize,
    compressedSize: file.compressedSize,
    reserved: file.reserved,
    createdAt: file.createdAt,
    dataB64: bufToBase64(file.data),
  };
}

/** Serialise a backup to pretty JSON (human-inspectable, diffable). */
export function serializeArchiveBackup(backup: ArchiveBackup): string {
  return JSON.stringify(backup, null, 2);
}

/** Trigger a browser download of the serialised backup. */
export function downloadArchiveBackup(
  backup: ArchiveBackup,
  fileName?: string,
): void {
  const name =
    fileName ??
    `archive-backup-${new Date(backup.exportedAt).toISOString().slice(0, 10)}.json`;
  const blob = new Blob([serializeArchiveBackup(backup)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoke on the next frame so Safari has time to start the download.
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

// ── Import ──────────────────────────────────────────────────────────────────

/** Parse and validate a backup file. Throws a readable error on bad input. */
export function parseArchiveBackup(text: string): ArchiveBackup {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("That file is not valid JSON.");
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Unrecognised backup file.");
  }
  const obj = parsed as Partial<ArchiveBackup>;
  if (obj.format !== BACKUP_FORMAT) {
    throw new Error("Not an Archive backup (missing format marker).");
  }
  if (obj.version !== BACKUP_VERSION) {
    throw new Error(
      `Unsupported backup version ${String(obj.version)} (expected ${BACKUP_VERSION}).`,
    );
  }
  if (!Array.isArray(obj.vaultFiles) || !Array.isArray(obj.drops)) {
    throw new Error("Backup is missing its drops or vault files.");
  }
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: typeof obj.exportedAt === "number" ? obj.exportedAt : Date.now(),
    tag: typeof obj.tag === "string" ? obj.tag : undefined,
    drops: obj.drops.filter(isBackupDrop),
    vaultFiles: obj.vaultFiles.filter(isBackupVaultFile),
  };
}

function isBackupDrop(value: unknown): value is BackupDrop {
  const d = value as Partial<BackupDrop>;
  return !!d && typeof d.postId === "string" && typeof d.fileName === "string";
}

function isBackupVaultFile(value: unknown): value is BackupVaultFile {
  const f = value as Partial<BackupVaultFile>;
  return (
    !!f &&
    typeof f.id === "string" &&
    typeof f.name === "string" &&
    typeof f.dataB64 === "string"
  );
}

/**
 * Restore the vault bytes from a backup into IndexedDB.
 *
 * Idempotent: a file whose id already exists is skipped, so importing the same
 * backup twice cannot duplicate or corrupt anything. Returns how many files
 * were written.
 */
export async function restoreVaultFiles(
  backup: ArchiveBackup,
): Promise<{ written: number; skipped: number }> {
  let written = 0;
  let skipped = 0;
  for (const file of backup.vaultFiles) {
    const existing = await vault.files.get(file.id);
    if (existing) {
      skipped += 1;
      continue;
    }
    const bytes = base64ToBytes(file.dataB64);
    // Copy into a fresh buffer — Dexie stores structured data and a view into a
    // larger buffer would keep the whole thing alive.
    const buffer = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(buffer).set(bytes);
    await vault.files.put({
      id: file.id,
      name: file.name,
      mime: file.mime,
      originalSize: file.originalSize,
      compressedSize: file.compressedSize,
      reserved: file.reserved,
      createdAt: file.createdAt,
      data: buffer,
    });
    written += 1;
  }
  return { written, skipped };
}

/** Read a user-selected backup file from disk. */
export function readBackupFile(file: File): Promise<ArchiveBackup> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read that file."));
    reader.onload = () => {
      try {
        resolve(parseArchiveBackup(String(reader.result ?? "")));
      } catch (err) {
        reject(err);
      }
    };
    reader.readAsText(file);
  });
}
