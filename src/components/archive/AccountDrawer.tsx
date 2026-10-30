import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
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
import { useMutation, useQuery } from "convex/react";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Loader2,
  LogOut,
  Pencil,
  Plus,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";
import { useRef, useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { useAuthActions } from "@convex-dev/auth/react";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Bottom-sheet geometry: 80% of the screen on open, full screen pulled up.
 * Vaul interprets these fractions directly, and exposes them as drag targets —
 * pull down from 80% to dismiss, pull up (or scroll) to reach 100%.
 */
const ACCOUNT_SNAP_POINTS = [0.8, 1];

/**
 * Resize an uploaded picture to a small square JPEG data URL — small enough
 * to live inside the users row without pushing documents near the 1 MB cap.
 */
async function toAvatarDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Please choose an image file");
  }
  if (file.size > 10 * 1024 * 1024) throw new Error("That image is too large (10 MB max)");
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not read that image"));
      el.src = url;
    });
    const size = 256;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    // Cover-fit: fill the square with the most interesting centre of the image.
    const scale = Math.max(size / img.width, size / img.height);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(
      img,
      (size - img.width * scale) / 2,
      (size - img.height * scale) / 2,
      img.width * scale,
      img.height * scale,
    );
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * The "Edit Account" panel — display name + profile picture, with a clean
 * two-letter default avatar when no picture is set.
 */
