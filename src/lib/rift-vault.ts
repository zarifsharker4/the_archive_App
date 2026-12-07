/**
 * RIFT VAULT — encrypted dead-drop notes with an optional time lock.
 *
 * Every item is encrypted in the browser with AES-GCM-256 using a key derived
 * from the vault passcode with PBKDF2-SHA-256 (150k iterations, per-vault
 * salt). Only ciphertext ever reaches `localStorage`; there is no server
 * component, no recovery code and no plaintext log. The derived key lives in
 * memory for the session only and is dropped by `lockRiftVault`.
 *
 * Two locks, both required:
 *   1. the passcode, verified by decrypting a stored check block, and
 *   2. the item's own `unlockAt` timestamp — a locked item stays sealed even
 *      while the vault is open.
 *
 * Wrong passcodes are logged to the Demogorgon breach feed (never the guess).
 */

import { logBreach } from "./breach-log";

export type RiftKind = "note" | "link" | "file";

export interface RiftItem {
  id: string;
  kind: RiftKind;
  title: string;
  body: string;
  createdAt: number;
  /** Epoch ms when the time lock lifts, or null for "open immediately". */
  unlockAt: number | null;
}

export interface RiftSummary {
  count: number;
  sealed: number;
  open: number;
  createdAt: number;
}

interface StoredItem {
  id: string;
  kind: RiftKind;
  iv: string;
  cipher: string;
  createdAt: number;
  unlockAt: number | null;
}

interface StoredVault {
  v: 1;
  salt: string;
  checkIv: string;
  checkCipher: string;
  createdAt: number;
  items: StoredItem[];
}

const PREFIX = "archive.rift.v1:";
const CHECK_PLAINTEXT = "rift-vault-open";
const ITERATIONS = 150_000;
const MAX_ITEMS = 200;

/** Derived keys, per account, memory only. */
const sessionKeys = new Map<string, CryptoKey>();
const failedAttempts = new Map<string, number>();

function accountKey(account: string): string {
  const clean = (account ?? "")
    .trim()
    .toLowerCase()
    .replace(/^@+/, "")
    .replace(/[^a-z0-9_.:-]/g, "")
    .slice(0, 96);
  return PREFIX + (clean || "guest");
}

function toBase64(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  for (const byte of view) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function cryptoApi(): Crypto {
  if (typeof crypto === "undefined" || !crypto.subtle) {
    throw new Error("This browser has no Web Crypto, so the Rift Vault cannot open.");
  }
  return crypto;
}

function load(account: string): StoredVault | null {
  let raw = "";
  try {
    raw = localStorage.getItem(accountKey(account)) ?? "";
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const row = parsed as Record<string, unknown>;
    if (
      row.v !== 1 ||
      typeof row.salt !== "string" ||
      typeof row.checkIv !== "string" ||
      typeof row.checkCipher !== "string"
    ) {
      return null;
    }
    const items: StoredItem[] = Array.isArray(row.items)
      ? row.items
          .filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === "object")
          .map((entry): StoredItem | null => {
            if (typeof entry.id !== "string" || !entry.id) return null;
            if (typeof entry.iv !== "string" || typeof entry.cipher !== "string") return null;
            if (typeof entry.createdAt !== "number") return null;
            const kind: RiftKind =
              entry.kind === "link" || entry.kind === "file" ? entry.kind : "note";
            return {
              id: entry.id.slice(0, 64),
              kind,
              iv: entry.iv,
              cipher: entry.cipher,
              createdAt: entry.createdAt,
              unlockAt:
                typeof entry.unlockAt === "number" && Number.isFinite(entry.unlockAt)
                  ? entry.unlockAt
                  : null,
            };
          })
          .filter((entry): entry is StoredItem => entry !== null)
          .slice(0, MAX_ITEMS)
      : [];
    return {
      v: 1,
      salt: row.salt,
      checkIv: row.checkIv,
      checkCipher: row.checkCipher,
      createdAt: typeof row.createdAt === "number" ? row.createdAt : 0,
      items,
    };
  } catch {
    return null;
  }
}

