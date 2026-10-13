import { createContext, useCallback, useContext, useMemo, useState } from "react";
import {
  addAccount,
  forgetAccount,
  listAccounts,
  switchAccount,
  updateAccountMeta,
  setAccountRole,
  createAccountSlot,
  type SwitchAccount,
} from "@/lib/accounts";

/**
 * AccountContext — a single source of truth for the local account registry:
 * the saved slots, which one is active, and the "+ Add Account" modal.
 *
 * The registry itself lives in src/lib/accounts.ts — persistent localStorage
 * (vault-level) so it survives browser sessions and follows the profile to
 * another device. Every signed-in account is snapshotted here with its role
 * and Convex Auth tokens, which is what makes the "sign in from another
 * browser" flow work: the profile is never tied to a single browser's storage.
 */

interface AccountContextValue {
  accounts: SwitchAccount[];
  /** Re-read the registry from storage. */
  refresh: () => void;
  /** Register the currently signed-in account as a slot. */
  saveCurrent: (id: string, tag: string, role: string) => void;
  /** Create a slot with user-supplied tag/label/avatar. */
  addSlot: (slot: { id: string; tag: string; label: string; avatar: string; role?: string }) => void;
  updateSlot: (id: string, meta: { tag?: string; label?: string; avatar?: string }) => void;
  /** Update the account's active role (master | co-owner | pro | free). */
  updateRole: (id: string, role: string) => void;
  /** Purge everything local to one account — tokens, metadata, registry row. */
  remove: (id: string) => void;
  switchTo: (id: string) => void;
  /** "+ Add Account" modal visibility. */
  addOpen: boolean;
  setAddOpen: (open: boolean) => void;
}

const AccountContext = createContext<AccountContextValue | null>(null);

export function AccountProvider({ children }: { children: React.ReactNode }) {
  const [accounts, setAccounts] = useState<SwitchAccount[]>(() => listAccounts());
  const [addOpen, setAddOpen] = useState(false);

  const refresh = useCallback(() => setAccounts(listAccounts()), []);

  const value = useMemo<AccountContextValue>(
    () => ({
      accounts,
      refresh,
      saveCurrent: (id, tag, role) => {
        addAccount(id, tag, role);
        refresh();
      },
      addSlot: (slot) => {
        createAccountSlot(slot);
        refresh();
      },
      updateSlot: (id, meta) => {
        updateAccountMeta(id, meta);
        refresh();
      },
      updateRole: (id, role) => {
        setAccountRole(id, role);
        refresh();
      },
      remove: (id) => {
        forgetAccount(id);
        refresh();
      },
      switchTo: (id) => switchAccount(id),
      addOpen,
      setAddOpen,
    }),
    [accounts, refresh, addOpen],
  );

  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>;
}

export function useAccounts(): AccountContextValue {
  const ctx = useContext(AccountContext);
  if (!ctx) throw new Error("useAccounts must be used inside <AccountProvider>");
  return ctx;
}

// Keep this file's exports component-only (AccountProvider, useAccounts).
// `rememberSession` is re-exported here as a convenience but it is defined in
// src/lib/accounts.ts; consumers that need it should import from there.
export { rememberSession } from "@/lib/accounts";