function EditAccountPanel({
  user,
  onDone,
}: {
  user: NonNullable<ReturnType<typeof useAuth>["user"]>;
  onDone: () => void;
}) {
  const updateProfile = useMutation(api.profile.updateProfile);
  const [name, setName] = useState(user.name ?? "");
  // undefined = untouched · string = new picture · null = picture removed
  const [draftImage, setDraftImage] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const previewImage =
    draftImage === undefined ? (user.image ?? null) : draftImage === null ? null : draftImage;

  const pickFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      setDraftImage(await toAvatarDataUrl(file));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not use that image");
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const args: { name?: string; image?: string } = {};
      const trimmed = name.trim().slice(0, 40);
      if (trimmed !== (user.name ?? "")) args.name = trimmed;
      if (draftImage === null) args.image = "";
      else if (typeof draftImage === "string") args.image = draftImage;
      if (args.name !== undefined || args.image !== undefined) {
        await updateProfile(args);
      }
      toast.success("Account updated");
      onDone();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update account");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-primary/25 bg-primary/5 p-3">
      <div className="flex items-center justify-between">
        <p className="flex items-center gap-2 text-xs font-semibold">
          <Pencil className="size-3.5 text-primary" /> Edit Account
        </p>
        <button
          type="button"
          aria-label="Close edit panel"
          className="text-muted-foreground transition-colors hover:text-foreground"
          onClick={onDone}
        >
          <X className="size-3.5" />
        </button>
      </div>

      <div className="mt-3 flex items-center gap-3">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          aria-label="Change profile picture"
          className="group relative shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <TagAvatar
            tag={user.tag ?? "?"}
            image={previewImage}
            name={name || user.name}
            className="size-14 text-sm"
          />
          <span className="absolute -bottom-0.5 -right-0.5 flex size-6 items-center justify-center rounded-full border border-border bg-background text-muted-foreground transition-colors group-hover:text-primary">
            <Camera className="size-3.5" />
          </span>
        </button>
        <div className="min-w-0 flex-1">
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => void pickFile(e.target.files?.[0])}
          />
          <label
            htmlFor="edit-account-name"
            className="mb-1 block font-mono text-[10px] uppercase tracking-widest text-muted-foreground"
          >
            Display name
          </label>
          <input
            id="edit-account-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={40}
            placeholder="Your display name"
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
          />
          <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">
            your @tag {user.tag ?? ""} never changes
          </p>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          className="h-8 gap-1.5 text-[11px]"
          disabled={busy || !previewImage}
          onClick={() => setDraftImage(null)}
        >
          <Trash2 className="size-3" /> Remove picture
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="h-8 gap-1.5 text-[11px]"
          disabled={busy}
          onClick={() => fileRef.current?.click()}
        >
          <Camera className="size-3" /> Upload picture
        </Button>
        <Button
          size="sm"
          className="ml-auto h-8 gap-1.5 text-[11px]"
          disabled={busy}
          onClick={() => void save()}
        >
          {busy ? <Loader2 className="size-3 animate-spin" /> : <CheckCircle2 className="size-3" />}
          Save changes
        </Button>
      </div>
      <p className="mt-1.5 font-mono text-[10px] text-muted-foreground">
        pictures are cropped square and compressed on-device before upload
      </p>
    </div>
  );
}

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

  // Bottom-sheet sizing: 80% of the screen initially, drag up to full screen.
  // The two snap points are fractions the vaul drawer understands natively —
  // dragging the handle (or the header) moves between them, dragging the 80%
  // snap down past the close threshold dismisses the sheet entirely, and
  // dragging up from 80% expands it full-screen.
  const [snap, setSnap] = useState<number | string | null>(ACCOUNT_SNAP_POINTS[0]);
  const [loggingOut, setLoggingOut] = useState(false);
  const [wiping, setWiping] = useState(false);
  const [showAddFlow, setShowAddFlow] = useState(false);
  const [email, setEmail] = useState("");
  // Inline "Edit Account" panel (display name + profile picture).
  const [editing, setEditing] = useState(false);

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
      setEditing(false);
      setEmail("");
    }
  };

  // Reopening always lands on the standard 80% snap — a full-screen session
  // left over from the previous open would hide the app above the sheet.
  if (open && snap !== ACCOUNT_SNAP_POINTS[0] && snap !== ACCOUNT_SNAP_POINTS[1]) {
    setSnap(ACCOUNT_SNAP_POINTS[0]);
  }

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
      <Drawer
        open={open}
        onOpenChange={handleClose}
        direction="bottom"
        snapPoints={ACCOUNT_SNAP_POINTS}
        activeSnapPoint={snap}
        setActiveSnapPoint={setSnap}
        repositionInputs={false}
      >
        <DrawerContent
          id="account-drawer"
          className="h-[100dvh] max-h-[100dvh] overflow-y-auto rounded-t-2xl pb-[max(env(safe-area-inset-bottom),0.75rem)]"
        >
          <DrawerHeader className="sticky top-0 z-10 flex flex-row items-start justify-between gap-3 border-b border-border/70 bg-background/95 text-left backdrop-blur">
            <div className="min-w-0">
              <DrawerTitle className="text-base font-bold">Account</DrawerTitle>
              <DrawerDescription className="flex flex-wrap items-center gap-x-2">
                Switch profiles, add accounts, or end this session
              </DrawerDescription>
            </div>
            {/* Explicit, always-visible close — theme-adaptive via tokens. */}
            <DrawerClose asChild>
              <button
                type="button"
                aria-label="Close account panel"
                title="Close"
                className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full border border-border bg-muted/60 text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
              >
                <X className="size-4" />
              </button>
            </DrawerClose>
          </DrawerHeader>

          {/* ── Active profile ─────────────────────────────────────────── */}
          <div className="px-4 pt-3">
            <div className="flex items-center gap-3 rounded-xl border border-primary/25 bg-primary/5 p-3">
              <TagAvatar
                tag={user?.tag ?? "?"}
                image={user?.image ?? null}
                name={user?.name}
                className="size-11 text-xs"
              />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 truncate font-mono text-sm font-bold text-primary">
                  {user?.tag ?? "No tag"}
                  <span className="rounded-full bg-primary/15 px-1.5 py-px font-mono text-[9px] uppercase tracking-wider text-primary">
                    active
                  </span>
                </p>
                {user?.name && (
                  <p className="truncate text-xs text-foreground">{user.name}</p>
                )}
                <p className="truncate text-[11px] text-muted-foreground">
                  {user?.email ?? "local session"}
                </p>
              </div>
              {user && <RoleBadge user={user} />}
            </div>

            {/* Explicit "Edit Account" entry point — name + picture. */}
            {!editing ? (
              <Button
                variant="outline"
                className="mt-2 w-full gap-2"
                disabled={!user}
                onClick={() => setEditing(true)}
              >
                <Pencil className="size-4" /> Edit Account
              </Button>
            ) : (
              user && (
                <div className="mt-2">
                  <EditAccountPanel user={user} onDone={() => setEditing(false)} />
                </div>
              )
            )}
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

        </DrawerContent>
      </Drawer>
      {/* Kept mounted: the switcher's "Add" flow can open it too. */}
      <AddAccountModal />
    </>
  );
}

/** Unused placeholder kept for API symmetry with other drawer modules. */
export const AccountDrawerHint = undefined as never;
