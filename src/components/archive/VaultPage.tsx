import { FolderLock } from "lucide-react";
import { LocalVault } from "./LocalVault";

/**
 * The Vault page (`/dashboard/vault`).
 *
 * The PIN-locked, device-local file vault used to be reachable only from the
 * Accounts sheet. It now has its own workspace route, sitting directly below
 * the Workspace tools in the navigation rail and the mobile drawer.
 *
 * Unlocking is unchanged and fully real:
 *   • the 4-digit PIN (`lib/secure-vault.ts`), and
 *   • fingerprint / face unlock through WebAuthn platform authenticators
 *     (`lib/device-unlock.ts`, `navigator.credentials`), enrolled only from
 *     inside an already-unlocked vault.
 */
export function VaultPage() {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 px-3 pb-10 pt-4">
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <FolderLock className="size-5 text-primary" /> Vault
        </h1>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Files stay on this device in IndexedDB — never uploaded. Unlock with
          the 4-digit PIN, or with an enrolled fingerprint / face check.
        </p>
      </header>
      <LocalVault />
    </div>
  );
}
