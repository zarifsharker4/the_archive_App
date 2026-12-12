import { Button } from "@/components/ui/button";
import { api } from "@/convex/_generated/api";
import { useAuth } from "@/hooks/use-auth";
import { useAccounts } from "@/lib/account-context";
import {
  addAccount,
  clearAccountSwitchMarker,
  isGuestAccountTag,
  signOutEveryAccount,
} from "@/lib/accounts";
import { endGuestSession, isGuestUser } from "@/lib/guest-session";
import { clearSingleSessionMarker } from "@/lib/single-session";
import { cn } from "@/lib/utils";
import { useMutation } from "convex/react";
import {
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  Loader2,
  LogOut,
  ShieldAlert,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { AddAccountModal } from "./AddAccountModal";
import { SelfDeleteCard } from "./AccountPurge";
import { SlotAvatar, TagAvatar } from "./bits";

/**
 * The full-screen Accounts view.
 *
 * Opened by the header's **Accounts** button (desktop menubar and mobile header)
 * and by the mobile bottom bar's Account tab. It replaces the old bottom-sheet
 * drawer so the whole surface is one screen:
 *
 *   1. The active account.
 *   2. A compact strip of the **4 most recent** accounts. Tapping any of them
 *      expands the full list as well as switching; a dedicated toggle button
 *      turns that all-accounts dropdown ON and OFF, and the list itself scrolls
 *      (and swipes) so 20+ saved accounts are all reachable.
 *   3. **Add Account** — theme-adaptive, and it opens the existing sign-in /
 *      create-account flow (a slot is snapshotted first so the account being
 *      left stays switchable).
 *   4. A large **Log Out** button that reveals exactly two choices: log out of
 *      every saved account, or log out of this one and continue in another.
 */

/** How many accounts the compact strip shows before the list is expanded. */
const STRIP_SIZE = 4;

export function AccountsHub({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const { accounts, remove, switchTo, refresh } = useAccounts();
  const leaveGuest = useMutation(api.guestCleanup.leave);

  const [expanded, setExpanded] = useState(false);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [busy, setBusy] = useState<"all" | "one" | string | null>(null);

  const guest = isGuestUser(user);

  // Keep the signed-in account in the registry so it always appears in its own
  // switcher, whichever path signed it in.
  useEffect(() => {
    if (!user?._id || !user.tag) return;
    if (isGuestAccountTag(user.tag)) return;
    addAccount(String(user._id), user.tag, user.role ?? "free");
  }, [user?._id, user?.tag, user?.role]);

  // Every opening starts collapsed, with the log-out choices hidden.
  useEffect(() => {
    if (open) {
      setExpanded(false);
      setLogoutOpen(false);
      refresh();
    }
  }, [open, refresh]);

  // Escape closes the full-screen view, like any other full-screen surface.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onOpenChange(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);

  if (!open) return null;

  const strip = accounts.slice(0, STRIP_SIZE);

  const handleSwitch = async (accountId: string) => {
    if (busy) return;
    setBusy(accountId);
    try {
      if (guest) {
        await endGuestSession({
          leave: () => leaveGuest({}),
          signOut: () => signOut(),
        });
      }
      const result = switchTo(accountId, guest ? null : user?._id);
      if (result === "switched") return; // the page reloads into that account
      if (result === "needs-signin" || result === "expired") {
        onOpenChange(false);
        navigate(
          `/auth?flow=signIn&reason=${result}&returnTo=${encodeURIComponent("/dashboard")}`,
        );
        toast.info(
          result === "expired"
            ? "Sign in again for that account"
            : "Sign in to finish adding this account",
        );
        return;
      }
      if (result === "current") {
        toast.info("That account is already active");
        return;
      }
      toast.error("That saved account is no longer on this device");
    } finally {
      setBusy(null);
    }
  };

  /** Add Account → the standard Sign In / Create Account flow. */
  const startAddAccount = async () => {
    if (guest) {
      await endGuestSession({ leave: () => leaveGuest({}), signOut: () => signOut() });
      onOpenChange(false);
      navigate("/auth?flow=signIn", { replace: false });
      return;
    }
    if (user?._id && user.tag && !isGuestAccountTag(user.tag)) {
      try {
        addAccount(String(user._id), user.tag, user.role ?? "free");
      } catch {
        /* private mode — the live session still works */
      }
    }
    onOpenChange(false);
    navigate("/auth?flow=signIn", { replace: false });
  };

  /** Log out of every saved account and land on the public site. */
  const logOutAll = async () => {
    if (busy) return;
    setBusy("all");
    try {
      if (guest) {
        await endGuestSession({ leave: () => leaveGuest({}), signOut: () => signOut() });
      }
      // Registry + every snapshotted session is dropped before the live
      // session goes, so no slot can silently resume afterwards.
      const removed = signOutEveryAccount();
      clearAccountSwitchMarker();
      clearSingleSessionMarker();
      await signOut();
      onOpenChange(false);
      navigate("/", { replace: true });
      toast.success(
        removed > 1
          ? `Logged out of all ${removed} accounts`
          : "Logged out of every account",
        { description: "Local vaults, chats and drops on this device are kept." },
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not log out");
    } finally {
      setBusy(null);
    }
  };

  /** Log out of this account and continue in the next saved one. */
  const logOutThis = async () => {
    if (busy) return;
    setBusy("one");
    try {
      if (guest) {
        await endGuestSession({ leave: () => leaveGuest({}), signOut: () => signOut() });
        clearAccountSwitchMarker();
        onOpenChange(false);
        if (accounts.length > 0) {
          const nextGuestless = accounts[0];
          const result = switchTo(nextGuestless.id, null);
          if (result === "switched") return;
          if (result === "needs-signin" || result === "expired") {
            navigate("/auth?flow=signIn", { replace: true });
            return;
          }
        }
        navigate("/", { replace: true });
        return;
      }

      const currentId = user?._id ?? null;
      const next = accounts.find((acct) => acct.id !== currentId) ?? null;
      await signOut();
      clearAccountSwitchMarker();
      onOpenChange(false);

      if (next) {
        const result = switchTo(next.id, null);
        if (result === "switched") return;
        if (result === "needs-signin" || result === "expired") {
          navigate("/auth?flow=signIn", { replace: true });
          toast.info(`Sign in again to continue as ${next.tag}`);
          return;
        }
      }
      navigate("/", { replace: true });
      toast.success("Logged out", {
        description: next ? "Switched to your next saved account." : "No other accounts were saved.",
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not log out");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[125] overflow-y-auto bg-background text-foreground"
      role="dialog"
      aria-modal="true"
      aria-label="Accounts"
    >
      <div className="mx-auto w-full max-w-2xl px-4 pb-10 pt-4">
        {/* ── Header ─────────────────────────────────────────────────────── */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-2xl font-black tracking-tight">
              <Users className="size-5 text-primary" /> Accounts
            </h1>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Switch profiles, add accounts, or end this session
            </p>
          </div>
          <button
            type="button"
            aria-label="Close accounts"
            onClick={() => onOpenChange(false)}
            className="flex size-9 shrink-0 items-center justify-center rounded-full border border-border bg-muted/60 text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* ── Active account ─────────────────────────────────────────────── */}
        <div className="mt-4 flex items-center gap-3 rounded-2xl border border-primary/25 bg-primary/5 p-3.5">
          <TagAvatar
            tag={user?.tag ?? "?"}
            image={user?.image ?? null}
            name={user?.name}
            className="size-12 text-xs"
          />
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-2 truncate font-mono text-sm font-bold text-primary">
              {user?.tag ?? "No tag"}
              <span className="rounded-full bg-primary/15 px-1.5 py-px font-mono text-[9px] uppercase tracking-wider text-primary">
                active
              </span>
              {guest && (
                <span className="rounded-full bg-[var(--neon-2)]/15 px-1.5 py-px font-mono text-[9px] uppercase tracking-wider text-[var(--neon-2)]">
                  temporary
                </span>
              )}
            </p>
            <p className="truncate text-xs text-muted-foreground">
              {user?.name ?? user?.email ?? "local session"}
            </p>
          </div>
        </div>

        {/* ── Compact 4-account strip + expand toggle ────────────────────── */}
        <section className="mt-5" aria-label="Saved accounts">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground">
              accounts on this device · {accounts.length}
            </h2>
            <button
              type="button"
              onClick={() => setExpanded((value) => !value)}
              aria-expanded={expanded}
              aria-controls="all-accounts-dropdown"
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border bg-card/60 px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
            >
              {expanded ? (
                <>
                  <ChevronUp className="size-3" /> Hide list
                </>
              ) : (
                <>
                  <ChevronDown className="size-3" /> All accounts
                </>
              )}
            </button>
          </div>

          {accounts.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
              No saved accounts yet. Add one below and it will take a slot in
              this tray.
            </p>
          ) : (
            <div
              className="flex snap-x snap-mandatory gap-2 overflow-x-auto pb-2"
              role="list"
              aria-label="Recent accounts"
            >
              {(expanded ? accounts : strip).map((acct) => {
                const isActive = !!user && (acct.id === user._id || acct.tag === user.tag);
                return (
                  <button
                    key={acct.id}
                    type="button"
                    role="listitem"
                    aria-pressed={isActive}
                    aria-label={
                      isActive ? `${acct.tag} is active` : `Open ${acct.tag}`
                    }
                    disabled={busy !== null}
                    onClick={() => {
                      if (!isActive) void handleSwitch(acct.id);
                      setExpanded(true);
                    }}
                    className={cn(
                      "flex w-[calc(50%-0.25rem)] shrink-0 snap-start flex-col items-start gap-2 rounded-2xl border p-3 text-left transition-colors sm:w-[calc(25%-0.375rem)]",
                      isActive
                        ? "border-primary/70 bg-primary/10"
                        : "border-border bg-card/60 hover:border-primary/50",
                    )}
                  >
                    <span className="flex w-full items-center justify-between gap-1">
                      <SlotAvatar
                        tag={acct.tag}
                        avatar={acct.avatar}
                        label={acct.label}
                        className="size-9 text-[10px]"
                      />
                      {isActive ? (
                        <CheckCircle2 className="size-4 text-primary" />
                      ) : busy === acct.id ? (
                        <Loader2 className="size-4 animate-spin text-muted-foreground" />
                      ) : null}
                    </span>
                    <span className="min-w-0 w-full">
                      <span className="block truncate font-mono text-[11px] font-bold">
                        {acct.tag}
                      </span>
                      <span className="block truncate text-[10px] text-muted-foreground">
                        {acct.label || "Account"}
                        {isActive ? " · in use" : ""}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* The dropdown: every saved account, scrollable/swipeable. */}
          <div
            id="all-accounts-dropdown"
            hidden={!expanded}
            className="mt-1 max-h-[38dvh] space-y-1.5 overflow-y-auto overscroll-contain rounded-2xl border border-border bg-card/40 p-2"
          >
            {accounts.length === 0 ? (
              <p className="px-2 py-4 text-center text-xs text-muted-foreground">
                Nothing saved yet.
              </p>
            ) : (
              accounts.map((acct) => {
                const isActive = !!user && (acct.id === user._id || acct.tag === user.tag);
                return (
                  <div
                    key={acct.id}
                    className={cn(
                      "flex items-center gap-2.5 rounded-xl border px-2.5 py-2",
                      isActive ? "border-primary/40 bg-primary/5" : "border-border/70 bg-background/40",
                    )}
                  >
                    <SlotAvatar
                      tag={acct.tag}
                      avatar={acct.avatar}
                      label={acct.label}
                      className="size-8 text-[9px]"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-mono text-xs font-semibold">{acct.tag}</p>
                      <p className="truncate text-[10px] text-muted-foreground">
                        {acct.label || "Account"} {isActive ? "· in use" : ""}
                      </p>
                    </div>
                    {isActive ? (
                      <CheckCircle2 className="size-4 shrink-0 text-primary" />
                    ) : (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 shrink-0 gap-1 text-[11px]"
                          disabled={busy !== null}
                          onClick={() => void handleSwitch(acct.id)}
                        >
                          {busy === acct.id ? <Loader2 className="size-3 animate-spin" /> : null}
                          Switch
                        </Button>
                        <button
                          type="button"
                          aria-label={`Remove ${acct.tag}`}
                          className="shrink-0 rounded p-1 text-muted-foreground transition-colors hover:text-destructive"
                          onClick={() => remove(acct.id)}
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* ── Add Account (theme-adaptive) ───────────────────────────────── */}
        <button
          type="button"
          onClick={() => void startAddAccount()}
          className="mt-4 flex w-full items-center justify-center gap-2 rounded-2xl border border-primary/45 bg-primary/10 px-4 py-3.5 text-sm font-bold text-primary transition-colors hover:border-primary/70 hover:bg-primary/15"
        >
          <UserPlus className="size-4" /> Add Account
        </button>
        <p className="mt-1 text-center text-[10px] text-muted-foreground">
          {guest
            ? "Signing in replaces this temporary session — the guest account is deleted first."
            : "Opens Sign In or Create Account. The new account lands in this tray, ready for one-tap switching."}
        </p>

        {/* ── Large Log Out with two explicit choices ────────────────────── */}
        <section className="mt-6" aria-label="Log out">
          <button
            type="button"
            aria-expanded={logoutOpen}
            aria-controls="logout-choices"
            onClick={() => setLogoutOpen((value) => !value)}
            className="flex w-full items-center justify-center gap-2 rounded-2xl border border-destructive/40 bg-destructive/10 px-4 py-4 text-base font-black tracking-tight text-destructive transition-colors hover:bg-destructive/15"
          >
            <LogOut className="size-5" /> {guest ? "End Guest Session" : "Log Out"}
          </button>
          <p className="mt-1.5 text-center text-[10px] text-muted-foreground">
            {guest
              ? "Deletes the temporary account and everything it created."
              : "Choose how much to end — one account, or every account on this device."}
          </p>

          {logoutOpen && (
            <div id="logout-choices" className="mt-2 grid gap-2">
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void logOutAll()}
                className="flex items-start gap-3 rounded-2xl border border-destructive/50 bg-destructive/10 p-3.5 text-left transition-colors hover:bg-destructive/20 disabled:opacity-50"
              >
                <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl border border-destructive/40 bg-destructive/15 text-destructive">
                  {busy === "all" ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <ShieldAlert className="size-4" />
                  )}
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-bold text-destructive">
                    Log Out from All Accounts
                  </span>
                  <span className="block text-[11px] leading-snug text-muted-foreground">
                    Signs out of every saved account ({accounts.length}) and
                    returns to the landing page.
                  </span>
                </span>
              </button>

              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void logOutThis()}
                className="flex items-start gap-3 rounded-2xl border border-border bg-card/60 p-3.5 text-left transition-colors hover:border-primary/50 disabled:opacity-50"
              >
                <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl border border-border bg-muted/40 text-muted-foreground">
                  {busy === "one" ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <LogOut className="size-4" />
                  )}
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-bold">
                    Log Out from This Account
                  </span>
                  <span className="block text-[11px] leading-snug text-muted-foreground">
                    {accounts.length > 1
                      ? "Ends this session and switches straight into another saved account."
                      : "Ends this session; with no other saved account you land on the landing page."}
                  </span>
                </span>
              </button>
            </div>
          )}
        </section>

        {/* Delete My Account — the absolute purge, kept beside the account
            powers so it is never buried in Settings. */}
        <div className="mt-6">
          <SelfDeleteCard tag={user?.tag} />
        </div>
      </div>
      <AddAccountModal />
    </div>
  );
}
