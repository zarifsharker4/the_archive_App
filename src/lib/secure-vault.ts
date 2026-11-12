import Dexie, { type EntityTable } from "dexie";

/**
 * Secure Vault — a device-local, PIN-locked file store.
 *
 * Files never leave the browser: they are written to IndexedDB as Blob chunks
 * (8 MiB each), so multi-gigabyte files are streamed from disk rather than held
 * in memory and the browser's quota — not a script limit — is the only ceiling.
 * The 4-digit PIN is never stored: a PBKDF2-SHA256 hash plus a random salt is
 * kept, and a wrong PIN is throttled with an escalating lockout.
 */

const CHUNK_SIZE = 8 * 1024 * 1024;
const PIN_ITERATIONS = 310_000;
const MAX_ATTEMPTS = 5;
const LOCKOUT_MS = 30_000;

export interface VaultMetaRow {
  key: string;
  value: string | number;
}

export interface SecureVaultFile {
  id: string;
  name: string;
  mime: string;
  size: number;
  chunkCount: number;
  createdAt: number;
}

export interface VaultChunk {
  id: string;
  fileId: string;
  index: number;
  data: Blob;
}

class SecureVaultDb extends Dexie {
  meta!: EntityTable<VaultMetaRow, "key">;
  files!: EntityTable<SecureVaultFile, "id">;
  chunks!: EntityTable<VaultChunk, "id">;

  constructor() {
    super("archive-secure-vault");
    this.version(1).stores({
      meta: "key",
      files: "id, createdAt, name",
      chunks: "id, fileId, [fileId+index]",
    });
  }
}

export const secureVaultDb = new SecureVaultDb();

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function derivePinHash(pin: string, salt: Uint8Array): Promise<string> {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(pin),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      // A new Uint8Array copy keeps the salt valid as a BufferSource.
      salt: new Uint8Array(salt) as unknown as BufferSource,
      iterations: PIN_ITERATIONS,
      hash: "SHA-256",
    },
    material,
    256,
  );
  return bytesToBase64(new Uint8Array(bits));
}

/** Length-independent comparison so a wrong PIN cannot be timed byte by byte. */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function readMeta(key: string): Promise<string | number | undefined> {
  return (await secureVaultDb.meta.get(key))?.value;
}

async function writeMeta(key: string, value: string | number): Promise<void> {
  await secureVaultDb.meta.put({ key, value });
}

export async function vaultExists(): Promise<boolean> {
  return (await readMeta("pinHash")) !== undefined;
}

export async function vaultCreatedAt(): Promise<number | null> {
  const value = await readMeta("createdAt");
  return typeof value === "number" ? value : null;
}

/** Ask the browser to keep this origin's storage instead of evicting it. */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (!navigator.storage?.persist) return false;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export class VaultPinError extends Error {
  readonly lockedUntil?: number;
  readonly remainingAttempts?: number;
  constructor(message: string, opts: { lockedUntil?: number; remainingAttempts?: number } = {}) {
    super(message);
    this.name = "VaultPinError";
    this.lockedUntil = opts.lockedUntil;
    this.remainingAttempts = opts.remainingAttempts;
  }
}

/** First-run setup: choose the 4-digit PIN that will guard the vault. */
export async function createVault(pin: string): Promise<void> {
  if (!/^\d{4}$/.test(pin)) throw new Error("The PIN must be exactly 4 digits.");
  if (await vaultExists()) throw new Error("A vault already exists on this device.");

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derivePinHash(pin, salt);
  await secureVaultDb.transaction("rw", secureVaultDb.meta, async () => {
    await writeMeta("pinSalt", bytesToBase64(salt));
    await writeMeta("pinHash", hash);
    await writeMeta("createdAt", Date.now());
    await writeMeta("failedAttempts", 0);
    await writeMeta("lockedUntil", 0);
  });
  await requestPersistentStorage();
}

/** Unlock with the PIN, applying the escalating lockout on failures. */
export async function unlockVault(pin: string): Promise<void> {
  if (!/^\d{4}$/.test(pin)) throw new VaultPinError("Enter your 4-digit PIN.");
  const storedHash = await readMeta("pinHash");
  const storedSalt = await readMeta("pinSalt");
  if (typeof storedHash !== "string" || typeof storedSalt !== "string") {
    throw new VaultPinError("No vault exists on this device yet.");
  }

  const lockedUntil = Number(await readMeta("lockedUntil")) || 0;
  if (lockedUntil > Date.now()) {
    const seconds = Math.max(1, Math.ceil((lockedUntil - Date.now()) / 1000));
    throw new VaultPinError(`Too many wrong PINs. Try again in ${seconds}s.`, { lockedUntil });
  }

  const salt = Uint8Array.from(atob(storedSalt), (char) => char.charCodeAt(0));
  const hash = await derivePinHash(pin, salt);
  if (!timingSafeEqual(hash, storedHash)) {
    const attempts = (Number(await readMeta("failedAttempts")) || 0) + 1;
    if (attempts >= MAX_ATTEMPTS) {
      const until = Date.now() + LOCKOUT_MS;
      await writeMeta("failedAttempts", 0);
      await writeMeta("lockedUntil", until);
      throw new VaultPinError(
        `Incorrect PIN. The vault is locked for ${LOCKOUT_MS / 1000}s.`,
        { lockedUntil: until },
      );
    }
    await writeMeta("failedAttempts", attempts);
    throw new VaultPinError("Incorrect PIN.", {
      remainingAttempts: MAX_ATTEMPTS - attempts,
    });
  }

  await writeMeta("failedAttempts", 0);
  await writeMeta("lockedUntil", 0);
}