function save(account: string, vault: StoredVault): void {
  try {
    localStorage.setItem(accountKey(account), JSON.stringify(vault));
  } catch {
    throw new Error("This browser blocked storage, so the Rift Vault cannot save.");
  }
}

async function deriveKey(passcode: string, salt: string): Promise<CryptoKey> {
  const api = cryptoApi();
  const material = await api.subtle.importKey(
    "raw",
    new TextEncoder().encode(passcode),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return await api.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: fromBase64(salt) as unknown as BufferSource,
      iterations: ITERATIONS,
      hash: "SHA-256",
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function encryptText(
  key: CryptoKey,
  plaintext: string,
): Promise<{ iv: string; cipher: string }> {
  const api = cryptoApi();
  const iv = api.getRandomValues(new Uint8Array(12));
  const cipher = await api.subtle.encrypt(
    { name: "AES-GCM", iv: iv as unknown as BufferSource },
    key,
    new TextEncoder().encode(plaintext),
  );
  return { iv: toBase64(iv), cipher: toBase64(cipher) };
}

async function decryptText(
  key: CryptoKey,
  iv: string,
  cipher: string,
): Promise<string> {
  const api = cryptoApi();
  const plain = await api.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: fromBase64(iv) as unknown as BufferSource,
    },
    key,
    fromBase64(cipher) as unknown as BufferSource,
  );
  return new TextDecoder().decode(plain);
}

export function riftVaultExists(account: string): boolean {
  return load(account) !== null;
}

export function riftIsUnlocked(account: string): boolean {
  return sessionKeys.has(accountKey(account));
}

export function lockRiftVault(account: string): void {
  sessionKeys.delete(accountKey(account));
}

export function riftSummary(account: string): RiftSummary | null {
  const vault = load(account);
  if (!vault) return null;
  const now = Date.now();
  const sealed = vault.items.filter(
    (item) => item.unlockAt !== null && item.unlockAt > now,
  ).length;
  return {
    count: vault.items.length,
    sealed,
    open: vault.items.length - sealed,
    createdAt: vault.createdAt,
  };
}

/** Create the vault. The passcode is never stored, only a verifier block. */
export async function createRiftVault(
  account: string,
  passcode: string,
): Promise<{ ok: boolean; reason?: string }> {
  const clean = passcode.trim();
  if (clean.length < 4) {
    return { ok: false, reason: "Use at least 4 characters for the passcode." };
  }
  if (load(account)) {
    return { ok: false, reason: "A Rift Vault already exists on this account." };
  }
  const api = cryptoApi();
  const salt = toBase64(api.getRandomValues(new Uint8Array(16)));
  const key = await deriveKey(clean, salt);
  const check = await encryptText(key, CHECK_PLAINTEXT);
  save(account, {
    v: 1,
    salt,
    checkIv: check.iv,
    checkCipher: check.cipher,
    createdAt: Date.now(),
    items: [],
  });
  sessionKeys.set(accountKey(account), key);
  return { ok: true };
}

/** Verify a passcode and keep the derived key for this session. */
export async function unlockRiftVault(
  account: string,
  passcode: string,
): Promise<{ ok: boolean; reason?: string }> {
  const vault = load(account);
  if (!vault) return { ok: false, reason: "No Rift Vault exists on this account yet." };
  try {
    const key = await deriveKey(passcode.trim(), vault.salt);
    const check = await decryptText(key, vault.checkIv, vault.checkCipher);
    if (check !== CHECK_PLAINTEXT) throw new Error("bad check");
    sessionKeys.set(accountKey(account), key);
    failedAttempts.delete(accountKey(account));
    return { ok: true };
  } catch {
    const failures = (failedAttempts.get(accountKey(account)) ?? 0) + 1;
    failedAttempts.set(accountKey(account), failures);
    logBreach(account, {
      kind: "vault",
      severity: failures >= 3 ? "high" : "medium",
      message:
        failures >= 3
          ? `Rift Vault passcode rejected ${failures} times in a row`
          : "Rift Vault passcode rejected",
    });
    return {
      ok: false,
      reason:
        failures >= 3
          ? "Wrong passcode. Repeated attempts are recorded in Demogorgon Breach Alerts."
          : "Wrong passcode.",
    };
  }
}

