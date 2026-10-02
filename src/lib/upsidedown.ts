import Dexie, { type EntityTable } from "dexie";

/**
 * The Upside Down — a secret ghost account that lives *outside* everything
 * standard: its own IndexedDB database, its own localStorage namespace, and
 * its own handle. Nothing here is ever visible to the account switcher, the
 * shared feed, or the standard vault.
 */

export interface UdFile {
  id: string;
  name: string;
  mime: string;
  originalSize: number;
  compressedSize: number;
  data: ArrayBuffer;
  note?: string;
  createdAt: number;
}

export interface UdProfile {
  handle: string;
  createdAt: number;
  entryCount: number;
}

const PROFILE_KEY = "archive.ud.profile";
const SESSION_KEY = "archive.ud.unlocked";

class UpsideDownDb extends Dexie {
  files!: EntityTable<UdFile, "id">;

  constructor() {
    super("archive-upside-down");
    this.version(1).stores({ files: "id, createdAt" });
  }
}

export const udDb = new UpsideDownDb();

const FIRST = ["will", "mike", "dustin", "lucas", "max", "erica", "frankie", "ten"];
const LAST = ["hawkins", "byers", "hopper", "dingle", "wheeler", "munson", "mayhem"];

export function randomHandle(): string {
  const a = FIRST[Math.floor(Math.random() * FIRST.length)];
  const b = LAST[Math.floor(Math.random() * LAST.length)];
  return `@${a}_${b}`;
}

/** The ghost handle is generated once, on first entry into the Upside Down. */
export function getUdProfile(): UdProfile {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (raw) return JSON.parse(raw) as UdProfile;
  } catch {
    /* private mode */
  }
  const profile: UdProfile = {
    handle: randomHandle(),
    createdAt: Date.now(),
    entryCount: 0,
  };
  saveUdProfile(profile);
  return profile;
}

export function saveUdProfile(profile: UdProfile): void {
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  } catch {
    /* private mode */
  }
}

export function addUdEntry(): void {
  const p = getUdProfile();
  saveUdProfile({ ...p, entryCount: p.entryCount + 1 });
}

export async function listUdFiles(): Promise<UdFile[]> {
  return await udDb.files.orderBy("createdAt").reverse().toArray();
}

export async function saveUdFile(input: Omit<UdFile, "id" | "createdAt">): Promise<UdFile> {
  const file: UdFile = { id: crypto.randomUUID(), createdAt: Date.now(), ...input };
  await udDb.files.put(file);
  addUdEntry();
  return file;
}

export async function deleteUdFile(id: string): Promise<void> {
  await udDb.files.delete(id);
}

export async function udStorageBytes(): Promise<number> {
  const rows = await udDb.files.toArray();
  return rows.reduce((sum, f) => sum + (f.compressedSize || 0), 0);
}

/** Unlocked state is per-tab-session only: closing the tab re-locks it. */
export function isUdUnlocked(): boolean {
  try {
    return sessionStorage.getItem(SESSION_KEY) === "1";
  } catch {
    return false;
  }
}

export function setUdUnlocked(open: boolean): void {
  try {
    if (open) sessionStorage.setItem(SESSION_KEY, "1");
    else sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* private mode */
  }
}

/** Nuke the whole alternate timeline. */
export async function eraseUd(): Promise<void> {
  await udDb.files.clear();
  try {
    localStorage.removeItem(PROFILE_KEY);
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* private mode */
  }
}