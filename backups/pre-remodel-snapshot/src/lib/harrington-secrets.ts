/**
 * Harrington AI — Project Secrets.
 *
 * Tokens Harrington's automation needs, kept on this device and never sent to
 * The Archive's deployment:
 *
 *   github — a Personal Access Token used directly from this browser against
 *            api.github.com (see `harrington-github.ts`, which owns that key so
 *            wiping projects can never orphan a credential).
 *   convex — a Convex deploy key / access token for project workflows, stored
 *            under its own localStorage key.
 *
 * Values are read only when a workflow runs. The UI always renders a masked
 * value (`maskSecret`) until the holder explicitly reveals it.
 */

import { readGitHubTarget, writeGitHubTarget } from "./harrington-github";

const CONVEX_TOKEN_KEY = "archive.harrington.convex-token";

export type HarringtonSecretId = "github" | "convex";

export interface SecretField {
  id: HarringtonSecretId;
  label: string;
  placeholder: string;
  hint: string;
}

export const SECRET_FIELDS: readonly SecretField[] = [
  {
    id: "github",
    label: "GitHub token",
    placeholder: "ghp_… or github_pat_…",
    hint: "Repository read/write. Sent only to api.github.com.",
  },
  {
    id: "convex",
    label: "Convex token",
    placeholder: "prod:… deploy key",
    hint: "Used for Convex project workflows from this device.",
  },
] as const;

function readLocal(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function writeLocal(key: string, value: string): void {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    /* private mode — the secret simply does not persist */
  }
}

export function readSecret(id: HarringtonSecretId): string {
  if (id === "convex") return readLocal(CONVEX_TOKEN_KEY);
  // Single source of truth for the GitHub token: the GitHub delivery module.
  return readGitHubToken();
}

export function writeSecret(id: HarringtonSecretId, value: string): void {
  if (id === "convex") {
    writeLocal(CONVEX_TOKEN_KEY, value.trim());
    return;
  }
  writeGitHubToken(value.trim());
}

export function clearSecret(id: HarringtonSecretId): void {
  writeSecret(id, "");
}

/** `••••••••abcd` — enough to recognise a stored token, never enough to use it. */
export function maskSecret(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const tail = trimmed.slice(-4);
  return `${"•".repeat(Math.min(12, Math.max(4, trimmed.length - 4)))}${tail}`;
}

function readGitHubToken(): string {
  return readGitHubTarget().token;
}

function writeGitHubToken(value: string): void {
  writeGitHubTarget({ token: value });
}