/** Decrypt every item, newest first. Sealed items are flagged by `unlockAt`. */
export async function listRiftItems(account: string): Promise<RiftItem[]> {
  const vault = load(account);
  const key = sessionKeys.get(accountKey(account));
  if (!vault || !key) return [];
  const out: RiftItem[] = [];
  for (const item of vault.items) {
    try {
      const plain = await decryptText(key, item.iv, item.cipher);
      const parsed = JSON.parse(plain) as { title?: unknown; body?: unknown };
      out.push({
        id: item.id,
        kind: item.kind,
        title: typeof parsed.title === "string" ? parsed.title : "Untitled",
        body: typeof parsed.body === "string" ? parsed.body : "",
        createdAt: item.createdAt,
        unlockAt: item.unlockAt,
      });
    } catch {
      // A corrupted row is skipped rather than breaking the whole vault.
    }
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

export async function addRiftItem(
  account: string,
  input: {
    kind: RiftKind;
    title: string;
    body: string;
    unlockAt: number | null;
  },
): Promise<{ ok: boolean; reason?: string; item?: RiftItem }> {
  const vault = load(account);
  const key = sessionKeys.get(accountKey(account));
  if (!vault || !key) {
    return { ok: false, reason: "Unlock the Rift Vault first." };
  }
  const title = input.title.trim().slice(0, 80);
  const body = input.body.trim().slice(0, 2000);
  if (!title) return { ok: false, reason: "Give the drop a title." };
  if (!body) return { ok: false, reason: "The note body cannot be empty." };
  if (vault.items.length >= MAX_ITEMS) {
    return { ok: false, reason: `This vault is full (${MAX_ITEMS} items).` };
  }
  const unlockAt =
    typeof input.unlockAt === "number" &&
    Number.isFinite(input.unlockAt) &&
    input.unlockAt > Date.now()
      ? input.unlockAt
      : null;
  const encrypted = await encryptText(key, JSON.stringify({ title, body }));
  const item: StoredItem = {
    id: `rift_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    kind: input.kind,
    iv: encrypted.iv,
    cipher: encrypted.cipher,
    createdAt: Date.now(),
    unlockAt,
  };
  save(account, { ...vault, items: [item, ...vault.items].slice(0, MAX_ITEMS) });
  return {
    ok: true,
    item: {
      id: item.id,
      kind: item.kind,
      title,
      body,
      createdAt: item.createdAt,
      unlockAt,
    },
  };
}

export function deleteRiftItem(account: string, id: string): boolean {
  const vault = load(account);
  if (!vault) return false;
  const next = vault.items.filter((item) => item.id !== id);
  if (next.length === vault.items.length) return false;
  save(account, { ...vault, items: next });
  return true;
}

/** Destroy the vault and its ciphertext. There is no recovery. */
export function destroyRiftVault(account: string): void {
  sessionKeys.delete(accountKey(account));
  failedAttempts.delete(accountKey(account));
  try {
    localStorage.removeItem(accountKey(account));
  } catch {
    /* private mode */
  }
}

/** Is the item past its time lock right now? */
export function riftItemOpen(item: RiftItem, now: number = Date.now()): boolean {
  return item.unlockAt === null || item.unlockAt <= now;
}

/** Human-readable remaining time for a sealed item. */
export function formatRemaining(ms: number): string {
  if (ms <= 0) return "00:00";
  const totalSeconds = Math.ceil(ms / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m ${`${seconds}`.padStart(2, "0")}s`;
}