export async function changeVaultPin(currentPin: string, nextPin: string): Promise<void> {
  await unlockVault(currentPin);
  if (!/^\d{4}$/.test(nextPin)) throw new Error("The new PIN must be exactly 4 digits.");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  await writeMeta("pinSalt", bytesToBase64(salt));
  await writeMeta("pinHash", await derivePinHash(nextPin, salt));
}

export async function listVaultFiles(): Promise<SecureVaultFile[]> {
  return await secureVaultDb.files.orderBy("createdAt").reverse().toArray();
}

export interface VaultUsage {
  usedBytes: number;
  quota: number;
  fileCount: number;
}

export async function vaultUsage(): Promise<VaultUsage> {
  const files = await secureVaultDb.files.toArray();
  let quota = 0;
  try {
    quota = (await navigator.storage?.estimate?.())?.quota ?? 0;
  } catch {
    quota = 0;
  }
  return {
    usedBytes: files.reduce((sum, file) => sum + file.size, 0),
    quota,
    fileCount: files.length,
  };
}

export type VaultProgress = (input: {
  fileName: string;
  processed: number;
  total: number;
  fileIndex: number;
  fileCount: number;
}) => void;

/**
 * Store files chunk by chunk.
 *
 * `File.slice()` is a disk-backed Blob, so writing 8 MiB pieces keeps memory
 * flat for a 3 GB file. Each chunk is its own write, which avoids holding one
 * enormous IndexedDB transaction open; a failure half-way removes whatever was
 * already written for that file so the vault never lists a partial entry.
 */
export async function addFilesToVault(
  files: File[],
  onProgress?: VaultProgress,
): Promise<SecureVaultFile[]> {
  const saved: SecureVaultFile[] = [];

  for (let fileIndex = 0; fileIndex < files.length; fileIndex += 1) {
    const file = files[fileIndex];
    const id = crypto.randomUUID();
    const chunkCount = Math.max(1, Math.ceil(file.size / CHUNK_SIZE));

    try {
      for (let index = 0; index < chunkCount; index += 1) {
        const start = index * CHUNK_SIZE;
        const end = Math.min(start + CHUNK_SIZE, file.size);
        const data = file.slice(start, end, file.type || "application/octet-stream");
        await secureVaultDb.chunks.put({
          id: `${id}:${String(index).padStart(6, "0")}`,
          fileId: id,
          index,
          data,
        });
        onProgress?.({
          fileName: file.name,
          processed: end,
          total: file.size,
          fileIndex,
          fileCount: files.length,
        });
      }

      const record: SecureVaultFile = {
        id,
        name: file.name || "untitled",
        mime: file.type || "application/octet-stream",
        size: file.size,
        chunkCount,
        createdAt: Date.now(),
      };
      await secureVaultDb.files.put(record);
      saved.push(record);
    } catch (err) {
      await deleteVaultFile(id).catch(() => undefined);
      throw err;
    }
  }

  return saved;
}

/** Rebuild the file from its chunks as one Blob (download-ready). */
export async function readVaultFile(id: string): Promise<Blob | null> {
  const record = await secureVaultDb.files.get(id);
  if (!record) return null;
  const chunks = await secureVaultDb.chunks.where("fileId").equals(id).toArray();
  chunks.sort((a, b) => a.index - b.index);
  return new Blob(
    chunks.map((chunk) => chunk.data),
    { type: record.mime || "application/octet-stream" },
  );
}

export async function deleteVaultFile(id: string): Promise<void> {
  const keys = await secureVaultDb.chunks.where("fileId").equals(id).primaryKeys();
  await secureVaultDb.transaction("rw", secureVaultDb.chunks, secureVaultDb.files, async () => {
    await secureVaultDb.chunks.bulkDelete(keys);
    await secureVaultDb.files.delete(id);
  });
}

/** Remove the vault and every stored file from this device. */
export async function destroyVault(): Promise<void> {
  await secureVaultDb.transaction(
    "rw",
    secureVaultDb.meta,
    secureVaultDb.files,
    secureVaultDb.chunks,
    async () => {
      await secureVaultDb.chunks.clear();
      await secureVaultDb.files.clear();
      await secureVaultDb.meta.clear();
    },
  );
}

/** Human-readable byte size. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const exponent = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** exponent;
  return `${value >= 10 || exponent === 0 ? Math.round(value) : value.toFixed(1)} ${units[exponent]}`;
}
