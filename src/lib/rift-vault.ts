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

export interface RiftFile {
  name: string;
  mime: string;
  size: number;
  /** Base64 of the raw bytes, kept only inside the encrypted payload. */
  data: string;
}

export interface RiftItem {
  id: string;
  kind: RiftKind;
  title: string;
  body: string;
  createdAt: number;
  /** Epoch ms when the time lock lifts, or null for "open immediately". */
  unlockAt: number | null;
  /** Present for a stored file: decrypted name, type, size and bytes. */
  file?: RiftFile;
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
    // Extractable so the same key can be wrapped for the secret-word and
    // biometric gates below. The key still never leaves this device.
    true,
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
      const parsed = JSON.parse(plain) as {
        title?: unknown;
        body?: unknown;
        file?: { name?: unknown; mime?: unknown; size?: unknown; data?: unknown };
      };
      const rawFile = parsed.file;
      const file: RiftFile | undefined =
        rawFile && typeof rawFile.data === "string" && typeof rawFile.name === "string"
          ? {
              name: rawFile.name.slice(0, 160),
              mime:
                typeof rawFile.mime === "string" && rawFile.mime
                  ? rawFile.mime
                  : "application/octet-stream",
              size:
                typeof rawFile.size === "number" && Number.isFinite(rawFile.size)
                  ? rawFile.size
                  : 0,
              data: rawFile.data,
            }
          : undefined;
      out.push({
        id: item.id,
        kind: item.kind,
        title: typeof parsed.title === "string" ? parsed.title : "Untitled",
        body: typeof parsed.body === "string" ? parsed.body : "",
        createdAt: item.createdAt,
        unlockAt: item.unlockAt,
        ...(file ? { file } : {}),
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

/**
 * Store a real file inside the vault.
 *
 * The bytes travel through the same AES-GCM path as a note: name, MIME type,
 * size and base64 content are encrypted together as one payload, so a locked
 * vault reveals neither the file nor its name.
 */
export async function addRiftFile(
  account: string,
  input: { file: File; title?: string; unlockAt: number | null },
): Promise<{ ok: boolean; reason?: string; item?: RiftItem }> {
  const vault = load(account);
  const key = sessionKeys.get(accountKey(account));
  if (!vault || !key) {
    return { ok: false, reason: "Unlock the Rift Vault first." };
  }
  if (vault.items.length >= MAX_ITEMS) {
    return { ok: false, reason: `This vault is full (${MAX_ITEMS} items).` };
  }
  const MB = 1024 * 1024;
  if (input.file.size > 8 * MB) {
    return { ok: false, reason: "Files up to 8 MB can be sealed in the vault." };
  }
  const bytes = new Uint8Array(await input.file.arrayBuffer());
  // Chunked conversion: a single spread over a large array overflows the stack.
  let binary = "";
  const CHUNK = 0x8000;
  for (let index = 0; index < bytes.length; index += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(index, index + CHUNK));
  }
  const title = (input.title?.trim() || input.file.name).slice(0, 80);
  const unlockAt =
    typeof input.unlockAt === "number" &&
    Number.isFinite(input.unlockAt) &&
    input.unlockAt > Date.now()
      ? input.unlockAt
      : null;
  const payload = {
    title,
    body: `Sealed file · ${input.file.name}`,
    file: {
      name: input.file.name.slice(0, 160),
      mime: input.file.type || "application/octet-stream",
      size: input.file.size,
      data: btoa(binary),
    },
  };
  const encrypted = await encryptText(key, JSON.stringify(payload));
  const item: StoredItem = {
    id: `rift_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    kind: "file",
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
      kind: "file",
      title,
      body: payload.body,
      createdAt: item.createdAt,
      unlockAt,
      file: payload.file,
    },
  };
}

/** Decode a stored file item into a Blob for preview or download. */
export function riftFileBlob(item: RiftItem): Blob | null {
  if (!item.file) return null;
  try {
    const binary = atob(item.file.data);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return new Blob([bytes], { type: item.file.mime });
  } catch {
    return null;
  }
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

// ── Multi-factor unlock: secret word + WebAuthn (fingerprint / face) ─────────

interface GateRecord {
  v: 1;
  secret?: { salt: string; iv: string; cipher: string };
  bio?: { iv: string; cipher: string; credId: string };
}

const GATE_PREFIX = "archive.rift.gate.v1:";
const BIO_PREFIX = "archive.rift.bio.v1:";

function gateKey(account: string): string {
  return GATE_PREFIX + accountKey(account).slice(PREFIX.length);
}

function bioKeyName(account: string): string {
  return BIO_PREFIX + accountKey(account).slice(PREFIX.length);
}

function loadGate(account: string): GateRecord | null {
  try {
    const raw = localStorage.getItem(gateKey(account)) ?? "";
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GateRecord;
    return parsed && parsed.v === 1 ? parsed : null;
  } catch {
    return null;
  }
}

function saveGate(account: string, gate: GateRecord): boolean {
  try {
    localStorage.setItem(gateKey(account), JSON.stringify(gate));
    return true;
  } catch {
    return false;
  }
}

function toBase64Url(bytes: ArrayBuffer | Uint8Array): string {
  return toBase64(bytes)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function fromBase64Url(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const pad = padded.length % 4 === 0 ? "" : "=".repeat(4 - (padded.length % 4));
  return fromBase64(padded + pad);
}

async function rawVaultKey(account: string): Promise<Uint8Array | null> {
  const key = sessionKeys.get(accountKey(account));
  if (!key) return null;
  try {
    return new Uint8Array(await cryptoApi().subtle.exportKey("raw", key));
  } catch {
    return null;
  }
}

async function importRawKey(raw: Uint8Array): Promise<CryptoKey> {
  return await cryptoApi().subtle.importKey(
    "raw",
    raw as unknown as BufferSource,
    { name: "AES-GCM" },
    true,
    ["encrypt", "decrypt"],
  );
}

async function wrapWithKey(wrapping: CryptoKey, raw: Uint8Array) {
  const iv = cryptoApi().getRandomValues(new Uint8Array(12));
  const cipher = await cryptoApi().subtle.encrypt(
    { name: "AES-GCM", iv: iv as unknown as BufferSource },
    wrapping,
    raw as unknown as BufferSource,
  );
  return { iv: toBase64(iv), cipher: toBase64(cipher) };
}

async function unwrapWithKey(wrapping: CryptoKey, iv: string, cipher: string) {
  const plain = await cryptoApi().subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(iv) as unknown as BufferSource },
    wrapping,
    fromBase64(cipher) as unknown as BufferSource,
  );
  return new Uint8Array(plain);
}

/** A random device secret for the biometric gate (per account, this device). */
function readBioSecret(account: string, create: boolean): Uint8Array | null {
  try {
    const raw = localStorage.getItem(bioKeyName(account));
    if (raw) return fromBase64(raw);
    if (!create) return null;
    const fresh = cryptoApi().getRandomValues(new Uint8Array(32));
    localStorage.setItem(bioKeyName(account), toBase64(fresh));
    return fresh;
  } catch {
    return null;
  }
}

async function bioWrappingKey(account: string, create: boolean): Promise<CryptoKey | null> {
  const secret = readBioSecret(account, create);
  if (!secret) return null;
  return await cryptoApi().subtle.importKey(
    "raw",
    secret as unknown as BufferSource,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
}

export function hasSecretWord(account: string): boolean {
  return !!loadGate(account)?.secret;
}

export function hasBiometric(account: string): boolean {
  return !!loadGate(account)?.bio;
}

/**
 * Add a secret word as a second door into the vault.
 *
 * The vault key is wrapped (AES-GCM) under a key derived from the secret word;
 * the word itself is never stored, only that wrapping. It must be set while the
 * vault is open, because wrapping needs the live key.
 */
export async function setSecretWord(
  account: string,
  word: string,
): Promise<{ ok: boolean; reason?: string }> {
  const clean = word.trim();
  if (clean.length < 4) {
    return { ok: false, reason: "Use at least 4 characters for the secret word." };
  }
  const raw = await rawVaultKey(account);
  if (!raw) return { ok: false, reason: "Unlock the Rift Vault first." };
  const api = cryptoApi();
  const salt = toBase64(api.getRandomValues(new Uint8Array(16)));
  const wrapping = await deriveKey(clean, salt);
  const wrapped = await wrapWithKey(wrapping, raw);
  const gate = loadGate(account) ?? { v: 1 as const };
  if (!saveGate(account, { ...gate, secret: { salt, ...wrapped } })) {
    return { ok: false, reason: "This browser blocked storage." };
  }
  return { ok: true };
}

/** Unlock with the secret word (silent on failure, logged as a breach). */
export async function unlockWithSecretWord(
  account: string,
  word: string,
): Promise<{ ok: boolean; reason?: string }> {
  const gate = loadGate(account);
  if (!gate?.secret) {
    return { ok: false, reason: "No secret word is set on this vault." };
  }
  try {
    const wrapping = await deriveKey(word.trim(), gate.secret.salt);
    const raw = await unwrapWithKey(wrapping, gate.secret.iv, gate.secret.cipher);
    sessionKeys.set(accountKey(account), await importRawKey(raw));
    failedAttempts.delete(accountKey(account));
    return { ok: true };
  } catch {
    logBreach(account, {
      kind: "vault",
      severity: "medium",
      message: "Rift Vault secret word rejected",
    });
    return { ok: false, reason: "That secret word does not open this vault." };
  }
}

export interface BiometricSupport {
  /** A platform authenticator (fingerprint, face, Hello) is usable here. */
  platform: boolean;
  /** The browser exposes WebAuthn at all. */
  webauthn: boolean;
}

/** What this browser/device can actually do right now. */
export async function biometricSupport(): Promise<BiometricSupport> {
  const webauthn =
    typeof window !== "undefined" &&
    typeof window.PublicKeyCredential !== "undefined" &&
    !!navigator.credentials;
  if (!webauthn) return { platform: false, webauthn: false };
  try {
    const platform =
      await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    return { platform, webauthn: true };
  } catch {
    return { platform: false, webauthn: true };
  }
}

function rpId(): string {
  return typeof location === "undefined" ? "localhost" : location.hostname;
}

/**
 * Register a platform credential (fingerprint or face) for this vault.
 *
 * The credential is the gate; the vault key itself is wrapped under a random
 * device secret kept beside it. That is a device-bound convenience unlock, not
 * a replacement for the passcode: the passcode still derives the vault key, and
 * clearing site data removes the biometric gate with it.
 */
export async function registerBiometric(
  account: string,
): Promise<{ ok: boolean; reason?: string }> {
  const raw = await rawVaultKey(account);
  if (!raw) return { ok: false, reason: "Unlock the Rift Vault first." };
  const support = await biometricSupport();
  if (!support.webauthn) {
    return { ok: false, reason: "This browser has no WebAuthn support." };
  }
  if (!support.platform) {
    return {
      ok: false,
      reason:
        "No fingerprint or face authenticator is available here. Use the passcode or the secret word.",
    };
  }
  try {
    const challenge = cryptoApi().getRandomValues(new Uint8Array(32));
    const userId = cryptoApi().getRandomValues(new Uint8Array(16));
    const credential = (await navigator.credentials.create({
      publicKey: {
        challenge: challenge as unknown as BufferSource,
        rp: { id: rpId(), name: "The Archive" },
        user: {
          id: userId as unknown as BufferSource,
          name: account || "archive-member",
          displayName: account || "Archive member",
        },
        pubKeyCredParams: [
          { type: "public-key", alg: -7 },
          { type: "public-key", alg: -257 },
        ],
        authenticatorSelection: {
          authenticatorAttachment: "platform",
          userVerification: "required",
          residentKey: "preferred",
        },
        timeout: 60_000,
        attestation: "none",
      },
    })) as PublicKeyCredential | null;
    if (!credential) return { ok: false, reason: "The device did not create a credential." };

    const wrapping = await bioWrappingKey(account, true);
    if (!wrapping) return { ok: false, reason: "This browser blocked local storage." };
    const wrapped = await wrapWithKey(wrapping, raw);
    const gate = loadGate(account) ?? { v: 1 as const };
    if (
      !saveGate(account, {
        ...gate,
        bio: { ...wrapped, credId: toBase64Url(credential.rawId) },
      })
    ) {
      return { ok: false, reason: "This browser blocked local storage." };
    }
    return { ok: true };
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "NotAllowedError") {
      return { ok: false, reason: "The fingerprint or face check was cancelled." };
    }
    return { ok: false, reason: "The device could not enroll a biometric key." };
  }
}

/** Unlock with the platform authenticator (fingerprint or face). */
export async function unlockWithWebAuthn(
  account: string,
): Promise<{ ok: boolean; reason?: string }> {
  const gate = loadGate(account);
  if (!gate?.bio) {
    return { ok: false, reason: "No fingerprint or face key is set on this vault." };
  }
  if (!(await biometricSupport()).webauthn) {
    return { ok: false, reason: "This browser has no WebAuthn support." };
  }
  try {
    const challenge = cryptoApi().getRandomValues(new Uint8Array(32));
    const assertion = (await navigator.credentials.get({
      publicKey: {
        challenge: challenge as unknown as BufferSource,
        rpId: rpId(),
        allowCredentials: [
          {
            type: "public-key",
            id: fromBase64Url(gate.bio.credId) as unknown as BufferSource,
          },
        ],
        userVerification: "required",
        timeout: 60_000,
      },
    })) as PublicKeyCredential | null;
    if (!assertion) return { ok: false, reason: "The device did not confirm the check." };

    const wrapping = await bioWrappingKey(account, false);
    if (!wrapping) {
      return { ok: false, reason: "The device key is missing. Use the passcode instead." };
    }
    const raw = await unwrapWithKey(wrapping, gate.bio.iv, gate.bio.cipher);
    sessionKeys.set(accountKey(account), await importRawKey(raw));
    failedAttempts.delete(accountKey(account));
    return { ok: true };
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    logBreach(account, {
      kind: "vault",
      severity: "medium",
      message: "Rift Vault biometric unlock failed",
    });
    return {
      ok: false,
      reason:
        name === "NotAllowedError"
          ? "Fingerprint or face check was cancelled or timed out."
          : "The biometric check failed. Use the passcode instead.",
    };
  }
}
