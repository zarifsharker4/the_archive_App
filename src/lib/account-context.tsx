import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  ACCOUNTS_CHANGED_EVENT,
  addAccount,
  forgetAccount,
  listAccounts,
  switchAccount,
  updateAccountMeta,
  createAccountSlot,
  type SwitchAccount,
} from "@/lib/accounts";

/**
 * AccountContext (Specification Section 8).
 *
 * A single source of truth for the local account registry: the saved slots,
 * which one is active, and the "+ Add Account" modal. The registry itself
 * lives in localStorage (see lib/accounts.ts) — Convex Auth sessions are
 * snapshotted per slot so switching never touches the network.
 */

interface AccountContextValue {
  accounts: SwitchAccount[];
  /** Re-read the registry from storage. */
  refresh: () => void;
  /** Register the currently signed-in account as a slot. */
  saveCurrent: (id: string, tag: string, role?: string) => void;
  /** Create a slot with user-supplied tag/label/avatar. */
  addSlot: (slot: { id: string; tag: string; label: string; avatar: string }) => void;
  updateSlot: (id: string, meta: { tag?: string; label?: string; avatar?: string }) => void;
  remove: (id: string) => void;
  /**
   * Swap in a saved session. `needs-signin` means the slot has never been
   * signed in on this device — the caller should route to `/auth` rather than
   * treating the press as a no-op.
   */
  switchTo: (
    id: string,
    /** Id of the signed-in account, snapshotted before the swap. */
    currentId?: string | null,
  ) => "switched" | "needs-signin" | "missing";
  /** "+ Add Account" modal visibility. */
  addOpen: boolean;
  setAddOpen: (open: boolean) => void;
}

const AccountContext = createContext<AccountContextValue | null>(null);

export function AccountProvider({ children }: { children: React.ReactNode }) {
  const [accounts, setAccounts] = useState<SwitchAccount[]>(() => listAccounts());
  const [addOpen, setAddOpen] = useState(false);

  const refresh = useCallback(() => setAccounts(listAccounts()), []);

  // Stay in lock-step with storage. Every registry write dispatches
  // ACCOUNTS_CHANGED_EVENT (see lib/accounts.ts), and another tab updates via
  // the native `storage` event — so an account saved from the auth screen, the
  // settings panel or Add Account shows up in the tray without a reload.
  useEffect(() => {
    const sync = () => setAccounts(listAccounts());
    window.addEventListener(ACCOUNTS_CHANGED_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(ACCOUNTS_CHANGED_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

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
      remove: (id) => {
        forgetAccount(id);
        refresh();
      },
      switchTo: (id, currentId) => switchAccount(id, currentId),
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

export { rememberSession } from "@/lib/accounts";