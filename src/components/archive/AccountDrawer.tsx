import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { api } from "@/convex/_generated/api";
import { useAuth } from "@/hooks/use-auth";
import { useAccounts } from "@/lib/account-context";
import { addAccount } from "@/lib/accounts";
import { purgeEverything } from "@/lib/purge";
import { RoleBadge, SlotAvatar, TagAvatar } from "./bits";
import { AddAccountModal } from "./AddAccountModal";
import { cn } from "@/lib/utils";
import { useQuery } from "convex/react";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  LogOut,
  Plus,
  Trash2,
  UserPlus,
} from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { useAuthActions } from "@convex-dev/auth/react";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The Account / Profile drawer — the destination of the bottom bar's Account
 * tab (Settings moved up into the header).
 *
 * Everything lives in here so "log out" and "wipe" are separate, clearly
 * labelled powers: Log Out clears only the auth session (local vaults, the
 * signed-in drop cache and the database are untouched), while the wipe action
 * is the full device purge.
 */
export function AccountDrawer({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { user } = useAuth();
  const { signOut } = useAuthActions();
  const navigate = useNavigate();
  const { accounts, remove, switchTo } = useAccounts();

  const [loggingOut, setLoggingOut] = useState(false);
  const [wiping, setWiping] = useState(false);
  const [showAddFlow, setShowAddFlow] = useState(false);
  const [email, setEmail] = useState("");

  // The "Add Account" flow prompts for an email and routes to the matching
  // auth flow: no account exists → registration; one exists → sign-in.
  const emailValid = EMAIL_RE.test(email.trim());
  const status = useQuery(
    api.users.emailAccountExists,
    open && showAddFlow && emailValid ? { email: email.trim() } : "skip",
  );

  // Resetting on close — not in an effect watching `open`, which React's
  // lint flags as a cascading render. Every close path (tap, ESC, swipe,
  // programmatic) funnels through here.
  const handleClose = (next: boolean) => {
    onOpenChange(next);
    if (!next) {
      setShowAddFlow(false);
      setEmail("");
    }
  };

  // Sign out without touching local data: purge.ts's account sweep is only
  // used by the wipe button below.
  const logOut = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await signOut();
      toast.success("Logged out", {
        description: "Your local vault and saved drops stay on this device.",
      });
      onOpenChange(false);
      navigate("/", { replace: true });
      // The close handler above resets via onOpenChange; keep this explicit
      // since sign-out closes the drawer too.
      setShowAddFlow(false);
      setEmail("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not log out");
    } finally {
      setLoggingOut(false);
    }
  };

  // Total device purge: local IndexedDB vaults, archive.* storage, service
  // worker caches and the auth token itself. The standalone LocalStorage
  // "log out" above is separate on purpose.
  const wipeEverything = async () => {
    if (wiping) return;
    setWiping(true);
    try {
      await purgeEverything();
      try {
        await signOut();
      } catch {
        /* the token may already be gone */
      }
      toast.success("Everything wiped", {
        description: "Local vault, settings and session cleared.",
      });
      window.location.assign("/");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Wipe failed");
      setWiping(false);
    }
  };

  const proceedWithAdd = () => {
    const clean = email.trim();
    if (!EMAIL_RE.test(clean)) return;

    // Snapshot the live session into its own slot *before* leaving for the
    // sign-in screen. Convex Auth keeps one token per origin, so without this
    // adding a second account would overwrite the only snapshot this device
    // holds and the account being left could never be switched back to.
    if (user?._id) {
      try {
        addAccount(
          String(user._id),
          user.tag ?? "anonymous",
          user.role ?? "free",
        );
      } catch {
        /* private mode — the same-tab session still works */
      }
    }

    const emailParam = `email=${encodeURIComponent(clean)}`;
    // Existing account → sign-in flow; brand-new address → registration.
    navigate(status?.exists ? `/auth?${emailParam}` : `/auth?mode=signUp&${emailParam}`, {
      replace: false,
    });
    handleClose(false);
  };

  return (
    <>
      <Drawer open={open} onOpenChange={handleClose} direction="bottom">
        <DrawerContent id="account-drawer" className="max-h-[92dvh] overflow-y-auto">
          <DrawerHeader className="border-b border-border/70 text-left">
            <DrawerTitle className="text-base font-bold">Account</DrawerTitle>
            <DrawerDescription>
              Switch profiles, add accounts, or end this session
            </DrawerDescription>
          </DrawerHeader>

          {/* ── Active profile ─────────────────────────────────────────── */}
          <div className="px-4 pt-3">
            <div className="flex items-center gap-3 rounded-xl border border-primary/25 bg-primary/5 p-3">
              <TagAvatar
                tag={user?.tag ?? "?"}
                image={user?.image ?? null}
                className="size-11 text-xs"
              />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 truncate font-mono text-sm font-bold text-primary">
                  {user?.tag ?? "No tag"}
                  <span className="rounded-full bg-primary/15 px-1.5 py-px font-mono text-[9px] uppercase tracking-wider text-primary">
                    active
                  </span>
                </p>
                <p className="truncate text-[11px] text-muted-foreground">
                  {user?.email ?? "local session"}
                </p>
              </div>
              {user && <RoleBadge user={user} />}
            </div>
          </div>

          {/* ── Profile switcher ───────────────────────────────────────── */}
          {accounts.length > 0 && (
            <div className="px-4 pt-3">
              <p className="mb-1.5 px-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                Profiles on this device
              </p>
              <div className="flex flex-col gap-1.5">
                {accounts.map((acct) => {
                  const isActive = !!user && (acct.id === user._id || acct.tag === user.tag);
                  return (
                    <div
                      key={acct.id}
                      className={cn(
                        "flex items-center gap-2.5 rounded-lg border px-2.5 py-2",
                        isActive
                          ? "border-primary/40 bg-primary/5"
                          : "border-border bg-card/50",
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
                          {acct.label} {isActive && "· in use"}
                        </p>
                      </div>
                      {isActive ? (
                        <CheckCircle2 className="size-4 shrink-0 text-primary" />
                      ) : (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 shrink-0 text-[11px]"
                            onClick={() => {
                              const result = switchTo(acct.id);
                              if (result === "needs-signin") {
                                // A placeholder slot (name + avatar, never signed
                                // in here) is finished by signing in, not by a
                                // silent sign-out of the current account.
                                handleClose(false);
                                navigate("/auth", { replace: false });
                                toast.info("Sign in to finish adding this account", {
                                  description: `${acct.tag} has no saved session on this device yet.`,
                                });
                              }
                            }}
                          >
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
                })}
              </div>
            </div>
          )}

          {/* ── Add Account (email → register or sign in) ──────────────── */}
          <div className="px-4 pt-3">
            {!showAddFlow ? (
              <Button
                variant="outline"
                className="w-full gap-2"
                onClick={() => setShowAddFlow(true)}
              >
                <UserPlus className="size-4" /> Add Account
              </Button>
            ) : (
              <div className="rounded-xl border border-border bg-card/50 p-3">
                <p className="flex items-center gap-2 text-xs font-semibold">
                  <Plus className="size-3.5 text-primary" /> Sign in with email
                </p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  New address? You'll be guided through registration. Existing
                  account? We'll sign you in.
                </p>
                <input
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && emailValid && proceedWithAdd()}
                  placeholder="you@example.com"
                  autoFocus
                  className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2.5 text-sm outline-none focus:border-primary"
                  aria-label="Email address"
                />
                <div className="mt-2 flex gap-2">
                  <Button
                    className="h-9 flex-1 text-xs"
                    disabled={!emailValid || status === undefined}
                    onClick={proceedWithAdd}
                  >
                    {status === undefined && emailValid ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : null}
                    {emailValid && status?.exists ? "Sign in →" : "Continue →"}
                  </Button>
                  <Button
                    variant="ghost"
                    className="h-9 text-xs"
                    onClick={() => {
                      setShowAddFlow(false);
                      setEmail("");
                    }}
                  >
                    Cancel
                  </Button>
                </div>
                {emailValid && status?.exists && (
                  <p className="mt-1.5 flex items-center gap-1 text-[10px] text-muted-foreground">
                    <CheckCircle2 className="size-3 text-primary" />
                    Account found — continuing to sign in.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* ── Session + danger zone ──────────────────────────────────── */}
          <div className="px-4 pt-4 pb-2">
            <Button
              variant="secondary"
              className="w-full gap-2"
              disabled={loggingOut}
              onClick={() => void logOut()}
            >
              {loggingOut ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <LogOut className="size-4" />
              )}
              Log Out
            </Button>
            <p className="mt-1 text-center text-[10px] text-muted-foreground">
              Ends this session. Local vault, chats and drops are kept.
            </p>

            <button
              type="button"
              disabled={wiping}
              onClick={() => {
                if (
                  window.confirm(
                    "Delete EVERYTHING on this device — local vault, cached drops, settings and this session? The server keeps your cloud data.",
                  )
                ) {
                  void wipeEverything();
                }
              }}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-destructive/50 bg-destructive/5 px-4 py-2.5 text-sm font-semibold text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-40"
            >
              {wiping ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <AlertTriangle className="size-4" />
              )}
              Delete Everything (Wipe Data)
            </button>
            <p className="mt-1 text-center text-[10px] text-muted-foreground">
              Total local purge — vault, cache and session on this device.
            </p>
          </div>

          <DrawerFooter className="pt-0">
            <DrawerClose asChild>
              <Button variant="outline" className="w-full">
                Close
              </Button>
            </DrawerClose>
          </DrawerFooter>
        </DrawerContent>
      </Drawer>
      {/* Kept mounted: the switcher's "Add" flow can open it too. */}
      <AddAccountModal />
    </>
  );
}

/** Unused placeholder kept for API symmetry with other drawer modules. */
export const AccountDrawerHint = undefined as never;
